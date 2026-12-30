// Sync uses the estimated audible position, not the end of the render queue.
export function outputDelay(context: AudioContext, now = performance.now()) {
  const device = (context.baseLatency || 0) + (context.outputLatency || 0);
  const fallback = device >= 0 && device < 1 ? device : 0;
  const stamp = context.getOutputTimestamp?.();
  if (
    stamp?.contextTime &&
    stamp.performanceTime &&
    Math.abs(now - stamp.performanceTime) < 250
  ) {
    const lag =
      context.currentTime -
      stamp.contextTime -
      (now - stamp.performanceTime) / 1000;
    // Some Chromium contexts retain a timestamp offset after suspension.
    // Don't turn that into a seek when it disagrees with the device.
    if (lag >= 0 && Math.abs(lag - fallback) <= (fallback ? 0.05 : 0.15))
      return lag;
  }
  return fallback;
}

// Maps device frames back to the source timeline. All stems in a packet
// advance together, and the rate change ends once the requested error is paid.
export class NativeClock {
  private spans: { from: number; to: number; start: number; step: number }[] =
    [];
  private requested = 0;
  private lastPoll?: number;
  private lastPlayed = 0;
  private sourceBase = 0;
  private outputBase = 0;
  private smooth = 0;
  constructor(private rate: number) {}
  sourceAt(frame: number) {
    const span = this.spans.find((s) => frame <= s.to);
    if (span)
      return (
        span.start + (frame - span.from) * (frame < span.from ? 1 : span.step)
      );
    const last = this.spans.at(-1);
    return last
      ? last.start + (last.to - last.from) * last.step + (frame - last.to)
      : this.sourceBase + (frame - this.outputBase);
  }
  poll(played: number, now: number) {
    this.lastPlayed = played;
    this.lastPoll = now;
    while (this.spans.length && this.spans[0].to <= played) {
      const s = this.spans.shift()!;
      this.sourceBase = s.start + (s.to - s.from) * s.step;
      this.outputBase = s.to;
    }
  }
  estimate(now: number, written: number) {
    const age =
      this.lastPoll === undefined
        ? 0
        : Math.min(0.12, Math.max(0, (now - this.lastPoll) / 1000));
    return (
      this.sourceAt(Math.min(written, this.lastPlayed + age * this.rate)) /
      this.rate
    );
  }
  steer(error: number, now: number, written: number) {
    // Ignore tick jitter and subtract any correction already in the native ring.
    const played = Math.min(
      written,
      this.lastPlayed +
        Math.max(0, Math.min(0.12, (now - (this.lastPoll ?? now)) / 1000)) *
          this.rate,
    );
    const queued =
      this.sourceAt(written) - written - (this.sourceAt(played) - played);
    this.smooth = this.smooth * 0.55 + error * 0.45;
    const residual = this.smooth - queued / this.rate;
    this.requested = Math.abs(residual) < 0.009 ? 0 : residual * this.rate;
  }
  packet(from: number, start: number, limit: number, remaining: number) {
    // At most 0.6% in either direction. End at the exact source boundary.
    const speed =
      1 + Math.max(-0.006, Math.min(0.006, this.requested / (2 * this.rate)));
    const frames = Math.min(limit, Math.max(1, Math.round(remaining / speed)));
    const advance = Math.min(
      remaining,
      Math.max(1, Math.round(frames * speed)),
    );
    const step = advance / frames;
    if (advance !== frames) {
      this.spans.push({ from, to: from + frames, start, step });
      this.requested -= advance - frames;
    } else if (this.spans.length)
      this.spans.push({ from, to: from + frames, start, step });
    return { frames, advance, step };
  }
}

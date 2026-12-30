import type { OutputState } from "@church/slides-model";

// All cue timestamps travel in the presenter's clock domain. Convert them
// once at the receiving edge, including the snapshot used by a successor.
export function localTimeline(live: OutputState, offset: number): OutputState {
  if (!offset) return live;
  const start = live.confidence?.itemStartedAt;
  const itemStart = start ? Date.parse(start) + offset : NaN;
  const timing = live.timing;
  return {
    ...live,
    ...(timing && {
      timing: {
        ...timing,
        at: timing.at + offset,
        backgrounds: Object.fromEntries(
          Object.entries(timing.backgrounds).map(([id, time]) => [
            id,
            time + offset,
          ]),
        ),
      },
    }),
    ...(live.countdownAt != null && { countdownAt: live.countdownAt + offset }),
    ...(live.automation && {
      automation: {
        ...live.automation,
        ...(live.automation.at != null && { at: live.automation.at + offset }),
        ...(live.automation.videoStartedAt != null && {
          videoStartedAt: live.automation.videoStartedAt + offset,
        }),
      },
    }),
    ...(live.confidence &&
      Number.isFinite(new Date(itemStart).getTime()) && {
        confidence: {
          ...live.confidence,
          itemStartedAt: new Date(itemStart).toISOString(),
        },
      }),
  };
}

export class PresentationClock {
  private samples: { delay: number; offset: number }[] = [];
  private synced = false;
  offset = 0;
  sample(sent: number, host: number, received: number) {
    const delay = received - sent;
    if (
      !Number.isSafeInteger(host) ||
      Math.abs(host) > 8.64e15 ||
      delay < 0 ||
      delay > 2000
    )
      return false;
    const offset = Math.round(sent + delay / 2 - host);
    // Prefer low-latency measurements. Two consistent outliers indicate
    // a wall-clock adjustment rather than a single delayed message.
    const previous = this.samples.at(-1);
    if (
      previous &&
      Math.abs(offset - this.offset) > 150 &&
      Math.abs(previous.offset - offset) < 30
    )
      this.samples = [];
    this.samples.push({ delay, offset });
    if (this.samples.length > 5) this.samples.shift();
    const best = this.samples.reduce((a, b) => (a.delay < b.delay ? a : b));
    if (this.synced && Math.abs(this.offset - best.offset) < 15) return false;
    this.synced = true;
    this.offset = best.offset;
    return true;
  }
}

export function probeClock(
  send: (id: number) => void,
  adjust: (sent: number, host: number, received: number) => void,
) {
  let sequence = 0;
  const pending = new Map<number, number>();
  const probe = () => {
    if (pending.size >= 4) pending.clear();
    pending.set(++sequence, Date.now());
    send(sequence);
  };
  let burst: ReturnType<typeof setTimeout> | undefined;
  function wake() {
    if (document.visibilityState === "hidden") return;
    clearTimeout(burst);
    probe();
    burst = setTimeout(probe, 250);
  }
  const periodic = setInterval(probe, 10000);
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pageshow", wake);
  probe();
  burst = setTimeout(probe, 250);
  return {
    answer(id: number, time: number) {
      const sent = pending.get(id);
      if (sent === undefined) return;
      pending.delete(id);
      adjust(sent, time, Date.now());
    },
    close() {
      clearInterval(periodic);
      clearTimeout(burst);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", wake);
    },
  };
}

// Looping backgrounds use the shortest distance across the loop point.
export function backgroundCorrection(
  elapsed: number,
  duration: number,
  position: number,
) {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(elapsed))
    return;
  const target = Math.max(0, elapsed) % duration;
  let drift = target - position;
  if (Math.abs(drift) > duration / 2) drift -= Math.sign(drift) * duration;
  if (Math.abs(drift) > 0.25) return { seek: target, rate: 1 };
  return { rate: Math.abs(drift) < 0.05 ? 1 : 1 + Math.sign(drift) * 0.04 };
}
// A late join gets one initial position. The browser then plays at normal speed.
export function latePosition(elapsed: number, duration: number) {
  if (elapsed > 0.85 && Number.isFinite(duration) && duration > 0)
    return Math.min(elapsed, Math.max(0, duration - 0.04));
}
export function elapsedTransition(at?: number, now = Date.now()) {
  return at !== undefined && Number.isFinite(at) ? Math.max(0, now - at) : 0;
}

// Start the decoder loading immediately, but hold playback until the common cue.
export const sharedLeadMs = 300;
export function startOnCue(cue: () => number | undefined, play: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function check() {
    const delay = (cue() ?? 0) - Date.now();
    if (delay > 0 && delay <= 1000) timer = setTimeout(check, delay);
    else play();
  }
  check();
  return () => clearTimeout(timer);
}

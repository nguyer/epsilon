// One foreground cue per presentation window. All times here are local;
// only the peer transport translates host timestamps.
export const maxWait = 1200;
type Listener = (id: number, at: number) => void;
export class VideoStarts {
  private participants = new Map<object, () => boolean>();
  private pending?: {
    id: number;
    target: number;
    waiting: Set<object | string>;
    timer: ReturnType<typeof setTimeout>;
  };
  private last?: { id: number; at: number };
  readonly starts = new Set<Listener>();
  readonly decoded = new Set<(id: number) => void>();
  private self = {};
  private decodedId?: number;
  add(key: object, required: () => boolean) {
    this.participants.set(key, required);
    return () => {
      this.participants.delete(key);
      this.pending?.waiting.delete(key);
    };
  }
  prepare(id: number, target: number) {
    if (
      this.pending?.id === id ||
      this.last?.id === id ||
      target + maxWait <= Date.now()
    )
      return;
    this.cancel();
    const waiting = new Set<object | string>(
      [...this.participants]
        .filter(([, required]) => required())
        .map(([key]) => key),
    );
    if (this.decodedId !== id) waiting.add(this.self);
    // Give popouts a chance to acknowledge the checkpoint before committing.
    const check = () => {
      const p = this.pending;
      if (!p || p.id !== id) return;
      const now = Date.now();
      if (p.waiting.size && now < target + maxWait - 200) {
        p.timer = setTimeout(check, 25);
        return;
      }
      this.cancel();
      this.release(id, Math.min(target + maxWait, Math.max(target, now + 200)));
    };
    this.pending = {
      id,
      target,
      waiting,
      timer: setTimeout(check, Math.max(0, target - Date.now() - 130)),
    };
  }
  expect(id: number, key: object | string) {
    if (this.pending?.id === id) this.pending.waiting.add(key);
  }
  ready(id: number, key: object | string) {
    if (this.pending?.id === id) this.pending.waiting.delete(key);
  }
  decodedFrame(id: number) {
    this.decodedId = id;
    this.ready(id, this.self);
    for (const fn of this.decoded) fn(id);
  }
  release(id: number, at: number) {
    if (
      !Number.isSafeInteger(id) ||
      !Number.isFinite(at) ||
      this.last?.id === id
    )
      return;
    this.last = { id, at };
    for (const fn of this.starts) fn(id, at);
  }
  startTime(id: number) {
    return this.last?.id === id ? this.last.at : undefined;
  }
  when(
    id: number,
    target: number,
    play: (at: number) => void,
    arm?: (at: number) => void,
  ) {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = (cue: number, at: number) => {
      if (cue !== id || at < target - 150 || at > target + maxWait + 150)
        return;
      clearTimeout(timer);
      if (this.last?.id === cue && this.last.at === at) arm?.(at);
      timer = setTimeout(
        () => {
          this.starts.delete(schedule);
          play(at);
        },
        Math.max(0, at - Date.now()),
      );
    };
    this.starts.add(schedule);
    schedule(id, target + maxWait);
    if (this.last) schedule(this.last.id, this.last.at);
    return () => {
      clearTimeout(timer);
      this.starts.delete(schedule);
    };
  }
  cancel() {
    clearTimeout(this.pending?.timer);
    this.pending = undefined;
  }
}
export const videoStarts = new VideoStarts();

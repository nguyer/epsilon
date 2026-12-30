// Commands carry an absolute media position and a cue identity. Apply once,
// including when a player mounts after the operator paused or scrubbed.
export type VideoMove = {
  id: number;
  seconds: number;
  playing: boolean;
  at: number;
  // A shared play first seeks while paused, then releases that exact seek.
  prepare?: number;
  resume?: number;
};
export function validMove(m: VideoMove | undefined): m is VideoMove {
  return (
    !!m &&
    Number.isSafeInteger(m.id) &&
    Number.isFinite(m.seconds) &&
    m.seconds >= 0 &&
    m.seconds <= 864000 &&
    typeof m.playing === "boolean" &&
    (m.prepare === undefined ||
      (!m.playing && Number.isSafeInteger(m.prepare) && m.prepare > 0)) &&
    (m.resume === undefined ||
      (m.playing && Number.isSafeInteger(m.resume) && m.resume > 0)) &&
    Number.isFinite(m.at)
  );
}
export const positionAt = (m: VideoMove, now = Date.now()) =>
  m.seconds + (m.playing ? Math.max(0, now - m.at) / 1000 : 0);
type Status = {
  id: number;
  duration: number;
  position: number;
  playing: boolean;
  audio: boolean;
};
export class VideoControl {
  private current?: Status;
  private sequence = 0;
  private pending?: {
    move: VideoMove;
    waiting: Set<unknown>;
    finish: () => void;
    timer: ReturnType<typeof setTimeout>;
  };
  readonly peers = new Map<object, (id: number) => boolean>();
  readonly prepared = new Set<(sequence: number) => void>();

  watch(key: object, required: (id: number) => boolean) {
    this.peers.set(key, required);
    return () => {
      this.peers.delete(key);
      this.ready(this.pending?.move.prepare, key);
    };
  }
  expect(sequence: number, key: unknown) {
    if (this.pending?.move.prepare === sequence) this.pending.waiting.add(key);
  }
  ready(sequence: number | undefined, key: unknown) {
    const p = this.pending;
    if (!p || p.move.prepare !== sequence || !p.waiting.delete(key)) return;
    if (!p.waiting.size) queueMicrotask(p.finish);
  }
  cancelPending() {
    clearTimeout(this.pending?.timer);
    this.pending = undefined;
  }
  private move?: VideoMove;
  private observers = new Set<() => void>();
  readonly players = new Set<(m: VideoMove) => void>();
  readonly publish = new Set<(m: VideoMove) => void>();
  request?: (m: VideoMove) => void;
  snapshot = () => this.current;
  subscribe = (fn: () => void) => {
    this.observers.add(fn);
    return () => {
      this.observers.delete(fn);
    };
  };
  report(s: Status) {
    if (!Number.isFinite(s.duration) || s.duration <= 0) return;
    this.current = {
      ...s,
      audio: s.audio || (this.current?.id === s.id && this.current.audio),
    };
    for (const f of this.observers) f();
  }
  currentMove() {
    return this.current && this.last(this.current.id);
  }
  last(id: number) {
    return this.move?.id === id ? this.move : undefined;
  }
  command(id: number, playing: boolean, seconds: number) {
    const m = { id, playing, seconds, at: Date.now() };
    if (!validMove(m)) return;
    if (this.request) this.request(m);
    else this.issue(m);
  }
  issue(m: VideoMove) {
    if (
      !validMove(m) ||
      this.current?.id !== m.id ||
      m.seconds > this.current.duration + 0.1
    )
      return;
    if (
      m.playing &&
      [...this.peers.values()].some((required) => required(m.id))
    ) {
      this.sequence = Math.max(Date.now(), this.sequence + 1);
      this.apply(
        {
          id: m.id,
          seconds: m.seconds,
          at: Date.now(),
          playing: false,
          prepare: this.sequence,
        },
        true,
        true,
      );
      return;
    }
    this.apply({
      id: m.id,
      playing: m.playing,
      seconds: m.seconds,
      at: Date.now() + (m.playing && this.publish.size ? 200 : 0),
    });
  }
  apply(m: VideoMove, relay = true, hosting = false) {
    if (!validMove(m)) return;
    this.cancelPending();
    const sequence = m.prepare;
    if (sequence !== undefined) {
      const waiting = new Set<unknown>();
      for (const [key, required] of this.peers)
        if (required(m.id)) waiting.add(key);
      const finish = (timeout = false) => {
        if (this.pending?.move !== m || (!timeout && waiting.size)) return;
        this.cancelPending();
        if (hosting) {
          if (this.current?.id === m.id)
            this.apply({
              id: m.id,
              seconds: m.seconds,
              playing: true,
              at: Date.now() + 300,
              resume: sequence,
            });
        } else {
          for (const fn of this.prepared) fn(sequence);
        }
      };
      // Missing, closed or older clients must never strand the presentation.
      this.pending = {
        move: m,
        waiting,
        finish,
        timer: setTimeout(() => finish(true), hosting ? 2400 : 2200),
      };
      queueMicrotask(finish);
    }
    this.move = m;
    for (const fn of this.players) fn(m);
    if (relay) for (const fn of this.publish) fn(m);
  }
}
export const videoControl = new VideoControl();

export function wireVideo(
  node: HTMLVideoElement,
  id: number,
  blocked: () => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let preparing: number | undefined, prepared: number | undefined;
  function seeked() {
    if (!preparing || node.seeking || node.readyState < 2) return;
    prepared = preparing;
    preparing = undefined;
    videoControl.ready(prepared, node);
  }
  node.addEventListener("seeked", seeked);
  node.addEventListener("canplay", seeked);
  function report() {
    const v = node as HTMLVideoElement & {
      audioTracks?: { length: number };
      mozHasAudio?: boolean;
      webkitAudioDecodedByteCount?: number;
    };
    videoControl.report({
      id,
      duration: node.duration,
      playing: !node.paused && !node.ended,
      position: node.currentTime,
      audio: !!(
        v.audioTracks?.length ||
        v.mozHasAudio ||
        v.webkitAudioDecodedByteCount
      ),
    });
  }
  function apply(m: VideoMove) {
    if (m.id !== id) return;
    clearTimeout(timer);
    node.pause();
    const resume = m.resume !== undefined && prepared === m.resume;
    prepared = undefined;
    preparing = m.prepare;
    if (preparing) videoControl.expect(preparing, node);
    if (node.readyState && !resume) {
      const target = Math.min(node.duration, positionAt(m));
      if (node.seeking || Math.abs(node.currentTime - target) > 0.001)
        node.currentTime = target;
    }
    seeked();
    if (m.playing) {
      const play = () =>
        void node.play().catch((e) => {
          if (!disposed && e.name === "NotAllowedError") blocked();
        });
      if (m.at > Date.now()) timer = setTimeout(play, m.at - Date.now());
      else play();
    }
    report();
  }
  const events = [
    "timeupdate",
    "playing",
    "pause",
    "durationchange",
    "ended",
    "seeked",
  ];
  for (const e of events) node.addEventListener(e, report);
  videoControl.players.add(apply);
  report();
  return {
    restore() {
      const m = videoControl.last(id);
      if (m) apply(m);
      return !!m;
    },
    close() {
      disposed = true;
      clearTimeout(timer);
      videoControl.ready(preparing, node);
      node.removeEventListener("seeked", seeked);
      node.removeEventListener("canplay", seeked);
      videoControl.players.delete(apply);
      for (const e of events) node.removeEventListener(e, report);
    },
  };
}

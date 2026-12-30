import { videoControl, positionAt, type VideoMove } from "./video-control";
import type { VideoBridge } from "../platform";
import { videoStarts } from "./video-start";

export type Movie = { key: string; ext: string };
export function playNative(
  bridge: VideoBridge,
  host: HTMLElement,
  movie: Movie,
  cue: { id: number; target: number } | undefined,
  muted: () => boolean,
  reveal: () => void,
  ended: () => void,
  fallback: () => void,
  videoId = cue?.id,
) {
  const token = crypto.randomUUID();
  let active = true,
    prepared = false,
    started = false,
    visible = false,
    at: number | undefined;
  const box = host.closest(".slide-media-box") ?? host.parentElement!;
  const layer = box.closest(".slide-content-layer") ?? box;
  const controls = host
    .closest(".audience-screen")
    ?.querySelector(".remote-output-actions");
  const send = (action: string, args: Record<string, unknown> = {}) => {
    if (!active) return;
    void bridge
      .postMessage({ token, action, ...args })
      .catch(() => false)
      .then((ok) => {
        if (active && !ok) fail();
      });
  };
  function fail() {
    if (active) {
      dispose();
      fallback();
    }
  }
  let previous = "",
    frame = 0;
  function layout() {
    if (!active) return;
    const { left, top, width, height } = box.getBoundingClientRect();
    const opacity = visible ? Number(getComputedStyle(layer).opacity) : 0;
    const rect = [
      left / innerWidth,
      top / innerHeight,
      width / innerWidth,
      height / innerHeight,
      opacity,
    ];
    const button =
      controls && Number(getComputedStyle(controls).opacity) > 0
        ? controls.getBoundingClientRect()
        : null;
    const cutout = button
      ? [
          (button.left - left) / innerWidth,
          (button.top - top) / innerHeight,
          button.width / innerWidth,
          button.height / innerHeight,
        ]
      : [];
    const signature = rect.concat(cutout).join();
    if (previous !== signature) {
      previous = signature;
      send("layout", { rect, cutout });
    }
    frame = requestAnimationFrame(layout);
  }
  let preparing: number | undefined, seeked: number | undefined;
  function move(m: VideoMove) {
    if (!active || !started || m.id !== videoId) return;
    preparing = m.prepare;
    if (preparing) videoControl.expect(preparing, token);
    const resume = m.resume !== undefined && m.resume === seeked;
    seeked = undefined;
    send("transport", {
      ...(preparing && { prepare: preparing }),
      resume,
      at: Math.max(m.at, Date.now()),
      seconds: positionAt(m),
      playing: m.playing,
    });
  }
  videoControl.players.add(move);
  function arm(time: number) {
    at = time;
    if (!prepared || started) return;
    started = true;
    send("start", { at, muted: muted(), shared: !!cue });
    const last = videoId === undefined ? undefined : videoControl.last(videoId);
    if (last) move(last);
  }
  function show(time: number) {
    arm(time);
    if (prepared && !visible) {
      visible = true;
      reveal();
    }
  }
  function event(e: Event) {
    const detail = (e as CustomEvent).detail;
    if (detail?.token !== token || !active) return;
    if (preparing && detail.event === "seeked:" + preparing) {
      seeked = preparing;
      preparing = undefined;
      videoControl.ready(seeked, token);
      return;
    }
    if (detail.event === "error") return fail();
    if (detail.event === "ended" && started) ended();
    if (detail.event !== "ready" || prepared) return;
    prepared = true;
    clearTimeout(timeout);
    if (cue) videoStarts.decodedFrame(cue.id);
    if (!cue) show(Date.now());
    else if (at !== undefined) {
      if (at <= Date.now()) show(at);
      else arm(at);
    }
  }
  const timeout = setTimeout(fail, 5000);
  const cancel = cue
    ? videoStarts.when(cue.id, cue.target, show, arm)
    : undefined;
  window.addEventListener("epsilon-video", event);
  send("prepare", { ...movie, muted: muted() });
  layout();
  function dispose() {
    if (!active) return;
    window.removeEventListener("epsilon-video", event);
    clearTimeout(timeout);
    videoControl.ready(preparing, token);
    videoControl.players.delete(move);
    cancel?.();
    cancelAnimationFrame(frame);
    send("stop");
    active = false;
  }
  return {
    dispose,
    mute: () => {
      if (started) send("mute", { muted: muted() });
    },
  };
}

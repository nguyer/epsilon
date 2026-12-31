import { sharedLeadMs } from "./presentation-clock";
import { useLayoutEffect, useRef } from "react";
import { z } from "zod";
import { action, type AudioDesk, type AudioAction } from "./audio-desk";
import type { LocalShare } from "./local-share";
import type { State } from "./LocalControl";

const id = z.string().max(512);
const seconds = z.number().min(-2).max(604800);
export const timeline = z.object({
  at: z.number().finite(),
  token: id,
  item: id,
  index: z.number().int().nonnegative(),
  track: id.optional(),
  pad: id.optional(),
  padTime: seconds.optional(),
  scheduledFrom: seconds.optional(),
  position: seconds,
  playing: z.boolean(),
  fading: z.boolean(),
});
export type Timeline = z.infer<typeof timeline>;
const command = z.object({ token: id, action });
export function sample(desk: AudioDesk, at: number): Timeline | undefined {
  const p = desk.parts,
    program = p.program?.();
  if (!program) return;
  const entry = p.entry?.(),
    bar = p.bar?.()?.state,
    clock = p.clock?.(),
    pad = p.pad?.();
  if (
    program.id &&
    (!entry ||
      !bar?.ready ||
      bar.loading ||
      bar.buffering ||
      bar.working ||
      !clock)
  )
    return;
  return {
    at,
    token: desk.token,
    item: program.id,
    index: entry?.index ?? 0,
    track: p.source?.()?.selector.selected,
    pad: pad?.selector.selected,
    padTime: pad?.voice?.playing ? pad.voice.timelinePosition : undefined,
    scheduledFrom: clock?.scheduledFrom,
    position: clock?.position ?? 0,
    playing: clock?.playing ?? false,
    fading: !!bar?.fading,
  };
}

// Correct discontinuities immediately. Smaller drift must persist across
// samples, so a delayed packet or a native output poll won't cause a skip.
export class Drift {
  private since?: number;
  private corrected = -Infinity;
  reset() {
    this.since = undefined;
    this.corrected = -Infinity;
  }
  check(error: number, now: number, playing: boolean, loop = false) {
    const gap = Math.abs(error);
    if (gap < (playing ? (loop ? 0.09 : 0.035) : 0.035)) {
      this.since = undefined;
      return false;
    }
    this.since ??= now;
    if (
      playing &&
      gap < 0.45 &&
      (now - this.since < 900 || now - this.corrected < 3000)
    )
      return false;
    if (playing && now - this.corrected < 300) return false;
    this.since = undefined;
    this.corrected = now;
    return true;
  }
}
export class Follower {
  track = new Drift();
  pad = new Drift();
  token = "";
  private padBusy = false;
  private lastFade = false;
  follow(desk: AudioDesk, t: Timeline, now: number) {
    const age = (now - t.at) / 1000;
    if (age > 2 || age < -0.25) return;
    const p = desk.parts,
      program = p.program?.();
    if (!program) return;
    if (this.token !== t.token) {
      this.token = t.token;
      this.track.reset();
      this.pad.reset();
      this.lastFade = false;
    }
    if (program.id !== t.item) {
      program.choose(t.item);
      return;
    }
    if (!t.item) return;
    const entry = p.entry?.();
    if (!entry) return;
    if (entry.index !== t.index) {
      entry.choose(t.index);
      return;
    }
    const source = p.source?.();
    if (t.track !== undefined && source?.selector.selected !== t.track) {
      desk.apply({ type: "select", bank: "track", id: t.track });
      return;
    }
    const bar = p.bar?.()?.state;
    if (!bar?.ready || bar.working || bar.buffering || bar.loading) return;
    if (t.fading) {
      if (!this.lastFade) desk.apply({ type: "fade" });
      this.lastFade = true;
      return;
    }
    this.lastFade = false;
    const pad = p.pad?.();
    if (pad && pad.selector.selected !== t.pad && t.pad !== undefined) {
      desk.apply({ type: "select", bank: "pad", id: t.pad });
    } else if (pad?.ready && !this.padBusy) {
      const voice = pad.voice;
      if (t.padTime === undefined) {
        if (voice) pad.toggle();
      } else if (!voice) pad.toggle(Date.now() - (t.padTime + age) * 1000);
      else if (voice.playing && voice.duration) {
        const phase = (t.padTime + age) % voice.duration;
        const gap = phase - voice.timelinePosition;
        const drift = gap - Math.round(gap / voice.duration) * voice.duration;
        if (
          !(Math.abs(drift) < 0.16 && voice.steer(drift)) &&
          this.pad.check(drift, now, true, true)
        ) {
          this.padBusy = true;
          void voice
            .alignPlayback(Math.max(0, phase), true, {
              seconds: 0.03,
              eased: true,
            })
            .catch(() => {})
            .finally(() => {
              this.padBusy = false;
            });
        }
      }
    }
    const clock = p.clock?.();
    if (!clock) return;
    const target = t.position + (t.playing ? age : 0);
    if (t.playing && target >= bar.duration) return;
    const delta = target - clock.position;
    if (
      t.playing &&
      clock.playing &&
      Math.abs(delta) < 0.16 &&
      clock.steer?.(delta)
    ) {
      this.track.reset();
      return;
    }
    if (
      clock.playing !== t.playing ||
      this.track.check(delta, now, t.playing)
    ) {
      clock.align(target, t.playing, t.scheduledFrom);
    }
  }
}

type Peer = NonNullable<State["controllers"]>[number];
function send(s: LocalShare, payload: unknown) {
  return s.collaboration.sendAudio(JSON.stringify(payload));
}
function listen(s: LocalShare, read: (data: Record<string, unknown>) => void) {
  const receive = (e: Event) => {
    const msg = (e as CustomEvent).detail;
    if (msg && typeof msg === "object") read(msg);
  };
  s.collaboration.addEventListener("audio", receive);
  return () => s.collaboration.removeEventListener("audio", receive);
}
function publisher(
  desk: AudioDesk,
  now: () => number,
  emit: (t: Timeline) => void,
) {
  let last: Timeline | undefined;
  return () => {
    const t = sample(desk, now());
    if (!t) return;
    const dt = last ? (t.at - last.at) / 1000 : 0;
    if (
      last &&
      dt >= 0 &&
      dt < (t.playing ? 0.2 : 0.4) &&
      t.token === last.token &&
      t.item === last.item &&
      t.index === last.index &&
      t.track === last.track &&
      t.pad === last.pad &&
      t.playing === last.playing &&
      t.fading === last.fading &&
      (t.padTime === undefined) === (last.padTime === undefined) &&
      Math.abs(t.position - last.position - (t.playing ? dt : 0)) < 0.04
    )
      return;
    emit(t);
    last = t;
  };
}

// One transport per presentation. Even if another device plays the music,
// only the host elects the time source and forwards that source's frames.
export function useSharedTransport(
  desk: AudioDesk,
  hosting: boolean,
  local: boolean,
  controllers: Peer[] | undefined,
  upstream?: LocalShare,
  leader?: LocalShare,
) {
  useLayoutEffect(() => {
    if (!local || !upstream) return;
    const receiver = new Follower();
    let leading = false;
    const route = (action: AudioAction) => {
      send(upstream, { transportRequest: { token: receiver.token, action } });
    };
    desk.forward = route;
    const now = () => Date.now() - upstream.clockOffset;
    const publish = publisher(desk, now, (t) =>
      send(upstream, { timeline: t }),
    );
    const cleanup = listen(upstream, (data) => {
      if (data?.conduct === true) {
        if (!leading) desk.parts.program?.()?.lead?.();
        desk.startLead = sharedLeadMs / 1000;
        leading = true;
        desk.forward = undefined;
        publish();
      } else if (data?.timeline) {
        const frame = timeline.safeParse(data.timeline);
        if (!frame.success) return;
        desk.startLead = undefined;
        leading = false;
        desk.forward = route;
        receiver.follow(desk, frame.data, now());
      }
    });
    const timer = setInterval(() => {
      if (leading) publish();
    }, 40);
    return () => {
      clearInterval(timer);
      desk.startLead = undefined;
      cleanup();
      desk.forward = undefined;
    };
  }, [desk, local, upstream]);
  const hostFollower = useRef(new Follower());
  useLayoutEffect(() => {
    if (!local || !leader) return;
    const receiver = (hostFollower.current = new Follower());
    desk.forward = (action) => {
      send(leader, { token: receiver.token, action });
    };
    return () => {
      desk.forward = undefined;
    };
  }, [local, leader, desk]);
  useLayoutEffect(() => {
    if (!hosting || !controllers?.length) return;
    const outputs = controllers.filter(
      (c) => c.audio?.music && c.share !== leader,
    );
    if (!outputs.length && !leader) return;
    if (outputs.length && !leader) desk.startLead = sharedLeadMs / 1000;
    const broadcast = (t: Timeline) => {
      for (const c of outputs) send(c.share, { timeline: t });
    };
    const publish = publisher(desk, Date.now, broadcast);
    const remove = outputs.map((c) =>
      listen(c.share, (data) => {
        if (!data?.transportRequest) return;
        const result = command.safeParse(data.transportRequest);
        if (!result.success) return;
        const { token, action } = result.data;
        if (action.type === "mix" || action.type === "reconnect") return;
        if (leader) send(leader, result.data);
        else if (local && token === desk.token) desk.apply(action);
      }),
    );
    if (leader)
      remove.push(
        listen(leader, (data) => {
          if (!data?.timeline) return;
          const result = timeline.safeParse(data.timeline);
          if (result.success) {
            if (local)
              hostFollower.current.follow(desk, result.data, Date.now());
            broadcast(result.data);
          }
        }),
      );
    const tick = () => {
      if (leader) send(leader, { conduct: true });
      else if (local) publish();
    };
    tick();
    const timer = setInterval(tick, leader ? 500 : 40);
    return () => {
      clearInterval(timer);
      desk.startLead = undefined;
      remove.forEach((fn) => fn());
    };
  }, [desk, hosting, local, controllers, leader]);
}

import {
  createContext,
  useContext,
  useLayoutEffect,
  useEffect,
  useRef,
} from "react";
import { z } from "zod";
import type { ServiceChannel } from "./service-channel";
const name = z.string().max(512);
const gain = z.number().min(0).max(2);
const choice = z.object({ id: name, name, disabled: z.boolean().optional() });
const channel = z.object({
  id: name,
  name,
  volume: gain,
  muted: z.boolean(),
  solo: z.boolean().optional(),
  silent: z.boolean().optional(),
  level: z.number(),
  route: name.optional(),
  output: name.optional(),
});
const bank = z.object({
  channels: z.array(channel).max(150),
  outputs: z.number().int().min(0).max(128),
  locked: z.boolean().optional(),
});
const selector = z.object({
  selected: name,
  choices: z.array(choice).max(500),
});
const transport = z.object({
  mixer: z.boolean(),
  ready: z.boolean(),
  loading: z.boolean(),
  buffering: z.boolean(),
  working: z.boolean(),
  playing: z.boolean(),
  position: z.number(),
  duration: z.number(),
  fading: z.boolean(),
  active: z.boolean(),
  notice: name.optional(),
});
export const audioState = z.object({
  token: name,
  device: name.optional(),
  title: name,
  bar: transport.optional(),
  track: bank.optional(),
  pad: bank.optional(),
  source: selector.optional(),
  pads: selector.optional(),
  padReady: z.boolean().optional(),
  padActive: z.boolean().optional(),
  padFading: z.boolean().optional(),
});
export type DeskState = z.infer<typeof audioState>;
type Bank = z.infer<typeof bank>;
type Selector = z.infer<typeof selector>;
export const action = z.discriminatedUnion("type", [
  z.object({
    type: z.enum(["play", "pause", "stop", "fade", "padToggle", "reconnect"]),
  }),
  z.object({ type: z.literal("seek"), seconds: z.number().nonnegative() }),
  z.object({
    type: z.literal("select"),
    bank: z.enum(["pad", "track"]),
    id: name,
  }),
  z.object({
    type: z.literal("mix"),
    bank: z.enum(["pad", "track"]),
    id: name,
    change: z.union([
      z.object({ volume: gain }),
      z.object({ muted: z.boolean() }),
      z.object({ solo: z.boolean() }),
      z.object({ route: z.string().regex(/^(default|mono:\d+|stereo:\d+)$/) }),
    ]),
  }),
]);
export type AudioAction = z.infer<typeof action>;
type Strip = Bank["channels"][number] & {
  setVolume: (v: number) => void;
  toggleMute: () => void;
  toggleSolo?: () => void;
  routeTo?: (route: string) => void;
};
export type MixBank = Omit<Bank, "channels"> & {
  channels: Strip[];
  reconnect?: () => void;
};
export type PlaybackClock = {
  position: number;
  playing: boolean;
  steer?: (error: number) => boolean;
  scheduledFrom?: number;
  align: (position: number, playing: boolean, from?: number) => void;
};
type Part = {
  program: { id: string; lead?: () => void; choose: (id: string) => void };
  entry: { index: number; choose: (index: number) => void };
  clock: PlaybackClock;
  bar: {
    state: z.infer<typeof transport>;
    toggle?: () => void;
    stop?: () => void;
    seek?: (n: number) => void;
    fade?: () => void;
  };
  track: MixBank;
  pad: {
    bank: MixBank;
    selector: Selector;
    ready: boolean;
    active: boolean;
    fading?: boolean;
    voice?: import("../audio/engine").RehearsalEngine;
    toggle: (startAt?: number) => void;
    choose: (value: string) => void;
  };
  source: { selector: Selector; choose: (value: string) => void };
};
type Parts = { [K in keyof Part]?: () => Part[K] | undefined };
export function adjust(
  bank: MixBank,
  edit: Extract<AudioAction, { type: "mix" }>,
) {
  const strip = bank.channels.find((c) => c.id === edit.id);
  if (!strip) return;
  const v = edit.change;
  if ("volume" in v) strip.setVolume(v.volume);
  else if ("muted" in v) {
    if (v.muted !== strip.muted) strip.toggleMute();
  } else if ("solo" in v) {
    if (v.solo !== strip.solo) strip.toggleSolo?.();
  } else if (!bank.locked) {
    const [kind, n] = v.route.split(":");
    if (
      v.route === "default"
        ? edit.bank === "track"
        : Number(n) + (kind === "mono" ? 1 : 2) <= bank.outputs &&
          (kind === "mono" || Number(n) % 2 === 0)
    )
      strip.routeTo?.(v.route);
  }
}
export class AudioDesk {
  parts: Parts = {};
  startLead?: number;
  // Only followers redirect transport gestures. Mix and output routing stay local.
  forward?: (command: AudioAction) => void;
  dispatch(command: AudioAction, local: () => void) {
    if (this.forward) this.forward(command);
    else local();
  }
  title?: () => string;
  token = "";
  snapshot(mixer: boolean): DeskState {
    const pad = this.parts.pad?.();
    return {
      token: this.token,
      title: (this.title?.() ?? "").slice(0, 512),
      bar: this.parts.bar?.()?.state,
      padReady: pad?.ready,
      padActive: pad?.active,
      padFading: pad?.fading,
      ...(mixer
        ? {
            track: this.parts.track?.(),
            pad: pad?.bank,
            pads: pad?.selector,
            source: this.parts.source?.()?.selector,
          }
        : {}),
    };
  }
  apply(raw: unknown) {
    const parsed = action.safeParse(raw);
    if (!parsed.success) return;
    const cmd = parsed.data;
    const bar = this.parts.bar?.();
    if (!bar) return;
    const state = bar.state;
    if (cmd.type === "padToggle") {
      const pads = this.parts.pad?.();
      if (pads?.ready) pads.toggle();
    } else if (cmd.type === "fade") {
      if (!state.fading && (state.playing || state.active)) bar.fade?.();
    } else if (cmd.type === "select") {
      const part =
        cmd.bank === "track" ? this.parts.source?.() : this.parts.pad?.();
      if (part?.selector.choices.some((c) => !c.disabled && c.id === cmd.id))
        part.choose(cmd.id);
    } else if (cmd.type === "mix") {
      const b =
        cmd.bank === "track" ? this.parts.track?.() : this.parts.pad?.()?.bank;
      if (b) adjust(b, cmd);
    } else if (cmd.type === "reconnect") this.parts.track?.()?.reconnect?.();
    else if (state.ready && !state.loading && !state.working) {
      if (cmd.type === "seek")
        bar.seek?.(Math.min(cmd.seconds, state.duration));
      else if (cmd.type === "stop") bar.stop?.();
      else if ((cmd.type === "play") !== state.playing) bar.toggle?.();
    }
  }
}
export const DeskContext = createContext<AudioDesk | null>(null);
export function useDeskPart<K extends keyof Part>(
  key: K,
  read: () => Part[K] | undefined,
) {
  const desk = useContext(DeskContext);
  const current = useRef(read);
  useLayoutEffect(() => {
    current.current = read;
  });
  useLayoutEffect(() => {
    if (!desk) return;
    const fn = () => current.current();
    // Standalone slide timing also reads this desk on plain HTTP LAN origins.
    // Without a session token, remote commands stay disabled.
    if (key === "bar") desk.token = crypto.randomUUID?.() ?? "";
    Object.assign(desk.parts, { [key]: fn });
    return () => {
      if (desk.parts[key] === fn) delete desk.parts[key];
    };
  }, [desk, key]);
}
export function useAudioHost(
  desk: AudioDesk,
  clients?: { share: { collaboration: ServiceChannel }; outputId?: string }[],
  upstream?: ServiceChannel,
  device?: string,
) {
  useEffect(() => {
    if (!clients?.length) return;
    let remote: DeskState | undefined;
    function receiveDesk(event: Event) {
      const parsed = audioState.safeParse((event as CustomEvent).detail);
      if (parsed.success) remote = { ...parsed.data, device };
    }
    upstream?.addEventListener("audio", receiveDesk);
    const subs = clients
      .filter((c) => !c.outputId)
      .map(({ share }) => {
        const ch = share.collaboration;
        let mixer = false,
          last = "";
        function receive(event: Event) {
          if (!ch.editable) return;
          const msg = (event as CustomEvent).detail;
          if (typeof msg?.mixer === "boolean") {
            mixer = msg.mixer;
            upstream?.requestMixer(ch, mixer);
            last = "";
          }
          if (upstream) {
            const parsed = action.safeParse(msg?.action);
            if (parsed.success && remote?.token && remote.token === msg.token)
              upstream.sendAudio(
                JSON.stringify({ token: remote.token, action: parsed.data }),
              );
          } else if (desk.token && msg?.token === desk.token)
            desk.apply(msg.action);
        }
        ch.addEventListener("audio", receive);
        return {
          ch,
          receive,
          update: (get: (mix: boolean) => string) => {
            if (!ch.editable) return;
            const value = get(mixer);
            if (value !== last && ch.sendAudio(value)) last = value;
          },
        };
      });
    function publish() {
      if (upstream && !remote) return;
      function snapshot(mix: boolean) {
        if (!remote) return desk.snapshot(mix);
        return mix
          ? remote
          : {
              ...remote,
              track: undefined,
              pad: undefined,
              pads: undefined,
              source: undefined,
            };
      }
      let basic: string | undefined, full: string | undefined;
      for (const s of subs)
        s.update((mix) =>
          mix
            ? (full ??= JSON.stringify(snapshot(true)))
            : (basic ??= JSON.stringify(snapshot(false))),
        );
    }
    const timer = setInterval(publish, 125);
    publish();
    return () => {
      clearInterval(timer);
      upstream?.removeEventListener("audio", receiveDesk);
      for (const s of subs) {
        upstream?.requestMixer(s.ch, false);
        s.ch.removeEventListener("audio", s.receive);
      }
    };
  }, [desk, clients, upstream, device]);
}

import { DeskContext, useDeskPart } from "../slides/audio-desk";
import { flushSync } from "react-dom";
import { audioOptions, useAudioOptions } from "../audio/options";
import { appStorage } from "../platform/preferences";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  arrangementAudioInput,
  type MusicalKey,
  type OutputRoute,
  type Pad,
  type PartRouting,
  type Resource,
} from "@church/music-model";
import { z } from "zod";
import { api } from "../api";
import { useChartAction } from "./ChartControls";
import { AppIcon } from "../AppIcon";
import { t as tr, getLanguage } from "../i18n";
import { type RehearsalEngine } from "../audio/engine";
import { compressedKind, supportsNativeDecode } from "../audio/native-decoder";
import { isWav } from "../audio/preparation";
import {
  cachedPartRoutes,
  loadPartRoutes,
  subscribePartRoutes,
} from "../audio/preferences";
import {
  parseRoute,
  playbackRoute,
  preferredRoute,
  routeLabel,
  routeValue,
} from "../audio/routing";
import { RouteOptions } from "../AudioPartRouting";
import { MixerChannelName } from "../MixerChannelName";
import { VolumeFader } from "../VolumeFader";
import {
  padChannelName,
  padForTarget,
  padParts,
  padResources,
  readCatalog,
  type PadTarget,
} from "./pad-selection";

import { type SavedAudio } from "../audio/device-store";
import { serviceAudioSaved } from "./offline-status";

const settingsInput = z.object({
  choices: z.record(z.string(), z.string()).default({}),
  mix: arrangementAudioInput.default(() => arrangementAudioInput.parse({})),
});
type Settings = z.infer<typeof settingsInput>;
type PadVoice = {
  player: RehearsalEngine;
  song: string;
  padId: string;
  resourceKey: string;
  key: MusicalKey;
  parts: Resource[];
  routes: Map<string, string>;
};
type PadLoad = {
  resourceKey: string;
  player: RehearsalEngine;
  abort: AbortController;
  ready: Promise<void>;
  requestedSong?: string;
};

const upcomingSourceBudget = 64 * 1024 * 1024;
const upcomingDecodedBudgetMiB = 128;

function padResourceKey(
  pad: Pad,
  musicalKey: MusicalKey | undefined,
  offline: boolean,
  parts: Resource[],
) {
  return JSON.stringify([
    pad.id,
    musicalKey,
    offline,
    parts.map(({ id, bytes, mime }) => [id, bytes, mime]),
  ]);
}

function disposePadLoad(load: PadLoad | null) {
  load?.abort.abort();
  load?.player.dispose();
}

function readSettings(storageKey: string) {
  try {
    return settingsInput.parse(
      JSON.parse(appStorage().getItem(storageKey) ?? "{}"),
    );
  } catch {
    return settingsInput.parse({});
  }
}

const padUpdate = "epsilon-pad-update";
export function usePadRevision() {
  const [revision, update] = useState(0);
  useEffect(() => {
    const refresh = () => update((v) => v + 1);
    window.addEventListener(padUpdate, refresh);
    return () => window.removeEventListener(padUpdate, refresh);
  }, []);
  return revision;
}
export function savedPadResources(
  user: string,
  targets: PadTarget[],
  app: "charts" | "slides" = "slides",
) {
  const key = "epsilon.charts.pads." + user;
  const settings = readSettings("epsilon." + app + ".pads." + user);
  return audioOptions(user).pad
    ? padResources(readCatalog(key + ".catalog"), settings.choices, targets)
    : [];
}
export async function refreshSharedPads(user: string, signal: AbortSignal) {
  const pads = await api<Pad[]>("/pads", "GET", undefined, signal);
  signal.throwIfAborted();
  const key = "epsilon.charts.pads." + user + ".catalog";
  const value = JSON.stringify(
    pads.map((p) => ({ ...p, trashedResources: [] })),
  );
  if (appStorage().getItem(key) !== value) {
    appStorage().setItem(key, value);
    window.dispatchEvent(new Event(padUpdate));
  }
}
export function selectedPads(user: string, parts: Resource[]) {
  const ids = new Set(parts.map((r) => r.id));
  const pads = readCatalog("epsilon.charts.pads." + user + ".catalog")
    .map((p) => ({ ...p, resources: p.resources.filter((r) => ids.has(r.id)) }))
    .filter((p) => p.resources.length);
  return { pads, choices: readSettings("epsilon.slides.pads." + user).choices };
}
export function useChartPads({
  sessionPads,
  app = "charts",
  userId,
  song,
  arrangementId,
  musicalKey,
  next,
  playbackEnabled,
  offline,
  savedAudio,
  createPlayer,
}: {
  sessionPads?: { pads: Pad[]; choices: Record<string, string> };
  app?: "charts" | "slides";
  userId: string;
  song?: string;
  arrangementId?: string;
  musicalKey?: MusicalKey;
  next?: PadTarget;
  playbackEnabled: boolean;
  offline: boolean;
  savedAudio: SavedAudio[];
  createPlayer: () => RehearsalEngine;
}) {
  const storageKey = "epsilon." + app + ".pads." + userId;
  const options = useAudioOptions();
  const [saved, setSettings] = useState(() => readSettings(storageKey));
  const [sessionChoices, setSessionChoices] = useState<Record<string, string>>(
    {},
  );
  const settings = {
    ...saved,
    choices: sessionPads
      ? { ...sessionPads.choices, ...sessionChoices }
      : saved.choices,
    enabled: options.pad,
    seconds: options.seconds,
    eased: options.eased,
  };
  const catalogKey = "epsilon.charts.pads." + userId + ".catalog";
  const routingApp = app === "slides" ? options.slidesRoutes : "charts";
  const [library, setCatalog] = useState(() => readCatalog(catalogKey));
  const catalog = sessionPads?.pads ?? library;
  const [defaultRoutes, setDefaultRoutes] = useState<PartRouting>(() =>
    cachedPartRoutes(userId, routingApp),
  );
  const [catalogError, setCatalogError] = useState("");
  const [playbackError, setPlaybackError] = useState("");
  const [playingSong, setPlayingSong] = useState<string>();
  const active = playingSong !== undefined;
  const previousPad = active && playingSong !== song;
  const [loading, setLoading] = useState(false);
  const [warmedKey, setWarmedKey] = useState<string>();
  const [preparation, setPreparation] = useState<{
    key: string;
    status: "loading" | "ready" | "failed";
  }>();
  const [fade, setFade] = useState<{
    clock: AudioContext;
    startsAt: number;
    seconds: number;
  }>();
  useEffect(() => {
    if (!fade) return;
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      if (!fade) return;
      const left = fade.startsAt + fade.seconds - fade.clock.currentTime;
      if (left <= 0 || fade.clock.state === "closed")
        setFade((value) => (value === fade ? undefined : value));
      else timer = setTimeout(check, Math.max(30, left * 1000));
    }
    check();
    return () => clearTimeout(timer);
  }, [fade]);
  const [channels, setChannels] = useState(2);
  const current = useRef<PadVoice>(null);
  const outgoing = useRef(new Set<PadVoice>());
  const pending = useRef<PadLoad>(null);
  const prepared = useRef<PadLoad>(null);
  const upcoming = useRef<PadLoad>(null);
  const newest = useRef(settings);
  newest.current = settings;
  const defaults = useRef(defaultRoutes);
  defaults.current = defaultRoutes;

  const [catalogOpen, setCatalogOpen] = useState(false);
  useEffect(() => {
    if (!playbackEnabled || offline || (!catalogOpen && !settings.enabled))
      return;
    const abort = new AbortController();
    void api<Pad[]>("/pads", "GET", undefined, abort.signal)
      .then((pads) => {
        if (abort.signal.aborted) return;
        const catalog = pads.map((pad) => ({ ...pad, trashedResources: [] }));
        setCatalog(catalog);
        setCatalogError("");
        try {
          appStorage().setItem(catalogKey, JSON.stringify(catalog));
          window.dispatchEvent(new Event(padUpdate));
        } catch {}
      })
      .catch((error: Error) => {
        if (!abort.signal.aborted) setCatalogError(error.message);
      });
    void loadPartRoutes(routingApp)
      .then(({ routes }) => {
        if (!abort.signal.aborted) setDefaultRoutes(routes);
      })
      .catch(() => {});
    return () => abort.abort();
  }, [
    playbackEnabled,
    offline,
    catalogOpen,
    settings.enabled,
    catalogKey,
    routingApp,
  ]);
  useEffect(() => {
    setDefaultRoutes(cachedPartRoutes(userId, routingApp));
    return subscribePartRoutes(userId, routingApp, setDefaultRoutes);
  }, [userId, routingApp]);
  useEffect(() => {
    for (const voice of [current.current, ...outgoing.current])
      if (voice) configure(voice, newest.current);
  }, [defaultRoutes]);

  function configure(voice: PadVoice, value: Settings) {
    voice.player.setMaster(value.mix.masterMuted ? 0 : value.mix.master);
    const solo = [];
    for (const part of voice.parts) {
      const mix = value.mix.tracks[part.id];
      const preferred = preferredRoute(part, defaults.current, value.mix);
      const route = routeValue(preferred);
      if (voice.routes.get(part.id) !== route) {
        voice.player.setPreferredRoute(part.id, preferred);
        voice.routes.set(part.id, route);
      }
      voice.player.setTrack(part.id, mix?.volume ?? 1, mix?.muted ?? false);
      if (mix?.solo) solo.push(part.id);
    }
    voice.player.setSoloTracks(solo);
  }
  function change(patch: Partial<Settings>) {
    const value = { ...newest.current, ...patch };
    newest.current = value;
    if (sessionPads && patch.choices && arrangementId) {
      const choice = patch.choices[arrangementId];
      setSessionChoices((prev) => ({ ...prev, [arrangementId]: choice }));
    }
    const persisted = settingsInput.parse(
      sessionPads ? { ...value, choices: saved.choices } : value,
    );
    setSettings(persisted);
    try {
      appStorage().setItem(storageKey, JSON.stringify(persisted));
      if (patch.choices) window.dispatchEvent(new Event(padUpdate));
    } catch {}
    if (current.current) configure(current.current, value);
    for (const voice of outgoing.current) configure(voice, value);
  }
  function disposeAll() {
    const load = pending.current;
    pending.current = null;
    disposePadLoad(load);
    disposePadLoad(prepared.current);
    prepared.current = null;
    disposePadLoad(upcoming.current);
    upcoming.current = null;
    current.current?.player.dispose();
    current.current = null;
    for (const voice of outgoing.current) voice.player.dispose();
    outgoing.current.clear();
  }
  useEffect(() => () => disposeAll(), []);
  useEffect(() => {
    if (playbackEnabled && settings.enabled) return;
    if (!playbackEnabled) {
      disposeAll();
      setLoading(false);
      setFade(undefined);
      setPlayingSong(undefined);
      return;
    }
    cancelLoad();
    if (current.current) fadeOut(current.current);
  }, [playbackEnabled, settings.enabled]);

  const pad =
    arrangementId && musicalKey
      ? padForTarget(catalog, settings.choices, { arrangementId, musicalKey })
      : undefined;
  const parts = padParts(pad, musicalKey);
  const canStart =
    !!parts.length && (!offline || serviceAudioSaved(parts, savedAudio));
  const resourceKey =
    playbackEnabled && settings.enabled && song && canStart && pad
      ? padResourceKey(pad, musicalKey, offline, parts)
      : undefined;
  const nextPad =
    settings.enabled && playbackEnabled && next
      ? padForTarget(catalog, settings.choices, next)
      : undefined;
  const nextParts = padParts(nextPad, next?.musicalKey);
  const [nativeDecode, setNativeDecode] = useState(false);
  useEffect(() => {
    void supportsNativeDecode().then(setNativeDecode);
  }, []);
  const nextResourceKey =
    nextPad &&
    nextParts.length &&
    (nextParts.every(
      (part) => isWav(part) || (nativeDecode && compressedKind(part)),
    ) ||
      nextParts.reduce((total, part) => total + part.bytes, 0) <=
        upcomingSourceBudget) &&
    (!offline || serviceAudioSaved(nextParts, savedAudio))
      ? padResourceKey(nextPad, next?.musicalKey, offline, nextParts)
      : undefined;
  const selection = useRef({ song, resourceKey, parts, nextParts, offline });
  selection.current = { song, resourceKey, parts, nextParts, offline };

  function preparePad(
    key: string,
    resources: Resource[],
    cacheOnly: boolean,
    mode: "playback" | "selected" | "upcoming",
  ): PadLoad {
    const player = createPlayer();
    const abort = new AbortController();
    return {
      resourceKey: key,
      player,
      abort,
      ready: player.load(resources, abort.signal, () => {}, {
        cacheOnly,
        priority: mode === "playback" ? "playback" : "background",
        maxDecodedMiB:
          mode === "upcoming" ? upcomingDecodedBudgetMiB : undefined,
      }),
    };
  }

  useEffect(() => {
    const { parts, offline } = selection.current;
    const requested = pending.current;
    if (
      requested &&
      (requested.requestedSong !== song ||
        requested.resourceKey !== resourceKey)
    )
      cancelLoad();
    if (prepared.current?.resourceKey !== resourceKey) {
      disposePadLoad(prepared.current);
      prepared.current = null;
    }
    if (
      !resourceKey ||
      prepared.current ||
      pending.current?.resourceKey === resourceKey ||
      (current.current?.song === song &&
        current.current?.resourceKey === resourceKey)
    )
      return;
    function watchSelected(load: PadLoad, retry: () => void) {
      prepared.current = load;
      setPreparation({
        key: load.resourceKey,
        status:
          load === warm && warmedKey === load.resourceKey ? "ready" : "loading",
      });
      void load.ready
        .then(() => {
          if (prepared.current === load) {
            if (load.player.nativeOutput)
              setChannels(load.player.outputChannels);
            setPreparation({ key: load.resourceKey, status: "ready" });
          }
        })
        .catch(() => {
          if (prepared.current !== load) return;
          prepared.current = null;
          disposePadLoad(load);
          retry();
        });
    }
    const failed = () => {
      // Leave a failed preparation available for a manual retry.
      setPreparation({ key: resourceKey, status: "failed" });
    };
    function prepareSelected(key: string) {
      try {
        watchSelected(preparePad(key, parts, offline, "selected"), failed);
      } catch {
        failed();
      }
    }
    const warm = upcoming.current;
    if (warm?.resourceKey === resourceKey) {
      upcoming.current = null;
      watchSelected(warm, () => prepareSelected(warm.resourceKey));
    } else {
      prepareSelected(resourceKey);
    }
  }, [resourceKey, song, createPlayer]);

  const preparingSelected =
    !!resourceKey &&
    (preparation?.key !== resourceKey || preparation.status === "loading");
  useEffect(() => {
    if (!upcoming.current || upcoming.current.resourceKey !== nextResourceKey) {
      setWarmedKey(undefined);
      disposePadLoad(upcoming.current);
      upcoming.current = null;
    }
    if (
      !nextResourceKey ||
      nextResourceKey === resourceKey ||
      upcoming.current ||
      preparingSelected
    )
      return;
    const { nextParts, offline } = selection.current;
    try {
      const warm = preparePad(nextResourceKey, nextParts, offline, "upcoming");
      upcoming.current = warm;
      void warm.ready
        .then(() => {
          if (upcoming.current === warm) setWarmedKey(warm.resourceKey);
        })
        .catch(() => {
          if (upcoming.current !== warm) return;
          upcoming.current = null;
          disposePadLoad(warm);
        });
    } catch {
      // The selected pad can still be prepared normally when the song opens.
    }
  }, [nextResourceKey, resourceKey, preparingSelected, createPlayer]);

  function cancelLoad() {
    const load = pending.current;
    if (!load) return;
    pending.current = null;
    disposePadLoad(load);
    setLoading(false);
  }
  function fadeOut(
    voice: PadVoice,
    scheduled?: { when: number; seconds: number; eased: boolean },
  ) {
    current.current = null;
    outgoing.current.add(voice);
    const { seconds, eased } = scheduled ?? newest.current;
    if (!scheduled) {
      const clock = voice.player.outputContext;
      setFade(
        seconds > 0
          ? { clock, startsAt: clock.currentTime, seconds }
          : undefined,
      );
    }
    voice.player.releaseLoop(
      seconds,
      eased,
      () => {
        outgoing.current.delete(voice);
        if (
          voice.resourceKey === selection.current.resourceKey &&
          !prepared.current &&
          !pending.current &&
          !current.current
        ) {
          // Keep one decoded pad ready for a repeat without rereading its files.
          voice.player.stop();
          voice.player.setMetering(false);
          prepared.current = {
            resourceKey: voice.resourceKey,
            player: voice.player,
            abort: new AbortController(),
            ready: Promise.resolve(),
          };
        } else {
          voice.player.dispose();
        }
        setPlayingSong(
          current.current?.song ?? [...outgoing.current].at(-1)?.song,
        );
      },
      scheduled?.when,
    );
  }
  const desk = useContext(DeskContext);
  async function toggle(startAt?: number) {
    setPlaybackError("");
    if (pending.current) return;
    const previous = current.current;
    if (
      previous &&
      (previous.song === song || !canStart || !settings.enabled)
    ) {
      fadeOut(previous);
      return;
    }
    if (!song || !musicalKey || !pad || !resourceKey) return;
    let load: PadLoad | undefined;
    try {
      if (prepared.current?.resourceKey === resourceKey) {
        load = prepared.current;
        prepared.current = null;
      } else {
        load = preparePad(resourceKey, parts, offline, "playback");
      }
      load.requestedSong = song;
      pending.current = load;
      setLoading(true);
      const { player } = load;
      // Unlock during the tap even if preparation hasn't finished.
      await Promise.all([player.outputContext.resume(), load.ready]);
      const latest = selection.current;
      if (
        load.abort.signal.aborted ||
        latest.song !== song ||
        latest.resourceKey !== resourceKey
      ) {
        if (pending.current === load) cancelLoad();
        return;
      }
      const voice: PadVoice = {
        player,
        song,
        padId: pad.id,
        resourceKey,
        key: musicalKey,
        parts,
        routes: new Map(),
      };
      configure(voice, newest.current);
      const { seconds, eased } = newest.current;
      const cue: NonNullable<Parameters<RehearsalEngine["play"]>[0]> = {
        seconds,
        eased,
        hasOutgoingPad: () => !!current.current,
        failed: (error) => {
          if (current.current === voice) {
            current.current = null;
            setFade(undefined);
            setPlaybackError(error);
          }
          outgoing.current.delete(voice);
          player.dispose();
          setPlayingSong(
            current.current?.song ?? [...outgoing.current].at(-1)?.song,
          );
        },
        started: (when) => {
          if (current.current)
            fadeOut(current.current, { when, seconds, eased });
          current.current = voice;
          player.setMetering(true);
          setChannels(player.outputChannels);
          setPlayingSong(voice.song);
          setFade(
            seconds > 0
              ? {
                  clock: player.outputContext,
                  startsAt: when,
                  seconds,
                }
              : undefined,
          );
          setPreparation({ key: resourceKey, status: "ready" });
        },
      };
      if (startAt === undefined) await player.play(cue, desk?.startLead);
      else await player.alignPlayback((Date.now() - startAt) / 1000, true, cue);
    } catch (error) {
      if (!load?.abort.signal.aborted) {
        disposePadLoad(load ?? null);
        setPreparation({ key: resourceKey, status: "failed" });
        setPlaybackError((error as Error).message);
      }
    } finally {
      if (pending.current === load) {
        pending.current = null;
        setLoading(false);
      }
    }
  }
  function editPart(
    id: string,
    patch: {
      volume?: number;
      muted?: boolean;
      solo?: boolean;
      route?: OutputRoute;
    },
  ) {
    const mix = newest.current.mix;
    change({
      mix: {
        ...mix,
        tracks: {
          ...mix.tracks,
          [id]: { volume: 1, muted: false, ...mix.tracks[id], ...patch },
        },
      },
    });
  }
  function peak(id?: string) {
    const voice = current.current;
    if (id && (voice?.padId !== pad?.id || voice?.key !== musicalKey)) return 0;
    return Math.max(
      voice?.player.meterPeak(id) ?? 0,
      ...[...outgoing.current].map((tail) => tail.player.meterPeak(id)),
    );
  }
  const status =
    preparation?.key === resourceKey ? preparation?.status : undefined;
  const preparing =
    !!resourceKey &&
    resourceKey !== warmedKey &&
    (!status || status === "loading");
  const canStop =
    !!current.current && (current.current.song === song || !resourceKey);
  const toggleDisabled = loading || (!canStop && (!resourceKey || preparing));
  useDeskPart("pad", () =>
    !settings.enabled && !active
      ? undefined
      : {
          ready: !toggleDisabled,
          fading: !!fade && active,
          active,
          toggle: (startAt?: number) => void toggle(startAt),
          voice: current.current?.player,
          selector: {
            selected: pad?.id ?? "",
            choices: arrangementId
              ? [
                  { id: "", name: tr("No pad") },
                  ...catalog.map((p) => ({
                    id: p.id,
                    name: p.name,
                    disabled: !padParts(p, musicalKey).length,
                  })),
                ]
              : [],
          },
          choose: (id) => {
            if (arrangementId)
              change({ choices: { ...settings.choices, [arrangementId]: id } });
          },
          bank: {
            outputs: channels,
            channels: [
              ...parts
                .map((stem) => {
                  const name = padChannelName(stem.name);
                  const mix = settings.mix.tracks[stem.id];
                  const route = playbackRoute(
                    preferredRoute(stem, defaultRoutes, settings.mix),
                    channels,
                  );
                  return {
                    id: stem.id,
                    name,
                    volume: mix?.volume ?? 1,
                    muted: !!mix?.muted,
                    solo: !!mix?.solo,
                    level: peak(stem.id),
                    silent: current.current?.player.isTrackMuted(stem.id),
                    route: routeValue(route),
                    output:
                      route.kind === "mono"
                        ? String(route.channel + 1)
                        : route.firstChannel +
                          1 +
                          "/" +
                          (route.firstChannel + 2),
                    setVolume: (volume: number) =>
                      editPart(stem.id, { volume }),
                    toggleMute: () => editPart(stem.id, { muted: !mix?.muted }),
                    toggleSolo: () => editPart(stem.id, { solo: !mix?.solo }),
                    routeTo: (value: string) =>
                      editPart(stem.id, { route: parseRoute(value) }),
                  };
                })
                .sort((a, b) =>
                  a.name.localeCompare(b.name, getLanguage(), {
                    numeric: true,
                  }),
                ),
              {
                id: "master",
                name: tr("Pad master"),
                level: peak(),
                volume: settings.mix.master,
                muted: settings.mix.masterMuted,
                setVolume: (master) =>
                  change({ mix: { ...newest.current.mix, master } }),
                toggleMute: () =>
                  change({
                    mix: {
                      ...newest.current.mix,
                      masterMuted: !settings.mix.masterMuted,
                    },
                  }),
              },
            ],
          },
        },
  );
  useChartAction("toggle-pad", () => {
    if (playbackEnabled && !toggleDisabled) {
      if (desk?.forward) desk.forward({ type: "padToggle" });
      else void toggle();
    }
  });
  const selectedToggle = useRef({ song, toggle });
  useLayoutEffect(() => {
    selectedToggle.current = { song, toggle };
  });
  function incomingButton(
    id: string,
    target: PadTarget | undefined,
    finish: () => void,
  ) {
    if (!settings.enabled && !active) return null;
    const pad = target && padForTarget(catalog, settings.choices, target);
    const parts = padParts(pad, target?.musicalKey);
    const key =
      pad && parts.length && (!offline || serviceAudioSaved(parts, savedAudio))
        ? padResourceKey(pad, target?.musicalKey, offline, parts)
        : undefined;
    const ready = key
      ? warmedKey === key || (key === resourceKey && status === "ready")
      : !!current.current;
    const previous = active && playingSong !== id;
    const label = tr(
      previous ? "Pad from previous song" : "Toggle pad playback",
    );
    return (
      <button
        type="button"
        className="secondary chart-pad-toggle"
        data-transport="pad"
        data-fading={!!fade && active}
        aria-label={label}
        title={label}
        aria-pressed={active}
        disabled={loading || !ready}
        onClick={() => {
          // Promote the warmed pad and bind the mixer to the tapped song in this
          // user gesture, before resuming its audio context.
          flushSync(finish);
          if (selectedToggle.current.song === id)
            void selectedToggle.current.toggle();
        }}
      >
        <AppIcon name={previous ? "pianoKeysPrevious" : "pianoKeys"} />
      </button>
    );
  }
  function mixerFor(target: PadTarget | undefined, preview: boolean) {
    const { arrangementId, musicalKey } = target ?? {};
    const pad = target && padForTarget(catalog, settings.choices, target);
    const parts = padParts(pad, musicalKey);
    const mixerChannels = parts
      .map((stem) => ({ stem, name: padChannelName(stem.name) }))
      .sort((a, b) =>
        a.name.localeCompare(b.name, getLanguage(), { numeric: true }),
      );
    return {
      selector: settings.enabled ? (
        <select
          aria-label={tr("Pad")}
          value={pad?.id ?? ""}
          disabled={preview || !arrangementId || !settings.enabled}
          onChange={(event) => {
            if (desk?.forward)
              return desk.forward({
                type: "select",
                bank: "pad",
                id: event.target.value,
              });
            if (arrangementId)
              change({
                choices: {
                  ...settings.choices,
                  [arrangementId]: event.target.value,
                },
              });
          }}
        >
          <option value="">{tr("No pad")}</option>
          {catalog.map((entry) => (
            <option
              key={entry.id}
              value={entry.id}
              disabled={!padParts(entry, musicalKey).length}
            >
              {entry.name}
            </option>
          ))}
        </select>
      ) : null,
      panel: (
        <div className="mixer-console pad-mixer" inert={preview}>
          <div className="mixer" aria-label={tr("Pad parts")}>
            {mixerChannels.map(({ stem, name }) => {
              const mix = settings.mix.tracks[stem.id];
              const route = playbackRoute(
                preferredRoute(stem, defaultRoutes, settings.mix),
                channels,
              );
              const first =
                route.kind === "mono"
                  ? route.channel + 1
                  : route.firstChannel + 1;
              return (
                <div className="mixer-track" key={stem.id}>
                  <MixerChannelName name={name} title={stem.name} />
                  <VolumeFader
                    name={name}
                    gain={mix?.volume ?? 1}
                    active={catalogOpen && !preview}
                    getLevel={() => peak(stem.id)}
                    getMuted={() =>
                      current.current?.player.isTrackMuted(stem.id) ?? false
                    }
                    onChange={(volume) => editPart(stem.id, { volume })}
                  />
                  <label className="output-route" title={routeLabel(route)}>
                    <span aria-hidden="true">
                      {route.kind === "mono"
                        ? first
                        : first + "/" + (first + 1)}{" "}
                      <AppIcon name="chevronDown" />
                    </span>
                    <select
                      aria-label={tr("{v0} output", { v0: name })}
                      value={routeValue(route)}
                      onChange={(event) =>
                        editPart(stem.id, {
                          route: parseRoute(event.target.value),
                        })
                      }
                    >
                      <RouteOptions channels={channels} />
                    </select>
                  </label>
                  <div className="mixer-channel-buttons">
                    <button
                      type="button"
                      className="mixer-solo"
                      aria-label={tr("Solo channel {v0}", { v0: name })}
                      aria-pressed={!!mix?.solo}
                      onClick={() => editPart(stem.id, { solo: !mix?.solo })}
                    >
                      {tr("S")}
                    </button>
                    <button
                      type="button"
                      className="mixer-mute"
                      aria-label={tr("Mute {v0}", { v0: name })}
                      aria-pressed={!!mix?.muted}
                      onClick={() => editPart(stem.id, { muted: !mix?.muted })}
                    >
                      {tr("M")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mixer-track mixer-master">
            <MixerChannelName name={tr("Pad master")} />
            <VolumeFader
              name={tr("Pad master")}
              gain={settings.mix.master}
              active={catalogOpen && !preview}
              getLevel={() => peak()}
              onChange={(master) =>
                change({ mix: { ...settings.mix, master } })
              }
            />
            <span className="mixer-master-output" aria-hidden="true" />
            <button
              type="button"
              className="mixer-mute"
              aria-label={tr("Mute pad master")}
              aria-pressed={settings.mix.masterMuted}
              onClick={() =>
                change({
                  mix: {
                    ...settings.mix,
                    masterMuted: !settings.mix.masterMuted,
                  },
                })
              }
            >
              {tr("MUTE")}
            </button>
          </div>
        </div>
      ),
    };
  }
  const playbackLabel = tr(
    previousPad ? "Pad from previous song" : "Toggle pad playback",
  );
  return {
    incomingButton,
    activate: setCatalogOpen,
    resourcesFor: (targets: readonly PadTarget[]) =>
      settings.enabled ? padResources(catalog, settings.choices, targets) : [],
    active,
    notice: playbackError || catalogError,
    fadeAll: () => {
      cancelLoad();
      if (current.current) fadeOut(current.current);
    },
    button: (settings.enabled || active) && (
      <button
        type="button"
        className="secondary chart-pad-toggle"
        data-transport="pad"
        aria-label={playbackLabel}
        title={playbackLabel}
        aria-pressed={active}
        data-fading={!!fade && active}
        aria-busy={loading || (preparing && !canStop)}
        disabled={toggleDisabled}
        onClick={() =>
          desk?.forward ? desk.forward({ type: "padToggle" }) : void toggle()
        }
      >
        <AppIcon name={previousPad ? "pianoKeysPrevious" : "pianoKeys"} />
      </button>
    ),
    ...mixerFor(
      arrangementId && musicalKey ? { arrangementId, musicalKey } : undefined,
      false,
    ),
    incomingMixer: (target: PadTarget | undefined) => mixerFor(target, true),
  };
}

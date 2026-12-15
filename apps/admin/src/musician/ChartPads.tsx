import { useEffect, useRef, useState } from "react";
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
import { AppIcon } from "../AppIcon";
import { t as tr, getLanguage } from "../i18n";
import { type RehearsalEngine } from "../audio/engine";
import { loadPartRoutes, subscribePartRoutes } from "../audio/preferences";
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
  type PadTarget,
} from "./pad-selection";

import { type SavedAudio } from "../audio/device-store";
import { serviceAudioSaved } from "./offline-status";

function readCatalog(key: string): Pad[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const settingsInput = z.object({
  enabled: z.boolean().default(false),
  seconds: z.number().min(0).max(60).default(8),
  eased: z.boolean().default(true),
  choices: z.record(z.string(), z.string()).default({}),
  mix: arrangementAudioInput.default(() => arrangementAudioInput.parse({})),
});
type Settings = z.infer<typeof settingsInput>;
type PadVoice = {
  player: RehearsalEngine;
  song: string;
  padId: string;
  key: MusicalKey;
  parts: Resource[];
  routes: Map<string, string>;
};
type PadLoad = { player: RehearsalEngine; abort: AbortController };

function readSettings(storageKey: string) {
  try {
    return settingsInput.parse(
      JSON.parse(localStorage.getItem(storageKey) ?? "{}"),
    );
  } catch {
    return settingsInput.parse({});
  }
}

export function useChartPads({
  userId,
  song,
  arrangementId,
  musicalKey,
  playbackEnabled,
  offline,
  savedAudio,
  createPlayer,
}: {
  userId: string;
  song?: string;
  arrangementId?: string;
  musicalKey?: MusicalKey;
  playbackEnabled: boolean;
  offline: boolean;
  savedAudio: SavedAudio[];
  createPlayer: () => RehearsalEngine;
}) {
  const storageKey = "epsilon.charts.pads." + userId;
  const [settings, setSettings] = useState(() => readSettings(storageKey));
  const catalogKey = storageKey + ".catalog";
  const [catalog, setCatalog] = useState(() => readCatalog(catalogKey));
  const [defaultRoutes, setDefaultRoutes] = useState<PartRouting>({});
  const [catalogError, setCatalogError] = useState("");
  const [playbackError, setPlaybackError] = useState("");
  const [playingSong, setPlayingSong] = useState<string>();
  const active = playingSong !== undefined;
  const previousPad = active && playingSong !== song;
  const [loading, setLoading] = useState(false);
  const [fadeIn, setFadeIn] = useState<{
    clock: AudioContext;
    endsAt: number;
  }>();
  const [fadingOut, setFadingOut] = useState(false);
  const fading = !!fadeIn || fadingOut;
  useEffect(() => {
    if (!fadeIn) return;
    const { clock, endsAt } = fadeIn;
    let timer: number | undefined;
    function check() {
      window.clearTimeout(timer);
      const remaining = endsAt - clock.currentTime;
      if (clock.state === "closed" || remaining <= 0) {
        setFadeIn((current) => (current === fadeIn ? undefined : current));
      } else if (clock.state === "running") {
        timer = window.setTimeout(check, Math.max(25, remaining * 1000));
      }
    }
    check();
    clock.addEventListener("statechange", check);
    return () => {
      window.clearTimeout(timer);
      clock.removeEventListener("statechange", check);
    };
  }, [fadeIn]);
  const [channels, setChannels] = useState(2);
  const current = useRef<PadVoice>(null);
  const outgoing = useRef(new Set<PadVoice>());
  const pending = useRef<PadLoad>(null);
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
          localStorage.setItem(catalogKey, JSON.stringify(catalog));
        } catch {}
      })
      .catch((error: Error) => {
        if (!abort.signal.aborted) setCatalogError(error.message);
      });
    void loadPartRoutes()
      .then(({ routes }) => {
        if (!abort.signal.aborted) setDefaultRoutes(routes);
      })
      .catch(() => {});
    return () => abort.abort();
  }, [playbackEnabled, offline, catalogOpen, settings.enabled, catalogKey]);
  useEffect(
    () => subscribePartRoutes(userId, "charts", setDefaultRoutes),
    [userId],
  );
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
    setSettings(value);
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {}
    if (current.current) configure(current.current, value);
    for (const voice of outgoing.current) configure(voice, value);
  }
  function disposeAll() {
    const load = pending.current;
    pending.current = null;
    load?.abort.abort();
    load?.player.dispose();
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
      setFadeIn(undefined);
      setFadingOut(false);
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
  const mixerChannels = parts
    .map((stem) => ({ stem, name: padChannelName(stem.name) }))
    .sort((a, b) =>
      a.name.localeCompare(b.name, getLanguage(), { numeric: true }),
    );
  const selection = useRef({ song, key: musicalKey, padId: pad?.id, offline });
  selection.current = { song, key: musicalKey, padId: pad?.id, offline };
  function cancelLoad() {
    const load = pending.current;
    if (!load) return;
    pending.current = null;
    load.abort.abort();
    load.player.dispose();
    setLoading(false);
  }
  function fadeOut(
    voice: PadVoice,
    scheduled?: { when: number; seconds: number; eased: boolean },
  ) {
    current.current = null;
    outgoing.current.add(voice);
    setFadeIn(undefined);
    const { seconds, eased } = scheduled ?? newest.current;
    if (seconds > 0) setFadingOut(true);
    voice.player.releaseLoop(
      seconds,
      eased,
      () => {
        outgoing.current.delete(voice);
        setFadingOut(outgoing.current.size > 0);
        voice.player.dispose();
        setPlayingSong(
          current.current?.song ?? [...outgoing.current].at(-1)?.song,
        );
      },
      scheduled?.when,
    );
  }
  async function toggle() {
    setPlaybackError("");
    if (pending.current) {
      cancelLoad();
      return;
    }
    const previous = current.current;
    if (
      previous &&
      (previous.song === song || !canStart || !settings.enabled)
    ) {
      fadeOut(previous);
      return;
    }
    if (!song || !musicalKey || !pad || !canStart || !settings.enabled) return;
    let load: PadLoad | undefined;
    try {
      const player = createPlayer();
      load = { player, abort: new AbortController() };
      pending.current = load;
      setLoading(true);
      // Start the shared audio context during the tap, before waiting for network audio.
      const resume = player.outputContext.resume();
      await Promise.all([
        resume,
        player.load(parts, load.abort.signal, () => {}, { cacheOnly: offline }),
      ]);
      const latest = selection.current;
      if (
        load.abort.signal.aborted ||
        latest.song !== song ||
        latest.key !== musicalKey ||
        latest.padId !== pad.id ||
        latest.offline !== offline
      ) {
        if (pending.current === load) cancelLoad();
        return;
      }
      const voice: PadVoice = {
        player,
        song,
        padId: pad.id,
        key: musicalKey,
        parts,
        routes: new Map(),
      };
      configure(voice, newest.current);
      const { seconds, eased } = newest.current;
      await player.play({
        seconds,
        eased,
        hasOutgoingPad: () => !!current.current,
        started: (when) => {
          if (current.current)
            fadeOut(current.current, { when, seconds, eased });
          current.current = voice;
          player.setMetering(true);
          setChannels(player.outputChannels);
          setPlayingSong(voice.song);
          setFadeIn(
            seconds > 0
              ? { clock: player.outputContext, endsAt: when + seconds }
              : undefined,
          );
        },
      });
    } catch (error) {
      if (!load?.abort.signal.aborted) {
        load?.abort.abort();
        load?.player.dispose();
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
  const playbackLabel = tr(
    previousPad ? "Pad from previous song" : "Toggle pad playback",
  );
  return {
    activate: setCatalogOpen,
    resourcesFor: (targets: readonly PadTarget[]) =>
      settings.enabled ? padResources(catalog, settings.choices, targets) : [],
    active,
    notice: playbackError,
    button: (settings.enabled || active) && (
      <button
        type="button"
        className="secondary chart-pad-toggle"
        aria-label={playbackLabel}
        title={playbackLabel}
        aria-pressed={active}
        data-fading={active && fading}
        aria-busy={loading}
        disabled={!active && !loading && !canStart}
        onClick={() => void toggle()}
      >
        <AppIcon
          name={
            previousPad ? "pianoKeysPrevious" : loading ? "reload" : "pianoKeys"
          }
        />
      </button>
    ),
    panel: (
      <div className="mixer-console pad-mixer">
        <div className="pad-mixer-settings">
          <label className="app-setting-check">
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(event) => change({ enabled: event.target.checked })}
            />
            {tr("Enable pad")}
          </label>
          <label>
            {tr("Pad")}
            <select
              value={pad?.id ?? ""}
              disabled={!arrangementId || !settings.enabled}
              onChange={(event) => {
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
          </label>
          <label>
            {tr("Fade in/out (seconds)")}
            <input
              type="number"
              min={0}
              max={60}
              step={0.5}
              value={settings.seconds}
              onChange={(event) => {
                const seconds = event.target.valueAsNumber;
                if (Number.isFinite(seconds))
                  change({ seconds: Math.min(60, Math.max(0, seconds)) });
              }}
            />
          </label>
          <label className="app-setting-check">
            <input
              type="checkbox"
              checked={settings.eased}
              onChange={(event) => change({ eased: event.target.checked })}
            />
            {tr("Ease fades")}
          </label>
          {(playbackError || catalogError) && (
            <p className="error" role="alert">
              {playbackError || catalogError}
            </p>
          )}
        </div>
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
                  active={catalogOpen}
                  getLevel={() => peak(stem.id)}
                  getMuted={() =>
                    current.current?.player.isTrackMuted(stem.id) ?? false
                  }
                  onChange={(volume) => editPart(stem.id, { volume })}
                />
                <label className="output-route" title={routeLabel(route)}>
                  <span aria-hidden="true">
                    {route.kind === "mono" ? first : first + "/" + (first + 1)}{" "}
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
            active={catalogOpen}
            getLevel={() => peak()}
            onChange={(master) => change({ mix: { ...settings.mix, master } })}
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

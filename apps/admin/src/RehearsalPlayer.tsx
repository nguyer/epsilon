import { DeskContext, useDeskPart } from "./slides/audio-desk";
import { useAudioOptions } from "./audio/options";
import { nativeDevice } from "./audio/native-stream";
import { multitrackGainDb } from "./musician/chart-music";
import { t as tr } from "./i18n";
import {
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  type Ref,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  type Arrangement,
  type ArrangementAudioPatch,
  type AudioPreferenceApp,
  type PartRouting,
} from "@church/music-model";
import { RehearsalEngine, type OutputRoute } from "./audio/engine";
import { watchAudioOutputs } from "./audio/output-devices";
import { useChartAction } from "./musician/ChartControls";
import { AppIcon } from "./AppIcon";
import { useCurrentUser } from "./auth";
import { MixerChannelName } from "./MixerChannelName";
import { VolumeFader } from "./VolumeFader";
import { orderedMixerChannels } from "./audio/mixer";
import { RouteOptions } from "./AudioPartRouting";
import {
  cachedArrangement,
  preferenceWriter,
  loadAudioPreferences,
  loadPartRoutes,
  subscribePartRoutes,
  changeOfflineMix,
  type SaveState,
} from "./audio/preferences";
import {
  parseRoute,
  routeValue,
  routeLabel,
  routeAvailable,
  playbackRoute,
  preferredRoute,
} from "./audio/routing";
import { PlaybackBar } from "./PlaybackBar";
import {
  ChartMixerTabs,
  type ChartMixerControls,
} from "./musician/ChartMixerTabs";
import {
  reconnectPreferences,
  mixForOutputs,
  type ReconnectSnapshot,
} from "./audio/reconnection";
export type TimingPreview = {
  position: () => number | undefined;
  seek: (seconds: number) => void;
  stop: () => void;
};
export type PlaybackCueHandle = {
  isActive: () => boolean;
  stop: () => void;
  fade: (seconds: number, eased?: boolean) => number | null;
};
export function RehearsalPlayer({
  arrangement,
  close,
  dock = false,
  autoLoad = false,
  previewOnly = false,
  audioMode = "stems",
  preferenceApp = "charts",
  cacheOnly = false,
  onPrepared,
  onTransportChange,
  pedalsEnabled = true,
  createPlayer,
  previousTrack,
  trackSelector,
  chartMixer,
  cueControls,
  timingPreview,
  onPreviewGains,
  playCue,
  onEnded,
  onStop,
}: {
  arrangement: Arrangement;
  close: () => void;
  dock?: boolean;
  autoLoad?: boolean;
  previewOnly?: boolean;
  audioMode?: "stems" | "practice";
  preferenceApp?: AudioPreferenceApp;
  cacheOnly?: boolean;
  onPrepared?: (player: RehearsalEngine) => void;
  onTransportChange?: () => void;
  pedalsEnabled?: boolean;
  createPlayer?: () => RehearsalEngine;
  previousTrack?: { title: string; stop: () => void };
  trackSelector?: ReactNode;
  chartMixer?: ChartMixerControls;
  cueControls?: Ref<PlaybackCueHandle>;
  timingPreview?: Ref<TimingPreview>;
  onPreviewGains?: (gains: Record<string, number>) => void;
  playCue?: number;
  onEnded?: () => void;
  onStop?: () => void;
}) {
  const user = useCurrentUser();
  const { slidesRoutes } = useAudioOptions();
  const routingApp = preferenceApp === "slides" ? slidesRoutes : "charts";
  const lastRoutingApp = useRef(routingApp);
  const writer = useMemo(
    () => preferenceWriter(user?.id ?? "", arrangement.id, preferenceApp),
    [user?.id, arrangement.id, preferenceApp],
  );
  const [preferenceStatus, setPreferenceStatus] = useState<SaveState>("saved"),
    [defaultRoutes, setDefaultRoutes] = useState<PartRouting>({});
  useEffect(() => {
    if (cacheOnly || timingPreview) {
      setPreferenceStatus("saved");
      return;
    }
    const unsubscribe = writer.subscribe(setPreferenceStatus);
    return () => {
      unsubscribe();
      void writer.flush();
    };
  }, [writer, cacheOnly, timingPreview]);
  function saveMix(patch: ArrangementAudioPatch) {
    if (timingPreview) return;
    if (cacheOnly && user)
      changeOfflineMix(user.id, arrangement.id, patch, preferenceApp);
    else writer.enqueue(patch);
  }
  const stems = arrangement.resources
    .filter((r) => r.kind === (audioMode === "practice" ? "practice" : "stem"))
    .slice(0, audioMode === "practice" ? 1 : undefined);
  const [localExpanded, setExpanded] = useState(false);
  const expanded = chartMixer?.expanded ?? localExpanded;
  const mixerId = useId();
  // Paint the incoming mixer from locally saved positions before audio is ready.
  const [initialMix] = useState(() =>
    user && chartMixer && expanded
      ? cachedArrangement(preferenceApp, user.id, arrangement.id)
      : undefined,
  );
  const [soloTracks, setSoloTracks] = useState(
    () =>
      new Set(
        stems
          .filter((stem) => initialMix?.tracks[stem.id]?.solo)
          .map((stem) => stem.id),
      ),
  );
  useEffect(() => {
    if (previewOnly) {
      setReady(false);
      setLoading(false);
      setPlaying(false);
      setBuffering(false);
      setPosition(0);
      setError("");
      recovery.current = null;
    } else if (autoLoad) void load();
  }, [previewOnly]);
  const engine = useRef<RehearsalEngine | null>(null),
    abort = useRef<AbortController | null>(null),
    generation = useRef(0);
  const [loading, setLoading] = useState(false),
    [ready, setReady] = useState(false),
    [progress, setProgress] = useState(0);
  const preparedCallback = useRef(onPrepared);
  preparedCallback.current = onPrepared;
  useEffect(() => {
    if (ready && engine.current) preparedCallback.current?.(engine.current);
  }, [ready, pedalsEnabled]);
  const endCallback = useRef(onEnded);
  endCallback.current = onEnded;
  const reachedEnd = useRef(false);
  const handledCue = useRef<number | undefined>(undefined);
  const [error, setError] = useState(""),
    [position, setPosition] = useState(0),
    [playing, setPlaying] = useState(false),
    [working, setWorking] = useState(false),
    [buffering, setBuffering] = useState(false);
  useEffect(() => {
    onTransportChange?.();
  }, [playing, buffering, ready, onTransportChange]);
  const [mix, setMix] = useState<
      Record<string, { volume: number; muted: boolean }>
    >(() =>
      Object.fromEntries(
        Object.entries(initialMix?.tracks ?? {}).map(([id, track]) => [
          id,
          { volume: track.volume ?? 1, muted: track.muted ?? false },
        ]),
      ),
    ),
    [master, setMaster] = useState(initialMix?.master ?? 1);
  const [routes, setRoutes] = useState<Record<string, string>>({});
  const [outputChannels, setOutputChannels] = useState(0);
  const [masterMuted, setMasterMuted] = useState(
    initialMix?.masterMuted ?? false,
  );
  useEffect(() => {
    if (!onPreviewGains) return;
    onPreviewGains(
      Object.fromEntries(
        arrangement.resources.map(({ id }) => {
          const muted =
            masterMuted ||
            mix[id]?.muted ||
            (soloTracks.size > 0 && !soloTracks.has(id));
          return [id, muted ? 0 : master * (mix[id]?.volume ?? 1)];
        }),
      ),
    );
  }, [
    arrangement.resources,
    onPreviewGains,
    mix,
    master,
    masterMuted,
    soloTracks,
  ]);
  const recovery = useRef<ReconnectSnapshot | null>(null);
  const reconnectLatest = useRef<() => void>(() => {});
  const [audioNotice, setAudioNotice] = useState("");
  useEffect(() => {
    if (!audioNotice.startsWith(tr("Audio reconnected"))) return;
    const timer = window.setTimeout(() => setAudioNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [audioNotice]);
  reconnectLatest.current = () => {
    const previous = engine.current;
    if (!ready || loading || !previous) return;
    previous.pause();
    const snapshot: ReconnectSnapshot = {
      position: previous.position,
      defaults: defaultRoutes,
      arrangement: {
        master,
        masterMuted,
        tracks: Object.fromEntries(
          stems.map((stem) => [
            stem.id,
            {
              ...(mix[stem.id] ?? { volume: 1, muted: false }),
              solo: soloTracks.has(stem.id),
              ...(routes[stem.id] && routes[stem.id] !== "default"
                ? { route: parseRoute(routes[stem.id]) }
                : {}),
            },
          ]),
        ),
      },
    };
    recovery.current = snapshot;
    setAudioNotice(tr("Reconnecting audio…"));
    void load(snapshot);
  };
  useEffect(() => {
    const player = engine.current;
    if (!ready || !player) return;
    if (player.nativeOutput) {
      let closed = false;
      const timer = setInterval(async () => {
        const device = await nativeDevice();
        if (
          !closed &&
          engine.current === player &&
          !player.playing &&
          !player.buffering &&
          device &&
          device.outputs !== player.outputChannels
        ) {
          closed = true;
          reconnectLatest.current();
        }
      }, 2000);
      return () => {
        closed = true;
        clearInterval(timer);
      };
    }
    return watchAudioOutputs({
      context: player.outputContext,
      channels: player.outputChannels,
      reportedChannels: player.initialMaxChannels,
      onChange: () => {
        if (engine.current === player) reconnectLatest.current();
      },
    });
  }, [ready, outputChannels]);
  useEffect(() => {
    if (previewOnly) return;
    const timer = window.setInterval(() => {
      if (engine.current) {
        setOutputChannels(engine.current.outputChannels);
        setPosition(engine.current.position);
        setPlaying(engine.current.transportPlaying);
        setBuffering(engine.current.transportBuffering);
        if (engine.current.runtimeError) setError(engine.current.runtimeError);
        const finished =
          !engine.current.transportPlaying &&
          !engine.current.buffering &&
          engine.current.duration > 0 &&
          engine.current.position >= engine.current.duration;
        if (finished && !reachedEnd.current) endCallback.current?.();
        reachedEnd.current = finished;
      }
    }, 100);
    return () => {
      ++generation.current;
      window.clearInterval(timer);
      abort.current?.abort();
      const player = engine.current;
      engine.current = null;
      player?.dispose();
    };
  }, [previewOnly]);
  useEffect(() => {
    engine.current?.setMetering(ready && (!dock || expanded));
  }, [ready, dock, expanded]);
  useLayoutEffect(() => {
    if (ready) engine.current?.setSoloTracks(soloTracks);
  }, [ready, soloTracks]);
  const latestDefaults = useRef<PartRouting | undefined>(undefined);
  useEffect(() => {
    latestDefaults.current = undefined;
    if (!user || timingPreview) return;
    let active = true;
    if (lastRoutingApp.current !== routingApp) {
      lastRoutingApp.current = routingApp;
      void loadPartRoutes(routingApp)
        .then(({ routes }) => {
          if (active && !latestDefaults.current) {
            latestDefaults.current = routes;
            setDefaultRoutes(routes);
          }
        })
        .catch(() => {});
    }
    const unsubscribe = subscribePartRoutes(user.id, routingApp, (next) => {
      latestDefaults.current = next;
      setDefaultRoutes(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [user?.id, routingApp, timingPreview]);
  useLayoutEffect(() => {
    const player = engine.current;
    if (!ready || !player) return;
    for (const stem of stems) {
      if (!routes[stem.id] || routes[stem.id] === "default")
        player.updateDefaultRoute(stem.id, defaultRoute(stem));
    }
  }, [ready, defaultRoutes, routes, arrangement, audioMode]);
  function toggleSolo(id: string) {
    const next = new Set(soloTracks);
    const solo = !next.delete(id);
    if (solo) next.add(id);
    setSoloTracks(next);
    saveMix({ resourceId: id, solo });
  }
  async function load(restore = recovery.current) {
    const current = ++generation.current;
    abort.current?.abort();
    const previous = restore ? engine.current : null;
    if (!restore) engine.current?.dispose();
    const controller = new AbortController();
    abort.current = controller;
    setError("");
    setLoading(true);
    setReady(false);
    setProgress(0);
    setPlaying(false);
    setWorking(false);
    setBuffering(false);
    setPosition(restore?.position ?? 0);
    try {
      controller.signal.throwIfAborted();
      if (!user)
        throw new Error(tr("Sign in before loading audio preferences."));
      const refreshed =
        restore && !cacheOnly && !timingPreview
          ? await reconnectPreferences(restore, () =>
              loadPartRoutes(routingApp),
            )
          : restore;
      controller.signal.throwIfAborted();
      const reuse =
        !previous?.nativeOutput && (previous?.refreshOutputChannels() ?? false);
      if (!reuse) previous?.dispose();
      const player = reuse
        ? previous!
        : (createPlayer?.() ?? new RehearsalEngine());
      engine.current = player;
      setOutputChannels(player.outputChannels);
      const [, preferences] = await Promise.all([
        reuse
          ? Promise.resolve()
          : player.load(stems, controller.signal, (count) => {
              if (current === generation.current) setProgress(count);
            }),
        refreshed
          ? Promise.resolve(refreshed)
          : timingPreview
            ? Promise.resolve<
                Pick<ReconnectSnapshot, "defaults" | "arrangement">
              >({
                defaults: {},
                arrangement: { master: 1, masterMuted: false, tracks: {} },
              })
            : loadAudioPreferences(
                user.id,
                arrangement.id,
                controller.signal,
                cacheOnly,
                preferenceApp,
                routingApp,
              ),
      ]);
      controller.signal.throwIfAborted();
      if (current !== generation.current) return;
      const resolved = latestDefaults.current
        ? { ...preferences, defaults: latestDefaults.current }
        : preferences;
      const settings = mixForOutputs(stems, resolved, player.outputChannels);
      player.setArrangementLevel(
        multitrackGainDb(
          arrangement,
          audioMode === "stems" ? stems[0] : undefined,
        ),
      );
      player.applyMix(
        settings,
        Object.fromEntries(
          stems.map((stem) => [
            stem.id,
            preferredRoute(stem, resolved.defaults, resolved.arrangement),
          ]),
        ),
      );
      player.setMaster(
        preferences.arrangement.masterMuted ? 0 : settings.master,
      );
      setMasterMuted(preferences.arrangement.masterMuted);
      setDefaultRoutes(resolved.defaults);
      setMaster(settings.master);
      setSoloTracks(
        new Set(
          stems
            .filter(({ id }) => preferences.arrangement.tracks[id]?.solo)
            .map(({ id }) => id),
        ),
      );
      setMix(
        Object.fromEntries(
          Object.entries(settings.tracks).map(([id, track]) => [
            id,
            { volume: track.volume, muted: track.muted },
          ]),
        ),
      );
      setRoutes(
        Object.fromEntries(
          stems.map((stem) => [
            stem.id,
            preferences.arrangement.tracks[stem.id]?.route
              ? routeValue(preferences.arrangement.tracks[stem.id].route!)
              : "default",
          ]),
        ),
      );
      if (restore) await player.seek(restore.position);
      controller.signal.throwIfAborted();
      if (current === generation.current) {
        recovery.current = null;
        setPosition(player.position);
        setAudioNotice(
          restore
            ? tr("Audio reconnected · {v0} outputs. Press Play to resume.", {
                v0: player.outputChannels,
              })
            : "",
        );
        setReady(true);
      }
    } catch (e) {
      if (current === generation.current) {
        engine.current?.dispose();
        engine.current = null;
        if (!controller.signal.aborted) {
          setError((e as Error).message);
          if (restore)
            setAudioNotice(
              tr("Audio reconnection failed. Load audio to retry."),
            );
        }
        controller.abort();
      }
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }
  async function act(
    action: (player: RehearsalEngine) => void | Promise<void>,
    seeking = false,
  ) {
    const current = generation.current;
    if (!engine.current) return;
    if (!seeking) setWorking(true);
    setError("");
    try {
      await action(engine.current);
    } catch (e) {
      if (current === generation.current) setError((e as Error).message);
    } finally {
      if (current === generation.current) {
        if (!seeking) setWorking(false);
        if (engine.current) {
          setBuffering(engine.current.transportBuffering);
          setPlaying(engine.current.transportPlaying);
          setPosition(engine.current.position);
        }
      }
    }
  }
  function play(player: RehearsalEngine) {
    return player.play(undefined, desk?.startLead);
  }
  const desk = useContext(DeskContext);
  useChartAction("play-pause", () => {
    if (!pedalsEnabled) return;
    if (!ready || working) return;
    if (desk?.forward)
      return desk.forward({ type: playing ? "pause" : "play" });
    void act((player) =>
      player.transportPlaying ? player.pause() : play(player),
    );
  });
  useChartAction("play", () => {
    if (!pedalsEnabled) return;
    if (desk?.forward) return desk.forward({ type: "play" });
    if (ready && !working && !engine.current?.transportPlaying) void act(play);
  });
  useChartAction("pause", () => {
    if (!pedalsEnabled) return;
    if (desk?.forward) return desk.forward({ type: "pause" });
    engine.current?.pause();
    setPlaying(false);
    setBuffering(false);
    setWorking(false);
  });
  function stopPlayback() {
    engine.current?.stop();
    setPlaying(false);
    setBuffering(false);
    setWorking(false);
    setPosition(0);
  }
  useChartAction("stop", () => {
    if (pedalsEnabled) {
      if (desk?.forward) desk.forward({ type: "stop" });
      else stopPlayback();
    }
  });
  useDeskPart("clock", () => {
    const player = engine.current;
    return ready && player && !player.buffering
      ? {
          playing: player.playing,
          position: player.timelinePosition,
          scheduledFrom: player.scheduledFrom,
          steer: (delta) => player.steer(delta),
          align: (pos, playing, from) =>
            void act((p) => p.alignPlayback(pos, playing, undefined, from)),
        }
      : undefined;
  });
  useImperativeHandle(timingPreview, () => ({
    position: () =>
      ready && engine.current
        ? Math.max(
            0,
            Math.min(engine.current.duration, engine.current.timelinePosition),
          )
        : undefined,
    seek: (seconds: number) => {
      if (ready) void act((p) => p.seek(seconds), true);
    },
    stop: stopPlayback,
  }));
  useImperativeHandle(cueControls, () => ({
    isActive: () =>
      !!chartMixer?.active ||
      working ||
      !!(engine.current?.transportPlaying || engine.current?.buffering),
    stop: stopPlayback,
    fade: (seconds, eased) => {
      chartMixer?.fadePads?.();
      const player = engine.current;
      return (
        player?.fadeForCue(seconds, eased) ??
        (chartMixer?.active && player
          ? player.outputContext.currentTime + seconds
          : null)
      );
    },
  }));
  useEffect(() => {
    if (ready && playCue !== undefined && handledCue.current !== playCue) {
      handledCue.current = playCue;
      stopPlayback();
      void act(play);
    }
  }, [ready, playCue]);
  function changeTrack(id: string, volume: number, muted: boolean) {
    setMix((previous) => ({ ...previous, [id]: { volume, muted } }));
    engine.current?.setTrack(id, volume, muted);
    const previous = mix[id] ?? { volume: 1, muted: false };
    if (previous.volume !== volume || previous.muted !== muted)
      saveMix({
        resourceId: id,
        ...(previous.volume !== volume ? { volume } : {}),
        ...(previous.muted !== muted ? { muted } : {}),
      });
  }
  const duration = engine.current?.duration ?? 0;
  function defaultRoute(stem: (typeof stems)[number]): OutputRoute {
    return (
      defaultRoutes[stem.part ?? "unassigned"] ?? {
        kind: "stereo",
        firstChannel: 0,
      }
    );
  }
  function routeStem(id: string, value: string) {
    const stem = stems.find((resource) => resource.id === id)!;
    const preferred =
      value === "default" ? defaultRoute(stem) : parseRoute(value);
    try {
      engine.current?.setPreferredRoute(id, preferred);
      setRoutes((previous) => ({ ...previous, [id]: value }));
      saveMix({
        resourceId: id,
        route: value === "default" ? null : preferred,
      });
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function muteMaster() {
    setMasterMuted(!masterMuted);
    engine.current?.setMaster(masterMuted ? master : 0);
    saveMix({ masterMuted: !masterMuted });
  }
  function volumeMaster(volume: number) {
    setMaster(volume);
    engine.current?.setMaster(masterMuted ? 0 : volume);
    saveMix({ master: volume });
  }
  useDeskPart("track", () =>
    !ready
      ? undefined
      : {
          outputs: outputChannels,
          locked: (playing && !engine.current?.nativeOutput) || working,
          reconnect: () => reconnectLatest.current(),
          channels: [
            ...orderedMixerChannels(stems).map(({ stem, name }) => {
              const track = mix[stem.id] ?? { volume: 1, muted: false };
              const route = routes[stem.id] ?? "default";
              const actual = playbackRoute(
                route === "default" ? defaultRoute(stem) : parseRoute(route),
                outputChannels,
              );
              return {
                id: stem.id,
                name,
                volume: track.volume,
                muted: track.muted,
                solo: soloTracks.has(stem.id),
                silent: engine.current?.isTrackMuted(stem.id),
                level: engine.current?.meterPeak(stem.id) ?? 0,
                route,
                output:
                  actual.kind === "mono"
                    ? String(actual.channel + 1)
                    : actual.firstChannel + 1 + "/" + (actual.firstChannel + 2),
                setVolume: (v: number) => changeTrack(stem.id, v, track.muted),
                toggleMute: () =>
                  changeTrack(stem.id, track.volume, !track.muted),
                toggleSolo: () => toggleSolo(stem.id),
                routeTo: (v: string) => routeStem(stem.id, v),
              };
            }),
            {
              id: "master",
              name: "Master",
              volume: master,
              muted: masterMuted,
              level: engine.current?.meterPeak() ?? 0,
              setVolume: volumeMaster,
              toggleMute: muteMaster,
            },
          ],
        },
  );
  return (
    <section
      className={`player ${dock ? "musician-player" : ""} ${expanded ? "expanded" : ""}`}
      aria-label={tr("Rehearsal player")}
    >
      <div
        className="player-mixer-viewport"
        id={mixerId}
        inert={dock && !expanded}
      >
        <div className="player-mixer-panel">
          <div className="row">
            <div>
              <small>{tr("REHEARSAL")}</small>
              <h2>
                {arrangement.name} · {arrangement.musicalKey}
              </h2>
            </div>
            <button type="button" className="secondary" onClick={close}>
              {tr("Close player")}
            </button>
          </div>
          {chartMixer && (
            <ChartMixerTabs {...chartMixer} trackSelector={trackSelector} />
          )}
          {chartMixer?.tab === "pad" ? (
            chartMixer.panel
          ) : ready ||
            (preferenceApp === "charts" &&
              chartMixer &&
              expanded &&
              stems.length > 0) ? (
            <div className="mixer-console" inert={!ready} aria-busy={!ready}>
              {!ready && !previewOnly && !error && (
                <span className="mixer-loading" role="status">
                  {tr("Track loading...")}
                </span>
              )}
              <div className="mixer" aria-label={tr("Stem channels")}>
                {orderedMixerChannels(stems).map(
                  ({ stem, name: channelName }) => {
                    const track = mix[stem.id] ?? { volume: 1, muted: false };
                    const selectedRoute = routes[stem.id] ?? "default";
                    const preferred =
                      selectedRoute === "default"
                        ? defaultRoute(stem)
                        : parseRoute(selectedRoute);
                    const available = routeAvailable(preferred, outputChannels);
                    const activeRoute = playbackRoute(
                      preferred,
                      outputChannels,
                    );
                    const outputNumber =
                      activeRoute.kind === "mono"
                        ? String(activeRoute.channel + 1)
                        : `${activeRoute.firstChannel + 1}/${activeRoute.firstChannel + 2}`;
                    return (
                      <div className="mixer-track" key={stem.id}>
                        <MixerChannelName
                          name={channelName}
                          title={stem.name}
                        />
                        <VolumeFader
                          name={stem.name}
                          gain={track.volume}
                          active={ready && (!dock || expanded)}
                          getLevel={() =>
                            engine.current?.meterPeak(stem.id) ?? 0
                          }
                          getMuted={() =>
                            engine.current?.isTrackMuted(stem.id) ?? false
                          }
                          onChange={(volume) =>
                            changeTrack(stem.id, volume, track.muted)
                          }
                        />
                        <label
                          className="output-route"
                          title={`${routeLabel(playbackRoute(preferred, outputChannels))}${available ? "" : tr(" (saved output unavailable)")}`}
                        >
                          <span aria-hidden="true">
                            {outputNumber} <AppIcon name="chevronDown" />
                          </span>
                          <select
                            aria-label={tr("{v0} output", { v0: stem.name })}
                            disabled={
                              (playing && !engine.current?.nativeOutput) ||
                              working
                            }
                            value={selectedRoute}
                            onChange={(e) => routeStem(stem.id, e.target.value)}
                          >
                            <option value="default">
                              {tr("Default ·")} {routeLabel(defaultRoute(stem))}
                            </option>
                            {selectedRoute !== "default" && !available && (
                              <option value={selectedRoute} disabled>
                                {routeLabel(preferred)} {tr("(unavailable)")}
                              </option>
                            )}
                            <RouteOptions channels={outputChannels} />
                          </select>
                        </label>
                        <div className="mixer-channel-buttons">
                          <button
                            type="button"
                            className="mixer-solo"
                            aria-label={tr("Solo channel {v0}", {
                              v0: channelName,
                            })}
                            title={tr("Solo channel {v0}", { v0: channelName })}
                            aria-pressed={soloTracks.has(stem.id)}
                            onClick={() => toggleSolo(stem.id)}
                          >
                            {tr("S")}
                          </button>
                          <button
                            type="button"
                            className="mixer-mute"
                            aria-label={tr("Mute {v0}", { v0: channelName })}
                            title={tr("Mute {v0}", { v0: channelName })}
                            aria-pressed={track.muted}
                            onClick={() =>
                              changeTrack(stem.id, track.volume, !track.muted)
                            }
                          >
                            {tr("M")}
                          </button>
                        </div>
                      </div>
                    );
                  },
                )}
              </div>
              <div className="mixer-track mixer-master">
                <MixerChannelName name="Master" />
                <VolumeFader
                  name="Master"
                  gain={master}
                  active={ready && (!dock || expanded)}
                  getLevel={() => engine.current?.meterPeak() ?? 0}
                  onChange={volumeMaster}
                />
                <button
                  className="mixer-master-output mixer-reconnect secondary"
                  type="button"
                  aria-label={tr("Reconnect audio")}
                  title={audioNotice || tr("Reconnect audio")}
                  onClick={() => reconnectLatest.current()}
                >
                  <AppIcon name="reload" />
                </button>
                <button
                  type="button"
                  className="mixer-mute"
                  aria-label={tr("Mute master")}
                  aria-pressed={masterMuted}
                  onClick={muteMaster}
                >
                  {tr("MUTE")}
                </button>
              </div>
            </div>
          ) : (
            chartMixer &&
            (loading || !error) && (
              <p className="pad-track-empty" role="status">
                {tr("Track loading...")}
              </p>
            )
          )}
        </div>
      </div>
      {!ready && (!dock || (!loading && !!error)) && (
        <div className="row player-load">
          <button
            type="button"
            disabled={loading || !stems.length}
            onClick={() => void load()}
          >
            {loading
              ? recovery.current
                ? tr("Reconnecting audio…")
                : progress === stems.length
                  ? tr("Preparing audio…")
                  : tr("Loading {v0}/{v1} stems…", {
                      v0: progress,
                      v1: stems.length,
                    })
              : dock
                ? tr("Retry audio")
                : audioMode === "practice"
                  ? tr("Load practice track")
                  : tr("Load stems")}
          </button>
          {loading && !dock && (
            <button
              type="button"
              className="secondary"
              onClick={() => abort.current?.abort()}
            >
              {tr("Cancel loading")}
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {(ready || dock) && (
        <PlaybackBar
          dock={dock}
          ready={ready}
          loading={loading}
          buffering={buffering}
          working={working}
          playing={playing}
          position={position}
          duration={duration}
          togglePlayback={() =>
            void act((p) => (playing ? p.pause() : play(p)))
          }
          stopPlayback={() => {
            stopPlayback();
            onStop?.();
          }}
          seek={(seconds) => {
            setPosition(seconds);
            void act((p) => p.seek(seconds), true);
          }}
          preferenceStatus={preferenceStatus}
          audioNotice={audioNotice}
          previousTrack={previousTrack}

          expanded={expanded}
          mixerId={mixerId}
          padActive={chartMixer?.active}
          padButton={chartMixer?.button}
          padNotice={chartMixer?.notice}
          mixerAvailable={!!chartMixer || (ready && !loading)}
          toggleMixer={
            chartMixer?.toggle ?? (() => setExpanded((open) => !open))
          }
        />
      )}
    </section>
  );
}

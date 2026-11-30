import { t as tr } from "./i18n";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  type Arrangement,
  type ArrangementAudioPatch,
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
  preferenceWriter,
  loadAudioPreferences,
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
import { StopPreviousTrack } from "./musician/StopPreviousTrack";
import {
  reconnectPreferences,
  mixForOutputs,
  type ReconnectSnapshot,
} from "./audio/reconnection";
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export function RehearsalPlayer({
  arrangement,
  close,
  dock = false,
  autoLoad = false,
  audioMode = "stems",
  cacheOnly = false,
  onPrepared,
  beforeLoad,
  createPlayer,
  releasePlayer,
  beforePlay,
  previousTrack,
  playbackActions,
}: {
  arrangement: Arrangement;
  close: () => void;
  dock?: boolean;
  autoLoad?: boolean;
  audioMode?: "stems" | "practice";
  cacheOnly?: boolean;
  onPrepared?: () => void;
  beforeLoad?: (signal: AbortSignal) => Promise<void>;
  createPlayer?: () => RehearsalEngine;
  releasePlayer?: (player: RehearsalEngine) => void;
  beforePlay?: () => void;
  previousTrack?: { title: string; stop: () => void };
  playbackActions?: ReactNode;
}) {
  const user = useCurrentUser();
  const writer = useMemo(
    () => preferenceWriter(user?.id ?? "", arrangement.id),
    [user?.id, arrangement.id],
  );
  const [preferenceStatus, setPreferenceStatus] = useState<SaveState>("saved"),
    [defaultRoutes, setDefaultRoutes] = useState<PartRouting>({});
  useEffect(() => {
    if (cacheOnly) {
      setPreferenceStatus("saved");
      return;
    }
    const unsubscribe = writer.subscribe(setPreferenceStatus);
    return () => {
      unsubscribe();
      void writer.flush();
    };
  }, [writer, cacheOnly]);
  function saveMix(patch: ArrangementAudioPatch) {
    if (cacheOnly && user) changeOfflineMix(user.id, arrangement.id, patch);
    else writer.enqueue(patch);
  }
  const stems = arrangement.resources
    .filter((r) => r.kind === (audioMode === "practice" ? "practice" : "stem"))
    .slice(0, audioMode === "practice" ? 1 : undefined);
  const [expanded, setExpanded] = useState(false);
  const mixerId = useId();
  const [soloTracks, setSoloTracks] = useState(() => new Set<string>());
  useEffect(() => {
    if (autoLoad) void load();
  }, []);
  const engine = useRef<RehearsalEngine | null>(null),
    abort = useRef<AbortController | null>(null),
    generation = useRef(0);
  const [loading, setLoading] = useState(false),
    [ready, setReady] = useState(false),
    [progress, setProgress] = useState(0);
  const [error, setError] = useState(""),
    [position, setPosition] = useState(0),
    [playing, setPlaying] = useState(false),
    [working, setWorking] = useState(false),
    [buffering, setBuffering] = useState(false);
  const [mix, setMix] = useState<
      Record<string, { volume: number; muted: boolean }>
    >({}),
    [master, setMaster] = useState(1);
  const [routes, setRoutes] = useState<Record<string, string>>({});
  const [outputChannels, setOutputChannels] = useState(0);
  const [masterMuted, setMasterMuted] = useState(false);
  const recovery = useRef<ReconnectSnapshot | null>(null);
  const releaseLatest = useRef(releasePlayer);
  releaseLatest.current = releasePlayer;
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
    const timer = window.setInterval(() => {
      if (engine.current) {
        setOutputChannels(engine.current.outputChannels);
        setPosition(engine.current.position);
        setPlaying(engine.current.playing);
        setBuffering(engine.current.buffering);
        if (engine.current.runtimeError) setError(engine.current.runtimeError);
      }
    }, 100);
    return () => {
      ++generation.current;
      window.clearInterval(timer);
      abort.current?.abort();
      const player = engine.current;
      engine.current = null;
      if (player) {
        if (releaseLatest.current) releaseLatest.current(player);
        else player.dispose();
      }
    };
  }, []);
  useEffect(() => {
    engine.current?.setMetering(ready && (!dock || expanded));
  }, [ready, dock, expanded]);
  useLayoutEffect(() => {
    if (ready) engine.current?.setSoloTracks(soloTracks);
  }, [ready, soloTracks]);
  function toggleSolo(id: string) {
    setSoloTracks((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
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
    if (!restore) {
      setMix({});
      setMaster(1);
      setMasterMuted(false);
      setRoutes({});
      setOutputChannels(0);
    }
    try {
      await beforeLoad?.(controller.signal);
      controller.signal.throwIfAborted();
      if (!user)
        throw new Error(tr("Sign in before loading audio preferences."));
      const refreshed =
        restore && !cacheOnly ? await reconnectPreferences(restore) : restore;
      controller.signal.throwIfAborted();
      const reuse = previous?.refreshOutputChannels() ?? false;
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
          : loadAudioPreferences(
              user.id,
              arrangement.id,
              controller.signal,
              cacheOnly,
            ),
      ]);
      controller.signal.throwIfAborted();
      if (current !== generation.current) return;
      const settings = mixForOutputs(stems, preferences, player.outputChannels);
      player.setArrangementLevel(arrangement.playbackGainDb ?? 0);
      player.applyMix(
        settings,
        Object.fromEntries(
          stems.map((stem) => [
            stem.id,
            preferredRoute(stem, preferences.defaults, preferences.arrangement),
          ]),
        ),
      );
      player.setMaster(
        preferences.arrangement.masterMuted ? 0 : settings.master,
      );
      setMasterMuted(preferences.arrangement.masterMuted);
      setDefaultRoutes(preferences.defaults);
      setMaster(settings.master);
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
        onPrepared?.();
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
  ) {
    const current = generation.current;
    if (!engine.current) return;
    setWorking(true);
    setError("");
    try {
      await action(engine.current);
    } catch (e) {
      if (current === generation.current) setError((e as Error).message);
    } finally {
      if (current === generation.current) {
        setWorking(false);
        if (engine.current) {
          setPlaying(engine.current.playing);
          setPosition(engine.current.position);
        }
      }
    }
  }
  function play(player: RehearsalEngine) {
    beforePlay?.();
    return player.play();
  }
  useChartAction("play-pause", () => {
    if (!ready || working) return;
    void act((player) => (player.playing ? player.pause() : play(player)));
  });
  useChartAction("play", () => {
    if (ready && !working && !engine.current?.playing) void act(play);
  });
  useChartAction("pause", () => {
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
  useChartAction("stop", stopPlayback);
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
          {ready && (
            <div className="mixer-console">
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
                          active={!dock || expanded}
                          getLevel={() =>
                            engine.current?.meterPeak(stem.id) ?? 0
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
                            disabled={playing || working}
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
                  active={!dock || expanded}
                  getLevel={() => engine.current?.meterPeak() ?? 0}
                  onChange={(volume) => {
                    setMaster(volume);
                    engine.current?.setMaster(masterMuted ? 0 : volume);
                    saveMix({ master: volume });
                  }}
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
                  onClick={() => {
                    setMasterMuted(!masterMuted);
                    engine.current?.setMaster(masterMuted ? master : 0);
                    saveMix({ masterMuted: !masterMuted });
                  }}
                >
                  {tr("MUTE")}
                </button>
              </div>
            </div>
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
        <div
          className={dock ? "charts-playback-bar" : "transport"}
          data-ready={ready && !loading}
          aria-busy={loading || buffering}
        >
          <button
            type="button"
            className={buffering ? "is-buffering" : ""}
            aria-label={
              buffering
                ? tr("Buffering audio")
                : playing
                  ? tr("Pause")
                  : tr("Play")
            }
            title={
              buffering
                ? tr("Buffering audio")
                : playing
                  ? tr("Pause")
                  : tr("Play")
            }
            disabled={!ready || loading || working}
            onClick={() => void act((p) => (playing ? p.pause() : play(p)))}
          >
            {dock ? (
              <AppIcon
                name={buffering ? "reload" : playing ? "pause" : "play"}
              />
            ) : buffering ? (
              tr("Buffering…")
            ) : playing ? (
              tr("Pause")
            ) : (
              tr("Play")
            )}
          </button>
          <button
            type="button"
            className="secondary"
            aria-label={tr("Stop")}
            title={tr("Stop")}
            disabled={!ready || loading || working}
            onClick={stopPlayback}
          >
            {dock ? <AppIcon name="stop" /> : tr("Stop")}
          </button>
          {previousTrack && <StopPreviousTrack {...previousTrack} />}
          <label className="player-seek">
            {!dock && <span>{tr("Playback position")}</span>}
            <input
              aria-label={tr("Playback position")}
              type="range"
              min={0}
              max={duration}
              step={0.1}
              value={position}
              disabled={!ready || loading || working}
              onChange={(e) => {
                const seconds = Number(e.target.value);
                setPosition(seconds);
                void act((p) => p.seek(seconds));
              }}
            />
          </label>
          <output aria-label={tr("Playback time")} aria-live="off">
            {clock(position)} / {clock(duration)}
            <span
              className="mix-save-indicator"
              data-state={preferenceStatus}
              role="status"
              aria-label={
                preferenceStatus === "error"
                  ? tr("Mix not saved. Retrying automatically.")
                  : preferenceStatus === "saving"
                    ? tr("Saving mix")
                    : tr("Mix saved")
              }
              title={
                preferenceStatus === "error"
                  ? tr("Mix not saved. Retrying automatically.")
                  : preferenceStatus === "saving"
                    ? tr("Saving mix")
                    : tr("Mix saved")
              }
            />
          </output>
          <span className="audio-connection-notice" role="status">
            {audioNotice}
          </span>
          {playbackActions}
          {dock && (
            <button
              type="button"
              className="dock-toggle secondary"
              aria-label={expanded ? tr("Collapse mixer") : tr("Expand mixer")}
              title={expanded ? tr("Collapse mixer") : tr("Expand mixer")}
              disabled={!ready || loading}
              aria-expanded={expanded}
              aria-controls={mixerId}
              onClick={() => setExpanded((open) => !open)}
            >
              <AppIcon name={expanded ? "chevronDown" : "chevronUp"} />
            </button>
          )}
        </div>
      )}
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  type Arrangement,
  type RehearsalMix,
  type PartRouting,
} from "@church/music-model";
import { RehearsalEngine, type OutputRoute } from "./audio/engine";
import { chartsShortcut } from "./musician/shortcuts";
import { AppIcon } from "./AppIcon";
import { useCurrentUser } from "./auth";
import { VolumeFader } from "./VolumeFader";
import { orderedMixerChannels } from "./audio/mixer";
import { RouteOptions } from "./AudioPartRouting";
import {
  preferenceWriter,
  loadAudioPreferences,
  type SaveState,
} from "./audio/preferences";
import {
  parseRoute,
  routeValue,
  routeLabel,
  routeAvailable,
  preferredRoute,
  playbackRoute,
} from "./audio/routing";
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export function RehearsalPlayer({
  arrangement,
  close,
  dock = false,
  autoLoad = false,
  audioMode = "stems",
  onPrepared,
  beforeLoad,
}: {
  arrangement: Arrangement;
  close: () => void;
  dock?: boolean;
  autoLoad?: boolean;
  audioMode?: "stems" | "practice";
  onPrepared?: () => void;
  beforeLoad?: (signal: AbortSignal) => Promise<void>;
}) {
  const user = useCurrentUser();
  const writer = useMemo(
    () => preferenceWriter(user?.id ?? "", arrangement.id),
    [user?.id, arrangement.id],
  );
  const [preferenceStatus, setPreferenceStatus] = useState<SaveState>("saved"),
    [defaultRoutes, setDefaultRoutes] = useState<PartRouting>({});
  useEffect(() => {
    const unsubscribe = writer.subscribe(setPreferenceStatus);
    return () => {
      unsubscribe();
      void writer.flush();
    };
  }, [writer]);
  const stems = arrangement.resources
    .filter((r) => r.kind === (audioMode === "practice" ? "practice" : "stem"))
    .slice(0, audioMode === "practice" ? 1 : undefined);
  const [expanded, setExpanded] = useState(false);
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
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (engine.current) {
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
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);
  useEffect(() => {
    engine.current?.setMetering(ready && (!dock || expanded));
  }, [ready, dock, expanded]);
  async function load() {
    const current = ++generation.current;
    abort.current?.abort();
    engine.current?.dispose();
    const controller = new AbortController();
    abort.current = controller;
    setError("");
    setLoading(true);
    setReady(false);
    setProgress(0);
    setMix({});
    setMaster(1);
    setMasterMuted(false);
    setRoutes({});
    setOutputChannels(0);
    try {
      await beforeLoad?.(controller.signal);
      controller.signal.throwIfAborted();
      const player = new RehearsalEngine();
      engine.current = player;
      setOutputChannels(player.outputChannels);
      if (!user) throw new Error("Sign in before loading audio preferences.");
      const [, preferences] = await Promise.all([
        player.load(stems, controller.signal, (count) => {
          if (current === generation.current) setProgress(count);
        }),
        loadAudioPreferences(user.id, arrangement.id, controller.signal),
      ]);
      controller.signal.throwIfAborted();
      if (current !== generation.current) return;
      const settings: RehearsalMix = {
        master: preferences.arrangement.master,
        tracks: Object.fromEntries(
          stems.map((stem) => [
            stem.id,
            {
              volume: preferences.arrangement.tracks[stem.id]?.volume ?? 1,
              muted: preferences.arrangement.tracks[stem.id]?.muted ?? false,
              route: playbackRoute(
                preferredRoute(
                  stem,
                  preferences.defaults,
                  preferences.arrangement,
                ),
                player.outputChannels,
              ),
            },
          ]),
        ),
      };
      player.setArrangementLevel(arrangement.playbackGainDb ?? 0);
      player.applyMix(settings);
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
      if (current === generation.current) {
        setReady(true);
        onPrepared?.();
      }
    } catch (e) {
      if (current === generation.current) {
        engine.current?.dispose();
        engine.current = null;
        if (!controller.signal.aborted) setError((e as Error).message);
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
  useEffect(() => {
    if (!dock) return;
    const keydown = (event: KeyboardEvent) => {
      if (chartsShortcut(event) !== "play-pause") return;
      event.preventDefault();
      if (!ready || working) return;
      void act((player) => (player.playing ? player.pause() : player.play()));
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [dock, ready, working]);
  function changeTrack(id: string, volume: number, muted: boolean) {
    setMix((previous) => ({ ...previous, [id]: { volume, muted } }));
    engine.current?.setTrack(id, volume, muted);
    const previous = mix[id] ?? { volume: 1, muted: false };
    if (previous.volume !== volume || previous.muted !== muted)
      writer.enqueue({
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
      engine.current?.setRoute(id, playbackRoute(preferred, outputChannels));
      setRoutes((previous) => ({ ...previous, [id]: value }));
      writer.enqueue({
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
      aria-label="Rehearsal player"
    >
      <div className="player-mixer-panel" hidden={dock && !expanded}>
        <div className="row">
          <div>
            <small>REHEARSAL</small>
            <h2>
              {arrangement.name} · {arrangement.musicalKey}
            </h2>
          </div>
          <button type="button" className="secondary" onClick={close}>
            Close player
          </button>
        </div>
        {ready && (
          <div className="mixer-console">
            <div className="mixer" aria-label="Stem channels">
              {orderedMixerChannels(stems).map(
                ({ stem, name: channelName }) => {
                  const track = mix[stem.id] ?? { volume: 1, muted: false };
                  const selectedRoute = routes[stem.id] ?? "default";
                  const preferred =
                    selectedRoute === "default"
                      ? defaultRoute(stem)
                      : parseRoute(selectedRoute);
                  const available = routeAvailable(preferred, outputChannels);
                  return (
                    <div className="mixer-track" key={stem.id}>
                      <div className="mixer-channel-name" title={stem.name}>
                        {channelName}
                      </div>
                      <VolumeFader
                        name={stem.name}
                        gain={track.volume}
                        active={!dock || expanded}
                        getLevel={() => engine.current?.meterPeak(stem.id) ?? 0}
                        onChange={(volume) =>
                          changeTrack(stem.id, volume, track.muted)
                        }
                      />
                      <label
                        className="output-route"
                        title={`${routeLabel(playbackRoute(preferred, outputChannels))}${available ? "" : " (saved output unavailable)"}`}
                      >
                        <span aria-hidden="true">
                          Output <AppIcon name="chevronDown" />
                        </span>
                        <select
                          aria-label={`${stem.name} output`}
                          disabled={playing || working}
                          value={selectedRoute}
                          onChange={(e) => routeStem(stem.id, e.target.value)}
                        >
                          <option value="default">
                            Default · {routeLabel(defaultRoute(stem))}
                          </option>
                          {selectedRoute !== "default" && !available && (
                            <option value={selectedRoute} disabled>
                              {routeLabel(preferred)} (unavailable)
                            </option>
                          )}
                          <RouteOptions channels={outputChannels} />
                        </select>
                      </label>
                      <button
                        type="button"
                        className="mixer-mute"
                        aria-label={`Mute ${stem.name}`}
                        aria-pressed={track.muted}
                        onClick={() =>
                          changeTrack(stem.id, track.volume, !track.muted)
                        }
                      >
                        MUTE
                      </button>
                    </div>
                  );
                },
              )}
            </div>
            <div className="mixer-track mixer-master">
              <div className="mixer-channel-name">Master</div>
              <VolumeFader
                name="Master"
                gain={master}
                active={!dock || expanded}
                getLevel={() => engine.current?.meterPeak() ?? 0}
                onChange={(volume) => {
                  setMaster(volume);
                  engine.current?.setMaster(masterMuted ? 0 : volume);
                  writer.enqueue({ master: volume });
                }}
              />
              <div className="mixer-master-output" aria-hidden="true" />
              <button
                type="button"
                className="mixer-mute"
                aria-label="Mute master"
                aria-pressed={masterMuted}
                onClick={() => {
                  setMasterMuted(!masterMuted);
                  engine.current?.setMaster(masterMuted ? master : 0);
                  writer.enqueue({ masterMuted: !masterMuted });
                }}
              >
                MUTE
              </button>
            </div>
          </div>
        )}
      </div>
      {!ready && (
        <div className="row player-load">
          <button
            type="button"
            disabled={loading || !stems.length}
            onClick={() => void load()}
          >
            {loading
              ? progress === stems.length
                ? "Preparing audio…"
                : `Loading ${progress}/${stems.length} stems…`
              : audioMode === "practice"
                ? "Load practice track"
                : "Load stems"}
          </button>
          {loading && (
            <button
              type="button"
              className="secondary"
              onClick={() => abort.current?.abort()}
            >
              Cancel loading
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {ready && (
        <div
          className={dock ? "charts-playback-bar" : "transport"}
          aria-busy={buffering}
        >
          <button
            type="button"
            className={buffering ? "is-buffering" : ""}
            aria-label={
              buffering ? "Buffering audio" : playing ? "Pause" : "Play"
            }
            title={buffering ? "Buffering audio" : playing ? "Pause" : "Play"}
            disabled={working}
            onClick={() => void act((p) => (playing ? p.pause() : p.play()))}
          >
            {dock ? (
              <AppIcon
                name={buffering ? "reload" : playing ? "pause" : "play"}
              />
            ) : buffering ? (
              "Buffering…"
            ) : playing ? (
              "Pause"
            ) : (
              "Play"
            )}
          </button>
          <button
            type="button"
            className="secondary"
            aria-label="Stop"
            title="Stop"
            onClick={() => {
              engine.current?.stop();
              setPlaying(false);
              setBuffering(false);
              setPosition(0);
            }}
          >
            {dock ? <AppIcon name="stop" /> : "Stop"}
          </button>
          <label className="player-seek">
            {!dock && <span>Playback position</span>}
            <input
              aria-label="Playback position"
              type="range"
              min={0}
              max={duration}
              step={0.1}
              value={position}
              disabled={working}
              onChange={(e) => {
                const seconds = Number(e.target.value);
                setPosition(seconds);
                void act((p) => p.seek(seconds));
              }}
            />
          </label>
          <output aria-label="Playback time" aria-live="off">
            {clock(position)} / {clock(duration)}
            <span
              className="mix-save-indicator"
              data-state={preferenceStatus}
              role="status"
              aria-label={
                preferenceStatus === "error"
                  ? "Mix not saved. Retrying automatically."
                  : preferenceStatus === "saving"
                    ? "Saving mix"
                    : "Mix saved"
              }
              title={
                preferenceStatus === "error"
                  ? "Mix not saved. Retrying automatically."
                  : preferenceStatus === "saving"
                    ? "Saving mix"
                    : "Mix saved"
              }
            />
          </output>
          {dock && (
            <button
              type="button"
              className="dock-toggle secondary"
              aria-label={expanded ? "Collapse mixer" : "Expand mixer"}
              title={expanded ? "Collapse mixer" : "Expand mixer"}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <AppIcon name={expanded ? "chevronDown" : "chevronUp"} />
            </button>
          )}
        </div>
      )}
    </section>
  );
}

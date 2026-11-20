import { useEffect, useRef, useState } from "react";
import type { Arrangement, RehearsalMix } from "@church/music-model";
import { RehearsalEngine, type OutputRoute } from "./audio/engine";
import { chartsShortcut } from "./musician/shortcuts";
import { AppIcon } from "./AppIcon";
import { RehearsalPresets } from "./RehearsalPresets";
import { parseRoute, routeValue } from "./audio/presets";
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
    [master, setMaster] = useState(0.5);
  const [routes, setRoutes] = useState<Record<string, string>>({});
  const [outputChannels, setOutputChannels] = useState(0);
  const [audioStatus, setAudioStatus] = useState("");
  const [presetBlocked, setPresetBlocked] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (engine.current) {
        setPosition(engine.current.position);
        setPlaying(engine.current.playing);
        setAudioStatus(engine.current.audioStatus);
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
    setMaster(0.5);
    setRoutes({});
    setOutputChannels(0);
    setPresetBlocked(false);
    try {
      await beforeLoad?.(controller.signal);
      controller.signal.throwIfAborted();
      const player = new RehearsalEngine();
      engine.current = player;
      setOutputChannels(player.outputChannels);
      await player.load(stems, controller.signal, (count) => {
        if (current === generation.current) setProgress(count);
      });
      if (current === generation.current) {
        setReady(true);
        onPrepared?.();
      }
    } catch (e) {
      if (current === generation.current) {
        engine.current?.dispose();
        engine.current = null;
        if (!controller.signal.aborted) setError((e as Error).message);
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
      if (!ready || working || presetBlocked) return;
      void act((player) => (player.playing ? player.pause() : player.play()));
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [dock, ready, working, presetBlocked]);
  function changeTrack(id: string, volume: number, muted: boolean) {
    setMix((previous) => ({ ...previous, [id]: { volume, muted } }));
    engine.current?.setTrack(id, volume, muted);
  }
  const duration = engine.current?.duration ?? 0;
  function routeStem(id: string, value: string) {
    const [kind, index] = value.split(":");
    const route: OutputRoute =
      kind === "mono"
        ? { kind: "mono", channel: Number(index) }
        : { kind: "stereo", firstChannel: Number(index) };
    try {
      engine.current?.setRoute(id, route);
      setRoutes((previous) => ({ ...previous, [id]: value }));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function snapshot(): RehearsalMix {
    return {
      master,
      tracks: Object.fromEntries(
        stems.map((stem) => [
          stem.id,
          {
            ...(mix[stem.id] ?? { volume: 1, muted: false }),
            route: parseRoute(
              routes[stem.id] ?? (outputChannels >= 2 ? "stereo:0" : "mono:0"),
            ),
          },
        ]),
      ),
    };
  }
  function stopForPreset() {
    engine.current?.stop();
    setPlaying(false);
    setPosition(0);
  }
  function applyPreset(settings: RehearsalMix) {
    if (!engine.current)
      throw new Error("Load stems before applying a preset.");
    engine.current.applyMix(settings);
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
        Object.entries(settings.tracks).map(([id, track]) => [
          id,
          routeValue(track.route),
        ]),
      ),
    );
    setPlaying(false);
    setPosition(0);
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
        <p className="muted">
          {stems.length} stems · Start-aligned files play on one shared clock.
          Keep the master volume low while checking your mix.
        </p>
        <p className="muted">
          Connect your USB interface before loading. Output numbers are USB
          playback channels; route those returns to the desired buses on your
          mixer.
        </p>
        {!!outputChannels && (
          <div className="output-status" role="status">
            <strong>Browser exposes {outputChannels} output channels</strong>
            <p>
              {outputChannels < 4
                ? "Stereo rehearsal is available when two channels are exposed. Separate click, guide and stereo backing need at least four. Android browsers exposed only two channels in our device testing, even with a multichannel USB interface."
                : "For example: backing → stereo 1–2, click → mono 3, guide → mono 4. Pause to change routing and verify the physical outputs before use."}
            </p>
          </div>
        )}
        {ready && (
          <>
            {audioMode === "stems" && (
              <RehearsalPresets
                arrangementId={arrangement.id}
                stems={stems}
                channels={outputChannels}
                busy={working}
                snapshot={snapshot}
                stop={stopForPreset}
                apply={applyPreset}
                block={setPresetBlocked}
              />
            )}
            <details className="output-status">
              <summary>Check USB audio outputs</summary>
              <p>{audioStatus}</p>
              <p>
                Stop playback and start with low mixer levels. Each button sends
                a quiet, short tone only to that USB channel, through the master
                volume. Look for signal on the Zoom’s USB-return meters.
              </p>
              <div className="transport">
                {Array.from({ length: outputChannels }, (_, channel) => (
                  <button
                    key={channel}
                    type="button"
                    disabled={playing || working || presetBlocked}
                    onClick={() => void act((p) => p.testOutput(channel))}
                  >
                    Test output {channel + 1}
                  </button>
                ))}
              </div>
            </details>
            <label>
              Master volume · {Math.round(master * 100)}%
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={master}
                disabled={presetBlocked}
                onChange={(e) => {
                  const volume = Number(e.target.value);
                  setMaster(volume);
                  engine.current?.setMaster(volume);
                }}
              />
            </label>
            <div className="mixer">
              {stems.map((stem) => {
                const track = mix[stem.id] ?? { volume: 1, muted: false };
                return (
                  <div className="mixer-track" key={stem.id}>
                    <label>
                      {stem.name} · {Math.round(track.volume * 100)}%
                      <input
                        aria-label={`${stem.name} volume`}
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={track.volume}
                        disabled={presetBlocked}
                        onChange={(e) =>
                          changeTrack(
                            stem.id,
                            Number(e.target.value),
                            track.muted,
                          )
                        }
                      />
                    </label>
                    <label className="output-route">
                      Output for {stem.name}
                      <select
                        aria-label={`${stem.name} output`}
                        disabled={playing || working || presetBlocked}
                        value={
                          routes[stem.id] ??
                          (outputChannels >= 2 ? "stereo:0" : "mono:0")
                        }
                        onChange={(e) => routeStem(stem.id, e.target.value)}
                      >
                        {Array.from(
                          { length: Math.floor(outputChannels / 2) },
                          (_, pair) => (
                            <option
                              key={"stereo" + pair}
                              value={"stereo:" + pair * 2}
                            >
                              Stereo {pair * 2 + 1}–{pair * 2 + 2}
                            </option>
                          ),
                        )}
                        {Array.from(
                          { length: outputChannels },
                          (_, channel) => (
                            <option
                              key={"mono" + channel}
                              value={"mono:" + channel}
                            >
                              Mono {channel + 1}
                              {outputChannels === 2
                                ? channel === 0
                                  ? " (left)"
                                  : " (right)"
                                : ""}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <button
                      type="button"
                      className={track.muted ? "" : "secondary"}
                      aria-label={`Mute ${stem.name}`}
                      aria-pressed={track.muted}
                      disabled={presetBlocked}
                      onClick={() =>
                        changeTrack(stem.id, track.volume, !track.muted)
                      }
                    >
                      {track.muted ? "Unmute" : "Mute"}
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
        <p className="muted">
          PCM and floating-point WAV stems stream in short sections on one
          shared clock. Start and seek may take a moment to buffer. Keep Charts
          open and connected during playback. Compressed formats still load into
          memory.
        </p>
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
            disabled={working || presetBlocked}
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
              disabled={working || presetBlocked}
              onChange={(e) => {
                const seconds = Number(e.target.value);
                setPosition(seconds);
                void act((p) => p.seek(seconds));
              }}
            />
          </label>
          <output aria-label="Playback time" aria-live="off">
            {clock(position)} / {clock(duration)}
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

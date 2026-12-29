import { DeskContext, useDeskPart } from "./audio-desk";
import { platform } from "../platform";
import { nativeDevice } from "../audio/native-stream";
import {
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../AppIcon";
import type { Song } from "@church/music-model";
import {
  audioActionOnSlide,
  audioActionsFor,
  mediaUrl,
  type DeckItem,
  type OutputState,
  type SlideAudio,
} from "@church/slides-model";
import { useAudioOptions } from "../audio/options";
import { useCurrentUser } from "../auth";
import { useChartPads } from "../musician/ChartPads";
import { useSavedAudio } from "../musician/ServiceAudioCache";
import { TrackSelector } from "../musician/ChartMixerTabs";
import { FadeControl } from "../PlaybackBar";
import { api } from "../api";
import { t as tr } from "../i18n";
import {
  SlideAudioContext,
  playbackSources,
  mediaResource,
} from "./SlideDownloads";
import { PlaybackBar } from "../PlaybackBar";
import { RehearsalPlayer, type PlaybackCueHandle } from "../RehearsalPlayer";
import { afterCueFade, fadeToSilence, restoreCueGain } from "../audio/cue-fade";
import { RehearsalEngine } from "../audio/engine";
import { AudioTrackLabel, trackName } from "./SlideAudioControls";
import "../musician/musician.css";

type AudioDevice = { clientId: string; name: string };
type AudioCommand = { action: "start" | "stop"; id: number };

export function SlideAudioToggle({
  owner = false,
  remote = false,
  device = null,
  disabled,
  onClick,
}: {
  owner?: boolean;
  remote?: boolean;
  device?: AudioDevice | null;
  disabled: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className="secondary toolbar-icon-button slides-audio-toggle"
      aria-label={
        remote
          ? tr("Enable audio on the host to control playback.")
          : tr("Use this device for audio")
      }
      aria-pressed={owner}
      title={
        remote
          ? tr("Enable audio on the host to control playback.")
          : owner
            ? tr("Release audio device")
            : device
              ? tr("Audio on {v0}", { v0: device.name })
              : tr("Use this device for audio")
      }
      disabled={disabled}
      onClick={onClick}
    >
      <AppIcon name="audio" />
    </button>
  );
}

function usePlaybackSong(songId?: string | null) {
  const { offline, catalog } = useContext(SlideAudioContext);
  const cached = songId ? catalog?.songs[songId] : undefined;
  const [result, setResult] = useState<{ id: string; song?: Song }>();
  useEffect(() => {
    if (!songId || cached || offline) return;
    const controller = new AbortController();
    void api<Song>(`/songs/${songId}`, "GET", undefined, controller.signal)
      .then((song) => {
        if (!controller.signal.aborted) setResult({ id: songId, song });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ id: songId });
      });
    return () => controller.abort();
  }, [songId, offline, cached]);
  if (songId && (cached || offline)) return { id: songId, song: cached };
  return result?.id === songId ? result : undefined;
}

export function SlideAudioDock({
  items,
  audioRemovalItemId,
  selected,
  live,
  toolbarSlot,
}: {
  items: DeckItem[];
  audioRemovalItemId: string | null;
  selected?: DeckItem;
  live: OutputState;
  toolbarSlot: HTMLElement | null;
}) {
  const desk = useContext(DeskContext);
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!desk) return;
    desk.title = () =>
      dock.current?.querySelector(".slides-playlist-position")?.textContent ??
      "";
    return () => {
      desk.title = undefined;
    };
  }, [desk]);
  const { offline, available, catalog } = useContext(SlideAudioContext);
  const options = useAudioOptions();
  const [isFading, setIsFading] = useState(false);
  const [owner, claim] = useState(false);
  const context = useRef<AudioContext | null>(null);
  const transport = useRef<PlaybackCueHandle>(null);
  const [error, setError] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [command, setCommand] = useState<AudioCommand>();
  const sequence = useRef(0);
  const lastCue = useRef<string | null>(null);
  const fading = useRef<(() => void) | null>(null);
  const active = items.find(({ id }) => id === activeId);
  const liveItem = items.find(({ id }) => id === live.itemId);
  const desired = liveItem ?? selected;
  const desiredRef = useRef(desired);
  desiredRef.current = desired;
  const eligible = (item: DeckItem | undefined) =>
    item &&
    item.id !== audioRemovalItemId &&
    (item.kind === "song"
      ? !!item.songId
      : audioActionsFor(item).playlist.length > 0);
  const activeHasAudio = !!eligible(active);
  const selectedSong = usePlaybackSong(
    selected?.kind === "song" ? selected.songId : undefined,
  )?.song;
  const hasSelectedAudio =
    selected &&
    selected.id !== audioRemovalItemId &&
    (selected.kind === "song"
      ? playbackSources(selected, selectedSong).tracks.some((t) =>
          available(t.resources),
        )
      : audioActionsFor(selected).playlist.some((entry) => {
          if (!offline) return true;
          if (entry.source === "media") {
            const file = catalog?.media[entry.id];
            return !!file && available([file]);
          }
          return playbackSources(
            selected,
            catalog?.songs[entry.songId],
            entry,
          ).tracks.some((t) => available(t.resources));
        }));
  useEffect(
    () => () => {
      void context.current?.close().catch(() => {});
    },
    [],
  );
  useEffect(
    () => () => {
      fading.current?.();
    },
    [],
  );
  function cancelFade() {
    setIsFading(false);
    fading.current?.();
    fading.current = null;
  }
  function stop(seconds: number, after?: () => void) {
    cancelFade();
    setCommand({ action: "stop", id: ++sequence.current });
    const player = transport.current;
    const finish = () => {
      setIsFading(false);
      fading.current = null;
      player?.stop();
      after?.();
    };
    const endsAt = player?.fade(seconds, options.eased);
    if (endsAt != null && context.current) {
      setIsFading(true);
      fading.current = afterCueFade(context.current, endsAt, finish);
    } else finish();
  }
  function followLiveItem() {
    const id = desiredRef.current?.id ?? null;
    if (id !== activeId) setActiveId(id);
  }
  function idle() {
    cancelFade();
    setCommand(undefined);
    followLiveItem();
  }
  useEffect(() => {
    if (!owner) {
      cancelFade();
      setActiveId(null);
      setCommand(undefined);
      lastCue.current = null;
      return;
    }
    const cue =
      !live.blank && liveItem && live.slideId
        ? liveItem.id + ":" + live.slideId
        : null;
    const action =
      cue && cue !== lastCue.current && liveItem
        ? audioActionOnSlide(liveItem, live.slideId)
        : null;
    if (action === "stop" && liveItem) {
      lastCue.current = cue;
      stop(active ? options.seconds : 0, followLiveItem);
      return;
    }
    const playing =
      activeHasAudio &&
      (fading.current !== null || transport.current?.isActive());
    if (active?.id !== desired?.id) {
      if (playing) {
        // The cue belongs to the current live slide. Leaving its audio running
        // must not queue a second track behind it.
        lastCue.current = cue;
        return;
      }
      cancelFade();
      setCommand(undefined);
      followLiveItem();
      return;
    }
    if (!activeHasAudio) {
      cancelFade();
      setCommand(undefined);
    }
    lastCue.current = cue;
    if (activeHasAudio && action === "start" && !playing)
      setCommand({ action: "start", id: ++sequence.current });
  }, [
    owner,
    active?.id,
    activeHasAudio,
    desired?.id,
    live.itemId,
    live.slideId,
    live.blank,
  ]);
  return (
    <div className="slides-audio-dock" ref={dock}>
      {toolbarSlot &&
        createPortal(
          <SlideAudioToggle
            owner={owner}
            disabled={!owner && !hasSelectedAudio}
            onClick={() => {
              if (owner) {
                stop(0);
                claim(false);
                return;
              }
              setError("");
              try {
                context.current ??= new AudioContext({
                  latencyHint: "playback",
                });
                void context.current
                  .resume()
                  .catch(() => setError(tr("Could not start audio playback.")));
                claim(true);
              } catch {
                setError(tr("Could not start audio playback."));
              }
            }}
          />,
          toolbarSlot,
        )}
      {owner && (
        <span className="audio-connection-notice" role="status">
          {tr("Audio on this device")}
        </span>
      )}
      {error && (
        <p role="alert" className="slides-audio-error">
          {error}
        </p>
      )}
      {owner && active && activeHasAudio && context.current && (
        <FadeControl.Provider
          value={{
            start: () => stop(options.seconds, followLiveItem),
            fading: isFading,
          }}
        >
          <ItemPlayback
            key={
              active.id + ":" + JSON.stringify(audioActionsFor(active).playlist)
            }
            item={active}
            context={context.current}
            cueControls={transport}
            command={command}
            canAdvance={() => fading.current === null}
            onIdle={idle}
          />
        </FadeControl.Provider>
      )}
    </div>
  );
}

function ItemPlayback({
  item,
  context,
  cueControls,
  command,
  canAdvance,
  onIdle,
}: {
  item: DeckItem;
  context: AudioContext;
  cueControls: Ref<PlaybackCueHandle>;
  command?: AudioCommand;
  canAdvance: () => boolean;
  onIdle: () => void;
}) {
  const { playlist, loop } = audioActionsFor(item);
  const [selection, setSelection] = useState({
    index: 0,
    replay: 0,
    command,
    auto: command?.action === "start",
  });
  const current =
    selection.command === command
      ? selection
      : {
          ...selection,
          index: command?.action === "start" ? 0 : selection.index,
          command,
          auto: command?.action === "start",
        };
  if (selection !== current) setSelection(current);
  const attached = playlist[current.index];
  const { select } = useContext(SlideAudioContext);
  useEffect(() => {
    select({ item: item.id, index: current.index });
  }, [select, item.id, current.index]);
  const start = current.auto ? (command?.id ?? 0) + current.replay : undefined;
  const ended = () => {
    if (!canAdvance()) return;
    const next = current.index + 1;
    if (next >= playlist.length && !loop) {
      onIdle();
      return;
    }
    setSelection({
      ...current,
      index: next < playlist.length ? next : 0,
      replay: current.replay + 1,
      auto: true,
    });
  };
  const controls = {
    cueControls,
    context,
    playCue: start,
    onEnded: ended,
    onStop: onIdle,
    playlistPosition: attached
      ? tr("{v0} of {v1}", { v0: current.index + 1, v1: playlist.length })
      : undefined,
  };
  return attached?.source === "media" ? (
    <MediaPlayback key={current.index} id={attached.id} {...controls} />
  ) : (
    <SongPlayback
      key={current.index}
      item={item}
      attached={attached}
      {...controls}
    />
  );
}
type PlayerCueProps = {
  context: AudioContext;
  cueControls: Ref<PlaybackCueHandle>;
  playCue?: number;
  onEnded: () => void;
  onStop: () => void;
  playlistPosition?: string;
};
function TrackStatus({
  position,
  children,
}: {
  position?: string;
  children: ReactNode;
}) {
  return (
    <span className="slides-playlist-position">
      {position && <>{position} · </>}
      {children}
    </span>
  );
}
function SongPlayback({
  item,
  attached,
  context,
  cueControls,
  playCue,
  onEnded,
  onStop,
  playlistPosition,
}: PlayerCueProps & { item: DeckItem; attached?: SlideAudio }) {
  const songId = attached?.source === "songs" ? attached.songId : item.songId;
  const [selected, setSelected] = useState("");
  const result = usePlaybackSong(songId);
  const song = result?.song;
  const error = result && !song;
  const { available, offline, select } = useContext(SlideAudioContext);
  const { arrangement, tracks: options } = playbackSources(
    item,
    song,
    attached,
  );
  const tracks = options.filter((t) => available(t.resources));
  const track = tracks.find(({ id }) => id === selected) ?? tracks[0];

  const user = useCurrentUser()!;
  const savedAudio = useSavedAudio(user.id);
  const [expanded, setExpanded] = useState(false);
  const [tab, choose] = useState<"track" | "pad">("track");
  const pads = useChartPads({
    app: "slides",
    userId: user.id,
    song: item.id,
    arrangementId: arrangement?.id,
    musicalKey: track?.musicalKey,
    playbackEnabled: !!track,
    offline,
    savedAudio,
    createPlayer: () => new RehearsalEngine(context, () => {}),
  });
  useEffect(() => pads.activate(expanded && tab === "pad"), [expanded, tab]);
  function chooseSource(id: string) {
    setSelected(id);
    select({ item: item.id, index: 0, track: id });
  }
  useDeskPart("source", () =>
    track
      ? {
          selector: {
            selected: track.id,
            choices: tracks.map((t) => ({ id: t.id, name: trackName(t) })),
          },
          choose: chooseSource,
        }
      : undefined,
  );
  if (!arrangement || !track) {
    return error || (attached && song) ? (
      <p className="slides-audio-error" role="alert">
        {tr("Audio track is unavailable.")}
      </p>
    ) : null;
  }
  return (
    <footer
      className="slides-audio musician-audio"
      aria-label={tr("Audio playback")}
    >
      <TrackStatus position={playlistPosition}>
        {attached?.source === "songs" && song
          ? tr("{v0} · {v1}", { v0: song.title, v1: trackName(track) })
          : trackName(track)}
      </TrackStatus>
      <RehearsalPlayer
        key={track.id}
        preferenceApp="slides"
        chartMixer={{
          expanded,
          toggle: () => setExpanded((v) => !v),
          tab: pads.selector ? tab : "track",
          choose,
          button: pads.button,
          selector: pads.selector,
          panel: pads.panel,
          notice: pads.notice,
          active: pads.active,
          fadePads: pads.fadeAll,
        }}
        cacheOnly={offline}
        createPlayer={() => new RehearsalEngine(context, () => {})}
        cueControls={cueControls}
        playCue={playCue}
        onEnded={onEnded}
        onStop={onStop}
        arrangement={{ ...arrangement, resources: track.resources }}
        close={() => {}}
        dock
        autoLoad
        audioMode={track.kind === "stem" ? "stems" : "practice"}
        trackSelector={
          <TrackSelector
            choices={tracks.map((choice) => ({
              id: choice.id,
              name: trackName(choice),
            }))}
            selected={track.id}
            choose={chooseSource}
          />
        }
      />
    </footer>
  );
}

// Media-library files have a separate authenticated range endpoint. Keep the
// lightweight HTML player when the host or decoder cannot handle the file.
function MediaPlayback(props: PlayerCueProps & { id: string }) {
  const { catalog, offline, available } = useContext(SlideAudioContext);
  const file = catalog?.media[props.id];
  const [fallback, setFallback] = useState(!platform.audio && !offline);
  if (offline && (fallback || !file || !available([file])))
    return <p role="alert">{tr("Audio track is unavailable.")}</p>;
  return fallback ? (
    <BrowserMediaPlayback {...props} />
  ) : (
    <NativeMediaPlayback {...props} fallback={() => setFallback(true)} />
  );
}
function NativeMediaPlayback({
  id,
  context,
  cueControls,
  playCue,
  onEnded,
  onStop,
  playlistPosition,
  fallback,
}: PlayerCueProps & { id: string; fallback: () => void }) {
  const { offline, catalog } = useContext(SlideAudioContext);
  const file = catalog?.media[id];
  const engine = useRef<RehearsalEngine | null>(null);
  const handled = useRef<number | undefined>(undefined);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [, tick] = useState(0);
  const ended = useRef(onEnded);
  ended.current = onEnded;
  useEffect(() => {
    const abort = new AbortController();
    const player = new RehearsalEngine(context, () => {});
    engine.current = player;
    let finished = false;
    const timer = setInterval(() => {
      if (player.runtimeError) setError(player.runtimeError);
      const done =
        player.duration > 0 &&
        !player.playing &&
        !player.buffering &&
        player.position >= player.duration;
      if (done && !finished) ended.current();
      finished = done;
      tick((x) => x + 1);
    }, 100);
    void (async () => {
      if (!offline && !(await nativeDevice())) throw new Error();
      const resource = file ?? (await mediaResource(id, abort.signal));
      await player.load([resource], abort.signal, () => {});
      abort.signal.throwIfAborted();
      player.setMaster(1);
      setReady(true);
    })().catch(() => {
      if (!abort.signal.aborted) fallback();
    });
    return () => {
      abort.abort();
      clearInterval(timer);
      player.dispose();
      engine.current = null;
    };
  }, [context, id]);
  useImperativeHandle(cueControls, () => ({
    isActive: () =>
      !!(engine.current?.transportPlaying || engine.current?.buffering),
    stop: () => engine.current?.stop(),
    fade: (seconds, eased) =>
      engine.current?.fadeForCue(seconds, eased) ?? null,
  }));
  function run(task?: Promise<void>) {
    setError("");
    void task?.catch(() => setError(tr("Could not start audio playback.")));
  }
  useEffect(() => {
    if (ready && playCue !== undefined && handled.current !== playCue) {
      handled.current = playCue;
      engine.current?.stop();
      run(engine.current?.play());
    }
  }, [ready, playCue]);
  const player = engine.current;
  return (
    <footer
      className="slides-audio musician-audio"
      aria-label={tr("Audio playback")}
    >
      <TrackStatus position={playlistPosition}>
        <AudioTrackLabel audio={{ source: "media", id }} />
      </TrackStatus>
      <section className="player musician-player">
        <PlaybackBar
          dock
          ready={ready && !player?.transportBuffering}
          playing={!!player?.transportPlaying}
          position={player?.position ?? 0}
          duration={player?.duration ?? 0}
          stopPlayback={() => {
            player?.stop();
            onStop();
          }}
          togglePlayback={() =>
            player?.transportPlaying ? player.pause() : run(player?.play())
          }
          seek={(seconds) => run(player?.seek(seconds))}
        />
      </section>
      {error && (
        <p role="alert" className="slides-audio-error">
          {error}
        </p>
      )}
    </footer>
  );
}

function BrowserMediaPlayback({
  id,
  context,
  cueControls,
  playCue,
  onEnded,
  onStop,
  playlistPosition,
}: PlayerCueProps & { id: string }) {
  const player = useRef<HTMLAudioElement>(null);
  const nodes = useRef<{
    source: MediaElementAudioSourceNode;
    gain: GainNode;
  } | null>(null);
  const handled = useRef<number | undefined>(undefined);
  const command = useRef(0);
  const starting = useRef<number | undefined>(undefined);
  function attach(audio: HTMLAudioElement) {
    if (nodes.current) return;
    const source = context.createMediaElementSource(audio);
    const gain = context.createGain();
    source.connect(gain);
    gain.connect(context.destination);
    nodes.current = { source, gain };
  }
  async function start(audio: HTMLAudioElement) {
    const current = ++command.current;
    starting.current = current;
    try {
      setError("");
      attach(audio);
      const gain = nodes.current?.gain.gain;
      if (gain) restoreCueGain(gain, context.currentTime);
      await context.resume();
      if (current === command.current) await audio.play();
    } catch {
      if (current === command.current)
        setError(tr("Could not start audio playback."));
    } finally {
      if (starting.current === current) starting.current = undefined;
    }
  }
  const [state, setState] = useState({
    ready: false,
    playing: false,
    position: 0,
    duration: 0,
  });
  const [error, setError] = useState("");
  function sync() {
    const audio = player.current;
    if (audio)
      setState({
        ready:
          audio.readyState >= HTMLMediaElement.HAVE_METADATA && !audio.error,
        playing: !audio.paused && !audio.ended,
        position: audio.currentTime,
        duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      });
  }
  useEffect(() => {
    const audio = player.current;
    return () => {
      ++command.current;
      audio?.pause();
      nodes.current?.source.disconnect();
      nodes.current?.gain.disconnect();
    };
  }, []);
  function stop() {
    ++command.current;
    starting.current = undefined;
    if (!player.current) return;
    player.current.pause();
    if (player.current.readyState) player.current.currentTime = 0;
    sync();
  }
  useImperativeHandle(cueControls, () => ({
    isActive: () => {
      const audio = player.current;
      return (
        starting.current !== undefined ||
        !!(audio && !audio.paused && !audio.ended)
      );
    },
    stop,
    fade(seconds, eased) {
      const gain = nodes.current?.gain.gain;
      if (!gain || !player.current || player.current.paused || !seconds)
        return null;
      return fadeToSilence(gain, context.currentTime, seconds, eased);
    },
  }));
  useEffect(() => {
    const audio = player.current;
    if (
      audio &&
      state.ready &&
      playCue !== undefined &&
      handled.current !== playCue
    ) {
      handled.current = playCue;
      stop();
      void start(audio);
    }
  }, [state.ready, playCue]);
  return (
    <footer
      className="slides-audio musician-audio"
      aria-label={tr("Audio playback")}
    >
      <TrackStatus position={playlistPosition}>
        <AudioTrackLabel audio={{ source: "media", id }} />
      </TrackStatus>
      <section className="player musician-player">
        <audio
          ref={player}
          src={mediaUrl({ id })}
          preload="metadata"
          onLoadedMetadata={sync}
          onDurationChange={sync}
          onPlay={sync}
          onPause={sync}
          onTimeUpdate={sync}
          onEnded={() => {
            stop();
            onEnded();
          }}
          onError={() => {
            sync();
            setError(tr("Audio track is unavailable."));
          }}
        />
        <PlaybackBar
          dock
          {...state}
          stopPlayback={() => {
            stop();
            onStop();
          }}
          togglePlayback={() => {
            const audio = player.current;
            if (!audio) return;
            if (audio.paused) void start(audio);
            else audio.pause();
          }}
          seek={(value) => {
            if (player.current) player.current.currentTime = value;
          }}
        />
      </section>
      {error && (
        <p role="alert" className="slides-audio-error">
          {error}
        </p>
      )}
    </footer>
  );
}

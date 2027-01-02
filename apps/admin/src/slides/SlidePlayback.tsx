import { videoControl } from "./video-control";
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

type AudioCommand = { action: "start" | "stop"; id: number };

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

export type MusicControl = {
  isActive: () => boolean;
  enable: (enabled: boolean) => void;
};

export function SlideAudioDock({
  shared,
  videoId,
  soundtrack,
  owner,
  items,
  audioRemovalItemId,
  selected,
  live,
  musicControl,
}: {
  shared: boolean;
  videoId?: number;
  soundtrack?: boolean;
  owner: boolean;
  items: DeckItem[];
  audioRemovalItemId: string | null;
  selected?: DeckItem;
  live: OutputState;
  musicControl: Ref<MusicControl>;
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
  const options = useAudioOptions();
  const [isFading, setIsFading] = useState(false);

  const context = useRef<AudioContext | null>(null);
  const [readyContext, setReadyContext] = useState<AudioContext>();
  function unlock() {
    try {
      const ctx = (context.current ??= new AudioContext({
        latencyHint: "playback",
      }));
      const update = () => {
        if (ctx.state === "running") setReadyContext(ctx);
      };
      ctx.onstatechange = update;
      update();
      void ctx
        .resume()
        .then(update)
        .catch(() => setError(tr("Could not start audio playback.")));
    } catch {
      setError(tr("Could not start audio playback."));
    }
  }
  useEffect(() => {
    if (!owner) return;
    unlock();
    const resume = () => {
      if (context.current?.state === "suspended") unlock();
    };
    document.addEventListener("pointerup", resume, true);
    document.addEventListener("keydown", resume, true);
    return () => {
      document.removeEventListener("pointerup", resume, true);
      document.removeEventListener("keydown", resume, true);
    };
  }, [owner]);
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
  const [leadRevision, lead] = useState(0);
  useDeskPart("program", () => ({
    id: activeHasAudio ? active!.id : "",
    lead: () => lead((v) => v + 1),
    choose: (id) => {
      if (id && !items.some((i) => i.id === id && eligible(i))) return;
      cancelFade();
      setCommand(undefined);
      setActiveId(id || null);
    },
  }));
  // Keep audio activation in the menu's user gesture for mobile browsers.
  useImperativeHandle(musicControl, () => ({
    isActive: () => fading.current !== null || !!transport.current?.isActive(),
    enable(enabled) {
      if (!enabled) return stop(0);
      setError("");
      unlock();
    },
  }));
  useEffect(
    () => () => {
      if (context.current) context.current.onstatechange = null;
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
    if (desk?.forward) {
      // A promoted follower must not trigger the current slide's cue twice.
      lastCue.current =
        !live.blank && liveItem && live.slideId
          ? liveItem.id + ":" + live.slideId
          : null;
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
    // Charts already owns the track for these lyric cues.
    if (activeHasAudio && action === "start" && !playing && !live.fromCharts)
      setCommand({ action: "start", id: ++sequence.current });
  }, [
    owner,
    leadRevision,
    active?.id,
    activeHasAudio,
    desired?.id,
    live.itemId,
    live.slideId,
    live.blank,
  ]);
  useEffect(() => {
    if (
      videoId === undefined ||
      !owner ||
      !active ||
      active.id === live.itemId ||
      desk?.forward
    )
      return;
    const check = () => {
      const state = videoControl.snapshot();
      if (
        (soundtrack || (state?.id === videoId && state.audio)) &&
        !fading.current &&
        transport.current?.isActive()
      )
        stop(options.seconds, followLiveItem);
    };
    check();
    return videoControl.subscribe(check);
  }, [videoId, soundtrack, owner, active?.id, live.itemId, leadRevision]);
  return (
    <div
      className="slides-audio-dock"
      style={videoId !== undefined ? { display: "none" } : undefined}
      ref={dock}
    >
      {owner && (shared || (activeHasAudio && !readyContext)) && (
        <span className="audio-connection-notice" role="status">
          {readyContext
            ? tr("Audio on this device")
            : tr("Tap to enable audio")}
        </span>
      )}
      {error && (
        <p role="alert" className="slides-audio-error">
          {error}
        </p>
      )}
      {owner && active && activeHasAudio && readyContext && (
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
            context={readyContext}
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
  const desk = useContext(DeskContext);
  useDeskPart("entry", () => ({
    index: current.index,
    choose: (index) => {
      if (index >= 0 && index < playlist.length)
        setSelection({ ...current, index, auto: false });
    },
  }));
  const attached = playlist[current.index];
  const { select } = useContext(SlideAudioContext);
  useEffect(() => {
    select({ item: item.id, index: current.index });
  }, [select, item.id, current.index]);
  const start = current.auto ? (command?.id ?? 0) + current.replay : undefined;
  const ended = () => {
    if (desk?.forward || !canAdvance()) return;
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
  const { available, offline, select, sessionPads } =
    useContext(SlideAudioContext);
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
    sessionPads,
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
  const desk = useContext(DeskContext);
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
            choose={(id) =>
              desk?.forward
                ? desk.forward({ type: "select", bank: "track", id })
                : chooseSource(id)
            }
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
  const desk = useContext(DeskContext);
  useDeskPart("clock", () => {
    const p = engine.current;
    return p && ready && !p.buffering
      ? {
          playing: p.playing,
          position: p.timelinePosition,
          scheduledFrom: p.scheduledFrom,
          steer: (delta) => p.steer(delta),
          align: (pos, playing, from) =>
            run(p.alignPlayback(pos, playing, undefined, from)),
        }
      : undefined;
  });
  function run(task?: Promise<void>) {
    setError("");
    void task?.catch(() => setError(tr("Could not start audio playback.")));
  }
  useEffect(() => {
    if (ready && playCue !== undefined && handled.current !== playCue) {
      handled.current = playCue;
      engine.current?.stop();
      run(engine.current?.play(undefined, desk?.startLead));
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
            player?.transportPlaying
              ? player.pause()
              : run(player?.play(undefined, desk?.startLead))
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
  useDeskPart("clock", () => {
    const audio = player.current;
    return audio && state.ready
      ? {
          playing: !audio.paused && !audio.ended,
          position: audio.currentTime,
          align: (pos, playing, from) => {
            if (!playing) audio.pause();
            audio.currentTime = Math.max(0, pos);
            if (playing && audio.paused) void start(audio);
            sync();
          },
        }
      : undefined;
  });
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

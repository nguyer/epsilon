import { useEffect, useState } from "react";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  sortableKeyboardCoordinates,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { musicalKeyLabel, type Song } from "@church/music-model";
import {
  maxAudioTracks,
  type DeckItem,
  type Slide,
  type SlideAudio,
  type SlideAudioActions,
} from "@church/slides-model";
import { AppIcon } from "../AppIcon";
import { api } from "../api";
import { t as tr } from "../i18n";
import { arrangementTracks } from "../musician/chart-music";
import { WorkspaceTabs } from "../WorkspaceNavigation";
import { MediaPicker } from "./MediaPicker";
import { Modal, ModalPresence } from "./Modal";

export function trackName(track: ReturnType<typeof arrangementTracks>[number]) {
  return tr("{v0} · {v1}", {
    v0: track.kind === "stem" ? tr("Multitrack") : track.resources[0].name,
    v1: musicalKeyLabel(track.musicalKey),
  });
}

export function SlideAudioControls({
  item,
  slides,
  token,
  disabled: locked,
  draft,
  change,
}: {
  item: DeckItem;
  slides: Slide[];
  token: string;
  disabled: boolean;
  draft: SlideAudioActions;
  change: (data: SlideAudioActions) => void;
}) {
  const [open, setOpen] = useState(false);
  const isSong = item.kind === "song";
  const stale =
    isSong &&
    !!(draft.startSlideId || draft.stopSlideId) &&
    draft.sourceHash !== item.sourceHash;
  const ids = new Set(slides.map(({ id }) => id));
  const missing = [draft.startSlideId, draft.stopSlideId].some(
    (id) => id && !ids.has(id),
  );
  function changeCue(key: "startSlideId" | "stopSlideId", id: string) {
    const previous = stale
      ? {
          ...draft,
          startSlideId: undefined,
          stopSlideId: undefined,
          timing: undefined,
        }
      : draft;
    change({
      ...previous,
      [key]: id || undefined,
      sourceHash: isSong ? item.sourceHash : undefined,
    });
  }
  function removeTrack(index: number) {
    change({
      ...draft,
      playlist: draft.playlist.filter((_, i) => i !== index),
      ...(draft.playlist.length === 1
        ? { startSlideId: undefined, stopSlideId: undefined }
        : {}),
    });
  }
  return (
    <details className="editor-format format-section" open>
      <summary>{tr("Audio")}</summary>
      <div className="format-section-body">
        {isSong ? (
          <p className="muted">
            {tr(
              "Choose from tracks for the scheduled key in the playback bar.",
            )}
          </p>
        ) : (
          <>
            {draft.playlist.length > 0 && (
              <AudioPlaylist
                tracks={draft.playlist}
                locked={locked}
                removeTrack={removeTrack}
                reorder={(playlist) => change({ ...draft, playlist })}
              />
            )}
            <button
              type="button"
              className="secondary slides-add-track"
              disabled={locked || draft.playlist.length >= maxAudioTracks}
              onClick={() => setOpen(true)}
            >
              <AppIcon name="add" />
              {tr("Track")}
            </button>
            <ModalPresence>
              {open && (
                <SlideAudioPicker
                  token={token}
                  start={draft.playlist.at(-1)?.source ?? "songs"}
                  close={() => setOpen(false)}
                  choose={(audio) => {
                    change({ ...draft, playlist: [...draft.playlist, audio] });
                    setOpen(false);
                  }}
                />
              )}
            </ModalPresence>
          </>
        )}
        {(isSong || !!draft.playlist.length) && (
          <>
            {(stale || missing) && (
              <p role="status">
                {tr(
                  "An audio cue refers to a slide that changed or was removed.",
                )}
              </p>
            )}
            {(["startSlideId", "stopSlideId"] as const).map((key) => (
              <label key={key}>
                {tr(
                  key === "startSlideId" ? "Start on slide" : "Stop on slide",
                )}
                <select
                  disabled={locked}
                  value={stale ? "" : (draft[key] ?? "")}
                  onChange={(event) => changeCue(key, event.target.value)}
                >
                  <option value="">
                    {tr(key === "startSlideId" ? "Manual" : "No stop slide")}
                  </option>
                  {!stale && draft[key] && !ids.has(draft[key]) && (
                    <option value={draft[key]} disabled>
                      {tr("Slide unavailable")}
                    </option>
                  )}
                  {slides.map(({ id, text }, index) => (
                    <option
                      key={id}
                      value={id}
                      disabled={
                        !stale &&
                        draft[
                          key === "startSlideId"
                            ? "stopSlideId"
                            : "startSlideId"
                        ] === id
                      }
                    >
                      {tr("Slide {v0}", { v0: index + 1 })}
                      {text ? " · " + text.split("\n")[0].slice(0, 40) : ""}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {stale && (
              <button
                type="button"
                className="secondary"
                disabled={locked}
                onClick={() => changeCue("startSlideId", "")}
              >
                {tr("Clear slide cues")}
              </button>
            )}
            <label className="format-toggle">
              <input
                type="checkbox"
                disabled={locked}
                checked={draft.loop ?? false}
                onChange={(event) =>
                  change({ ...draft, loop: event.target.checked || undefined })
                }
              />
              {tr(draft.playlist.length > 1 ? "Loop playlist" : "Loop track")}
            </label>
            <label>
              {tr("Fade-out duration (seconds)")}
              <input
                type="number"
                min={0}
                max={30}
                step={0.1}
                disabled={locked}
                value={draft.fadeSeconds}
                onChange={(event) => {
                  const seconds =
                    event.target.value === "" ? 0 : event.target.valueAsNumber;
                  if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 30)
                    change({ ...draft, fadeSeconds: seconds });
                }}
              />
            </label>
          </>
        )}
      </div>
    </details>
  );
}

function AudioPlaylist({
  tracks,
  locked,
  removeTrack,
  reorder,
}: {
  tracks: SlideAudio[];
  locked: boolean;
  removeTrack: (index: number) => void;
  reorder: (tracks: SlideAudio[]) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const occurrences = new Map<string, number>();
  const ids = tracks.map((track) => {
    const key = JSON.stringify(track);
    const count = occurrences.get(key) ?? 0;
    occurrences.set(key, count + 1);
    return key + ":" + count;
  });
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (locked || !over || active.id === over.id) return;
        const from = ids.indexOf(String(active.id));
        const to = ids.indexOf(String(over.id));
        if (from >= 0 && to >= 0) reorder(arrayMove(tracks, from, to));
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="slides-audio-playlist">
          {tracks.map((track, index) => (
            <SortableAudioTrack
              key={ids[index]}
              id={ids[index]}
              track={track}
              sortable={!locked && tracks.length > 1}
              locked={locked}
              remove={() => removeTrack(index)}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function SortableAudioTrack({
  id,
  track,
  sortable,
  locked,
  remove,
}: {
  id: string;
  track: SlideAudio;
  sortable: boolean;
  locked: boolean;
  remove: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: !sortable });
  return (
    <li
      ref={setNodeRef}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <span
        className="slides-audio-track-name"
        {...(sortable ? { ...attributes, ...listeners } : {})}
      >
        <AudioTrackLabel audio={track} />
      </span>
      <button
        type="button"
        className="secondary slides-remove-track"
        aria-label={tr("Remove track")}
        title={tr("Remove track")}
        disabled={locked}
        onClick={remove}
      >
        <AppIcon name="close" />
      </button>
    </li>
  );
}

export function AudioTrackLabel({ audio }: { audio: SlideAudio }) {
  const [label, setLabel] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const value =
      audio.source === "media"
        ? api<{ name: string }>(
            `/media/assets/${audio.id}/audio`,
            "GET",
            undefined,
            controller.signal,
          ).then(({ name }) => name)
        : api<Song>(
            `/songs/${audio.songId}`,
            "GET",
            undefined,
            controller.signal,
          ).then((song) => {
            const arrangement = song.arrangements.find(
              ({ id }) => id === audio.arrangementId,
            );
            const track =
              arrangement &&
              arrangementTracks(arrangement).find(
                ({ id }) => id === audio.trackId,
              );
            return track
              ? `${song.title} · ${trackName(track)}`
              : tr("Audio track is unavailable.");
          });
    setLabel("");
    void value
      .then((name) => {
        if (!controller.signal.aborted) setLabel(name);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLabel(tr("Audio track is unavailable."));
      });
    return () => controller.abort();
  }, [
    audio?.source,
    audio?.source === "media" ? audio.id : audio?.songId,
    audio?.source === "songs" ? audio.arrangementId : null,
    audio?.source === "songs" ? audio.trackId : null,
  ]);
  return <span>{label || tr("Track")}</span>;
}

function SlideAudioPicker({
  token,
  start,
  close,
  choose,
}: {
  token: string;
  start: SlideAudio["source"];
  close: () => void;
  choose: (audio: SlideAudio) => void;
}) {
  const [source, setSource] = useState(start);
  const tabs = (
    <WorkspaceTabs
      label={tr("Audio source")}
      value={source}
      items={[
        { id: "songs", label: tr("Songs") },
        { id: "media", label: tr("Media") },
      ]}
      choose={(id) => setSource(id === "media" ? "media" : "songs")}
    />
  );
  if (source === "media") {
    return (
      <MediaPicker
        kind="audio"
        token={token}
        toolbar={tabs}
        close={close}
        choose={({ id }) => choose({ source: "media", id })}
      />
    );
  }
  return (
    <Modal title={tr("Choose audio track")} close={close}>
      {tabs}
      <SongTrackPicker choose={choose} />
    </Modal>
  );
}

function SongTrackPicker({ choose }: { choose: (audio: SlideAudio) => void }) {
  const [songs, setSongs] = useState<Pick<Song, "id" | "title">[] | null>(null);
  const [songId, setSongId] = useState("");
  const [song, setSong] = useState<Song | null>(null);
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<Song[]>("/songs", "GET", undefined, controller.signal)
      .then(setSongs)
      .catch(() => {
        if (!controller.signal.aborted) setError(tr("Could not load songs."));
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!songId) return;
    const controller = new AbortController();
    setSong(null);
    setChoice("");
    setError("");
    void api<Song>(`/songs/${songId}`, "GET", undefined, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setSong(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(tr("Could not load songs."));
      });
    return () => controller.abort();
  }, [songId]);
  const tracks =
    song?.id === songId
      ? song.arrangements.flatMap((arrangement) =>
          arrangementTracks(arrangement).map((track) => ({
            arrangement,
            track,
            value: `${arrangement.id}/${track.id}`,
          })),
        )
      : [];
  const selected = tracks.find(({ value }) => value === choice) ?? tracks[0];
  return (
    <div className="slides-song-audio-picker">
      <label>
        {tr("Find a song")}
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <label>
        {tr("Song")}
        <select
          value={songId}
          onChange={(event) => setSongId(event.target.value)}
        >
          <option value="">{tr("Choose song")}</option>
          {songs
            ?.filter(
              ({ id, title }) =>
                id === songId ||
                title
                  .toLocaleLowerCase()
                  .includes(query.trim().toLocaleLowerCase()),
            )
            .map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
        </select>
      </label>
      {selected ? (
        <label>
          {tr("Track")}
          <select
            value={selected.value}
            onChange={(event) => setChoice(event.target.value)}
          >
            {tracks.map(({ value, arrangement, track }) => (
              <option key={value} value={value}>
                {arrangement.name} · {trackName(track)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        song?.id === songId && <p>{tr("This song has no tracks.")}</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions">
        <button
          type="button"
          disabled={!selected}
          onClick={() => {
            if (selected)
              choose({
                source: "songs",
                songId,
                arrangementId: selected.arrangement.id,
                trackId: selected.track.id,
              });
          }}
        >
          {tr("Use selected track")}
        </button>
      </div>
    </div>
  );
}

import { useOfflineSession } from "./auth";
import { t as tr } from "./i18n";
import { useEffect, useRef, useState } from "react";
import type { ServiceItem, ServiceItemInput } from "@church/planning-model";
import { itemKinds } from "@church/planning-model";
import {
  keys,
  musicalKeyLabel,
  selectableKeys,
  musicalKeyInput,
  type Song,
  type Arrangement,
  type MusicalKey,
} from "@church/music-model";
import { api } from "./api";
import { TaggedPicker } from "./TaggedPicker";
function estimatedMinutes(arrangement?: Arrangement) {
  return Math.min(240, Math.ceil((arrangement?.durationSeconds ?? 0) / 60));
}

export function ItemForm({
  value,
  songs,
  busy,
  save,
  useCachedSongs = false,
  template = false,
}: {
  value?: ServiceItem;
  template?: boolean;
  songs: Song[];
  useCachedSongs?: boolean;
  busy: boolean;
  save: (data: ServiceItemInput) => Promise<boolean>;
}) {
  const offline = useOfflineSession() || useCachedSongs;
  const [kind, setKind] = useState<ServiceItemInput["kind"]>(
      value?.kind ?? "song",
    ),
    [title, setTitle] = useState(value?.title ?? ""),
    [notes, setNotes] = useState(value?.notes ?? ""),
    [duration, setDuration] = useState(value?.durationMinutes ?? 0);
  const [songId, setSongId] = useState(value?.songId ?? ""),
    [arrangementId, setArrangementId] = useState(value?.arrangementId ?? ""),
    [keyChoice, setKeyChoice] = useState<{
      arrangementId: string;
      key: MusicalKey;
    } | null>(
      value?.arrangementId && value.scheduledKey
        ? { arrangementId: value.arrangementId, key: value.scheduledKey }
        : null,
    ),
    [arrangements, setArrangements] = useState<Arrangement[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const defaultSong = useRef<string | null>(null),
    durationEdited = useRef(false);
  useEffect(() => {
    let active = true;
    setArrangements([]);
    setError("");
    if (!songId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const saved = songs.find((s) => s.id === songId);
    void (
      offline
        ? Promise.resolve({ ...saved, arrangements: saved?.arrangements ?? [] })
        : api<Song>("/songs/" + songId)
    )
      .then((song) => {
        if (active) {
          setArrangements(song.arrangements);
          const only =
            song.arrangements.length === 1 ? song.arrangements[0] : undefined;
          setArrangementId((current) =>
            song.arrangements.some((a) => a.id === current)
              ? current
              : (only?.id ?? ""),
          );
          if (defaultSong.current === songId) {
            if (!durationEdited.current) setDuration(estimatedMinutes(only));
            defaultSong.current = null;
          }
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [songId, offline, songs]);
  const arrangement = arrangements.find(({ id }) => id === arrangementId);
  const key =
    keyChoice?.arrangementId === arrangement?.id
      ? keyChoice?.key
      : arrangement?.musicalKey;
  const original = useRef(value);
  const [overlap, setOverlap] = useState(false);
  function takeIncoming() {
    if (!value) return;
    setSongId(value.songId ?? "");
    setArrangementId(value.arrangementId ?? "");
    setKeyChoice(
      value.arrangementId && value.scheduledKey
        ? { arrangementId: value.arrangementId, key: value.scheduledKey }
        : null,
    );
    setOverlap(false);
  }
  useEffect(() => {
    const prev = original.current;
    original.current = value;
    if (
      !prev ||
      !value ||
      prev.id !== value.id ||
      !value.arrangementId ||
      (prev.arrangementId === value.arrangementId &&
        prev.scheduledKey === value.scheduledKey)
    )
      return;
    if (
      arrangementId === prev.arrangementId &&
      (!key || key === (prev.scheduledKey ?? prev.musicalKey))
    )
      takeIncoming();
    else
      setOverlap(
        arrangementId !== value.arrangementId ||
          key !== (value.scheduledKey ?? value.musicalKey),
      );
  }, [value?.id, value?.arrangementId, value?.scheduledKey]);
  const badgesByKey = new Map<MusicalKey, Set<"pdf" | "track">>();
  if (arrangement) {
    for (const resource of arrangement.resources ?? []) {
      const resourceKey = resource.musicalKey ?? arrangement.musicalKey;
      const badges = badgesByKey.get(resourceKey) ?? new Set<"pdf" | "track">();
      badges.add(resource.kind === "pdf" ? "pdf" : "track");
      badgesByKey.set(resourceKey, badges);
    }
  }
  const resourceBadges = {
    pdf: { icon: "lyricsSheet", label: tr("PDFs available") },
    track: { icon: "music", label: tr("Tracks available") },
  };
  const isAssignedSong = kind === "song" && !template;
  return (
    <form
      className="planner-form"
      aria-label={value ? tr("Edit service item") : tr("Add service item")}
      onSubmit={(e) => {
        e.preventDefault();
        if (overlap || busy || loading || error || (isAssignedSong && !key))
          return;
        void (async () => {
          const ok = await save({
            kind,
            title,
            notes,
            durationMinutes: duration,
            arrangementId: isAssignedSong ? arrangementId || null : null,
            scheduledKey: isAssignedSong ? (key ?? null) : null,
            placeholder: kind === "song" && template,
          });
          if (ok && !value) {
            setTitle("");
            setNotes("");
            setDuration(0);
            setSongId("");
            setArrangementId("");
            setKeyChoice(null);
          }
        })();
      }}
    >
      {overlap && (
        <div role="alert" className="session-draft">
          <strong>
            {tr("Another editor changed this arrangement or key.")}
          </strong>
          <span>
            {value?.arrangementName} ·{" "}
            {value?.scheduledKey ?? value?.musicalKey}
          </span>
          <div className="modal-actions">
            <button className="secondary" type="button" onClick={takeIncoming}>
              {tr("Use incoming")}
            </button>
            <button type="button" onClick={() => setOverlap(false)}>
              {tr("Keep my draft")}
            </button>
          </div>
        </div>
      )}
      <fieldset disabled={busy}>
        <div className="grid">
          <label>
            {tr("Item type")}
            <select
              value={kind}
              onChange={(e) =>
                setKind(e.target.value as ServiceItemInput["kind"])
              }
            >
              {itemKinds.map((k) => (
                <option key={k} value={k}>
                  {tr(k.charAt(0).toUpperCase() + k.slice(1))}
                </option>
              ))}
            </select>
          </label>
          <label>
            {kind === "song" ? tr("Item label (optional)") : tr("Item title")}
            <input
              required={kind !== "song"}
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                kind === "song" ? tr("Uses the song title if blank") : ""
              }
            />
          </label>
          <label>
            {tr("Estimated minutes")}
            <input
              type="number"
              min={0}
              max={240}
              step={1}
              value={duration}
              onChange={(e) => {
                durationEdited.current = true;
                setDuration(Number(e.target.value));
              }}
            />
          </label>
        </div>
        {kind === "song" && !template && (
          <div className="grid service-song-pickers">
            <TaggedPicker
              label={tr("Song")}
              placeholder={tr("Choose a song")}
              searchLabel={tr("Search songs")}
              emptyLabel={tr("No songs found.")}
              value={songId}
              disabled={busy}
              options={songs.map(({ id, title, tags }) => ({
                id,
                label: title,
                tags,
              }))}
              onChoose={(id) => {
                defaultSong.current = id;
                durationEdited.current = false;
                setSongId(id);
                setArrangementId("");
                setKeyChoice(null);
                setDuration(0);
              }}
            />
            <TaggedPicker
              label={tr("Arrangement")}
              placeholder={
                loading
                  ? tr("Loading arrangements…")
                  : tr("Choose an arrangement")
              }
              value={arrangementId}
              disabled={busy || loading || !songId || !arrangements.length}
              options={arrangements.map(({ id, name, tags }) => ({
                id,
                label: name,
                tags,
              }))}
              onChoose={(id) => {
                setArrangementId(id);
                setKeyChoice(null);
                durationEdited.current = false;
                setDuration(
                  estimatedMinutes(arrangements.find((a) => a.id === id)),
                );
              }}
            />
            <TaggedPicker
              label={tr("Key")}
              placeholder="—"
              value={key ?? ""}
              disabled={busy || loading || !arrangement}
              options={selectableKeys.map((label) => {
                const id =
                  key && musicalKeyLabel(key) === label
                    ? key
                    : ([label, ...keys].find(
                        (candidate) =>
                          musicalKeyLabel(candidate) === label &&
                          (badgesByKey.has(candidate) ||
                            arrangement?.keyTags?.[candidate]?.length),
                      ) ?? label);
                return {
                  id,
                  label,
                  tags: arrangement?.keyTags?.[id],
                  badges: (["track", "pdf"] as const)
                    .filter((kind) => badgesByKey.get(id)?.has(kind))
                    .map((kind) => resourceBadges[kind]),
                };
              })}
              onChoose={(id) =>
                setKeyChoice({ arrangementId, key: musicalKeyInput.parse(id) })
              }
            />
          </div>
        )}
        {kind === "song" &&
          songId &&
          !loading &&
          !arrangements.length &&
          !error && (
            <p className="muted">
              {tr(
                "This song has no arrangements. Add one in the music library first.",
              )}
            </p>
          )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <label>
          {tr("Item notes")}
          <textarea
            rows={3}
            maxLength={20000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={tr(
              "Reading reference, transition, speaker or other instructions",
            )}
          />
        </label>
        <button disabled={loading || !!error || (isAssignedSong && !key)}>
          {value ? tr("Save item") : tr("Add item")}
        </button>
      </fieldset>
    </form>
  );
}

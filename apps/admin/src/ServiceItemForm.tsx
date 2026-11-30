import { t as tr } from "./i18n";
import { useEffect, useRef, useState } from "react";
import type { ServiceItem, ServiceItemInput } from "@church/planning-model";
import { itemKinds } from "@church/planning-model";
import {
  keys,
  musicalKeyInput,
  type Song,
  type Arrangement,
  type MusicalKey,
} from "@church/music-model";
import { api } from "./api";
function estimatedMinutes(arrangement?: Arrangement) {
  return Math.min(240, Math.ceil((arrangement?.durationSeconds ?? 0) / 60));
}

export function ItemForm({
  value,
  songs,
  busy,
  save,
  template = false,
}: {
  value?: ServiceItem;
  template?: boolean;
  songs: Song[];
  busy: boolean;
  save: (data: ServiceItemInput) => Promise<boolean>;
}) {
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
    void api<Song>("/songs/" + songId)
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
  }, [songId]);
  const arrangement = arrangements.find(({ id }) => id === arrangementId);
  const key =
    keyChoice?.arrangementId === arrangement?.id
      ? keyChoice?.key
      : arrangement?.musicalKey;
  const isAssignedSong = kind === "song" && !template;
  return (
    <form
      className="planner-form"
      aria-label={value ? tr("Edit service item") : tr("Add service item")}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || loading || error || (isAssignedSong && !key)) return;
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
          <div className="grid">
            <label>
              {tr("Song")}
              <select
                required
                value={songId}
                onChange={(e) => {
                  defaultSong.current = e.target.value;
                  durationEdited.current = false;
                  setSongId(e.target.value);
                  setArrangementId("");
                  setKeyChoice(null);
                  setDuration(0);
                }}
              >
                <option value="">{tr("Choose a song")}</option>
                {songs.map((song) => (
                  <option key={song.id} value={song.id}>
                    {song.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr("Arrangement")}
              <select
                required
                disabled={loading || !songId}
                value={arrangementId}
                onChange={(e) => {
                  setArrangementId(e.target.value);
                  setKeyChoice(null);
                  durationEdited.current = false;
                  const selected = arrangements.find(
                    (a) => a.id === e.target.value,
                  );
                  setDuration(estimatedMinutes(selected));
                }}
              >
                <option value="">
                  {loading
                    ? tr("Loading arrangements…")
                    : tr("Choose an arrangement")}
                </option>
                {arrangements.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr("Key")}
              <select
                value={key ?? ""}
                disabled={loading || !arrangement}
                required
                onChange={(event) =>
                  setKeyChoice({
                    arrangementId,
                    key: musicalKeyInput.parse(event.target.value),
                  })
                }
              >
                {!key && <option value="">—</option>}
                {keys.map((key) => (
                  <option key={key}>{key}</option>
                ))}
              </select>
            </label>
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

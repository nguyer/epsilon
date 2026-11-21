import { useEffect, useState } from "react";
import {
  keys,
  type Song,
  type Arrangement,
  type SongInput,
  type ArrangementInput,
} from "@church/music-model";
import { api } from "./api";
import { uploadResources, type UploadProgress } from "./resource-uploads";
import { writeRoute, routeId } from "./routes";
import { WorkspaceSidebar, WorkspaceTabs } from "./WorkspaceNavigation";
import { AppIcon } from "./AppIcon";
import { ResourceList, type ResourceAction } from "./ResourceList";
import "./songs.css";
const emptySong: SongInput = {
  title: "",
  author: "",
  ccli: "",
  lyrics: "",
  durationSeconds: null,
};
const emptyArrangement: ArrangementInput = {
  name: "",
  musicalKey: "G",
  bpm: null,
  timeSignature: "4/4",
  chart: "",
  playbackGainDb: 0,
};
export function SongsLibrary({ readOnly }: { readOnly: boolean }) {
  const [songs, setSongs] = useState<Song[]>([]),
    [song, setSong] = useState<Song | null>(null),
    [draft, setDraft] = useState(emptySong),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [creating, setCreating] = useState(false),
    [showTrash, setShowTrash] = useState(false),
    [trashedSong, setTrashedSong] = useState<Song | null>(null),
    [selected, setSelected] = useState<string | null>(null),
    [adding, setAdding] = useState(false);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function refresh(trashed = showTrash) {
    setSongs(await api<Song[]>(trashed ? "/songs?trashed=true" : "/songs"));
  }
  function accept(s: Song, preferred?: string | null) {
    setSong(s);
    setTrashedSong(null);
    setShowTrash(false);
    setDraft({
      title: s.title,
      author: s.author,
      ccli: s.ccli,
      lyrics: s.lyrics,
      durationSeconds: s.durationSeconds,
    });
    setCreating(false);
    const next =
      s.arrangements.find((a) => a.id === preferred)?.id ??
      s.arrangements[0]?.id ??
      null;
    setSelected(next);
    setAdding(preferred === "new");
    writeRoute(`/songs/${s.id}`, {
      arrangement: preferred === "new" ? "new" : next,
    });
  }
  async function reload(preferred: string | null = selected) {
    if (song) accept(await api<Song>(`/songs/${song.id}`), preferred);
  }
  useEffect(() => {
    let active = true;
    setBusy(true);
    void (async () => {
      try {
        const trashId = new URLSearchParams(location.search).get("trash");
        const list = await api<Song[]>(
          trashId ? "/songs?trashed=true" : "/songs",
        );
        if (!active) return;
        setSongs(list);
        if (trashId) {
          setShowTrash(true);
          setTrashedSong(list.find((s) => s.id === trashId) ?? null);
          return;
        }
        const id = routeId("songs", "songs");
        if (id) {
          const s = await api<Song>(`/songs/${id}`);
          if (active)
            accept(s, new URLSearchParams(location.search).get("arrangement"));
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        if (active) setBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  const arrangement = song?.arrangements.find((a) => a.id === selected);
  return (
    <main className="people-page songs-workspace">
      {readOnly && (
        <p className="device-banner">
          Library editing is disabled on this connection.
        </p>
      )}
      <div className="people-layout">
        <WorkspaceSidebar
          label="Songs"
          items={songs
            .filter((s) =>
              (s.title + " " + s.author)
                .toLowerCase()
                .includes(query.toLowerCase()),
            )
            .map((s) => ({
              id: s.id,
              label: s.title,
              detail: s.author || undefined,
            }))}
          selected={song?.id ?? trashedSong?.id}
          choose={(id) => {
            if (showTrash) {
              setTrashedSong(songs.find((s) => s.id === id) ?? null);
              writeRoute("/songs", { trash: id });
            } else
              void run(async () => accept(await api<Song>(`/songs/${id}`)));
          }}
          disabled={busy}
          addLabel="Add song"
          add={
            readOnly || showTrash
              ? undefined
              : () => {
                  setCreating(true);
                  setSong(null);
                  setDraft(emptySong);
                  setSelected(null);
                  setAdding(false);
                  setError("");
                  writeRoute("/songs");
                }
          }
          filters={
            <>
              <label>
                Find a song
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Title or author"
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={showTrash}
                  onChange={(e) => {
                    const next = e.target.checked;
                    void run(async () => {
                      await refresh(next);
                      setShowTrash(next);
                      setSong(null);
                      setTrashedSong(null);
                      setCreating(false);
                      setAdding(false);
                      setSelected(null);
                      writeRoute("/songs", { trash: next ? "1" : undefined });
                    });
                  }}
                />
                Show trashed songs
              </label>
            </>
          }
        />
        <section className="people-detail songs-content">
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {busy && <p role="status">Saving or loading…</p>}
          {trashedSong ? (
            <div className="song-trash-detail">
              <h2>{trashedSong.title}</h2>
              <p>This song is in the trash.</p>
              {!readOnly && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api(`/songs/${trashedSong.id}/restore`, "POST");
                      await refresh(false);
                      accept(await api<Song>(`/songs/${trashedSong.id}`));
                    })
                  }
                >
                  Restore song
                </button>
              )}
            </div>
          ) : creating || song ? (
            <>
              <form
                className="song-details-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    const saved = await api<Song>(
                      song ? `/songs/${song.id}` : "/songs",
                      song ? "PUT" : "POST",
                      draft,
                    );
                    await refresh();
                    accept(await api<Song>(`/songs/${saved.id}`), selected);
                  });
                }}
              >
                <div className="song-details-heading">
                  <h2>{creating ? "Add a song" : song?.title}</h2>
                  {song && !readOnly && (
                    <button
                      type="button"
                      className="secondary library-trash-icon"
                      aria-label="Move song to trash"
                      title="Move song to trash"
                      disabled={busy}
                      onClick={() => {
                        if (
                          !confirm(
                            `Move “${song.title}” and all its arrangements and resources to trash?`,
                          )
                        )
                          return;
                        void run(async () => {
                          await api(`/songs/${song.id}`, "DELETE");
                          await refresh(false);
                          setSong(null);
                          setSelected(null);
                          setAdding(false);
                          setShowTrash(false);
                          writeRoute("/songs");
                        });
                      }}
                    >
                      <AppIcon name="trash" />
                    </button>
                  )}
                </div>
                <fieldset disabled={busy || readOnly}>
                  <div className="grid">
                    <label>
                      Title
                      <input
                        required
                        maxLength={200}
                        value={draft.title}
                        onChange={(e) =>
                          setDraft({ ...draft, title: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Author
                      <input
                        maxLength={200}
                        value={draft.author}
                        onChange={(e) =>
                          setDraft({ ...draft, author: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Song length (minutes:seconds)
                      <SongLengthInput
                        value={draft.durationSeconds}
                        change={(durationSeconds) =>
                          setDraft({ ...draft, durationSeconds })
                        }
                      />
                    </label>
                    <label>
                      CCLI number
                      <input
                        maxLength={40}
                        value={draft.ccli}
                        onChange={(e) =>
                          setDraft({ ...draft, ccli: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <button>Save song</button>
                </fieldset>
              </form>
              {song && (
                <>
                  <h2 className="arrangements-heading">Arrangements</h2>
                  <div className="arrangement-tabs">
                    <WorkspaceTabs
                      label="Arrangements"
                      value={adding ? "new" : (selected ?? "")}
                      items={[
                        ...song.arrangements.map((a) => ({
                          id: a.id,
                          label: a.name,
                        })),
                        ...(adding
                          ? [{ id: "new", label: "New arrangement" }]
                          : []),
                      ]}
                      disabled={busy}
                      choose={(id) => {
                        setAdding(id === "new");
                        if (id !== "new") setSelected(id);
                        writeRoute(`/songs/${song.id}`, { arrangement: id });
                      }}
                    />
                    {!readOnly && (
                      <button
                        type="button"
                        className="secondary arrangement-add"
                        title="Add arrangement"
                        aria-label="Add arrangement"
                        disabled={busy || adding}
                        onClick={() => {
                          setAdding(true);
                          writeRoute(`/songs/${song.id}`, {
                            arrangement: "new",
                          });
                        }}
                      >
                        <AppIcon name="add" />
                      </button>
                    )}
                  </div>
                  {adding ? (
                    <ArrangementEditor
                      key={"new-" + song.id}
                      busy={busy}
                      readOnly={readOnly}
                      save={(data) =>
                        run(async () => {
                          const a = await api<Arrangement>(
                            `/songs/${song.id}/arrangements`,
                            "POST",
                            data,
                          );
                          await reload(a.id);
                        })
                      }
                    />
                  ) : arrangement ? (
                    <ArrangementEditor
                      key={arrangement.id}
                      value={arrangement}
                      busy={busy}
                      readOnly={readOnly}
                      trash={() =>
                        run(async () => {
                          await api(
                            `/arrangements/${arrangement.id}`,
                            "DELETE",
                          );
                          await reload(null);
                        })
                      }
                      save={(data) =>
                        run(async () => {
                          await api(
                            `/arrangements/${arrangement.id}`,
                            "PUT",
                            data,
                          );
                          await reload();
                        })
                      }
                      resourceAction={(resource, action, name) =>
                        run(async () => {
                          await api(
                            `/resources/${resource.id}${action === "restore" ? "/restore" : ""}`,
                            action === "rename" || action === "part"
                              ? "PATCH"
                              : action === "remove"
                                ? "DELETE"
                                : "POST",
                            action === "rename"
                              ? { name }
                              : action === "part"
                                ? { part: name || null }
                                : undefined,
                          );
                          await reload();
                        })
                      }
                      upload={async (files, kind, source, progress) => {
                        setBusy(true);
                        setError("");
                        const result = await uploadResources(
                          files,
                          async (file) => {
                            const body = new FormData();
                            body.append("file", file);
                            await api(
                              `/arrangements/${arrangement.id}/resources?kind=${kind}&source=${source}`,
                              "POST",
                              body,
                            );
                          },
                          progress,
                        );
                        try {
                          await reload();
                        } catch (e) {
                          result.errors.push(
                            `Could not refresh resources: ${(e as Error).message}`,
                          );
                        } finally {
                          setBusy(false);
                        }
                        setError(result.errors.join("\n"));
                        return result.failed;
                      }}
                    />
                  ) : (
                    <p className="arrangement-empty">
                      Add an arrangement to begin.
                    </p>
                  )}
                  {!!song.trashedArrangements?.length && (
                    <details className="arrangement-trash-list">
                      <summary>
                        Trashed arrangements ({song.trashedArrangements.length})
                      </summary>
                      {song.trashedArrangements.map((a) => (
                        <div className="row" key={a.id}>
                          <span>{a.name}</span>
                          {!readOnly && (
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() =>
                                void run(async () => {
                                  await api(
                                    `/arrangements/${a.id}/restore`,
                                    "POST",
                                  );
                                  await reload(a.id);
                                })
                              }
                            >
                              Restore arrangement
                            </button>
                          )}
                        </div>
                      ))}
                    </details>
                  )}
                </>
              )}
            </>
          ) : (
            <p>
              {showTrash
                ? "Select a trashed song to restore it."
                : "Select a song or add a new song."}
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
function ArrangementEditor({
  value,
  busy,
  save,
  upload,
  resourceAction,
  trash,
  readOnly = false,
}: {
  value?: Arrangement;
  busy: boolean;
  save: (data: ArrangementInput) => Promise<void>;
  upload?: (
    files: File[],
    kind: string,
    source: string,
    progress: (value: UploadProgress) => void,
  ) => Promise<File[]>;
  resourceAction?: ResourceAction;
  trash?: () => Promise<void>;
  readOnly?: boolean;
}) {
  const [draft, setDraft] = useState<ArrangementInput>(
      value ?? emptyArrangement,
    ),
    [kind, setKind] = useState("pdf"),
    [source, setSource] = useState("existing"),
    [files, setFiles] = useState<File[]>([]),
    [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null),
    [fileInputVersion, setFileInputVersion] = useState(0);
  useEffect(() => setDraft(value ?? emptyArrangement), [value]);
  return (
    <article>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(draft);
        }}
      >
        <div className="arrangement-heading">
          <h3>{value ? value.name : "New arrangement"}</h3>
          {value && trash && !readOnly && (
            <button
              type="button"
              className="secondary arrangement-trash library-trash-icon"
              aria-label="Move arrangement to trash"
              title="Move arrangement to trash"
              disabled={busy}
              onClick={() => {
                if (confirm(`Move “${value.name}” and its resources to trash?`))
                  void trash();
              }}
            >
              <AppIcon name="trash" />
            </button>
          )}
        </div>
        <div className="grid">
          <label>
            Name
            <input
              required
              maxLength={200}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            Key
            <select
              value={draft.musicalKey}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  musicalKey: e.target.value as ArrangementInput["musicalKey"],
                })
              }
            >
              {keys.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            Tempo (BPM)
            <input
              type="number"
              min={20}
              max={300}
              value={draft.bpm ?? ""}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  bpm: e.target.value ? Number(e.target.value) : null,
                })
              }
            />
          </label>
          <label>
            Meter
            <select
              value={draft.timeSignature}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  timeSignature: e.target
                    .value as ArrangementInput["timeSignature"],
                })
              }
            >
              {["2/4", "3/4", "4/4", "6/8", "9/8", "12/8"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Playback level adjustment (dB)
          <input
            type="number"
            min={-24}
            max={12}
            step={0.5}
            value={draft.playbackGainDb ?? 0}
            disabled={busy || readOnly}
            onChange={(event) =>
              setDraft({ ...draft, playbackGainDb: Number(event.target.value) })
            }
          />
          <small>
            Shared by everyone. 0 dB leaves this arrangement unchanged.
          </small>
        </label>
        <label>
          ChordPro chart
          <textarea
            className="chart"
            rows={18}
            placeholder={
              "[Verse 1]\n[G]Amazing grace, how [C]sweet the [G]sound"
            }
            value={draft.chart}
            onChange={(e) => setDraft({ ...draft, chart: e.target.value })}
          />
        </label>
        <button disabled={busy || readOnly}>
          {value ? "Save arrangement" : "Add arrangement"}
        </button>
      </form>
      {value && (
        <div className="resources">
          <h4>Resources</h4>
          {resourceAction && !readOnly && (
            <ResourceList
              resources={value.resources}
              trashed={value.trashedResources ?? []}
              busy={busy}
              action={resourceAction}
            />
          )}
          {readOnly &&
            value.resources.map((r) => (
              <a
                key={r.id}
                className="resource"
                href={"/api/resources/" + r.id}
              >
                {r.name}
              </a>
            ))}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                !files.length ||
                !upload ||
                busy ||
                readOnly ||
                uploadProgress
              )
                return;
              try {
                setFiles(await upload(files, kind, source, setUploadProgress));
              } finally {
                setUploadProgress(null);
                setFileInputVersion((v) => v + 1);
              }
            }}
          >
            <div className="grid">
              <label>
                Resource type
                <select
                  value={kind}
                  disabled={busy || readOnly}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setFiles([]);
                  }}
                >
                  <option value="pdf">PDF chart / sheet music</option>
                  <option value="stem">Audio stem</option>
                  <option value="practice">Practice track (full mix)</option>
                </select>
              </label>
              {kind === "stem" && (
                <label>
                  Stem source
                  <select
                    value={source}
                    disabled={busy || readOnly}
                    onChange={(e) => setSource(e.target.value)}
                  >
                    <option value="existing">Existing / licensed</option>
                    <option value="self-recorded">Self-recorded</option>
                  </select>
                </label>
              )}
              <label>
                {kind === "stem"
                  ? "Files (up to 1 GB each)"
                  : kind === "pdf"
                    ? "File (up to 100 MB)"
                    : "File (up to 1 GB)"}
                <input
                  key={`${kind}:${fileInputVersion}`}
                  type="file"
                  multiple={kind === "stem"}
                  disabled={busy || readOnly}
                  accept={
                    kind === "pdf"
                      ? ".pdf"
                      : "audio/wav,audio/mpeg,audio/flac,audio/mp4,audio/ogg"
                  }
                  onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
                />
              </label>
            </div>
            {files.length > 0 && (
              <ul className="upload-file-list" aria-label="Files to upload">
                {files.map((file, index) => (
                  <li key={`${file.name}:${index}`}>{file.name}</li>
                ))}
              </ul>
            )}
            {uploadProgress && (
              <p role="status">
                Uploading {uploadProgress.index} of {uploadProgress.total}:{" "}
                {uploadProgress.name}
              </p>
            )}
            <button
              disabled={busy || !files.length || readOnly || !!uploadProgress}
            >
              {uploadProgress
                ? "Uploading…"
                : kind === "stem" && files.length > 1
                  ? `Upload ${files.length} stems`
                  : "Upload resource"}
            </button>
          </form>
        </div>
      )}
    </article>
  );
}

function SongLengthInput({
  value,
  change,
}: {
  value: number | null;
  change: (value: number | null) => void;
}) {
  const format = (seconds: number | null) =>
    seconds == null
      ? ""
      : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const [text, setText] = useState(format(value));
  useEffect(() => setText(format(value)), [value]);
  return (
    <input
      value={text}
      placeholder="4:30"
      pattern="[0-9]{1,3}:[0-5][0-9]"
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        e.target.setCustomValidity("");
        if (!next) change(null);
        else if (/^\d{1,3}:[0-5]\d$/.test(next)) {
          const [minutes, seconds] = next.split(":").map(Number);
          const duration = minutes * 60 + seconds;
          if (duration <= 14400) change(duration);
          else e.target.setCustomValidity("Maximum length is 240:00");
        }
      }}
    />
  );
}

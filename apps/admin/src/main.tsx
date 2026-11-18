import { AppBrand, AccountToolbar } from "./AppHeader";
import { AuthGate } from "./auth";
import { People } from "./People";
import React, { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  keys,
  type Song,
  type Arrangement,
  type SongInput,
  type ArrangementInput,
} from "@church/music-model";
import "./style.css";
import "./platform.css";
import { api } from "./api";
import { canonicalRoute, routeId, writeRoute } from "./routes";
const MusicianView = lazy(() =>
  import("./musician/MusicianView").then((module) => ({
    default: module.MusicianView,
  })),
);
const SlidesApp = lazy(() =>
  import("./slides/SlidesApp").then((m) => ({ default: m.SlidesApp })),
);
const ConfidenceScreen = lazy(() =>
  import("./slides/ConfidenceMonitor").then((module) => ({
    default: module.ConfidenceScreen,
  })),
);
const AudienceScreen = lazy(() =>
  import("./slides/SlidesApp").then((m) => ({ default: m.AudienceScreen })),
);
import { ServicePlanner } from "./ServicePlanner";
import { RehearsalPlayer } from "./RehearsalPlayer";
import { ResourceList, type ResourceAction } from "./ResourceList";
const emptySong: SongInput = { title: "", author: "", lyrics: "", ccli: "" };
const emptyArrangement: ArrangementInput = {
  name: "",
  musicalKey: "G",
  bpm: null,
  timeSignature: "4/4",
  chart: "",
};
function App() {
  const [songs, setSongs] = useState<Song[]>([]),
    [song, setSong] = useState<Song | null>(null),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState(emptySong),
    [creating, setCreating] = useState(false),
    [rehearsalId, setRehearsalId] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const view = location.pathname.startsWith("/plans")
    ? "planner"
    : location.pathname.startsWith("/charts")
      ? "musician"
      : location.pathname.startsWith("/slides")
        ? "slides"
        : "library";
  function setView(value: string) {
    location.assign(
      (
        {
          library: "/songs",
          planner: "/plans",
          musician: "/charts",
          slides: "/slides",
        } as Record<string, string>
      )[value] ?? "/songs",
    );
  }
  async function refresh() {
    setSongs(await api<Song[]>("/songs"));
  }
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
  useEffect(() => {
    void run(async () => {
      setReadOnly((await api<{ readOnly: boolean }>("/runtime")).readOnly);
      await refresh();
      const id = routeId("songs", "songs");
      if (view === "library" && id) await select(id);
    });
  }, []);
  async function select(id: string) {
    await run(async () => {
      const s = await api<Song>("/songs/" + id);
      setSong(s);
      setDraft(s);
      setCreating(false);
      const arrangement =
        routeId("songs", "songs") === id
          ? new URLSearchParams(location.search).get("arrangement")
          : null;
      setRehearsalId(arrangement);
      writeRoute(`/songs/${id}`, { arrangement });
    });
  }
  async function reload() {
    if (song) setSong(await api<Song>("/songs/" + song.id));
  }
  const confidence = /^\/slides\/services\/([0-9a-f-]{36})\/confidence$/.exec(
    location.pathname,
  )?.[1];
  if (confidence)
    return (
      <Suspense fallback={<p>Loading confidence monitor…</p>}>
        <ConfidenceScreen serviceId={confidence} />
      </Suspense>
    );
  const screen =
    /^\/slides\/services\/([0-9a-f-]{36})\/audience$/.exec(
      location.pathname,
    )?.[1] ?? new URLSearchParams(window.location.search).get("screen");
  if (screen)
    return (
      <Suspense fallback={<p>Loading live view…</p>}>
        <AudienceScreen serviceId={screen} />
      </Suspense>
    );
  if (view === "slides")
    return (
      <Suspense fallback={<p>Loading slides…</p>}>
        <SlidesApp exit={() => setView("library")} />
      </Suspense>
    );
  if (view === "musician")
    return (
      <Suspense fallback={<p role="status">Loading musician view…</p>}>
        <MusicianView exit={() => setView("library")} />
      </Suspense>
    );
  return (
    <>
      <header>
        <AppBrand app={view === "library" ? "songs" : "plans"} />
        <AccountToolbar />
      </header>
      {view === "planner" ? (
        <ServicePlanner
          readOnly={readOnly}
          openSong={(songId, arrangementId) => {
            location.assign(
              `/songs/${songId}${arrangementId ? `?arrangement=${arrangementId}` : ""}`,
            );
          }}
        />
      ) : (
        <main>
          {readOnly && (
            <p className="device-banner">
              iPad playback test · Library editing is disabled on this
              connection. Keep this tab open and the iPad awake during playback.
            </p>
          )}
          <aside>
            <div className="row">
              <h2>Songs</h2>
              <button
                disabled={busy || readOnly}
                onClick={() => {
                  setCreating(true);
                  setRehearsalId(null);
                  setSong(null);
                  setDraft(emptySong);
                }}
              >
                + New song
              </button>
            </div>
            <label>
              Find a song
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Title or author"
              />
            </label>
            <nav>
              {songs
                .filter((s) =>
                  (s.title + " " + s.author)
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                )
                .map((s) => (
                  <button
                    disabled={busy}
                    className={song?.id === s.id ? "selected" : ""}
                    key={s.id}
                    onClick={() => void select(s.id)}
                  >
                    <strong>{s.title}</strong>
                    <small>{s.author || "Author not set"}</small>
                  </button>
                ))}
            </nav>
            {!songs.length && (
              <p className="muted">
                Your library starts here. Add your first song.
              </p>
            )}
          </aside>
          <section className="content">
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {busy && <p role="status">Saving or loading…</p>}
            {creating || song ? (
              <>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      const saved = await api<Song>(
                        song ? "/songs/" + song.id : "/songs",
                        song ? "PUT" : "POST",
                        draft,
                      );
                      await refresh();
                      const full = await api<Song>("/songs/" + saved.id);
                      setSong(full);
                      setDraft(full);
                      setCreating(false);
                      writeRoute(`/songs/${full.id}`);
                    });
                  }}
                >
                  <small>SONG DETAILS</small>
                  <h2>{creating ? "Add a song" : song?.title}</h2>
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
                  <label>
                    Lyrics
                    <textarea
                      rows={5}
                      value={draft.lyrics}
                      onChange={(e) =>
                        setDraft({ ...draft, lyrics: e.target.value })
                      }
                    />
                  </label>
                  <button disabled={busy || readOnly}>Save song</button>
                </form>
                {song && (
                  <>
                    <div className="section-title">
                      <h2>Arrangements</h2>
                      <p className="muted">
                        Keys, editable charts, PDFs and stems.
                      </p>
                    </div>
                    {song.arrangements
                      .filter((a) => a.id === rehearsalId)
                      .map((a) => (
                        <RehearsalPlayer
                          key={
                            a.id +
                            ":" +
                            a.resources
                              .filter((r) => r.kind === "stem")
                              .map((r) => r.id)
                              .sort()
                              .join(",")
                          }
                          arrangement={a}
                          close={() => {
                            setRehearsalId(null);
                            writeRoute(`/songs/${song!.id}`);
                          }}
                        />
                      ))}
                    {song.arrangements.map((a) => (
                      <ArrangementEditor
                        key={a.id}
                        value={a}
                        busy={busy}
                        readOnly={readOnly}
                        rehearse={() => {
                          setRehearsalId(a.id);
                          writeRoute(`/songs/${song!.id}`, {
                            arrangement: a.id,
                          });
                        }}
                        resourceAction={(resource, action, name) =>
                          run(async () => {
                            await api(
                              "/resources/" +
                                resource.id +
                                (action === "restore" ? "/restore" : ""),
                              action === "rename"
                                ? "PATCH"
                                : action === "remove"
                                  ? "DELETE"
                                  : "POST",
                              action === "rename" ? { name } : undefined,
                            );
                            await reload();
                          })
                        }
                        save={(data) =>
                          run(async () => {
                            await api("/arrangements/" + a.id, "PUT", data);
                            await reload();
                          })
                        }
                        upload={(file, kind, source) =>
                          run(async () => {
                            const body = new FormData();
                            body.append("file", file);
                            await api(
                              `/arrangements/${a.id}/resources?kind=${kind}&source=${source}`,
                              "POST",
                              body,
                            );
                            await reload();
                          })
                        }
                      />
                    ))}
                    <ArrangementEditor
                      key={"new-" + song.id + "-" + song.arrangements.length}
                      busy={busy}
                      readOnly={readOnly}
                      save={(data) =>
                        run(async () => {
                          await api(
                            "/songs/" + song.id + "/arrangements",
                            "POST",
                            data,
                          );
                          await reload();
                        })
                      }
                    />
                  </>
                )}
              </>
            ) : (
              <div className="welcome">
                <small>ONE SHARED LIBRARY</small>
                <h2>Make room for Sunday's music.</h2>
                <p>
                  Choose a song, or add one to begin building your church's
                  collection of arrangements, charts and recordings.
                </p>
              </div>
            )}
          </section>
        </main>
      )}
    </>
  );
}
function ArrangementEditor({
  value,
  busy,
  save,
  upload,
  resourceAction,
  rehearse,
  readOnly = false,
}: {
  value?: Arrangement;
  busy: boolean;
  save: (data: ArrangementInput) => Promise<void>;
  upload?: (file: File, kind: string, source: string) => Promise<void>;
  resourceAction?: ResourceAction;
  rehearse?: () => void;
  readOnly?: boolean;
}) {
  const [draft, setDraft] = useState<ArrangementInput>(
      value ?? emptyArrangement,
    ),
    [kind, setKind] = useState("pdf"),
    [source, setSource] = useState("existing"),
    [file, setFile] = useState<File | null>(null);
  useEffect(() => setDraft(value ?? emptyArrangement), [value]);
  return (
    <article>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(draft);
        }}
      >
        <h3>{value ? value.name : "New arrangement"}</h3>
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
          Editable chord chart
          <textarea
            className="chart"
            rows={6}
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
          {!!value.resources.filter((r) => r.kind === "stem").length && (
            <button type="button" disabled={busy} onClick={rehearse}>
              Rehearse stems
            </button>
          )}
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
            onSubmit={(e) => {
              e.preventDefault();
              if (file && upload) void upload(file, kind, source);
            }}
          >
            <div className="grid">
              <label>
                Resource type
                <select
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setFile(null);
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
                    onChange={(e) => setSource(e.target.value)}
                  >
                    <option value="existing">Existing / licensed</option>
                    <option value="self-recorded">Self-recorded</option>
                  </select>
                </label>
              )}
              <label>
                File (up to 100 MB)
                <input
                  key={kind}
                  required
                  type="file"
                  accept={
                    kind === "pdf"
                      ? ".pdf"
                      : "audio/wav,audio/mpeg,audio/flac,audio/mp4,audio/ogg"
                  }
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
            <button disabled={busy || !file || readOnly}>
              Upload resource
            </button>
          </form>
        </div>
      )}
    </article>
  );
}
const canonical = canonicalRoute(new URL(location.href));
if (canonical !== location.pathname + location.search)
  history.replaceState(null, "", canonical);
function Root() {
  if (location.pathname === "/people") return <People />;
  const placeholder = (
    {
      "/people": {
        title: "People",
        heading: "User management and roles",
        text: "People management and permissions are coming soon.",
      },
      "/media": {
        title: "Media",
        heading: "Your shared media library",
        text: "A dedicated Media workspace is coming soon. For now, upload and organize images and videos using the media picker in Slides.",
      },
      "/settings": {
        title: "System settings",
        heading: "System settings",
        text: "Shared system settings are coming soon. Slide appearance and themes are available in Slides settings.",
      },
    } as Record<string, { title: string; heading: string; text: string }>
  )[location.pathname];
  if (placeholder)
    return (
      <>
        <header>
          <AppBrand app={location.pathname.slice(1)} />
          <AccountToolbar />
        </header>
        <section className="content">
          <h2>{placeholder.heading}</h2>
          <p>{placeholder.text}</p>
        </section>
      </>
    );
  if (
    !/^\/(?:songs(?:\/[0-9a-f-]{36})?|plans(?:\/services\/[0-9a-f-]{36})?|charts(?:\/services\/[0-9a-f-]{36})?|slides(?:\/services\/[0-9a-f-]{36})?(?:\/(?:settings|audience|confidence|themes(?:\/[0-9a-f-]{36})?))?)\/?$/.test(
      location.pathname,
    )
  )
    return (
      <>
        <header>
          <h1>Page not found</h1>
          <AccountToolbar />
        </header>
        <p className="content">Choose an app to continue.</p>
      </>
    );
  return <App />;
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthGate>
      <Root />
    </AuthGate>
  </React.StrictMode>,
);

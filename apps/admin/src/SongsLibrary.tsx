import { useConfirmation } from "./Confirmation";
import { t as tr } from "./i18n";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useEditorDraft } from "./useEditorDraft";
import { Modal, ModalPresence } from "./slides/Modal";
import {
  musicalKeyLabel,
  selectableKeys,
  songInput,
  arrangementInput,
  type Song,
  type SongLibraryEntry,
  type LibraryTag,
  type Arrangement,
  type SongInput,
  type ArrangementInput,
} from "@church/music-model";
import { api } from "./api";
import { uploadResources } from "./resource-uploads";
import {
  ArrangementResources,
  type UploadArrangementResources,
} from "./ArrangementResources";
import { openAppRoute, writeRoute, type AppLeaveGuard } from "./routes";
import { WorkspaceSidebar, WorkspaceTabs } from "./WorkspaceNavigation";
import {
  formatSongDuration,
  songLibraryHref,
  SongLibraryTable,
} from "./SongLibraryTable";
import { AlbumArtwork } from "./AlbumArtwork";
import { AppIcon } from "./AppIcon";
import type { ResourceAction } from "./ResourceList";
import { SongHistory } from "./SongHistory";
import "./songs.css";
import { PadsLibrary } from "./PadsLibrary";
import { TagEditor, type ChangeLibraryTag } from "./TagEditor";
const emptySong: SongInput = {
  title: "",
  author: "",
  ccli: "",
  lyrics: "",
};
const emptyArrangement: ArrangementInput = {
  name: "",
  musicalKey: "G",
  bpm: null,
  timeSignature: "4/4",
  chart: "",
  playbackGainDb: 0,
  durationSeconds: null,
};

export type SongsLibraryHandle = AppLeaveGuard;
type ArrangementEditorHandle = {
  changed: () => boolean;
  save: () => Promise<boolean>;
  discard: () => void;
};
const songFields = (song: Song): SongInput => ({
  title: song.title,
  author: song.author,
  ccli: song.ccli,
  lyrics: song.lyrics,
});
type ArrangementDraft = Omit<ArrangementInput, "durationSeconds"> & {
  durationText: string;
};
const arrangementFields = (arr: ArrangementInput): ArrangementDraft => ({
  name: arr.name,
  musicalKey: arr.musicalKey,
  bpm: arr.bpm,
  timeSignature: arr.timeSignature,
  chart: arr.chart,
  playbackGainDb: arr.playbackGainDb,
  durationText: formatSongDuration(arr.durationSeconds),
});
const arrangementPayload = ({
  durationText,
  ...draft
}: ArrangementDraft): ArrangementInput => {
  const [minutes, seconds] = durationText.split(":").map(Number);
  return {
    ...draft,
    durationSeconds: durationText ? minutes * 60 + seconds : null,
  };
};
export const SongsLibrary = forwardRef<
  AppLeaveGuard,
  { readOnly: boolean; route: string; canOpenPlans: boolean }
>(function SongsLibrary({ readOnly, route, canOpenPlans }, ref) {
  const confirmAction = useConfirmation();
  const url = new URL(route, location.origin);
  const libraryTab = url.searchParams.get("tab") === "pads" ? "pads" : "songs";
  const requestedArrangement = url.searchParams.get("arrangement");
  const trashId = url.searchParams.get("trash");
  const showTrash = !!trashId;
  const songId = /^\/songs\/([0-9a-f-]{36})\/?$/.exec(url.pathname)?.[1];
  const requestingNew =
    libraryTab === "songs" && url.searchParams.get("new") === "1" && !readOnly;
  const showEditor =
    !!songId || requestingNew || (!!trashId && trashId !== "1");
  const [catalog, setCatalog] = useState<{
      trashed: boolean;
      songs: SongLibraryEntry[];
    }>(),
    [song, setSong] = useState<Song | null>(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [creating, setCreating] = useState(false),
    [trashedSong, setTrashedSong] = useState<SongLibraryEntry | null>(null),
    [selected, setSelected] = useState<string | null>(null),
    [adding, setAdding] = useState(false);
  const songEdit = useEditorDraft(
    song?.id ?? (creating ? "new" : "none"),
    song ? songFields(song) : emptySong,
  );
  const { draft, setDraft } = songEdit;
  const songForm = useRef<HTMLFormElement>(null),
    arrangementEditor = useRef<ArrangementEditorHandle>(null);
  const [leaving, setLeaving] = useState(false),
    [savingBeforeLeave, setSavingBeforeLeave] = useState(false),
    [leaveError, setLeaveError] = useState("");
  const pendingLeave = useRef<{
    promise: Promise<boolean>;
    resolve: (value: boolean) => void;
  } | null>(null);
  const hasChanges = () =>
    !readOnly && (songEdit.changed() || !!arrangementEditor.current?.changed());
  function finishLeave(allowed: boolean) {
    const pending = pendingLeave.current;
    pendingLeave.current = null;
    setLeaving(false);
    setLeaveError("");
    pending?.resolve(allowed);
  }
  async function beforeLeave() {
    if (busy || savingBeforeLeave) return false;
    if (!hasChanges()) return true;
    if (pendingLeave.current) return pendingLeave.current.promise;
    let resolve!: (value: boolean) => void;
    const promise = new Promise<boolean>((done) => {
      resolve = done;
    });
    pendingLeave.current = { promise, resolve };
    setLeaveError("");
    setLeaving(true);
    return promise;
  }
  useImperativeHandle(ref, () => ({ beforeLeave, hasChanges }));
  const navigating = useRef(false);
  async function navigate(action: () => void | Promise<void>) {
    if (navigating.current) return;
    navigating.current = true;
    try {
      if (await beforeLeave()) await action();
    } finally {
      navigating.current = false;
    }
  }
  const navigation = useRef({ hasChanges, beforeLeave });
  navigation.current = { hasChanges, beforeLeave };
  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => {
      if (navigation.current.hasChanges()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const link = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey ||
        !navigation.current.hasChanges()
      )
        return;
      const anchor = (event.target as Element)?.closest?.("a[href]");
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.hasAttribute("download") ||
        (anchor.target && anchor.target !== "_self")
      )
        return;
      const url = new URL(anchor.href, location.href);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.href === location.href ||
        (url.origin === location.origin &&
          url.pathname === location.pathname &&
          url.search === location.search &&
          url.hash)
      )
        return;
      event.preventDefault();
      void navigation.current.beforeLeave().then((ok) => {
        if (ok) location.assign(url.href);
      });
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", link);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", link);
      pendingLeave.current?.resolve(false);
      pendingLeave.current = null;
    };
  }, []);
  async function saveSong() {
    if (
      !songForm.current?.reportValidity() ||
      !songInput.safeParse(draft).success
    )
      return false;
    const snapshot = { ...draft };
    return run(async () => {
      const saved = await api<Song>(
        song ? `/songs/${song.id}` : "/songs",
        song ? "PUT" : "POST",
        snapshot,
      );
      songEdit.saved(snapshot);
      accept(await api<Song>(`/songs/${saved.id}`), adding ? "new" : selected);
    });
  }
  async function saveAndLeave() {
    setSavingBeforeLeave(true);
    setLeaveError("");
    try {
      if (songEdit.changed() && !(await saveSong()))
        throw new Error(tr("Could not save changes."));
      if (
        arrangementEditor.current?.changed() &&
        !(await arrangementEditor.current.save())
      )
        throw new Error(tr("Could not save changes."));
      if (hasChanges()) {
        setLeaveError(
          tr("Some changes are still unsaved. Review them before leaving."),
        );
        return;
      }
      finishLeave(true);
    } catch (e) {
      setLeaveError((e as Error).message);
    } finally {
      setSavingBeforeLeave(false);
    }
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function accept(s: Song, preferred?: string | null) {
    setSong(s);
    setTrashedSong(null);
    setCreating(false);
    const next =
      s.arrangements.find((a) => a.id === preferred)?.id ??
      s.arrangements[0]?.id ??
      null;
    setSelected(next);
    setAdding(preferred === "new");
    writeRoute(songLibraryHref(`/songs/${s.id}`, url.searchParams), {
      arrangement: preferred === "new" ? "new" : next,
    });
  }
  const changeTag: ChangeLibraryTag = async (target, mutation) => {
    const { name, operation } = mutation;
    if (operation === "edit") {
      const updated = await api<LibraryTag>("/songs/tags", "PATCH", {
        name,
        changes: mutation.changes,
      });
      const normalized = name.toLowerCase();
      const replaceTag = (tags?: LibraryTag[]) =>
        tags
          ?.map((tag) =>
            tag.name.toLowerCase() === normalized ? updated : tag,
          )
          .sort((a, b) => a.name.localeCompare(b.name));
      const replaceArrangement = (arrangement: Arrangement) => ({
        ...arrangement,
        tags: replaceTag(arrangement.tags),
        keyTags:
          arrangement.keyTags &&
          Object.fromEntries(
            Object.entries(arrangement.keyTags).map(([key, tags]) => [
              key,
              replaceTag(tags),
            ]),
          ),
      });
      const replaceSong = (song: Song) => ({
        ...song,
        tags: replaceTag(song.tags),
        arrangements: song.arrangements?.map(replaceArrangement) ?? [],
        trashedArrangements: song.trashedArrangements?.map(replaceArrangement),
      });
      setSong((current) => current && replaceSong(current));
      return;
    }
    if (!song) return;
    const songId = song.id;
    const tags = await api<LibraryTag[]>(
      "/songs/" + songId + "/tags",
      operation === "remove" ? "DELETE" : "POST",
      { target, name },
    );
    if (!target.arrangementId) {
      setSong((current) =>
        current?.id === songId ? { ...current, tags } : current,
      );
      return;
    }
    const musicalKey = target.musicalKey;
    setSong((current) =>
      current?.id === songId
        ? {
            ...current,
            arrangements: current.arrangements.map((entry) =>
              entry.id !== target.arrangementId
                ? entry
                : musicalKey
                  ? {
                      ...entry,
                      keyTags: { ...entry.keyTags, [musicalKey]: tags },
                    }
                  : { ...entry, tags },
            ),
          }
        : current,
    );
  };
  async function reload(preferred: string | null = adding ? "new" : selected) {
    if (song) accept(await api<Song>(`/songs/${song.id}`), preferred);
  }
  useEffect(() => {
    if (!showEditor && route === location.pathname + location.search)
      writeRoute(route);
  }, [libraryTab, route, showEditor]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const read = <T,>(path: string) => api<T>(path, "GET", undefined, signal);
    setError("");
    setSong(null);
    setTrashedSong(null);
    setSelected(null);
    setAdding(false);
    setCreating(requestingNew);
    const current = new URL(location.href);
    writeRoute(current.pathname, Object.fromEntries(current.searchParams));
    if (libraryTab === "pads" || requestingNew) {
      setBusy(false);
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        if (songId) {
          const value = await read<Song>("/songs/" + songId);
          if (!signal.aborted) accept(value, requestedArrangement);
          return;
        }
        const rows = await read<SongLibraryEntry[]>(
          "/songs?summary=true" + (trashId ? "&trashed=true" : ""),
        );
        if (signal.aborted) return;
        setCatalog({ trashed: !!trashId, songs: rows });
        if (trashId && trashId !== "1") {
          const found = rows.find(({ id }) => id === trashId);
          if (found) setTrashedSong(found);
          else setError(tr("Song not found"));
        }
      } catch (error) {
        if (!signal.aborted) setError((error as Error).message);
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    })();
    return () => controller.abort();
  }, [libraryTab, requestingNew, requestedArrangement, songId, trashId]);
  const arrangement = song?.arrangements.find((a) => a.id === selected);
  const sectionNavigation = (
    <WorkspaceSidebar
      label={tr("Library sections")}
      items={[
        {
          id: "songs",
          label: tr("Songs"),
          href:
            libraryTab === "songs"
              ? songLibraryHref(
                  showTrash ? "/songs?trash=1" : "/songs",
                  url.searchParams,
                )
              : "/songs",
          icon: "music",
        },
        {
          id: "pads",
          label: tr("Pads"),
          href: "/songs?tab=pads",
          icon: "pianoKeys",
        },
      ]}
      active={libraryTab}
      beforeNavigate={beforeLeave}
    />
  );
  if (libraryTab === "pads")
    return (
      <main className="people-page songs-workspace">
        <div className="people-layout">
          {sectionNavigation}
          <PadsLibrary readOnly={readOnly} route={route} />
        </div>
      </main>
    );
  return (
    <main className="people-page songs-workspace">
      {readOnly && (
        <p className="device-banner">
          {tr("Library editing is disabled on this connection.")}
        </p>
      )}
      <div className="people-layout">
        {sectionNavigation}
        <div className="workspace-panel">
          {error && !showEditor && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <SongLibraryTable
            songs={catalog?.trashed === showTrash ? catalog.songs : []}
            hidden={showEditor}
            busy={busy}
            trash={showTrash}
            params={url.searchParams}
            canOpenPlans={canOpenPlans}
            add={
              !readOnly && !showTrash
                ? {
                    label: tr("Add song"),
                    href: songLibraryHref("/songs?new=1", url.searchParams),
                  }
                : undefined
            }
          />
          {showEditor && (
            <section className="people-detail songs-content">
              <button
                type="button"
                className="secondary song-library-back"
                disabled={busy}
                onClick={() =>
                  void navigate(() =>
                    openAppRoute(
                      songLibraryHref(
                        showTrash ? "/songs?trash=1" : "/songs",
                        url.searchParams,
                      ),
                    ),
                  )
                }
              >
                <AppIcon name="back" />
                {tr("Back to songs")}
              </button>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              {busy && <p role="status">{tr("Saving or loading…")}</p>}
              {trashedSong ? (
                <div className="song-trash-detail">
                  <h2>{trashedSong.title}</h2>
                  <p>{tr("This song is in the trash.")}</p>
                  {!readOnly && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api(`/songs/${trashedSong.id}/restore`, "POST");
                          openAppRoute(
                            songLibraryHref(
                              "/songs/" + trashedSong.id,
                              url.searchParams,
                            ),
                          );
                        })
                      }
                    >
                      {tr("Restore song")}
                    </button>
                  )}
                </div>
              ) : creating || song ? (
                <>
                  <form
                    ref={songForm}
                    className="song-details-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveSong();
                    }}
                  >
                    <div className="song-details-heading">
                      <div className="library-tag-heading">
                        <h2>{creating ? tr("Add a song") : song?.title}</h2>
                        {song && (
                          <TagEditor
                            key={song.id}
                            tags={song.tags}
                            label={tr("Add song tag")}
                            target={{}}
                            disabled={busy}
                            change={readOnly ? undefined : changeTag}
                          />
                        )}
                      </div>
                      {song && !readOnly && (
                        <button
                          type="button"
                          className="secondary library-trash-icon"
                          aria-label={tr("Move song to trash")}
                          title={tr("Move song to trash")}
                          disabled={busy}
                          onClick={() =>
                            void navigate(async () => {
                              if (
                                !(await confirmAction(
                                  tr(
                                    "Move “{v0}” and all its arrangements and resources to trash?",
                                    { v0: song.title },
                                  ),
                                ))
                              )
                                return;
                              void run(async () => {
                                await api("/songs/" + song.id, "DELETE");
                                openAppRoute(
                                  songLibraryHref("/songs", url.searchParams),
                                );
                              });
                            })
                          }
                        >
                          <AppIcon name="trash" />
                        </button>
                      )}
                    </div>
                    <fieldset disabled={busy || readOnly}>
                      <div className="grid">
                        <label>
                          {tr("Title")}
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
                          {tr("Author")}
                          <input
                            maxLength={200}
                            value={draft.author}
                            onChange={(e) =>
                              setDraft({ ...draft, author: e.target.value })
                            }
                          />
                        </label>
                        <label>
                          {tr("CCLI number")}
                          <input
                            maxLength={40}
                            value={draft.ccli}
                            onChange={(e) =>
                              setDraft({ ...draft, ccli: e.target.value })
                            }
                          />
                        </label>
                      </div>
                      <button>{tr("Save song")}</button>
                    </fieldset>
                  </form>
                  {song && (
                    <>
                      <h2 className="arrangements-heading">
                        {tr("Arrangements")}
                      </h2>
                      <div className="arrangement-tabs">
                        <WorkspaceTabs
                          label={tr("Arrangements")}
                          value={adding ? "new" : (selected ?? "")}
                          items={[
                            ...song.arrangements.map((a) => ({
                              id: a.id,
                              label: a.name,
                            })),
                            ...(adding
                              ? [{ id: "new", label: tr("New arrangement") }]
                              : []),
                          ]}
                          disabled={busy}
                          choose={(id) => {
                            if (id === (adding ? "new" : selected)) return;
                            void navigate(() => {
                              setAdding(id === "new");
                              if (id !== "new") setSelected(id);
                              writeRoute(
                                songLibraryHref(
                                  `/songs/${song.id}`,
                                  url.searchParams,
                                ),
                                {
                                  arrangement: id,
                                },
                              );
                            });
                          }}
                        />
                        {!readOnly && (
                          <button
                            type="button"
                            className="secondary arrangement-add"
                            title={tr("Add arrangement")}
                            aria-label={tr("Add arrangement")}
                            disabled={busy || adding}
                            onClick={() =>
                              void navigate(() => {
                                setAdding(true);
                                writeRoute(
                                  songLibraryHref(
                                    `/songs/${song.id}`,
                                    url.searchParams,
                                  ),
                                  {
                                    arrangement: "new",
                                  },
                                );
                              })
                            }
                          >
                            <AppIcon name="add" />
                          </button>
                        )}
                      </div>
                      {adding ? (
                        <ArrangementEditor
                          ref={arrangementEditor}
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
                          ref={arrangementEditor}
                          key={arrangement.id}
                          value={arrangement}
                          changeArtwork={(file) =>
                            run(async () => {
                              const path =
                                "/arrangements/" +
                                arrangement.id +
                                "/album-art";
                              const body = file ? new FormData() : undefined;
                              if (file) body?.append("file", file);
                              await api(path, file ? "POST" : "DELETE", body);
                              await reload();
                            })
                          }
                          changeTag={readOnly ? undefined : changeTag}
                          busy={busy}
                          readOnly={readOnly}
                          trash={() =>
                            navigate(() =>
                              run(async () => {
                                await api(
                                  `/arrangements/${arrangement.id}`,
                                  "DELETE",
                                );
                                await reload(null);
                              }).then(() => {}),
                            )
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
                            }).then(() => {})
                          }
                          upload={async (
                            files,
                            { kind, musicalKey },
                            progress,
                          ) => {
                            setBusy(true);
                            setError("");
                            const result = await uploadResources(
                              files,
                              async (file) => {
                                const body = new FormData();
                                body.append("file", file);
                                await api(
                                  `/arrangements/${arrangement.id}/resources?${new URLSearchParams({ kind, key: musicalKey })}`,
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
                                tr("Could not refresh resources: {v0}", {
                                  v0: (e as Error).message,
                                }),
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
                          {tr("Add an arrangement to begin.")}
                        </p>
                      )}
                      {!!song.trashedArrangements?.length && (
                        <details className="arrangement-trash-list">
                          <summary>
                            {tr("Trashed arrangements (")}
                            {song.trashedArrangements.length})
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
                                    void navigate(() =>
                                      run(async () => {
                                        await api(
                                          `/arrangements/${a.id}/restore`,
                                          "POST",
                                        );
                                        await reload(a.id);
                                      }).then(() => {}),
                                    )
                                  }
                                >
                                  {tr("Restore arrangement")}
                                </button>
                              )}
                            </div>
                          ))}
                        </details>
                      )}
                      <SongHistory
                        key={song.id}
                        songId={song.id}
                        openService={
                          canOpenPlans
                            ? (path) => void navigate(() => openAppRoute(path))
                            : undefined
                        }
                      />
                    </>
                  )}
                </>
              ) : null}
            </section>
          )}
        </div>
      </div>
      <ModalPresence>
        {leaving && (
          <Modal
            title={tr("Unsaved changes")}
            busy={savingBeforeLeave}
            close={() => finishLeave(false)}
          >
            <p>{tr("Save your changes before leaving?")}</p>
            {leaveError && (
              <p className="error" role="alert">
                {leaveError}
              </p>
            )}
            <div className="modal-actions">
              <button
                className="secondary"
                disabled={savingBeforeLeave}
                onClick={() => finishLeave(false)}
              >
                {tr("Cancel")}
              </button>
              <button
                className="secondary"
                disabled={savingBeforeLeave}
                onClick={() => {
                  songEdit.discard();
                  arrangementEditor.current?.discard();
                  finishLeave(true);
                }}
              >
                {tr("Leave without saving")}
              </button>
              <button
                disabled={savingBeforeLeave}
                onClick={() => void saveAndLeave()}
              >
                {savingBeforeLeave ? tr("Saving…") : tr("Save changes")}
              </button>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </main>
  );
});
const ArrangementEditor = forwardRef<
  ArrangementEditorHandle,
  {
    value?: Arrangement;
    busy: boolean;
    save: (data: ArrangementInput) => Promise<boolean>;
    upload?: UploadArrangementResources;
    resourceAction?: ResourceAction;
    changeArtwork?: (file?: File) => Promise<boolean>;
    changeTag?: ChangeLibraryTag;
    trash?: () => Promise<void>;
    readOnly?: boolean;
  }
>(function ArrangementEditor(
  {
    value,
    busy,
    save,
    upload,
    resourceAction,
    changeArtwork,
    changeTag,
    trash,
    readOnly = false,
  },
  ref,
) {
  const confirmAction = useConfirmation();
  const edit = useEditorDraft(
    value?.id ?? "new",
    arrangementFields(value ?? emptyArrangement),
  );
  const { draft, setDraft } = edit;
  const form = useRef<HTMLFormElement>(null);
  const artworkInput = useRef<HTMLInputElement>(null);
  const [draggingArtwork, setDraggingArtwork] = useState(false);
  const canDropArtwork = !readOnly && !busy && !!changeArtwork;
  async function saveCurrent() {
    if (!form.current?.reportValidity()) return false;
    if (draft.durationText && !/^\d{1,3}:[0-5]\d$/.test(draft.durationText))
      return false;
    const snapshot = { ...draft };
    if (!arrangementInput.safeParse(arrangementPayload(snapshot)).success)
      return false;
    if (!(await save(arrangementPayload(snapshot)))) return false;
    edit.saved(snapshot);
    return true;
  }
  useImperativeHandle(ref, () => ({
    changed: edit.changed,
    save: saveCurrent,
    discard: edit.discard,
  }));
  return (
    <article>
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          void saveCurrent();
        }}
      >
        <fieldset disabled={busy || readOnly}>
          <div className="arrangement-heading">
            <div className="library-tag-heading">
              <h3>{value ? value.name : tr("New arrangement")}</h3>
              {value && (
                <TagEditor
                  tags={value.tags}
                  label={tr("Add arrangement tag")}
                  target={{ arrangementId: value.id }}
                  disabled={busy}
                  change={changeTag}
                />
              )}
            </div>
            {value && trash && !readOnly && (
              <button
                type="button"
                className="secondary arrangement-trash library-trash-icon"
                aria-label={tr("Move arrangement to trash")}
                title={tr("Move arrangement to trash")}
                disabled={busy}
                onClick={async () => {
                  if (
                    await confirmAction(
                      tr("Move “{v0}” and its resources to trash?", {
                        v0: value.name,
                      }),
                    )
                  )
                    void trash();
                }}
              >
                <AppIcon name="trash" />
              </button>
            )}
          </div>
          {value && (
            <div className="arrangement-artwork">
              <span
                className="arrangement-artwork-drop"
                data-dragging={canDropArtwork && draggingArtwork}
                title={canDropArtwork ? tr("Drop an image here") : undefined}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes("Files")) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = canDropArtwork
                    ? "copy"
                    : "none";
                  setDraggingArtwork(canDropArtwork);
                }}
                onDragLeave={() => setDraggingArtwork(false)}
                onDrop={(event) => {
                  if (!event.dataTransfer.types.includes("Files")) return;
                  event.preventDefault();
                  setDraggingArtwork(false);
                  const file = event.dataTransfer.files[0];
                  if (canDropArtwork && file) void changeArtwork?.(file);
                }}
              >
                <AlbumArtwork
                  size="editor"
                  covers={
                    value.albumArtVersion
                      ? [
                          {
                            arrangementId: value.id,
                            version: value.albumArtVersion,
                          },
                        ]
                      : []
                  }
                />
              </span>
              <div>
                <strong>{tr("Album art")}</strong>
                {!readOnly && changeArtwork && (
                  <div className="arrangement-artwork-actions">
                    <input
                      ref={artworkInput}
                      type="file"
                      hidden
                      accept="image/png,image/jpeg,image/webp"
                      aria-label={tr("Upload album art")}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) void changeArtwork(file);
                      }}
                    />
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => artworkInput.current?.click()}
                    >
                      {tr(
                        value.albumArtVersion
                          ? "Replace album art"
                          : "Upload album art",
                      )}
                    </button>
                    {value.albumArtVersion && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => void changeArtwork()}
                      >
                        {tr("Remove album art")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
          <div className="grid">
            <label>
              {tr("Name")}
              <input
                required
                maxLength={200}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              {tr("Chart key")}
              <select
                value={musicalKeyLabel(draft.musicalKey)}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    musicalKey: e.target
                      .value as ArrangementInput["musicalKey"],
                  })
                }
              >
                {selectableKeys.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              {tr("Duration")}
              <ArrangementLengthInput
                value={draft.durationText}
                change={(durationText) => setDraft({ ...draft, durationText })}
              />
            </label>
            <label>
              {tr("Tempo (BPM)")}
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
              {tr("Meter")}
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
            {tr("Playback level adjustment (dB)")}
            <input
              type="number"
              min={-24}
              max={12}
              step={0.5}
              value={draft.playbackGainDb ?? 0}
              disabled={busy || readOnly}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  playbackGainDb: Number(event.target.value),
                })
              }
            />
            <small>
              {tr(
                "Shared by everyone. 0 dB leaves this arrangement unchanged.",
              )}
            </small>
          </label>
          <label>
            {tr("ChordPro chart")}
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
            {value ? tr("Save arrangement") : tr("Add arrangement")}
          </button>
        </fieldset>
      </form>
      {value && (
        <ArrangementResources
          arrangement={value}
          changeTag={changeTag}
          busy={busy}
          action={readOnly ? undefined : resourceAction}
          upload={readOnly ? undefined : upload}
        />
      )}
    </article>
  );
});

function ArrangementLengthInput({
  value,
  change,
}: {
  value: string;
  change: (value: string) => void;
}) {
  return (
    <input
      value={value}
      placeholder="4:30"
      pattern="[0-9]{1,3}:[0-5][0-9]"
      onChange={(event) => {
        const next = event.target.value;
        change(next);
        event.target.setCustomValidity("");
        if (/^\d{1,3}:[0-5]\d$/.test(next)) {
          const [minutes, seconds] = next.split(":").map(Number);
          if (minutes * 60 + seconds > 14400)
            event.target.setCustomValidity(tr("Maximum length is 240:00"));
        }
      }}
    />
  );
}

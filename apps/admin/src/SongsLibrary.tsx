import { SongUploadProgress } from "./SongUploadProgress";
import { SlideTimings } from "./SlideTimings";
import { useEditing, EditingNow } from "./slides/CollaborationActivity";
import { mergeChart } from "./offline/merge-chart";
import {
  projectedSong,
  useChanges,
  savedChange,
} from "./slides/service-workspace";
import { useMemo } from "react";
import { useSyncStatus } from "./offline/PlanSync";
import { enqueue, withTransfers } from "./offline/transfers";
import { useCurrentUser, useOfflineSession } from "./auth";
import {
  songEvents,
  createLibrarySong,
  createLibraryArrangement,
  saveLibraryEdit,
  loadSong,
  loadSongs,
  libraryFolders,
} from "./offline/songs";
import { useConfirmation } from "./Confirmation";
import { getLanguage, t as tr } from "./i18n";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useId,
  useRef,
  useState,
} from "react";
import { useEditorDraft } from "./useEditorDraft";
import { Modal, ModalPresence } from "./slides/Modal";
import {
  keys,
  musicalKeyLabel,
  selectableKeys,
  songInput,
  arrangementInput,
  type Song,
  type SongLibraryEntry,
  type SongFolder,
  type LibraryTag,
  type MusicalKey,
  type Arrangement,
  type SongInput,
  type ArrangementInput,
  stemGainDbInput,
} from "@church/music-model";
import { api } from "./api";
import { uploadResources } from "./resource-uploads";
import {
  ArrangementResources,
  type UploadArrangementResources,
} from "./ArrangementResources";
import { openAppRoute, writeRoute, type AppLeaveGuard } from "./routes";
import { WorkspaceSidebar, WorkspaceTabs } from "./WorkspaceNavigation";
import { WorkspaceBack } from "./WorkspaceTable";
import {
  formatSongDuration,
  songFolderHref,
  songLibraryHref,
  SongLibraryDragContext,
  SongLibraryTable,
} from "./SongLibraryTable";
import { AlbumArtwork } from "./AlbumArtwork";
import { HeadingField } from "./HeadingField";
import { AppIcon } from "./AppIcon";
import { ActionPopover } from "./SidebarItemMenu";
import type { ResourceAction } from "./ResourceList";
import { SongHistory } from "./SongHistory";
import { ImportSongPdf } from "./ImportSongPdf";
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
type SongHeadingKey = "title" | "author" | "ccli";

type StemGainField = `stemGain:${MusicalKey}`;
type ArrangementDraft = Omit<
  ArrangementInput,
  "durationSeconds" | "stemGainDbByKey"
> & {
  durationText: string;
} & Partial<Record<StemGainField, string>>;
const stemGainField = (key: MusicalKey): StemGainField => `stemGain:${key}`;

const arrangementFields = (arr: ArrangementInput): ArrangementDraft => ({
  name: arr.name,
  musicalKey: arr.musicalKey,
  bpm: arr.bpm,
  timeSignature: arr.timeSignature,
  chart: arr.chart,
  playbackGainDb: arr.playbackGainDb,
  durationText: formatSongDuration(arr.durationSeconds),
  ...Object.fromEntries(
    Object.entries(arr.stemGainDbByKey ?? {}).map(([key, gain]) => [
      stemGainField(key as MusicalKey),
      String(gain),
    ]),
  ),
});
const arrangementPayload = (
  { durationText, ...draft }: ArrangementDraft,
  current?: Arrangement,
): ArrangementInput => {
  const [minutes, seconds] = durationText.split(":").map(Number);
  return {
    ...draft,
    durationSeconds: durationText ? minutes * 60 + seconds : null,
    stemGainDbByKey: Object.fromEntries(
      keys.flatMap((key) => {
        const gain = draft[stemGainField(key)];
        return gain !== undefined &&
          Number(gain) !== (current?.stemGainDbByKey?.[key] ?? 0)
          ? [[key, Number(gain)]]
          : [];
      }),
    ),
  };
};
export const SongsLibrary = forwardRef<
  AppLeaveGuard,
  { readOnly: boolean; route: string; canOpenPlans: boolean }
>(function SongsLibrary({ readOnly, route, canOpenPlans }, ref) {
  const offline = useOfflineSession(),
    user = useCurrentUser()!.id;
  const manage = !readOnly && !offline;
  const confirmAction = useConfirmation();
  const url = new URL(route, location.origin);
  const libraryTab = url.searchParams.get("tab") === "pads" ? "pads" : "songs";
  const requestedArrangement = url.searchParams.get("arrangement");
  const trashId = offline ? null : url.searchParams.get("trash");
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
    [folderList, setFolderList] = useState<SongFolder[]>(),
    [folderError, setFolderError] = useState(""),
    [loadedSong, setSong] = useState<Song | null>(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [creating, setCreating] = useState(false),
    [trashedSong, setTrashedSong] = useState<SongLibraryEntry | null>(null),
    [selected, setSelected] = useState<string | null>(null),
    [adding, setAdding] = useState(false);
  const shared = useChanges();
  const song = useMemo(
    () => projectedSong(loadedSong, shared),
    [loadedSong, shared],
  );
  const songEdit = useEditorDraft(
    song?.id ?? (creating ? "new" : "none"),
    song ? songFields(song) : emptySong,
  );
  const { draft, setDraft } = songEdit;
  const [activeSongField, setActiveSongField] = useState<SongHeadingKey | null>(
    null,
  );
  const songForm = useRef<HTMLFormElement>(null),
    arrangementEditor = useRef<ArrangementEditorHandle>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const [importingPdf, setImportingPdf] = useState<{
    file: File;
    songId: string | null;
  } | null>(null);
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
  async function saveSong(values = draft) {
    if (!song && !songForm.current?.reportValidity()) return false;
    const input = songInput.safeParse(values);
    if (!input.success) return false;
    return run(async () => {
      if (song) {
        const saved = await saveLibraryEdit(
          user,
          song,
          null,
          input.data,
          offline,
        );
        const fields = songFields(saved);
        setDraft(fields);
        songEdit.saved(fields);
        setSong((current) =>
          current?.id === song.id ? { ...current, ...fields } : current,
        );
        setActiveSongField(null);
      } else {
        accept(
          await createLibrarySong(
            user,
            input.data,
            url.searchParams.get("folder") || null,
            offline,
          ),
        );
      }
    });
  }
  function editSongField(
    current: Song,
    field: SongHeadingKey,
    label: string,
    emptyText?: string,
    maxLength?: number,
  ) {
    return (
      <HeadingField
        title={field === "title"}
        label={label}
        value={current[field]}
        text={current[field] || emptyText}
        maxLength={maxLength}
        editable={!readOnly}
        busy={busy || (activeSongField !== null && activeSongField !== field)}
        edit={[
          activeSongField === field ? draft[field] : null,
          (next) => {
            setActiveSongField(next === null ? null : field);
            if (next !== null) setDraft({ ...draft, [field]: next });
          },
        ]}
        cancel={songEdit.discard}
        save={(next) => saveSong({ ...draft, [field]: next })}
      />
    );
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
      ...(next && preferred === next && requestedArrangement === next
        ? {
            uploadKey: url.searchParams.get("uploadKey"),
            uploadKind: url.searchParams.get("uploadKind"),
          }
        : {}),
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
    if (song) accept(await loadSong(user, song.id, offline), preferred);
  }
  useEffect(() => {
    if (!showEditor && route === location.pathname + location.search)
      writeRoute(route);
  }, [libraryTab, route, showEditor]);
  useEffect(() => {
    if (libraryTab !== "songs" || showTrash) return;
    const controller = new AbortController();
    const { signal } = controller;
    setFolderError("");
    void libraryFolders(user, offline, signal)
      .then((folders) => {
        if (!signal.aborted) setFolderList(folders);
      })
      .catch((error: Error) => {
        if (!signal.aborted) setFolderError(error.message);
      });
    return () => controller.abort();
  }, [libraryTab, showTrash, user, offline]);
  useEffect(() => {
    function changed(e: Event) {
      const next = (e as CustomEvent<Song>).detail;
      setSong((old) => (old?.id === next.id ? next : old));
      setCatalog(
        (old) =>
          old && {
            ...old,
            songs: old.songs.map((r) =>
              r.id === next.id ? { ...r, ...next } : r,
            ),
          },
      );
    }
    songEvents.addEventListener("synced", changed);
    return () => songEvents.removeEventListener("synced", changed);
  }, [user]);
  // Connectivity changes must never unmount an open editor. Refresh the
  // resource lists separately, keeping the original text as the merge base.
  const wasOffline = useRef(offline);
  useEffect(() => {
    const reconnect = wasOffline.current && !offline;
    wasOffline.current = offline;
    if (!reconnect || !songId) return;
    const c = new AbortController();
    void api<Song>("/songs/" + songId, "GET", undefined, c.signal)
      .then((fresh) => {
        if (c.signal.aborted) return;
        setSong((old) =>
          old?.id === songId
            ? {
                ...old,
                tags: fresh.tags,
                trashedArrangements: fresh.trashedArrangements,
                arrangements: old.arrangements.map((part) => {
                  const match = fresh.arrangements.find(
                    (a) => a.id === part.id,
                  );
                  return match
                    ? { ...match, ...arrangementInput.parse(part) }
                    : part;
                }),
              }
            : old,
        );
      })
      .catch(() => {});
    return () => c.abort();
  }, [offline, songId]);
  const refreshList = !songId && !requestingNew && !offline;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const read = <T,>(path: string) => api<T>(path, "GET", undefined, signal);
    setError("");
    setSong(null);
    setActiveSongField(null);
    setTrashedSong(null);
    setSelected(null);
    setAdding(false);
    setImportingPdf(null);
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
          const value = await loadSong(user, songId, offline, signal);
          if (!signal.aborted) accept(value, requestedArrangement);
          return;
        }
        const rows = !trashId
          ? await loadSongs(user, offline, signal, () => {
              if (!signal.aborted)
                setError(tr("Could not save changes on this device."));
            })
          : await read<SongLibraryEntry[]>(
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
  }, [
    libraryTab,
    requestingNew,
    requestedArrangement,
    songId,
    trashId,
    user,
    refreshList,
  ]);
  const { uploads } = useSyncStatus();
  const arrangement =
    song &&
    withTransfers(song, uploads.items).arrangements.find(
      (a) => a.id === selected,
    );
  const folders =
    libraryTab === "songs" && !showTrash
      ? [...(folderList ?? [])].sort((a, b) =>
          a.name.localeCompare(b.name, getLanguage(), {
            numeric: true,
            sensitivity: "base",
          }),
        )
      : [];
  const activeFolder = folders.find(
    ({ id }) => id === url.searchParams.get("folder"),
  );
  const sectionNavigation = (
    <WorkspaceSidebar
      label={tr("Library sections")}
      items={[
        {
          id: "songs",
          label: tr("Songs"),
          href:
            libraryTab === "songs"
              ? showTrash
                ? songLibraryHref("/songs?trash=1", url.searchParams)
                : activeFolder
                  ? songFolderHref("", url.searchParams)
                  : songLibraryHref("/songs", url.searchParams)
              : "/songs",
          icon: "music",
          acceptsDrop: libraryTab === "songs" && !showTrash && manage,
        },
        ...folders.map(({ id, name }) => ({
          id,
          label: name,
          href: songFolderHref(id, url.searchParams),
          icon: "folder",
          indented: true,
          acceptsDrop: manage,
        })),
        {
          id: "pads",
          label: tr("Pads"),
          href: "/songs?tab=pads",
          icon: "pianoKeys" as const,
        },
      ]}
      active={activeFolder?.id ?? libraryTab}
      beforeNavigate={beforeLeave}
    />
  );
  if (libraryTab === "pads")
    return (
      <main className="people-page songs-workspace">
        <div className="people-layout">
          {sectionNavigation}
          <PadsLibrary readOnly={readOnly || offline} route={route} />
        </div>
      </main>
    );
  return (
    <SongLibraryDragContext hasFolders={folders.length > 0}>
      <main className="people-page songs-workspace">
        {readOnly && (
          <p className="device-banner">
            {tr("Library editing is disabled on this connection.")}
          </p>
        )}
        <div className="people-layout">
          {sectionNavigation}
          <div className="workspace-panel">
            {(error || (!showTrash && folderError)) && !showEditor && (
              <p role="alert" className="error">
                {error || folderError}
              </p>
            )}
            <SongLibraryTable
              songs={
                catalog?.trashed === showTrash
                  ? catalog.songs.map((s) => {
                      const rows = uploads.items.filter(
                        (t) => t.songId === s.id,
                      );
                      const art = rows.filter((t) => t.kind === "art").at(-1);
                      return {
                        ...s,
                        albumArt: art
                          ? [
                              {
                                arrangementId: art.arrangement,
                                version: "upload:" + art.id + ":" + art.bytes,
                              },
                            ]
                          : s.albumArt,
                        hasTracks:
                          s.hasTracks ||
                          rows.some(
                            (t) => t.kind === "practice" || t.kind === "stem",
                          ),
                        hasPdf: s.hasPdf || rows.some((t) => t.kind === "pdf"),
                      };
                    })
                  : []
              }
              folders={folders}
              hidden={showEditor}
              editable={manage && !showTrash}
              createFolder={async (name) => {
                const created = await api<SongFolder>(
                  "/songs/folders",
                  "POST",
                  {
                    name,
                  },
                );
                setFolderList((current) => [...(current ?? []), created]);
                return created;
              }}
              moveSong={async (id, folderId) => {
                const moved = await api<{
                  id: string;
                  folderId: string | null;
                }>(`/songs/${id}/folder`, "PATCH", { folderId });
                setCatalog((current) =>
                  current && !current.trashed
                    ? {
                        ...current,
                        songs: current.songs.map((entry) =>
                          entry.id === moved.id
                            ? { ...entry, folderId: moved.folderId }
                            : entry,
                        ),
                      }
                    : current,
                );
              }}
              busy={busy || (!showTrash && !folderList && !folderError)}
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
                <div className="workspace-detail-navigation">
                  <WorkspaceBack
                    label={tr("Songs")}
                    href={songLibraryHref(
                      showTrash ? "/songs?trash=1" : "/songs",
                      url.searchParams,
                    )}
                    beforeNavigate={beforeLeave}
                    disabled={busy}
                  />
                  {manage && !showTrash && (
                    <input
                      ref={pdfInput}
                      type="file"
                      accept=".pdf,application/pdf"
                      hidden
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (!file) return;
                        if (requestingNew)
                          setImportingPdf({ file, songId: null });
                        else if (songId)
                          void navigate(() =>
                            setImportingPdf({ file, songId }),
                          );
                      }}
                    />
                  )}
                  {manage && requestingNew && !showTrash && (
                    <button
                      type="button"
                      className="secondary song-import-button"
                      disabled={busy}
                      onClick={() => pdfInput.current?.click()}
                    >
                      <AppIcon name="upload" /> {tr("Import PDF")}
                    </button>
                  )}
                </div>
                {error && (
                  <p role="alert" className="error">
                    {error}
                  </p>
                )}
                {busy && !song && (
                  <p role="status">{tr("Saving or loading…")}</p>
                )}
                {trashedSong ? (
                  <div className="song-trash-detail">
                    <h2>{trashedSong.title}</h2>
                    <p>{tr("This song is in the trash.")}</p>
                    {manage && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await api(
                              `/songs/${trashedSong.id}/restore`,
                              "POST",
                            );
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
                    {song ? (
                      <div className="song-details-heading" aria-busy={busy}>
                        <div className="plan-heading-fields">
                          {editSongField(song, "title", tr("Title"))}
                          {editSongField(
                            song,
                            "author",
                            tr("Author"),
                            tr("Add an author"),
                          )}
                          {editSongField(
                            song,
                            "ccli",
                            tr("CCLI number"),
                            tr("Add a CCLI number"),
                            40,
                          )}
                          <TagEditor
                            key={song.id}
                            tags={song.tags}
                            label={tr("Add song tag")}
                            target={{}}
                            disabled={busy}
                            change={!manage ? undefined : changeTag}
                          />
                        </div>
                        {manage && (
                          <ActionPopover
                            icon="more"
                            label={tr("Song options")}
                            className="library-options-icon"
                            disabled={busy}
                            actions={[
                              {
                                id: "import-pdf",
                                label: tr("Import PDF"),
                                icon: "upload",
                                choose: () => pdfInput.current?.click(),
                              },
                              {
                                id: "delete",
                                label: tr("Delete"),
                                icon: "trash",
                                choose: () =>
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
                                    await run(async () => {
                                      await api("/songs/" + song.id, "DELETE");
                                      openAppRoute(
                                        songLibraryHref(
                                          "/songs",
                                          url.searchParams,
                                        ),
                                      );
                                    });
                                  }),
                              },
                            ]}
                          />
                        )}
                      </div>
                    ) : (
                      <form
                        ref={songForm}
                        className="song-details-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveSong();
                        }}
                      >
                        <h2>{tr("Add a song")}</h2>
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
                    )}
                    {song && (
                      <>
                        <h2
                          id="song-arrangements-heading"
                          className="arrangements-heading"
                        >
                          {tr("Arrangements")}
                        </h2>
                        <section
                          className="arrangements-panel"
                          aria-labelledby="song-arrangements-heading"
                        >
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
                                  ? [
                                      {
                                        id: "new",
                                        label: tr("New arrangement"),
                                      },
                                    ]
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
                          <div className="arrangements-body">
                            {adding ? (
                              <ArrangementEditor
                                ref={arrangementEditor}
                                key={"new-" + song.id}
                                busy={busy}
                                readOnly={readOnly}
                                save={(data) =>
                                  run(async () => {
                                    const created =
                                      await createLibraryArrangement(
                                        user,
                                        song,
                                        data,
                                        offline,
                                      );
                                    accept(created.song, created.id);
                                  })
                                }
                              />
                            ) : arrangement ? (
                              <ArrangementEditor
                                ref={arrangementEditor}
                                key={arrangement.id}
                                value={arrangement}
                                songTitle={song.title}
                                rename={(name) =>
                                  run(async () => {
                                    const updated = await saveLibraryEdit(
                                      user,
                                      song,
                                      arrangement.id,
                                      { name },
                                      offline,
                                    );
                                    const saved = updated.arrangements.find(
                                      (a) => a.id === arrangement.id,
                                    )!;
                                    setSong((current) =>
                                      current?.id === song.id
                                        ? {
                                            ...current,
                                            arrangements:
                                              current.arrangements.map(
                                                (entry) =>
                                                  entry.id === arrangement.id
                                                    ? {
                                                        ...entry,
                                                        name: saved.name,
                                                      }
                                                    : entry,
                                              ),
                                          }
                                        : current,
                                    );
                                  })
                                }
                                changeArtwork={(file) =>
                                  run(async () => {
                                    if (file) {
                                      await enqueue(
                                        user,
                                        song,
                                        arrangement.id,
                                        arrangement.musicalKey,
                                        "art",
                                        file,
                                      );
                                      return;
                                    }
                                    await api(
                                      "/arrangements/" +
                                        arrangement.id +
                                        "/album-art",
                                      "DELETE",
                                    );
                                    await reload();
                                  })
                                }
                                changeTag={!manage ? undefined : changeTag}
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
                                    const saved = await saveLibraryEdit(
                                      user,
                                      loadedSong ?? song,
                                      arrangement.id,
                                      data,
                                      offline,
                                    );
                                    setSong(saved);
                                    const part = saved.arrangements.find(
                                      (a) => a.id === arrangement.id,
                                    );
                                    if (
                                      part &&
                                      (part.chart !== arrangement.chart ||
                                        part.musicalKey !==
                                          arrangement.musicalKey)
                                    )
                                      savedChange(
                                        user,
                                        undefined,
                                        {
                                          kind: "lyrics",
                                          arrangement: part.id,
                                          key: part.musicalKey,
                                          chart: part.chart,
                                        },
                                        {
                                          kind: "lyrics",
                                          arrangement: arrangement.id,
                                          key: arrangement.musicalKey,
                                          chart: arrangement.chart,
                                        },
                                      );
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
                                      await enqueue(
                                        user,
                                        song,
                                        arrangement.id,
                                        musicalKey,
                                        kind,
                                        file,
                                      );
                                    },
                                    progress,
                                  );
                                  setBusy(false);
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
                                    {manage && (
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
                          </div>
                        </section>
                        {!offline && (
                          <SongHistory
                            key={song.id}
                            songId={song.id}
                            openService={
                              canOpenPlans
                                ? (path) =>
                                    void navigate(() => openAppRoute(path))
                                : undefined
                            }
                          />
                        )}
                      </>
                    )}
                  </>
                ) : null}
              </section>
            )}
          </div>
        </div>
        <ModalPresence>
          {importingPdf &&
            manage &&
            !showTrash &&
            (requestingNew
              ? importingPdf.songId === null
              : importingPdf.songId === songId) && (
              <ImportSongPdf
                key={importingPdf.songId ?? "new"}
                initialFile={importingPdf.file}
                target={
                  importingPdf.songId
                    ? { songId: importingPdf.songId }
                    : {
                        songFields: draft,
                        folderId: url.searchParams.get("folder"),
                      }
                }
                close={() => setImportingPdf(null)}
                imported={({ songId, arrangementId }) => {
                  setImportingPdf(null);
                  const href = songLibraryHref(
                    `/songs/${songId}`,
                    url.searchParams,
                  );
                  openAppRoute(
                    href +
                      (href.includes("?") ? "&" : "?") +
                      new URLSearchParams({ arrangement: arrangementId }),
                  );
                }}
              />
            )}
        </ModalPresence>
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
                    setActiveSongField(null);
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
    </SongLibraryDragContext>
  );
});
const ArrangementEditor = forwardRef<
  ArrangementEditorHandle,
  {
    value?: Arrangement;
    songTitle?: string;
    busy: boolean;
    save: (data: ArrangementInput) => Promise<boolean>;
    rename?: (name: string) => Promise<boolean>;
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
    songTitle,
    busy,
    save,
    rename,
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
  const formId = useId();
  const [resourceKey, setResourceKey] = useState<MusicalKey>();
  const [nameOpen, setNameOpen] = useState(!value);
  const [newName, setNewName] = useState("");
  const savedName = value?.name ?? newName;
  const artworkInput = useRef<HTMLInputElement>(null);
  const { uploads } = useSyncStatus();
  const [draggingArtwork, setDraggingArtwork] = useState(false);
  const offline = useOfflineSession();
  useEditing("songs", !!value && !readOnly, value?.id);
  const baseline = useRef(value?.chart);
  const keyBase = useRef(value?.musicalKey);
  const [keyOverlap, setKeyOverlap] = useState(false);
  const [overlap, setOverlap] = useState(false);
  useEffect(() => {
    const previous = baseline.current;
    if (previous === value?.chart || !value) return;
    baseline.current = value.chart;
    if (
      previous === undefined ||
      !edit.changed() ||
      draft.chart === previous ||
      draft.chart === value.chart
    ) {
      setOverlap(false);
      return;
    }
    const merged = mergeChart(previous, draft.chart, value.chart);
    if (merged === undefined) setOverlap(true);
    else if (merged !== draft.chart) setDraft({ ...draft, chart: merged });
  }, [value?.chart]);
  useEffect(() => {
    const prior = keyBase.current;
    keyBase.current = value?.musicalKey;
    if (!value || !prior || prior === value.musicalKey) return;
    setKeyOverlap(
      prior !== draft.musicalKey && value.musicalKey !== draft.musicalKey,
    );
  }, [value?.musicalKey]);
  const canDropArtwork = !readOnly && !busy && !!changeArtwork;
  async function saveCurrent() {
    if (overlap || keyOverlap) return false;
    if (!form.current?.reportValidity()) return false;
    if (draft.durationText && !/^\d{1,3}:[0-5]\d$/.test(draft.durationText))
      return false;
    const snapshot = { ...draft };
    const parsed = arrangementInput.safeParse(
      arrangementPayload(snapshot, value),
    );
    if (!parsed.success || !(await save(parsed.data))) return false;
    edit.saved(snapshot);
    setNameOpen(false);
    return true;
  }
  useImperativeHandle(ref, () => ({
    changed: edit.changed,
    save: saveCurrent,
    discard: () => {
      edit.discard();
      setKeyOverlap(false);
      setOverlap(false);
      setNameOpen(false);
    },
  }));
  return (
    <div className="arrangement-editor">
      {value && <EditingNow area="songs" id={value.id} />}
      {keyOverlap && value && (
        <div role="alert" className="session-draft">
          <strong>
            {tr("Another editor changed this arrangement or key.")} ·{" "}
            {value.musicalKey}
          </strong>
          <div className="modal-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setDraft({ ...draft, musicalKey: value.musicalKey });
                setKeyOverlap(false);
              }}
            >
              {tr("Use incoming")}
            </button>
            <button type="button" onClick={() => setKeyOverlap(false)}>
              {tr("Keep my draft")}
            </button>
          </div>
        </div>
      )}
      {overlap && value && (
        <div className="session-draft" role="alert">
          <strong>
            {tr(
              "Another editor changed the same lines. Review their version before saving.",
            )}
          </strong>
          <pre>{value.chart}</pre>
          <div className="modal-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setDraft({ ...draft, chart: value.chart });
                setOverlap(false);
              }}
            >
              {tr("Use incoming")}
            </button>
            <button type="button" onClick={() => setOverlap(false)}>
              {tr("Keep my draft")}
            </button>
          </div>
        </div>
      )}
      {value &&
        uploads.items
          .filter(
            (t) =>
              t.arrangement === value.id &&
              (t.kind === "art" || t.mime === "application/zip"),
          )
          .map((t) => <SongUploadProgress key={t.id} id={t.id} />)}
      <div className="arrangement-heading">
        {value && (
          <div className="arrangement-artwork">
            <div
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
              {!readOnly && changeArtwork && (
                <>
                  <div className="arrangement-artwork-actions">
                    <button
                      type="button"
                      aria-label={tr("Upload album art")}
                      title={tr("Upload album art")}
                      disabled={busy}
                      onClick={() => artworkInput.current?.click()}
                    >
                      <AppIcon name="upload" />
                    </button>
                    <button
                      type="button"
                      aria-label={tr("Remove album art")}
                      title={tr("Remove album art")}
                      disabled={
                        offline ||
                        busy ||
                        !value.albumArtVersion ||
                        value.albumArtVersion.startsWith("upload:")
                      }
                      onClick={() => void changeArtwork()}
                    >
                      <AppIcon name="close" />
                    </button>
                  </div>
                  <input
                    ref={artworkInput}
                    type="file"
                    hidden
                    accept="image/png,image/jpeg,image/webp"
                    aria-label={tr("Upload album art")}
                    disabled={busy}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void changeArtwork(file);
                    }}
                  />
                </>
              )}
            </div>
          </div>
        )}
        <div className="plan-heading-fields">
          <HeadingField
            title
            heading="h3"
            label={tr("Arrangement name")}
            value={savedName}
            text={savedName || tr("New arrangement")}
            editable={!readOnly}
            busy={busy}
            edit={[
              nameOpen ? draft.name : null,
              (next) => {
                setNameOpen(next !== null);
                if (next !== null) setDraft({ ...draft, name: next });
              },
            ]}
            cancel={() => setDraft({ ...draft, name: savedName })}
            save={async (name) => {
              if (value) {
                if (!(await rename?.(name))) return false;
                edit.saved({ name });
              } else setNewName(name);
              setDraft({ ...draft, name });
              return true;
            }}
          />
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
        {!readOnly && (
          <div className="arrangement-heading-actions">
            {value && (
              <SlideTimings
                arrangement={value}
                songTitle={songTitle}
                musicalKey={resourceKey}
                disabled={busy || offline}
              />
            )}
            <button
              type="submit"
              form={formId}
              disabled={busy || !draft.name.trim()}
            >
              <AppIcon name="save" />
              {tr("Save")}
            </button>
            {!offline && value && trash && (
              <ActionPopover
                icon="more"
                label={tr("Arrangement options")}
                className="library-options-icon"
                disabled={busy}
                actions={[
                  {
                    id: "delete",
                    icon: "trash",
                    label: tr("Delete"),
                    choose: () =>
                      void (async () => {
                        if (
                          await confirmAction(
                            tr("Move “{v0}” and its resources to trash?", {
                              v0: value.name,
                            }),
                          )
                        )
                          await trash();
                      })(),
                  },
                ]}
              />
            )}
          </div>
        )}
      </div>
      <form
        id={formId}
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          void saveCurrent();
        }}
      >
        <fieldset disabled={busy || readOnly}>
          <div className="grid">
            <label>
              {tr("Key")}
              <select
                value={
                  draft.musicalKey === "G#"
                    ? "Ab"
                    : musicalKeyLabel(draft.musicalKey)
                }
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    musicalKey: e.target
                      .value as ArrangementInput["musicalKey"],
                  })
                }
              >
                {selectableKeys
                  .filter((key) => key !== "G#")
                  .map((key) => (
                    <option key={key}>{key}</option>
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
        </fieldset>
      </form>
      {value && (
        <ArrangementResources
          arrangement={value}
          onKeyChange={setResourceKey}
          renderStemSettings={(key) => (
            <label className="stem-level-setting">
              {tr("Playback level adjustment (dB)")}
              <input
                type="number"
                form={formId}
                min={stemGainDbInput.minValue ?? undefined}
                max={stemGainDbInput.maxValue ?? undefined}
                step={0.5}
                value={draft[stemGainField(key)] ?? "0"}
                disabled={busy || readOnly}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    [stemGainField(key)]: event.target.value,
                  })
                }
              />
            </label>
          )}
          changeTag={changeTag}
          busy={busy}
          action={offline || readOnly ? undefined : resourceAction}
          upload={readOnly ? undefined : upload}
        />
      )}
    </div>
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

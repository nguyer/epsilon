import { useOfflineSession, useCurrentUser } from "./auth";
import { mediaRequest, refreshCatalog } from "./offline/catalog";
import { AppSyncMenu } from "./DownloadMenu";
import { ServerStorage } from "./ServerStorage";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  pointerWithin,
} from "@dnd-kit/core";
import { t as tr } from "./i18n";
import { api as onlineApi } from "./api";
import { AppBrand, AccountToolbar } from "./AppHeader";
import { Sidebar, useSidebar } from "./Sidebar";
import { Modal, ModalPresence } from "./slides/Modal";
import { SlidesIcon } from "./slides/SlidesIcon";
import { mediaUrl, type MediaAssetReference } from "@church/slides-model";
import { appNavigationEvent, writeRoute } from "./routes";
import { MediaDragRow, MediaDrop, stopMediaControlDrag } from "./MediaDrag";
import {
  mediaKey,
  selectMedia,
  validMediaDestination,
  type MediaItem,
} from "./media-selection";
import { readMediaDrop } from "./media-drop-upload";
import {
  mediaAudioAccept,
  validateMediaUpload,
  type MediaUploadSettings,
} from "./media-upload";
import { MediaBreadcrumbs } from "./MediaBreadcrumbs";
import { MediaThumbnail } from "./MediaThumbnail";
import { ActionPopover, type PopoverAction } from "./SidebarItemMenu";
import "./people.css";
import "./media-library.css";
type Folder = { id: string; name: string; parentId: string | null };
type Asset = MediaAssetReference & { name: string; bytes: number };
type Listing = { folders: Folder[]; assets: Asset[]; breadcrumbs: Folder[] };
type TrashEntry = MediaItem & { context: string; deletedAt: string };
type Dialog = {
  kind: "new" | "rename" | "move" | "trash" | "empty" | "purge";
  items: MediaItem[];
};
type PurgeResult = { removed: number; blocked: string[]; pending: number };
type MediaLocation = { folder: string | null; view: "files" | "trash" };
type ListingRequest = MediaLocation & { mode?: "push" | "replace" };

function mediaLocationFromURL(): MediaLocation {
  const query = new URLSearchParams(location.search);
  return query.get("view") === "trash"
    ? { folder: null, view: "trash" }
    : { folder: query.get("folder"), view: "files" };
}

export function MediaLibrary() {
  const sidebar = useSidebar();
  const offline = useOfflineSession(),
    user = useCurrentUser()!.id;
  const api: typeof onlineApi = offline
    ? (path, method, body) => mediaRequest(user, path, method, body)
    : onlineApi;
  const [request, setRequest] = useState<ListingRequest>(mediaLocationFromURL),
    [{ folder, view }, setLocation] = useState<MediaLocation>(request),
    [listing, setListing] = useState<Listing>({
      folders: [],
      assets: [],
      breadcrumbs: [],
    }),
    [folders, setFolders] = useState<Folder[]>([]),
    [trash, setTrash] = useState<{ items: TrashEntry[]; pending: number }>({
      items: [],
      pending: 0,
    }),
    [selected, setSelected] = useState(new Set<string>()),
    [dragging, setDragging] = useState<MediaItem[]>([]),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [progress, setProgress] = useState(""),
    [revision, refresh] = useState(0),
    [dialog, setDialog] = useState<Dialog | null>(null),
    [name, setName] = useState(""),
    [destination, setDestination] = useState("");
  const fileRows = useRef<HTMLDivElement>(null),
    upload = useRef<HTMLInputElement>(null),
    anchor = useRef<string | null>(null),
    dragItems = useRef<MediaItem[]>([]),
    working = useRef(false),
    committedRequest = useRef<ListingRequest | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 220, tolerance: 8 },
    }),
  );
  const visible: MediaItem[] =
    view === "trash"
      ? trash.items
      : [
          ...listing.folders.map((f) => ({ ...f, kind: "folder" })),
          ...listing.assets.map((a) => ({ ...a, kind: "media" })),
        ];
  const selection = visible.filter((item) => selected.has(mediaKey(item))),
    keys = visible.map(mediaKey);
  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    void refreshCatalog(user, "media", controller.signal).catch(() => {});
    return () => controller.abort();
  }, [offline, user, revision]);
  useLayoutEffect(() => {
    fileRows.current?.parentElement?.scrollTo(0, 0);
  }, [folder, view]);
  useEffect(() => {
    const controller = new AbortController();
    const { folder: nextFolder, view: nextView, mode } = request;

    if (offline && nextView === "trash") {
      navigate(null);
      return;
    }
    const changingLocation = request !== committedRequest.current;
    setLoading(true);
    void Promise.all([
      api<Folder[]>("/media/folders", "GET", undefined, controller.signal),
      nextView === "trash"
        ? api<{ items: TrashEntry[]; pending: number }>(
            "/media/trash",
            "GET",
            undefined,
            controller.signal,
          )
        : api<Listing>(
            `/media${nextFolder ? `?folderId=${encodeURIComponent(nextFolder)}` : ""}`,
            "GET",
            undefined,
            controller.signal,
          ),
    ])
      .then(([all, data]) => {
        if (controller.signal.aborted || location.pathname !== "/media") return;
        // Keep the current folder visible until its replacement is ready.
        if (mode && changingLocation) {
          writeRoute(
            "/media",
            { folder: nextFolder, view: nextView === "trash" ? "trash" : null },
            mode,
          );
        }
        if (changingLocation) {
          committedRequest.current = request;
          setLocation(request);
          setNotice("");
          anchor.current = null;
        }
        setLoaded(true);
        setFolders(all);
        if ("items" in data) setTrash(data);
        else setListing(data);
        const available =
          "items" in data
            ? data.items.map(mediaKey)
            : [
                ...data.folders.map((f) => `folder:${f.id}`),
                ...data.assets.map((a) => `media:${a.id}`),
              ];
        setSelected(
          (current) =>
            new Set(
              changingLocation
                ? []
                : [...current].filter((key) => available.includes(key)),
            ),
        );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [request, revision, offline, user]);
  function navigate(next: string | null, tab: MediaLocation["view"] = "files") {
    setError("");
    setLoading(true);
    setRequest({ folder: next, view: tab, mode: "push" });
  }
  useEffect(() => {
    const restoreLocation = () => {
      if (location.pathname !== "/media") return;
      setDialog(null);
      setError("");
      setLoading(true);
      setRequest({ ...mediaLocationFromURL(), mode: "replace" });
    };
    window.addEventListener("popstate", restoreLocation);
    window.addEventListener(appNavigationEvent, restoreLocation);
    return () => {
      window.removeEventListener("popstate", restoreLocation);
      window.removeEventListener(appNavigationEvent, restoreLocation);
    };
  }, []);
  async function run(work: () => Promise<void>) {
    if (working.current || loading) return;
    working.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      refresh((v) => v + 1);
      working.current = false;
      setBusy(false);
      setProgress("");
    }
  }
  function open(kind: Dialog["kind"], items: MediaItem[] = []) {
    setName(items[0]?.name ?? "");
    setDestination(folder ?? "");
    setError("");
    setDialog({ kind, items });
  }
  function report(result: PurgeResult) {
    if (result.blocked.length)
      setNotice(
        tr("Some items are still used by services and remain in Trash: {v0}", {
          v0: result.blocked.join(", "),
        }),
      );
    if (result.pending)
      setNotice((v) =>
        [
          v,
          tr(
            "Some files could not be removed from storage. Empty Trash again to retry.",
          ),
        ]
          .filter(Boolean)
          .join(" "),
      );
  }
  const identities = (items: MediaItem[]) =>
    items.map(({ id, kind }) => ({ id, kind }));
  async function move(items: MediaItem[], target: string | null) {
    await api("/media/items/move", "POST", {
      items: identities(items),
      folderId: target,
    });
  }
  async function submit() {
    if (!dialog) return;
    const { kind, items } = dialog;
    await run(async () => {
      if (kind === "new")
        await api("/media/folders", "POST", { name, parentId: folder });
      else if (kind === "empty")
        report(
          await api<PurgeResult>("/media/trash/empty", "POST", {
            confirm: true,
          }),
        );
      else if (kind === "purge")
        report(
          await api<PurgeResult>("/media/trash/delete", "POST", {
            confirm: true,
            items: identities(items),
          }),
        );
      else if (kind === "move") await move(items, destination || null);
      else if (kind === "trash")
        await api("/media/items/trash", "POST", { items: identities(items) });
      else if (items[0])
        await api(
          `/media/${items[0].kind === "folder" ? "folders" : "assets"}/${items[0].id}`,
          "PATCH",
          { name },
        );
      setDialog(null);
    });
  }
  async function restore(items: MediaItem[]) {
    await run(async () => {
      for (const item of items)
        await api(`/media/trash/${item.kind}/${item.id}/restore`, "POST");
    });
  }
  async function uploadBatch(
    files: { file: File; path: string[] }[],
    paths: string[][],
    target: string | null,
  ) {
    const known = [...folders],
      created = new Map<string, string | null>([["", target]]);
    async function ensure(path: string[]): Promise<string | null> {
      const key = JSON.stringify(path);
      if (!path.length) return target;
      if (created.has(key)) return created.get(key)!;
      const parentId = await ensure(path.slice(0, -1)),
        name = path.at(-1)!;
      let row = known.find(
        (f) =>
          f.parentId === parentId &&
          f.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      );
      if (!row) {
        row = await api<Folder>("/media/folders", "POST", { name, parentId });
        known.push(row);
      }
      created.set(key, row.id);
      return row.id;
    }
    // Validate sizes before creating directories or starting a partially completed upload.
    if (files.length) {
      const { mediaUploadLimitMb } = await api<MediaUploadSettings>(
        "/media/upload-limit",
      );
      validateMediaUpload(
        files.map(({ file }) => file),
        mediaUploadLimitMb,
      );
    }
    for (const path of paths) await ensure(path);
    for (const [index, { file, path }] of files.entries()) {
      setProgress(
        tr("Uploading {v0} ({v1}/{v2})", {
          v0: file.name,
          v1: index + 1,
          v2: files.length,
        }),
      );
      const parent = await ensure(path),
        body = new FormData();
      body.append("file", file);
      await api(
        `/media/assets${parent ? `?folderId=${parent}` : ""}`,
        "POST",
        body,
      );
    }
  }
  function externalDrop(e: DragEvent, target: string | null) {
    if (working.current) return;
    const pending = readMediaDrop(e.dataTransfer);
    void run(async () => {
      const data = await pending;
      await uploadBatch(data.files, data.folders, target);
    });
  }
  function pathName(id: string) {
    const names: string[] = [],
      seen = new Set<string>();
    let node = folders.find((f) => f.id === id);
    while (node && !seen.has(node.id)) {
      seen.add(node.id);
      names.unshift(node.name);
      node = folders.find((f) => f.id === node!.parentId);
    }
    return names.join(" / ");
  }
  const disabled = busy || loading;
  const iconButton = (label: string, icon: string, action: () => void) => (
    <button
      type="button"
      className="secondary media-icon-button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={action}
    >
      <SlidesIcon name={icon} />
    </button>
  );
  const kinds: Record<string, string> = {
    media: tr("Media"),
    folder: tr("Folder"),
    song: tr("Song"),
    arrangement: tr("Arrangement"),
    resource: tr("Resource"),
  };
  function applySelection(item: MediaItem, extend: boolean, toggle: boolean) {
    const key = mediaKey(item),
      rangeAnchor = anchor.current;
    // Capture the anchor before React queues this update; repeated Shift selections keep it fixed.
    setSelected((current) =>
      selectMedia(keys, current, key, rangeAnchor, extend, toggle),
    );
    if (!extend || !rangeAnchor) anchor.current = key;
  }
  function selectionCheckbox(item: MediaItem) {
    const key = mediaKey(item);
    return (
      <span
        className="media-select-control"
        {...stopMediaControlDrag}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <input
          type="checkbox"
          data-square-checkbox
          aria-label={tr("Select {v0}", { v0: item.name })}
          checked={selected.has(key)}
          disabled={disabled}
          onChange={(e) =>
            applySelection(item, !!(e.nativeEvent as MouseEvent).shiftKey, true)
          }
        />
      </span>
    );
  }
  function destinationDrop(
    id: string | null,
    children: React.ReactNode,
    className = "",
    scope = "row",
  ) {
    return (
      <MediaDrop
        id={`${scope}:${id ?? "root"}`}
        target={id ? `folder:${id}` : "root"}
        disabled={disabled || !validMediaDestination(dragging, id, folders)}
        className={className}
        external={(e) => externalDrop(e, id)}
      >
        {children}
      </MediaDrop>
    );
  }
  const sidebarItems = [
    { id: "files", label: tr("All media"), icon: "other" },
    ...folders
      .filter((f) => f.parentId === null)
      .map((f) => ({ id: f.id, label: f.name, icon: "folder" }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    ...(offline ? [] : [{ id: "trash", label: tr("Trash"), icon: "trash" }]),
  ];
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(e) => {
        const item = e.active.data.current as MediaItem,
          items = selected.has(mediaKey(item)) ? selection : [item];
        dragItems.current = items;
        setDragging(items);
      }}
      onDragCancel={() => {
        setDragging([]);
        dragItems.current = [];
      }}
      onDragEnd={(e) => {
        const items = dragItems.current;
        dragItems.current = [];
        setDragging([]);
        if (!e.over || !items.length) return;
        const target = String(e.over.data.current?.target ?? e.over.id);
        if (target === "trash") open("trash", items);
        else if (target === "root" || target.startsWith("folder:"))
          void run(() =>
            move(items, target === "root" ? null : target.slice(7)),
          );
      }}
    >
      <div
        className="people-shell media-library"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
      >
        <header>
          <AppBrand app="media" />
          <AccountToolbar>
            <AppSyncMenu />
          </AccountToolbar>
        </header>
        <div className="generic-workspace media-workspace">
          <Sidebar>
            <aside className="people-sidebar" aria-label={tr("Media")}>
              <div className="people-list">
                {sidebarItems.map((item) => {
                  const isTrash = item.id === "trash",
                    id = item.id === "files" ? null : item.id;
                  const button = (
                    <button
                      type="button"
                      className="sidebar-entry"
                      aria-current={
                        (
                          view === "trash"
                            ? isTrash
                            : item.id === (folder ?? "files")
                        )
                          ? "page"
                          : undefined
                      }
                      disabled={busy}
                      onClick={() => {
                        navigate(
                          isTrash ? null : id,
                          isTrash ? "trash" : "files",
                        );
                        sidebar?.closeSmall();
                      }}
                    >
                      <SlidesIcon name={item.icon} />
                      <span>{item.label}</span>
                    </button>
                  );
                  return isTrash ? (
                    <MediaDrop
                      key={item.id}
                      id="trash"
                      disabled={disabled || view === "trash"}
                    >
                      {button}
                    </MediaDrop>
                  ) : (
                    <div key={item.id}>
                      {destinationDrop(id, button, "", "sidebar")}
                    </div>
                  );
                })}
              </div>
              {!offline && <ServerStorage compact revision={revision} />}
            </aside>
          </Sidebar>
          <main className="media-main">
            <div className="media-page-toolbar">
              {view === "trash" ? (
                <h2>{tr("Trash")}</h2>
              ) : (
                <MediaBreadcrumbs
                  folders={listing.breadcrumbs}
                  navigate={navigate}
                  disabled={busy}
                />
              )}
              <div className="media-page-actions">
                {view === "files" ? (
                  <>
                    <button disabled={disabled} onClick={() => open("new")}>
                      <SlidesIcon name="folder" />
                      {tr("New folder")}
                    </button>
                    <button
                      disabled={disabled}
                      onClick={() => upload.current?.click()}
                    >
                      <SlidesIcon name="upload" />
                      {tr("Upload")}
                    </button>
                  </>
                ) : (
                  <button
                    disabled={
                      disabled || (!trash.items.length && !trash.pending)
                    }
                    onClick={() => open("empty")}
                  >
                    <SlidesIcon name="trash" />
                    {tr("Empty trash")}
                  </button>
                )}
              </div>
              <input
                ref={upload}
                type="file"
                hidden
                multiple
                accept={`image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.svg,video/mp4,video/quicktime,.mov,video/webm,application/pdf,.pdf,${mediaAudioAccept}`}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []).map(
                    (file) => ({ file, path: [] }),
                  );
                  if (files.length)
                    void run(() => uploadBatch(files, [], folder));
                  e.target.value = "";
                }}
              />
            </div>
            <div className="media-selection-toolbar">
              <label className="media-select-all">
                <input
                  type="checkbox"
                  data-square-checkbox
                  aria-label={tr("Select all items")}
                  disabled={disabled || !visible.length}
                  checked={
                    !!visible.length && selection.length === visible.length
                  }
                  onChange={(e) =>
                    setSelected(e.target.checked ? new Set(keys) : new Set())
                  }
                />
                {tr("{v0} selected", { v0: selection.length })}
              </label>
              {selection.length > 0 && (
                <div className="media-row-actions">
                  {view === "files" ? (
                    <>
                      {iconButton(tr("Move selected items"), "move", () =>
                        open("move", selection),
                      )}
                      {!offline &&
                        iconButton(
                          tr("Move selected items to trash"),
                          "trash",
                          () => open("trash", selection),
                        )}
                    </>
                  ) : (
                    <>
                      {iconButton(
                        tr("Restore selected items"),
                        "undo",
                        () => void restore(selection),
                      )}
                      {iconButton(
                        tr("Permanently delete selected items"),
                        "trash",
                        () => open("purge", selection),
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="media-notice">
                {notice}
              </p>
            )}
            {progress && (
              <p role="status" className="media-notice">
                {progress}
              </p>
            )}
            <MediaDrop
              id="current-folder"
              disabled={disabled || view === "trash"}
              internal={false}
              className="media-file-list"
              external={(e) => externalDrop(e, folder)}
            >
              <div
                ref={fileRows}
                className="media-list-drop-area"
                aria-busy={disabled}
              >
                {!loaded ? null : view === "trash" ? (
                  <>
                    {trash.items.map((item) => (
                      <div
                        role="group"
                        aria-label={item.name}
                        className={`media-file-row ${selected.has(mediaKey(item)) ? "media-selected" : ""}`}
                        key={mediaKey(item)}
                      >
                        {selectionCheckbox(item)}
                        <SlidesIcon
                          name={
                            item.kind === "folder"
                              ? "folder"
                              : item.kind === "song"
                                ? "song"
                                : "other"
                          }
                        />
                        <div className="media-file-name">
                          <strong>{item.name}</strong>
                          <small>
                            {kinds[item.kind]}
                            {item.context ? ` · ${item.context}` : ""} ·{" "}
                            {new Date(item.deletedAt).toLocaleDateString(
                              document.documentElement.lang,
                            )}
                          </small>
                        </div>
                        <MediaItemActions
                          name={item.name}
                          disabled={disabled}
                          actions={[
                            {
                              id: "restore",
                              label: tr("Restore"),
                              icon: "undo",
                              showText: true,
                              choose: () => void restore([item]),
                            },
                            {
                              id: "purge",
                              label: tr("Delete permanently"),
                              title: tr("Permanently delete {v0}", {
                                v0: item.name,
                              }),
                              icon: "trash",
                              choose: () => open("purge", [item]),
                            },
                          ]}
                        />
                      </div>
                    ))}
                    {!trash.items.length && (
                      <p className="media-empty">{tr("Trash is empty.")}</p>
                    )}
                    {!!trash.pending && (
                      <p className="media-notice">
                        {tr(
                          "Some files could not be removed from storage. Empty Trash again to retry.",
                        )}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    {visible.map((item) => {
                      const asset =
                        item.kind === "media"
                          ? listing.assets.find((a) => a.id === item.id)
                          : undefined;
                      const row = (
                        <MediaDragRow
                          item={item}
                          disabled={disabled}
                          selected={selected.has(mediaKey(item))}
                          doubleClick={
                            item.kind === "folder"
                              ? () => navigate(item.id)
                              : undefined
                          }
                        >
                          {selectionCheckbox(item)}
                          {asset ? (
                            <MediaThumbnail
                              media={asset}
                              className="media-file-thumbnail"
                            />
                          ) : item.kind === "folder" ? (
                            <button
                              type="button"
                              className="media-folder-icon"
                              disabled={busy}
                              aria-label={tr("Open {v0}", { v0: item.name })}
                              onClick={() => navigate(item.id)}
                            >
                              <SlidesIcon name="folder" />
                            </button>
                          ) : (
                            <SlidesIcon name="video" />
                          )}
                          <div className="media-file-name">
                            {item.kind === "folder" ? (
                              <button
                                className="media-folder-name"
                                disabled={busy}
                                onClick={() => navigate(item.id)}
                              >
                                {item.name}
                              </button>
                            ) : (
                              <strong>{item.name}</strong>
                            )}
                            {asset && (
                              <small>
                                {asset.kind === "video"
                                  ? tr("Video")
                                  : asset.kind === "pdf"
                                    ? tr("PDF")
                                    : asset.kind === "audio"
                                      ? tr("Audio")
                                      : tr("Image")}{" "}
                                · {(asset.bytes / 1024 / 1024).toFixed(1)}{" "}
                                {tr("MB")}
                              </small>
                            )}
                          </div>
                          <MediaItemActions
                            name={item.name}
                            disabled={disabled}
                            actions={[
                              ...(asset && !offline
                                ? [
                                    {
                                      id: "download",
                                      label: tr("Download"),
                                      title: tr("Download {v0}", {
                                        v0: asset.name,
                                      }),
                                      icon: "download",
                                      href: mediaUrl(asset),
                                      download: asset.name,
                                    },
                                  ]
                                : []),
                              {
                                id: "rename",
                                label: tr("Rename"),
                                title: tr("Rename {v0}", { v0: item.name }),
                                icon: "edit",
                                choose: () => open("rename", [item]),
                              },
                              {
                                id: "move",
                                label: tr("Move"),
                                title: tr("Move {v0}", { v0: item.name }),
                                icon: "move",
                                choose: () => open("move", [item]),
                              },
                              {
                                id: "trash",
                                disabled: offline,
                                label: tr("Move to trash"),
                                title: tr("Move {v0} to trash", {
                                  v0: item.name,
                                }),
                                icon: "trash",
                                choose: () => open("trash", [item]),
                              },
                            ]}
                          />
                        </MediaDragRow>
                      );
                      return item.kind === "folder" ? (
                        <div key={mediaKey(item)}>
                          {destinationDrop(item.id, row)}
                        </div>
                      ) : (
                        <div key={mediaKey(item)}>{row}</div>
                      );
                    })}
                    {!visible.length && (
                      <p className="media-empty">
                        {tr(
                          "This folder is empty. Upload an image or video to get started.",
                        )}
                      </p>
                    )}
                  </>
                )}
              </div>
            </MediaDrop>
          </main>
        </div>
        <ModalPresence>
          {dialog && (
            <Modal
              title={
                dialog.kind === "empty"
                  ? tr("Empty trash")
                  : dialog.kind === "purge"
                    ? tr("Delete permanently")
                    : dialog.kind === "new"
                      ? tr("New folder")
                      : dialog.kind === "rename"
                        ? tr("Rename")
                        : dialog.kind === "move"
                          ? tr("Move")
                          : tr("Move to trash")
              }
              close={() => setDialog(null)}
              busy={busy}
              alert={dialog.kind === "empty" || dialog.kind === "purge"}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                {(dialog.kind === "new" || dialog.kind === "rename") && (
                  <label>
                    {tr("Name")}
                    <input
                      autoFocus
                      required
                      maxLength={
                        dialog.kind === "new" ||
                        dialog.items[0]?.kind === "folder"
                          ? 100
                          : 200
                      }
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                )}
                {dialog.kind === "move" && (
                  <label>
                    {tr("Destination folder")}
                    <select
                      autoFocus
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                      disabled={busy}
                    >
                      <option value="">{tr("Media")}</option>
                      {folders
                        .filter((f) =>
                          validMediaDestination(dialog.items, f.id, folders),
                        )
                        .map((f) => ({ ...f, path: pathName(f.id) }))
                        .sort((a, b) => a.path.localeCompare(b.path))
                        .map((f) => (
                          <option value={f.id} key={f.id}>
                            {f.path}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {dialog.kind === "trash" && (
                  <p>
                    {dialog.items.length === 1
                      ? tr("Move {v0} to trash?", { v0: dialog.items[0].name })
                      : tr("Move {v0} selected items to trash?", {
                          v0: dialog.items.length,
                        })}
                  </p>
                )}
                {dialog.kind === "purge" && (
                  <p>
                    {dialog.items.length === 1
                      ? tr("Permanently delete {v0}? This cannot be undone.", {
                          v0: dialog.items[0].name,
                        })
                      : tr(
                          "Permanently delete {v0} selected items? This cannot be undone.",
                          { v0: dialog.items.length },
                        )}
                  </p>
                )}
                {dialog.kind === "empty" && (
                  <p>
                    {tr(
                      "Permanently delete everything in Trash? This cannot be undone.",
                    )}
                  </p>
                )}
                {error && (
                  <p className="error" role="alert">
                    {error}
                  </p>
                )}
                <div className="media-dialog-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => setDialog(null)}
                  >
                    {tr("Cancel")}
                  </button>
                  <button
                    disabled={
                      busy ||
                      ((dialog.kind === "new" || dialog.kind === "rename") &&
                        !name.trim())
                    }
                  >
                    {dialog.kind === "empty"
                      ? tr("Empty trash")
                      : dialog.kind === "purge"
                        ? tr("Delete permanently")
                        : dialog.kind === "move"
                          ? tr("Move")
                          : dialog.kind === "trash"
                            ? tr("Move to trash")
                            : tr("Save")}
                  </button>
                </div>
              </form>
            </Modal>
          )}
        </ModalPresence>
      </div>
      <DragOverlay>
        {dragging.length > 0 && (
          <div className="media-drag-overlay">
            <SlidesIcon name="move" />
            {dragging.length === 1
              ? dragging[0].name
              : tr("{v0} items", { v0: dragging.length })}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

type MediaItemAction = Extract<
  PopoverAction,
  { choose: () => void } | { href: string }
> & {
  icon: string;
  title?: string;
  showText?: boolean;
};

function MediaItemActions({
  name,
  disabled,
  actions,
}: {
  name: string;
  disabled: boolean;
  actions: MediaItemAction[];
}) {
  return (
    <div
      className="media-file-actions"
      {...stopMediaControlDrag}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="media-row-actions">
        {actions.map((action) => {
          const title = action.title ?? action.label;
          const icon = (
            <SlidesIcon
              name={action.icon === "edit" ? "rename" : action.icon}
            />
          );
          return action.href !== undefined ? (
            <a
              key={action.id}
              className="media-icon-button secondary"
              href={action.href}
              download={action.download}
              draggable={false}
              title={title}
              aria-label={title}
            >
              {icon}
            </a>
          ) : (
            <button
              key={action.id}
              type="button"
              className={
                action.showText ? "secondary" : "secondary media-icon-button"
              }
              title={title}
              aria-label={title}
              disabled={disabled}
              onClick={action.choose}
            >
              {icon}
              {action.showText && action.label}
            </button>
          );
        })}
      </div>
      <div className="media-mobile-actions">
        <ActionPopover
          icon="more"
          label={tr("Actions for {v0}", { v0: name })}
          className="media-icon-button media-more-button"
          disabled={disabled}
          actions={actions}
        />
      </div>
    </div>
  );
}

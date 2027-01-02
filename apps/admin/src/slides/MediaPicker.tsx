import { uploadForm } from "../api";
import { UploadPlaceholders, useUploadBatch } from "../UploadProgress";
import { offlinePickerAssets } from "../offline/media-previews";
import { assetSizes } from "../offline/storage";
import { useCurrentUser, useOfflineSession } from "../auth";
import { mediaRequest } from "../offline/catalog";
import { AppIcon } from "../AppIcon";
import {
  ensureServiceFolder,
  serviceMediaPath,
  type ServiceDrop,
} from "./service-media";
import { useContext, useEffectEvent, useLayoutEffect } from "react";
import { PresentationAssets } from "./preparation";
import { mediaThumbnailUrl } from "@church/slides-model";
import { cachedAsset } from "./assets";
import {
  mediaAudioAccept,
  validateMediaUpload,
  type MediaUploadSettings,
} from "../media-upload";
import { t as tr, localizeMessage } from "../i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  mediaUrl,
  type MediaAssetReference,
  type MediaReference,
  type SlideMedia,
} from "@church/slides-model";
import { MediaBreadcrumbs } from "../MediaBreadcrumbs";
import { MediaThumbnail } from "../MediaThumbnail";
import { useSlideMarquee } from "./use-slide-marquee";
import { selectMedia } from "../media-selection";
import { SlidesIcon } from "./SlidesIcon";
import { Modal, ModalPresence } from "./Modal";
import { MediaNameDialog } from "../MediaNameDialog";
import "./media.css";
const imageAccept =
  "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.png,.jpeg,.jpg,.gif,.webp,.svg";
const videoAccept = "video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm";
const mediaAccept = {
  image: imageAccept,
  video: videoAccept,
  audio: mediaAudioAccept,
  visual: [imageAccept, videoAccept].join(","),
  slides: [imageAccept, videoAccept, "application/pdf,.pdf"].join(","),
};
type Folder = { id: string; name: string };
type Asset = MediaAssetReference & {
  name: string;
  bytes: number;
  mime: string;
  previewOnly?: boolean;
};
type Listing = { folders: Folder[]; assets: Asset[]; breadcrumbs: Folder[] };
type PickerProps = {
  cachedMedia?: SlideMedia[];
  toolbar?: ReactNode;
  token: string;
  close: () => void;
} & (
  | {
      kind?: "visual" | "image" | "video";
      multiple?: false;
      choose: (media: MediaReference) => void;
    }
  | {
      kind: "audio";
      multiple?: false;
      choose: (media: Asset & { kind: "audio" }) => void;
    }
  | {
      kind?: never;
      multiple: true;
      drop?: ServiceDrop;
      maxSelection: number;
      choose: (media: SlideMedia[]) => void;
    }
);
export function MediaPicker(props: PickerProps) {
  const { token, close, cachedMedia } = props;
  const account = useCurrentUser();
  const user = account?.id,
    local = useOfflineSession() || !!cachedMedia;
  const prepared = useContext(PresentationAssets);
  const available = [...new Map(cachedMedia?.map((m) => [m.id, m])).values()];
  const kind = props.multiple ? "slides" : (props.kind ?? "visual");
  const [path, setPath] = useState<string[]>([]),
    folder = path.at(-1) ?? null,
    [listing, setListing] = useState<Listing>({
      folders: [],
      assets: [],
      breadcrumbs: [],
    }),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [name, setName] = useState(""),
    [dragging, setDragging] = useState(false),
    [newFolder, setNewFolder] = useState(false),
    [selection, setSelection] = useState<Asset[]>([]),
    uploads = useUploadBatch();
  const drop = props.multiple ? props.drop : undefined;
  const dropPath = drop
    ? serviceMediaPath(drop.service, account?.defaultLanguage ?? "en")
    : undefined;
  function navigate(id: string | null) {
    setPath((current) => {
      if (!id) return [];
      const index = current.indexOf(id);
      return index < 0 ? [...current, id] : current.slice(0, index + 1);
    });
    setNewFolder(false);
  }
  const backInsidePicker = useEffectEvent(() => {
    if (busy) return true;
    if (newFolder) {
      setNewFolder(false);
      setError("");
      return true;
    }
    if (folder) {
      setPath((current) => current.slice(0, -1));
      return true;
    }
    close();
    return false;
  });
  const directDrop = !!drop;
  useLayoutEffect(() => {
    if (directDrop) return;
    // Keep just one entry so choosing a file or closing with X clears
    // the entire picker, even after browsing several folders.
    const push = () =>
      history.pushState({ ...history.state, mediaPicker: true }, "");
    let active = true;
    // Skip the throwaway mount in React Strict Mode.
    queueMicrotask(() => {
      if (active && !history.state?.mediaPicker) push();
    });
    function pop(event: PopStateEvent) {
      if (!active) return;
      event.stopImmediatePropagation();
      if (backInsidePicker()) push();
      else active = false;
    }
    window.addEventListener("popstate", pop, true);
    return () => {
      window.removeEventListener("popstate", pop, true);
      if (active && history.state?.mediaPicker) history.back();
      active = false;
    };
  }, [directDrop]);
  const started = useRef(false);
  const selected = new Set(selection.map((a) => a.id));
  const anchor = useRef<string | null>(null);
  const requestId = useRef(0),
    upload = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = upload.current;
    if (!input) return;
    const cancel = (event: Event) => event.stopPropagation();
    input.addEventListener("cancel", cancel);
    return () => input.removeEventListener("cancel", cancel);
  }, []);
  async function request(path: string, options: RequestInit = {}) {
    if (local && user)
      return mediaRequest<Listing & MediaUploadSettings>(
        user,
        "/media" + path,
        options.method,
        typeof options.body === "string"
          ? JSON.parse(options.body)
          : options.body,
        options.signal ?? undefined,
      );
    const response = await fetch("/api/media" + path, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.message ?? tr("Media could not be loaded."));
    }
    return response.json();
  }
  async function load() {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    if (!props.multiple) setSelection([]);
    anchor.current = null;
    try {
      const next = await request(
        `?kind=${kind}${folder ? `&folderId=${folder}` : ""}`,
      );
      if (local) {
        const urls = new Set((await assetSizes()).map((a) => a.url));
        next.assets = offlinePickerAssets(
          next.assets,
          urls,
          (url) => !!prepared?.ready.has(url),
        );
      }
      if (requestId.current === id) setListing(next);
    } catch (e) {
      if (requestId.current === id) {
        setError((e as Error).message);
        setListing({ folders: [], assets: [], breadcrumbs: [] });
      }
    } finally {
      if (requestId.current === id) setLoading(false);
    }
  }
  useEffect(() => {
    if (drop) {
      if (!started.current) {
        started.current = true;
        void uploadFiles(drop.files, dropPath);
      }
      return;
    }
    void load();
    return () => {
      requestId.current++;
    };
  }, [folder, kind, local, user]);
  async function createFolder() {
    setBusy(true);
    setError("");
    try {
      await request("/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, parentId: folder }),
      });
      setName("");
      setNewFolder(false);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function uploadFiles(
    files: FileList | File[] | null,
    target?: string[],
  ) {
    if (!files?.length) return;
    setBusy(true);
    setError("");
    try {
      const batch = Array.from(files);
      const runFile = uploads.begin(batch);
      const accepted = mediaAccept[kind].split(",");
      if (
        batch.some(
          (file) =>
            !file.size ||
            !accepted.some((type) =>
              type.startsWith(".")
                ? file.name.toLowerCase().endsWith(type)
                : file.type === type,
            ),
        )
      )
        throw new Error(tr("Unsupported file type"));
      if (target && props.multiple) {
        if (batch.length > props.maxSelection)
          throw new Error(
            tr("Select up to {v0} files to fit in this service item.", {
              v0: props.maxSelection,
            }),
          );
      }
      const { mediaUploadLimitMb }: MediaUploadSettings =
        await request("/upload-limit");
      validateMediaUpload(batch, mediaUploadLimitMb);
      const destination = target
        ? await ensureServiceFolder(
            target,
            async (parent) =>
              (
                await request(
                  "?kind=slides" + (parent ? "&folderId=" + parent : ""),
                )
              ).folders,
            (name, parentId) =>
              request("/folders", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, parentId }),
              }),
          )
        : folder;
      const added: Asset[] = [];
      for (const [i, file] of batch.entries()) {
        await runFile(i, async (report, signal) => {
          const data = new FormData();
          data.append("file", file);
          const path =
            "/assets" + (destination ? "?folderId=" + destination : "");
          const asset: Asset = local
            ? await request(path, { method: "POST", body: data, signal })
            : await uploadForm<Asset>(
                "/media" + path,
                data,
                report,
                token || undefined,
                signal,
              );
          if (target && asset.kind === "audio")
            throw new Error(tr("Unsupported file type"));
          added.push(asset);
        });
      }
      if (!added.length) {
        if (target) close();
        return;
      }
      if (target) await confirm(added);
      else {
        await load();
        if (props.multiple) {
          setSelection((current) => [...current, ...added]);
        }
      }
    } catch (e) {
      setError(localizeMessage((e as Error).message));
    } finally {
      setBusy(false);
      uploads.clear();
      if (upload.current) upload.current.value = "";
    }
  }
  const existing: Asset[] =
    cachedMedia && !folder
      ? available.flatMap((m, i) => {
          const asset = prepared?.ready.get(mediaUrl(m));
          if (!asset?.stored && !asset?.pdfData && !asset?.localSource)
            return [];
          if (
            kind !== "slides" &&
            kind !== m.kind &&
            !(kind === "visual" && m.kind !== "pdf")
          )
            return [];
          return [
            {
              ...m,
              name:
                (m.kind === "image"
                  ? tr("Image")
                  : m.kind === "video"
                    ? tr("Video")
                    : tr("PDF")) +
                " " +
                (i + 1),
              bytes: 0,
              mime: "",
            },
          ];
        })
      : [];
  const assets = [
    ...listing.assets,
    ...existing.filter((a) => !listing.assets.some((row) => row.id === a.id)),
  ];
  const selectable = assets.filter((asset) => !asset.previewOnly);
  const assetIds = selectable.map(({ id }) => id);
  const overLimit = props.multiple && selection.length > props.maxSelection;
  const canConfirm = selection.length > 0 && !overLimit && !busy && !loading;
  const browser = useRef<HTMLDivElement>(null);
  function clearSelection() {
    anchor.current = null;
    setSelection([]);
  }
  const marquee = useSlideMarquee(
    [...selected],
    (ids) => {
      const byId = new Map(
        [...selection, ...assets].map((asset) => [asset.id, asset]),
      );
      setSelection(ids.map((id) => byId.get(id)!));
      anchor.current = ids.at(-1) ?? null;
    },
    clearSelection,
    "media",
  );
  function select(id: string, shift: boolean) {
    const extend = !!props.multiple && shift;
    const next = selectMedia(
      assetIds,
      selected,
      id,
      anchor.current,
      extend,
      !!props.multiple,
    );
    const byId = new Map([...selection, ...assets].map((a) => [a.id, a]));
    setSelection(Array.from(next, (key) => byId.get(key)!));
    if (!extend || !anchor.current) anchor.current = id;
  }
  async function confirm(chosen = selection) {
    if (!chosen.length) return;
    if (!props.multiple) {
      const asset = chosen[0];
      if (props.kind === "audio") {
        if (asset.kind === "audio") props.choose({ ...asset, kind: "audio" });
      } else if (asset.kind === "image" || asset.kind === "video") {
        props.choose({ id: asset.id, kind: asset.kind });
      }
      return;
    }
    setBusy(true);
    setError("");
    const additions: SlideMedia[] = [];
    try {
      for (const { id, kind, name } of chosen) {
        if (kind === "pdf") {
          let pages: number;
          try {
            const { withSlidePdf } = await import("./pdf-slide");
            const url = mediaUrl({ id });
            const source = local
              ? (prepared?.ready.get(url)?.pdfData ?? (await cachedAsset(url)))
              : url;
            if (!source) throw new Error();
            pages = await withSlidePdf(source, (pdf) => pdf.numPages);
          } catch {
            throw new Error(
              tr(
                "Could not read {v0}. Choose a valid PDF without a password.",
                { v0: name },
              ),
            );
          }
          if (additions.length + pages > props.maxSelection)
            throw new Error(
              tr(
                "This service item can fit {v0} more slides. Select fewer files or a shorter PDF.",
                { v0: props.maxSelection },
              ),
            );
          for (let page = 1; page <= pages; page++)
            additions.push({ id, kind, page });
        } else if (kind !== "audio") additions.push({ id, kind });
        if (additions.length > props.maxSelection)
          throw new Error(
            tr(
              "This service item can fit {v0} more slides. Select fewer files or a shorter PDF.",
              { v0: props.maxSelection },
            ),
          );
      }
      props.choose(additions);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function thumbnail(asset: Asset) {
    return (
      <MediaThumbnail
        media={asset}
        preview={
          local
            ? (prepared?.ready.get(
                asset.kind === "video"
                  ? mediaThumbnailUrl(asset)
                  : mediaUrl(asset),
              )?.source ?? null)
            : undefined
        }
      />
    );
  }
  if (drop && dropPath) {
    if (error)
      return (
        <Modal title={tr("Add media")} close={close}>
          <p className="media-destination">{dropPath.join(" / ")}</p>
          <p role="alert">{error}</p>
        </Modal>
      );
    return (
      <UploadPlaceholders
        layout="slide"
        batch={
          uploads.batch ?? { names: drop.files.map((f) => f.name), index: 0 }
        }
      />
    );
  }
  return (
    <>
      <Modal
        className="gallery-picker"
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            newFolder ||
            (event.target instanceof HTMLElement &&
              (event.target.isContentEditable ||
                event.target.closest(
                  "input, textarea, select, [role=textbox]",
                )))
          )
            return;
          if (
            event.key === "Enter" &&
            props.multiple &&
            selection.length &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            !(
              event.target instanceof Element &&
              event.target.closest("button:not(.media-asset), a")
            )
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (canConfirm && !event.repeat && !marquee.active.current)
              void confirm();
          } else if (event.key === "Escape") {
            // Let the dialog handle a fresh Escape once nothing is selected.
            if (!selection.length && !event.repeat) return;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat && !busy) clearSelection();
          } else if (
            props.multiple &&
            (event.ctrlKey || event.metaKey) &&
            !event.altKey &&
            !event.shiftKey &&
            event.key.toLowerCase() === "a"
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (busy || loading || event.repeat || marquee.active.current)
              return;
            browser.current?.focus({ preventScroll: true });
            setSelection(selectable);
            anchor.current = assetIds.at(-1) ?? null;
          }
        }}
        fileDrop={{
          onDragOver(event) {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            const allowed = !busy && !loading && !newFolder;
            event.dataTransfer.dropEffect = allowed ? "copy" : "none";
            setDragging(allowed);
          },
          onDragLeave(event) {
            if (!(
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            ))
              setDragging(false);
          },
          onDrop(event) {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            setDragging(false);
            if (!busy && !loading && !newFolder)
              void uploadFiles(event.dataTransfer.files);
          },
        }}
        title={
          props.kind === "audio"
            ? tr("Choose audio track")
            : props.multiple
              ? tr("Add media")
              : tr("Choose image or video")
        }
        close={close}
        busy={busy}
        headingActions={
          <div className="gallery-tools">
            <button
              disabled={busy || loading}
              title={tr("New folder")}
              aria-label={tr("New folder")}
              aria-haspopup="dialog"
              onClick={() => {
                setName("");
                setError("");
                setNewFolder(true);
              }}
            >
              <AppIcon name="folder" />
              <AppIcon name="add" />
            </button>
            <button
              disabled={busy || loading}
              aria-label={tr("Upload")}
              onClick={() => upload.current?.click()}
            >
              <AppIcon name="upload" />
              <span>{tr("Upload")}</span>
            </button>
          </div>
        }
      >
        {dragging && (
          <div className="editor-file-drop">
            <AppIcon name="upload" />
            {tr("Drop files here")}
          </div>
        )}
        {props.toolbar}
        <div className="media-toolbar">
          <MediaBreadcrumbs
            folders={listing.breadcrumbs}
            navigate={navigate}
            disabled={busy}
          />
          <input
            ref={upload}
            type="file"
            hidden
            multiple
            accept={mediaAccept[kind]}
            onChange={(e) => void uploadFiles(e.target.files)}
          />
        </div>
        {error && !newFolder && (
          <p role="alert">
            {error}{" "}
            {!selection.length && (
              <button disabled={busy} onClick={() => void load()}>
                {tr("Try again")}
              </button>
            )}
          </p>
        )}
        <div
          ref={browser}
          className="media-browser"
          tabIndex={-1}
          onPointerDown={(event) => {
            marquee.dragged.current = false;
            if (props.multiple && !busy && !loading) marquee.start(event);
          }}
          onClick={(event) => {
            if (
              !marquee.dragged.current &&
              !busy &&
              !loading &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.shiftKey &&
              event.target instanceof Element &&
              !event.target.closest("button")
            )
              clearSelection();
          }}
          aria-busy={loading || busy}
          key={listing.breadcrumbs.at(-1)?.id ?? "root"}
        >
          <div
            className="slide-marquee"
            ref={marquee.overlay}
            aria-hidden="true"
          />
          {/* Keep the previous tiles visible until the next folder is ready. */}
          <div className="gallery-grid" inert={loading}>
            <UploadPlaceholders layout="gallery" batch={uploads.batch} />
            {listing.folders.map((f) => (
              <button
                key={f.id}
                className="gallery-folder"
                title={f.name}
                disabled={busy}
                onClick={() => navigate(f.id)}
              >
                <span className="gallery-art">
                  <SlidesIcon name="folder" />
                </span>
                <span className="gallery-name">{f.name}</span>
              </button>
            ))}
            {assets.map((asset) => {
              const checked = selected.has(asset.id);
              return (
                <button
                  key={asset.id}
                  title={asset.name}
                  className="media-asset"
                  data-media-id={asset.id}
                  aria-pressed={checked}
                  disabled={busy || asset.previewOnly}
                  onClick={(event) => {
                    if (
                      event.detail === 0 ||
                      (event.detail < 2 && !marquee.dragged.current)
                    )
                      select(asset.id, event.shiftKey);
                  }}
                  onDoubleClick={() => {
                    if (
                      !marquee.dragged.current &&
                      !busy &&
                      !loading &&
                      !asset.previewOnly
                    )
                      void confirm(
                        props.multiple
                          ? selected.has(asset.id)
                            ? selection
                            : [...selection, asset]
                          : [asset],
                      );
                  }}
                >
                  <span className="gallery-art">
                    {thumbnail(asset)}
                    {checked && (
                      <span className="gallery-check" aria-hidden="true">
                        <AppIcon name="check" />
                      </span>
                    )}
                    {asset.previewOnly && (
                      <span className="gallery-kind">{tr("Preview only")}</span>
                    )}
                  </span>
                  <span className="gallery-name">{asset.name}</span>
                </button>
              );
            })}
          </div>
          {!loading &&
            !error &&
            !uploads.batch &&
            !listing.folders.length &&
            !assets.length && <p>{tr("This folder has no matching media.")}</p>}
        </div>
        {props.multiple && overLimit && (
          <p className="media-help" role="status">
            {tr("Select up to {v0} files to fit in this service item.", {
              v0: props.maxSelection,
            })}
          </p>
        )}
        <div className="media-actions">
          <small aria-live="polite">
            {tr("{v0} selected", { v0: selection.length })}
          </small>
          <button onClick={close} disabled={busy}>
            {tr("Cancel")}
          </button>
          <button disabled={!canConfirm} onClick={() => void confirm()}>
            {props.multiple
              ? selection.some(({ kind }) => kind === "pdf")
                ? tr("Add selected media")
                : selection.length > 1
                  ? tr("Add {v0} slides", { v0: selection.length })
                  : tr("Add slide")
              : tr(
                  props.kind === "audio"
                    ? "Use selected track"
                    : "Use selected media",
                )}
          </button>
        </div>
      </Modal>
      <ModalPresence>
        {newFolder && (
          <MediaNameDialog
            name={name}
            setName={setName}
            busy={busy}
            error={error}
            close={() => {
              setNewFolder(false);
              setError("");
            }}
            submit={createFolder}
          />
        )}
      </ModalPresence>
    </>
  );
}

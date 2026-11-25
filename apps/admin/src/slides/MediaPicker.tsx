import { t as tr, localizeMessage } from "../i18n";
import { useEffect, useRef, useState } from "react";
import {
  mediaUrl,
  type MediaAssetReference,
  type MediaReference,
  type SlideMedia,
} from "@church/slides-model";
import { MediaBreadcrumbs } from "../MediaBreadcrumbs";
import { MediaThumbnail } from "../MediaThumbnail";
import { selectMedia } from "../media-selection";
import { SlidesIcon } from "./SlidesIcon";
import { Modal } from "./Modal";
import "./media.css";
type Folder = { id: string; name: string };
type Asset = MediaAssetReference & {
  name: string;
  bytes: number;
  mime: string;
};
type Listing = { folders: Folder[]; assets: Asset[]; breadcrumbs: Folder[] };
type PickerProps = {
  kind?: "visual" | "image" | "video";
  token: string;
  close: () => void;
} & (
  | { multiple?: false; choose: (media: MediaReference) => void }
  | {
      multiple: true;
      maxSelection: number;
      choose: (media: SlideMedia[]) => void;
    }
);
export function MediaPicker(props: PickerProps) {
  const { token, close } = props;
  const kind = props.multiple ? "all" : (props.kind ?? "visual");
  const [folder, setFolder] = useState<string | null>(null),
    [listing, setListing] = useState<Listing>({
      folders: [],
      assets: [],
      breadcrumbs: [],
    }),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [name, setName] = useState(""),
    [newFolder, setNewFolder] = useState(false),
    [selected, setSelected] = useState(() => new Set<string>());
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
    setSelected(new Set());
    anchor.current = null;
    try {
      const next = await request(
        `?kind=${kind}${folder ? `&folderId=${folder}` : ""}`,
      );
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
    void load();
    return () => {
      requestId.current++;
    };
  }, [folder, kind]);
  async function createFolder(e: React.FormEvent) {
    e.preventDefault();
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
  async function uploadFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError("");
    try {
      for (const file of Array.from(files)) {
        if (file.size > 100 * 1024 * 1024)
          throw new Error(tr("{v0} is larger than 100 MB.", { v0: file.name }));
        if (
          (file.type === "image/svg+xml" || /\.svg$/i.test(file.name)) &&
          file.size > 5 * 1024 * 1024
        )
          throw new Error(
            tr("{v0} is larger than the 5 MB SVG limit.", { v0: file.name }),
          );
        const data = new FormData();
        data.append("file", file);
        await request(`/assets${folder ? `?folderId=${folder}` : ""}`, {
          method: "POST",
          body: data,
        });
      }
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (upload.current) upload.current.value = "";
    }
  }
  const assetIds = listing.assets.map(({ id }) => id);
  const selection = listing.assets.filter(({ id }) => selected.has(id));
  const overLimit = props.multiple && selection.length > props.maxSelection;
  function select(id: string, shift: boolean) {
    const extend = Boolean(props.multiple && shift);
    const from = anchor.current;
    setSelected((current) =>
      selectMedia(assetIds, current, id, from, extend, Boolean(props.multiple)),
    );
    if (!extend || !from) anchor.current = id;
  }
  async function confirm(clicked?: Asset) {
    if (busy || loading) return;
    const chosen = clicked
      ? listing.assets.filter(
          ({ id }) => id === clicked.id || (props.multiple && selected.has(id)),
        )
      : selection;
    if (!chosen.length) return;
    if (!props.multiple) {
      const { id, kind } = chosen[0];
      if (kind !== "pdf") props.choose({ id, kind });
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
            pages = await withSlidePdf(mediaUrl({ id }), (pdf) => pdf.numPages);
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
        } else additions.push({ id, kind });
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
  return (
    <Modal
      title={
        props.multiple
          ? tr("Choose images, videos or PDFs")
          : tr("Choose image or video")
      }
      close={close}
      busy={busy}
    >
      <div className="media-toolbar">
        <MediaBreadcrumbs
          folders={listing.breadcrumbs}
          navigate={setFolder}
          disabled={busy}
        />
        <button
          disabled={busy || loading}
          onClick={() => setNewFolder((v) => !v)}
        >
          {tr("New folder")}
        </button>
        <button
          disabled={busy || loading}
          onClick={() => upload.current?.click()}
        >
          {busy ? tr("Working…") : tr("Upload")}
        </button>
        <input
          ref={upload}
          type="file"
          hidden
          multiple
          accept={
            kind === "all"
              ? "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.svg,video/mp4,video/webm,application/pdf,.pdf"
              : kind === "image"
                ? "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.svg"
                : kind === "video"
                  ? "video/mp4,video/webm"
                  : "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.svg,video/mp4,video/webm"
          }
          onChange={(e) => void uploadFiles(e.target.files)}
        />
      </div>
      {newFolder && (
        <form className="media-new-folder" onSubmit={createFolder}>
          <label>
            {tr("Folder name")}
            <input
              autoFocus
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
            />
          </label>
          <button disabled={busy || !name.trim()}>{tr("Create folder")}</button>
        </form>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          {!selection.length && (
            <button disabled={busy} onClick={() => void load()}>
              {tr("Try again")}
            </button>
          )}
        </p>
      )}
      <div className="media-browser" aria-busy={loading || busy}>
        {loading ? (
          <p>{tr("Loading media…")}</p>
        ) : (
          <>
            {listing.folders.map((f) => (
              <button
                className="media-folder"
                key={f.id}
                disabled={busy}
                onClick={() => {
                  setFolder(f.id);
                  setNewFolder(false);
                }}
              >
                <SlidesIcon name="folder" />
                <strong>{f.name}</strong>
              </button>
            ))}
            {listing.assets.map((asset) => (
              <button
                key={asset.id}
                className={`media-asset ${selected.has(asset.id) ? "selected" : ""}`}
                aria-pressed={selected.has(asset.id)}
                disabled={busy}
                onClick={(event) => {
                  if (event.detail < 2) select(asset.id, event.shiftKey);
                }}
                onDoubleClick={() => void confirm(asset)}
              >
                <MediaThumbnail media={asset} />
                <strong>{asset.name}</strong>
                <small>
                  {asset.kind === "video"
                    ? tr("Video")
                    : asset.kind === "pdf"
                      ? tr("PDF")
                      : tr("Image")}{" "}
                  · {(asset.bytes / 1024 / 1024).toFixed(1)} {tr("MB")}
                </small>
              </button>
            ))}
            {!listing.folders.length && !listing.assets.length && (
              <p>{tr("This folder has no matching media.")}</p>
            )}
          </>
        )}
      </div>
      <p className="media-help">
        {props.multiple
          ? tr(
              "PNG, JPEG, GIF, WebP, SVG, MP4, WebM or PDF · SVG up to 5 MB; other files up to 100 MB",
            )
          : tr(
              "PNG, JPEG, GIF, WebP, SVG, MP4 or WebM · SVG up to 5 MB; other files up to 100 MB",
            )}
      </p>
      {props.multiple && overLimit && (
        <p className="media-help" role="status">
          {tr("Select up to {v0} files to fit in this service item.", {
            v0: props.maxSelection,
          })}
        </p>
      )}
      <div className="media-actions">
        <button onClick={close} disabled={busy}>
          {tr("Cancel")}
        </button>
        <button
          disabled={!selection.length || overLimit || busy || loading}
          onClick={() => void confirm()}
        >
          {props.multiple
            ? selection.some(({ kind }) => kind === "pdf")
              ? tr("Add selected media")
              : selection.length > 1
                ? tr("Add {v0} slides", { v0: selection.length })
                : tr("Add slide")
            : tr("Use selected media")}
        </button>
      </div>
    </Modal>
  );
}

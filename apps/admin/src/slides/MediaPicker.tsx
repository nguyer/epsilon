import { t as tr, localizeMessage } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { mediaUrl, type MediaReference } from "@church/slides-model";
import { SlidesIcon } from "./SlidesIcon";
import { Modal } from "./Modal";
import "./media.css";
type Folder = { id: string; name: string };
type Asset = MediaReference & { name: string; bytes: number; mime: string };
type Listing = { folders: Folder[]; assets: Asset[]; breadcrumbs: Folder[] };
export function MediaPicker({
  token,
  choose,
  close,
  kind = "visual",
}: {
  kind?: "visual" | "image" | "video";
  token: string;
  choose: (media: MediaReference) => void;
  close: () => void;
}) {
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
    [selected, setSelected] = useState<Asset | null>(null);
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
    setSelected(null);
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
  return (
    <Modal title={tr("Choose image or video")} close={close} busy={busy}>
      <div className="media-toolbar">
        <nav aria-label={tr("Media folders")}>
          <button disabled={busy} onClick={() => setFolder(null)}>
            {tr("Media")}
          </button>
          {listing.breadcrumbs.map((f) => (
            <button key={f.id} disabled={busy} onClick={() => setFolder(f.id)}>
              {" "}
              / {f.name}
            </button>
          ))}
        </nav>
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
            kind === "image"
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
          <button disabled={busy} onClick={() => void load()}>
            {tr("Try again")}
          </button>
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
                className={`media-asset ${selected?.id === asset.id ? "selected" : ""}`}
                aria-pressed={selected?.id === asset.id}
                disabled={busy}
                onClick={() => setSelected(asset)}
              >
                {asset.kind === "image" ? (
                  <img src={mediaUrl(asset)} alt="" loading="lazy" />
                ) : (
                  <video
                    src={mediaUrl(asset)}
                    muted
                    playsInline
                    preload="metadata"
                  />
                )}
                <strong>{asset.name}</strong>
                <small>
                  {asset.kind === "video" ? tr("Video") : tr("Image")} ·{" "}
                  {(asset.bytes / 1024 / 1024).toFixed(1)} {tr("MB")}
                </small>
              </button>
            ))}
            {!listing.folders.length && !listing.assets.length && (
              <p>
                {tr(
                  "This folder is empty. Upload an image or video to get started.",
                )}
              </p>
            )}
          </>
        )}
      </div>
      <p className="media-help">
        {tr(
          "PNG, JPEG, GIF, WebP, SVG, MP4 or WebM · SVG up to 5 MB; other files up to 100 MB",
        )}
      </p>
      <div className="media-actions">
        <button onClick={close} disabled={busy}>
          {tr("Cancel")}
        </button>
        <button
          disabled={!selected || busy || loading}
          onClick={() =>
            selected && choose({ id: selected.id, kind: selected.kind })
          }
        >
          {tr("Use selected media")}
        </button>
      </div>
    </Modal>
  );
}

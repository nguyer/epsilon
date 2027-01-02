import { UploadBar } from "./UploadProgress";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  keys,
  musicalKeyLabel,
  selectableKeys,
  musicalKeyInput,
  type Arrangement,
  type MusicalKey,
  type Resource,
} from "@church/music-model";
import { TagEditor, type ChangeLibraryTag } from "./TagEditor";
import { ActionPopover } from "./SidebarItemMenu";
import { t as tr } from "./i18n";
import { ResourceList, type ResourceAction } from "./ResourceList";
import type { UploadProgress } from "./resource-uploads";
import { WorkspaceTabs } from "./WorkspaceNavigation";

type UploadTarget = {
  kind: Resource["kind"];
  musicalKey: MusicalKey;
};
export type UploadArrangementResources = (
  files: File[],
  target: UploadTarget,
  progress: (value: UploadProgress) => void,
) => Promise<File[]>;

const types = [
  { id: "pdf", label: "PDFs" },
  { id: "practice", label: "Tracks" },
  { id: "stem", label: "Multitrack stems" },
] as const;

export function ArrangementResources({
  arrangement,
  onKeyChange,
  busy,
  action,
  upload,
  changeTag,
  renderStemSettings,
  pad = false,
}: {
  arrangement: Pick<
    Arrangement,
    "id" | "musicalKey" | "resources" | "trashedResources" | "keyTags"
  >;
  onKeyChange?: (key: MusicalKey) => void;
  pad?: boolean;
  busy: boolean;
  action?: ResourceAction;
  upload?: UploadArrangementResources;
  changeTag?: ChangeLibraryTag;
  renderStemSettings?: (key: MusicalKey) => ReactNode;
}) {
  const [initial] = useState(() => {
    const params = new URLSearchParams(location.search);
    if (!upload || params.get(pad ? "pad" : "arrangement") !== arrangement.id)
      return;
    const key = musicalKeyInput.safeParse(params.get("uploadKey"));
    const kind = types.find((type) => type.id === params.get("uploadKind"))?.id;
    if (key.success && kind && (!pad || kind === "stem"))
      return { key: key.data, kind };
  });
  const [selected, setSelected] = useState<MusicalKey | undefined>(
    initial?.key,
  );
  const [newKey, setNewKey] = useState<MusicalKey | undefined>(initial?.key);
  const [kind, setKind] = useState<Resource["kind"]>(
    initial?.kind ?? (pad ? "stem" : "pdf"),
  );
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (initial)
      section.current
        ?.querySelector(".resource-drop")
        ?.scrollIntoView?.({ block: "center" });
  }, [initial]);
  const used = new Set(
    arrangement.resources.map(
      (file) => file.musicalKey ?? arrangement.musicalKey,
    ),
  );
  for (const key of keys) if (arrangement.keyTags?.[key]?.length) used.add(key);
  if (newKey) used.add(newKey);
  if (!used.size && !pad) used.add(arrangement.musicalKey);
  const visibleKeys = keys.filter((key) => used.has(key));
  const musicalKey =
    selected && used.has(selected)
      ? selected
      : used.has(arrangement.musicalKey)
        ? arrangement.musicalKey
        : visibleKeys[0];
  useEffect(() => {
    if (musicalKey) onKeyChange?.(musicalKey);
  }, [musicalKey, onKeyChange]);
  const usedLabels = new Set([...used].map(musicalKeyLabel));
  const unusedKeys = selectableKeys.filter(
    (key) => key !== "G#" && !usedLabels.has(key),
  );
  const visible = arrangement.resources.filter(
    (file) =>
      file.kind === kind &&
      (file.musicalKey ?? arrangement.musicalKey) === musicalKey,
  );
  return (
    <section ref={section} className="arrangement-resources">
      <h4 className="resource-section-heading">{tr("Keys (tonalities)")}</h4>
      <div className="keyed-resources">
        <div className="arrangement-tabs resource-key-tabs">
          <WorkspaceTabs
            items={visibleKeys.map((key) => ({
              id: key,
              label: musicalKeyLabel(key),
            }))}
            value={musicalKey ?? ""}
            choose={(key) => setSelected(musicalKeyInput.parse(key))}
            disabled={busy}
            label={tr("Resource keys")}
          />
          {upload && unusedKeys.length > 0 && (
            <ActionPopover
              icon="add"
              label={tr("Add key")}
              className="arrangement-add"
              disabled={busy}
              actions={unusedKeys.map((key) => ({
                id: key,
                label: key,
                choose: () => {
                  setNewKey(key);
                  setSelected(key);
                },
              }))}
            />
          )}
        </div>
        <div className="keyed-resources-body">
          {!pad && musicalKey && (
            <div className="resource-key-tags">
              <TagEditor
                key={musicalKey}
                tags={arrangement.keyTags?.[musicalKey]}
                label={tr("Add tag for key {v0}", {
                  v0: musicalKeyLabel(musicalKey),
                })}
                target={{ arrangementId: arrangement.id, musicalKey }}
                disabled={busy}
                change={changeTag}
              />
            </div>
          )}
          {(!pad || musicalKey) && (
            <h4 className="resource-section-heading">
              {tr(pad ? "Pad parts" : "Resources")}
            </h4>
          )}
          <div className={pad ? undefined : "resource-type-panel"}>
            {!pad && (
              <div className="arrangement-tabs">
                <WorkspaceTabs
                  items={types.map(({ id, label }) => ({
                    id,
                    label: tr(label),
                  }))}
                  value={kind}
                  choose={(id) => {
                    const type = types.find((type) => type.id === id);
                    if (type) setKind(type.id);
                  }}
                  disabled={busy}
                  label={tr("Resource type")}
                />
              </div>
            )}
            <div className={pad ? undefined : "resource-type-body"}>
              {upload && pad && !musicalKey && (
                <p>{tr("Add a key to upload pad parts.")}</p>
              )}
              {!pad &&
                kind === "stem" &&
                musicalKey &&
                renderStemSettings?.(musicalKey)}
              {upload && musicalKey && (
                <ResourceUpload
                  key={[musicalKey, kind].join(":")}
                  musicalKey={musicalKey}
                  kind={kind}
                  busy={busy}
                  upload={upload}
                />
              )}
              {action ? (
                <ResourceList
                  resources={visible}
                  trashed={arrangement.trashedResources ?? []}
                  assignPart={!pad}
                  busy={busy}
                  action={action}
                />
              ) : (
                visible.map((resource) => (
                  <span key={resource.id} className="resource">
                    {resource.name}
                    {resource.local && " · " + tr("Pending upload")}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function ResourceUpload({
  musicalKey,
  kind,
  busy,
  upload,
}: {
  musicalKey: MusicalKey;
  kind: Resource["kind"];
  busy: boolean;
  upload: UploadArrangementResources;
}) {
  const [failed, setFailed] = useState<File[]>([]);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const uploading = useRef(false);

  async function startUpload(files: File[]) {
    if (busy || uploading.current || !files.length) return;
    uploading.current = true;
    setProgress({ index: 1, total: files.length, name: files[0].name });
    setFailed([]);
    setError("");
    try {
      setFailed(await upload(files, { kind, musicalKey }, setProgress));
    } catch (error) {
      setError(error instanceof Error ? error.message : tr("Upload failed."));
    } finally {
      uploading.current = false;
      setProgress(null);
    }
  }

  return (
    <div
      className="resource-drop"
      data-dragging={dragging}
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        dragDepth.current++;
        if (!busy && !uploading.current) setDragging(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect =
          busy || uploading.current ? "none" : "copy";
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        void startUpload(Array.from(event.dataTransfer.files));
      }}
    >
      {progress ? (
        <UploadBar
          name={tr("Uploading {v0} ({v1}/{v2})", {
            v0: progress.name,
            v1: progress.index,
            v2: progress.total,
          })}
          percent={progress.percent}
        />
      ) : (
        <>
          <span>
            {kind === "stem"
              ? tr("Drop audio files or a ZIP of stems here")
              : tr("Drop files here")}
          </span>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {tr("Choose files")}
          </button>
          {!!failed.length && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void startUpload(failed)}
            >
              {tr("Retry")}
            </button>
          )}
          {error && <span role="alert">{error}</span>}
        </>
      )}
      <input
        ref={input}
        type="file"
        hidden
        multiple
        disabled={busy || !!progress}
        accept={
          // Mixed extension filters can exclude ZIPs from Android file providers.
          kind === "stem"
            ? undefined
            : kind === "pdf"
              ? ".pdf"
              : ".wav,.mp3,.flac,.m4a,.ogg,.oga"
        }
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void startUpload(files);
        }}
      />
    </div>
  );
}

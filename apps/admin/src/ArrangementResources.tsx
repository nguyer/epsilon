import { useRef, useState } from "react";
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
import { AppIcon } from "./AppIcon";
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
  busy,
  action,
  upload,
  changeTag,
  pad = false,
}: {
  arrangement: Pick<
    Arrangement,
    "id" | "musicalKey" | "resources" | "trashedResources" | "keyTags"
  >;
  pad?: boolean;
  busy: boolean;
  action?: ResourceAction;
  upload?: UploadArrangementResources;
  changeTag?: ChangeLibraryTag;
}) {
  const [selected, setSelected] = useState<MusicalKey>();
  const [newKey, setNewKey] = useState<MusicalKey>();
  const [addingKey, setAddingKey] = useState(false);
  const [kind, setKind] = useState<Resource["kind"]>(pad ? "stem" : "pdf");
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
  const usedLabels = new Set([...used].map(musicalKeyLabel));
  const unusedKeys = selectableKeys.filter((key) => !usedLabels.has(key));
  const visible = arrangement.resources.filter(
    (file) =>
      file.kind === kind &&
      (file.musicalKey ?? arrangement.musicalKey) === musicalKey,
  );
  return (
    <section className="resources arrangement-resources">
      <h4>{tr("Keys (tonalities)")}</h4>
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
          <button
            type="button"
            className="secondary arrangement-add"
            title={tr("Add key")}
            aria-label={tr("Add key")}
            aria-expanded={addingKey}
            data-no-press-feedback
            disabled={busy}
            onClick={() => setAddingKey((open) => !open)}
          >
            <AppIcon name="add" />
          </button>
        )}
      </div>
      {addingKey && (
        <label className="resource-new-key">
          {tr("Resource key")}
          <select
            value=""
            disabled={busy}
            onChange={(event) => {
              const key = musicalKeyInput.safeParse(event.target.value);
              if (!key.success) return;
              setNewKey(key.data);
              setSelected(key.data);
              setAddingKey(false);
            }}
          >
            <option value="">{tr("Choose a key")}</option>
            {unusedKeys.map((key) => (
              <option key={key}>{key}</option>
            ))}
          </select>
        </label>
      )}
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
      {(!pad || musicalKey) && <h4>{tr(pad ? "Pad parts" : "Resources")}</h4>}
      {!pad && (
        <WorkspaceTabs
          items={types.map(({ id, label }) => ({ id, label: tr(label) }))}
          value={kind}
          choose={(id) => {
            const type = types.find((type) => type.id === id);
            if (type) setKind(type.id);
          }}
          disabled={busy}
          label={tr("Resource type")}
        />
      )}
      {upload && pad && !musicalKey && (
        <p>{tr("Add a key to upload pad parts.")}</p>
      )}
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
          <a
            key={resource.id}
            className="resource"
            href={"/api/resources/" + resource.id}
          >
            {resource.name}
          </a>
        ))
      )}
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
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  return (
    <form
      className="resource-upload"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || !files.length || progress) return;
        try {
          setFiles(await upload(files, { kind, musicalKey }, setProgress));
        } finally {
          setProgress(null);
          if (input.current) input.current.value = "";
        }
      }}
    >
      <div
        className="resource-drop"
        data-dragging={dragging}
        onDragEnter={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          dragDepth.current++;
          if (!busy) setDragging(true);
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = busy ? "none" : "copy";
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
          if (busy) return;
          const dropped = Array.from(event.dataTransfer.files);
          if (dropped.length) {
            setFiles(dropped);
            if (input.current) input.current.value = "";
          }
        }}
      >
        <span>{tr("Drop files here")}</span>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {tr("Choose files")}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          disabled={busy}
          accept={kind === "pdf" ? ".pdf" : ".wav,.mp3,.flac,.m4a,.ogg,.oga"}
          onChange={(event) => {
            if (event.target.files?.length)
              setFiles(Array.from(event.target.files));
          }}
        />
      </div>
      {files.length > 0 && (
        <ul className="upload-file-list" aria-label={tr("Files to upload")}>
          {files.map((file, index) => (
            <li key={[file.name, index].join(":")}>{file.name}</li>
          ))}
        </ul>
      )}
      {progress && (
        <p role="status">
          {tr("Uploading")} {progress.index} {tr("of")} {progress.total}:{" "}
          {progress.name}
        </p>
      )}
      <button disabled={busy || !files.length || !!progress}>
        {progress ? tr("Uploading…") : tr("Upload")}
      </button>
    </form>
  );
}

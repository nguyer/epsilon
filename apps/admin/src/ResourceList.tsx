import { SongUploadProgress } from "./SongUploadProgress";
import { t as tr } from "./i18n";
import { useEffect, useState } from "react";
import { AppIcon } from "./AppIcon";
import {
  stemPartIds,
  stemPartLabels,
  type Resource,
} from "@church/music-model";
export type ResourceAction = (
  resource: Resource,
  action: "rename" | "remove" | "restore" | "part",
  name?: string,
) => Promise<void>;
function ResourceRow({
  resource,
  assignPart,
  busy,
  action,
}: {
  resource: Resource;
  assignPart: boolean;
  busy: boolean;
  action: ResourceAction;
}) {
  const [name, setName] = useState(resource.name);
  useEffect(() => setName(resource.name), [resource.name]);
  if (resource.local)
    return (
      <div className="resource-row">
        <SongUploadProgress id={resource.id} />
      </div>
    );
  return (
    <div className="resource-row">
      <div className="resource-summary">
        {resource.name}
        <small>{(resource.bytes / 1024 / 1024).toFixed(1)} MB</small>
      </div>
      <form
        className="resource-edit"
        onSubmit={(e) => {
          e.preventDefault();
          void action(resource, "rename", name);
        }}
      >
        {assignPart && resource.kind === "stem" && (
          <label>
            {tr("Part")}
            <select
              aria-label={tr("Part for {v0}", { v0: resource.name })}
              value={resource.part ?? ""}
              disabled={busy}
              onChange={(event) =>
                void action(resource, "part", event.target.value)
              }
            >
              <option value="">{tr("Unassigned")}</option>
              {stemPartIds.map((part) => (
                <option key={part} value={part}>
                  {tr(stemPartLabels[part])}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {tr("Resource name")}
          <input
            aria-label={tr("Rename {v0}", { v0: resource.name })}
            required
            maxLength={255}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="resource-actions">
          <button
            className="secondary resource-icon-button"
            aria-label={tr("Rename {v0}", { v0: resource.name })}
            title={tr("Rename")}
            disabled={busy || !name.trim() || name.trim() === resource.name}
          >
            <AppIcon name="edit" />
          </button>
          <a
            className="resource-icon-button"
            href={"/api/resources/" + resource.id}
            download={resource.name}
            aria-label={tr("Download {v0}", { v0: resource.name })}
            title={tr("Download")}
          >
            <AppIcon name="download" />
          </a>
          <button
            type="button"
            className="secondary resource-icon-button"
            aria-label={tr("Move {v0} to trash", { v0: resource.name })}
            title={tr("Move to trash")}
            disabled={busy}
            onClick={() => void action(resource, "remove")}
          >
            <AppIcon name="trash" />
          </button>
        </div>
      </form>
    </div>
  );
}
export function ResourceList({
  resources,
  trashed,
  assignPart = true,
  busy,
  action,
}: {
  resources: Resource[];
  trashed: Resource[];
  assignPart?: boolean;
  busy: boolean;
  action: ResourceAction;
}) {
  return (
    <>
      <div className="resource-rows">
        {resources.map((resource) => (
          <ResourceRow
            key={resource.id}
            resource={resource}
            assignPart={assignPart}
            busy={busy}
            action={action}
          />
        ))}
      </div>
      {!!trashed.length && (
        <details className="trash">
          <summary>
            {tr("Trash (")}
            {trashed.length})
          </summary>
          <p className="muted">
            {tr(
              "Removed files stay on disk and can be restored. They are excluded from rehearsal.",
            )}
          </p>
          {trashed.map((resource) => (
            <div className="row" key={resource.id}>
              <span>
                {resource.musicalKey
                  ? tr("{v0} · {v1}", {
                      v0: resource.name,
                      v1: resource.musicalKey,
                    })
                  : resource.name}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void action(resource, "restore")}
              >
                {tr("Restore")}
              </button>
            </div>
          ))}
        </details>
      )}
    </>
  );
}

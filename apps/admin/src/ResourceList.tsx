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
  busy,
  action,
}: {
  resource: Resource;
  busy: boolean;
  action: ResourceAction;
}) {
  const [name, setName] = useState(resource.name);
  useEffect(() => setName(resource.name), [resource.name]);
  return (
    <div className="resource-row">
      <div className="resource-summary">
        {resource.kind === "pdf"
          ? "PDF"
          : resource.kind === "practice"
            ? "PRACTICE"
            : "STEM"}{" "}
        · {resource.name}
        <small>
          {" "}
          {resource.source} · {(resource.bytes / 1024 / 1024).toFixed(1)} MB
        </small>
      </div>
      <form
        className="resource-edit"
        onSubmit={(e) => {
          e.preventDefault();
          void action(resource, "rename", name);
        }}
      >
        {resource.kind === "stem" && (
          <label>
            Part
            <select
              aria-label={`Part for ${resource.name}`}
              value={resource.part ?? ""}
              disabled={busy}
              onChange={(event) =>
                void action(resource, "part", event.target.value)
              }
            >
              <option value="">Unassigned</option>
              {stemPartIds.map((part) => (
                <option key={part} value={part}>
                  {stemPartLabels[part]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Resource name
          <input
            aria-label={`Rename ${resource.name}`}
            required
            maxLength={255}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="resource-actions">
          <a
            className="resource-icon-button"
            href={"/api/resources/" + resource.id}
            download={resource.name}
            aria-label={`Download ${resource.name}`}
            title="Download"
          >
            <AppIcon name="download" />
          </a>
          <button
            className="secondary resource-icon-button"
            aria-label={`Rename ${resource.name}`}
            title="Rename"
            disabled={busy || !name.trim() || name.trim() === resource.name}
          >
            <AppIcon name="edit" />
          </button>
          <button
            type="button"
            className="secondary resource-icon-button"
            aria-label={`Move ${resource.name} to trash`}
            title="Move to trash"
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
  busy,
  action,
}: {
  resources: Resource[];
  trashed: Resource[];
  busy: boolean;
  action: ResourceAction;
}) {
  return (
    <>
      {resources.map((resource) => (
        <ResourceRow
          key={resource.id}
          resource={resource}
          busy={busy}
          action={action}
        />
      ))}
      {!!trashed.length && (
        <details className="trash">
          <summary>Trash ({trashed.length})</summary>
          <p className="muted">
            Removed files stay on disk and can be restored. They are excluded
            from rehearsal.
          </p>
          {trashed.map((resource) => (
            <div className="row" key={resource.id}>
              <span>{resource.name}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void action(resource, "restore")}
              >
                Restore
              </button>
            </div>
          ))}
        </details>
      )}
    </>
  );
}

import { appStorage } from "./platform/preferences";
import { t as tr } from "./i18n";
import { useState } from "react";
import type { ServiceType } from "@church/planning-model";
import { WorkspaceFilters } from "./WorkspaceTable";
import {
  readTypeSelection,
  toggleServiceType,
  noServiceType,
  type TypeSelection,
} from "./service-type-filter";
export function useServiceTypeFilter(scope: string, types: ServiceType[]) {
  const storageKey = `church.service-type-filter.${scope}`;
  const [selection, setSelection] = useState<TypeSelection>(() => {
    try {
      return readTypeSelection(appStorage().getItem(storageKey));
    } catch {
      return null;
    }
  });
  function choose(next: TypeSelection) {
    setSelection(next);
    try {
      appStorage().setItem(storageKey, JSON.stringify(next));
    } catch {}
  }
  return { selection, types, choose };
}
export function ServiceTypeFilterPopover({
  filter,
  disabled,
  includeArchived,
  onIncludeArchived,
  archivedLabel,
}: {
  filter: ReturnType<typeof useServiceTypeFilter>;
  disabled: boolean;
  includeArchived: boolean;
  onIncludeArchived: (include: boolean) => void;
  archivedLabel: string;
}) {
  return (
    <WorkspaceFilters
      disabled={disabled}
      active={includeArchived || filter.selection !== null}
    >
      <div className="service-filter-options">
        <label className="planner-archive-toggle">
          <span>{archivedLabel}</span>
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(event) => onIncludeArchived(event.target.checked)}
          />
        </label>
        <fieldset className="service-type-filter-panel" disabled={disabled}>
          <legend>{tr("Service types")}</legend>
          <ServiceTypeOptions filter={filter} />
        </fieldset>
      </div>
    </WorkspaceFilters>
  );
}

function ServiceTypeOptions({
  filter,
}: {
  filter: ReturnType<typeof useServiceTypeFilter>;
}) {
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={filter.selection === null}
          onChange={() => filter.choose(null)}
        />
        {tr("All service types")}
      </label>
      {filter.types.map((t) => (
        <label key={t.id}>
          <input
            type="checkbox"
            checked={filter.selection?.includes(t.id) ?? false}
            onChange={() =>
              filter.choose(toggleServiceType(filter.selection, t.id))
            }
          />
          {t.name}
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          checked={filter.selection?.includes(noServiceType) ?? false}
          onChange={() =>
            filter.choose(toggleServiceType(filter.selection, noServiceType))
          }
        />
        {tr("No service type")}
      </label>
    </>
  );
}

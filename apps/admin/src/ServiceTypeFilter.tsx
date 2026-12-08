import { t as tr } from "./i18n";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { ServiceType } from "@church/planning-model";
import { api } from "./api";
import { AppIcon } from "./AppIcon";
import { ActionPopover } from "./SidebarItemMenu";
import {
  readTypeSelection,
  toggleServiceType,
  noServiceType,
  type TypeSelection,
} from "./service-type-filter";
import "./service-type-filter.css";
export function useServiceTypeFilter(scope: string, provided?: ServiceType[]) {
  const storageKey = `church.service-type-filter.${scope}`;
  const [selection, setSelection] = useState<TypeSelection>(() => {
      try {
        return readTypeSelection(localStorage.getItem(storageKey));
      } catch {
        return null;
      }
    }),
    [types, setTypes] = useState<ServiceType[]>(provided ?? []),
    [loading, setLoading] = useState(!provided),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    if (provided) {
      setTypes(provided);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError("");
    void api<{ types: ServiceType[] }>("/service-types")
      .then((c) => {
        if (active) setTypes(c.types);
      })
      .catch(() => {
        if (active) setError(tr("Could not load service types."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [provided, retry]);
  function choose(next: TypeSelection) {
    setSelection(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {}
  }
  return {
    selection,
    types,
    loading,
    error,
    choose,
    retry: () => setRetry((n) => n + 1),
  };
}
export function ServiceTypeFilter({
  filter,
  heading,
  disabled = false,
}: {
  filter: ReturnType<typeof useServiceTypeFilter>;
  heading?: ReactNode;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false),
    id = useId(),
    active = filter.selection !== null;
  return (
    <div className="service-type-filter">
      <div className="service-filter-heading">
        {heading}
        <button
          type="button"
          className={`secondary service-type-filter-toggle ${active ? "filter-active" : ""}`}
          aria-label={tr("Filter by service types")}
          title={
            active
              ? tr("Service type filter active")
              : tr("Filter by service types")
          }
          aria-expanded={open}
          aria-controls={id}
          data-no-press-feedback
          aria-pressed={active}
          disabled={disabled}
          onClick={() => setOpen(!open)}
        >
          <AppIcon name="filter" />
          {active && <span className="filter-active-dot" />}
        </button>
      </div>
      <fieldset
        id={id}
        className="service-type-filter-panel animated-picker"
        data-inline
        inert={!open}
        disabled={disabled}
      >
        <legend>{tr("Service types")}</legend>
        <ServiceTypeOptions filter={filter} />
      </fieldset>
    </div>
  );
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
    <div className="service-filter-heading planner-filter-popover">
      <ActionPopover
        icon="filter"
        label={tr("Filters")}
        className="service-type-filter-toggle"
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
      </ActionPopover>
    </div>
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
      {filter.loading ? (
        <p>{tr("Loading…")}</p>
      ) : filter.error ? (
        <p role="alert">
          {filter.error}{" "}
          <button type="button" onClick={filter.retry}>
            {tr("Retry")}
          </button>
        </p>
      ) : (
        filter.types.map((t) => (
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
        ))
      )}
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

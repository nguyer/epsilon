import { useEffect, useId, useState, type ReactNode } from "react";
import type { ServiceType } from "@church/planning-model";
import { api } from "./api";
import { AppIcon } from "./AppIcon";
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
        if (active) setError("Could not load service types.");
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
          aria-label="Filter by service types"
          title={
            active ? "Service type filter active" : "Filter by service types"
          }
          aria-expanded={open}
          aria-controls={id}
          aria-pressed={active}
          disabled={disabled}
          onClick={() => setOpen(!open)}
        >
          <AppIcon name="filter" />
          {active && <span className="filter-active-dot" />}
        </button>
      </div>
      {open && (
        <fieldset
          id={id}
          className="service-type-filter-panel"
          disabled={disabled}
        >
          <legend>Service types</legend>
          <label>
            <input
              type="checkbox"
              checked={!active}
              onChange={() => filter.choose(null)}
            />
            All service types
          </label>
          {filter.loading ? (
            <p>Loading…</p>
          ) : filter.error ? (
            <p role="alert">
              {filter.error}{" "}
              <button type="button" onClick={filter.retry}>
                Retry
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
                filter.choose(
                  toggleServiceType(filter.selection, noServiceType),
                )
              }
            />
            No service type
          </label>
        </fieldset>
      )}
    </div>
  );
}

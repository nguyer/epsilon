import { churchDefaultThemeId } from "@church/slides-model";
import { t as tr } from "./i18n";
import { useEffect, useState } from "react";
import type { ServiceType } from "@church/planning-model";
import { api } from "./api";
import { writeRoute } from "./routes";
import { WorkspaceSidebar } from "./WorkspaceNavigation";
export type ServiceTypeCatalog = {
  types: ServiceType[];
  themes: { id: string; name: string }[];
};
export function ServiceTypeManager({
  catalog,
  changed,
  pending = false,
  navigationError = "",
  readOnly = false,
  onBusyChange,
}: {
  catalog: ServiceTypeCatalog;
  changed: () => Promise<void>;
  pending?: boolean;
  navigationError?: string;
  readOnly?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [selected, setSelected] = useState<ServiceType | null>(() => {
      const id = new URLSearchParams(location.search).get("type");
      return (
        catalog.types.find((type) => type.id === id) ?? catalog.types[0] ?? null
      );
    }),
    [creating, setCreating] = useState(false),
    [name, setName] = useState(selected?.name ?? ""),
    [theme, setTheme] = useState(
      selected?.defaultThemeId ?? catalog.themes[0]?.id ?? "",
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  function choose(t: ServiceType) {
    setSelected(t);
    setCreating(false);
    setName(t.name);
    setTheme(t.defaultThemeId);
    setError("");
  }
  useEffect(() => {
    if (selected) writeRoute("/plans", { tab: "types", type: selected.id });
  }, [selected]);
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  return (
    <>
      <WorkspaceSidebar
        label={tr("Service Types")}
        items={catalog.types.map((t) => ({ id: t.id, label: t.name }))}
        selected={selected?.id}
        disabled={busy}
        choose={(id) => choose(catalog.types.find((t) => t.id === id)!)}
        addLabel="Add service type"
        add={
          readOnly
            ? undefined
            : () => {
                setSelected(null);
                setCreating(true);
                setName("");
                setTheme(catalog.themes[0]?.id ?? "");
                setError("");
                writeRoute("/plans", { tab: "types" });
              }
        }
      />
      <section
        className="people-detail planner-content"
        inert={pending}
        aria-busy={pending || busy}
      >
        {(error || navigationError) && (
          <p className="error" role="alert">
            {error || navigationError}
          </p>
        )}
        {selected || creating ? (
          <>
            <h2>{selected?.name ?? tr("New service type")}</h2>
            <form
              className="planner-form"
              onSubmit={(e) => {
                e.preventDefault();
                setBusy(true);
                setError("");
                void (async () => {
                  try {
                    const saved = await api<ServiceType>(
                      selected
                        ? `/service-types/${selected.id}`
                        : "/service-types",
                      selected ? "PUT" : "POST",
                      {
                        name,
                        defaultThemeId: theme,
                        ...(selected ? { revision: selected.revision } : {}),
                      },
                    );
                    await changed();
                    choose(saved);
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                })();
              }}
            >
              <fieldset disabled={busy || readOnly}>
                <label>
                  {tr("Service type name")}
                  <input
                    required
                    maxLength={100}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  {tr("Default slide theme")}
                  <select
                    required
                    value={theme}
                    onChange={(e) => setTheme(e.target.value)}
                  >
                    {catalog.themes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.id === churchDefaultThemeId ? tr("Default") : t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="muted">
                  {tr(
                    "Manage theme styles in Slides. Items using the service type default follow this selection.",
                  )}
                </p>
                {!readOnly && (
                  <button>
                    {selected
                      ? tr("Save service type")
                      : tr("Create service type")}
                  </button>
                )}
              </fieldset>
            </form>
          </>
        ) : (
          <p className="planner-empty">
            {tr("Select a service type or add a new service type.")}
          </p>
        )}
      </section>
    </>
  );
}

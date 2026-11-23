import { churchDefaultThemeId } from "@church/slides-model";
import { t as tr } from "./i18n";
import { useEffect, useState } from "react";
import type { ServiceType } from "@church/planning-model";
import { api } from "./api";
import { writeRoute } from "./routes";
import { WorkspaceSidebar } from "./WorkspaceNavigation";
type Catalog = { types: ServiceType[]; themes: { id: string; name: string }[] };
export function ServiceTypeManager({
  changed,
  readOnly = false,
  onBusyChange,
}: {
  changed: () => Promise<void>;
  readOnly?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null),
    [selected, setSelected] = useState<ServiceType | null>(null),
    [creating, setCreating] = useState(false),
    [name, setName] = useState(""),
    [theme, setTheme] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  function choose(t: ServiceType) {
    setSelected(t);
    setCreating(false);
    setName(t.name);
    setTheme(t.defaultThemeId);
    setError("");
    writeRoute("/plans", { tab: "types", type: t.id });
  }
  async function load() {
    const c = await api<Catalog>("/service-types");
    setCatalog(c);
    return c;
  }
  useEffect(() => {
    let active = true;
    void api<Catalog>("/service-types")
      .then((c) => {
        if (!active) return;
        setCatalog(c);
        setTheme(c.themes[0]?.id ?? "");
        const id = new URLSearchParams(location.search).get("type"),
          t = c.types.find((t) => t.id === id) ?? c.types[0];
        if (t) choose(t);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  return (
    <div className="people-layout">
      <WorkspaceSidebar
        label={tr("Service Types")}
        items={catalog?.types.map((t) => ({ id: t.id, label: t.name })) ?? []}
        selected={selected?.id}
        disabled={busy || !catalog}
        choose={(id) => choose(catalog!.types.find((t) => t.id === id)!)}
        addLabel="Add service type"
        add={
          readOnly
            ? undefined
            : () => {
                setSelected(null);
                setCreating(true);
                setName("");
                setTheme(catalog?.themes[0]?.id ?? "");
                setError("");
                writeRoute("/plans", { tab: "types" });
              }
        }
      />
      <section className="people-detail planner-content">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!catalog ? (
          <p>{tr("Loading service types…")}</p>
        ) : selected || creating ? (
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
                    await load();
                    choose(saved);
                    await changed();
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
    </div>
  );
}

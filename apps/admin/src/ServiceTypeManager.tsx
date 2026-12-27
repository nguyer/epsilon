import { useCurrentUser, useOfflineSession } from "./auth";
import { typeRequest } from "./offline/catalog";
import { churchDefaultThemeId } from "@church/slides-model";
import { t as tr } from "./i18n";
import { useEffect, useState } from "react";
import type { ServiceType } from "@church/planning-model";
import { api } from "./api";
import { openAppRoute } from "./routes";
import {
  matchesWorkspaceName,
  WorkspaceBack,
  WorkspaceList,
  WorkspaceRecordLink,
  WorkspaceTable,
} from "./WorkspaceTable";
export type ServiceTypeCatalog = {
  types: ServiceType[];
  themes: { id: string; name: string }[];
};
const typesRoute = "/plans?tab=types";
const newTheme = "new";

export function ServiceTypeManager({
  catalog,
  route,
  changed,
  navigationError = "",
  onBusyChange,
  readOnly = false,
}: {
  catalog: ServiceTypeCatalog;
  route: string;
  changed: () => Promise<void>;
  navigationError?: string;
  onBusyChange: (busy: boolean) => void;
  readOnly?: boolean;
}) {
  const params = new URL(route, location.origin).searchParams;
  const id = params.get("type");
  const offline = useOfflineSession(),
    user = useCurrentUser()?.id;
  const creating = params.get("new") === "1" && !readOnly;
  const selected = catalog.types.find((type) => type.id === id);
  const defaultTheme = creating ? newTheme : churchDefaultThemeId;
  const nameFilter = useState("");
  const [name, setName] = useState(selected?.name ?? ""),
    [theme, setTheme] = useState(selected?.defaultThemeId ?? defaultTheme),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(selected?.name ?? "");
    setTheme(selected?.defaultThemeId ?? defaultTheme);
    setError("");
  }, [id, creating, selected?.name, selected?.defaultThemeId, defaultTheme]);

  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);

  const visible = catalog.types.filter((entry) =>
    matchesWorkspaceName(entry.name, nameFilter[0]),
  );

  if (!id && !creating)
    return (
      <WorkspaceList
        label={tr("Service Types")}
        nameFilter={nameFilter}
        add={
          readOnly
            ? undefined
            : { label: tr("Add service type"), href: typesRoute + "&new=1" }
        }
      >
        {navigationError && (
          <p className="error" role="alert">
            {navigationError}
          </p>
        )}
        <WorkspaceTable
          label={tr("Service Types")}
          headings={[tr("Name"), tr("Default slide theme")]}
          empty={
            !visible.length
              ? tr(
                  nameFilter[0].trim()
                    ? "No matching names."
                    : "No service types.",
                )
              : undefined
          }
        >
          {visible.map((type) => (
            <tr key={type.id}>
              <td>
                <WorkspaceRecordLink
                  href={typesRoute + "&type=" + type.id}
                  icon="lyricsSheet"
                >
                  {type.name}
                </WorkspaceRecordLink>
              </td>
              <td>
                {type.defaultThemeId === churchDefaultThemeId
                  ? tr("Default")
                  : catalog.themes.find(({ id }) => id === type.defaultThemeId)
                      ?.name || "—"}
              </td>
            </tr>
          ))}
        </WorkspaceTable>
      </WorkspaceList>
    );

  return (
    <section className="people-detail planner-content" aria-busy={busy}>
      <WorkspaceBack label={tr("Service Types")} href={typesRoute} />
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
                  const send =
                    offline && user
                      ? (
                          path: string,
                          method: string,
                          data: Parameters<typeof typeRequest>[3],
                        ) => typeRequest(user, path, method, data)
                      : api<ServiceType>;
                  const saved = await send(
                    selected
                      ? `/service-types/${selected.id}`
                      : "/service-types",
                    selected ? "PUT" : "POST",
                    {
                      name,
                      ...(creating && theme === newTheme
                        ? { createTheme: true }
                        : { defaultThemeId: theme }),
                      ...(selected ? { revision: selected.revision } : {}),
                    },
                  );
                  await changed();
                  if (creating)
                    openAppRoute(typesRoute + "&type=" + saved.id, "replace");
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
                  {creating && (
                    <option value={newTheme}>{tr("Create a new theme")}</option>
                  )}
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
        <p>{tr("No record found.")}</p>
      )}
    </section>
  );
}

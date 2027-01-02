import { useCurrentUser, useOfflineSession } from "./auth";
import { readCatalog } from "./musician/pad-selection";
import { useEffect, useState } from "react";
import { musicalKeyLabel, type Pad } from "@church/music-model";
import { api, uploadForm } from "./api";
import { ArrangementResources } from "./ArrangementResources";
import { t as tr } from "./i18n";
import { uploadResources } from "./resource-uploads";
import {
  matchesWorkspaceName,
  WorkspaceBack,
  WorkspaceList,
  WorkspaceRecordLink,
  WorkspaceTable,
} from "./WorkspaceTable";
import { openAppRoute } from "./routes";

const padsRoute = "/songs?tab=pads";

export function PadsLibrary({
  readOnly,
  route,
}: {
  readOnly: boolean;
  route: string;
}) {
  const params = new URL(route, location.origin).searchParams;
  const selected = params.get("pad");
  const user = useCurrentUser()!.id,
    offline = useOfflineSession();
  const creating = params.get("new") === "1" && !readOnly;
  const [pads, setPads] = useState<Pad[] | null>(null);
  const nameFilter = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pad = pads?.find(({ id }) => id === selected);
  useEffect(() => {
    if (offline) {
      setPads(readCatalog("epsilon.charts.pads." + user + ".catalog"));
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    setBusy(true);
    void api<Pad[]>("/pads", "GET", undefined, controller.signal)
      .then(setPads)
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [offline, user]);
  useEffect(() => {
    setName(pad?.name ?? "");
    setError("");
  }, [selected, creating, pad?.name]);
  async function refresh() {
    setPads(await api<Pad[]>("/pads"));
  }
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const visible = (pads ?? []).filter((entry) =>
    matchesWorkspaceName(entry.name, nameFilter[0]),
  );

  if (!selected && !creating)
    return (
      <WorkspaceList
        label={tr("Pads")}
        nameFilter={nameFilter}
        busy={busy}
        add={
          readOnly
            ? undefined
            : { label: tr("Add pad"), href: padsRoute + "&new=1" }
        }
      >
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <WorkspaceTable
          label={tr("Pads")}
          headings={[tr("Name"), tr("Keys"), tr("Parts")]}
          empty={
            pads && !visible.length
              ? tr(nameFilter[0].trim() ? "No matching names." : "No pads.")
              : undefined
          }
        >
          {visible.map((entry) => (
            <tr key={entry.id}>
              <td>
                <WorkspaceRecordLink
                  href={padsRoute + "&pad=" + entry.id}
                  icon="pianoKeys"
                >
                  {entry.name}
                </WorkspaceRecordLink>
              </td>
              <td>
                {[
                  ...new Set(
                    entry.resources.flatMap((part) =>
                      part.musicalKey ? [musicalKeyLabel(part.musicalKey)] : [],
                    ),
                  ),
                ]
                  .sort()
                  .join(", ") || "—"}
              </td>
              <td>{entry.resources.length}</td>
            </tr>
          ))}
        </WorkspaceTable>
      </WorkspaceList>
    );

  return (
    <section className="people-detail songs-content">
      <WorkspaceBack label={tr("Pads")} href={padsRoute} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {(pad || creating) && (
        <form
          className="song-details-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || readOnly) return;
            void run(async () => {
              const saved = await api<Pad>(
                pad ? "/pads/" + pad.id : "/pads",
                pad ? "PUT" : "POST",
                { name },
              );
              if (creating)
                openAppRoute(padsRoute + "&pad=" + saved.id, "replace");
            });
          }}
        >
          <label>
            {tr("Pad name")}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={200}
              required
              disabled={readOnly || busy}
            />
          </label>
          <div className="pad-form-actions">
            <button
              disabled={
                readOnly || busy || !name.trim() || name.trim() === pad?.name
              }
            >
              {tr("Save")}
            </button>
            {creating && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => openAppRoute(padsRoute)}
              >
                {tr("Cancel")}
              </button>
            )}
          </div>
        </form>
      )}
      {pad && (
        <ArrangementResources
          key={pad.id}
          arrangement={{
            ...pad,
            musicalKey: pad.resources[0]?.musicalKey ?? "C",
          }}
          pad
          busy={busy}
          action={
            readOnly
              ? undefined
              : (resource, action, name) =>
                  run(() =>
                    api(
                      "/resources/" +
                        resource.id +
                        (action === "restore" ? "/restore" : ""),
                      action === "remove"
                        ? "DELETE"
                        : action === "restore"
                          ? "POST"
                          : "PATCH",
                      action === "rename" ? { name } : undefined,
                    ),
                  )
          }
          upload={
            readOnly
              ? undefined
              : async (files, { musicalKey }, progress) => {
                  setBusy(true);
                  setError("");
                  try {
                    const result = await uploadResources(
                      files,
                      async (file, report) => {
                        const body = new FormData();
                        body.append("file", file);
                        await uploadForm(
                          "/pads/" +
                            pad.id +
                            "/resources?" +
                            new URLSearchParams({ key: musicalKey }),
                          body,
                          report,
                        );
                      },
                      progress,
                    );
                    await refresh().catch((error: Error) =>
                      result.errors.push(error.message),
                    );
                    setError(result.errors.join("\n"));
                    return result.failed;
                  } finally {
                    setBusy(false);
                  }
                }
          }
        />
      )}
      {!pad && !creating && pads && !busy && <p>{tr("No record found.")}</p>}
    </section>
  );
}

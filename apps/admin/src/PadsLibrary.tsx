import { useEffect, useState } from "react";
import { type Pad } from "@church/music-model";
import { api } from "./api";
import { ArrangementResources } from "./ArrangementResources";
import { t as tr } from "./i18n";
import { uploadResources } from "./resource-uploads";
import { WorkspaceSidebar } from "./WorkspaceNavigation";
import { writeRoute } from "./routes";

export function PadsLibrary({ readOnly }: { readOnly: boolean }) {
  const [pads, setPads] = useState<Pad[]>([]);
  const [selected, setSelected] = useState(
    () => new URLSearchParams(location.search).get("pad") ?? "",
  );
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pad = creating
    ? undefined
    : (pads.find(({ id }) => id === selected) ?? pads[0]);
  useEffect(() => {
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
  }, []);
  useEffect(() => setName(pad?.name ?? ""), [pad?.id, pad?.name]);
  function choose(id: string) {
    setCreating(false);
    setSelected(id);
    writeRoute("/songs", { tab: "pads", pad: id });
  }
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
  return (
    <div className="people-layout">
      <WorkspaceSidebar
        label={tr("Pads")}
        items={pads.map(({ id, name }) => ({ id, label: name }))}
        selected={pad?.id}
        choose={choose}
        disabled={busy}
        addLabel={tr("Add pad")}
        add={
          readOnly
            ? undefined
            : () => {
                setCreating(true);
                setName("");
              }
        }
      />
      <section className="people-detail songs-content">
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
                choose(saved.id);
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
                  onClick={() => setCreating(false)}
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
                        async (file) => {
                          const body = new FormData();
                          body.append("file", file);
                          await api(
                            "/pads/" +
                              pad.id +
                              "/resources?" +
                              new URLSearchParams({ key: musicalKey }),
                            "POST",
                            body,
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
        {!pad && !creating && !busy && <p>{tr("Add a pad to get started.")}</p>}
      </section>
    </div>
  );
}

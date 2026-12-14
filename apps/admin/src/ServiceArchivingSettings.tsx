import { useEffect, useState } from "react";
import {
  defaultServiceArchiving,
  serviceArchivingInput,
  type ServiceArchiving,
} from "@church/planning-model";
import { api } from "./api";
import { useConfirmation } from "./Confirmation";
import { t } from "./i18n";

const path = "/settings/service-archiving";
const units = { days: "Days", weeks: "Weeks", months: "Months" } as const;
export function ServiceArchivingSettings() {
  const confirm = useConfirmation();
  const [settings, setSettings] = useState<ServiceArchiving>();
  const [draft, setDraft] = useState(defaultServiceArchiving);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const dirty = JSON.stringify(settings) !== JSON.stringify(draft);
  useEffect(() => {
    const controller = new AbortController();
    void api<ServiceArchiving>(path, "GET", undefined, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setSettings(value);
        setDraft(value);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, []);
  function change(fields: Partial<ServiceArchiving>) {
    setDraft((current) => ({ ...current, ...fields }));
    setStatus("");
  }
  async function run(apply: boolean) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (apply) {
        const accepted = await confirm(
          t("Archive all services older than the saved age limit?"),
        );
        if (!accepted) return;
        const { archived } = await api<{ archived: number }>(
          `${path}/apply`,
          "POST",
        );
        setStatus(
          archived === 1
            ? t("Archived 1 service.")
            : t("Archived {v0} services.", { v0: archived }),
        );
      } else {
        const saved = await api<ServiceArchiving>(path, "PUT", draft);
        setSettings(saved);
        setDraft(saved);
        setStatus(t("Saved"));
      }
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="account-section service-archiving-settings"
      onSubmit={(event) => {
        event.preventDefault();
        if (settings && dirty && serviceArchivingInput.safeParse(draft).success)
          void run(false);
      }}
    >
      <h3>{t("Service archiving")}</h3>
      <fieldset disabled={!settings || busy}>
        <label>
          <input
            type="checkbox"
            checked={draft.autoArchiveServices}
            onChange={(event) =>
              change({ autoArchiveServices: event.target.checked })
            }
          />
          {t("Automatically archive past services")}
        </label>
        <div className="row">
          <label>
            {t("Archive after")}
            <input
              type="number"
              min={1}
              max={365}
              value={draft.archiveAfter || ""}
              required
              onChange={(event) =>
                change({ archiveAfter: Number(event.target.value) })
              }
            />
          </label>
          <label>
            {t("Time unit")}
            <select
              value={draft.archiveUnit}
              onChange={(event) =>
                change({
                  archiveUnit: event.target
                    .value as ServiceArchiving["archiveUnit"],
                })
              }
            >
              {Object.entries(units).map(([value, label]) => (
                <option key={value} value={value}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="row">
          <button
            disabled={!dirty || !serviceArchivingInput.safeParse(draft).success}
          >
            {t("Save")}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={dirty}
            onClick={() => void run(true)}
          >
            {t("Apply archive rule now")}
          </button>
        </div>
      </fieldset>
      {status && <p role="status">{status}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

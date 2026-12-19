import { useEffect, useState } from "react";
import { api } from "./api";
import { t } from "./i18n";
type SecuritySettingsData = { minimumPasswordLength: number };

export function SecuritySettings() {
  const [limit, setLimit] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    api<SecuritySettingsData>(
      "/settings/security",
      "GET",
      undefined,
      request.signal,
    )
      .then(({ minimumPasswordLength }) => {
        if (request.signal.aborted) return;
        setLimit(String(minimumPasswordLength));
        setLoaded(true);
      })
      .catch((e) => {
        if (!request.signal.aborted) setError(e.message);
      });
    return () => request.abort();
  }, []);
  return (
    <form
      className="account-section"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setSaved(false);
        setError("");
        try {
          const { minimumPasswordLength } = await api<SecuritySettingsData>(
            "/settings/security",
            "PUT",
            { minimumPasswordLength: Number(limit) },
          );
          setLimit(String(minimumPasswordLength));
          setSaved(true);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>{t("Password")}</h3>
      <label>
        {t("Minimum password length")}
        <input
          type="number"
          required
          min={1}
          max={200}
          step={1}
          value={limit}
          disabled={!loaded || busy}
          onChange={(e) => {
            setLimit(e.target.value);
            setSaved(false);
          }}
        />
      </label>
      <p>{t("Applies only to new or changed passwords.")}</p>
      <button disabled={!loaded || busy}>
        {busy ? t("Saving…") : t("Save")}
      </button>
      {saved && <p role="status">{t("Saved")}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}

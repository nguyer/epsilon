import { useEffect, useState } from "react";
import { api } from "./api";
import { t } from "./i18n";
import type { MediaUploadSettings } from "./media-upload";

export function MediaSettings() {
  const [limit, setLimit] = useState("");
  const [zipLimit, setZipLimit] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    api<MediaUploadSettings>(
      "/settings/media",
      "GET",
      undefined,
      request.signal,
    )
      .then(({ mediaUploadLimitMb, stemZipUploadLimitMb }) => {
        if (request.signal.aborted) return;
        setLimit(String(mediaUploadLimitMb));
        setZipLimit(String(stemZipUploadLimitMb));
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
          const { mediaUploadLimitMb, stemZipUploadLimitMb } =
            await api<MediaUploadSettings>("/settings/media", "PUT", {
              mediaUploadLimitMb: Number(limit),
              stemZipUploadLimitMb: Number(zipLimit),
            });
          setLimit(String(mediaUploadLimitMb));
          setZipLimit(String(stemZipUploadLimitMb));
          setSaved(true);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>{t("Media")}</h3>
      <label>
        {t("Media upload limit per file (MB)")}
        <input
          type="number"
          required
          min={1}
          max={2047}
          step={1}
          value={limit}
          disabled={!loaded || busy}
          onChange={(e) => {
            setLimit(e.target.value);
            setSaved(false);
          }}
        />
      </label>
      <label>
        {t("Stem ZIP upload limit per archive (MB)")}
        <input
          type="number"
          required
          min={1}
          max={4096}
          step={1}
          value={zipLimit}
          disabled={!loaded || busy}
          onChange={(e) => {
            setZipLimit(e.target.value);
            setSaved(false);
          }}
        />
      </label>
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

import { useEffect, useState } from "react";
import { api } from "./api";
import { t } from "./i18n";
import { TaggedPicker } from "./TaggedPicker";

type LocationSettings = { timeZone: string; fixedUtcOffset: number | null };
function timeZoneOption(zone: string) {
  return { id: zone, label: zone.replaceAll("_", " ") };
}
const timeZones = ["UTC", ...Intl.supportedValuesOf("timeZone")];
const timeZoneOptions = timeZones.map(timeZoneOption);
function offsetLabel(offset: number) {
  const minutes = Math.abs(offset);
  return `UTC${offset < 0 ? "−" : "+"}${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
const offsets = Array.from({ length: 105 }, (_, index) => (index - 48) * 15);

function currentOffset(timeZone: string) {
  const name = new Intl.DateTimeFormat("en", {
    timeZone,
    timeZoneName: "longOffset",
  })
    .formatToParts()
    .find(({ type }) => type === "timeZoneName")?.value;
  const offset = /^GMT([+-])(\d{2}):(\d{2})$/.exec(name ?? "");
  return offset
    ? (offset[1] === "-" ? -1 : 1) *
        (Number(offset[2]) * 60 + Number(offset[3]))
    : 0;
}

export function ServerLocationSettings() {
  const [saved, setSaved] = useState<LocationSettings>();
  const [draft, setDraft] = useState<LocationSettings>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void api<LocationSettings>(
      "/settings/location",
      "GET",
      undefined,
      controller.signal,
    )
      .then((settings) => {
        if (controller.signal.aborted) return;
        setSaved(settings);
        setDraft(settings);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, []);

  const dirty =
    draft &&
    (draft.timeZone !== saved?.timeZone ||
      draft.fixedUtcOffset !== saved.fixedUtcOffset);
  function update(settings: LocationSettings) {
    setDraft(settings);
    setStatus("");
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const settings = await api<LocationSettings>(
        "/settings/location",
        "PUT",
        draft,
      );
      setSaved(settings);
      setDraft(settings);
      setStatus(t("Saved"));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const fixed = draft?.fixedUtcOffset;
  return (
    <form
      className="account-section"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !busy) void save();
      }}
    >
      <h3>{t("Location")}</h3>
      {draft && (
        <fieldset disabled={busy}>
          <TaggedPicker
            label={t("Time zone")}
            placeholder={t("Choose a time zone")}
            searchLabel={t("Search time zones")}
            emptyLabel={t("No matching time zones")}
            options={
              timeZones.includes(draft.timeZone)
                ? timeZoneOptions
                : [...timeZoneOptions, timeZoneOption(draft.timeZone)]
            }
            value={draft.timeZone}
            disabled={busy || fixed !== null}
            onChoose={(timeZone) => update({ ...draft, timeZone })}
          />
          <label>
            {t("Daylight saving time")}
            <select
              value={fixed === null ? "automatic" : "fixed"}
              onChange={(event) =>
                update({
                  ...draft,
                  fixedUtcOffset:
                    event.target.value === "automatic"
                      ? null
                      : currentOffset(draft.timeZone),
                })
              }
            >
              <option value="automatic">{t("Follow time zone rules")}</option>
              <option value="fixed">
                {t("Use a fixed UTC offset year-round")}
              </option>
            </select>
          </label>
          {fixed !== null && fixed !== undefined && (
            <label>
              {t("UTC offset")}
              <select
                value={fixed}
                onChange={(event) =>
                  update({
                    ...draft,
                    fixedUtcOffset: Number(event.target.value),
                  })
                }
              >
                {(offsets.includes(fixed)
                  ? offsets
                  : [...offsets, fixed].sort((a, b) => a - b)
                ).map((offset) => (
                  <option key={offset} value={offset}>
                    {offsetLabel(offset)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button disabled={!dirty}>{t("Save")}</button>
        </fieldset>
      )}
      {status && <p role="status">{status}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}

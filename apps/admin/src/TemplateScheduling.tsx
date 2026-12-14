import { useEffect, useState } from "react";
import {
  scheduledDates,
  templateScheduleInput,
  type TemplateSchedule,
  type TemplateScheduleDetails,
} from "@church/planning-model";
import { AnimatedDetails } from "./AnimatedDetails";
import { api } from "./api";
import { getLanguage, t } from "./i18n";
import { formatServiceDate } from "./service-date";

const ordinals = ["First", "Second", "Third", "Fourth", "Fifth", "Last"];
const weekdays = Array.from({ length: 7 }, (_, day) => day);
const repeatChoices = {
  weekly: "Weekly interval",
  "month-day": "Monthly by date",
  "month-weekday": "Monthly by weekday",
} as const;

export function TemplateScheduling({
  templateId,
  readOnly,
  changed,
}: {
  templateId: string;
  readOnly: boolean;
  changed: () => void;
}) {
  const path = `/services/${templateId}/schedule`;
  const [details, setDetails] = useState<TemplateScheduleDetails>();
  const [draft, setDraft] = useState<TemplateSchedule>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void api<TemplateScheduleDetails>(path, "GET", undefined, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setDetails(value);
        setDraft(value.schedule);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [path]);

  const valid = draft && templateScheduleInput.safeParse(draft).success;
  const dirty = JSON.stringify(draft) !== JSON.stringify(details?.schedule);
  const preview =
    details && draft?.enabled && valid
      ? scheduledDates(draft, details.today)
      : [];
  const weekdayFormat = new Intl.DateTimeFormat(getLanguage(), {
    weekday: "long",
    timeZone: "UTC",
  });
  function update(change: Partial<TemplateSchedule>) {
    setDraft((current) => current && { ...current, ...change });
    setSaved(false);
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const result = await api<TemplateScheduleDetails>(path, "PUT", draft);
      setDetails(result);
      setDraft(result.schedule);
      setSaved(true);
      changed();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const repeat = draft?.repeat;
  return (
    <AnimatedDetails
      className="plan-settings"
      heading={<span>{t("Scheduling")}</span>}
    >
      {draft && repeat && (
        <form
          className="planner-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid && dirty) void save();
          }}
        >
          <fieldset disabled={busy || readOnly}>
            <label>
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => update({ enabled: event.target.checked })}
              />
              {t("Automatically create services")}
            </label>
            {draft.enabled && (
              <>
                <div className="template-scheduling-fields">
                  <label>
                    {t("Weeks ahead")}
                    <input
                      type="number"
                      min={0}
                      max={52}
                      required
                      value={draft.weeksAhead}
                      onChange={(event) =>
                        update({ weeksAhead: Number(event.target.value) })
                      }
                    />
                  </label>
                  <label>
                    {t("First possible date")}
                    <input
                      type="date"
                      required
                      value={draft.firstDate}
                      onChange={(event) =>
                        update({ firstDate: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    {t("Repeat")}
                    <select
                      value={repeat.kind}
                      onChange={(event) => {
                        const weekday =
                          repeat.kind === "month-day" ? 0 : repeat.weekday;
                        switch (event.target.value) {
                          case "weekly":
                            update({
                              repeat: { kind: "weekly", every: 1, weekday },
                            });
                            break;
                          case "month-day":
                            update({ repeat: { kind: "month-day", day: 1 } });
                            break;
                          case "month-weekday":
                            update({
                              repeat: {
                                kind: "month-weekday",
                                ordinal: 1,
                                weekday,
                              },
                            });
                            break;
                        }
                      }}
                    >
                      {Object.entries(repeatChoices).map(([value, label]) => (
                        <option key={value} value={value}>
                          {t(label)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {repeat.kind === "weekly" && (
                    <label>
                      {t("Repeat every (weeks)")}
                      <input
                        type="number"
                        min={1}
                        max={52}
                        required
                        value={repeat.every || ""}
                        onChange={(event) =>
                          update({
                            repeat: {
                              ...repeat,
                              every: Number(event.target.value),
                            },
                          })
                        }
                      />
                    </label>
                  )}
                  {repeat.kind === "month-day" && (
                    <label>
                      {t("Day of the month")}
                      <input
                        type="number"
                        min={1}
                        max={31}
                        required
                        value={repeat.day || ""}
                        onChange={(event) =>
                          update({
                            repeat: {
                              ...repeat,
                              day: Number(event.target.value),
                            },
                          })
                        }
                      />
                    </label>
                  )}
                  {repeat.kind === "month-weekday" && (
                    <label>
                      {t("Week of the month")}
                      <select
                        value={repeat.ordinal}
                        onChange={(event) =>
                          update({
                            repeat: {
                              ...repeat,
                              ordinal: Number(event.target.value),
                            },
                          })
                        }
                      >
                        {ordinals.map((name, index) => (
                          <option
                            key={name}
                            value={index === 5 ? -1 : index + 1}
                          >
                            {t(name)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {repeat.kind !== "month-day" && (
                    <label>
                      {t("Day of the week")}
                      <select
                        value={repeat.weekday}
                        onChange={(event) =>
                          update({
                            repeat: {
                              ...repeat,
                              weekday: Number(event.target.value),
                            },
                          })
                        }
                      >
                        {weekdays.map((day) => (
                          <option key={day} value={day}>
                            {weekdayFormat.format(
                              new Date(Date.UTC(2024, 0, 7 + day)),
                            )}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                <section className="template-scheduling-preview">
                  <h4>{t("Upcoming dates")}</h4>
                  {preview.length ? (
                    <ul>
                      {preview.slice(0, 5).map((date) => (
                        <li key={date}>
                          {formatServiceDate(date)}
                          {details?.createdDates.includes(date) && (
                            <> · {t("Already created")}</>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>{t("No occurrences in this scheduling window.")}</p>
                  )}
                </section>
              </>
            )}
            <div className="row">
              <button disabled={!valid || !dirty}>{t("Save")}</button>
              {saved && <span role="status">{t("Saved")}</span>}
            </div>
          </fieldset>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </AnimatedDetails>
  );
}

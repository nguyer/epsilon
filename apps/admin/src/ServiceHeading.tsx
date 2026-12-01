import { useRef, useState } from "react";
import type { ServiceInput, ServicePlan } from "@church/planning-model";
import { AppIcon } from "./AppIcon";
import { getLanguage, t as tr } from "./i18n";

type HeadingFields = Pick<
  ServiceInput,
  "title" | "serviceDate" | "startTime" | "location"
>;

export function prettyDate(date: string | null) {
  return date
    ? new Date(date + "T12:00:00").toLocaleDateString(getLanguage(), {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : tr("Template");
}

export function ServiceHeading({
  plan,
  editable,
  busy,
  save,
}: {
  plan: ServicePlan;
  editable: boolean;
  busy: boolean;
  save: (values: Partial<HeadingFields>) => Promise<boolean>;
}) {
  return (
    <div className="plan-heading-fields">
      <small>{plan.isTemplate ? tr("TEMPLATE") : tr("SERVICE")}</small>
      <HeadingField
        title
        label={plan.isTemplate ? tr("Template title") : tr("Service title")}
        value={plan.title}
        editable={editable}
        busy={busy}
        save={(title) => save({ title })}
      />
      {!plan.isTemplate && (
        <HeadingField
          label={tr("Service date")}
          icon="calendar"
          type="date"
          value={plan.serviceDate ?? ""}
          text={
            plan.serviceDate ? prettyDate(plan.serviceDate) : tr("Service date")
          }
          editable={editable}
          busy={busy}
          save={(serviceDate) => save({ serviceDate })}
        />
      )}
      <HeadingField
        label={tr("Start time (optional)")}
        icon="clock"
        type="time"
        value={plan.startTime ?? ""}
        text={plan.startTime || tr("Add a start time")}
        editable={editable}
        busy={busy}
        save={(startTime) => save({ startTime: startTime || null })}
      />
      <HeadingField
        label={tr("Location")}
        icon="location"
        value={plan.location}
        text={plan.location || tr("Add a location")}
        editable={editable}
        busy={busy}
        save={(location) => save({ location })}
      />
    </div>
  );
}

function HeadingField({
  label,
  value,
  text = value,
  title = false,
  icon,
  type = "text",
  editable,
  busy,
  save,
}: {
  label: string;
  value: string;
  text?: string;
  title?: boolean;
  icon?: string;
  type?: "text" | "date" | "time";
  editable: boolean;
  busy: boolean;
  save: (value: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const editing = editable && draft !== null;
  const display = (
    <>
      {icon && <AppIcon name={icon} />}
      {value ? <span title={text}>{text}</span> : <em>{text}</em>}
    </>
  );
  const displayControl = editable ? (
    <button
      ref={trigger}
      className="plan-heading-value"
      type="button"
      disabled={busy}
      onClick={() => setDraft(value)}
    >
      {display}
    </button>
  ) : (
    <div className="plan-heading-value">{value && display}</div>
  );
  function close() {
    setDraft(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  if (!editable && !value) return null;
  return (
    <div className="plan-heading-row">
      <div className="plan-heading-display" hidden={editing}>
        {title ? <h2>{displayControl}</h2> : displayControl}
      </div>
      {editing && (
        <form
          className="planner-form plan-heading-editor"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            const next = draft.trim();
            if (next === value || (await save(next))) close();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !busy) {
              event.preventDefault();
              close();
            }
          }}
        >
          <input
            aria-label={label}
            autoFocus
            type={type}
            value={draft}
            maxLength={type === "text" ? 200 : undefined}
            required={title || type === "date"}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={close}
          >
            {tr("Cancel")}
          </button>
          <button type="submit" disabled={busy || (title && !draft.trim())}>
            {tr("Save")}
          </button>
        </form>
      )}
    </div>
  );
}

import type { ServiceInput, ServicePlan } from "@church/planning-model";
import { HeadingField } from "./HeadingField";
import { t as tr } from "./i18n";
import { formatServiceDate } from "./service-date";

type HeadingFields = Pick<
  ServiceInput,
  "title" | "serviceDate" | "startTime" | "location"
>;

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
            plan.serviceDate
              ? formatServiceDate(plan.serviceDate)
              : tr("Service date")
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

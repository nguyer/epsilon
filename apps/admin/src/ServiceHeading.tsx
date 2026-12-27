import { useOfflineSession } from "./auth";
import type {
  ServiceInput,
  ServicePlan,
  ServiceType,
} from "@church/planning-model";
import { useConfirmation } from "./Confirmation";
import { HeadingField } from "./HeadingField";
import { t as tr } from "./i18n";
import { formatServiceDate } from "./service-date";

type HeadingFields = Pick<
  ServiceInput,
  "title" | "serviceDate" | "startTime" | "location" | "serviceTypeId"
>;

export function ServiceHeading({
  plan,
  types,
  editable,
  busy,
  save,
}: {
  plan: ServicePlan;
  types: ServiceType[];
  editable: boolean;
  busy: boolean;
  save: (values: Partial<HeadingFields>) => Promise<boolean>;
}) {
  const offline = useOfflineSession() || "creation" in plan;
  const confirmAction = useConfirmation();
  const options = plan.isTemplate
    ? types
    : [{ id: "", name: tr("No service type") }, ...types];
  const typeId = plan.serviceTypeId ?? "";
  const currentType = options.find(({ id }) => id === typeId);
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
      {currentType && (
        <HeadingField
          label={tr("Service type")}
          icon="lyricsSheet"
          value={typeId}
          text={currentType.name}
          options={options}
          editable={editable && !offline && options.length > 1}
          busy={busy}
          save={async (id) => {
            const next = options.find((option) => option.id === id);
            if (!next) return false;
            const confirmed = await confirmAction(
              plan.isTemplate
                ? tr(
                    "Change the template’s service type to “{v0}”? Slide themes, breaks and outputs may change. Services already created will keep their current type.",
                    { v0: next.name },
                  )
                : tr(
                    "Change the service type to “{v0}”? Slide themes, breaks and outputs may change.",
                    { v0: next.name },
                  ),
            );
            return confirmed && save({ serviceTypeId: id || null });
          }}
        />
      )}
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

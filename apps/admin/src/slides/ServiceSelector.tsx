import { AnimatedDetails } from "../AnimatedDetails";
import { t as tr } from "../i18n";
import { formatServiceDate } from "../service-date";
import { SidebarRow } from "./SidebarRow";
import type { ServicePlan } from "@church/planning-model";
import { groupServices, localDate } from "./service-groups";
import { useEffect, useState } from "react";
export function ServiceSelector({
  services,
  selected,
  choose,
  disabled,
}: {
  services: ServicePlan[];
  selected: string;
  choose: (id: string) => void;
  disabled: boolean;
}) {
  const [today, setToday] = useState(localDate);
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const update = () => setToday(localDate());
    const timer = setTimeout(update, midnight.getTime() - Date.now() + 100);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [today]);
  const groups = groupServices(services, today);
  return (
    <aside className="slides-service-selector" aria-label={tr("Services")}>
      <div id="slides-services-list">
        {(
          [
            { name: tr("Today's Services"), key: "today", open: true },
            { name: tr("Upcoming Services"), key: "upcoming", open: true },
            { name: tr("Previous Services"), key: "previous", open: false },
          ] as const
        )
          .filter((g) => g.key !== "today" || groups.today.length > 0)
          .map((group) => (
            <AnimatedDetails
              key={group.key}
              className="service-list-group"
              defaultOpen={group.open}
              heading={
                <>
                  {group.name}{" "}
                  <span className="service-count">
                    {groups[group.key].length}
                  </span>
                </>
              }
            >
              {groups[group.key].map((service) => (
                <SidebarRow
                  pointerSelectionOnly
                  key={service.id}
                  title={service.title}
                  selected={selected === service.id}
                  disabled={disabled}
                  onClick={() => choose(service.id)}
                  detail={tr("{v0}{v1}{v2}", {
                    v0: formatServiceDate(service.serviceDate),
                    v1: service.startTime
                      ? ` · ${service.startTime}`
                      : tr(" · Time not set"),
                    v2: service.archivedAt ? tr(" · Archived") : "",
                  })}
                />
              ))}
              {!groups[group.key].length && <p>{tr("No services.")}</p>}
            </AnimatedDetails>
          ))}
        <AnimatedDetails
          className="service-list-group"
          heading={
            <>
              {tr("Templates")}{" "}
              <span className="service-count">
                {services.filter((s) => s.isTemplate).length}
              </span>
            </>
          }
        >
          {services
            .filter((s) => s.isTemplate)
            .sort((a, b) => a.title.localeCompare(b.title))
            .map((service) => (
              <SidebarRow
                pointerSelectionOnly
                key={service.id}
                title={service.title}
                selected={selected === service.id}
                disabled={disabled}
                onClick={() => choose(service.id)}
                detail={service.startTime ?? tr("Template")}
              />
            ))}
          {!services.some((s) => s.isTemplate) && <p>{tr("No templates.")}</p>}
        </AnimatedDetails>
      </div>
    </aside>
  );
}

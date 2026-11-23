import { ServiceTypeFilter, useServiceTypeFilter } from "../ServiceTypeFilter";
import { matchesServiceType } from "../service-type-filter";
import { SidebarRow } from "./SidebarRow";
import type { ServiceType, ServicePlan } from "@church/planning-model";
import { groupServices, localDate } from "./service-groups";
import { useEffect, useState } from "react";
export function ServiceSelector({
  services,
  selected,
  choose,
  disabled,
  scope = "slides",
  serviceTypes,
}: {
  services: ServicePlan[];
  selected: string;
  choose: (id: string) => void;
  disabled: boolean;
  scope?: string;
  serviceTypes?: ServiceType[];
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
  const typeFilter = useServiceTypeFilter(scope, serviceTypes);
  const visibleServices = services.filter((s) =>
    matchesServiceType(s, typeFilter.selection),
  );
  const groups = groupServices(visibleServices, today);
  return (
    <aside className="slides-service-selector" aria-label="Services">
      <ServiceTypeFilter
        filter={typeFilter}
        disabled={disabled}
        heading={<h2>Services</h2>}
      />
      <div id="slides-services-list">
        {(
          [
            { name: "Today's Services", key: "today", open: true },
            { name: "Upcoming Services", key: "upcoming", open: true },
            { name: "Previous Services", key: "previous", open: false },
          ] as const
        )
          .filter((g) => g.key !== "today" || groups.today.length > 0)
          .map((group) => (
            <details key={group.key} open={group.open}>
              <summary>
                {group.name} <span>{groups[group.key].length}</span>
              </summary>
              <div>
                {groups[group.key].map((service) => (
                  <SidebarRow
                    key={service.id}
                    title={service.title}
                    selected={selected === service.id}
                    disabled={disabled}
                    onClick={() => choose(service.id)}
                    detail={`${service.serviceDate}${service.startTime ? ` · ${service.startTime}` : " · Time not set"}${service.archivedAt ? " · Archived" : ""}`}
                  />
                ))}
                {!groups[group.key].length && <p>No services.</p>}
              </div>
            </details>
          ))}
        <details>
          <summary>
            Templates{" "}
            <span>{visibleServices.filter((s) => s.isTemplate).length}</span>
          </summary>
          <div>
            {visibleServices
              .filter((s) => s.isTemplate)
              .sort((a, b) => a.title.localeCompare(b.title))
              .map((service) => (
                <SidebarRow
                  key={service.id}
                  title={service.title}
                  selected={selected === service.id}
                  disabled={disabled}
                  onClick={() => choose(service.id)}
                  detail={service.startTime ?? "Template"}
                />
              ))}
            {!visibleServices.some((s) => s.isTemplate) && <p>No templates.</p>}
          </div>
        </details>
      </div>
    </aside>
  );
}

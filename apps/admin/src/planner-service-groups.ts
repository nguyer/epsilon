import type { ServicePlan } from "@church/planning-model";
import { groupServices, localDate } from "./slides/service-groups";
/** Plans uses the same local-calendar boundary and start-time ordering as Slides. */
export function plannerServiceGroups(
  services: ServicePlan[],
  today = localDate(),
) {
  const groups = groupServices(services, today);
  return {
    upcoming: [...groups.today, ...groups.upcoming],
    past: groups.previous,
  };
}

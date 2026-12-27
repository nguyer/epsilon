import type { ServicePlan } from "@church/planning-model";
import { appStorage } from "../platform/preferences";
export const defaults = {
  enabled: true,
  background: true,
  weeks: 2,
  limitGB: 0,
  assigned: true,
  audio: false,
  wifi: true,
  pins: [] as string[],
};
export type Options = typeof defaults;
export const preferenceKey = (user: string) => "epsilon.preparation." + user;
export function preferences(user: string): Options {
  try {
    return {
      ...defaults,
      ...JSON.parse(appStorage().getItem(preferenceKey(user)) ?? "{}"),
    };
  } catch {
    return defaults;
  }
}
export function pinned(user: string, id: string) {
  return preferences(user).pins.includes(id);
}
export function dateKey(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
export function selectUpcoming(
  plans: ServicePlan[],
  assigned: Set<string>,
  options: Options,
  now = new Date(),
) {
  const end = new Date(now);
  end.setDate(now.getDate() + options.weeks * 7);
  return plans
    .filter(
      (p) =>
        !p.isTemplate &&
        !p.archivedAt &&
        (options.pins.includes(p.id) ||
          (options.enabled &&
            !!p.serviceDate &&
            p.serviceDate >= dateKey(now) &&
            p.serviceDate <= dateKey(end) &&
            (!options.assigned || assigned.has(p.id)))),
    )
    .sort(
      (a, b) =>
        (a.serviceDate ?? "").localeCompare(b.serviceDate ?? "") ||
        (a.startTime ?? "").localeCompare(b.startTime ?? ""),
    );
}
export function allowAudio(options: Options, network?: string) {
  return options.audio && (!options.wifi || network === "wifi");
}

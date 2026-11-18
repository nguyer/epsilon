import type { ServicePlan } from "@church/planning-model";
export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function groupServices(services: ServicePlan[], today = localDate()) {
  const ascending = (a: ServicePlan, b: ServicePlan) =>
    (a.serviceDate ?? "").localeCompare(b.serviceDate ?? "") ||
    (a.startTime ?? "99:99").localeCompare(b.startTime ?? "99:99") ||
    a.title.localeCompare(b.title) ||
    a.id.localeCompare(b.id);
  services = services.filter((s) => !s.isTemplate);
  return {
    today: services.filter((s) => s.serviceDate === today).sort(ascending),
    upcoming: services
      .filter((s) => !!s.serviceDate && s.serviceDate > today)
      .sort(ascending),
    previous: services
      .filter((s) => !!s.serviceDate && s.serviceDate < today)
      .sort((a, b) => -ascending(a, b)),
  };
}

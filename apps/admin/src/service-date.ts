import { getLanguage, t as tr } from "./i18n";

export function formatServiceDate(date: string | null) {
  return date
    ? new Date(date + "T00:00:00Z").toLocaleDateString(getLanguage(), {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      })
    : tr("Template");
}

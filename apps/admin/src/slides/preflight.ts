export type Readiness = number | "attention" | "reconnecting";
export function validProgress(n: unknown): n is number | "attention" {
  return (
    n === "attention" ||
    (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100)
  );
}
export function readiness({
  stored,
  done,
  total,
  partial,
}: {
  stored: number;
  done: number;
  total: number;
  partial: number;
}): Readiness {
  if (stored === total) return 100;
  if (done === total) return "attention";
  return Math.min(99, Math.floor((100 * (stored + partial)) / total));
}
export function validReport(
  value: unknown,
): value is { revision: string; progress: number | "attention" } {
  return (
    !!value &&
    typeof value === "object" &&
    "revision" in value &&
    typeof value.revision === "string" &&
    value.revision.length <= 48 &&
    "progress" in value &&
    validProgress(value.progress)
  );
}

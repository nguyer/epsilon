import type { StaffingStatus } from "@church/planning-model";
import { t as tr } from "./i18n";
import "./staffing.css";
export function StaffingIndicator({
  status,
  id,
}: {
  status?: StaffingStatus;
  id?: string;
}) {
  if (!status || status === "empty") return null;
  const label =
    status === "declined"
      ? tr("Assignment declined")
      : status === "unassigned"
        ? tr("People still needed")
        : status === "unconfirmed"
          ? tr("Awaiting confirmation")
          : tr("All assignments confirmed");
  return (
    <span
      id={id}
      className={`staffing-indicator staffing-${status}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        {status === "confirmed" ? (
          <path d="m7.5 12 3 3 6-6" />
        ) : status === "unconfirmed" ? (
          <>
            <path d="M9.5 8.5a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4" />
            <path d="M12 16h.01" />
          </>
        ) : (
          <>
            <path d="M12 7v6" />
            <path d="M12 17h.01" />
          </>
        )}
      </svg>
    </span>
  );
}

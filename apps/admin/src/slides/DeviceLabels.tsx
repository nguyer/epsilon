import { AppIcon } from "../AppIcon";
import { t as tr } from "../i18n";
import type { DeviceLabel } from "./local-trust";
export function DevicesIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
      fill="none"
      aria-hidden="true"
    >
      <path d="M15 16H3.5A1.5 1.5 0 0 1 2 14.5v-9A1.5 1.5 0 0 1 3.5 4h13A1.5 1.5 0 0 1 18 5.5V9" />
      <path d="M9 16v4M5 20h8" />
      <rect x="15" y="9" width="7" height="12" rx="1.5" />
      <path d="M17.5 18.5h2" />
    </svg>
  );
}
export function SearchRadar() {
  return (
    <svg
      className="local-radar"
      aria-hidden="true"
      viewBox="0 0 28 28"
      stroke="currentColor"
      strokeWidth="1.5"
      fill="none"
      strokeLinecap="round"
    >
      <circle cx="14" cy="14" r="12" opacity=".7" />
      <circle cx="14" cy="14" r="7" opacity=".38" />
      <g>
        <path
          d="M14 14 3.61 8A12 12 0 0 1 14 2Z"
          fill="currentColor"
          stroke="none"
          opacity=".13"
        />
        <path
          d="M14 14 8 3.61A12 12 0 0 1 14 2Z"
          fill="currentColor"
          stroke="none"
          opacity=".19"
        />
        <path d="M14 14V2" strokeWidth="1.7" />
      </g>
      <circle cx="14" cy="14" r="1.15" fill="currentColor" />
      <circle className="local-echo" cx="14" cy="5.5" r="1.6" />
      <circle className="local-echo" cx="10" cy="20.8" r="1.6" />
    </svg>
  );
}
export function DeviceRow({
  name,
  kind,
  displayName,
  self,
  backup,
  service,
}: DeviceLabel & { self?: boolean; backup?: boolean; service?: string }) {
  const icon =
    kind ??
    (/ipad|tablet/i.test(name)
      ? "tablet"
      : /iphone|phone|android/i.test(name)
        ? "phone"
        : "desktop");
  return (
    <span className="local-host">
      <AppIcon
        name={
          icon === "phone" ? "phone" : icon === "tablet" ? "tablet" : "display"
        }
      />
      <span className="local-session">
        <strong>
          <bdi>{service || name}</bdi>
          {self && <span className="local-self">{tr("This device")}</span>}
          {backup && <span className="local-self">{tr("Backup host")}</span>}
        </strong>
        {(service || displayName) && (
          <small dir="auto">
            {service && <bdi>{name}</bdi>}
            {service && displayName && " · "}
            {displayName && <bdi>{displayName}</bdi>}
          </small>
        )}
      </span>
    </span>
  );
}

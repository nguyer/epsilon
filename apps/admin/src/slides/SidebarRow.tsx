import type { ReactNode } from "react";
export function SidebarRow({
  title,
  detail,
  icon,
  selected,
  disabled,
  onClick,
}: {
  title: string;
  detail: ReactNode;
  icon?: ReactNode;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`slides-sidebar-row ${selected ? "selected" : ""}`}
      aria-current={selected ? "page" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="service-item-title">
        {icon}
        <strong>{title}</strong>
      </span>
      <span className={`sidebar-row-detail ${icon ? "with-icon" : ""}`}>
        {detail}
      </span>
    </button>
  );
}

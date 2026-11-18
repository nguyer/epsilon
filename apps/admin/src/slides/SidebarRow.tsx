import { forwardRef, type ReactNode, type ButtonHTMLAttributes } from "react";
export const SidebarRow = forwardRef<
  HTMLButtonElement,
  {
    title: string;
    detail: ReactNode;
    icon?: ReactNode;
    selected: boolean;
    onClick: () => void;
  } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title" | "onClick">
>(function SidebarRow(
  {
    title,
    detail,
    icon,
    selected,
    disabled,
    onClick,
    className = "",
    ...buttonProps
  },
  ref,
) {
  return (
    <button
      {...buttonProps}
      ref={ref}
      className={`slides-sidebar-row ${selected ? "selected" : ""} ${className}`}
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
});

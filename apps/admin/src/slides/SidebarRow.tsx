import { forwardRef, type ReactNode, type ButtonHTMLAttributes } from "react";
export const SidebarRow = forwardRef<
  HTMLButtonElement,
  {
    title: string;
    detail: ReactNode;
    icon?: ReactNode;
    selected: boolean;
    pointerSelectionOnly?: boolean;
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
    onKeyDown,
    pointerSelectionOnly = false,
    className = "",
    ...buttonProps
  },
  ref,
) {
  return (
    <button
      {...buttonProps}
      ref={ref}
      className={`sidebar-entry slides-sidebar-row ${selected ? "selected" : ""} ${className}`}
      aria-current={selected ? "page" : undefined}
      disabled={disabled}
      onClick={onClick}
      onKeyDown={(event) => {
        if (
          pointerSelectionOnly &&
          ["Enter", " ", "ArrowUp", "ArrowDown"].includes(event.key)
        ) {
          event.preventDefault();
          return;
        }
        onKeyDown?.(event);
      }}
    >
      <span className="service-item-title">
        {icon}
        <strong title={title}>{title}</strong>
      </span>
      <span className={`sidebar-row-detail ${icon ? "with-icon" : ""}`}>
        {detail}
      </span>
    </button>
  );
});

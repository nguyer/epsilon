import { t as tr } from "./i18n";
import { Sidebar, useSidebar } from "./Sidebar";
import { AppIcon } from "./AppIcon";
import { appLinkTarget, openAppRoute } from "./routes";
import "./people.css";
export function WorkspaceTabs({
  items,
  value,
  choose,
  disabled = false,
  label,
}: {
  items: { id: string; label: string }[];
  value: string;
  choose: (id: string) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <nav className="people-tabs" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          disabled={disabled}
          aria-current={value === item.id ? "page" : undefined}
          className={value === item.id ? "selected" : ""}
          onClick={() => choose(item.id)}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}

export function WorkspaceSidebar({
  label,
  items,
  active,
  beforeNavigate,
  disabled = false,
}: {
  label: string;
  items: { id: string; label: string; href: string; icon: string }[];
  active: string;
  beforeNavigate?: () => Promise<boolean>;
  disabled?: boolean;
}) {
  const sidebar = useSidebar();
  return (
    <Sidebar>
      <nav className="workspace-navigation" aria-label={label}>
        {items.map((item) => (
          <a
            key={item.id}
            href={disabled ? undefined : item.href}
            role={disabled ? "link" : undefined}
            aria-disabled={disabled || undefined}
            aria-current={active === item.id ? "page" : undefined}
            onClick={(event) => {
              if (disabled) return;
              const path = appLinkTarget(event, false);
              if (!path) return;
              event.preventDefault();
              void (async () => {
                if (beforeNavigate && !(await beforeNavigate())) return;
                openAppRoute(path);
                sidebar?.closeSmall();
              })();
            }}
          >
            <AppIcon name={item.icon} />
            <span>{item.label}</span>
          </a>
        ))}
      </nav>
    </Sidebar>
  );
}

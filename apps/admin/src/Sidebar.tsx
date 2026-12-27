import "./page-slide-over.css";
import { t as tr } from "./i18n";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { SidebarResizePolicy } from "./sidebar-resize";
import { AppIcon } from "./AppIcon";
import { useCurrentUser, useOfflineSession, canAccess } from "./auth";
import {
  apps,
  appLinkProps,
  followAppLink,
  appLinkTarget,
  openAppRoute,
} from "./routes";
import "./sidebar.css";
const Context = createContext<ReturnType<typeof useStateModel> | null>(null);
function useStateModel(app: string) {
  const [small, setSmall] = useState(
    () => window.matchMedia("(max-width: 767px)").matches,
  );
  function initiallyOpen() {
    if (app === "slides" && /^\/slides\/?$/.test(location.pathname))
      return true;
    if (app === "charts") {
      return (
        /^\/charts\/?$/.test(location.pathname) &&
        !new URLSearchParams(location.search).get("service")
      );
    }
    return app !== "" && !small;
  }
  const [open, updateOpen] = useState(initiallyOpen);
  const [animate, setAnimate] = useState(true);
  // Changing the workspace must not remount the account's sync queues.
  const [workspace, setWorkspace] = useState(app);
  if (workspace !== app) {
    setWorkspace(app);
    updateOpen(initiallyOpen());
    setAnimate(true);
  }
  const setOpen = (next: boolean, animate = true) => {
    setAnimate(animate);
    updateOpen(next);
  };
  const overlay = small || app === "charts";
  const toggleRef = useRef<HTMLButtonElement>(null),
    id = useId();
  const closeSmall = () => {
    if (overlay) {
      setOpen(false);
      toggleRef.current?.focus();
    }
  };
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const angle = () =>
      window.screen.orientation?.angle ??
      (window as Window & { orientation?: number }).orientation;
    const policy = new SidebarResizePolicy(angle());
    const rotated = () => {
      policy.rotated(angle(), Date.now());
    };
    const changed = () => {
      // Commit alongside the breakpoint change, before an overlay frame can paint.
      flushSync(() => {
        setAnimate(false);
        setSmall(media.matches);
        if (app === "charts") return;
        const next = policy.resized(media.matches, angle(), Date.now());
        if (next !== null) updateOpen(next);
      });
    };
    media.addEventListener("change", changed);
    window.screen.orientation?.addEventListener("change", rotated);
    window.addEventListener("orientationchange", rotated);
    return () => {
      media.removeEventListener("change", changed);
      window.screen.orientation?.removeEventListener("change", rotated);
      window.removeEventListener("orientationchange", rotated);
    };
  }, [app]);
  useEffect(() => {
    if (!overlay || !open) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeSmall();
    };
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!target.closest(".app-sidebar,.hamburger-toggle")) setOpen(false);
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
    };
  }, [overlay, open]);
  return { small, overlay, open, animate, setOpen, closeSmall, toggleRef, id };
}
export function SidebarProvider({
  children,
  app = location.pathname.split("/")[1] ?? "",
}: {
  children: ReactNode;
  app?: string;
}) {
  const value = useStateModel(app);
  return (
    <Context.Provider value={value}>
      <div
        className="responsive-shell"
        data-sidebar-open={value.open}
        data-sidebar-small={value.small}
        data-sidebar-animate={value.animate}
      >
        {children}
      </div>
    </Context.Provider>
  );
}
export const useSidebar = () => useContext(Context);
export function SidebarToggle() {
  const sidebar = useSidebar();
  if (!sidebar) return null;
  return (
    <button
      className="secondary toolbar-icon-button hamburger-toggle"
      type="button"
      aria-label={sidebar.open ? tr("Hide sidebar") : tr("Show sidebar")}
      title={sidebar.open ? tr("Hide sidebar") : tr("Show sidebar")}
      aria-expanded={sidebar.open}
      aria-controls={sidebar.id}
      ref={sidebar.toggleRef}
      onClick={() => sidebar.setOpen(!sidebar.open)}
    >
      <AppIcon name="hamburger" />
    </button>
  );
}
export function Sidebar({
  children,
  beforeNavigate,
}: {
  children: ReactNode;
  beforeNavigate?: () => Promise<boolean>;
}) {
  const sidebar = useSidebar();
  return (
    <>
      {sidebar?.overlay && (
        <button
          type="button"
          className="sidebar-scrim"
          data-no-press-feedback
          data-open={sidebar.open}
          aria-label={tr("Close sidebar")}
          inert={!sidebar.open}
          tabIndex={-1}
          onClick={sidebar.closeSmall}
        />
      )}
      <div
        className="app-sidebar"
        id={sidebar?.id}
        data-open={sidebar?.open ?? true}
        inert={sidebar ? !sidebar.open : false}
        aria-hidden={sidebar ? !sidebar.open : false}
      >
        <div className="app-sidebar-panel">
          <a
            className="sidebar-entry sidebar-home"
            href="/"
            aria-current={location.pathname === "/" ? "page" : undefined}
            onClick={async (event) => {
              const path = appLinkTarget(event, false);
              if (!path) return;
              event.preventDefault();
              if (beforeNavigate && !(await beforeNavigate())) return;
              sidebar?.closeSmall();
              openAppRoute(path);
            }}
          >
            <AppIcon name="bible" />
            {tr("Home")}
          </a>
          {children}
        </div>
      </div>
    </>
  );
}
export function SidebarLevels({
  items,
  services,
  showItems,
}: {
  items: ReactNode;
  services: ReactNode;
  showItems: boolean;
}) {
  return (
    <div className="sidebar-levels">
      <section
        className="sidebar-level"
        inert={showItems}
        aria-hidden={showItems}
      >
        {services}
      </section>
      <section
        className="sidebar-level page-slide-over"
        inert={!showItems}
        aria-hidden={!showItems}
      >
        {items}
      </section>
    </div>
  );
}
export function SidebarBack({
  onClick,
  label = tr("Services"),
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      className="sidebar-entry sidebar-back"
      onClick={onClick}
    >
      <AppIcon name="back" />
      <span>{label}</span>
    </button>
  );
}
export function AppNavigation() {
  const user = useCurrentUser();
  const offline = useOfflineSession();
  return (
    <nav className="sidebar-app-navigation" aria-label={tr("Apps")}>
      {apps
        .filter((app) => canAccess(user, app.path.slice(1)))
        .map((app) => (
          <a
            key={app.path}
            className="sidebar-entry"
            {...appLinkProps(app.path, offline)}
            onClick={(event) => followAppLink(event, offline)}
          >
            <AppIcon name={app.icon} />
            {app.name}
          </a>
        ))}
    </nav>
  );
}

import { useEffect, useRef, useState } from "react";
import { apps, appHref } from "./routes";
import "./launcher.css";
const paths: Record<string, string> = {
  calendar: "M4 5h16v16H4ZM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 18h2",
  music:
    "M9 18V5l11-2v13M9 8l11-2M3 18a3 3 0 1 0 6 0 3 3 0 0 0-6 0M14 16a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  book: "M12 5C8 3 5 3 2 4v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-3-1-6-1-10 1v15",
  slides: "M3 4h18v13H3ZM12 17v5M7 22h10M7 8h10M7 12h7",
  user: "M8 7a4 4 0 1 0 8 0 4 4 0 0 0-8 0M4 21v-2a8 8 0 0 1 16 0v2",
};
export function AppLauncher({
  beforeLeave,
}: {
  beforeLeave?: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false),
    [leaving, setLeaving] = useState(false);
  const host = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!host.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="app-launcher" ref={host}>
      <button
        ref={button}
        type="button"
        className="app-launcher-toggle secondary"
        aria-label="Apps"
        title="Apps"
        aria-expanded={open}
        aria-controls="app-launcher-links"
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {[3, 10, 17].flatMap((x) =>
            [3, 10, 17].map((y) => (
              <rect
                key={`${x}-${y}`}
                x={x}
                y={y}
                width="4"
                height="4"
                rx="0.5"
              />
            )),
          )}
        </svg>
      </button>
      {open && (
        <nav
          id="app-launcher-links"
          className="app-launcher-links"
          aria-label="Apps"
        >
          <span className="launcher-heading">APPS</span>
          <div>
            {apps.map((app) => (
              <a
                key={app.path}
                href={appHref(app.path)}
                aria-current={
                  location.pathname.startsWith(app.path) ? "page" : undefined
                }
                aria-disabled={leaving}
                onClick={async (e) => {
                  if (leaving) {
                    e.preventDefault();
                    return;
                  }
                  if (
                    beforeLeave &&
                    !e.ctrlKey &&
                    !e.metaKey &&
                    !e.shiftKey &&
                    e.button === 0
                  ) {
                    e.preventDefault();
                    setLeaving(true);
                    try {
                      if (await beforeLeave())
                        location.assign(appHref(app.path));
                      else setOpen(false);
                    } finally {
                      setLeaving(false);
                    }
                  }
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={paths[app.icon]} />
                </svg>
                <span>{app.name}</span>
              </a>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}

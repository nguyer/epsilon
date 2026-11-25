import { t as tr } from "./i18n";
import { useEffect, useId, useRef, useState } from "react";
import { UserAvatar } from "./UserAvatar";
import { AppIcon } from "./AppIcon";
import { signOut, useCurrentUser } from "./auth";
export function AccountMenu({
  beforeLeave,
}: {
  beforeLeave?: () => Promise<boolean>;
}) {
  const user = useCurrentUser(),
    id = useId();
  const host = useRef<HTMLDivElement>(null),
    toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  async function leave(action: () => void | Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!beforeLeave || (await beforeLeave())) await action();
    } catch {
      setError(tr("Could not leave this page. Please try again."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="account-menu" ref={host}>
      <button
        type="button"
        className="secondary account-menu-toggle"
        ref={toggle}
        aria-label={tr("User menu")}
        title={tr("Signed in as {v0}", { v0: user?.name ?? "user" })}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {user?.photoVersion ? (
          <UserAvatar user={user} own />
        ) : (
          <AppIcon name="user" />
        )}
      </button>
      {open && (
        <nav className="account-menu-panel" aria-label={tr("Account")} id={id}>
          <a
            className="account-menu-item"
            href="/"
            aria-disabled={busy}
            onClick={(event) => {
              if (busy) {
                event.preventDefault();
                return;
              }
              if (
                beforeLeave &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                event.button === 0
              ) {
                event.preventDefault();
                void leave(() => location.assign("/"));
              }
            }}
          >
            <AppIcon name="bible" />
            <span>{tr("My home")}</span>
          </a>
          <a
            className="account-menu-item"
            href="/account"
            aria-disabled={busy}
            onClick={(event) => {
              if (busy) {
                event.preventDefault();
                return;
              }
              if (
                beforeLeave &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                event.button === 0
              ) {
                event.preventDefault();
                void leave(() => location.assign("/account"));
              }
            }}
          >
            <AppIcon name="user" />
            <span>{tr("My Account")}</span>
          </a>
          <button
            type="button"
            className="account-menu-item"
            disabled={busy}
            onClick={() => void leave(signOut)}
          >
            <AppIcon name="exit" />
            <span>{tr("Sign out")}</span>
          </button>
          {error && <p role="alert">{error}</p>}
        </nav>
      )}
    </div>
  );
}

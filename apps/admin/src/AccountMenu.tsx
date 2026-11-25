import { t as tr } from "./i18n";
import { useId, useState } from "react";
import { useToolbarPopout } from "./useToolbarPopout";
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
  const { open, hostProps, triggerProps } = useToolbarPopout();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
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
    <div className="account-menu" {...hostProps}>
      <button
        type="button"
        className="secondary account-menu-toggle"
        {...triggerProps}
        aria-label={tr("User menu")}
        title={tr("Signed in as {v0}", { v0: user?.name ?? "user" })}
        aria-controls={id}
      >
        {user?.photoVersion ? (
          <UserAvatar user={user} own />
        ) : (
          <AppIcon name="user" />
        )}
      </button>
      <nav
        inert={!open}
        className="account-menu-panel"
        aria-label={tr("Account")}
        id={id}
      >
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
    </div>
  );
}

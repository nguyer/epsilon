import { platform } from "./platform";
import { t as tr } from "./i18n";
import { useId, useState } from "react";
import { useToolbarPopout } from "./useToolbarPopout";
import { UserAvatar } from "./UserAvatar";
import { AppIcon } from "./AppIcon";
import { signOut, useCurrentUser } from "./auth";
import { appLinkTarget, openAppRoute } from "./routes";
export function AccountMenu({
  beforeLeave,
}: {
  beforeLeave?: () => Promise<boolean>;
}) {
  const user = useCurrentUser(),
    id = useId();
  const { open, close, hostProps, triggerProps } = useToolbarPopout();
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
        className="secondary toolbar-icon-button account-menu-toggle"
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
      <div
        inert={!open}
        className="account-menu-panel menu-surface context-menu animated-popout"
        role="navigation"
        aria-label={tr("Account")}
        id={id}
      >
        <a
          className="menu-item"
          href="/account"
          aria-disabled={busy}
          onClick={(event) => {
            if (busy) {
              event.preventDefault();
              return;
            }
            const path = appLinkTarget(event, false);
            if (!path) return;
            event.preventDefault();
            void leave(() => {
              close();
              openAppRoute(path);
            });
          }}
        >
          <AppIcon name="user" />
          <span>{tr("My Account")}</span>
        </a>
        {platform.accounts && (
          <button
            type="button"
            className="menu-item"
            disabled={busy}
            onClick={() =>
              void leave(async () => {
                await platform.accounts?.postMessage({ action: "open" });
                close();
              })
            }
          >
            <AppIcon name="switchAccounts" />
            <span>{tr("Switch accounts")}</span>
          </button>
        )}
        <button
          type="button"
          className="menu-item"
          disabled={busy}
          onClick={() => void leave(signOut)}
        >
          <AppIcon name="exit" />
          <span>{tr("Sign out")}</span>
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}

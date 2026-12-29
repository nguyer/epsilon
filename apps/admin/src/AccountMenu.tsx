import { accountDisplayName } from "./access";
import { platform } from "./platform";
import { t as tr, useLanguage } from "./i18n";
import { useConfirmation } from "./Confirmation";
import {
  createContext,
  useContext,
  useId,
  useState,
  type MouseEvent,
} from "react";
import { useToolbarPopout } from "./useToolbarPopout";
import { UserAvatar } from "./UserAvatar";
import { AppIcon } from "./AppIcon";
import { signOut, useCurrentUser, useOfflineSession } from "./auth";
import { appLinkProps, appLinkTarget, openAppRoute } from "./routes";
export const HostingPresentation = createContext(false);
export function AccountMenu({
  beforeLeave,
}: {
  beforeLeave?: () => Promise<boolean>;
}) {
  const hosting = useContext(HostingPresentation);
  const confirm = useConfirmation();
  const language = useLanguage();
  const offline = useOfflineSession();
  const settings = appLinkProps("/settings", offline);
  const user = useCurrentUser(),
    id = useId();
  const { open, close, hostProps, triggerProps } = useToolbarPopout({
    openOnHover: false,
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function leave(action: () => void | Promise<void>, path?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (
        !path &&
        hosting &&
        !(await confirm(
          tr(
            "Changing accounts or signing out will end this shared presentation. Continue?",
          ),
        ))
      )
        return;
      if (!beforeLeave || (await beforeLeave())) await action();
    } catch {
      setError(tr("Could not leave this page. Please try again."));
    } finally {
      setBusy(false);
    }
  }
  function navigate(event: MouseEvent<HTMLAnchorElement>) {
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
    }, path);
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
        {user?.photoVersion && (!offline || user.photoThumbnail) ? (
          <UserAvatar user={user} own thumbnail={user.photoThumbnail} />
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
        {user && (
          <div className="account-menu-identity">
            <strong>{accountDisplayName(user)}</strong>
            {user.churchName && <span>{user.churchName}</span>}
          </div>
        )}
        <a
          className="menu-item"
          href="/account"
          aria-disabled={busy}
          onClick={navigate}
        >
          <AppIcon name="settings" />
          <span>{tr("Settings")}</span>
        </a>
        <a
          className="menu-item"
          href={
            language === "es"
              ? "https://nguyer.github.io/epsilon/es-419"
              : "https://nguyer.github.io/epsilon/"
          }
          target="_blank"
          rel="noopener noreferrer"
          onClick={close}
        >
          <AppIcon name="help" />
          <span>{tr("Help")}</span>
        </a>
        {user?.userType === "Admin" && (
          <a
            className="menu-item"
            {...settings}
            aria-disabled={settings["aria-disabled"] || busy}
            onClick={settings.href ? navigate : undefined}
          >
            <AppIcon name="server" />
            <span>{tr("System settings")}</span>
          </a>
        )}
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

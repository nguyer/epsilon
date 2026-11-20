import type { ReactNode } from "react";
import { AppIcon } from "./AppIcon";
import { AppLauncher } from "./AppLauncher";
import { useCurrentUser, signOut } from "./auth";
import { apps } from "./routes";
export function AppBrand({ app }: { app: string }) {
  const entry = apps.find((a) => a.path === "/" + app),
    name = app === "home" ? "εpsilon" : (entry?.name ?? "System settings");
  return (
    <div className="app-brand">
      <AppIcon name={app === "home" ? "bible" : (entry?.icon ?? "settings")} />
      <h1>{name}</h1>
    </div>
  );
}
export function AccountToolbar({
  beforeLeave,
  children,
  status,
  beforeApps,
}: {
  beforeLeave?: () => Promise<boolean>;
  children?: ReactNode;
  status?: ReactNode;
  beforeApps?: ReactNode;
}) {
  const user = useCurrentUser();
  return (
    <div className="account-toolbar">
      {status}
      <span
        className="account-user"
        role="img"
        aria-label={`Signed in as ${user?.name ?? "user"}`}
        title={`Signed in as ${user?.name ?? "user"}`}
      >
        <AppIcon name="user" />
      </span>
      {beforeApps}
      <AppLauncher beforeLeave={beforeLeave} />
      {children}
      <button
        type="button"
        className="secondary account-logout"
        aria-label="Sign out"
        title="Sign out"
        onClick={() => {
          void (async () => {
            if (!beforeLeave || (await beforeLeave())) await signOut();
          })();
        }}
      >
        <AppIcon name="exit" />
      </button>
    </div>
  );
}

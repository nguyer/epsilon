import { t as tr } from "./i18n";
import { SidebarToggle } from "./Sidebar";
import type { ReactNode } from "react";
import { AppIcon } from "./AppIcon";
import { AppLauncher } from "./AppLauncher";
import { AccountMenu } from "./AccountMenu";
import { apps } from "./routes";
export function AppBrand({ app }: { app: string }) {
  const entry = apps.find((a) => a.path === "/" + app),
    name =
      app === "home"
        ? "εpsilon"
        : app === "account"
          ? tr("My Account")
          : (entry?.name ?? tr("System settings"));
  return (
    <div className="app-brand">
      <SidebarToggle />
      <AppIcon
        name={
          app === "home"
            ? "bible"
            : app === "account"
              ? "user"
              : (entry?.icon ?? "settings")
        }
      />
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
  return (
    <div className="account-toolbar">
      {status}
      {beforeApps}
      {children}
      <AppLauncher beforeLeave={beforeLeave} />
      <AccountMenu beforeLeave={beforeLeave} />
    </div>
  );
}

import { t as tr } from "./i18n";
import { SidebarToggle } from "./Sidebar";
import type { ReactNode } from "react";
import { AppLauncher } from "./AppLauncher";
import { AccountMenu } from "./AccountMenu";
import { apps } from "./routes";
export function AppBrand({
  app,
  title,
  leading,
  beforeLeave,
  showSidebar = true,
}: {
  app: string;
  title?: string;
  leading?: ReactNode;
  showSidebar?: boolean;
  beforeLeave?: () => Promise<boolean>;
}) {
  const entry = apps.find((a) => a.path === "/" + app),
    name =
      app === "home"
        ? "εpsilon"
        : app === "account"
          ? tr("My Account")
          : (entry?.name ?? tr("System settings"));
  return (
    <div className="app-brand">
      {leading ?? (showSidebar && <SidebarToggle />)}
      <AppLauncher
        name={title ?? name}
        beforeLeave={beforeLeave}
        icon={
          app === "home"
            ? "bible"
            : app === "account"
              ? "user"
              : (entry?.icon ?? "settings")
        }
      />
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
      <AccountMenu beforeLeave={beforeLeave} />
    </div>
  );
}

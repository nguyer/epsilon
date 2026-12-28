import { t as tr } from "./i18n";
import { SidebarToggle } from "./Sidebar";
import type { ReactNode } from "react";
import { AppIcon } from "./AppIcon";
import "./launcher.css";
import { AccountMenu } from "./AccountMenu";
import { apps } from "./routes";
export function AppBrand({
  app,
  churchName,
  title,
  leading,
  showSidebar = true,
}: {
  app: string;
  churchName?: string | null;
  title?: string;
  leading?: ReactNode;
  showSidebar?: boolean;
}) {
  const entry = apps.find((a) => a.path === "/" + app),
    name =
      app === "home"
        ? "εpsilon"
        : app === "account"
          ? tr("Settings")
          : (entry?.name ?? tr("System settings"));
  return (
    <div className="app-brand">
      {leading ?? (showSidebar && <SidebarToggle />)}
      <h1>
        <AppIcon
          name={
            app === "home"
              ? "bible"
              : app === "account"
                ? "settings"
                : (entry?.icon ?? "server")
          }
        />
        <span>{title ?? name}</span>
        {churchName && (
          <span className="church-name" title={churchName}>
            {churchName}
          </span>
        )}
      </h1>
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

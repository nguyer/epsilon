import { MyAssignments } from "./MyAssignments";
import { t as tr } from "./i18n";
import { Sidebar, AppNavigation } from "./Sidebar";
import { AccountToolbar, AppBrand } from "./AppHeader";
import { AppIcon } from "./AppIcon";
import { useCurrentUser, canAccess } from "./auth";
import { apps, appHref } from "./routes";
import "./home.css";

export function Home() {
  const user = useCurrentUser();
  return (
    <div className="epsilon-shell">
      <header>
        <AppBrand app="home" />
        <AccountToolbar />
      </header>
      <div className="home-workspace">
        <Sidebar>
          <AppNavigation />
        </Sidebar>
        <main className="epsilon-home">
          <nav className="home-apps" aria-label={tr("Apps")}>
            {apps
              .filter((app) => canAccess(user, app.path.slice(1)))
              .map((app) => (
                <a key={app.path} href={appHref(app.path)} className="home-app">
                  <AppIcon name={app.icon} />
                  <span>{app.name}</span>
                </a>
              ))}
          </nav>
          <MyAssignments />
          <div className="home-wordmark" aria-hidden="true">
            εpsilon
          </div>
        </main>
      </div>
    </div>
  );
}

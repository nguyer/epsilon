import { AppSyncMenu } from "./DownloadMenu";
import {
  HomeNotificationPrompt,
  isInstalledPwa,
} from "./PushNotificationSettings";
import { MyAssignments } from "./MyAssignments";
import { t as tr } from "./i18n";
import { Sidebar, AppNavigation } from "./Sidebar";
import { AccountToolbar, AppBrand } from "./AppHeader";
import { AppIcon } from "./AppIcon";
import { useCurrentUser, useOfflineSession, canAccess } from "./auth";
import { apps, appLinkProps, followAppLink } from "./routes";
import "./home.css";

export function Home() {
  const user = useCurrentUser();
  const offline = useOfflineSession();
  return (
    <div className="epsilon-shell">
      <header>
        <AppBrand app="home" churchName={user?.churchName} />
        <AccountToolbar>
          <AppSyncMenu />
        </AccountToolbar>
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
                <a
                  key={app.path}
                  {...appLinkProps(app.path, offline)}
                  onClick={(event) => followAppLink(event, offline)}
                  className="home-app"
                >
                  <AppIcon name={app.icon} />
                  <span>{app.name}</span>
                </a>
              ))}
          </nav>
          <MyAssignments />
          {user && !offline && isInstalledPwa() && (
            <HomeNotificationPrompt key={user.id} userId={user.id} />
          )}
          <div className="home-wordmark" aria-hidden="true">
            εpsilon
          </div>
        </main>
      </div>
    </div>
  );
}

import { t as tr } from "./i18n";
import { LanguageBoundary } from "./i18n";
import { LanguageSettings } from "./LanguageSettings";
import { registerOfflineShell } from "./offline/shell";
import { MediaLibrary } from "./MediaLibrary";
import { LoadingShell } from "./LoadingShell";
import { AppBrand, AccountToolbar } from "./AppHeader";
import { Home } from "./Home";
import { AuthGate, useOfflineSession, useCurrentUser, canAccess } from "./auth";
import { People } from "./People";
import React, {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./platform.css";
import { api } from "./api";
import { canonicalRoute, offlineNavigationEvent } from "./routes";
const loadCharts = () => import("./musician/MusicianView");
const loadSlides = () => import("./slides/SlidesApp");
const MusicianView = lazy(() =>
  loadCharts().then((module) => ({
    default: module.MusicianView,
  })),
);
const SlidesApp = lazy(() =>
  loadSlides().then((m) => ({ default: m.SlidesApp })),
);
const ConfidenceScreen = lazy(() =>
  import("./slides/ConfidenceMonitor").then((module) => ({
    default: module.ConfidenceScreen,
  })),
);
const AudienceScreen = lazy(() =>
  loadSlides().then((m) => ({ default: m.AudienceScreen })),
);
import { ServicePlanner } from "./ServicePlanner";
import { SongsLibrary, type SongsLibraryHandle } from "./SongsLibrary";
function App() {
  const songEditor = useRef<SongsLibraryHandle>(null);
  const offline = useOfflineSession();
  const [readOnly, setReadOnly] = useState(false);
  useEffect(() => {
    if (offline) return;
    void api<{ readOnly: boolean }>("/runtime")
      .then((r) => setReadOnly(r.readOnly))
      .catch(() => {});
  }, [offline]);
  const path = location.pathname;
  const output =
    /^\/slides\/services\/([0-9a-f-]{36})\/(audience|confidence)$/.exec(path);
  if (output)
    return (
      <Suspense fallback={<LoadingShell />}>
        {output[2] === "confidence" ? (
          <ConfidenceScreen serviceId={output[1]} />
        ) : (
          <AudienceScreen serviceId={output[1]} />
        )}
      </Suspense>
    );
  if (path.startsWith("/slides"))
    return (
      <Suspense fallback={<LoadingShell />}>
        <SlidesApp exit={() => location.assign("/songs")} />
      </Suspense>
    );
  if (path.startsWith("/charts"))
    return (
      <Suspense fallback={<LoadingShell />}>
        <MusicianView exit={() => location.assign("/songs")} />
      </Suspense>
    );
  const plans = path.startsWith("/plans");
  const beforeLeave = plans
    ? undefined
    : () => songEditor.current?.beforeLeave() ?? Promise.resolve(true);
  return (
    <>
      <header>
        <AppBrand app={plans ? "plans" : "songs"} beforeLeave={beforeLeave} />
        <AccountToolbar beforeLeave={beforeLeave} />
      </header>
      {plans ? (
        <ServicePlanner
          readOnly={readOnly}
          openSong={(songId, arrangementId) =>
            location.assign(
              `/songs/${songId}${arrangementId ? `?arrangement=${arrangementId}` : ""}`,
            )
          }
        />
      ) : (
        <SongsLibrary ref={songEditor} readOnly={readOnly} />
      )}
    </>
  );
}
const canonical = canonicalRoute(new URL(location.href));
if (canonical !== location.pathname + location.search)
  history.replaceState(null, "", canonical);
function Root() {
  if (location.pathname === "/") return <HomeRoute />;
  if (location.pathname === "/people") return <People />;
  if (location.pathname === "/settings" || location.pathname === "/account")
    return <LanguageSettings system={location.pathname === "/settings"} />;
  if (location.pathname === "/media") return <MediaLibrary />;
  if (
    !/^\/(?:songs(?:\/[0-9a-f-]{36})?|plans(?:\/services\/[0-9a-f-]{36})?|charts(?:\/(?:services|songs)\/[0-9a-f-]{36})?(?:\/settings)?|slides(?:\/services\/[0-9a-f-]{36})?(?:\/(?:settings|audience|confidence|themes(?:\/[0-9a-f-]{36})?))?)\/?$/.test(
      location.pathname,
    )
  )
    return (
      <>
        <header>
          <AppBrand app="home" title={tr("Page not found")} />
          <AccountToolbar />
        </header>
        <p className="content">{tr("Choose an app to continue.")}</p>
      </>
    );
  return <App />;
}
function HomeRoute() {
  const user = useCurrentUser();
  const offline = useOfflineSession();
  const charts = canAccess(user, "charts");
  const slides = canAccess(user, "slides");
  useEffect(() => {
    if (offline) return;
    if (charts) void loadCharts().catch(() => {});
    if (slides) void loadSlides().catch(() => {});
  }, [offline, charts, slides]);
  return <Home />;
}

function subscribeToNavigation(listener: () => void) {
  window.addEventListener(offlineNavigationEvent, listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener(offlineNavigationEvent, listener);
    window.removeEventListener("popstate", listener);
  };
}

function Application() {
  const path = useSyncExternalStore(
    subscribeToNavigation,
    () => location.pathname,
  );
  return (
    <AuthGate>
      <LanguageBoundary>
        {() => <Root key={path.split("/")[1]} />}
      </LanguageBoundary>
    </AuthGate>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Application />
  </React.StrictMode>,
);

function prepareOfflineShell() {
  void registerOfflineShell()?.catch(() => {
    /* Offline settings report installation failures. */
  });
}
window.addEventListener("online", prepareOfflineShell);
prepareOfflineShell();

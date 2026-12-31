import { useSessionStartup } from "./slides/useSessionRestart";
import { platform } from "./platform";
import { DeviceTrust, type Credential } from "./slides/local-trust";
import { appStorage } from "./platform/preferences";
import { AppSyncMenu } from "./DownloadMenu";
import { PlanSync } from "./offline/PlanSync";
import { t as tr } from "./i18n";
import { ConfirmationProvider } from "./Confirmation";
import { LanguageBoundary } from "./i18n";
import { SettingsSlotContext, type SettingsSlot } from "./settings-navigation";
import { GlobalSettings } from "./GlobalSettings";
import { registerOfflineShell } from "./offline/shell";
import { MediaLibrary } from "./MediaLibrary";
import { LoadingShell } from "./LoadingShell";
import { HostingPresentation } from "./AccountMenu";
import { AppBrand, AccountToolbar } from "./AppHeader";
import { Home } from "./Home";
import { AuthGate, useOfflineSession, useCurrentUser, canAccess } from "./auth";
import { hasAppGrant } from "./access";
import { People } from "./People";
import React, {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  startTransition,
  type RefObject,
} from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./platform.css";
import { api } from "./api";
import {
  acceptRoutePosition,
  activeRoutePosition,
  appNavigationEvent,
  canonicalRoute,
  globalSettingsApp,
  openAppRoute,
  routePosition,
  type AppLeaveGuard,
} from "./routes";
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
import { SongsLibrary } from "./SongsLibrary";
type RouteProps = {
  path: string;
  route: string;
  editor: RefObject<AppLeaveGuard | null>;
};

function App({ path, route, editor }: RouteProps) {
  const offline = useOfflineSession();
  const user = useCurrentUser();
  const [planReady, setPlanReady] = useState<boolean>();
  const [readOnly, setReadOnly] = useState(false);
  useEffect(() => {
    if (offline) return;
    void api<{ readOnly: boolean }>("/runtime")
      .then((r) => setReadOnly(r.readOnly))
      .catch(() => {});
  }, [offline]);
  const output =
    /^\/slides\/services\/([0-9a-f-]{36})\/(audience|confidence)$/.exec(path);
  if (output)
    return output[2] === "confidence" ? (
      <ConfidenceScreen serviceId={output[1]} />
    ) : (
      <AudienceScreen serviceId={output[1]} />
    );
  if (path.startsWith("/charts"))
    return <MusicianView exit={() => openAppRoute("/songs")} />;
  const plans = path.startsWith("/plans");
  const beforeLeave = plans
    ? undefined
    : () => editor.current?.beforeLeave() ?? Promise.resolve(true);
  return (
    <>
      <header>
        <AppBrand app={plans ? "plans" : "songs"} />
        <AccountToolbar beforeLeave={beforeLeave}>
          <AppSyncMenu ready={plans ? planReady : undefined} />
        </AccountToolbar>
      </header>
      {plans ? (
        <ServicePlanner
          onCache={setPlanReady}
          route={route}
          readOnlyConnection={readOnly}
          canEdit={hasAppGrant(user, "plans")}
          openSong={
            canAccess(user, "songs")
              ? (songId, arrangementId) =>
                  openAppRoute(
                    `/songs/${songId}${arrangementId ? `?arrangement=${arrangementId}` : ""}`,
                  )
              : undefined
          }
        />
      ) : (
        <SongsLibrary
          ref={editor}
          readOnly={readOnly}
          route={route}
          canOpenPlans={canAccess(user, "plans")}
        />
      )}
    </>
  );
}
const canonical = canonicalRoute(new URL(location.href));
if (canonical !== location.pathname + location.search)
  history.replaceState(history.state, "", canonical);
function Root({ path, route, editor }: RouteProps) {
  if (path === "/") return <HomeRoute />;
  if (path === "/people") return <People route={route} editor={editor} />;
  if (path === "/media") return <MediaLibrary />;
  if (
    !/^\/(?:songs(?:\/[0-9a-f-]{36})?|plans(?:\/services\/[0-9a-f-]{36})?|charts(?:\/(?:services|songs)\/[0-9a-f-]{36})?(?:\/settings)?|slides(?:\/services\/[0-9a-f-]{36})?(?:\/(?:settings|audience|confidence|themes(?:\/[0-9a-f-]{36})?))?)\/?$/.test(
      path,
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
  return <App path={path} route={route} editor={editor} />;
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

// Preserve a paired WebRTC session while its owner uses another editor.
function Workspace(props: RouteProps) {
  const { path, route, editor } = props;
  const user = useCurrentUser();
  const offline = useOfflineSession();
  const [hosting, setHosting] = useState(false);
  const [paired, setPaired] = useState(false);
  const { pending, restart, consume } = useSessionStartup(
    user && platform.localSlides && hasAppGrant(user, "slides")
      ? user.id
      : undefined,
    path,
  );
  useEffect(() => {
    if (paired) consume(undefined);
  }, [paired, consume]);
  const slides =
    path.startsWith("/slides") && !/\/(audience|confidence)$/.test(path);
  const last = useRef(route);
  useLayoutEffect(() => {
    if (slides) last.current = route;
  }, [slides, route]);
  useEffect(() => {
    if (
      !user ||
      offline ||
      (!hasAppGrant(user, "slides") && !hasAppGrant(user, "charts")) ||
      !globalThis.crypto?.subtle
    )
      return;
    const controller = new AbortController();
    for (const app of ["slides", "charts"] as const) {
      if (!hasAppGrant(user, app)) continue;
      const trust = new DeviceTrust(
        appStorage(),
        app === "charts" ? user.id + ".music" : user.id,
        "",
      );
      void trust
        .refreshCredential((device) =>
          api<Credential>(
            "/auth/collaboration",
            "POST",
            { device },
            controller.signal,
          ),
        )
        .catch(() => {});
    }
    return () => controller.abort();
  }, [user, offline]);
  return (
    <HostingPresentation.Provider value={hosting}>
      {!pending && (slides || paired) && (
        <div style={{ display: slides ? "contents" : "none" }} inert={!slides}>
          <SlidesApp
            route={slides ? route : last.current}
            exit={() => openAppRoute("/songs")}
            leaveGuard={slides ? editor : undefined}
            restart={restart}
            onSession={setPaired}
            onHosting={setHosting}
            hosting={hosting}
            background={!slides}
          />
        </div>
      )}
      {!slides && <Root {...props} />}
    </HostingPresentation.Provider>
  );
}
function Application() {
  const [route, setRoute] = useState(() => location.pathname + location.search);
  const path = route.split("?")[0];
  const [slot, setSlot] = useState<SettingsSlot | null>(null);
  const settingsOpen = !!globalSettingsApp(route);
  const [workspace, setWorkspace] = useState(() =>
    settingsOpen ? (history.state?.globalSettings?.workspace ?? "/") : route,
  );
  const workspacePath = workspace.split(/[?#]/)[0];
  const editor = useRef<AppLeaveGuard>(null);
  const currentApp = useRef(path.split("/")[1]);
  useLayoutEffect(() => {
    currentApp.current = path.split("/")[1];
  }, [path]);
  useEffect(() => {
    const sync = (event?: Event) => {
      const next = location.pathname + location.search;
      const update = () => {
        setRoute(next);
        if (!globalSettingsApp(next)) setWorkspace(next);
      };
      if (event instanceof CustomEvent && event.detail === "replace") update();
      else startTransition(update);
    };
    let restoring: {
      position: number;
      delta: number;
    } | null = null;
    let approvedPosition: number | null = null;
    const pop = (event: PopStateEvent) => {
      const position = routePosition(event.state);
      const previous = activeRoutePosition();
      // Timing entries share the underlying route. Replaying that route can
      // reload the arrangement and discard its scroll position and draft.
      if (
        position === previous &&
        (event.state?.timingEditor ||
          document.querySelector("dialog.timing-screen[open]"))
      )
        return;
      const guard = editor.current;
      if (restoring && position === restoring.position) {
        const { delta } = restoring;
        restoring = null;
        void guard?.beforeLeave().then((allowed) => {
          if (!allowed || activeRoutePosition() !== position) return;
          approvedPosition = position + delta;
          history.go(delta);
        });
        return;
      }
      if (
        position !== previous &&
        position !== approvedPosition &&
        (location.pathname.split("/")[1] !== currentApp.current ||
          currentApp.current === "songs" ||
          currentApp.current === "people" ||
          guard?.protectHistory) &&
        guard?.hasChanges()
      ) {
        restoring = {
          position: previous,
          delta: position - previous,
        };
        history.go(previous - position);
        return;
      }
      approvedPosition = null;
      acceptRoutePosition(position);
      sync();
    };
    window.addEventListener(appNavigationEvent, sync);
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener(appNavigationEvent, sync);
      window.removeEventListener("popstate", pop);
    };
  }, []);
  return (
    <Suspense fallback={<LoadingShell />}>
      <AuthGate pathname={path} workspacePathname={workspacePath}>
        <LanguageBoundary>
          {() => (
            <PlanSync chartsOpen={workspacePath.startsWith("/charts")}>
              <ConfirmationProvider>
                <SettingsSlotContext.Provider value={slot}>
                  <div
                    className="global-settings-workspace"
                    inert={settingsOpen}
                  >
                    <Workspace
                      path={workspacePath}
                      route={workspace}
                      editor={editor}
                    />
                  </div>
                </SettingsSlotContext.Provider>
                <GlobalSettings
                  route={route}
                  workspace={workspacePath.split("/")[1]}
                  setSlot={setSlot}
                />
              </ConfirmationProvider>
            </PlanSync>
          )}
        </LanguageBoundary>
      </AuthGate>
    </Suspense>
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

import { t as tr } from "./i18n";
import { LanguageBoundary } from "./i18n";
import { LanguageSettings } from "./LanguageSettings";
import { registerOfflineShell } from "./offline/shell";
import { Sidebar, AppNavigation } from "./Sidebar";
import { LoadingShell } from "./LoadingShell";
import { AppBrand, AccountToolbar } from "./AppHeader";
import { Home } from "./Home";
import { AuthGate, useOfflineSession } from "./auth";
import { People } from "./People";
import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./platform.css";
import { api } from "./api";
import { canonicalRoute } from "./routes";
const MusicianView = lazy(() =>
  import("./musician/MusicianView").then((module) => ({
    default: module.MusicianView,
  })),
);
const SlidesApp = lazy(() =>
  import("./slides/SlidesApp").then((m) => ({ default: m.SlidesApp })),
);
const ConfidenceScreen = lazy(() =>
  import("./slides/ConfidenceMonitor").then((module) => ({
    default: module.ConfidenceScreen,
  })),
);
const AudienceScreen = lazy(() =>
  import("./slides/SlidesApp").then((m) => ({ default: m.AudienceScreen })),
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
  return (
    <>
      <header>
        <AppBrand app={plans ? "plans" : "songs"} />
        <AccountToolbar
          beforeLeave={
            plans
              ? undefined
              : () => songEditor.current?.beforeLeave() ?? Promise.resolve(true)
          }
        />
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
  if (location.pathname === "/") return <Home />;
  if (location.pathname === "/people") return <People />;
  if (location.pathname === "/settings" || location.pathname === "/account")
    return <LanguageSettings system={location.pathname === "/settings"} />;
  const placeholder = (
    {
      "/media": {
        title: tr("Media"),
        heading: tr("Your shared media library"),
        text: tr(
          "A dedicated Media workspace is coming soon. For now, upload and organize images and videos using the media picker in Slides.",
        ),
      },
    } as Record<string, { title: string; heading: string; text: string }>
  )[location.pathname];
  if (placeholder)
    return (
      <>
        <header>
          <AppBrand app={location.pathname.slice(1)} />
          <AccountToolbar />
        </header>
        <div className="generic-workspace">
          <Sidebar>
            <AppNavigation />
          </Sidebar>
          <section className="content">
            <h2>{placeholder.heading}</h2>
            <p>{placeholder.text}</p>
          </section>
        </div>
      </>
    );
  if (
    !/^\/(?:songs(?:\/[0-9a-f-]{36})?|plans(?:\/services\/[0-9a-f-]{36})?|charts(?:\/services\/[0-9a-f-]{36})?(?:\/settings)?|slides(?:\/services\/[0-9a-f-]{36})?(?:\/(?:settings|audience|confidence|themes(?:\/[0-9a-f-]{36})?))?)\/?$/.test(
      location.pathname,
    )
  )
    return (
      <>
        <header>
          <h1>{tr("Page not found")}</h1>
          <AccountToolbar />
        </header>
        <p className="content">{tr("Choose an app to continue.")}</p>
      </>
    );
  return <App />;
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthGate>
      <LanguageBoundary>{() => <Root />}</LanguageBoundary>
    </AuthGate>
  </React.StrictMode>,
);

void registerOfflineShell()?.catch(() => {
  /* Offline settings report installation failures. */
});

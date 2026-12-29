import { DeviceNameSettings } from "./DeviceName";
import { ServerStorage } from "./ServerStorage";
import { t as tr } from "./i18n";
import { AudioSettings } from "./AudioSettings";
import { McpAdmin, ConnectedApplications } from "./McpSettings";
import { SecuritySettings } from "./SecuritySettings";
import { AccentColorPicker } from "./AccentColorPicker";
import { defaultAccent, useAccountAppearance } from "./appearance";
import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import { AccountPassword, AccountProfile } from "./AccountProfile";
import { canAccess } from "./access";
import { useCurrentUser, useOfflineSession } from "./auth";
import { LanguageSettings } from "./LanguageSettings";
import { MediaSettings } from "./MediaSettings";
import { PushNotificationSettings } from "./PushNotificationSettings";
import { LoginLogoSettings, ServiceVisibilitySettings } from "./ServerSettings";
import { ServerLocationSettings } from "./ServerLocationSettings";
import { ServiceArchivingSettings } from "./ServiceArchivingSettings";
import { useSidebar } from "./Sidebar";
import { SettingsAppearance, SettingsView } from "./SettingsView";
import {
  ensureSettingsHistory,
  settingsSections,
  type SettingsSection,
  type SettingsSlot,
  type WorkspaceSettingsApp,
} from "./settings-navigation";
import { globalSettingsApp, openAppRoute } from "./routes";

const StorageSettings = lazy(() => import("./offline/StorageSettings"));
const ChartsSettings = lazy(async () => ({
  default: (await import("./musician/MusicianView")).StandaloneChartsSettings,
}));
const SlidesSettings = lazy(async () => ({
  default: (await import("./slides/SlidesSettings")).StandaloneSlidesSettings,
}));
type WorkspaceProps = {
  workspace: string;
  setSlot: (slot: SettingsSlot | null) => void;
};

export function GlobalSettings({
  route,
  workspace,
  setSlot,
}: WorkspaceProps & { route: string }) {
  const user = useCurrentUser();
  const offline = useOfflineSession();
  const small = useSidebar()?.small ?? false;
  const app = globalSettingsApp(route);
  const params = new URL(route, location.origin).searchParams;
  const section = params.get("section");
  const charts = canAccess(user, "charts"),
    slides = canAccess(user, "slides");
  const chosen = app
    ? settingsSections[app].find((page) => {
        if (page !== section) return false;
        if (page === "pedals") return charts;
        if (page === "outputs") return slides;
        if (page === "audio") return charts || slides;
        return (
          !offline ||
          page === "display" ||
          page === "storage" ||
          (slides && page === "preferences")
        );
      })
    : undefined;
  const selected =
    chosen ??
    (app &&
      (offline && app === "account" ? "display" : settingsSections[app][0]));
  const previous = useRef<{
    app: NonNullable<typeof app>;
    page: SettingsSection;
    detail: boolean;
  } | null>(null);
  if (app && selected)
    previous.current = { app, page: selected, detail: !!chosen };
  const current = previous.current;
  const focusBeforeSettings = useRef<HTMLElement | null>(null);
  const [opening, setOpening] = useState(false);
  const goingBack = useRef(false);

  useLayoutEffect(() => {
    goingBack.current = false;
    if (!app) {
      setOpening(false);
      focusBeforeSettings.current?.focus({ preventScroll: true });
      focusBeforeSettings.current = null;
      return;
    }
    ensureSettingsHistory(app, chosen, small);
    focusBeforeSettings.current ??=
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    // Keep the entry transform on screen for one paint when opening from a workspace.
    let next = 0;
    const first = requestAnimationFrame(() => {
      next = requestAnimationFrame(() => setOpening(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(next);
    };
  }, [app, chosen, small, route]);

  if (!current) return null;
  const system = current.app === "settings";
  const viewing = app === "account" && (!small || current.detail);
  const panel = (source: WorkspaceSettingsApp) =>
    viewing ? (
      <WorkspacePanel
        app={source}
        page={current.page}
        workspace={workspace}
        setSlot={setSlot}
      />
    ) : null;
  return (
    <SettingsView
      app={current.app}
      open={!!app && opening}
      page={current.page}
      detail={current.detail}
      choose={(page) =>
        openAppRoute(
          "/" + current.app + "?section=" + page,
          small ? "push" : "replace",
        )
      }
      back={() => {
        if (goingBack.current) return;
        goingBack.current = true;
        history.go(small ? -1 : -(history.state?.globalSettings?.depth ?? 1));
      }}
      pages={
        system
          ? {
              appearance: <LoginLogoSettings />,
              security: (
                <>
                  <SecuritySettings />
                  <McpAdmin />
                </>
              ),
              "data-management": (
                <>
                  <ServerStorage />
                  <MediaSettings />
                  <ServiceArchivingSettings />
                  <ServiceVisibilitySettings system />
                </>
              ),
              "language-location": (
                <>
                  <LanguageSettings system />
                  <ServerLocationSettings />
                </>
              ),
            }
          : {
              ...(charts || slides ? { audio: <AudioSettings /> } : {}),
              ...(charts ? { pedals: panel("charts") } : {}),
              ...(slides ? { outputs: panel("slides") } : {}),
              display: (
                <>
                  <AccountAppearanceSettings />
                  {charts && panel("charts")}
                  {slides && panel("slides")}
                </>
              ),
              storage: viewing ? (
                <Suspense fallback={null}>
                  <StorageSettings />
                </Suspense>
              ) : null,
              ...(offline && slides
                ? { preferences: <DeviceNameSettings /> }
                : {}),
              ...(!offline
                ? {
                    profile: <AccountProfile />,
                    connections: <ConnectedApplications />,
                    password: <AccountPassword />,
                    preferences: (
                      <>
                        {slides && <DeviceNameSettings />}
                        <LanguageSettings system={false} />
                        <PushNotificationSettings />
                        {user?.userType === "User" && (
                          <ServiceVisibilitySettings system={false} />
                        )}
                      </>
                    ),
                  }
                : {}),
            }
      }
    />
  );
}

function AccountAppearanceSettings() {
  const display = useAccountAppearance();
  return (
    <div className="app-settings-group">
      <h2>{tr("Epsilon")}</h2>
      <SettingsAppearance
        value={display.theme}
        disabled={display.disabled}
        change={(theme) => {
          if (theme !== "epsilon") void display.change({ theme });
        }}
      />
      <AccentColorPicker
        color={display.accentColor}
        defaultColor={defaultAccent(display.appearance)}
        disabled={display.disabled}
        change={(accentColor) => display.change({ accentColor })}
      />
      {display.error && (
        <p className="error" role="alert">
          {display.error}
        </p>
      )}
    </div>
  );
}

// When an app is already open, render its controls from the existing
// workspace so the mixer, pedal bindings and selected output stay in sync.
function WorkspacePanel({
  app,
  page,
  workspace,
  setSlot,
}: WorkspaceProps & { app: WorkspaceSettingsApp; page: SettingsSection }) {
  const live = workspace === app;
  const target = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!live || !target.current) return;
    setSlot({ app, page, target: target.current });
    return () => setSlot(null);
  }, [live, app, page, setSlot]);
  return (
    <div
      ref={target}
      className="workspace-settings-panels app-settings-content"
    >
      {!live && (
        <Suspense fallback={null}>
          {app === "charts" ? (
            <ChartsSettings page={page} />
          ) : (
            <SlidesSettings page={page} />
          )}
        </Suspense>
      )}
    </div>
  );
}

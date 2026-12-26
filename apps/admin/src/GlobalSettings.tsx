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
  settingsSections,
  type SettingsSection,
  type SettingsSlot,
  type WorkspaceSettingsApp,
} from "./settings-navigation";
import { globalSettingsApp, openAppRoute, writeRoute } from "./routes";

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
  const requested = params.get("app");
  const nested =
    app === "account" &&
    (requested === "charts" || requested === "slides") &&
    canAccess(user, requested)
      ? requested
      : null;
  const chosen =
    app && !nested
      ? settingsSections[app].find(
          (page) =>
            page === section &&
            page !== "charts" &&
            page !== "slides" &&
            (!offline ||
              page === "appearance" ||
              page === "storage" ||
              page === "audio"),
        )
      : undefined;
  const selected =
    chosen ?? (app && (offline ? "appearance" : settingsSections[app][0]));
  const previous = useRef<{
    app: NonNullable<typeof app>;
    page: SettingsSection;
    detail: boolean;
  } | null>(null);
  if (app && selected && (!nested || previous.current?.app !== "account"))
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
    if (!history.state?.globalSettings) {
      // A bookmark still gets a workspace and a phone menu to return to.
      writeRoute("/");
      openAppRoute("/" + app + (!small && chosen ? "?section=" + chosen : ""));
      if (nested) {
        const base = "/account?app=" + nested;
        openAppRoute(
          base +
            (!small && section
              ? "&section=" + encodeURIComponent(section)
              : ""),
        );
        if (small && section)
          openAppRoute(base + "&section=" + encodeURIComponent(section));
      }
      if (small && chosen) openAppRoute("/" + app + "?section=" + chosen);
    }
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
  }, [app, chosen, small, route, nested, section]);

  if (!current) return null;
  const system = current.app === "settings";
  return (
    <>
      <div inert={!!nested}>
        <SettingsView
          app={current.app}
          open={!!app && opening}
          page={current.page}
          detail={current.detail}
          choose={(page) =>
            page === "charts" || page === "slides"
              ? openAppRoute("/account?app=" + page)
              : openAppRoute(
                  "/" + current.app + "?section=" + page,
                  small ? "push" : "replace",
                )
          }
          back={() => {
            if (goingBack.current) return;
            goingBack.current = true;
            history.go(
              small ? -1 : -(history.state?.globalSettings?.depth ?? 1),
            );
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
                  ...(canAccess(user, "charts") || canAccess(user, "slides")
                    ? { audio: <AudioSettings /> }
                    : {}),
                  ...(canAccess(user, "charts") ? { charts: null } : {}),
                  ...(canAccess(user, "slides") ? { slides: null } : {}),
                  appearance: <AccountAppearanceSettings />,
                  storage:
                    app === "account" &&
                    !nested &&
                    (!small || current.detail) ? (
                      <Suspense fallback={null}>
                        <StorageSettings />
                      </Suspense>
                    ) : null,
                  ...(!offline
                    ? {
                        profile: <AccountProfile />,
                        connections: <ConnectedApplications />,
                        password: <AccountPassword />,
                        preferences: (
                          <>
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
      </div>
      <WorkspaceSettings
        app={nested}
        section={section}
        workspace={workspace}
        setSlot={setSlot}
      />
    </>
  );
}

function AccountAppearanceSettings() {
  const display = useAccountAppearance();
  return (
    <div className="app-settings-group">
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

function WorkspaceSettings({
  app,
  section,
  workspace,
  setSlot,
}: WorkspaceProps & {
  app: WorkspaceSettingsApp | null;
  section: string | null;
}) {
  const small = useSidebar()?.small ?? false;
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const previous = useRef<{
    app: WorkspaceSettingsApp;
    page: SettingsSection;
    detail: boolean;
  } | null>(null);
  if (app) {
    const choice = settingsSections[app].find((id) => id === section);
    previous.current = { app, page: choice ?? "display", detail: !!choice };
  }
  const current = previous.current;
  const page = current?.page;
  const live = workspace === app;
  useLayoutEffect(() => {
    if (!app) {
      setOpen(false);
      return;
    }
    let next = 0;
    const first = requestAnimationFrame(() => {
      next = requestAnimationFrame(() => setOpen(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(next);
    };
  }, [app]);
  useLayoutEffect(() => {
    if (!live || !app || !target || !page) return;
    setSlot({ app, page, target });
    return () => setSlot(null);
  }, [app, page, live, target, setSlot]);
  if (!current) return null;
  const panels = (
    <div
      className="app-settings-content workspace-settings-panels"
      ref={setTarget}
    >
      {app && !live && (
        <Suspense fallback={null}>
          {app === "charts" ? (
            <ChartsSettings page={current.page} />
          ) : (
            <SlidesSettings page={current.page} />
          )}
        </Suspense>
      )}
    </div>
  );
  return (
    <SettingsView
      app={current.app}
      nested
      open={!!app && open}
      page={current.page}
      detail={current.detail}
      choose={(id) =>
        openAppRoute(
          "/account?app=" + app + "&section=" + id,
          small ? "push" : "replace",
        )
      }
      back={() =>
        history.go(
          !small && history.state?.globalSettings?.depth === 3 ? -2 : -1,
        )
      }
      pages={Object.fromEntries(
        settingsSections[current.app].map((id) => [id, panels]),
      )}
    />
  );
}

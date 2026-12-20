import { McpAdmin, ConnectedApplications } from "./McpSettings";
import { SecuritySettings } from "./SecuritySettings";
import { AccentColorPicker } from "./AccentColorPicker";
import { defaultAccent, useAccountAppearance } from "./appearance";
import { useLayoutEffect, useRef, useState } from "react";
import { AccountPassword, AccountProfile } from "./AccountProfile";
import { useCurrentUser } from "./auth";
import { LanguageSettings } from "./LanguageSettings";
import { MediaSettings } from "./MediaSettings";
import { PushNotificationSettings } from "./PushNotificationSettings";
import { LoginLogoSettings, ServiceVisibilitySettings } from "./ServerSettings";
import { ServerLocationSettings } from "./ServerLocationSettings";
import { ServiceArchivingSettings } from "./ServiceArchivingSettings";
import { useSidebar } from "./Sidebar";
import { SettingsAppearance, SettingsView } from "./SettingsView";
import { settingsSections, type SettingsSection } from "./settings-navigation";
import { globalSettingsApp, openAppRoute, writeRoute } from "./routes";

export function GlobalSettings({ route }: { route: string }) {
  const user = useCurrentUser();
  const small = useSidebar()?.small ?? false;
  const app = globalSettingsApp(route);
  const section = new URL(route, location.origin).searchParams.get("section");
  const chosen = app
    ? settingsSections[app].find((page) => page === section)
    : undefined;
  const selected = chosen ?? (app && settingsSections[app][0]);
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
    if (!history.state?.globalSettings) {
      // A bookmark still gets a workspace and a phone menu to return to.
      writeRoute("/");
      openAppRoute("/" + app + (!small && chosen ? "?section=" + chosen : ""));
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
  }, [app, chosen, small, route]);

  if (!current) return null;
  const system = current.app === "settings";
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
              profile: <AccountProfile />,
              connections: <ConnectedApplications />,
              password: <AccountPassword />,
              appearance: <AccountAppearanceSettings />,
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
      }
    />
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

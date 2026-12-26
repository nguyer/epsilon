import { useCurrentUser, useOfflineSession } from "../auth";
import { hasAppGrant } from "../access";
import { offlinePresentations } from "./offline-presentation";
import "./appearance.css";
import { t as tr } from "../i18n";
import { AccentColorPicker } from "../AccentColorPicker";
import { useSlidesDisplayPreferences } from "../display-preferences";
import { AudioPartRouting } from "../AudioPartRouting";
import { type KeepAwakeSetting, useKeepAwake } from "../useKeepAwake";
import { ClearCachedServicesButton } from "../offline/ClearCachedServicesButton";
import { SettingsAppearance, SettingsView } from "../SettingsView";
import {
  type SettingsPanelNavigation,
  embeddedNavigation,
  type SettingsSection,
} from "../settings-navigation";
import { useOutputAutosave } from "./useOutputAutosave";
import { OutputSettings } from "./OutputSettings";
import {
  defaultAccent,
  type Appearance,
  useWorkspaceTheme,
  resolveTheme,
  useAccountAppearance,
} from "../appearance";

export function SlidesSettings({
  navigation,
  keepAwake,
  appearance,
  theme,
  inheritedAccent,
  display,
  outputEditor,
  canEditOutputs,
  offline,
  clearCachedServices,
}: {
  navigation: SettingsPanelNavigation;
  keepAwake: KeepAwakeSetting;
  appearance: Appearance;
  theme: ReturnType<typeof useWorkspaceTheme>;
  inheritedAccent?: string | null;
  display: ReturnType<typeof useSlidesDisplayPreferences>;
  outputEditor: ReturnType<typeof useOutputAutosave>;
  canEditOutputs: boolean;
  offline: boolean;
  clearCachedServices: () => Promise<void>;
}) {
  const inherit = theme.mode === "epsilon";
  return (
    <SettingsView
      app="slides"
      embedded={navigation.embedded}
      open={navigation.open}
      page={navigation.page}
      detail={navigation.detail}
      choose={navigation.choose}
      back={navigation.back}
      pages={{
        display: (
          <div className="app-settings-group">
            <SettingsAppearance
              value={theme.mode}
              change={theme.change}
              followEpsilon
            />
            <AccentColorPicker
              color={inherit ? (inheritedAccent ?? null) : display.accentColor}
              defaultColor={defaultAccent(appearance)}
              disabled={display.disabled || inherit}
              change={(accentColor) => display.change({ accentColor })}
            />
            {display.error && (
              <p className="error" role="alert">
                {display.error}
              </p>
            )}
            <label className="app-setting-check">
              <input
                type="checkbox"
                checked={keepAwake.enabled}
                onChange={(event) => keepAwake.change(event.target.checked)}
              />
              {tr("Keep screen awake")}
            </label>
            {keepAwake.message && <p role="status">{keepAwake.message}</p>}
            {!theme.saved && (
              <p role="status">
                {tr(
                  "Applied for this session. This browser could not save your preference.",
                )}
              </p>
            )}
          </div>
        ),
        audio:
          navigation.open && navigation.page === "audio" ? (
            <AudioPartRouting app="slides" />
          ) : null,
        outputs:
          navigation.open && navigation.page === "outputs" ? (
            <div className="app-settings-group">
              <OutputSettings
                editor={outputEditor}
                canEdit={canEditOutputs}
                offline={offline}
              />
            </div>
          ) : null,
        offline: (
          <div className="app-settings-group">
            <ClearCachedServicesButton clear={clearCachedServices} />
          </div>
        ),
      }}
    />
  );
}

export function StandaloneSlidesSettings({ page }: { page: SettingsSection }) {
  const user = useCurrentUser()!;
  const offline = useOfflineSession();
  const display = useSlidesDisplayPreferences(user.id, offline);
  const theme = useWorkspaceTheme("slides");
  const account = useAccountAppearance();
  const keepAwake = useKeepAwake("slides", false);
  const editor = useOutputAutosave(page === "outputs", offline);
  return (
    <SlidesSettings
      navigation={embeddedNavigation(page)}
      keepAwake={keepAwake}
      display={display}
      theme={theme}
      appearance={resolveTheme(theme.mode, account.system, account.appearance)}
      inheritedAccent={account.accentColor}
      outputEditor={editor}
      canEditOutputs={hasAppGrant(user, "plans") && !offline}
      offline={offline}
      clearCachedServices={() => offlinePresentations.clear(user.id)}
    />
  );
}

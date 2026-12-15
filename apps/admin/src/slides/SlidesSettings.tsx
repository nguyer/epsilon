import { t as tr } from "../i18n";
import { AccentColorPicker } from "../AccentColorPicker";
import type { useSlidesDisplayPreferences } from "../display-preferences";
import { AudioPartRouting } from "../AudioPartRouting";
import type { KeepAwakeSetting } from "../useKeepAwake";
import { ClearCachedServicesButton } from "../offline/ClearCachedServicesButton";
import { SettingsAppearance, SettingsView } from "../SettingsView";
import type { useSettingsNavigation } from "../settings-navigation";
import type { useOutputAutosave } from "./useOutputAutosave";
import { OutputSettings } from "./OutputSettings";
import {
  defaultAccent,
  type Appearance,
  type useWorkspaceTheme,
} from "../appearance";

export function SlidesSettings({
  navigation,
  keepAwake,
  appearance,
  theme,
  inheritedAccent,
  display,
  outputEditor,
  beforeLeave,
  canEditOutputs,
  offline,
  clearCachedServices,
}: {
  navigation: ReturnType<typeof useSettingsNavigation>;
  keepAwake: KeepAwakeSetting;
  appearance: Appearance;
  theme: ReturnType<typeof useWorkspaceTheme>;
  inheritedAccent?: string | null;
  display: ReturnType<typeof useSlidesDisplayPreferences>;
  outputEditor: ReturnType<typeof useOutputAutosave>;
  beforeLeave: () => Promise<boolean>;
  canEditOutputs: boolean;
  offline: boolean;
  clearCachedServices: () => Promise<void>;
}) {
  const inherit = theme.mode === "epsilon";
  return (
    <SettingsView
      app="slides"
      open={navigation.open}
      page={navigation.page}
      detail={navigation.detail}
      choose={navigation.choose}
      back={navigation.back}
      beforeLeave={beforeLeave}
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

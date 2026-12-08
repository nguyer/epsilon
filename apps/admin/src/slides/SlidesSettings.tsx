import { t as tr } from "../i18n";
import { AccentColorPicker } from "../AccentColorPicker";
import type { useSlidesDisplayPreferences } from "../display-preferences";
import { AudioPartRouting } from "../AudioPartRouting";
import type { KeepAwakeSetting } from "../useKeepAwake";
import { ClearCachedServicesButton } from "../offline/ClearCachedServicesButton";
import { SettingsAppearance, SettingsView } from "../SettingsView";
import type { useSettingsNavigation } from "../settings-navigation";
import type { Appearance } from "./appearance";

export function SlidesSettings({
  navigation,
  keepAwake,
  appearance,
  change,
  saved,
  display,
  clearCachedServices,
}: {
  navigation: ReturnType<typeof useSettingsNavigation>;
  keepAwake: KeepAwakeSetting;
  appearance: Appearance;
  change: (value: Appearance) => void;
  saved: boolean;
  display: ReturnType<typeof useSlidesDisplayPreferences>;
  clearCachedServices: () => Promise<void>;
}) {
  return (
    <SettingsView
      app="slides"
      open={navigation.open}
      page={navigation.page}
      detail={navigation.detail}
      choose={navigation.choose}
      back={navigation.back}
      pages={{
        display: (
          <>
            <SettingsAppearance value={appearance} change={change} />
            <AccentColorPicker
              color={display.accentColor}
              defaultColor={appearance === "dark" ? "#ffb900" : "#996400"}
              disabled={display.disabled}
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
            {!saved && (
              <p role="status">
                {tr(
                  "Applied for this session. This browser could not save your preference.",
                )}
              </p>
            )}
          </>
        ),
        audio:
          navigation.open && navigation.page === "audio" ? (
            <AudioPartRouting app="slides" />
          ) : null,
        offline: <ClearCachedServicesButton clear={clearCachedServices} />,
      }}
    />
  );
}

import { t as tr } from "../i18n";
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
  clearCachedServices,
}: {
  navigation: ReturnType<typeof useSettingsNavigation>;
  keepAwake: KeepAwakeSetting;
  appearance: Appearance;
  change: (value: Appearance) => void;
  saved: boolean;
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

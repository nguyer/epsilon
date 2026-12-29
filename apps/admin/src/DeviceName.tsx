import { useState } from "react";
import { t } from "./i18n";
import { appStorage } from "./platform/preferences";
import { browserName, deviceKind } from "./device-info";
import { platform } from "./platform";

const key = "epsilon.device.name";
export function currentDeviceKind() {
  return (
    platform.nativeKind() ??
    deviceKind(navigator.userAgent, navigator.maxTouchPoints)
  );
}
function fallback() {
  const ua = navigator.userAgent;
  if (platform.host === "web") return browserName(ua);
  return /Android/.test(ua)
    ? "Android"
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
      ? "iPad"
      : /iPhone/.test(ua)
        ? "iPhone"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac/.test(ua)
            ? "Mac"
            : "Linux";
}
export function deviceName() {
  return (
    appStorage().getItem(key)?.trim() || platform.deviceName() || fallback()
  );
}
export function DeviceNameSettings() {
  const [name, setName] = useState(deviceName);
  return (
    <div className="app-settings-group">
      <h2>
        <label htmlFor="device-name">{t("Device name")}</label>
      </h2>
      <input
        id="device-name"
        maxLength={48}
        value={name}
        placeholder={platform.deviceName() || fallback()}
        onChange={(e) => {
          const value = e.currentTarget.value;
          setName(value);
          if (value.trim()) appStorage().setItem(key, value.trim());
          else appStorage().removeItem(key);
        }}
        onBlur={() => setName(deviceName())}
      />
      <small>
        {t(
          "When you host a presentation, your service title, device name and profile name are visible to people discovering sessions on your network.",
        )}
      </small>
    </div>
  );
}

import { PushNotificationSettings } from "./PushNotificationSettings";
import { ServiceArchivingSettings } from "./ServiceArchivingSettings";
import { useEffect, useState } from "react";
import { AccountProfile } from "./AccountProfile";
import { LoginLogoSettings, ServiceVisibilitySettings } from "./ServerSettings";
import { useCurrentUser } from "./auth";
import { MediaSettings } from "./MediaSettings";
import { api } from "./api";
import { AppBrand, AccountToolbar } from "./AppHeader";
import { Sidebar, AppNavigation } from "./Sidebar";
import {
  t,
  setLanguage,
  languages,
  languageNames,
  type Language,
} from "./i18n";
import { requestReconnect } from "./offline/account";
export function LanguageSettings({ system }: { system: boolean }) {
  const user = useCurrentUser();
  const [value, setValue] = useState<string>(""),
    [server, setServer] = useState<Language>("en"),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false);
  const path = system ? "/settings/language" : "/auth/language";
  useEffect(() => {
    let active = true;
    api<{ language: Language | null; defaultLanguage: Language }>(path)
      .then((data) => {
        if (active) {
          setServer(data.defaultLanguage);
          setValue(system ? data.defaultLanguage : (data.language ?? ""));
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [path, system]);
  return (
    <>
      <header>
        <AppBrand app={system ? "settings" : "account"} />
        <AccountToolbar />
      </header>
      <div className="generic-workspace">
        <Sidebar>
          <AppNavigation />
        </Sidebar>
        <section className={system ? "content" : "content account-content"}>
          {system && <h2>{t("System settings")}</h2>}
          {!system && <AccountProfile />}
          <form
            className={system ? undefined : "account-section"}
            style={system ? { maxWidth: 480 } : undefined}
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              setSaved(false);
              try {
                const data = await api<{
                  language: Language | null;
                  defaultLanguage: Language;
                }>(
                  path,
                  "PUT",
                  system
                    ? { defaultLanguage: value }
                    : { language: value || null },
                );
                if (!system) setLanguage(data.language, data.defaultLanguage);
                requestReconnect();
                setSaved(true);
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {!system && <h3>{t("Language")}</h3>}
            <label>
              {system ? t("Default language") : t("Language")}
              <select
                disabled={!loaded || busy}
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setSaved(false);
                }}
              >
                {!system && (
                  <option value="">
                    {t("Use server default")} ({languageNames[server]})
                  </option>
                )}
                {languages.map((code) => (
                  <option key={code} value={code} lang={code}>
                    {languageNames[code]}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={!loaded || busy}>
              {busy ? t("Saving…") : t("Save")}
            </button>
            {system && saved && <p role="status">{t("Saved")}</p>}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
          </form>
          {(system || user?.userType === "User") && (
            <ServiceVisibilitySettings key={String(system)} system={system} />
          )}
          {system && <LoginLogoSettings />}
          {system && <MediaSettings />}
          {system && <ServiceArchivingSettings />}
          {!system && <PushNotificationSettings />}
        </section>
      </div>
    </>
  );
}

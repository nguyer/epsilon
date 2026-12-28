import { useEffect, useRef, useState } from "react";
import { useCurrentUser } from "./auth";
import { reconnectEvent } from "./offline/account";
import { api } from "./api";
import { t } from "./i18n";

export function ServiceVisibilitySettings({ system }: { system: boolean }) {
  const path = system
    ? "/settings/service-visibility"
    : "/auth/service-visibility";
  const [visible, setVisible] = useState(system);
  const [loaded, setLoaded] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<{ allowAllServices: boolean; showAllServices?: boolean }>(
      path,
      "GET",
      undefined,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setVisible(system || data.allowAllServices);
        setChecked(system ? data.allowAllServices : !!data.showAllServices);
        setLoaded(true);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [path, system]);
  if (!visible) return null;
  return (
    <section className="account-section">
      <h3>{t("Service visibility")}</h3>
      <label>
        <input
          type="checkbox"
          checked={checked}
          disabled={busy || !loaded}
          onChange={async (event) => {
            const next = event.target.checked;
            setBusy(true);
            setError("");
            try {
              await api(
                path,
                "PUT",
                system ? { allowAllServices: next } : { showAllServices: next },
              );
              setChecked(next);
            } catch (error) {
              setError((error as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        />
        {system
          ? t("Allow users to see all services in Charts and Slides")
          : t("Show all services in Charts and Slides")}
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function ChurchNameSettings() {
  const user = useCurrentUser();
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = user?.churchName ?? "";
  return (
    <form
      className="account-section"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || draft === undefined) return;
        setBusy(true);
        setError("");
        try {
          const saved = await api<{ churchName: string }>(
            "/settings/church-name",
            "PUT",
            { churchName: draft },
          );
          setDraft(saved.churchName);
          window.dispatchEvent(new Event(reconnectEvent));
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>
        <label htmlFor="church-name">{t("Church name")}</label>
      </h3>
      <input
        id="church-name"
        maxLength={120}
        disabled={busy}
        value={draft ?? name}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="row">
        <button disabled={busy || (draft ?? name).trim() === name}>
          {busy ? t("Saving…") : t("Save")}
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}

export function LoginLogoSettings() {
  return (
    <>
      <ChurchNameSettings />
      <LogoForm />
      <LogoForm dark />
    </>
  );
}
function LogoForm({ dark = false }: { dark?: boolean }) {
  const path = dark ? "/settings/branding?theme=dark" : "/settings/branding";
  const [hasLogo, setHasLogo] = useState(false);
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ hasLogo: boolean }>(path, "GET", undefined, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setHasLogo(data.hasLogo);
        setLoaded(true);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [path]);
  async function update(method: "PUT" | "DELETE", data?: FormData) {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ hasLogo: boolean }>(path, method, data);
      setHasLogo(result.hasLogo);
      setVersion((version) => version + 1);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  return (
    <form
      className="account-section"
      onSubmit={(event) => {
        event.preventDefault();
        const file = input.current?.files?.[0];
        if (!file || busy) return;
        const data = new FormData();
        data.append("file", file);
        void update("PUT", data);
      }}
    >
      <h3>{dark ? t("Dark mode login logo") : t("Login logo")}</h3>
      {hasLogo && (
        <img
          className="signin-logo"
          style={{ background: dark ? "#161616" : "#fafaf8" }}
          src={
            (dark ? "/api/auth/logo?theme=dark&v=" : "/api/auth/logo?v=") +
            version
          }
          alt={t("Church logo")}
        />
      )}
      <label>
        {t("Logo image")}
        <input
          type="file"
          ref={input}
          accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
          required
          disabled={!loaded || busy}
        />
      </label>
      <div className="row">
        <button disabled={!loaded || busy}>{t("Upload logo")}</button>
        {hasLogo && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void update("DELETE")}
          >
            {t("Remove logo")}
          </button>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

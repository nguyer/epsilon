import { serverReachable } from "./offline/sync-state";
import { appStorage, flushPreferences } from "./platform/preferences";
import { profileThumbnail } from "./platform/avatar";
import { platform } from "./platform";
import { NativeAccountToolbar } from "./native/NativeAccountToolbar";
import { t as tr, localizeMessage } from "./i18n";
import { getLanguage, setLanguage, useLanguage } from "./i18n";
import { appHref, supportsOfflineRoute, followAppLink } from "./routes";
import {
  pendingLogoutKey,
  offlineAccountKey,
  reconnectEvent,
  reportOffline,
  rememberAccount,
  rememberThumbnail,
  readOfflineAccount,
  forgetAccount,
  isConnectionError,
  offlineSessionEvent,
} from "./offline/account";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import {
  AccountAppearanceContext,
  accentStyle,
  resolveTheme,
  useSystemAppearance,
  useWorkspaceTheme,
  type Appearance,
} from "./appearance";
import { useAccountDisplayPreferences } from "./display-preferences";
import { trackInputModality } from "./input-modality";
import { trackControlPress } from "./control-press";
import { setAudioCacheUser } from "./audio/range-cache";
import "./signin.css";
import { api } from "./api";
import { SidebarProvider } from "./Sidebar";
import { LoadingShell } from "./LoadingShell";
import { AccountToolbar, AppBrand } from "./AppHeader";
import { canAccess, type CurrentUser } from "./access";
export { canAccess } from "./access";
const Auth = createContext<CurrentUser | null>(null);
const OfflineSession = createContext(false);
export const useOfflineSession = () => useContext(OfflineSession);
export const useCurrentUser = () => useContext(Auth);
const originalFetch = window.fetch.bind(window);
// Include the existing Slides session for requests made by the other apps too.
window.fetch = (input, init) => {
  const url = new URL(
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
    location.href,
  );
  if (url.origin === location.origin && url.pathname.startsWith("/api/")) {
    let token: string | undefined;
    try {
      token = JSON.parse(
        sessionStorage.getItem("church.slides.session") || "null",
      )?.token;
    } catch {}
    {
      const headers = new Headers(
        input instanceof Request ? input.headers : undefined,
      );
      new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
      headers.set("Accept-Language", getLanguage());
      if (token && !headers.has("Authorization"))
        headers.set("Authorization", `Bearer ${token}`);
      init = { ...init, headers };
    }
  }
  return originalFetch(input, init);
};
export async function signOut() {
  // Lock local access immediately, even when the server cannot be reached.
  try {
    forgetAccount(appStorage());
    appStorage().setItem(pendingLogoutKey, "1");
  } catch {}
  setAudioCacheUser(null);
  sessionStorage.removeItem("church.slides.session");
  let loggedOut = false;
  try {
    const response = await fetch("/api/auth/logout", {
      method: "POST",
      signal: AbortSignal.timeout(2000),
    });
    if (response.ok) {
      loggedOut = true;
      try {
        appStorage().removeItem(pendingLogoutKey);
      } catch {}
    }
  } catch {
    /* Offline sign-out still closes access to downloaded services. */
  }
  await flushPreferences();
  location.assign(loggedOut ? location.pathname : "/charts");
}
export function AuthGate({
  children,
  pathname = location.pathname,
  workspacePathname = pathname,
}: {
  children: ReactNode;
  pathname?: string;
  workspacePathname?: string;
}) {
  const language = useLanguage();
  const path = pathname.split("/")[1] || "";
  const workspaceApp = workspacePathname.split("/")[1] || "";
  const system = useSystemAppearance();
  const chartsTheme = useWorkspaceTheme("charts");
  const slidesTheme = useWorkspaceTheme("slides");
  const [lastAccountId] = useState(() => {
    try {
      return readOfflineAccount(appStorage())?.id ?? "";
    } catch {
      return "";
    }
  });

  useEffect(
    () =>
      trackInputModality(document, (value) => {
        document.documentElement.dataset.inputModality = value;
      }),
    [],
  );
  useEffect(() => trackControlPress(document), []);
  const [user, setUser] = useState<CurrentUser | null>(null),
    [offline, setOffline] = useState(false),
    [loaded, setLoaded] = useState(false),
    [setup, setSetup] = useState(false),
    [logos, setLogos] = useState<LogoStatus>({}),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  // Plans and Songs can sit idle without a live socket. Check the server even if the
  // WebView missed the network event or still sees a local network.
  useEffect(() => {
    if ((path !== "plans" && path !== "songs") || !user || offline) return;
    const controller = new AbortController();
    const probe = async () => {
      if (document.visibilityState !== "visible") return;
      const reachable = await serverReachable(
        navigator.onLine,
        controller.signal,
      );
      if (
        !controller.signal.aborted &&
        !reachable &&
        document.visibilityState === "visible"
      )
        reportOffline();
    };
    const timer = window.setInterval(probe, 10000);
    window.addEventListener("focus", probe);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", probe);
    };
  }, [path, user, offline]);
  const preferenceUser = user?.id ?? (loaded ? "" : lastAccountId);
  const preferences = useAccountDisplayPreferences(
    preferenceUser,
    offline || !user,
  );
  const accountAppearance = resolveTheme(preferences.theme, system, system);
  const currentAppearance = resolveTheme(
    workspaceApp === "charts"
      ? chartsTheme.mode
      : workspaceApp === "slides"
        ? slidesTheme.mode
        : preferences.theme,
    system,
    accountAppearance,
  );
  const customAccent =
    (workspaceApp === "charts" && chartsTheme.mode !== "epsilon") ||
    (workspaceApp === "slides" && slidesTheme.mode !== "epsilon")
      ? null
      : preferences.accentColor;
  const publicOutput =
    /^\/slides\/services\/[^/]+\/(audience|confidence)\/?$/.test(pathname);
  useEffect(() => {
    const bridge = platform.accounts;
    if (!loaded || publicOutput || (!user && error)) return;
    const controller = new AbortController();
    const name = user
      ? [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
        user.name
      : null;
    const publish = (photo?: string | null) => {
      if (bridge && !controller.signal.aborted)
        void bridge
          .postMessage({
            action: "identity",
            churchName: user ? (user.churchName ?? "") : undefined,
            name,
            photo,
            language,
            appearance: accountAppearance,
          })
          .catch(() => {});
    };
    publish(user?.photoVersion ? user.photoThumbnail : null);
    if (
      user?.photoVersion &&
      !user.photoThumbnail &&
      !offline &&
      !user.mustChangePassword
    ) {
      const { id, photoVersion } = user;
      void profileThumbnail(photoVersion, controller.signal)
        .then((photoThumbnail) => {
          if (controller.signal.aborted) return;
          setUser((current) =>
            current?.id === id && current.photoVersion === photoVersion
              ? { ...current, photoThumbnail }
              : current,
          );
          rememberThumbnail(appStorage(), id, photoVersion, photoThumbnail);
        })
        .catch(() => {});
    }
    return () => controller.abort();
  }, [
    offline,
    user?.id,
    user?.churchName,
    user?.photoThumbnail,
    user?.mustChangePassword,
    loaded,
    publicOutput,
    user?.name,
    user?.firstName,
    user?.lastName,
    user?.photoVersion,
    language,
    accountAppearance,
    error,
  ]);
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.bootOutput = String(publicOutput);
    dataset.bootSlides = String(path === "slides");
    dataset.bootAppearance = publicOutput ? "dark" : currentAppearance;
  }, [currentAppearance, path, publicOutput]);
  useEffect(() => {
    if (publicOutput) {
      const controller = new AbortController();
      fetch("/api/auth/status", { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) setLanguage(null, data.defaultLanguage);
        })
        .catch(() => {});
      return () => controller.abort();
    }
    let active = true,
      checking = false;
    let retry: number | undefined;
    let disconnectVersion = 0;
    let preview: number | undefined;
    const showSavedAccount = () => {
      if (!active) return false;
      try {
        const storage = appStorage();
        if (storage.getItem(pendingLogoutKey) === "1") return false;
        const saved = readOfflineAccount(storage);
        if (!saved) return false;
        setLanguage(saved.language, saved.defaultLanguage);
        setAudioCacheUser(saved.id);
        setUser(saved);
        setOffline(true);
        setError("");
        setLoaded(true);
        return true;
      } catch {
        return false;
      }
    };
    const scheduleRetry = () => {
      if (
        !active ||
        retry !== undefined ||
        !navigator.onLine ||
        document.visibilityState !== "visible"
      )
        return;
      retry = window.setTimeout(() => {
        retry = undefined;
        void check();
      }, 5000);
    };
    const check = async () => {
      if (checking) return;
      window.clearTimeout(retry);
      retry = undefined;
      checking = true;
      const version = disconnectVersion;
      let accessRejected = false;
      try {
        if (!navigator.onLine) throw new TypeError("Offline");
        let pendingLogout = false;
        try {
          pendingLogout = appStorage().getItem(pendingLogoutKey) === "1";
        } catch {}
        if (pendingLogout) {
          const response = await fetch("/api/auth/logout", {
            method: "POST",
            signal: AbortSignal.timeout(5000),
          });
          if (!response.ok) throw new Error(tr("Connect to sign in again."));
          try {
            appStorage().removeItem(pendingLogoutKey);
          } catch {}
        }
        const res = await fetch("/api/auth/me", {
          signal: AbortSignal.timeout(5000),
          cache: "no-store",
        });
        if (!active) return;
        if (res.ok) {
          const u = await res.json().catch(() => null);
          if (!active) return;
          // A proxy can return a status page instead of a session during an outage.
          if (!u || typeof u.id !== "string" || typeof u.token !== "string")
            throw new TypeError(tr("The server is unavailable."));
          setLanguage(u.language, u.defaultLanguage);
          setAudioCacheUser(u.id);
          if (version === disconnectVersion) setOffline(!navigator.onLine);
          setError("");
          try {
            if (u.mustChangePassword) forgetAccount(appStorage());
            else u.photoThumbnail = rememberAccount(appStorage(), u);
          } catch {}
          setUser(u);
          sessionStorage.setItem(
            "church.slides.session",
            JSON.stringify({ token: u.token, name: u.name }),
          );
        } else if (res.status === 401 || res.status === 403) {
          window.clearTimeout(preview);
          accessRejected = true;
          // A reachable server is authoritative: never substitute an old offline identity.
          try {
            forgetAccount(appStorage());
          } catch {}
          sessionStorage.removeItem("church.slides.session");
          setAudioCacheUser(null);
          setUser(null);
          setOffline(false);
          const status = await fetch("/api/auth/status", {
            signal: AbortSignal.timeout(5000),
          });
          if (!status.ok)
            throw new Error(tr("Could not connect to the server."));
          const data = await status.json();
          if (active) {
            setSetup(data.setup);
            setLogos(data);
            setLanguage(null, data.defaultLanguage);
          }
        } else if (res.status >= 500)
          throw new TypeError(tr("The server is unavailable."));
        else throw new Error(tr("Could not load your account."));
      } catch (error) {
        if (!active) return;
        if (!accessRejected && isConnectionError(error) && showSavedAccount()) {
          scheduleRetry();
        } else
          setError(
            tr(
              "Connect to the server and sign in before using downloaded services.",
            ),
          );
      } finally {
        window.clearTimeout(preview);
        checking = false;
        if (active) setLoaded(true);
      }
    };
    const disconnected = () => {
      disconnectVersion++;
      setOffline(true);
      scheduleRetry();
    };
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      if (navigator.onLine) void check();
      else disconnected();
    };
    // Give a fast local session check one short head start to avoid flashing
    // offline controls. A slow check continues while cached content is usable.
    if (navigator.onLine && supportsOfflineRoute(location.pathname)) {
      preview = window.setTimeout(showSavedAccount, 100);
    }
    void check();
    const accountChanged = (event: StorageEvent) => {
      if (event.key === offlineAccountKey && event.newValue === null) {
        window.clearTimeout(preview);
        window.clearTimeout(retry);
        retry = undefined;
        setUser(null);
        setOffline(false);
        setAudioCacheUser(null);
      }
    };
    window.addEventListener("storage", accountChanged);
    window.addEventListener(reconnectEvent, check);
    window.addEventListener("online", check);
    window.addEventListener("offline", disconnected);
    window.addEventListener(offlineSessionEvent, disconnected);
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      window.clearTimeout(preview);
      window.clearTimeout(retry);
      window.removeEventListener("storage", accountChanged);
      window.removeEventListener(reconnectEvent, check);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", disconnected);
      window.removeEventListener(offlineSessionEvent, disconnected);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [publicOutput]);
  if (publicOutput) return children;
  if (!loaded && (!platform.accounts || lastAccountId)) return <LoadingShell />;
  if (!loaded || !user)
    return (
      <div
        className="signin-page platform-app"
        data-appearance={currentAppearance}
      >
        <SignInToolbar
          title={setup ? tr("Create your Admin account") : tr("Sign in")}
          busy={busy}
          setError={setError}
        />
        {loaded && (
          <main className="people-signin">
            <SignInLogo logos={logos} appearance={currentAppearance} />
            {!platform.accounts && (
              <h1>{setup ? tr("Create your Admin account") : tr("Sign in")}</h1>
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError("");
                const f = new FormData(e.currentTarget);
                try {
                  const res = await fetch(
                    `/api/auth/${setup ? "register" : "login"}`,
                    {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        name: f.get("name"),
                        password: f.get("password"),
                        rememberMe: f.get("rememberMe") === "on",
                      }),
                    },
                  );
                  const data = await res.json();
                  if (!res.ok) throw new Error(localizeMessage(data.message));
                  try {
                    appStorage().removeItem(pendingLogoutKey);
                  } catch {}
                  sessionStorage.setItem(
                    "church.slides.session",
                    JSON.stringify(data),
                  );
                  await flushPreferences();
                  location.reload();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                {tr("Username")}
                <input
                  name="name"
                  required
                  autoComplete="username"
                  pattern="[a-zA-Z0-9_-]{3,40}"
                  minLength={3}
                />
              </label>
              <label>
                {tr("Password")}
                <input
                  name="password"
                  required
                  type="password"
                  autoComplete={setup ? "new-password" : "current-password"}
                />
              </label>
              <label className="signin-remember">
                <input type="checkbox" name="rememberMe" disabled={busy} />
                {tr("Remember me")}
              </label>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              <button disabled={busy} aria-busy={busy}>
                {setup ? tr("Create Admin account") : tr("Sign in")}
              </button>
            </form>
          </main>
        )}
      </div>
    );
  if (user.mustChangePassword)
    return <RequiredPasswordChange appearance={currentAppearance} />;
  const allowed =
    path === "" ||
    path === "account" ||
    (path === "settings" ? user.userType === "Admin" : canAccess(user, path));
  return (
    <Auth.Provider value={user}>
      <AccountAppearanceContext.Provider
        value={{ ...preferences, appearance: accountAppearance, system }}
      >
        <OfflineSession.Provider value={offline}>
          <SidebarProvider app={workspaceApp}>
            <div
              key={user.id}
              className="platform-app"
              data-appearance={currentAppearance}
              data-custom-accent={customAccent ? "true" : undefined}
              style={accentStyle(customAccent)}
            >
              {offline &&
              path !== "account" &&
              !supportsOfflineRoute("/" + path) ? (
                <main className="content">
                  <h1>{tr("Epsilon is offline")}</h1>
                  <p>
                    {tr("You can open saved services and songs while offline.")}
                  </p>
                  {canAccess(user, "songs") && (
                    <p>
                      <a
                        href={appHref("/songs")}
                        onClick={(e) => followAppLink(e, offline)}
                      >
                        {tr("Songs")}
                      </a>
                    </p>
                  )}
                  {canAccess(user, "charts") && (
                    <p>
                      <a
                        href={appHref("/charts")}
                        onClick={(event) => followAppLink(event, offline)}
                      >
                        {tr("Open Charts")}
                      </a>
                    </p>
                  )}
                  {canAccess(user, "slides") && (
                    <p>
                      <a
                        href={appHref("/slides")}
                        onClick={(event) => followAppLink(event, offline)}
                      >
                        {tr("Open Slides")}
                      </a>
                    </p>
                  )}
                </main>
              ) : allowed ? (
                children
              ) : (
                <>
                  <header>
                    <AppBrand app="home" title={tr("Access unavailable")} />
                    <AccountToolbar />
                  </header>
                  <p className="content">
                    {tr(
                      "Your account does not have access to this app. Choose an available app, or ask an Admin for access.",
                    )}
                  </p>
                </>
              )}
            </div>
          </SidebarProvider>
        </OfflineSession.Provider>
      </AccountAppearanceContext.Provider>
    </Auth.Provider>
  );
}

type LogoStatus = { hasLogo?: boolean; hasDarkLogo?: boolean };
function SignInLogo({
  logos,
  appearance,
}: {
  logos: LogoStatus;
  appearance: Appearance;
}) {
  const dark = appearance === "dark" && logos.hasDarkLogo;
  if (!dark && !logos.hasLogo) return null;
  return (
    <img
      className="signin-logo"
      src={dark ? "/api/auth/logo?theme=dark" : "/api/auth/logo"}
      alt={tr("Church logo")}
    />
  );
}

function SignInToolbar({
  title,
  busy,
  setError,
}: {
  title: string;
  busy: boolean;
  setError: (message: string) => void;
}) {
  if (!platform.accounts) return null;
  return (
    <NativeAccountToolbar
      title={title}
      label={tr("Change server")}
      busy={busy}
      back={() =>
        void platform.accounts
          ?.postMessage({ action: "open" })
          .catch(() =>
            setError(tr("Could not leave this page. Please try again.")),
          )
      }
    />
  );
}

function RequiredPasswordChange({ appearance }: { appearance: Appearance }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [logos, setLogos] = useState<LogoStatus>({});
  useEffect(() => {
    const controller = new AbortController();
    void api<LogoStatus>("/auth/status", "GET", undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setLogos(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return (
    <div className="signin-page platform-app" data-appearance={appearance}>
      <SignInToolbar title={tr("Sign in")} busy={busy} setError={setError} />
      <main className="people-signin">
        <SignInLogo logos={logos} appearance={appearance} />
        <h1>{tr("Change your password to continue.")}</h1>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            const form = new FormData(event.currentTarget);
            setBusy(true);
            setError("");
            try {
              const session = await api<{ token: string; name: string }>(
                "/auth/password",
                "POST",
                {
                  currentPassword: form.get("currentPassword"),
                  newPassword: form.get("newPassword"),
                  confirmPassword: form.get("confirmPassword"),
                },
              );
              sessionStorage.setItem(
                "church.slides.session",
                JSON.stringify(session),
              );
              await flushPreferences();
              location.reload();
            } catch (error) {
              setError((error as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {tr("Current password")}
            <input
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              required
              maxLength={200}
              disabled={busy}
            />
          </label>
          <label>
            {tr("New password")}
            <input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              required
              maxLength={200}
              disabled={busy}
            />
          </label>
          <label>
            {tr("Confirm new password")}
            <input
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              required
              maxLength={200}
              disabled={busy}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="row">
            <button disabled={busy} aria-busy={busy}>
              {tr("Change password")}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void signOut()}
            >
              {tr("Sign out")}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useBrowserBoolean, chartsLightModeKey } from "./browser-setting";
import { trackInputModality } from "./input-modality";
import { setAudioCacheUser } from "./audio/range-cache";
import "./signin.css";
import { SidebarProvider } from "./Sidebar";
import { LoadingShell } from "./LoadingShell";
import { AccountToolbar } from "./AppHeader";
import { canAccess, type CurrentUser } from "./access";
export { canAccess } from "./access";
const Auth = createContext<CurrentUser | null>(null);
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
    if (token) {
      const headers = new Headers(
        input instanceof Request ? input.headers : undefined,
      );
      new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
      if (!headers.has("Authorization"))
        headers.set("Authorization", `Bearer ${token}`);
      init = { ...init, headers };
    }
  }
  return originalFetch(input, init);
};
export async function signOut() {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } finally {
    setAudioCacheUser(null);
    sessionStorage.removeItem("church.slides.session");
    location.assign(location.pathname);
  }
}
export function AuthGate({ children }: { children: ReactNode }) {
  const [chartsLightMode] = useBrowserBoolean(chartsLightModeKey, false);
  useEffect(() => {
    if (location.pathname.split("/")[1] === "charts")
      document.documentElement.dataset.bootAppearance = chartsLightMode
        ? "light"
        : "dark";
  }, [chartsLightMode]);
  useEffect(
    () =>
      trackInputModality(document, (value) => {
        document.documentElement.dataset.inputModality = value;
      }),
    [],
  );
  const [user, setUser] = useState<CurrentUser | null>(null),
    [loaded, setLoaded] = useState(false),
    [setup, setSetup] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const publicOutput =
    /^\/slides\/services\/[^/]+\/(audience|confidence)\/?$/.test(
      location.pathname,
    );
  useEffect(() => {
    if (publicOutput) return;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me");
        if (res.ok) {
          const u = await res.json();
          setAudioCacheUser(u.id);
          setUser(u);
          sessionStorage.setItem(
            "church.slides.session",
            JSON.stringify({ token: u.token, name: u.name }),
          );
        } else if (res.status === 401) {
          sessionStorage.removeItem("church.slides.session");
          const s = await fetch("/api/auth/status");
          if (!s.ok) throw new Error("Could not connect to the server.");
          setSetup((await s.json()).setup);
        } else throw new Error("Could not load your account.");
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoaded(true);
      }
    })();
  }, [publicOutput]);
  if (publicOutput) return children;
  if (!loaded) return <LoadingShell />;
  if (!user)
    return (
      <div className="signin-page">
        <main className="people-signin">
          <h1>{setup ? "Create your Admin account" : "Sign in"}</h1>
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
                    }),
                  },
                );
                const data = await res.json();
                if (!res.ok) throw new Error(data.message);
                sessionStorage.setItem(
                  "church.slides.session",
                  JSON.stringify(data),
                );
                location.reload();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Username
              <input
                name="name"
                required
                autoComplete="username"
                pattern="[a-zA-Z0-9_-]{3,40}"
                minLength={3}
              />
            </label>
            <label>
              Password
              <input
                name="password"
                required
                type="password"
                minLength={setup ? 10 : 1}
                autoComplete={setup ? "new-password" : "current-password"}
              />
            </label>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button disabled={busy}>
              {setup ? "Create Admin account" : "Sign in"}
            </button>
          </form>
        </main>
      </div>
    );
  const path = location.pathname.split("/")[1] || "";
  const allowed =
    path === "" ||
    path === "account" ||
    (path === "settings" ? user.userType === "Admin" : canAccess(user, path));
  return (
    <Auth.Provider value={user}>
      <SidebarProvider>
        <div
          className="platform-app"
          data-appearance={
            path === "charts" && !chartsLightMode ? "dark" : "light"
          }
        >
          {allowed ? (
            children
          ) : (
            <>
              <header>
                <h1>Access unavailable</h1>
                <AccountToolbar />
              </header>
              <p className="content">
                Your account does not have access to this app. Choose an
                available app, or ask an Admin for access.
              </p>
            </>
          )}
        </div>
      </SidebarProvider>
    </Auth.Provider>
  );
}

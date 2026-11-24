import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { t as tr } from "./i18n";
import { requestReconnect } from "./offline/account";
import { UserAvatar } from "./UserAvatar";
import "./account.css";
type Profile = {
  id: string;
  name: string;
  firstName: string;
  lastName: string;
  photoVersion: string | null;
};
export function AccountProfile() {
  const [profile, setProfile] = useState<Profile | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [currentPassword, setCurrentPassword] = useState(""),
    [newPassword, setNewPassword] = useState(""),
    [confirmPassword, setConfirmPassword] = useState("");
  const photo = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api<Profile>("/auth/profile", "GET", undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setProfile(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, []);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
      requestReconnect();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function upload(file?: File) {
    if (!file) return;
    await run(async () => {
      if (file.size > 5 * 1024 * 1024)
        throw new Error(tr("Profile pictures must be 5 MB or smaller."));
      const body = new FormData();
      body.append("file", file);
      const saved = await api<Profile>("/auth/profile/photo", "POST", body);
      // Uploading a photo must not discard unsaved changes to the name fields.
      setProfile((current) =>
        current ? { ...current, photoVersion: saved.photoVersion } : saved,
      );
    });
    if (photo.current) photo.current.value = "";
  }
  return (
    <div className="account-profile">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {profile && (
        <>
          <section className="account-section" aria-label={tr("Profile")}>
            <h3>{tr("Profile")}</h3>
            <div className="account-photo-row">
              <UserAvatar user={profile} own />
              <div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => photo.current?.click()}
                >
                  {tr("Upload profile picture")}
                </button>
                {profile.photoVersion && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const saved = await api<Profile>(
                          "/auth/profile/photo",
                          "DELETE",
                        );
                        setProfile((current) =>
                          current
                            ? { ...current, photoVersion: saved.photoVersion }
                            : saved,
                        );
                      })
                    }
                  >
                    {tr("Remove picture")}
                  </button>
                )}
                <p className="account-photo-help">
                  {tr("PNG, JPEG or WebP, up to 5 MB.")}
                </p>
              </div>
            </div>
            <input
              ref={photo}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => void upload(e.target.files?.[0])}
            />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const saved = await api<Profile>("/auth/profile", "PUT", {
                    name: profile.name,
                    firstName: profile.firstName,
                    lastName: profile.lastName,
                  });
                  setProfile(saved);
                });
              }}
            >
              <fieldset disabled={busy}>
                <div className="account-name-fields">
                  <label>
                    {tr("First name")}
                    <input
                      autoComplete="given-name"
                      maxLength={100}
                      value={profile.firstName}
                      onChange={(e) =>
                        setProfile({ ...profile, firstName: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    {tr("Last name")}
                    <input
                      autoComplete="family-name"
                      maxLength={100}
                      value={profile.lastName}
                      onChange={(e) =>
                        setProfile({ ...profile, lastName: e.target.value })
                      }
                    />
                  </label>
                </div>
                <label>
                  {tr("Username")}
                  <input
                    required
                    autoComplete="username"
                    pattern="[a-zA-Z0-9_-]{3,40}"
                    minLength={3}
                    maxLength={40}
                    value={profile.name}
                    onChange={(e) =>
                      setProfile({ ...profile, name: e.target.value })
                    }
                  />
                </label>
                <button>{tr("Save profile")}</button>
              </fieldset>
            </form>
          </section>
          <section
            className="account-section"
            aria-label={tr("Change password")}
          >
            <h3>{tr("Change password")}</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  if (newPassword !== confirmPassword)
                    throw new Error(tr("New passwords do not match."));
                  const session = await api<{ token: string; name: string }>(
                    "/auth/password",
                    "POST",
                    { currentPassword, newPassword, confirmPassword },
                  );
                  sessionStorage.setItem(
                    "church.slides.session",
                    JSON.stringify({
                      token: session.token,
                      name: session.name,
                    }),
                  );
                  setCurrentPassword("");
                  setNewPassword("");
                  setConfirmPassword("");
                });
              }}
            >
              <fieldset disabled={busy}>
                <label>
                  {tr("Current password")}
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    maxLength={200}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                </label>
                <label>
                  {tr("New password")}
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={10}
                    maxLength={200}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </label>
                <label>
                  {tr("Confirm new password")}
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={10}
                    maxLength={200}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </label>
                <button>{tr("Change password")}</button>
              </fieldset>
            </form>
          </section>
        </>
      )}
    </div>
  );
}

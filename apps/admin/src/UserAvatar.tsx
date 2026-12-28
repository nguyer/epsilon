import { useEffect, useState } from "react";
import {
  photoKey,
  photoUrl,
  watchPhotos,
  readPhotos,
  refreshPhotos,
  type AvatarUser,
  type DirectorySource,
  type Photos,
} from "./offline/directory-photos";
export type { AvatarUser } from "./offline/directory-photos";
import { AppIcon } from "./AppIcon";
import "./account.css";
export function useDirectoryPhotos(
  account: string,
  users: AvatarUser[] | undefined,
  source: DirectorySource,
  offline: boolean,
) {
  const [saved, setSaved] = useState<{ account: string; photos: Photos }>();
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    if (!account || !users) return;
    const controller = new AbortController();
    const { signal } = controller;
    setFinished(false);
    const update = (photos: Photos) => {
      if (!signal.aborted) setSaved({ account, photos });
    };
    const unsubscribe = watchPhotos(account, update);
    void (async () => {
      const cached = await readPhotos(account);
      if (signal.aborted) return;
      update(cached);
      if (!offline)
        await refreshPhotos(
          account,
          source,
          users,
          source === "people",
          signal,
        );
    })()
      .catch(() => {})
      .finally(() => {
        if (!signal.aborted) setFinished(true);
      });
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [account, users, source, offline]);
  return (user?: AvatarUser) => {
    const key = user && photoKey(user);
    if (key && saved?.account === account && saved.photos[key])
      return saved.photos[key];
    return offline || !finished ? null : undefined;
  };
}
export function UserAvatar({
  user,
  own = false,
  thumbnail,
  directory = "people",
}: {
  user?: AvatarUser | null;
  own?: boolean;
  thumbnail?: string | null;
  directory?: "people" | "scheduling";
}) {
  const [failed, setFailed] = useState("");
  const key = user && photoKey(user);
  const src = own
    ? (thumbnail ?? `/api/auth/profile/photo?v=${user?.photoVersion}`)
    : (thumbnail ?? (user ? photoUrl(directory, user) : ""));
  return (
    <span className="user-avatar" aria-hidden="true">
      {key && thumbnail !== null && failed !== src ? (
        <img src={src} alt="" onError={() => setFailed(src)} />
      ) : (
        <AppIcon name="user" />
      )}
    </span>
  );
}

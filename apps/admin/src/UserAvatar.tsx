import { useState } from "react";
import { AppIcon } from "./AppIcon";
import "./account.css";
export type AvatarUser = { id: string; photoVersion?: string | null };
export function UserAvatar({
  user,
  own = false,
  thumbnail,
  directory = "people",
}: {
  user?: AvatarUser | null;
  own?: boolean;
  thumbnail?: string;
  directory?: "people" | "scheduling";
}) {
  const [failed, setFailed] = useState("");
  const key = user?.photoVersion ? `${user.id}:${user.photoVersion}` : "";
  const src = own
    ? (thumbnail ?? `/api/auth/profile/photo?v=${user?.photoVersion}`)
    : `/api/${directory}/users/${user?.id}/photo?v=${user?.photoVersion}`;
  return (
    <span className="user-avatar" aria-hidden="true">
      {key && failed !== key ? (
        <img src={src} alt="" onError={() => setFailed(key)} />
      ) : (
        <AppIcon name="user" />
      )}
    </span>
  );
}

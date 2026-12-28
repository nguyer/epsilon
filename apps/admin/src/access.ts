export type CurrentUser = {
  language?: "en" | "es" | null;
  churchName?: string | null;
  defaultLanguage?: "en" | "es";
  id: string;
  mustChangePassword?: boolean;
  name: string;
  firstName?: string;
  lastName?: string;
  photoVersion?: string | null;
  photoThumbnail?: string;
  userType: "User" | "Admin";
  appAccess: string[];
};
export const accountDisplayName = (user: CurrentUser) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.name;

export const hasAppGrant = (u: CurrentUser | null, app: string) =>
  !!u &&
  (u.userType === "Admin" || (app !== "settings" && u.appAccess.includes(app)));

export const canAccess = (u: CurrentUser | null, app: string) =>
  (!!u && app === "plans") || hasAppGrant(u, app);

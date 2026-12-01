export type CurrentUser = {
  language?: "en" | "es" | null;
  defaultLanguage?: "en" | "es";
  id: string;
  mustChangePassword?: boolean;
  name: string;
  firstName?: string;
  lastName?: string;
  photoVersion?: string | null;
  userType: "User" | "Admin";
  appAccess: string[];
};
export const canAccess = (u: CurrentUser | null, app: string) =>
  !!u &&
  (u.userType === "Admin" || (app !== "settings" && u.appAccess.includes(app)));

export type CurrentUser = {
  id: string;
  name: string;
  userType: "User" | "Admin";
  appAccess: string[];
};
export const canAccess = (u: CurrentUser | null, app: string) =>
  !!u &&
  (u.userType === "Admin" || (app !== "settings" && u.appAccess.includes(app)));

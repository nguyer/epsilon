import { test } from "node:test";
import assert from "node:assert/strict";
import { canAccess, hasAppGrant, type CurrentUser } from "../src/access";
test("User Type and app grants control launcher links and direct app access", () => {
  const user: CurrentUser = {
    id: "1",
    name: "volunteer",
    userType: "User",
    appAccess: ["slides", "charts"],
  };
  assert.equal(canAccess(user, "slides"), true);
  assert.equal(canAccess(user, "charts"), true);
  assert.equal(canAccess(user, "plans"), true);
  assert.equal(canAccess(null, "plans"), false);
  assert.equal(hasAppGrant(user, "plans"), false);
  assert.equal(hasAppGrant({ ...user, appAccess: ["plans"] }, "plans"), true);
  assert.equal(canAccess(user, "settings"), false);
  assert.equal(canAccess(null, "slides"), false);
  const admin = { ...user, userType: "Admin" as const, appAccess: [] };
  assert.equal(hasAppGrant(admin, "plans"), true);
  for (const app of [
    "plans",
    "slides",
    "media",
    "songs",
    "charts",
    "people",
    "settings",
  ])
    assert.equal(canAccess(admin, app), true);
});

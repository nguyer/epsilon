import { test } from "node:test";
import assert from "node:assert/strict";
import { groupServices, localDate } from "../src/slides/service-groups";
import { canonicalRoute } from "../src/routes";
import type { ServicePlan } from "@church/planning-model";
test("service sidebar groups local calendar dates, sorts times and places unspecified times last", () => {
  const service = (id: string, date: string, time: string | null) =>
    ({ id, title: id, serviceDate: date, startTime: time }) as ServicePlan;
  const grouped = groupServices(
    [
      service("late", "2026-11-17", "19:00"),
      service("unknown", "2026-11-17", null),
      service("early", "2026-11-17", "09:00"),
      service("far", "2026-12-01", "09:00"),
      service("soon", "2026-11-18", "09:00"),
      service("old", "2026-10-01", "09:00"),
      service("recent", "2026-11-16", "09:00"),
    ],
    "2026-11-17",
  );
  assert.deepEqual(
    grouped.today.map((s) => s.id),
    ["early", "late", "unknown"],
  );
  assert.deepEqual(
    grouped.upcoming.map((s) => s.id),
    ["soon", "far"],
  );
  assert.deepEqual(
    grouped.previous.map((s) => s.id),
    ["recent", "old"],
  );
  assert.equal(localDate(new Date(2026, 0, 2, 0, 1)), "2026-01-02");
});
test("legacy links have stable canonical app routes and preserve audience IDs", () => {
  assert.equal(canonicalRoute(new URL("http://church/?slides")), "/slides");
  assert.equal(
    canonicalRoute(new URL("http://church/?musician")),
    "/music-stand",
  );
  assert.equal(canonicalRoute(new URL("http://church/")), "/songs");
  assert.equal(
    canonicalRoute(
      new URL("http://church/?screen=00000000-0000-4000-8000-000000000001"),
    ),
    "/slides/services/00000000-0000-4000-8000-000000000001/audience",
  );
  assert.equal(
    canonicalRoute(new URL("http://church/slides/settings?item=abc")),
    "/slides/settings?item=abc",
  );
});

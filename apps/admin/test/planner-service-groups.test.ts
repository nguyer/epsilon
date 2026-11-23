import { test } from "node:test";
import assert from "node:assert/strict";
import type { ServicePlan } from "@church/planning-model";
import { plannerServiceGroups } from "../src/planner-service-groups";
test("Plans lists today and upcoming services soonest first, and past services newest first", () => {
  const service = (id: string, date: string, time: string | null = null) =>
    ({
      id,
      title: id,
      serviceDate: date,
      startTime: time,
      isTemplate: false,
    }) as ServicePlan;
  const input = [
    service("far", "2026-12-06"),
    service("older", "2026-11-01"),
    service("today-late", "2026-11-23", "18:00"),
    service("past-early", "2026-11-22", "09:00"),
    service("soon", "2026-11-24"),
    service("today-no-time", "2026-11-23"),
    service("past-late", "2026-11-22", "18:00"),
    service("today-early", "2026-11-23", "09:00"),
    { ...service("template", "2026-11-23"), isTemplate: true },
  ];
  const result = plannerServiceGroups(input, "2026-11-23");
  assert.deepEqual(
    result.upcoming.map((s) => s.id),
    ["today-early", "today-late", "today-no-time", "soon", "far"],
  );
  assert.deepEqual(
    result.past.map((s) => s.id),
    ["past-late", "past-early", "older"],
  );
  assert.equal(
    input[0].id,
    "far",
    "sorting must not mutate the loaded catalog",
  );
  const tomorrow = plannerServiceGroups(input, "2026-11-24");
  assert.equal(tomorrow.upcoming[0].id, "soon");
  assert.equal(tomorrow.past[0].id, "today-no-time");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import type { ServicePlan } from "@church/planning-model";
import {
  adjacentPlannerServices,
  plannerServiceGroups,
} from "../src/planner-service-groups";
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

test("Service detail navigation includes same-day services, crosses dates, and honors archive visibility", () => {
  const service = (id: string, date: string, time = "10:00") =>
    ({ id, title: id, serviceDate: date, startTime: time }) as ServicePlan;
  const earlier = service("earlier", "2026-11-21", "18:00");
  const archived = {
    ...service("archived", "2026-11-22"),
    archivedAt: "2026-11-23",
  };
  const later = service("later", "2026-11-24", "09:00");
  const morning = service("same-day-morning", "2026-11-23", "09:00");
  const evening = service("same-day-evening", "2026-11-23", "18:00");
  const earliest = service("earlier-morning", "2026-11-21", "09:00");
  const catalog = [
    later,
    archived,
    evening,
    earliest,
    morning,
    earlier,
    { ...service("template", "2026-11-22"), isTemplate: true },
    service("later-evening", "2026-11-24", "18:00"),
  ];
  assert.deepEqual(adjacentPlannerServices(catalog, morning, false), {
    previous: earlier,
    next: evening,
  });
  assert.deepEqual(adjacentPlannerServices(catalog, morning, true), {
    previous: archived,
    next: evening,
  });
  assert.deepEqual(adjacentPlannerServices(catalog, evening, true), {
    previous: morning,
    next: later,
  });
  assert.equal(
    adjacentPlannerServices(catalog, earliest, true).previous,
    undefined,
  );
});

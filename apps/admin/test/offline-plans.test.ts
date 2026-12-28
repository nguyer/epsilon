import { createLibrarySong } from "../src/offline/songs";
import { songInput } from "@church/music-model";
import { serviceInput } from "@church/planning-model";
import {
  saveCreationData,
  createPlan,
  changeStaffing,
  isNewPlan,
  discardCreation,
} from "../src/offline/plans";
import type { Review } from "../src/offline/merge";
import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {
  pendingPlans,
  cachedPlan,
  editPlan,
  planLibrary,
  planReadiness,
  store,
  rememberPlan,
  saveOrder,
  syncPlans,
  projectItems,
} from "../src/offline/plans";
import type { ServiceDetail } from "@church/planning-model";
const plan: ServiceDetail = {
  id: "service",
  title: "Sunday",
  revision: 4,
  updatedAt: "",
  archivedAt: null,
  location: "",
  notes: "",
  startTime: null,
  serviceDate: "2027-03-14",
  serviceTypeId: null,
  items: ["a", "b", "c"].map((id, position) => ({
    id,
    position,
    title: id,
    serviceId: "service",
    kind: "reading",
    arrangementId: null,
    songId: null,
    songTitle: null,
    arrangementName: null,
    musicalKey: null,
    notes: "",
    durationMinutes: 1,
  })),
};
test("readiness compares downloads to server revisions even with a newer local draft", async () => {
  const user = "readiness-draft";
  await rememberPlan(user, plan);
  const first = await saveOrder(user, plan.id, 4, ["c", "b", "a"]);
  const draft = await saveOrder(user, plan.id, first.revision, ["b", "a", "c"]);
  assert.equal(draft.revision, 6);
  const pending = await planReadiness(user);
  assert.equal(pending.revisions.get(plan.id), 4);
  assert.equal(pending.plans[0].revision, 4);
  await store(
    user,
    (a) => {
      a.serviceList = [{ ...plan, revision: 5 }];
    },
    true,
  );
  const updated = await planReadiness(user);
  assert.equal(updated.revisions.get(plan.id), 5);
  assert.ok(updated.plans[0].revision < updated.revisions.get(plan.id)!);
  assert.deepEqual(await cachedPlan(user, plan.id), draft);
});
test("offline Plans, Slides and Charts share order, preserve hidden items and reject stale drags", async () => {
  const user = "order";
  await rememberPlan(user, plan);
  const changed = await saveOrder(user, plan.id, 4, ["c", "a"]);
  assert.deepEqual(
    changed.items.map((i) => i.id),
    ["c", "b", "a"],
  );
  assert.deepEqual(projectItems([{ id: "a" }, { id: "c" }], changed), [
    { id: "c" },
    { id: "a" },
  ]);
  await assert.rejects(saveOrder(user, plan.id, 4, ["a", "b", "c"]));
  await assert.rejects(saveOrder(user, plan.id, 5, ["a", "a"]));
  await rememberPlan(user, { ...plan, revision: 7 });
  assert.deepEqual(await cachedPlan(user, plan.id), changed);
  assert.deepEqual((await planLibrary("another")).plans, []);
  const queue = [{ id: plan.id, title: plan.title }];
  assert.deepEqual(await pendingPlans(user), queue);
  let started = false;
  const failed = await syncPlans(
    user,
    async <T>(path: string, method?: string) => {
      assert.ok(!method);
      return {
        ...plan,
        revision: 7,
        items: [plan.items[1], plan.items[0], plan.items[2]],
      } as T;
    },
    (items) => {
      started = true;
      assert.deepEqual(items, queue);
    },
  );
  assert.ok(started);
  assert.deepEqual(await pendingPlans(user), queue);
  assert.deepEqual(failed, [changed]);
  assert.deepEqual(await cachedPlan(user, plan.id), changed);
});
test("batch an offline edit, duplication, removal, addition and reorder and reconcile a lost response", async () => {
  const user = "edit",
    path = "/services/service";
  await rememberPlan(user, plan);
  const duplicate = await editPlan(
    user,
    plan.id,
    path + "/items/b/duplicate",
    "POST",
    { revision: 4 },
  );
  assert.equal(duplicate.items.length, 4);
  await editPlan(user, plan.id, path + "/items/a", "DELETE", { revision: 5 });
  await editPlan(user, plan.id, path + "/items/c", "PUT", {
    revision: 6,
    item: { kind: "announcement", title: "Changed" },
  });
  const added = await editPlan(user, plan.id, path + "/items", "POST", {
    revision: 7,
    item: { kind: "prayer", title: "Prayer" },
  });
  const next = await saveOrder(
    user,
    plan.id,
    8,
    added.items.map((i) => i.id).reverse(),
  );
  const server = {
    ...next,
    revision: 5,
    items: next.items.map((i, n) => ({
      ...i,
      id: i.id.length > 1 ? "new-" + n : i.id,
    })),
  };
  let sent: unknown;
  assert.deepEqual(
    await syncPlans(
      user,
      async <T>(url: string, method?: string, body?: unknown) => {
        if (!method) return plan as T;
        sent = body;
        throw new TypeError("disconnected");
      },
    ),
    [next],
  );
  assert.deepEqual(sent, {
    revision: 4,
    heading: {
      title: "Sunday",
      location: "",
      startTime: null,
      serviceDate: "2027-03-14",
      notes: "",
    },
    items: [
      {
        item: {
          kind: "prayer",
          title: "Prayer",
          notes: "",
          placeholder: false,
          arrangementId: null,
          scheduledKey: null,
          durationMinutes: 0,
        },
        newId: next.items[0].id,
        copyFrom: undefined,
      },
      {
        id: "c",
        item: {
          kind: "announcement",
          title: "Changed",
          notes: "",
          placeholder: false,
          arrangementId: null,
          scheduledKey: null,
          durationMinutes: 0,
        },
      },
      {
        item: {
          kind: "reading",
          title: "b",
          notes: "",
          placeholder: false,
          arrangementId: null,
          scheduledKey: null,
          durationMinutes: 1,
        },
        newId: next.items[2].id,
        copyFrom: "b",
      },
      { id: "b" },
    ],
    removed: ["a"],
  });
  assert.deepEqual(
    await syncPlans(user, async <T>(url: string, method?: string) => {
      assert.ok(!method);
      return server as T;
    }),
    [],
  );
  assert.deepEqual(await cachedPlan(user, plan.id), server);
});

test("rebase a reorder, two additions, and disjoint item fields on the latest service revision", async () => {
  const user = "plan-merge";
  await rememberPlan(user, plan);
  const path = "/services/service";
  await editPlan(user, plan.id, path + "/items/a", "PUT", {
    revision: 4,
    item: { kind: "reading", title: "Mine", durationMinutes: 1 },
  });
  const added = await editPlan(user, plan.id, path + "/items", "POST", {
    revision: 5,
    item: { kind: "prayer", title: "My prayer" },
  });
  await saveOrder(user, plan.id, 6, ["b", "a", "c", added.items[3].id]);
  const server = {
    ...plan,
    revision: 10,
    location: "Hall",
    items: [
      { ...plan.items[0], notes: "From server" },
      ...plan.items.slice(1),
      { ...plan.items[2], id: "d", title: "Welcome" },
    ],
  };
  let calls = 0;
  const failed = await syncPlans(
    user,
    async <T>(url: string, method?: string, body?: unknown) => {
      if (!method) return server as T;
      const patch = body as ReturnType<
        typeof import("../src/offline/plans").planPayload
      >;
      assert.equal(patch.revision, 10);
      assert.equal(patch.heading.location, "Hall");
      assert.deepEqual(
        patch.items.map((i) => ("id" in i ? i.id : i.item?.title)),
        ["b", "a", "c", "d", "My prayer"],
      );
      assert.equal(patch.items[1].item?.notes, "From server");
      assert.equal(patch.items[1].item?.title, "Mine");
      assert.deepEqual(patch.removed, []);
      calls++;
      throw new TypeError("Response lost");
    },
  );
  assert.equal(calls, 1);
  const saved = await cachedPlan(user, plan.id);
  assert.equal(saved?.location, "Hall");
  assert.deepEqual(failed, [saved]);
  const committed = {
    ...saved!,
    items: saved!.items.map((row, i) =>
      i === 4 ? { ...row, id: "new" } : row,
    ),
  };
  assert.deepEqual(
    await syncPlans(user, async <T>(_url: string, method?: string) => {
      assert.equal(method, undefined);
      return committed as T;
    }),
    [],
  );
});

test("review title and edit/delete independently and refuse stale decisions", async () => {
  const user = "edit-delete";
  await rememberPlan(user, plan);
  await editPlan(user, plan.id, "/services/service/items/c", "DELETE", {
    revision: 4,
  });
  await editPlan(user, plan.id, "/services/service/items/a", "PUT", {
    revision: 5,
    item: { title: "Mine", kind: "reading", durationMinutes: 1 },
  });
  const server = {
    ...plan,
    revision: 8,
    items: [
      { ...plan.items[0], title: "Theirs", notes: "New notes" },
      plan.items[1],
      { ...plan.items[2], title: "Edited" },
    ],
  };
  let review: Review | undefined;
  await syncPlans(
    user,
    async <T>(_url: string, method?: string) => {
      assert.equal(method, undefined);
      return server as T;
    },
    undefined,
    undefined,
    (_, r) => {
      review = r;
    },
  );
  assert.ok(review);
  assert.equal(review.differences.length, 2);
  assert.equal(review.differences[0].both, true);
  assert.equal(review.differences[1].local, "Deleted");
  await review.apply(["both", "server"]);
  const result = await cachedPlan(user, plan.id);
  assert.deepEqual(
    result?.items.map((i) => i.title),
    ["Theirs", "Mine", "b", "Edited"],
  );
  assert.equal(result?.items[1].notes, "New notes");
  await assert.rejects(review.apply(["local", "local"]));
});

test("opposing service orders can be resolved without discarding remote edits", async () => {
  const user = "different-orders";
  await rememberPlan(user, plan);
  await saveOrder(user, plan.id, 4, ["b", "a", "c"]);
  const remote = {
    ...plan,
    location: "Hall",
    revision: 8,
    items: [plan.items[2], plan.items[1], plan.items[0]],
  };
  let review: Review | undefined;
  await syncPlans(
    user,
    async <T>() => remote as T,
    undefined,
    undefined,
    (_, r) => {
      review = r;
    },
  );
  assert.ok(review);
  assert.equal(review.differences.length, 1);
  await review.apply(["local"]);
  const saved = await cachedPlan(user, plan.id);
  assert.deepEqual(
    saved?.items.map((i) => i.id),
    ["b", "a", "c"],
  );
  assert.equal(saved?.location, "Hall");
});

const input = serviceInput.parse({
  title: "Sunday",
  serviceDate: "2028-01-02",
});
test("offline template copies and final staffing survive a lost response with stable IDs", async () => {
  const user = "offline-template";
  const source = { ...plan, isTemplate: true, serviceDate: null };
  const group = { id: "group", name: "Band" };
  const role = { id: "role", groupId: group.id, name: "Singer" };
  await saveCreationData(
    user,
    { groups: [group], roles: [role], users: [], members: [] },
    [
      {
        plan: source,
        staffing: {
          revision: 4,
          groups: [{ ...group, groupId: group.id }],
          slots: [],
        },
      },
    ],
  );
  const first = await createPlan(user, { ...input, templateId: source.id });
  assert.notEqual(first.items[0].id, source.items[0].id);
  const staffed = await changeStaffing(user, first, "/slots", "POST", {
    groupId: group.id,
    roleId: role.id,
  });
  assert.equal(staffed.staffingStatus, "unassigned");
  await assert.rejects(
    changeStaffing(user, first, "/slots", "POST", {
      groupId: group.id,
      roleId: role.id,
    }),
  );
  const current = await cachedPlan(user, first.id);
  assert.ok(current && isNewPlan(current));
  assert.equal(current.creation.staffing.slots.length, 1);
  assert.equal((await planLibrary(user)).templates[0].id, source.id);
  assert.equal(await cachedPlan("other-account", first.id), undefined);
  let body: unknown;
  assert.equal(
    (
      await syncPlans(user, async (url, method, data) => {
        assert.equal(url, "/services/" + first.id + "/offline-create");
        assert.equal(method, "PUT");
        body = data;
        throw new TypeError("lost");
      })
    ).length,
    1,
  );
  assert.equal(
    (body as { items: { copyFrom: string }[] }).items[0].copyFrom,
    "a",
  );
  const { creation, ...service } = current;
  assert.deepEqual(
    await syncPlans(
      user,
      async <T>(_url: string, _method?: string, data?: unknown) => {
        assert.deepEqual(data, body);
        return { service, staffing: creation.staffing } as T;
      },
    ),
    [],
  );
  assert.deepEqual(await pendingPlans(user), []);
  assert.deepEqual(await cachedPlan(user, first.id), service);
});
test("a plan referencing a new local song waits for its arrangement before publication", async () => {
  const user = "local-dependency";
  const song = await createLibrarySong(
    user,
    songInput.parse({ title: "New song" }),
    null,
    true,
  );
  assert.equal((await planLibrary(user)).songs[0].id, song.id);
  const first = await createPlan(user, input);
  const next = await editPlan(
    user,
    first.id,
    "/services/" + first.id + "/items",
    "POST",
    {
      revision: 1,
      item: { kind: "song", arrangementId: song.arrangements[0].id },
    },
  );
  assert.equal(next.items[0].songTitle, song.title);
  let sent = false;
  assert.equal(
    (
      await syncPlans(user, async () => {
        sent = true;
        throw new Error();
      })
    ).length,
    1,
  );
  assert.equal(sent, false);
  assert.ok(isNewPlan(next));
  await discardCreation(user, next);
  assert.equal(await cachedPlan(user, first.id), undefined);
});

test("a draft service can change date and title before publishing", async () => {
  const user = "new-heading";
  const first = await createPlan(user, input);
  const next = await editPlan(user, first.id, "/services/" + first.id, "PUT", {
    ...input,
    title: "Evening",
    serviceDate: "2028-01-09",
    revision: first.revision,
  });
  assert.equal(next.serviceDate, "2028-01-09");
  assert.equal(next.title, "Evening");
  assert.ok(isNewPlan(next));
});

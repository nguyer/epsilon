// Run in a separate process so a forced exit loses all JS state.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { useStoragePort } from "../src/platform/files";
import type { StorageCommand } from "../src/platform";
import {
  cachedPlan,
  pendingPlans,
  rememberPlan,
  editPlan,
  syncPlans,
} from "../src/offline/plans";
import type { ServiceDetail } from "@church/planning-model";
const [, , directory, phase] = process.argv;
const { port1, port2 } = new MessageChannel();
port1.onmessage = ({
  data,
}: {
  data: { command: StorageCommand; id: number };
}) => {
  const c = data.command;
  const path = join(directory, c.store + "-" + c.key);
  let value: unknown = true;
  if (c.action === "read") {
    const bytes = existsSync(path) ? readFileSync(path) : null;
    value = bytes
      ? { data: bytes.toString("base64"), size: bytes.length }
      : null;
  } else if (c.action === "write") {
    assert.ok(c.last && !c.offset);
    writeFileSync(path + ".tmp", Buffer.from(c.data!, "base64"));
    renameSync(path + ".tmp", path);
  } else assert.fail(c.action);
  port1.postMessage({ id: data.id, value });
};
useStoragePort(port2);
const user = "member";
const plan: ServiceDetail = {
  id: "service",
  revision: 1,
  title: "Sunday",
  location: "",
  notes: "",
  serviceTypeId: null,
  updatedAt: "",
  archivedAt: null,
  startTime: null,
  serviceDate: "2027-04-18",
  items: [],
};
const server = join(directory, "committed.json");
if (phase === "save") {
  await rememberPlan(user, plan);
  await editPlan(user, plan.id, "/services/service", "PUT", {
    revision: 1,
    location: "",
    notes: "",
    startTime: null,
    serviceDate: "2027-04-18",
    title: "Sunday morning",
  });
  await syncPlans(user, async <T>(_path: string, method?: string) => {
    if (!method) return plan as T;
    assert.equal(method, "PUT");
    writeFileSync(server, JSON.stringify(await cachedPlan(user, plan.id)));
    process.exit(42);
  });
  assert.fail("expected an interrupted request");
}
assert.equal((await cachedPlan(user, plan.id))?.title, "Sunday morning");
assert.equal((await pendingPlans(user)).length, 1);
if (phase === "reconnect") {
  let writes = 0;
  await syncPlans(user, async <T>(_path: string, method?: string) => {
    if (method) writes++;
    return JSON.parse(readFileSync(server, "utf8")) as T;
  });
  assert.equal(writes, 0);
  assert.deepEqual(await pendingPlans(user), []);
}
port1.close();
port2.close();

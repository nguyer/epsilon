import type { AssignmentStatus } from "@church/planning-model";
import { store } from "./plans";
import { incremental } from "./delta";
import { api } from "../api";
import { exclusive } from "../platform/files";
import { retryable } from "./sync-state";
export type Assignment = {
  id: string;
  revision: number;
  status: AssignmentStatus;
  serviceId: string;
  serviceTitle: string;
  serviceDate: string;
  startTime: string | null;
  location: string;
  groupName: string;
  roleName: string;
  endsAt: string;
};

type Reply = Pick<Assignment, "id" | "revision" | "serviceTitle" | "endsAt"> & {
  status: "Confirmed" | "Declined";
};
export type AssignmentState = {
  items: Assignment[];
  pending: Reply[];
  rejected?: boolean;
};
export const emptyAssignments = (): AssignmentState => ({
  items: [],
  pending: [],
});
export function visibleAssignments(state: AssignmentState, now: number) {
  return state.items
    .filter((i) => Date.parse(i.endsAt) > now)
    .map((i) => {
      const reply = state.pending.find((p) => p.id === i.id);
      return reply ? { ...i, status: reply.status } : i;
    });
}
export function readAssignments(user: string) {
  return store(user, (a) => a.assignments ?? emptyAssignments());
}
export function enqueueReply(
  user: string,
  assignment: Assignment,
  status: Reply["status"],
) {
  return exclusive("responses." + user, () =>
    store(
      user,
      (a) => {
        const data = (a.assignments ??= emptyAssignments());
        const current = data.items.find((i) => i.id === assignment.id);
        if (!current || current.revision !== assignment.revision) return data;
        data.pending = data.pending.filter((i) => i.id !== assignment.id);
        if (status !== current.status)
          data.pending.push({
            id: current.id,
            serviceTitle: current.serviceTitle,
            revision: current.revision,
            status,
            endsAt: current.endsAt,
          });
        data.rejected = false;
        return data;
      },
      true,
    ),
  );
}
export async function refreshAssignments(
  user: string,
  signal: AbortSignal,
  request = api,
) {
  const get = async () =>
    request === api
      ? incremental<Assignment[]>(
          "/auth/assignments",
          (await readAssignments(user)).items,
          signal,
        )
      : request<Assignment[]>("/auth/assignments", "GET", undefined, signal);
  // Fetch before taking the write lock so a slow network cannot block a local response.
  const items = await get();
  return exclusive("responses." + user, async () => {
    signal.throwIfAborted();
    const data = await readAssignments(user);
    data.items = items.map((item) => {
      const current = data.items.find((i) => i.id === item.id);
      return current && current.revision > item.revision ? current : item;
    });
    data.rejected = false;
    for (const reply of [...data.pending]) {
      const current = data.items.find((i) => i.id === reply.id);
      if (current?.status !== reply.status) {
        if (
          !current ||
          current.revision !== reply.revision ||
          Date.parse(current.endsAt) <= Date.now()
        )
          data.rejected = true;
        else
          try {
            data.items = await request<Assignment[]>(
              "/auth/assignments/" + reply.id,
              "PUT",
              { revision: reply.revision, status: reply.status },
              signal,
            );
          } catch (e) {
            if (
              retryable(e) ||
              ![404, 409].includes((e as { status: number }).status)
            )
              throw e;
            data.items = await get();
            data.rejected = true;
          }
      }
      data.pending.shift();
    }
    signal.throwIfAborted();
    await store(
      user,
      (a) => {
        a.assignments = data;
      },
      true,
    );
    return data;
  });
}

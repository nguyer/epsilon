import {
  type ServiceItem,
  itemMutationInput,
  orderInput,
  revisionInput,
} from "@church/planning-model";
import { useLayoutEffect, useRef } from "react";
import { z } from "zod";
import {
  customInput,
  styleInput,
  themeBindingInput,
  slideAudioActionsInput,
  outputThemeOverridesInput,
  type Room,
  type DeckItem,
  type RecordState,
} from "@church/slides-model";
import { t as tr } from "../i18n";
import { equal } from "../offline/merge";
import {
  snapshot,
  editRoom,
  SlideConflict,
  type SlideChange,
} from "./slide-drafts";
import type { ServiceChannel } from "./service-channel";

const id = z.string().min(1).max(256);
const rev = z.number().int().nonnegative();
const target = z.object({ itemId: z.string().uuid(), revision: revisionInput });
const mutation = z.union([
  itemMutationInput,
  orderInput,
  target.extend({ action: z.enum(["read", "duplicate", "delete"]) }).strict(),
  itemMutationInput
    .extend({ action: z.literal("edit"), itemId: z.string().uuid() })
    .strict(),
]);
export type PlanMutation = z.infer<typeof mutation>;
export type SavePlan = (
  change: PlanMutation,
) => Promise<string | ServiceItem | undefined>;
const planRequest = z.object({ id, service: id, plan: mutation }).strict();

export function checkPlan(room: Room, change: PlanMutation) {
  if (
    room.service.revision !== change.revision ||
    room.service.archivedAt ||
    room.service.isTemplate
  )
    throw new SlideConflict();
  const ids = new Set(room.items.map((i) => i.id));
  if ("action" in change) {
    if (
      !ids.has(change.itemId) ||
      (change.action === "duplicate" && ids.size >= 200)
    )
      throw new SlideConflict();
    return;
  }
  if (
    "itemIds" in change
      ? change.itemIds.length !== ids.size ||
        new Set(change.itemIds).size !== ids.size ||
        change.itemIds.some((id) => !ids.has(id))
      : ids.size >= 200
  )
    throw new SlideConflict();
}
const request = z
  .object({
    id,
    service: id,
    item: id,
    session: id,
    change: z
      .discriminatedUnion("kind", [
        z
          .object({
            kind: z.literal("slides"),
            revision: rev,
            sourceHash: z.string(),
            data: z.unknown(),
          })
          .strict(),
        z
          .object({
            kind: z.literal("audio-actions"),
            revision: rev,
            data: slideAudioActionsInput,
          })
          .strict(),
        z
          .object({
            kind: z.literal("output-themes"),
            revision: rev,
            overrides: outputThemeOverridesInput,
          })
          .strict(),
      ])
      .optional(),
  })
  .strict();

export type SaveEdit = (
  source: DeckItem,
  change: SlideChange,
) => Promise<RecordState>;
type Client = { share: { collaboration: ServiceChannel }; outputId?: string };
type Context = {
  plan?: SavePlan;
  room: Room | null;
  clients?: Client[];
  save?: SaveEdit;
};
type EditorSession = { session: string; service: string; base: DeckItem };

export function checkedChange(
  base: DeckItem,
  item: DeckItem,
  change: SlideChange,
): SlideChange {
  const original = snapshot(base, change.kind);
  if (
    base.arrangementId !== item.arrangementId ||
    base.id !== item.id ||
    base.kind !== item.kind ||
    base.record.key !== item.record.key ||
    base.sourceHash !== item.sourceHash ||
    !equal(original, snapshot(item, change.kind)) ||
    original.revision !== change.revision
  )
    throw new SlideConflict();
  if (change.kind !== "slides") return change;
  if (
    change.sourceHash !== item.sourceHash ||
    base.themeStamp !== item.themeStamp
  )
    throw new SlideConflict();
  const song = z.union([
    z.object({ style: styleInput, theme: themeBindingInput }).strict(),
    styleInput,
  ]);
  return {
    ...change,
    data: (item.kind === "song" ? song : customInput).parse(change.data),
  };
}

// Each peer can write only the item it opened, against the host's copy at
// that point. Offline saves may change content without changing a revision.
export function useEditorHost(context: Context) {
  const latest = useRef(context);
  const onRender = useRef<(() => void) | null>(null);
  const sessions = useRef(new WeakMap<ServiceChannel, EditorSession>());
  const jobs = useRef(Promise.resolve());
  useLayoutEffect(() => {
    latest.current = context;
    onRender.current?.();
  });
  useLayoutEffect(() => {
    async function handle(channel: ServiceChannel, message: unknown) {
      const parsed = z.union([request, planRequest]).safeParse(message);
      if (!parsed.success) return;
      const { service } = parsed.data;
      const reply = (value: object) =>
        channel.sendEdit({ id: parsed.data.id, ...value });
      const { room, clients, save, plan } = latest.current;
      if (
        !channel.editable ||
        !clients?.some(
          (c) => !c.outputId && c.share.collaboration === channel,
        ) ||
        !room ||
        room.service.id !== service ||
        room.service.archivedAt ||
        room.service.isTemplate
      ) {
        reply({ error: 403 });
        return;
      }
      if ("plan" in parsed.data) {
        if (!plan || !channel.permissions?.plans) {
          reply({ error: 403 });
          return;
        }
        try {
          checkPlan(room, parsed.data.plan);
          const result = await plan(parsed.data.plan);
          reply(
            typeof result === "object"
              ? { ok: true, detail: result }
              : { ok: true, added: result },
          );
        } catch (e) {
          reply({
            error:
              e instanceof SlideConflict ||
              (e as { status?: number }).status === 409
                ? 409
                : 500,
          });
        }
        return;
      }
      const { item: id, session, change } = parsed.data;
      const item = room.items.find((i) => i.id === id);
      if (
        !item ||
        !save ||
        (item.kind === "song" &&
          change?.kind === "audio-actions" &&
          !channel.permissions?.songs)
      ) {
        reply({ error: 403 });
        return;
      }
      if (!change) {
        sessions.current.set(channel, { session, service, base: item });
        if (
          !reply({
            item: {
              ...item,
              record: { ...item.record, updatedBy: "", updatedAt: "" },
            },
          })
        )
          reply({ error: 413 });
        return;
      }
      try {
        const opened = sessions.current.get(channel);
        if (!opened || opened.session !== session || opened.service !== service)
          throw new SlideConflict();
        const value = checkedChange(opened.base, item, change);
        const next = editRoom(
          { ...room, items: [opened.base] },
          undefined,
          opened.base,
          value,
        ).room.items[0];
        const saved = await save(item, value);
        if (value.kind === "slides")
          next.record = { ...next.record, revision: saved.revision };
        else if (value.kind === "audio-actions")
          next.audioRevision = saved.revision;
        else next.outputThemeRevision = saved.revision;
        // The websocket snapshot or offline cache update can reach React
        // after the save resolves. Serialize the next peer against that update.
        const committed = () => {
          const current = latest.current.room?.items.find((i) => i.id === id);
          if (!current) return;
          const observed = snapshot(current, value.kind);
          if (
            observed.revision === saved.revision &&
            (observed.revision !== value.revision ||
              equal(observed, snapshot(next, value.kind)))
          )
            return current;
        };
        if (!committed())
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 1500);
            onRender.current = () => {
              if (committed()) {
                clearTimeout(timer);
                resolve();
              }
            };
          });
        onRender.current = null;
        const current = committed();
        // Keep the other autosave streams at the version this peer opened.
        if (current && value.kind === "slides") {
          next.themeStamp = current.themeStamp;
          next.theme = current.theme;
          next.style = current.style;
          next.record = current.record;
        }
        opened.base = next;
        reply({ revision: saved.revision });
      } catch (e) {
        reply({
          error:
            e instanceof SlideConflict ||
            (e as { status?: number }).status === 409
              ? 409
              : 500,
        });
      }
    }
    function receive(event: Event) {
      const channel = event.currentTarget as ServiceChannel;
      const message = (event as CustomEvent).detail;
      jobs.current = jobs.current
        .then(() => handle(channel, message))
        .catch(() => {});
    }
    const channels = context.clients?.map((c) => c.share.collaboration) ?? [];
    for (const channel of channels) channel.addEventListener("edit", receive);
    return () => {
      for (const channel of channels)
        channel.removeEventListener("edit", receive);
    };
  }, [context.clients]);
}

function sendRequest(
  channel: ServiceChannel,
  service: string,
  payload:
    | { plan: PlanMutation }
    | { item: string; session: string; change?: SlideChange },
) {
  return new Promise<{
    item?: DeckItem;
    revision?: number;
    added?: string;
    detail?: ServiceItem;
  }>((resolve, reject) => {
    const id = crypto.randomUUID();
    function finish() {
      clearTimeout(timer);
      channel.removeEventListener("edit", receive);
    }
    function failed(status?: number) {
      finish();
      reject(
        Object.assign(
          new Error(
            status === 409 && "plan" in payload
              ? tr("Service item list changed.")
              : status === 409
                ? tr(
                    "Another operator saved changes to this item. Your local edits are kept.",
                  )
                : tr(
                    "Could not edit this item on the host. Check the connection and try again.",
                  ),
          ),
          { status },
        ),
      );
    }
    function receive(event: Event) {
      const result = (event as CustomEvent).detail;
      if (result?.id !== id) return;
      if (
        result.error ||
        !("plan" in payload
          ? result.ok === true &&
            ("action" in payload.plan && payload.plan.action === "read"
              ? result.detail?.id === payload.plan.itemId &&
                result.detail.serviceId === service
              : result.added === undefined || typeof result.added === "string")
          : payload.change
            ? rev.safeParse(result.revision).success
            : result.item?.id === payload.item)
      )
        return failed(result.error);
      finish();
      resolve(result);
    }
    const timer = setTimeout(() => failed(), 15000);
    channel.addEventListener("edit", receive);
    if (!channel.sendEdit({ id, service, ...payload })) failed();
  });
}
export async function remotePlan(
  channel: ServiceChannel,
  service: string,
  plan: PlanMutation,
) {
  const parsed = mutation.safeParse(plan);
  if (!parsed.success)
    throw Object.assign(new Error(tr("Service item list changed.")), {
      status: 409,
    });
  const reply = await sendRequest(channel, service, { plan: parsed.data });
  return "action" in plan && plan.action === "read"
    ? reply.detail
    : reply.added;
}
export function remoteEditor(
  channel: ServiceChannel,
  service: string,
  item: string,
) {
  const session = crypto.randomUUID();
  const send = (change?: SlideChange) =>
    sendRequest(channel, service, { item, session, change });
  return {
    channel,
    session,
    service,
    item,
    open: async () => (await send()).item!,
    save: async (source: DeckItem, change: SlideChange) => ({
      ...source.record,
      revision: (await send(change)).revision!,
    }),
  };
}

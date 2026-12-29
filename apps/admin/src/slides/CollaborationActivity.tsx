import { readDirectory, cachedStaff } from "../offline/plans";
import { cachedSong } from "../offline/songs";
import { useCurrentUser } from "../auth";
import { useState, useEffect, useSyncExternalStore } from "react";
import { t as tr } from "../i18n";
import type { Activity, Editors, Change } from "./service-channel";
import type { Room } from "@church/slides-model";
import type { State } from "./LocalControl";

const bus = new EventTarget();
let mine: (Activity & { service?: string }) | undefined;
let others: Editors = [];
function subscribe(fn: () => void) {
  bus.addEventListener("change", fn);
  return () => bus.removeEventListener("change", fn);
}
function update(next: Editors) {
  if (JSON.stringify(others) === JSON.stringify(next)) return;
  others = next;
  bus.dispatchEvent(new Event("change"));
}
export function useEditing(
  area: Activity["area"],
  enabled: boolean,
  id?: string,
  service?: string,
) {
  useEffect(() => {
    if (!enabled) return;
    const target = { area, id, service };
    mine = target;
    bus.dispatchEvent(new Event("change"));
    return () => {
      if (mine === target) {
        mine = undefined;
        bus.dispatchEvent(new Event("change"));
      }
    };
  }, [area, id, service, enabled]);
}
export function useActivity(
  state: State,
  room: Room | null,
  hosting: boolean,
  displayName: string,
) {
  const target = useSyncExternalStore(subscribe, () => mine);
  const service = room?.service.id;
  const guest =
    state.mode === "remote" ? state.share?.collaboration : undefined;
  useEffect(() => () => update([]), [service, hosting, guest]);
  useEffect(() => {
    if (!service || !room || (!hosting && !guest)) return;
    const clients = (state.controllers ?? []).filter((c) => !c.outputId);
    const channels = guest
      ? [guest]
      : clients.map((c) => c.share.collaboration);
    function sync() {
      const eligible =
        target &&
        (!target.service || target.service === service) &&
        (target.area === "songs"
          ? guest
            ? guest.scope?.service === service &&
              guest.scope?.arrangements.includes(target.id ?? "")
            : room?.items.some((i) => i.arrangementId === target.id)
          : !target.id || room?.items.some((i) => i.id === target.id));
      const self: Editors =
        eligible && target
          ? [
              {
                area: target.area,
                id: target.id,
                name: displayName.slice(0, 260),
              },
            ]
          : [];
      if (guest) {
        guest.presence(service!, self);
        update(
          guest.editors?.service === service ? guest.editors!.editors : [],
        );
        return;
      }
      const rows = clients.flatMap((c) => {
        const ch = c.share.collaboration;
        const e =
          ch.ready && ch.editors?.service === service
            ? ch.editors?.editors[0]
            : undefined;
        if (!e) return [];
        if (
          e.area === "songs"
            ? !room?.items.some((i) => i.arrangementId === e.id)
            : e.id && !room?.items.some((i) => i.id === e.id)
        )
          return [];
        return [
          {
            channel: ch,
            editor: {
              ...e,
              name: c.device.displayName
                ? c.device.displayName + " · " + c.device.name
                : c.device.name,
            },
          },
        ];
      });
      update(rows.map((r) => r.editor));
      for (const ch of channels) {
        const list = [
          ...self,
          ...rows.filter((r) => r.channel !== ch).map((r) => r.editor),
        ];
        ch.presence(
          service!,
          list.filter((e) => e.area === "slides" || ch.permissions?.[e.area]),
        );
      }
    }
    sync();
    for (const ch of channels) {
      ch.addEventListener("presence", sync);
      ch.addEventListener("scope", sync);
    }
    return () => {
      for (const ch of channels) {
        ch.removeEventListener("presence", sync);
        ch.removeEventListener("scope", sync);
      }
    };
  }, [
    service,
    room?.items,
    hosting,
    guest,
    state.controllers,
    target,
    displayName,
  ]);
}
export function EditingNow({
  area,
  id,
  room,
}: {
  area?: Activity["area"];
  id?: string;
  room?: Room | null;
}) {
  const entries = useSyncExternalStore(subscribe, () => others);
  const rows = entries.filter(
    (e) => !area || (e.area === area && (!id || id === e.id)),
  );
  if (!rows.length) return null;
  return (
    <div className="session-editors" role="status">
      {rows.map((e, i) => {
        const title = room?.items.find((item) =>
          e.area === "songs"
            ? !!e.id && item.arrangementId === e.id
            : item.id === e.id,
        )?.title;
        const label =
          e.area === "songs"
            ? tr("Songs")
            : e.area === "plans"
              ? tr("Plans")
              : tr("Slides");
        return (
          <small key={i}>
            {tr("{v0} is editing {v1}", {
              v0: e.name,
              v1: title ? label + " · " + title : label,
            })}
          </small>
        );
      })}
    </div>
  );
}
export type Collision = {
  incoming: Change;
  current: Change;
  name: string;
  resolve: (useIncoming: boolean) => void;
};
export function ReviewCollisions({
  items,
  room,
}: {
  items: Collision[];
  room: Room | null;
}) {
  const user = useCurrentUser()!.id;
  const [labels, setLabels] = useState(new Map<string, string>());
  const service = room?.service.id;
  useEffect(() => {
    if (!items.length || !service) return;
    let active = true;
    const map = new Map<string, string>();
    async function load() {
      const changes = items.flatMap((i) => [i.current, i.incoming]);
      if (changes.some((c) => c.kind === "assignment")) {
        const [directory, staff] = await Promise.all([
          readDirectory(user),
          cachedStaff(user, service!),
        ]);
        for (const u of directory?.users ?? [])
          map.set(
            u.id,
            [u.firstName, u.lastName].filter(Boolean).join(" ") || u.name,
          );
        for (const s of staff?.slots ?? []) {
          const role = directory?.roles.find((r) => r.id === s.roleId);
          const group = staff?.groups.find((g) => g.id === s.serviceGroupId);
          if (role && group) map.set(s.id, group.name + " · " + role.name);
        }
      }
      for (const id of new Set(
        changes.flatMap((c) => (c.kind === "song" ? [c.song] : [])),
      )) {
        const song = await cachedSong(user, id);
        for (const a of song.arrangements) map.set(a.id, a.name);
      }
      if (active) setLabels(map);
    }
    void load().catch(() => {});
    return () => {
      active = false;
    };
  }, [items, user, service]);
  if (!items.length) return null;
  function describe(c: Change) {
    if (c.kind === "order")
      return c.ids
        .map(
          (id, i) =>
            i +
            1 +
            ". " +
            (room?.items.find((item) => item.id === id)?.title ?? id),
        )
        .join("\n");
    if (c.kind === "lyrics") return c.key + "\n" + c.chart;
    if (c.kind === "assignment")
      return c.user ? (labels.get(c.user) ?? c.user) : tr("Unassigned");
    return (labels.get(c.arrangement) ?? c.arrangement) + " · " + (c.key ?? "");
  }
  return (
    <section className="session-conflicts">
      <strong>
        {tr("Review changes")} ({items.length})
      </strong>
      <small>{tr("Session only. Each editor syncs their own changes.")}</small>
      {items.map(({ current, incoming, name, resolve }, i) => {
        const target = room?.items.find((item) =>
          incoming.kind === "lyrics"
            ? item.arrangementId === incoming.arrangement
            : incoming.kind === "song" && item.id === incoming.item,
        );
        return (
          <div key={i}>
            <strong>
              {target?.title ??
                (incoming.kind === "assignment"
                  ? labels.get(incoming.slot)
                  : undefined) ??
                (incoming.kind === "order"
                  ? tr("Service order")
                  : tr("People and roles"))}
            </strong>
            <small>{tr("Current version")}</small>
            <pre>{describe(current)}</pre>
            <small>{name}</small>
            <pre>{describe(incoming)}</pre>
            <div className="local-row-actions">
              <button className="secondary" onClick={() => resolve(false)}>
                {tr("Keep current")}
              </button>
              <button onClick={() => resolve(true)}>
                {tr("Use incoming")}
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}

import { reconcile, sameChange } from "./collaboration-merge";
import type { Collision } from "./CollaborationActivity";
import { accountDisplayName } from "../access";
import { useEffect, useRef, useState } from "react";
import {
  withReconciledTimings,
  lyricSlides,
  type Room,
} from "@church/slides-model";
import { useCurrentUser } from "../auth";
import { hasAppGrant } from "../access";
import { cachedPlan, cachedStaff, store } from "../offline/plans";
import { cachedSong, pendingSongs } from "../offline/songs";
import type { State } from "./LocalControl";
import { parseSong } from "./local-lyrics";
import {
  area,
  changeKey,
  type ServiceChannel,
  type Change,
} from "./service-channel";
import {
  savedChange,
  clearSession,
  listen,
  ordered,
  publish,
  useChanges,
} from "./service-workspace";

// Check against this account's own catalog. Receiving a change never grants access
// to a song, service or directory, and never queues an API call for the recipient.
async function relevant(
  user: string,
  room: Room,
  c: Change,
  scope?: ServiceChannel["scope"],
) {
  const service = room.service.id;
  if (c.kind === "order") return ordered(room.items, c.ids) !== room.items;
  if (c.kind === "assignment")
    return (await cachedStaff(user, service))?.slots.some(
      (s) => s.id === c.slot,
    );
  if (c.kind === "lyrics" && scope?.service === service)
    return scope.arrangements.includes(c.arrangement);
  const plan = await cachedPlan(user, service);
  if (c.kind === "song") {
    const item =
      plan?.items.find((i) => i.id === c.item) ??
      room.items.find((i) => i.id === c.item);
    return (
      item?.songId === c.song &&
      (await cachedSong(user, c.song)).arrangements.some(
        (a) => a.id === c.arrangement,
      )
    );
  }
  return (
    room.items.some((i) => i.arrangementId === c.arrangement) ||
    plan?.items.some((i) => i.arrangementId === c.arrangement)
  );
}

export function useServiceSession(
  state: State,
  room: Room | null,
  host: boolean,
) {
  const account = useCurrentUser()!;
  const active = host || state.mode === "remote";
  const service = active ? room?.service.id : undefined;
  const current = useRef({ room, account, state, host });
  current.current = { room, account, state, host };
  const history = useRef(new Map<string, Change>());
  const agreed = useRef(new Map<string, Change>());
  const bases = useRef(new Map<string, Change>());
  const [collisions, setCollisions] = useState<Collision[]>([]);
  useEffect(() => {
    setCollisions([]);
  }, [service, host, account.id]);
  const peers = useRef(new Set<ServiceChannel>());
  const generation = useRef(0);
  const serial = useRef(Promise.resolve());
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (host && room)
      for (const c of state.controllers ?? [])
        if (!c.outputId)
          c.share.collaboration.announce(
            room.service.id,
            room.items.flatMap((i) =>
              i.arrangementId ? [i.arrangementId] : [],
            ),
          );
  }, [host, room?.items, room?.service.id, state.controllers]);
  useEffect(() => {
    const edits = history.current;
    generation.current++;
    return () => {
      generation.current++;
      edits.clear();
      agreed.current.clear();
      bases.current.clear();
      seen.current.clear();
      peers.current.clear();
      clearSession();
    };
  }, [service, account.id]);
  useEffect(() => {
    if (!service) return;
    if (host) {
      for (const [key, change] of agreed.current)
        if (!history.current.has(key)) history.current.set(key, change);
      agreed.current.clear();
    }
    const clients = () =>
      current.current.state.controllers
        ?.filter((c) => !c.outputId)
        .map((c) => c.share.collaboration) ?? [];
    const wires = host
      ? clients()
      : state.share
        ? [state.share.collaboration]
        : [];
    const connected = new Set(wires);
    for (const peer of connected)
      if (!peers.current.has(peer)) {
        for (const change of history.current.values())
          peer.send({
            service,
            change,
            base: host ? undefined : bases.current.get(changeKey(change)),
          });
      }
    peers.current = connected;
    function route(change: Change, from?: ServiceChannel, base?: Change) {
      const local = !from;
      const originalHost = host;
      const version = generation.current;
      serial.current = serial.current
        .then(async () => {
          const { room, account, state, host } = current.current;
          if (
            !room ||
            room.service.id !== service ||
            host !== originalHost ||
            room.service.archivedAt
          )
            return;
          if (from && (!from.ready || !peers.current.has(from))) return;
          if ((local || !host) && !hasAppGrant(account, area(change))) return;
          if (
            !(await relevant(
              account.id,
              room,
              change,
              host ? undefined : state.share?.collaboration.scope,
            )) ||
            version !== generation.current ||
            current.current.room?.service.id !== service ||
            (from && !peers.current.has(from))
          )
            return;
          const key = changeKey(change);
          seen.current.add(key);
          if (host) {
            if (local && base && !bases.current.has(key))
              bases.current.set(key, base);
            const currentVersion = history.current.get(key);
            const commit = (value: Change) => {
              history.current.set(key, value);
              publish(service, value);
              for (const peer of clients())
                peer.send({ service, change: value });
            };
            const merged = reconcile(base, currentVersion, change);
            if (!merged && currentVersion) {
              const device = state.controllers?.find(
                (c) => c.share.collaboration === from,
              )?.device;
              const name = device?.displayName
                ? device.displayName + " · " + device.name
                : device?.name || accountDisplayName(account);
              function review(versionToReview: Change): Collision {
                const conflict: Collision = {
                  current: versionToReview,
                  incoming: change,
                  name,
                  resolve: (useIncoming) => {
                    if (version !== generation.current || !current.current.host)
                      return;
                    const latest = history.current.get(key);
                    if (latest && !sameChange(latest, versionToReview)) {
                      const refreshed = review(latest);
                      setCollisions((list) =>
                        list.map((row) => (row === conflict ? refreshed : row)),
                      );
                      return;
                    }
                    commit(useIncoming ? change : versionToReview);
                    setCollisions((list) =>
                      list.filter((row) => row !== conflict),
                    );
                  },
                };
                return conflict;
              }
              setCollisions((list) => [
                ...list.filter(
                  (row) => changeKey(row.incoming) !== key || row.name !== name,
                ),
                review(currentVersion),
              ]);
              if (from) from.send({ service, change: currentVersion });
              return;
            }
            if (merged) commit(merged);
          } else {
            if (local) {
              history.current.set(key, change);
              if (base) bases.current.set(key, base);
              state.share?.collaboration.send({ service, change, base });
            } else {
              // Keep the last agreed value as the new host's merge baseline.
              // It must not be replayed as a fresh edit on a guest reconnect.
              agreed.current.set(key, change);
              history.current.delete(key);
              bases.current.delete(key);
            }
            publish(service, change);
          }
        })
        .catch(() => {});
    }
    const subscriptions = wires.map((ch) =>
      ch.subscribe((msg) => {
        if (msg.service === service) route(msg.change, ch, msg.base);
      }),
    );
    const off = listen((user, id, c, base) => {
      if (user === account.id && (!id || id === service))
        route(c, undefined, base);
    });
    return () => {
      off();
      for (const unsubscribe of subscriptions) unsubscribe();
    };
  }, [service, host, account.id, state.share, state.controllers]);
  // Replay only fields that really changed locally. Never publish a whole stale plan.
  useEffect(() => {
    if (!service) return;
    let alive = true;
    function send(c: Change, base?: Change) {
      if (alive && !seen.current.has(changeKey(c)))
        savedChange(account.id, service, c, base);
    }
    async function catchUp() {
      if (hasAppGrant(account, "songs"))
        for (const { edit } of await pendingSongs(account.id)) {
          if (
            edit.kind === "arrangement" &&
            (edit.base.chart !== edit.value.chart ||
              edit.base.musicalKey !== edit.value.musicalKey)
          )
            send(
              {
                kind: "lyrics",
                arrangement: edit.id,
                chart: edit.value.chart,
                key: edit.value.musicalKey,
              },
              {
                kind: "lyrics",
                arrangement: edit.id,
                chart: edit.base.chart,
                key: edit.base.musicalKey,
              },
            );
        }
      if (!hasAppGrant(account, "plans")) return;
      const entry = await store(account.id, (a) => a.plans[service!]);
      const local = entry?.local;
      if (!local) return;
      const ids = local.items.map((i) => i.id);
      if (local.items.some((i, n) => entry.base.items[n]?.id !== i.id))
        send(
          { kind: "order", ids },
          { kind: "order", ids: entry.base.items.map((i) => i.id) },
        );
      for (const i of local.items) {
        const before = entry.base.items.find((b) => b.id === i.id);
        if (
          before &&
          i.songId &&
          i.arrangementId &&
          (before.arrangementId !== i.arrangementId ||
            before.scheduledKey !== i.scheduledKey)
        )
          send(
            {
              kind: "song",
              item: i.id,
              song: i.songId,
              arrangement: i.arrangementId,
              key: i.scheduledKey ?? null,
            },
            before.arrangementId && before.songId
              ? {
                  kind: "song",
                  item: i.id,
                  song: before.songId,
                  arrangement: before.arrangementId,
                  key: before.scheduledKey ?? null,
                }
              : undefined,
          );
      }
      for (const s of local.staffingEdit?.slots ?? []) {
        const before = entry.staffing?.slots.find((b) => b.id === s.id);
        if (before && before.userId !== s.userId)
          send(
            { kind: "assignment", slot: s.id, user: s.userId },
            { kind: "assignment", slot: s.id, user: before.userId },
          );
      }
    }
    const run = () => void catchUp().catch(() => {});
    run();
    const wire = state.share?.collaboration;
    wire?.addEventListener("scope", run);
    return () => {
      alive = false;
      wire?.removeEventListener("scope", run);
    };
  }, [service, account.id, state.share]);
  return collisions;
}

// Only the presenter builds slides. Controllers and outputs receive the usual
// presentation snapshot, including its theme, via the existing deck channel.
export function useServiceProjection(source: Room | null, user: string) {
  const view = useChanges();
  const [result, set] = useState<{ base: Room; value: Room }>();
  useEffect(() => {
    if (!source || view?.service !== source.service.id) {
      set(undefined);
      return;
    }
    let active = true;
    const changes = view.changes;
    const order = changes.get("order:");
    const items =
      order?.kind === "order" ? ordered(source.items, order.ids) : source.items;
    void Promise.all(
      items.map(async (item) => {
        const selection = changes.get("song:" + item.id);
        const song = selection?.kind === "song" ? selection : undefined;
        const arrangement = song?.arrangement ?? item.arrangementId;
        if (!arrangement) return item;
        const edit = changes.get("lyrics:" + arrangement);
        if (!song && edit?.kind !== "lyrics") return item;
        const part =
          edit?.kind === "lyrics"
            ? { chart: edit.chart, musicalKey: edit.key }
            : (await cachedSong(user, song!.song)).arrangements.find(
                (a) => a.id === arrangement,
              );
        if (!part) return item;
        const scheduledKey = song ? song.key : item.scheduledKey;
        const parsed = (await parseSong(part.chart, part.musicalKey))(
          scheduledKey,
        );
        const style =
          item.sourceHash === parsed.sourceHash
            ? item.style
            : { ...item.style, breaks: [], lyricBoxes: undefined };
        return {
          ...item,
          ...parsed,
          style,
          arrangementId: arrangement,
          scheduledKey,
          slides: lyricSlides(parsed.lines, style),
        };
      }),
    )
      .then((items) => {
        if (active)
          set({ base: source, value: withReconciledTimings(source, items) });
      })
      .catch(() => {
        if (active) set(undefined);
      });
    return () => {
      active = false;
    };
  }, [source, view, user]);
  return source &&
    view?.service === source.service.id &&
    result?.base === source
    ? result.value
    : source;
}

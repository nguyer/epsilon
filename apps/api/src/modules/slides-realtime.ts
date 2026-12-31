import { SlidesDiscovery } from "./slides-discovery.js";
import { watchSessionExpiry } from "../session-expiry.js";
import {
  audienceOutput,
  confidenceOutput,
  slideResources,
} from "@church/slides-model";
import type { FastifyInstance } from "fastify";
import { WebSocketServer, WebSocket } from "ws";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Room, RecordState, OutputState } from "@church/slides-model";
import type { ServicePlan } from "@church/planning-model";
type User = {
  appAccess?: readonly string[];
  firstName?: string | null;
  lastName?: string | null;
  id: string;
  name: string;
  expiresAt: Date;
  userType?: string;
};
type Peer = Room["peers"][number];
type Client = {
  socket: WebSocket;
  role: "discovery" | "controller" | "audience" | "confidence" | null;
  serviceId: string | null;
  user?: User;
  tokenHash?: string;
  peer?: Peer;
  audioDevice?: boolean;
  alive: boolean;
  refreshing: boolean;
  refreshNeeded: boolean;
  subscriptionVersion: number;
  lastConfidenceKey?: string;
  deadline: ReturnType<typeof setTimeout>;
  expiry?: () => void;
};
export const liveCueInput = z
  .object({
    revision: z.number().int().min(0),
    automation: z.enum(["video", "exit-loop"]).optional(),
    blank: z.boolean().optional(),
    itemId: z.string().uuid().optional(),
    slideId: z.string().max(100).optional(),
    itemRevision: z.number().int().optional(),
    sourceHash: z.string().optional(),
  })
  .strict();
export type LiveCue = z.infer<typeof liveCueInput>;
const cueMessage = z
  .object({
    type: z.literal("take-live"),
    requestId: z.number().int().positive(),
    cue: liveCueInput,
  })
  .strict();
type Dependencies = {
  authenticate: (token: string, discovery?: boolean) => Promise<User>;
  takeLive: (
    serviceId: string,
    cue: LiveCue,
    user: User,
    originClientId?: string,
  ) => Promise<RecordState>;
  room: (id: string) => Promise<Room>;
  catalog: (user: User) => Promise<ServicePlan[]>;
  canSeeService?: (user: User, serviceId: string) => Promise<boolean>;
  themes?: () => Promise<import("@church/slides-model").ThemeCatalog>;
  output: (id: string) => Promise<{
    revision: number;
    output: OutputState;
    outputs?: Room["outputs"];
    outputThemes?: Room["outputThemes"];
  }>;
};
const subscribe = z.discriminatedUnion("role", [
  z
    .object({
      type: z.literal("subscribe"),
      role: z.literal("discovery"),
      token: z.string().min(1).max(128),
      serviceId: z.null(),
    })
    .strict(),
  z
    .object({
      type: z.literal("subscribe"),
      role: z.literal("controller"),
      serviceId: z.string().uuid().nullable(),
      token: z.string().min(1).max(128),
      clientId: z.string().min(1).max(100),
    })
    .strict(),
  z
    .object({
      type: z.literal("subscribe"),
      role: z.enum(["audience", "confidence"]),
      serviceId: z.string().uuid(),
    })
    .strict(),
]);
const selectService = z
  .object({
    type: z.literal("select-service"),
    serviceId: z.string().uuid().nullable(),
  })
  .strict();
const presence = z
  .object({
    type: z.literal("presence"),
    target: z.string().max(200),
    draft: z.string().max(2000),
  })
  .strict();
export function slidesRealtime(app: FastifyInstance, deps: Dependencies) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 65536,
    perMessageDeflate: false,
  });
  const clients = new Map<WebSocket, Client>();
  let stopping = false;
  const send = (client: Client, event: unknown) => {
    if (client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > 2 * 1024 * 1024) {
      client.socket.close(1013, "Connection is too slow; reconnect to resync");
      return;
    }
    const update = event as {
      type?: string;
      serviceId?: string;
      revision?: number;
      output?: { nextLine?: string; nextChords?: unknown; nextLines?: unknown };
      outputs?: Room["outputs"];
    };
    if (update.type === "confidence") {
      // Current words, chords and timing are immutable for a live revision.
      const key = JSON.stringify([
        update.serviceId,
        update.revision,
        update.output?.nextLine,
        update.output?.nextChords ?? [],
        update.output?.nextLines,
        update.outputs,
      ]);
      if (client.lastConfidenceKey === key) return;
      client.lastConfidenceKey = key;
    }
    client.socket.send(JSON.stringify(event));
  };
  const discovery = new SlidesDiscovery<Client>(send);
  function peers(serviceId: string) {
    return [...clients.values()]
      .filter(
        (c) => c.role === "controller" && c.serviceId === serviceId && c.peer,
      )
      .map((c) => c.peer!);
  }
  function broadcastPresence(serviceId: string | null) {
    if (!serviceId) return;
    const host = [...clients.values()].find(
      (client) => client.serviceId === serviceId && client.audioDevice,
    );
    const audioDevice = host?.peer
      ? { clientId: host.peer.clientId, name: host.peer.name }
      : null;
    const event = {
      type: "presence",
      serviceId,
      peers: peers(serviceId),
      audioDevice,
    };
    for (const client of clients.values())
      if (client.role === "controller" && client.serviceId === serviceId)
        send(client, event);
  }
  async function refresh(client: Client) {
    client.refreshNeeded = true;
    if (client.refreshing) return;
    client.refreshing = true;
    try {
      while (
        client.refreshNeeded &&
        !stopping &&
        client.socket.readyState === WebSocket.OPEN
      ) {
        client.refreshNeeded = false;
        if (client.role === "controller" && client.user) {
          const serviceId = client.serviceId,
            version = client.subscriptionVersion;
          const permitted =
            !serviceId ||
            ((await deps.canSeeService?.(client.user, serviceId)) ?? true);
          if (!permitted && version === client.subscriptionVersion) {
            client.serviceId = null;
            client.audioDevice = false;
            broadcastPresence(serviceId);
          }
          const [services, room, themes] = await Promise.all([
            deps.catalog(client.user),
            serviceId && permitted
              ? deps.room(serviceId)
              : Promise.resolve(null),
            deps.themes?.(),
          ]);
          if (version !== client.subscriptionVersion) {
            client.refreshNeeded = true;
            continue;
          }
          send(client, { type: "snapshot", services, room, themes });
        } else if (
          (client.role === "audience" || client.role === "confidence") &&
          client.serviceId
        ) {
          const current = await deps.output(client.serviceId);
          send(client, {
            type: client.role === "confidence" ? "confidence" : "output",
            serviceId: client.serviceId,
            revision: current.revision,
            outputs: current.outputs,
            ...(client.role === "audience"
              ? { outputThemes: current.outputThemes }
              : {}),
            output:
              client.role === "confidence"
                ? confidenceOutput(current.output)
                : audienceOutput(current.output),
          });
          if (client.role === "audience") {
            const room = await deps.room(client.serviceId);
            send(client, {
              type: "resources",
              serviceId: client.serviceId,
              resources: slideResources(room.items),
            });
          }
        }
      }
    } catch (e) {
      send(client, { type: "error", message: (e as Error).message });
      client.socket.close(4404, "Subscription is unavailable");
    } finally {
      client.refreshing = false;
    }
  }
  app.server.on("upgrade", (req, socket, head) => {
    if (req.url !== "/api/slides/socket") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      return;
    }
    if (req.headers.origin) {
      try {
        const origin = new URL(req.headers.origin);
        if (
          !["http:", "https:"].includes(origin.protocol) ||
          origin.host !== req.headers.host
        )
          throw new Error();
      } catch {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
    }
    if (stopping) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) =>
      wss.emit("connection", ws, req),
    );
  });
  wss.on("connection", (socket) => {
    const client: Client = {
      socket,
      role: null,
      serviceId: null,
      alive: true,
      refreshing: false,
      refreshNeeded: false,
      subscriptionVersion: 0,
      deadline: setTimeout(
        () => socket.close(4401, "Subscribe before receiving slides"),
        5000,
      ),
    };
    client.deadline.unref();
    clients.set(socket, client);
    let chain = Promise.resolve();
    let controllerToken: string | undefined;
    socket.on("error", () => {});
    socket.on("pong", () => {
      client.alive = true;
    });
    socket.on("message", (raw, isBinary) => {
      chain = chain
        .then(async () => {
          if (stopping || socket.readyState !== WebSocket.OPEN) return;
          if (isBinary) throw new Error("Text messages are required.");
          const message = JSON.parse(raw.toString());
          if (!client.role) {
            const data = subscribe.parse(message);
            if (data.role === "controller" || data.role === "discovery") {
              const user = await deps.authenticate(
                data.token,
                data.role === "discovery",
              );
              if (
                data.serviceId &&
                deps.canSeeService &&
                !(await deps.canSeeService(user, data.serviceId))
              )
                throw new Error("Service not found");
              if (socket.readyState !== WebSocket.OPEN) return;
              controllerToken = data.token;
              client.user = user;
              client.tokenHash = createHash("sha256")
                .update(data.token)
                .digest("hex");
              if (data.role === "controller") {
                for (const other of clients.values())
                  if (
                    other !== client &&
                    other.user?.id === user.id &&
                    other.peer?.clientId === data.clientId
                  )
                    other.socket.terminate();
                client.peer = {
                  clientId: data.clientId,
                  name: user.name,
                  target: "Choosing service",
                  draft: "",
                  seen: Date.now(),
                };
              }
              client.expiry = watchSessionExpiry(
                user.expiresAt,
                async () => {
                  const current = await deps.authenticate(
                    data.token,
                    data.role === "discovery",
                  );
                  client.user = current;
                  return current.expiresAt;
                },
                () =>
                  socket.close(4401, "Slides session expired; sign in again"),
              );
            }
            client.role = data.role;
            client.serviceId = data.serviceId;
            clearTimeout(client.deadline);
            if (client.role === "discovery") return;
            await refresh(client);
            broadcastPresence(client.serviceId);
            return;
          }
          if (client.role === "discovery") {
            const user = client.user;
            if (
              message?.action === "host" &&
              user?.userType !== "Admin" &&
              user?.appAccess &&
              !user.appAccess.includes("slides")
            )
              throw new Error("Slides access required");
            discovery.handle(
              client,
              message,
              [user?.firstName, user?.lastName]
                .filter(Boolean)
                .join(" ")
                .trim() || user?.name,
            );
            return;
          }
          if (client.role !== "controller" || !client.peer)
            throw new Error("Audience connections are read-only.");
          if (message.type === "select-service") {
            const data = selectService.parse(message);
            if (
              data.serviceId &&
              client.user &&
              deps.canSeeService &&
              !(await deps.canSeeService(client.user, data.serviceId))
            )
              throw new Error("Service not found");
            if (data.serviceId === client.serviceId) {
              await refresh(client);
              return;
            }
            const previous = client.serviceId;
            client.serviceId = data.serviceId;
            client.audioDevice = false;
            client.subscriptionVersion++;
            client.peer = {
              ...client.peer,
              target: "Choosing service",
              draft: "",
              seen: Date.now(),
            };
            broadcastPresence(previous);
            await refresh(client);
            broadcastPresence(client.serviceId);
            return;
          }
          if (message.type === "audio-device") {
            const data = z
              .object({
                type: z.literal("audio-device"),
                serviceId: z.uuid(),
                active: z.boolean(),
              })
              .strict()
              .parse(message);
            if (client.serviceId !== data.serviceId) return;
            const occupied = [...clients.values()].some(
              (other) =>
                other !== client &&
                other.serviceId === client.serviceId &&
                other.audioDevice,
            );
            if (!data.active || !occupied) client.audioDevice = data.active;
            broadcastPresence(client.serviceId);
            return;
          }
          if (message.type === "take-live") {
            const { requestId, cue } = cueMessage.parse(message);
            try {
              if (!client.serviceId || !controllerToken)
                throw new Error(
                  "Choose a service before sending a slide live.",
                );
              const user = await deps.authenticate(controllerToken);
              if (socket.readyState !== WebSocket.OPEN) return;
              if (
                deps.canSeeService &&
                !(await deps.canSeeService(user, client.serviceId))
              )
                throw new Error("Service not found");
              const record = await deps.takeLive(
                client.serviceId,
                cue,
                user,
                client.peer.clientId,
              );
              send(client, { type: "cue-result", requestId, record });
            } catch (e) {
              send(client, {
                type: "cue-result",
                requestId,
                error: (e as Error).message,
              });
            }
            return;
          }
          const data = presence.parse(message);
          client.peer = {
            ...client.peer,
            target: data.target,
            draft: data.draft,
            seen: Date.now(),
          };
          broadcastPresence(client.serviceId);
        })
        .catch((e) => {
          send(client, {
            type: "error",
            message:
              e instanceof z.ZodError
                ? "Invalid slides message."
                : (e as Error).message,
          });
          socket.close(
            client.role ? 4400 : 4401,
            "Slides subscription rejected",
          );
        });
    });
    socket.on("close", () => {
      clearTimeout(client.deadline);
      client.expiry?.();
      if (client.role === "discovery") discovery.close(client);
      clients.delete(socket);
      broadcastPresence(client.serviceId);
    });
  });
  // Transport liveness only. Application state is never polled by this timer.
  const heartbeat = setInterval(() => {
    for (const client of clients.values()) {
      if (!client.alive) {
        client.socket.terminate();
        continue;
      }
      client.alive = false;
      client.socket.ping();
    }
  }, 30000);
  heartbeat.unref();
  app.addHook("preClose", async () => {
    stopping = true;
    clearInterval(heartbeat);
    for (const client of clients.values()) client.socket.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  });
  return {
    peers,
    hasViewers(serviceId: string) {
      return [...clients.values()].some(
        (client) =>
          client.role &&
          client.serviceId === serviceId &&
          client.socket.readyState === WebSocket.OPEN,
      );
    },
    changed() {
      for (const client of clients.values())
        if (
          client.role === "controller" ||
          client.role === "confidence" ||
          client.role === "audience"
        )
          void refresh(client);
    },
    live(serviceId: string, record: RecordState, originClientId?: string) {
      for (const client of clients.values())
        if (client.serviceId === serviceId) {
          if (client.role === "audience")
            send(client, {
              type: "output",
              serviceId,
              revision: record.revision,
              output: audienceOutput(record.data as OutputState),
            });
          else if (client.role === "confidence")
            send(client, {
              type: "confidence",
              serviceId,
              revision: record.revision,
              output: confidenceOutput(record.data as OutputState),
            });
          else if (client.role === "controller")
            send(client, { type: "live", serviceId, record, originClientId });
        }
    },
    revokeUser(userId: string) {
      for (const client of clients.values())
        if (client.role === "controller" && client.user?.id === userId)
          client.socket.close(
            4401,
            "Account permissions changed; sign in again",
          );
    },
    revoke(tokenHash: string) {
      for (const client of clients.values())
        if (client.tokenHash === tokenHash)
          client.socket.close(4401, "Signed out");
    },
  };
}

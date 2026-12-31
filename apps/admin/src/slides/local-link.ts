import { readTrackTime } from "./track-time";
import { internetPath } from "./ice-route";
import { videoControl, validMove, type VideoMove } from "./video-control";
import { videoStarts } from "./video-start";
import { audioRole, type AudioRole } from "./controller-roster";
import { probeClock } from "./presentation-clock";
import { validReport, type Readiness } from "./preflight";
import type { WaitingDevice } from "./controller-roster";
import { parkPeerVideo } from "./peer-videos";
import type { Checkpoints } from "./presentation-transfers";
import {
  armedBackup,
  failoverDelay,
  designate,
  invitations,
  validTicket,
  validStandby,
  type Standby,
  type Ticket,
  type Backup,
} from "./handoff";
import type { SlidesBridge, State, Command } from "./LocalControl";

import { controllerLabels, readRoster, isOutputId } from "./controller-roster";
import { recoveryWindow, SessionGrants, watchPeer } from "./local-recovery";
import { LocalShare, isSelection } from "./local-share";
import { type DeviceTrust, type Remembered, verifyDevice } from "./local-trust";
import type { DeviceKind } from "../device-info";
export type HostDetails = Record<
  string,
  { device: string; username: string; kind?: DeviceKind; title?: string }
>;
export type Signal = {
  iceServers?: RTCIceServer[];
  device?: string;
  title?: string;
  kind?: DeviceKind;
  username?: string;
  details?: HostDetails;
  peer?: string;
  action: string;
  value?: unknown;
};
export type Link = {
  send: (signal: Signal) => Promise<unknown>;
  subscribe: (listener: (signal: Signal) => void) => () => void;
};
const commands = new Set(["next", "previous", "blank", "restore", "exit-loop"]);
// Only WebRTC connection descriptions travel through native discovery.
// Match the negotiated DTLS certificate fingerprints before granting control.
function binding(offer: string, answer: string) {
  const fingerprint = (sdp: string) => {
    const match = sdp.match(/^a=fingerprint:sha-256 ([a-f0-9:]+)\r?$/im);
    if (!match || match[1].length !== 95)
      throw new Error("Missing fingerprint");
    return match[1].toUpperCase();
  };
  return fingerprint(offer) + " " + fingerprint(answer);
}
export async function pairingCode(offer: string, answer: string) {
  const bytes = new TextEncoder().encode(binding(offer, answer));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return String(new DataView(digest).getUint32(0) % 1000000).padStart(6, "0");
}
// On a fresh retry, let the local interface finish gathering before
// asking WebRTC to resolve the host's mDNS names. Signaling still uses
// one description per side and the same DTLS fingerprint check.
export function deferredOffer(sdp: string) {
  const candidates: RTCIceCandidateInit[] = [];
  if (
    (sdp.match(/^m=/gm)?.length ?? 0) !== 1 ||
    !/^a=candidate:.*\.local /im.test(sdp)
  )
    return;
  const offer = sdp.replace(
    /^a=(candidate:[^\r\n]+|end-of-candidates)\r?\n/gm,
    (_, line: string) => {
      if (line.startsWith("candidate:"))
        candidates.push({ candidate: line, sdpMLineIndex: 0 });
      return "";
    },
  );
  if (candidates.length) return { offer, candidates };
}

function description(pc: RTCPeerConnection) {
  return new Promise<string>((resolve, reject) => {
    function finish() {
      clearTimeout(timeout);
      pc.removeEventListener("icegatheringstatechange", changed);
      const sdp = pc.localDescription?.sdp;
      if (sdp && sdp.includes("a=candidate:")) resolve(sdp);
      else reject(new Error("No ICE candidate"));
    }
    function changed() {
      if (pc.iceGatheringState === "complete") finish();
    }
    const timeout = setTimeout(finish, 3500);
    pc.addEventListener("icegatheringstatechange", changed);
    changed();
  });
}

// Only report counts, never the SDP, addresses, or device names.
export async function joinDiagnostics(pc: RTCPeerConnection) {
  const candidates = (sdp = "") => {
    const udp = sdp
      .split(/\r?\n/)
      .filter((line) => /^a=candidate:\S+ \d+ udp /i.test(line));
    return (
      udp.length +
      "u/" +
      udp.filter((line) => /\.local\.? /i.test(line)).length +
      "m"
    );
  };
  const summary =
    "ICE " +
    pc.iceConnectionState +
    " · L " +
    candidates(pc.localDescription?.sdp) +
    " · R " +
    candidates(pc.remoteDescription?.sdp);
  try {
    const stats = await pc.getStats();
    let pairs = 0,
      passed = 0;
    const sent: number[] = [],
      received: number[] = [];
    stats.forEach((row) => {
      if (row.type !== "candidate-pair") return;
      pairs++;
      if (row.state === "succeeded") passed++;
      if (typeof row.requestsSent === "number") sent.push(row.requestsSent);
      if (typeof row.responsesReceived === "number")
        received.push(row.responsesReceived);
    });
    const sum = (values: number[]) =>
      values.length ? values.reduce((a, b) => a + b, 0) : "?";
    return (
      summary +
      " · P " +
      passed +
      "/" +
      pairs +
      " · TX " +
      sum(sent) +
      " · RX " +
      sum(received)
    );
  } catch {
    return summary;
  }
}

type Client = {
  slot: number;
  id: string;
  pc: RTCPeerConnection;
  data: RTCDataChannel;
  share: LocalShare;
  timer?: ReturnType<typeof setTimeout>;
  code?: string;
  device?: Remembered;
  binding?: string;
  musician?: boolean;
  musicReady?: boolean;
  permissionTimer?: ReturnType<typeof setTimeout>;
  approved?: boolean;
  remember?: boolean;
  verifying?: boolean;
  grant?: string;
  handoff?: boolean;
  supportsRecovery?: boolean;
  progress?: Readiness;
  askRemember?: boolean;
  outputId?: string;
  audio?: AudioRole;
  videoReady?: boolean;
  stopVideo?: () => void;

  clock?: ReturnType<typeof probeClock>;
  heartbeat?: ReturnType<typeof watchPeer>;
  disconnected?: ReturnType<typeof setTimeout>;
};
export function localSlides(link: Link): SlidesBridge {
  let notify: Parameters<SlidesBridge["subscribe"]>[0] | undefined;
  let trust: DeviceTrust | undefined;
  let state: State = { mode: "idle", hosts: [] };
  let musicGuest = false;
  let hosting = false,
    automatic = false;
  let joining: ReturnType<typeof setTimeout> | undefined;
  let joinRetry: { host: string; searching: boolean } | undefined;
  const peers = new Map<string, Client>();
  let nextSlot = 0;
  let outputId: string | undefined;
  let audio: AudioRole | undefined;
  const grants = new SessionGrants();
  let resume: Ticket | undefined;
  let backup: Backup | undefined,
    standby: Standby | undefined,
    fallback: Ticket | undefined;
  let originalHost = false;
  let restoredBackup: string | undefined;
  let previousBackup: string | undefined;
  let readyManifest: string | undefined;
  let lastManifest: string | undefined;
  let presentationTitle = "";
  let promotion: ReturnType<typeof setTimeout> | undefined;
  let sawDirectory = false;
  function armed() {
    return (
      !outputId && !failed && armedBackup(standby, lastManifest, readyManifest)
    );
  }
  function armTimer() {
    clearTimeout(promotion);
    if (!armed() || phase !== "search") return;
    const candidate = standby;
    promotion = setTimeout(() => {
      if (
        phase === "search" &&
        !starting &&
        standby === candidate &&
        armed() &&
        (sawDirectory || navigator.onLine !== false)
      )
        void takeOver(presentationTitle);
    }, failoverDelay);
  }
  let promoted = false,
    starting = false,
    failed = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let resources = new Map<string, Blob>();
  let checkpoints: Checkpoints = new Map();
  let hostProgress: Readiness | undefined;
  let revision: string | undefined;
  const waiting = new Map<
    string,
    {
      device: WaitingDevice;
      identity: { id: string; device: { key: string } };
      timer: ReturnType<typeof setTimeout>;
      backup: boolean;
    }
  >();
  // Discovery sockets are independent of established WebRTC data channels.
  // Keep serving the surviving peers until the designated successor proves
  // its identity AND accepts our ticket. A directory listing isn't authority.
  let advertisement: Signal | undefined;
  let successor: Ticket | undefined;
  let probe: ReturnType<typeof setTimeout> | undefined;
  let probeExpiry: ReturnType<typeof setTimeout> | undefined;
  let probing = false;
  function watchSuccessor(ticket: Ticket, until = Date.now() + recoveryWindow) {
    clearTimeout(probeExpiry);
    successor = ticket;
    probeExpiry = setTimeout(
      () => {
        if (successor !== ticket) return;
        if (probing) void restartProbe?.();
        clearSuccessor();
      },
      Math.max(0, until - Date.now()),
    );
  }
  let challenge: Client | undefined;
  let joiningSuccessor = false;
  let restartProbe: (() => Promise<void>) | undefined;
  function discardChallenge() {
    const pending = challenge;
    challenge = undefined;
    joiningSuccessor = false;
    if (pending) clear(pending);
  }
  function clearSuccessor() {
    clearTimeout(probeExpiry);
    clearTimeout(probe);
    restartProbe = undefined;
    discardChallenge();
    successor = undefined;
    probing = false;
  }
  function checkSuccessor() {
    if (!hosting || !successor || !advertisement || probing) return;
    if ([...peers.values()].some((c) => !c.share.active)) {
      clearTimeout(probe);
      probe = setTimeout(checkSuccessor, 3000);
      return;
    }
    clearTimeout(probe);
    const previous = advertisement;
    probing = true;
    const target = successor;
    async function restore() {
      if (!probing || successor !== target || advertisement !== previous)
        return;
      discardChallenge();
      probing = false;
      await link.send({ action: "stop" }).catch(() => {});
      if (hosting && advertisement === previous && !probing) {
        if (successor === target) probe = setTimeout(checkSuccessor, 12000);
        void link.send(previous).catch(() => {
          if (hosting && !peers.size) stop("failed");
        });
      }
    }
    probe = setTimeout(() => void restore(), 2800);
    restartProbe = restore;
    void link
      .send({ action: "stop" })
      .then(() => {
        if (probing && advertisement === previous)
          return link.send({ action: "search" });
      })
      .catch(restore);
  }
  function forgetWaiting(grant: string) {
    const previous = waiting.get(grant);
    clearTimeout(previous?.timer);
    waiting.delete(grant);
    return previous;
  }
  function clearReports() {
    for (const grant of waiting.keys()) forgetWaiting(grant);
    revision = undefined;
    hostProgress = undefined;
  }
  function resetTransfer() {
    clearTimeout(deadline);
    starting = failed = false;
    clearTimeout(promotion);
    clearSuccessor();
    readyManifest = lastManifest = undefined;
    standby = fallback = backup = undefined;
    previousBackup = restoredBackup = undefined;
  }
  function cancelOffer() {
    const previous = previousBackup;
    previousBackup = undefined;
    backup = previous ? designate(previous, false) : undefined;
    refresh();
    distribute();
  }
  function follow(ticket: Ticket) {
    cancelRecovery();
    resetTransfer();
    clearReports();
    grants.clear();
    hosting = promoted = automatic = false;
    resume = ticket;
    recover();
  }
  function abortStart() {
    if (!starting) return;
    starting = false;
    failed = true;
    clearTimeout(deadline);
    void link.send({ action: "stop" }).catch(() => {});
    update("remote", state);
    if (phase) {
      phase = "search";
      recover();
    }
  }
  async function takeOver(title: string) {
    if (
      starting ||
      !standby ||
      outputId ||
      !trust ||
      (!phase && !standby.offer)
    )
      return;
    const host = standby.host;
    // A reconnect in flight must not replace the deck while we promote it.
    if (phase) for (const peer of peers.values()) clear(peer);
    clearTimeout(promotion);
    starting = true;
    failed = false;
    clearTimeout(retry);
    clearTimeout(joining);
    update("remote", state);
    deadline = setTimeout(abortStart, 15000);
    try {
      await link.send({ action: "stop" });
      if (!starting || host !== standby?.host) return;
      advertisement = {
        action: "host",
        value: host,
        title: title.slice(0, 201),
        device: trust.device,
        kind: trust.kind,
        username: trust.displayName.slice(0, 201),
      };
      await link.send(advertisement);
    } catch {
      if (host === standby?.host) abortStart();
    }
  }
  function promote() {
    if (!starting || !standby) return;
    const { host, admissions } = standby;
    cancelRecovery();
    for (const c of peers.values()) clear(c);
    clearReports();
    grants.clear();
    for (const entry of admissions) grants.admit(entry);
    resetTransfer();
    resume = undefined;
    hosting = promoted = true;
    refresh(host);
  }
  function distribute() {
    const controllers = state.controllers ?? [];
    // A screen that lost its link just before the host went down still
    // needs its existing admission on the backup. Exclude deliberate exits.
    const absent = [...waiting.values()]
      .filter((w) => backup?.tickets.has(w.identity.id))
      .map((w) => w.identity)
      .slice(0, 8 - controllers.length);
    const plan = backup && invitations(backup, [...controllers, ...absent]);
    for (const entry of controllers) {
      const client = peers.get(entry.id);
      if (!client?.handoff) continue;
      write(client, {
        standby:
          plan && entry.id === backup?.id
            ? {
                ...plan.standby,
                owner: plan.owner.token,
                manifest:
                  entry.progress === 100 && client.share.compareCache
                    ? revision
                    : undefined,
              }
            : null,
        fallback: plan?.tickets.get(entry.id) ?? null,
      });
      if (!current(client)) break;
    }
  }
  let retry: ReturnType<typeof setTimeout> | undefined;
  let expires: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let phase: "delay" | "search" | "join" | undefined;
  function cancelRecovery() {
    clearTimeout(promotion);
    clearTimeout(retry);
    clearTimeout(expires);
    clearTimeout(joining);
    phase = undefined;
    attempts = 0;
  }
  function searchAgain() {
    if (starting || !resume || phase !== "delay") return;
    clearTimeout(retry);
    phase = "search";
    sawDirectory = false;
    armTimer();
    joining = setTimeout(recover, 12000);
    void link.send({ action: "search" }).catch(recover);
  }
  function recover() {
    if (!resume || phase === "delay") return;
    if (starting) {
      starting = false;
      clearTimeout(deadline);
    }
    clearTimeout(joining);
    clearTimeout(promotion);
    if (!phase) {
      const origin = peers.values().next().value;
      lastManifest = origin?.share.manifest;
      presentationTitle = origin?.share.title ?? state.title ?? "";
      expires = setTimeout(() => stop("failed"), recoveryWindow);
    }
    phase = "delay";
    for (const c of peers.values()) clear(c);
    update("remote", {
      peer: resume.host,
      device: state.device,
      roster: state.roster,
      recovering: true,
    });
    void link.send({ action: "stop" }).catch(() => {});
    retry = setTimeout(searchAgain, Math.min(500 * 2 ** attempts++, 6000));
  }
  function wake() {
    if (starting || document.visibilityState === "hidden") return;
    if (hosting && successor) {
      checkSuccessor();
      return;
    }
    if (phase === "search") recover();
    searchAgain();
  }
  function update(mode: State["mode"], props: Partial<State> = {}) {
    state = {
      mode,
      hosts: [],
      peer: state.peer,
      ...((mode === "waiting" || mode === "remote") && state.title
        ? { title: state.title }
        : {}),
      ...props,
      ...(promoted ? { promoted } : {}),
      ...(backup
        ? {
            backup: backup.id,
            handoffId: backup.offer ? backup.host : undefined,
          }
        : {}),
      ...(mode === "remote"
        ? {
            standby: standby?.host,
            offered: standby?.offer,
            takingOver: starting,
            automaticTakeover: !!phase && armed(),
            transferFailed: failed,
          }
        : {}),
    };
    notify?.(state);
  }
  function canDirect(c: Client) {
    const permission = c.share.collaboration.permissions;
    return !!permission?.slides && permission.expires > Date.now();
  }
  function assignMusic(slot: unknown) {
    if (
      hosting &&
      [...peers.values()].some(
        (c) => c.musicReady && c.slot === slot && canDirect(c),
      )
    )
      refresh(state.peer, true, Number(slot));
  }
  function refresh(session = state.peer, report = false, assign?: number) {
    const clients = [...peers.values()];
    const connected = clients.filter((c) => c.musicReady);
    const eligible = connected.filter(canDirect);
    const musician =
      eligible.find((c) =>
        assign !== undefined ? c.slot === assign : c.id === state.musician?.id,
      ) ?? eligible[0];
    const charts = connected.map((c) => ({
      id: c.id,
      slot: c.slot,
      device: c.device!,
      eligible: eligible.includes(c),
      assigned: c === musician,
    }));
    const chartsChanged =
      charts.length !== state.charts?.length ||
      charts.some((d, i) => {
        const old = state.charts?.[i];
        return (
          old?.slot !== d.slot ||
          old.assigned !== d.assigned ||
          old.eligible !== d.eligible
        );
      });
    const pending = clients.find((c) => c.device && !c.approved);
    const controllers = clients
      .filter((c) => c.share.active)
      .map((c) => ({
        id: c.id,
        slot: c.slot,
        handoff: c.handoff,
        progress: c.progress ?? (c.share.verified ? 0 : ("attention" as const)),
        outputId: c.outputId,
        audio: c.audio,
        device: c.device!,
        share: c.share,
      }));
    const removed =
      !!backup && !controllers.some((c) => c.id === backup?.id && !c.outputId);
    if (removed) {
      backup =
        previousBackup &&
        controllers.some((c) => c.id === previousBackup && !c.outputId)
          ? designate(previousBackup, false)
          : undefined;
      previousBackup = undefined;
    }
    const backupId = backup?.offer ? undefined : backup?.id;
    const backupChanged =
      backupId !== (state.handoffId ? undefined : state.backup);
    const changed =
      controllers.length !== state.controllers?.length ||
      controllers.some(
        (c, i) =>
          state.controllers?.[i]?.share !== c.share ||
          state.controllers?.[i]?.outputId !== c.outputId,
      );
    const reconnecting = [...waiting.values()].map((w) => w.device);
    update(
      pending
        ? "request"
        : controllers.length || charts.length
          ? "paired"
          : "hosting",
      {
        charts,
        musicRequest: pending?.musician,
        musician: musician && {
          id: musician.id,
          device: musician.device!,
          time:
            state.musician?.id === musician.id
              ? state.musician.time
              : undefined,
        },
        controllers,
        reconnecting,
        peer: session,
        request: pending?.id,
        rememberRequest: clients.find(
          (c) => (c.share.active || c.musicReady) && c.askRemember,
        )?.id,
        code: pending?.code,
        device: pending?.device,
      },
    );
    if (changed && (backup || (removed && !successor))) distribute();
    if (chartsChanged) {
      // Revoke the previous transport before granting its replacement.
      for (const c of [
        ...connected.filter((p) => p !== musician),
        ...(musician ? [musician] : []),
      ]) {
        write(c, {
          musicRole: c === musician,
          trackTime: state.musician?.time,
        });
        if (!current(c)) return;
      }
    }
    if (changed || backupChanged || report || chartsChanged) {
      // Session-only row keys keep identical device names distinct during joins and exits.
      const labels = controllerLabels(controllers.map((c) => c.device)).map(
        (label, i) => ({
          ...label,
          slot: controllers[i].slot,
          progress: controllers[i].progress,
          backup: controllers[i].id === backupId,
          outputId: controllers[i].outputId,
          audio: controllers[i].audio,
        }),
      );
      for (const [self, entry] of controllers.entries()) {
        const client = peers.get(entry.id);
        if (!client) break;
        write(client, {
          controllers: labels,
          charts: charts.map(
            ({
              slot,
              device: { name, displayName, kind },
              eligible,
              assigned,
            }) => ({ slot, name, displayName, kind, eligible, assigned }),
          ),
          self,
          hostProgress,
          hostAudio: audio,
          reconnecting,
        });
        // A failed send removes the peer and refreshes the roster recursively.
        if (!current(client)) break;
      }
    }
  }
  function clear(c: Client) {
    clearTimeout(c.permissionTimer);
    if (peers.get(c.id) === c) peers.delete(c.id);
    c.stopVideo?.();

    c.clock?.close();
    c.heartbeat?.close();
    clearTimeout(c.disconnected);
    if (c.grant && hosting) grants.suspend(c.grant);
    clearTimeout(c.timer);
    c.share.close();
    c.pc.close();
  }
  function stop(
    mode: "idle" | "failed" = "idle",
    joinFailure?: State["joinFailure"],
  ) {
    joinRetry = undefined;
    cancelRecovery();
    resetTransfer();
    advertisement = undefined;
    originalHost = promoted = false;
    for (const blob of resources.values()) parkPeerVideo(blob);
    for (const p of checkpoints.values()) void p.writer?.discard();
    resources = new Map();
    checkpoints = new Map();
    resume = undefined;
    outputId = undefined;
    audio = undefined;
    for (const c of peers.values()) {
      if (c.data.readyState === "open") {
        try {
          c.data.send(JSON.stringify({ ended: true }));
        } catch {
          /* Already disconnected. */
        }
      }
      clear(c);
    }
    clearReports();
    grants.clear();
    hosting = false;
    automatic = false;
    update(mode, { peer: undefined, ...(joinFailure && { joinFailure }) });
    void link.send({ action: "stop" }).catch(() => {});
  }
  function current(c: Client) {
    return challenge === c || peers.get(c.id) === c;
  }
  function target(c: Client) {
    return c.id ? { peer: c.id } : {};
  }
  // One fresh introduction for a failed initial connection. Discard the
  // previous signaling socket and ICE candidates, never the saved pairing.
  function retryJoin(reason: "host" | "direct") {
    const host = state.peer;
    if (joinRetry || !host || hosting || resume || state.mode !== "connecting")
      return stop("failed", reason);
    const attempt = (joinRetry = { host, searching: true });
    clearTimeout(joining);
    for (const peer of peers.values()) clear(peer);
    joining = setTimeout(() => stop("failed", "host"), 8000);
    void link
      .send({ action: "stop" })
      .then(() => {
        if (joinRetry === attempt) return link.send({ action: "search" });
      })
      .catch(() => {
        if (joinRetry === attempt) stop("failed", "host");
      });
  }
  function drop(c: Client, intentional = false) {
    if (!current(c)) return;
    if (challenge === c) return void restartProbe?.();
    if (!hosting) {
      if (resume) return recover();
      if (state.mode === "connecting" && !c.binding && !c.device) {
        if (joinRetry && c.pc.remoteDescription) {
          const report = joinDiagnostics(c.pc);
          stop("failed", "direct");
          const failure = state;
          void report.then((joinReport) => {
            if (state === failure && notify)
              update("failed", { ...failure, joinReport });
          });
          return;
        }
        return retryJoin(c.pc.remoteDescription ? "direct" : "host");
      }
      return stop("failed", "pairing");
    }
    if (
      !intentional &&
      c.supportsRecovery &&
      c.grant &&
      c.device &&
      c.share.active
    ) {
      const grant = c.grant;
      const { name, kind, displayName } = c.device;
      if (waiting.size >= 8) forgetWaiting(waiting.keys().next().value!);
      if (
        backup?.id === c.id &&
        !backup.offer &&
        c.progress === 100 &&
        c.share.compareCache
      ) {
        watchSuccessor({
          host: backup.host,
          key: c.device.key,
          token: backup.owner,
        });
      }
      waiting.set(grant, {
        identity: { id: c.id, device: { key: c.device.key } },
        device: { name, kind, displayName, slot: c.slot, outputId: c.outputId },
        backup: backup?.id === c.id && !backup.offer,
        timer: setTimeout(() => {
          const expired = forgetWaiting(grant);
          if (expired && hosting) {
            refresh(state.peer, true);
            if (backup) distribute();
          }
        }, recoveryWindow),
      });
    }
    clear(c);
    refresh();
    if (successor && !probing) {
      clearTimeout(probe);
      probe = setTimeout(checkSuccessor, failoverDelay + 4000);
    }
    void link.send({ action: "drop", ...target(c) }).catch(() => {});
  }
  function write(c: Client, message: unknown) {
    if (!current(c)) return;
    try {
      c.data.send(JSON.stringify(message));
    } catch {
      drop(c);
    }
  }
  function approve(c: Client, remember: boolean) {
    if (!current(c) || !c.device || c.approved) return;
    c.approved = true;
    c.remember = remember;
    clearTimeout(c.timer);
    c.timer = setTimeout(() => drop(c), 15000);
    if (!c.musician) c.grant ??= grants.issue(c.device.key);
    write(c, {
      approved: true,
      musician: c.musician,
      musicRoles: c.musician,
      remember,
      grant: c.grant,
      verified: c.share.verified,
      bidirectional: c.share.bidirectional,
      compareCache: c.share.compareCache,
      hostTime: Date.now(),
    });
    refresh();
  }
  async function receive(c: Client, data: unknown) {
    if (
      typeof data !== "string" ||
      data.length > (!hosting && c.share.active ? 16384 : 2048) ||
      !current(c)
    )
      return;
    const msg = JSON.parse(data);
    if (challenge === c) {
      const ticket = successor;
      if (!ticket || !trust || !c.binding) return drop(c);
      if (!c.device) {
        if (c.verifying || msg?.key !== ticket.key) return drop(c);
        c.verifying = true;
        if (!(await verifyDevice(msg, c.binding, true)) || challenge !== c)
          return drop(c);
        c.share.collaboration.permissions = await trust.permissions(msg);
        c.share.collaboration.supportsEditing = msg.editor === true;
        c.share.collaboration.supportsPresence = msg.presence === true;
        const proof = await trust.prove(c.binding, false, false);
        if (challenge !== c) return;
        c.device = {
          host: ticket.host,
          key: ticket.key,
          name: msg.name,
          kind: msg.kind,
          displayName: msg.displayName,
        };
        write(c, {
          ...proof,
          recovery: true,
          handoff: true,
          verified: !!crypto.subtle,
          videoReady: true,
          bidirectional: true,
          compareCache: true,
          resume: ticket.token,
        });
        return;
      }
      if (!msg?.approved || msg.grant !== ticket.token) return drop(c);
      challenge = undefined;
      for (const old of peers.values()) {
        if (old.share.active) write(old, { follow: ticket.host });
        clear(old);
      }
      resetTransfer();
      clearReports();
      grants.clear();
      hosting = promoted = automatic = false;
      resume = ticket;
      peers.set(c.id, c);
      phase = "join";
      expires = setTimeout(() => stop("failed"), recoveryWindow);
      update("remote", {
        peer: ticket.host,
        device: c.device,
        recovering: true,
      });
      // Continue through the normal approved-peer path on this very channel.
    }
    if (msg?.ended === true) {
      if (!hosting) return stop();
      if (c.grant) grants.revoke(c.grant);
      return drop(c, true);
    }
    if (!c.device) {
      if (c.verifying || !c.binding || !trust) return drop(c);
      c.verifying = true;
      if (!(await verifyDevice(msg, c.binding, !hosting)) || !current(c))
        return drop(c);
      c.share.collaboration.permissions = await trust.permissions(msg);
      c.share.collaboration.supportsEditing = msg.editor === true;
      c.share.collaboration.supportsPresence = msg.presence === true;
      if (!current(c)) return drop(c);
      c.musician = hosting ? msg.musician === true : musicGuest;
      if (c.musician && !hosting && !msg.musicSupported) {
        write(c, { ended: true });
        return drop(c, true);
      }
      const host = hosting ? undefined : state.peer;
      const known = trust.devices.some(
        (d) =>
          d.key === msg.key &&
          d.host === host &&
          (!hosting || !!d.charts === c.musician),
      );
      if (!hosting && resume && msg.key !== resume.key) return stop("failed");
      if (!hosting && !resume && automatic && !known) return drop(c);
      c.device = {
        key: msg.key,
        name: msg.name,
        kind: msg.kind,
        displayName: msg.displayName,
        host,
        charts: hosting && c.musician ? true : undefined,
      };
      if (hosting) {
        if (c.musician) {
          if (known && msg.known) return approve(c, true);
          write(c, { pairingRequired: true });
          refresh();
          return;
        }
        c.videoReady = msg.videoReady === true;
        c.supportsRecovery = msg.recovery === true;
        c.handoff = msg.handoff === true;

        c.share.verified = msg.verified === true && !!crypto.subtle;
        c.share.bidirectional = c.share.verified && msg.bidirectional === true;
        c.share.compareCache = c.share.verified && msg.compareCache === true;
        if (isOutputId(msg.outputId)) c.outputId = msg.outputId;
        if (msg.resume) {
          if (!grants.resume(msg.resume, msg.key)) {
            write(c, { ended: true });
            return drop(c);
          }
          // Replace a stale connection only after verifying the new peer.
          for (const old of peers.values())
            if (old !== c && old.grant === msg.resume) {
              old.grant = undefined;
              clear(old);
              void link
                .send({ action: "drop", ...target(old) })
                .catch(() => {});
            }
          c.grant = msg.resume;
          approve(c, false);
        } else if (known && msg.known) approve(c, true);
        else {
          write(c, { pairingRequired: true });
          refresh();
        }
      } else {
        // Older hosts don't explicitly request a code if only one side remembers.
        if (!resume && (!known || !msg.explicitPairing))
          update("waiting", { code: c.code, device: c.device });
        const proof = await trust.prove(c.binding, false, known);
        write(c, {
          ...proof,
          musician: musicGuest,
          recovery: true,
          handoff: true,

          verified: !!crypto.subtle,
          videoReady: true,
          bidirectional: true,
          compareCache: true,
          outputId,
          ...(resume ? { resume: resume.token } : {}),
        });
      }
      return;
    }
    if (
      c.share.active &&
      hosting &&
      !c.outputId &&
      validMove(msg?.videoRequest)
    ) {
      videoControl.issue(msg.videoRequest);
      return;
    }
    // Music peers use only the ordered control channel. Never activate the
    // deck, editing, resource transfer, output or handoff channels.
    if (c.musician) {
      if (hosting) {
        if (!c.approved) return;
        if (msg === "ready" && !c.musicReady) {
          clearTimeout(c.timer);
          c.musicReady = true;
          if (c.remember) trust?.remember(c.device);
          const expiry = c.share.collaboration.permissions?.expires;
          if (expiry && canDirect(c))
            c.permissionTimer = setTimeout(
              () => {
                if (current(c)) refresh();
              },
              expiry - Date.now() + 1,
            );
          refresh();
        } else if (
          c.musicReady &&
          (msg?.forget === true || msg?.askRemember === true)
        ) {
          c.askRemember = msg.askRemember === true;
          if (!c.askRemember) trust?.forget(c.device);
          refresh();
        } else if (c.musicReady && Number.isSafeInteger(msg?.clockProbe))
          write(c, { clockReply: msg.clockProbe, time: Date.now() });
        else if (c.musicReady && canDirect(c) && state.musician?.id === c.id) {
          const time = readTrackTime(msg?.trackTime);
          if (time) {
            state = { ...state, musician: { ...state.musician, time } };
            notify?.(state);
            for (const other of peers.values())
              if (other.musicReady && other !== c)
                write(other, { trackTime: time });
          }
        }
      } else if (msg?.pairingRequired && state.mode === "connecting")
        update("waiting", { code: c.code, device: c.device });
      else if (
        msg?.approved &&
        msg.musician === true &&
        !c.musicReady &&
        Number.isSafeInteger(msg.hostTime)
      ) {
        clearTimeout(c.timer);
        c.musicReady = true;
        if (msg.remember) trust?.remember(c.device);
        c.share.seedClock(msg.hostTime);
        c.clock = probeClock(
          (id) => write(c, { clockProbe: id }),
          (sent, host, received) => c.share.align(sent, host, received),
        );
        write(c, "ready");
        // Only the host's authoritative roster grants playback after ready.
        if (current(c)) {
          if (msg.musicRoles)
            update("connecting", { device: c.device, title: state.title });
          else update("remote", { device: c.device, musicRole: false });
        }
      } else if (c.musicReady && Number.isSafeInteger(msg?.clockReply))
        c.clock?.answer(msg.clockReply, msg.time);
      else if (
        c.musicReady &&
        (typeof msg?.remembered === "boolean" || msg?.forget === true)
      ) {
        if (msg.forget) trust?.forget(c.device);
        else if (msg.remembered) trust?.remember(c.device);
        update("remote", { ...state, asking: false });
      } else if (
        c.musicReady &&
        (typeof msg?.musicRole === "boolean" || msg?.trackTime)
      ) {
        const time = readTrackTime(msg.trackTime);
        update("remote", {
          ...state,
          mode: "remote",
          musicRole:
            typeof msg.musicRole === "boolean"
              ? msg.musicRole
              : state.musicRole,
          trackTime: time && {
            ...time,
            at: Math.round(time.at + c.share.clockOffset),
          },
        });
      }
      return;
    }
    if (c.share.active && !hosting && validMove(msg?.videoMove)) {
      videoControl.apply({
        ...msg.videoMove,
        at: msg.videoMove.at + c.share.clockOffset,
      });
      return;
    }
    if (c.share.active && hosting && Number.isSafeInteger(msg?.seekReady)) {
      videoControl.ready(msg.seekReady, c);
      return;
    }
    if (c.share.active && Number.isSafeInteger(msg?.decodedVideo) && hosting) {
      videoStarts.ready(msg.decodedVideo, c);
      return;
    }
    if (
      c.share.active &&
      !hosting &&
      Number.isSafeInteger(msg?.startVideo) &&
      Number.isFinite(msg.at)
    ) {
      videoStarts.release(msg.startVideo, msg.at + c.share.clockOffset);
      return;
    }
    if (hosting && c.approved && Number.isSafeInteger(msg?.clockProbe))
      return write(c, { clockReply: msg.clockProbe, time: Date.now() });
    if (!hosting && c.share.active && Number.isSafeInteger(msg?.clockReply))
      return c.clock?.answer(msg.clockReply, msg.time);
    if (c.share.active && msg === "ping") return write(c, "pong");
    if (c.share.active && msg === "pong") return c.heartbeat?.answered();
    if (c.share.active && msg?.forget === true) {
      trust?.forget(c.device);
      c.askRemember = false;
      if (hosting) refresh();
      else update("remote", { ...state, asking: false });
      return;
    }
    if (hosting) {
      if (!c.approved) return;
      if (c.share.active && backup?.id === c.id && backup.offer) {
        if (msg?.decline === backup.host) {
          cancelOffer();
          return;
        }
        if (msg?.prepared === backup.host) {
          const plan = invitations(backup, state.controllers ?? []);
          if (!plan) return;
          // Do not release the old host until discovery succeeds on the new one.
          try {
            c.data.send(JSON.stringify({ commit: backup.host }));
          } catch {
            return drop(c);
          }
          for (const other of peers.values())
            if (other !== c && other.share.active)
              write(other, { follow: plan.owner.host });
          return follow(plan.owner);
        }
      }
      if (msg === "ready" && !c.share.active) {
        clearTimeout(c.timer);
        if (c.remember) trust?.remember(c.device);
        c.share.active = true;
        if (c.videoReady) {
          const unwatch = videoControl.watch(
            c,
            () => !!c.outputId || !!c.audio?.presentation,
          );
          const remove = videoStarts.add(
            c,
            () => !!c.outputId || !!c.audio?.presentation,
          );
          const send = (id: number, at: number) =>
            write(c, { startVideo: id, at });
          const move = (videoMove: VideoMove) => write(c, { videoMove });
          videoControl.publish.add(move);
          const prior = videoControl.currentMove();
          if (prior) move(prior);
          videoStarts.starts.add(send);
          c.stopVideo = () => {
            remove();
            unwatch();
            videoControl.publish.delete(move);
            videoStarts.starts.delete(send);
          };
        }
        const previous = c.grant ? forgetWaiting(c.grant) : undefined;
        if (previous) {
          c.slot = previous.device.slot;
          if (previous.backup) clearSuccessor();
          if (previous.backup && !backup && !c.outputId)
            backup = designate(c.id, false);
        }
        if (restoredBackup && restoredBackup === c.grant) {
          clearSuccessor();
          restoredBackup = undefined;
          if (!backup && !c.outputId && c.handoff)
            backup = designate(c.id, false);
        }
        if (c.supportsRecovery)
          c.heartbeat = watchPeer(
            () => write(c, "ping"),
            () => drop(c),
          );
        refresh();
      } else if (c.share.active && validReport(msg?.report)) {
        if (
          msg.report.revision === revision &&
          c.progress !== msg.report.progress
        ) {
          const rearm =
            backup?.id === c.id &&
            (c.progress === 100 || msg.report.progress === 100);
          c.progress = msg.report.progress;
          refresh(state.peer, true);
          if (rearm) distribute();
        }
      } else if (c.share.active && msg?.role) {
        const next = audioRole(msg.role);
        if (
          next &&
          (c.audio?.music !== next.music ||
            c.audio?.presentation !== next.presentation)
        ) {
          c.audio = next;
          refresh(state.peer, true);
        }
      } else if (
        c.share.active &&
        !c.outputId &&
        canDirect(c) &&
        Number.isSafeInteger(msg?.assignMusic)
      ) {
        assignMusic(msg.assignMusic);
      } else if (c.share.active && msg?.askRemember === true) {
        // A controller can request permanent access but only the host grants it.
        if (trust?.devices.some((d) => !d.host && d.key === c.device?.key))
          write(c, { remembered: true });
        else if (!c.askRemember) {
          c.askRemember = true;
          refresh();
        }
      } else if (
        c.share.active &&
        (msg?.outputId === null || isOutputId(msg?.outputId))
      ) {
        const next = msg.outputId ?? undefined;
        if (c.outputId !== next) {
          c.outputId = next;
          refresh();
        }
      } else if (
        c.share.active &&
        !c.outputId &&
        (commands.has(msg) || isSelection(msg))
      )
        notify?.({ command: msg });
    } else if (state.mode === "connecting" && msg?.pairingRequired === true) {
      update("waiting", { code: c.code, device: c.device });
    } else if (
      (state.mode === "waiting" ||
        state.mode === "connecting" ||
        (phase === "join" && !c.share.active)) &&
      msg?.approved === true &&
      c.device.host
    ) {
      clearTimeout(c.timer);
      if (msg.remember === true) trust?.remember(c.device);
      c.share.active = true;
      joinRetry = undefined;
      const decoded = (id: number) => write(c, { decodedVideo: id });
      const seek = (seekReady: number) => write(c, { seekReady });
      videoControl.prepared.add(seek);
      videoStarts.decoded.add(decoded);
      const request = (videoRequest: VideoMove) => write(c, { videoRequest });
      videoControl.request = request;
      c.stopVideo = () => {
        if (videoControl.request === request) videoControl.request = undefined;
        videoControl.prepared.delete(seek);
        videoStarts.decoded.delete(decoded);
      };
      if (phase && msg.grant !== resume?.token) return stop("failed");
      if (typeof msg.grant === "string") {
        resume = { host: c.device.host, key: c.device.key, token: msg.grant };
        c.share.session = msg.grant;
        c.heartbeat = watchPeer(
          () => write(c, "ping"),
          () => drop(c),
        );
      }
      // The reconnected host will send a fresh assignment with its roster.
      standby = fallback = undefined;
      failed = false;
      readyManifest = lastManifest = undefined;
      c.share.mirrorOutputs = originalHost;
      c.share.verified = msg.verified === true && !!crypto.subtle;
      c.share.bidirectional = c.share.verified && msg.bidirectional === true;
      c.share.compareCache = c.share.verified && msg.compareCache === true;
      c.share.transfers.checkpoints = checkpoints;
      c.share.hostDeviceKey = c.device.key;
      c.share.resources = resources;
      if (phase) {
        c.timer = setTimeout(() => drop(c), 30000);
        c.share.subscribe(() => {
          if (!current(c) || !phase) return;
          clearTimeout(c.timer);
          cancelRecovery();
          update("remote", {
            share: c.share,
            device: c.device,
            roster: state.roster,
          });
        });
      } else update("remote", { share: c.share, device: c.device });
      // Seed a coarse offset before the independent deck channel can
      // deliver a video. The first round trip refines this estimate.
      if (
        Number.isSafeInteger(msg.hostTime) &&
        Math.abs(msg.hostTime) < 8.64e15
      )
        c.share.seedClock(msg.hostTime);
      c.clock = probeClock(
        (id) => write(c, { clockProbe: id }),
        (sent, host, received) => c.share.align(sent, host, received),
      );
      write(c, "ready");
      if (audio) write(c, { role: audio });
      if (outputId) write(c, { outputId });
    } else if (state.mode === "remote" && c.share.active) {
      if (msg && typeof msg === "object" && "standby" in msg) {
        const next =
          validStandby(msg.standby) &&
          validTicket({
            host: msg.standby.host,
            key: c.device.key,
            token: msg.standby.owner,
          })
            ? {
                ...msg.standby,
                admissions: [
                  ...msg.standby.admissions,
                  { key: c.device.key, token: msg.standby.owner },
                ],
              }
            : undefined;
        if (starting && next?.host !== standby?.host) abortStart();
        standby = next;
        fallback = validTicket(msg.fallback) ? msg.fallback : undefined;
        update("remote", state);
        return;
      }
      if (standby && msg?.commit === standby.host && starting) return promote();
      if (fallback && msg?.follow === fallback.host) return follow(fallback);
      if (typeof msg?.remembered === "boolean") {
        if (msg.remembered) trust?.remember(c.device);
        update("remote", { ...state, asking: false });
        return;
      }
      if (
        msg?.setAudio &&
        (msg.setAudio === "music" || msg.setAudio === "presentation") &&
        typeof msg.enabled === "boolean"
      ) {
        notify?.({ setAudio: msg.setAudio, enabled: msg.enabled });
        return;
      }
      if (msg?.assignOutput === null || isOutputId(msg?.assignOutput)) {
        notify?.({ assignOutput: msg.assignOutput });
        return;
      }
      const roster = readRoster(msg);
      if (roster)
        update("remote", {
          device: c.device,
          ...(phase ? { recovering: true } : { share: c.share }),
          roster,
          asking: state.asking,
        });
    }
  }
  async function connect(
    id: string,
    checking = false,
    servers?: RTCIceServer[],
  ) {
    const offerer = hosting && !checking;
    if ((!checking && peers.has(id)) || (!hosting && peers.size)) return;
    if (!checking && peers.size >= 8) {
      await link.send({ action: "drop", peer: id });
      return;
    }
    clearTimeout(joining);
    const serverPair = id.startsWith("server:");
    const iceServers = serverPair && servers?.length ? servers : [];
    let pc: RTCPeerConnection;
    try {
      pc = new RTCPeerConnection({ iceServers });
    } catch (error) {
      if (!iceServers.length) throw error;
      pc = new RTCPeerConnection({ iceServers: [] });
    }
    const data = pc.createDataChannel("epsilon-slides-v2", {
      negotiated: true,
      id: 0,
      ordered: true,
    });
    const lost = () => drop(c);
    const c: Client = {
      slot: nextSlot++,
      id,
      pc,
      data,
      share: new LocalShare(pc, offerer, lost),
    };
    if (serverPair) {
      c.share.internet = true;
      const route = async () => {
        const internet = await internetPath(pc);
        if (current(c)) c.share.internet = internet;
      };
      data.addEventListener(
        "open",
        () => {
          void route();
          const ice = pc.sctp?.transport?.iceTransport;
          if (ice) ice.onselectedcandidatepairchange = route;
        },
        { once: true },
      );
    }
    if (checking) challenge = c;
    else peers.set(id, c);
    c.timer = setTimeout(
      lost,
      !iceServers.length && !offerer && !checking && !resume && !joinRetry
        ? 10000
        : 18000,
    );
    pc.onconnectionstatechange = () => {
      if (!current(c)) return;
      clearTimeout(c.disconnected);
      if (pc.connectionState === "disconnected") {
        if (!hosting && resume) return lost();
        c.disconnected = setTimeout(lost, 5000);
      }
      if (pc.connectionState === "failed" || pc.connectionState === "closed")
        lost();
    };
    data.onclose = lost;
    data.onerror = lost;
    data.onmessage = (e) => void receive(c, e.data).catch(lost);
    data.onopen = async () => {
      try {
        const local = pc.localDescription!.sdp,
          remote = pc.remoteDescription!.sdp;
        const offer = offerer ? local : remote,
          answer = offerer ? remote : local;
        c.binding = binding(offer, answer);
        c.code = await pairingCode(offer, answer);
        if (!current(c) || !trust) return;
        clearTimeout(c.timer);
        c.timer = setTimeout(lost, 60000);
        if (offerer)
          write(c, {
            ...(await trust.prove(c.binding, true, false)),
            explicitPairing: true,
            musicSupported: true,
          });
      } catch {
        lost();
      }
    };
    if (offerer) {
      await pc.setLocalDescription(await pc.createOffer());
      const value = await description(pc);
      if (current(c))
        await link.send({ action: "signal", value, ...target(c) });
    }
  }
  function join(id: string) {
    if (state.mode !== "search" || !state.hosts.includes(id)) return;
    update("connecting", {
      peer: id,
      title: state.details?.[id]?.title,
      ...(trust?.devices.some((d) => d.host === id)
        ? { hosts: state.hosts, details: state.details }
        : {}),
    });
    joining = setTimeout(() => retryJoin("host"), 10000);
    return link.send({ action: "join", value: id });
  }
  async function signal({
    action,
    value,
    details,
    iceServers,
    peer = "",
  }: Signal) {
    if (state.mode === "idle" || state.mode === "failed") return;
    if (probing) {
      if (
        !joiningSuccessor &&
        action === "hosts" &&
        successor &&
        Array.isArray(value) &&
        value.includes(successor.host)
      ) {
        joiningSuccessor = true;
        clearTimeout(probe);
        const restore = restartProbe!;
        probe = setTimeout(() => void restore(), 12000);
        await link
          .send({ action: "join", value: successor.host })
          .catch(restore);
      } else if (joiningSuccessor && action === "connected" && !challenge) {
        await connect(peer, true, iceServers);
      } else if (challenge && action === "signal" && challenge.id === peer) {
        await negotiate(challenge, value, false).catch(restartProbe);
      } else if (action === "failed" || action === "denied")
        await restartProbe?.();
      return;
    }
    if (phase === "search" && action === "hosts" && Array.isArray(value))
      sawDirectory = true;
    if (starting) {
      if (action === "failed" || action === "denied") return abortStart();
      if (action === "hosting" && value === standby?.host) {
        if (phase) return promote();
        const origin = peers.values().next().value;
        if (origin?.share.active) write(origin, { prepared: value });
        else abortStart();
      }
      return;
    }
    // A signaling outage must not tear down already negotiated channels.
    if (
      (action === "failed" || action === "denied") &&
      (hosting || musicGuest) &&
      [...peers.values()].some((c) => c.share.active || c.musicReady)
    )
      return;
    if (joinRetry?.searching && state.mode === "connecting") {
      if (
        action === "hosts" &&
        Array.isArray(value) &&
        value.includes(joinRetry.host)
      ) {
        const attempt = joinRetry;
        attempt.searching = false;
        clearTimeout(joining);
        joining = setTimeout(() => stop("failed", "host"), 15000);
        await link.send({ action: "join", value: attempt.host });
      } else if (action === "failed" || action === "denied")
        stop("failed", "host");
      return;
    }
    if (action === "denied") return stop("failed");
    if (action === "failed") {
      if (resume) {
        if (!phase && [...peers.values()].some((c) => c.share.active)) return;
        return recover();
      }
      if (!hosting && state.mode === "connecting" && !peers.size)
        return retryJoin("host");
      return stop("failed");
    }
    if (
      phase === "search" &&
      action === "hosts" &&
      resume &&
      Array.isArray(value) &&
      (value.includes(resume.host) ||
        (fallback && value.includes(fallback.host)))
    ) {
      if (fallback && value.includes(fallback.host)) {
        resume = fallback;
        fallback = undefined;
        update("remote", { ...state, peer: resume.host });
      }
      clearTimeout(promotion);
      phase = "join";
      clearTimeout(joining);
      joining = setTimeout(recover, 15000);
      await link.send({ action: "join", value: resume.host });
      return;
    }
    if (
      action === "hosts" &&
      !hosting &&
      Array.isArray(value) &&
      state.mode === "search"
    ) {
      update("search", { hosts: value, automatic, details });
      const found = trust?.devices.find(
        (d) => d.host && value.includes(d.host),
      );
      if (automatic && found?.host) await join(found.host);
      return;
    }
    if (action === "hosting" && hosting && typeof value === "string") {
      refresh(value);
      return;
    }
    if (
      action === "connected" &&
      (hosting || state.mode === "connecting" || phase === "join")
    )
      return connect(peer, false, iceServers);
    const c = peers.get(peer);
    if (!c) return;
    if (action === "lost") {
      if (!c.pc.remoteDescription) drop(c);
      return;
    }
    if (action === "signal") await negotiate(c, value, hosting);
  }
  async function negotiate(c: Client, value: unknown, offerer: boolean) {
    if (c.pc.remoteDescription || typeof value !== "string") return;
    if (
      value.length > 32768 ||
      !/^m=application /m.test(value) ||
      /^m=(?!application )/m.test(value)
    )
      return drop(c);
    const deferred =
      !offerer && joinRetry && !resume ? deferredOffer(value) : undefined;
    await c.pc.setRemoteDescription({
      type: offerer ? "answer" : "offer",
      sdp: deferred?.offer ?? value,
    });
    if (!offerer && current(c)) {
      await c.pc.setLocalDescription(await c.pc.createAnswer());
      const answer = await description(c.pc);
      if (current(c))
        await link.send({ action: "signal", value: answer, ...target(c) });
      if (deferred && current(c)) {
        const results = await Promise.allSettled(
          deferred.candidates.map((candidate) =>
            c.pc.addIceCandidate(candidate),
          ),
        );
        if (
          current(c) &&
          results.every((result) => result.status === "rejected")
        )
          drop(c);
      }
    }
  }
  return {
    snapshot(now) {
      if (phase || starting) return;
      if (
        hosting &&
        typeof advertisement?.value === "string" &&
        state.mode !== "starting"
      ) {
        const candidate =
          backup && !backup.offer ? peers.get(backup.id) : undefined;
        const next =
          candidate?.device &&
          candidate.progress === 100 &&
          candidate.share.compareCache &&
          backup
            ? {
                host: backup.host,
                key: candidate.device.key,
                token: backup.owner,
              }
            : successor;
        return {
          role: "host",
          host: advertisement.value,
          grants: grants.snapshot(now),
          successor: next,
          backupGrant:
            candidate?.grant ??
            restoredBackup ??
            [...waiting].find(([, w]) => w.backup)?.[0],
          promoted,
        };
      }
      if (resume && state.mode === "remote" && state.share?.active)
        return {
          role: "controller",
          ticket: resume,
          fallback,
          output: outputId,
        };
    },
    async restore(row) {
      if (
        state.mode !== "idle" ||
        !trust ||
        Date.now() - row.saved >= recoveryWindow
      )
        return;
      const c = row.connection;
      if (c.role === "controller") {
        resume = c.ticket;
        fallback = c.fallback;
        outputId = c.output;
        if (outputId) notify?.({ assignOutput: outputId });
        recover();
        return;
      }
      hosting = true;
      promoted = c.promoted;
      originalHost = !promoted;
      grants.restore(c.grants);
      restoredBackup = c.backupGrant;
      advertisement = {
        action: "host",
        value: c.host,
        title: row.title.slice(0, 201),
        device: trust.device,
        kind: trust.kind,
        username: trust.displayName.slice(0, 201),
      };
      update("starting", { peer: c.host });
      // Never reclaim leadership from a backup that already took over.
      if (c.successor) {
        watchSuccessor(c.successor, row.saved + recoveryWindow);
        checkSuccessor();
      } else {
        const request = advertisement;
        try {
          await link.send(request);
        } catch {
          if (advertisement === request && hosting) stop("failed");
        }
      }
    },
    subscribe(listener, devices, role) {
      if (role === "music" && notify) {
        listener({ mode: "failed", hosts: [], joinReport: "busy" });
        return () => {};
      }
      musicGuest = role === "music";
      if (typeof window !== "undefined") {
        window.addEventListener("online", wake);
        document.addEventListener("visibilitychange", wake);
      }
      notify = listener;
      trust = devices;
      const unsubscribe = link.subscribe((message) => {
        const work = signal(message);
        const c = peers.get(message.peer ?? "");
        void work.catch(() => {
          if (notify === listener) {
            if (c) drop(c);
            else if (!hosting) resume ? recover() : stop("failed");
          }
        });
      });
      return () => {
        if (notify !== listener) return;
        if (typeof window !== "undefined") {
          window.removeEventListener("online", wake);
          document.removeEventListener("visibilitychange", wake);
        }
        notify = undefined;
        if (state.mode !== "idle") stop();
        trust = undefined;
        unsubscribe();
      };
    },
    async send({ action, value, remember, output, enabled }) {
      const c = typeof value === "string" ? peers.get(value) : undefined;
      switch (action) {
        case "assignMusic": {
          if (hosting) assignMusic(value);
          else if (
            !musicGuest &&
            state.mode === "remote" &&
            Number.isSafeInteger(value)
          ) {
            const host = peers.values().next().value;
            if (host?.share.active) write(host, { assignMusic: value });
          }
          return;
        }
        case "trackTime": {
          const peer = [...peers.values()][0],
            time = readTrackTime(value);
          if (musicGuest && state.musicRole && peer?.musicReady && time)
            write(peer, {
              trackTime: {
                ...time,
                at: Math.round(time.at - peer.share.clockOffset),
              },
            });
          return;
        }
        case "stop":
          return stop();
        case "dismiss":
          if (state.mode === "search" && !automatic) stop();
          return;
        case "host":
        case "search":
        case "auto":
          if (musicGuest && action === "host") return;
          if (action === "host" && state.mode === "search") stop();
          if (state.mode !== "idle") return;
          originalHost = hosting = action === "host";
          automatic = action === "auto";
          update(hosting ? "starting" : "search", { automatic });
          advertisement = hosting
            ? {
                action: "host",
                value: trust?.host,
                device: trust?.device,
                ...(typeof value === "string" && value.trim()
                  ? { title: value.trim().slice(0, 201) }
                  : {}),
                // Keep the existing Bonjour field name for older peers.
                username: trust?.displayName.slice(0, 201),
                kind: trust?.kind,
              }
            : undefined;
          await link.send(advertisement ?? { action: "search" });
          break;
        case "join":
          if (
            typeof value === "string" &&
            state.mode === "search" &&
            state.hosts.includes(value)
          ) {
            automatic = false;
            await join(value);
          }
          break;
        case "approve":
          if (hosting && c && state.request === value) approve(c, !!remember);
          break;
        case "reject":
          if (hosting && c) {
            if (c.grant) grants.revoke(c.grant);
            write(c, { ended: true });
            drop(c, true);
          }
          break;
        case "backup":
        case "offer":
          if (
            hosting &&
            c?.share.active &&
            c.handoff &&
            !c.outputId &&
            state.controllers?.every((d) => d.handoff)
          ) {
            if (probing) void restartProbe?.();
            clearSuccessor();
            restoredBackup = undefined;
            previousBackup = action === "offer" ? backup?.id : undefined;
            backup = designate(c.id, action === "offer");
            refresh();
            distribute();
          }
          break;
        case "cancelTransfer":
          if (hosting) {
            cancelOffer();
          } else if (standby?.offer && !phase && !starting) {
            const origin = peers.values().next().value;
            if (origin) write(origin, { decline: standby.host });
          }
          break;
        case "takeOver":
          if (!hosting && state.mode === "remote" && typeof value === "string")
            await takeOver(value);
          break;
        case "audioRole": {
          const next = audioRole(value);
          if (!next) break;
          audio = next;
          if (hosting && state.mode !== "starting") refresh(state.peer, true);
          else if (!hosting) {
            const origin = peers.values().next().value;
            if (origin?.share.active) write(origin, { role: audio });
          }
          break;
        }
        case "music":
        case "presentation":
          if (hosting && c?.share.active && typeof enabled === "boolean")
            write(c, { setAudio: action, enabled });
          break;
        case "assign":
          if (
            hosting &&
            c?.share.active &&
            (output === null || isOutputId(output))
          )
            write(c, { assignOutput: output });
          break;
        case "remember":
        case "forget":
        case "declineRemember": {
          const target = hosting ? c : peers.values().next().value;
          if (
            !(target?.share.active || target?.musicReady) ||
            !target.device ||
            !trust ||
            phase
          )
            break;
          if (action === "forget") {
            trust.forget(target.device);
            target.askRemember = false;
            write(target, { forget: true });
          } else if (hosting) {
            const save = action === "remember";
            if (save) trust.remember(target.device);
            target.askRemember = false;
            write(target, { remembered: save });
          } else if (action === "remember") {
            update("remote", { ...state, asking: true });
            write(target, { askRemember: true });
            break;
          }
          if (hosting) refresh();
          else if (state.mode === "remote")
            update("remote", { ...state, asking: false });
          break;
        }
        case "output":
          if (
            state.mode === "remote" &&
            (value === null || isOutputId(value))
          ) {
            outputId = value ?? undefined;
            const peer = peers.values().next().value;
            if (peer?.share.active) write(peer, { outputId: value });
          }
          break;
        case "report":
          if (!validReport(value)) return;
          if (hosting) {
            const changed = value.revision !== revision;
            if (changed) {
              revision = value.revision;
              for (const peer of peers.values()) peer.progress = undefined;
            } else if (hostProgress === value.progress) return;
            hostProgress = value.progress;
            refresh(state.peer, true);
            if (changed && backup) distribute();
          } else if (!phase && state.mode === "remote") {
            readyManifest = value.progress === 100 ? value.revision : undefined;
            const peer = peers.values().next().value;
            if (peer?.share.active) write(peer, { report: value });
          }
          break;
        case "command":
          if (
            state.mode === "remote" &&
            !phase &&
            !outputId &&
            (commands.has(String(value)) || isSelection(value))
          )
            write([...peers.values()][0], value);
          break;
      }
    },
  };
}

import { useFollowCharts } from "./useFollowCharts";
import { SearchRadar, DeviceRow, DevicesIcon } from "./DeviceLabels";
import type { TrackTime } from "./track-time";
import { TrackStatus } from "./TrackStatus";
import { readResource } from "./session-resource";
import type { PeerSources } from "./peer-sources";
import { useSharedTransport } from "./shared-transport";
import { readMusic } from "./useMusicPreparation";
import {
  musicFiles,
  withMusic,
  audioPrefix,
  type Music,
} from "./session-music";
import type { AudioRole } from "./controller-roster";
import { retainAssets, clearRestartFiles } from "./restart-files";
import { useSessionJournal } from "./useSessionRestart";
import type { Restart, RecoveredShare } from "./session-restart";
import { type AudioDesk, useAudioHost } from "./audio-desk";
import { albumImage, coverUrl, serviceCovers } from "../offline/album-art";
import { useEditorHost, type SaveEdit, type SavePlan } from "./remote-editor";
import {
  useActivity,
  EditingNow,
  ReviewCollisions,
} from "./CollaborationActivity";
import { useServiceSession } from "./ServiceCollaboration";
import type { Readiness } from "./preflight";
import { createPortal } from "react-dom";
import { PanelToolbar } from "../SettingsView";
import { useSidebar } from "../Sidebar";
import { useLayoutEffect, useEffect, useState, useRef, useMemo } from "react";
import { t as tr } from "../i18n";
import { defaultOutputs } from "./output-settings";
import { outputName } from "./OutputSettings";
import { DeviceMotion } from "./DeviceMotion";
import { AnimatedDetails } from "../AnimatedDetails";
import { ActionPopover, type PopoverAction } from "../SidebarItemMenu";
import {
  sharedDeck,
  type LocalShare,
  type Selection,
  type Presentation,
  type Frame,
} from "./local-share";
import { presentationAssets } from "./offline-presentation";
import { cachedAsset } from "./assets";
import type { Room } from "@church/slides-model";
import { AppIcon } from "../AppIcon";
import { deviceName, currentDeviceKind } from "../DeviceName";
import type { ControllerRoster } from "./controller-roster";
import type { HostDetails } from "./local-link";
import { DeviceTrust, type DeviceLabel, type Remembered } from "./local-trust";
import { appStorage } from "../platform/preferences";
import "./local-control.css";

export type RemoteDesk = { channel: LocalShare["collaboration"]; name: string };
export type Remote = Presentation & {
  share: LocalShare | RecoveredShare;
  presenter?: boolean;
  armed?: import("./navigation").Direction | null;
};
export type Command =
  "next" | "previous" | "blank" | "restore" | "exit-loop" | Selection;
export type State = {
  musicRequest?: boolean;
  musician?: { id: string; device: Remembered; time?: TrackTime };
  mode:
    | "idle"
    | "search"
    | "starting"
    | "hosting"
    | "request"
    | "paired"
    | "connecting"
    | "waiting"
    | "remote"
    | "failed";
  hosts: string[];
  joinReport?: string;
  joinFailure?: "host" | "direct" | "pairing";
  details?: HostDetails;
  title?: string;
  request?: string;
  rememberRequest?: string;
  asking?: boolean;
  device?: Remembered;
  roster?: ControllerRoster;
  automatic?: boolean;
  recovering?: boolean;
  backup?: string;
  handoffId?: string;
  standby?: string;
  offered?: boolean;
  automaticTakeover?: boolean;
  takingOver?: boolean;
  transferFailed?: boolean;
  promoted?: boolean;
  reconnecting?: ControllerRoster["reconnecting"];
  controllers?: {
    slot: number;
    progress?: Readiness;
    handoff?: boolean;
    id: string;
    device: Remembered;
    share: LocalShare;
    outputId?: string;
    audio?: AudioRole;
  }[];
  code?: string;
  peer?: string;
  share?: LocalShare;
};
export type SlidesBridge = {
  snapshot?: (
    now: number,
  ) => import("./session-restart").ConnectionSnapshot | undefined;
  restore?: (row: import("./session-restart").Restart) => Promise<void>;
  send: (message: {
    action: string;
    value?: unknown;
    remember?: boolean;
    enabled?: boolean;
    output?: string | null;
  }) => Promise<void>;
  subscribe: (
    listener: (
      event:
        | State
        | { setAudio: keyof AudioRole; enabled: boolean }
        | { command: Command }
        | { assignOutput: string | null },
    ) => void,
    devices?: DeviceTrust,
    role?: "music",
  ) => () => void;
};
const idle: State = { mode: "idle", hosts: [] };
function DeviceStatus({ status }: { status: Readiness }) {
  const downloading = typeof status === "number" && status < 100;
  const label =
    status === "reconnecting"
      ? tr("Reconnecting")
      : status === "attention"
        ? tr("Needs attention")
        : downloading
          ? tr("Preparing · {v0}%", { v0: status })
          : tr("Ready");
  return (
    <span
      className="local-readiness"
      data-state={downloading ? "downloading" : status}
    >
      <span>{label}</span>
      {downloading && <progress aria-label={label} max={100} value={status} />}
    </span>
  );
}
function Participant({
  status,
  device,
  self,
  backup,
  saved,
  toggle,
  disconnect,
  assignments,
  audio,
  setAudio,
  transfer,
  asking,
}: {
  device: DeviceLabel;
  status?: Readiness;
  self?: boolean;
  backup?: boolean;
  saved?: boolean;
  toggle?: () => void;
  disconnect?: () => void;
  audio?: AudioRole;
  setAudio?: (field: keyof AudioRole, enabled: boolean) => void;
  assignments?: PopoverAction[];
  transfer?: PopoverAction[];
  asking?: boolean;
}) {
  return (
    <div className="local-participant">
      <div className="local-device">
        <DeviceRow
          backup={backup}
          name={device.name}
          displayName={device.displayName}
          kind={device.kind}
          self={self}
        />
        {(audio?.music || audio?.presentation) && (
          <span
            className="local-audio-indicator"
            title={[
              audio.presentation && tr("Presentation audio"),
              audio.music && tr("Music playback"),
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            <AppIcon name="audio" />
          </span>
        )}
        {status !== undefined && <DeviceStatus status={status} />}
        {(toggle || setAudio) && (
          <ActionPopover
            label={tr("Options for {v0}", { v0: device.name })}
            icon="more"
            className="toolbar-icon-button local-more"
            actions={[
              ...(setAudio
                ? [
                    {
                      id: "audio",
                      icon: "audio",
                      label: tr("Audio"),
                      submenu: (["presentation", "music"] as const).map(
                        (field) => ({
                          id: field,
                          label:
                            field === "presentation"
                              ? tr("Presentation audio")
                              : tr("Music playback"),
                          selected: !!audio?.[field],
                          choose: () => setAudio(field, !audio?.[field]),
                        }),
                      ),
                    },
                  ]
                : []),
              ...(assignments?.length
                ? [
                    {
                      id: "output",
                      label: tr("Assign output"),
                      icon: "outputs",
                      submenu: assignments,
                    },
                  ]
                : []),
              ...(transfer ?? []),
              ...(disconnect
                ? [
                    {
                      id: "disconnect",
                      label: tr("Disconnect"),
                      icon: "disconnect",
                      choose: disconnect,
                    },
                  ]
                : []),
              ...(toggle
                ? [
                    {
                      id: "remember",
                      label: asking
                        ? tr("Waiting for approval")
                        : saved
                          ? tr("Forget")
                          : tr("Remember"),
                      disabled: asking,
                      icon: saved ? "trash" : "bookmark",
                      choose: toggle,
                    },
                  ]
                : []),
            ]}
          />
        )}
      </div>
    </div>
  );
}

export function LocalControl({
  desk,
  onRemoteDesk,
  onChartsControl,
  role,
  setRole,
  music,
  onMusicRequested,
  audioProgress,
  cacheOnly,
  restart,
  outputId,
  saveEdit,
  savePlan,
  onSession,
  onHosting,
  sources,
  bridge,
  userId,
  displayName,
  autoJoin,
  check,
  status: visualProgress,
  available,
  room,
  frame,
  remote,
  onRemote,
  retry,
  canJoin,
  showOutput,
  control,
}: {
  sources: PeerSources;
  onSession?: (active: boolean) => void;
  onHosting: (value: boolean) => void;
  role: AudioRole;
  music?: Music;
  onMusicRequested: (on: boolean) => void;
  audioProgress: Readiness;
  cacheOnly: boolean;
  setRole: (field: keyof AudioRole, enabled: boolean) => void;
  desk: AudioDesk;
  onRemoteDesk: (value?: RemoteDesk) => void;
  onChartsControl: (value: boolean) => void;
  restart?: Restart;
  outputId?: string;
  saveEdit?: SaveEdit;
  savePlan?: SavePlan;
  bridge: SlidesBridge;
  userId: string;
  displayName: string;
  autoJoin: boolean;
  check: (url: string) => boolean | undefined;
  status: Readiness;
  available: boolean;
  room: Room | null;
  frame: Frame;
  remote: Remote | null;
  onRemote: React.Dispatch<React.SetStateAction<Remote | null>>;

  retry?: () => void;
  canJoin: boolean;
  showOutput: (id?: string) => void;
  control: (command: Command, fromCharts?: boolean) => void;
}) {
  const status =
    typeof visualProgress === "number" && typeof audioProgress === "number"
      ? Math.min(visualProgress, audioProgress)
      : visualProgress === 100
        ? audioProgress
        : visualProgress;
  const ready = status === 100;
  const checked = useRef(check);
  useLayoutEffect(() => {
    checked.current = check;
  }, [check]);
  const trust = useMemo(
    () =>
      new DeviceTrust(
        appStorage(),
        userId,
        deviceName,
        displayName,
        currentDeviceKind(),
      ),
    [userId, displayName],
  );
  const [assignment, setAssignment] = useState<string | null>();
  const [remember, setRemember] = useState(false);
  const [saved, setSaved] = useState(() => trust.devices);
  const phone = useSidebar()?.small ?? false;
  const trigger = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  function panel() {
    return trigger.current?.popoverTargetElement as HTMLElement | null;
  }
  const [state, setState] = useState<State>(idle);
  const [open, setOpen] = useState(false);

  const [confirm, setConfirm] = useState(false);
  function closePanel() {
    if (!phone) {
      panel()?.hidePopover();
      return;
    }
    if (history.state?.slidesDevices) history.back();
    else setOpen(false);
  }
  function openPhone() {
    if (!history.state?.slidesDevices)
      history.pushState({ ...history.state, slidesDevices: true }, "");
    setOpen(true);
  }
  useLayoutEffect(() => {
    if (!phone) {
      if (history.state?.slidesDevices) history.back();
      return;
    }
    setLayer(trigger.current?.closest<HTMLElement>(".slides-console") ?? null);
    const sync = () => setOpen(!!history.state?.slidesDevices);
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [phone]);
  useLayoutEffect(() => {
    if (!phone || !open || !layer) return;
    const controller =
      trigger.current?.closest<HTMLElement>(".slides-controller");
    if (!controller) return;
    const container = scroll.current;
    controller.inert = true;
    back.current?.focus({ preventScroll: true });
    function escape(e: KeyboardEvent) {
      if (
        e.key === "Escape" &&
        !document.querySelector("[popover]:popover-open")
      ) {
        e.preventDefault();
        closePanel();
      }
    }
    window.addEventListener("keydown", escape);
    return () => {
      container
        ?.querySelectorAll<HTMLElement>("[popover]:popover-open")
        .forEach((menu) => menu.hidePopover());
      controller.inert = false;
      window.removeEventListener("keydown", escape);
      trigger.current?.focus({ preventScroll: true });
    };
  }, [phone, open, layer]);
  useEffect(() => {
    if (phone) return;
    const menu = panel();
    const reset = () => {
      setOpen(!!menu?.matches(":popover-open"));
      setConfirm(false);
    };
    reset();
    menu?.addEventListener("toggle", reset);
    return () => menu?.removeEventListener("toggle", reset);
  }, [phone]);
  useEffect(() => {
    if (!open) setConfirm(false);
  }, [open]);
  const latest = useRef(control);
  latest.current = control;
  const { mode, hosts, code, share } = state;
  const changeRole = useRef(setRole);
  changeRole.current = setRole;
  const projecting = useRef(outputId);
  projecting.current = outputId;
  const hosting =
    mode === "starting" ||
    mode === "hosting" ||
    mode === "request" ||
    mode === "paired";
  function send(
    action: string,
    value?: unknown,
    save = false,
    output?: string | null,
  ) {
    void bridge
      .send({
        action,
        value,
        ...(action === "music" || action === "presentation"
          ? { enabled: save }
          : { remember: save }),
        output,
      })
      .catch(() => setState({ mode: "failed", hosts: [] }));
  }
  function stop() {
    send("stop");
    setState(idle);
  }
  useEffect(() => {
    let lastControllers: State["controllers"];
    const off = bridge.subscribe((event) => {
      if ("command" in event) latest.current(event.command);
      else if ("setAudio" in event)
        changeRole.current(event.setAudio, event.enabled);
      else if ("assignOutput" in event) setAssignment(event.assignOutput);
      else {
        setState(event);
        if (
          event.mode === "remote" ||
          (event.controllers && event.controllers !== lastControllers)
        )
          setSaved(trust.devices);
        lastControllers = event.controllers;
        if (event.promoted)
          onRemote((prev) =>
            prev && !prev.presenter
              ? {
                  ...prev,
                  presenter: true,
                  frame: { ...prev.frame, paused: false },
                }
              : prev,
          );
        else if (event.mode === "failed" && projecting.current)
          onRemote((prev) =>
            prev ? { ...prev, frame: { ...prev.frame, paused: true } } : prev,
          );
        else if (event.mode !== "remote") onRemote(null);
        else if (event.recovering)
          onRemote((prev) =>
            prev?.presenter ? { ...prev, presenter: false } : prev,
          );
      }
    }, trust);
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (restart && bridge.restore) void bridge.restore(restart);
      else if (autoJoin && trust.devices.some((d) => d.host)) send("auto");
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [bridge, onRemote, trust]);
  useEffect(() => {
    if (
      mode !== "request" &&
      mode !== "failed" &&
      !state.rememberRequest &&
      !state.offered &&
      !(state.standby && state.recovering && !state.automaticTakeover)
    )
      return;
    if (document.querySelector("dialog.remote-output[open]")) return;
    setConfirm(false);
    (phone ? scroll.current : panel())?.scrollTo(0, 0);
    if (!open) trigger.current?.click();
  }, [
    mode,
    state.request,
    state.rememberRequest,
    state.offered,
    state.automaticTakeover,
    state.standby,
    state.recovering,
  ]);
  useEffect(() => {
    if (open && mode === "idle") send("search");
    else if (!open && mode === "search" && !state.automatic) send("dismiss");
  }, [open, mode, state.automatic, bridge]);
  useEffect(() => setRemember(false), [state.request]);
  useEffect(() => {
    if (mode !== "remote" || !share) return;
    return share.subscribe((data) => onRemote({ ...data, share }));
  }, [mode, share, onRemote]);
  useEffect(() => {
    if (mode === "failed" && !outputId && remote) onRemote(null);
  }, [mode, outputId, remote, onRemote]);
  useEffect(() => {
    if (mode !== "remote" || remote || state.recovering) return;
    const timeout = setTimeout(() => {
      void bridge.send({ action: "stop" });
      setState({ mode: "failed", hosts: [] });
    }, 30000);
    return () => clearTimeout(timeout);
  }, [mode, remote, bridge, state.recovering]);
  useEffect(() => {
    if (state.recovering && remote && !remote.frame.paused)
      onRemote((prev) =>
        prev === remote
          ? { ...remote, frame: { ...remote.frame, paused: true } }
          : prev,
      );
  }, [state.recovering, remote, onRemote]);
  const { itemId, preview, paused, live } = frame;
  const follow = useFollowCharts(
    room,
    hosting ? state.musician : undefined,
    frame,
    latest,
  );
  useLayoutEffect(() => {
    onChartsControl(follow.enabled);
    return () => onChartsControl(false);
  }, [follow.enabled, onChartsControl]);
  const deck = useMemo(
    () => (hosting && room ? sharedDeck(room) : null),
    [hosting, room?.service, room?.items, room?.outputs, room?.outputThemes],
  );
  const manifestId = useMemo(
    () => (deck ? crypto.randomUUID() : undefined),
    [deck],
  );
  const audioDeck = useMemo(
    () =>
      deck && room && music ? withMusic(deck, room.items, music) : undefined,
    [deck, room?.items, music],
  );
  const files = useMemo(() => (music ? musicFiles(music) : undefined), [music]);
  const origin = remote?.share;
  useEffect(() => {
    if (!origin || "recovered" in origin || remote?.presenter || !remote)
      return;
    const allowed = presentationAssets({
      ...remote.room,
      live: { ...remote.room.live, data: remote.frame.live },
    });
    const art = new Map(
      serviceCovers(remote.room.items).map((c) => [coverUrl(c), c]),
    );
    return origin.offer(async (url) => {
      if (url.startsWith(audioPrefix))
        return origin.sourceAudio
          ? readMusic(origin.sourceAudio, url, origin.closedSignal, true).catch(
              () => undefined,
            )
          : undefined;
      const cover = art.get(url);
      if (cover) return albumImage(userId, cover, true);
      if (!allowed.has(url)) return;
      return origin.resources.get(url) ?? (await cachedAsset(url, 60000));
    });
  }, [origin, remote?.presenter, remote?.room, remote?.frame.live, userId]);
  useEffect(() => {
    if (hosting && deck)
      return sources.connect((state.controllers ?? []).map((c) => c.share));
  }, [sources, hosting, !!deck, state.controllers]);
  const audioRequest = state.controllers?.some((c) => c.audio?.music) ?? false;
  useEffect(() => {
    onMusicRequested(audioRequest);
    return () => onMusicRequested(false);
  }, [audioRequest, onMusicRequested]);
  const lastReport = useRef(0);
  const revision = hosting ? manifestId : remote?.frame.manifestId;
  useEffect(() => {
    if (
      !revision ||
      state.recovering ||
      mode === "starting" ||
      (!hosting && (!share || remote?.share !== share))
    )
      return;
    function report() {
      lastReport.current = Date.now();
      void bridge.send({
        action: "report",
        value: { revision, progress: status },
      });
    }
    // Coalesce progress updates without delaying completion or failures.
    const delay = lastReport.current + 200 - Date.now();
    if (typeof status === "number" && status > 0 && status < 100 && delay > 0) {
      const timer = setTimeout(report, delay);
      return () => clearTimeout(timer);
    }
    report();
  }, [
    bridge,
    revision,
    status,
    hosting,
    mode,
    state.recovering,
    share,
    remote?.share,
  ]);
  useEffect(() => {
    if (!state.controllers?.length || !deck) return;
    const assets = presentationAssets({
      ...deck,
      live: { ...deck.live, data: live },
    });
    const covers = new Map(
      serviceCovers(deck.items).map((cover) => [coverUrl(cover), cover]),
    );
    for (const url of covers.keys()) assets.add(url);
    for (const client of state.controllers) {
      const include = !!(
        client.audio?.music &&
        client.share.verified &&
        audioDeck &&
        files
      );
      client.share.sourceAudio = files;
      client.share.musicFiles = include ? files : undefined;
      client.share.publish(
        include && audioDeck ? audioDeck : deck,
        {
          itemId,
          preview,
          paused,
          chartsControl: follow.enabled,
          timedSongs: frame.timedSongs,
          live,
          canPlan:
            !!savePlan &&
            !remote &&
            !!client.share.collaboration.permissions?.plans,
          handoffId: state.handoffId,
          manifestId,
        },
        assets,
        async (url) => {
          if (url.startsWith(audioPrefix)) {
            if (!include || !files) return;
            const signal = client.share.closedSignal;
            return (
              (await readMusic(files, url, signal, true).catch(
                () => undefined,
              )) ??
              sources.request(
                url,
                undefined,
                cacheOnly
                  ? undefined
                  : () =>
                      readMusic(
                        files,
                        url,
                        AbortSignal.any([signal, AbortSignal.timeout(15000)]),
                        false,
                      ),
              )
            );
          }
          if (remote?.presenter) return remote.share.resources.get(url);
          const cover = covers.get(url);
          if (cover)
            return (
              (await albumImage(userId, cover, true)) ??
              sources.request(
                url,
                cover,
                cacheOnly ? undefined : () => albumImage(userId, cover, false),
              )
            );
          const cached = checked.current(url);
          if (cached === undefined) return;
          const local = cached
            ? await cachedAsset(url, 60000).catch(() => undefined)
            : undefined;
          return (
            local ??
            sources.request(
              url,
              undefined,
              cacheOnly
                ? undefined
                : () => readResource(url, client.share.closedSignal),
            )
          );
        },
      );
    }
  }, [
    deck,
    sources,
    files,
    audioDeck,
    cacheOnly,
    !!savePlan,
    userId,
    manifestId,
    state.controllers,
    itemId,
    preview,
    paused,
    follow.enabled,
    frame.timedSongs,
    live,
    state.handoffId,
    remote?.presenter,
    remote?.share,
  ]);
  const label = state.recovering
    ? tr("Reconnecting - Live controls paused")
    : tr("Presentation control");
  useLayoutEffect(() => {
    onHosting(hosting);
    return () => onHosting(false);
  }, [hosting, onHosting]);
  const inSession = hosting || mode === "remote";
  useEffect(() => {
    if (inSession) void bridge.send({ action: "audioRole", value: role });
  }, [inSession, hosting, bridge, role.music, role.presentation]);
  const journal = useSessionJournal(
    userId,
    bridge,
    inSession,
    state.promoted ? deck : room,
    frame,
    outputId,
  );
  // A timing sample changes only the musician's clock. Avoid serializing
  // the restart snapshot and reading saved devices on each clock tick.
  useLayoutEffect(() => {
    journal.current();
  }, [state.controllers ?? state]);
  const successor = state.promoted ? state.peer : state.standby;
  const source = remote?.share;
  useEffect(() => {
    if (!successor || !source || "recovered" in source || !ready) return;
    const controller = new AbortController();
    void retainAssets(
      userId,
      successor,
      source.resources,
      controller.signal,
    ).catch(() => {});
    return () => controller.abort();
  }, [userId, successor, source, ready, remote?.frame.manifestId]);
  useEffect(() => {
    if (!successor) return;
    return () => {
      void clearRestartFiles();
    };
  }, [successor]);
  const collisions = useServiceSession(state, room, hosting);
  // Keep a running source when the host turns its own speakers back on.
  // Replacing it with a newly mounted player would reset every playhead.
  const conductor = useRef<LocalShare | undefined>(undefined);
  const mixer = hosting
    ? state.controllers?.find(
        (c) =>
          c.audio?.music &&
          c.share.collaboration.editable &&
          (!role.music || c.share === conductor.current),
      )
    : undefined;
  useLayoutEffect(() => {
    conductor.current = mixer?.share;
  }, [mixer?.share]);
  useEffect(() => {
    if (!mixer) return;
    onRemoteDesk({
      channel: mixer.share.collaboration,
      name: mixer.device.name,
    });
    return () => onRemoteDesk();
  }, [mixer?.share, mixer?.device.name, onRemoteDesk]);
  const listeners = useMemo(() => {
    if (mode === "remote" && role.music && share) return [{ share }];
    if (hosting && !remote)
      return state.controllers?.filter((c) => !c.audio?.music);
  }, [mode, role.music, share, hosting, !!remote, state.controllers]);
  useSharedTransport(
    desk,
    hosting,
    role.music,
    state.controllers,
    mode === "remote" ? share : undefined,
    mixer?.share,
  );
  useAudioHost(desk, listeners, mixer?.share.collaboration, mixer?.device.name);
  useEditorHost({
    room,
    clients: state.controllers,
    plan: hosting && !remote && !paused ? savePlan : undefined,
    save: hosting && !remote ? saveEdit : undefined,
  });
  useActivity(state, room, hosting, displayName);
  useEffect(() => {
    onSession?.(inSession);
    return () => onSession?.(false);
  }, [inSession, onSession]);
  const me = { name: deviceName(), kind: trust.kind, displayName };
  const reconnecting = mode === "connecting" && hosts.length > 0;
  const browsing = mode === "idle" || mode === "search" || reconnecting;
  const title = hosting
    ? room?.service.title
    : remote?.room.service.title || state.title;
  const connected = hosting
    ? (state.controllers ?? [])
        .map((c) => c.device)
        .concat(state.musician ? [state.musician.device] : [])
    : state.device
      ? [state.device]
      : [];
  const other = saved.filter((d) => !connected.some((c) => c.key === d.key));
  const outputs = (hosting ? room : remote?.room)?.outputs ?? defaultOutputs;
  const asking = state.controllers?.find((c) => c.id === state.rememberRequest);
  useEffect(() => {
    if (assignment === undefined) return;
    if (mode === "remote" && (!remote || state.recovering)) return;
    if (
      mode === "remote" &&
      (assignment === null || outputs.some((o) => o.id === assignment))
    ) {
      closePanel();
      showOutput(assignment ?? undefined);
    }
    setAssignment(undefined);
  }, [assignment, mode, remote, state.recovering, outputs]);
  const participants = hosting
    ? (state.controllers ?? []).map((c) => ({
        outputId: c.outputId,
        node: (
          <Participant
            key={c.slot}
            device={c.device}
            status={c.progress}
            audio={c.audio}
            setAudio={
              c.audio
                ? (field, enabled) => send(field, c.id, enabled)
                : undefined
            }
            backup={!state.handoffId && state.backup === c.id}
            {...controls(c.device, c.id)}
            transfer={
              !c.outputId && state.controllers?.every((d) => d.handoff)
                ? [
                    {
                      id: "backup",
                      label:
                        state.backup === c.id
                          ? tr("Remove backup")
                          : tr("Set as backup"),
                      icon: "bookmark",
                      disabled: !!state.handoffId,
                      choose: () =>
                        state.backup === c.id
                          ? send("cancelTransfer")
                          : send("backup", c.id),
                    },
                    {
                      id: "handoff",
                      label: tr("Hand off presentation"),
                      icon: "outputs",
                      disabled: !available || !!state.handoffId,
                      choose: () => send("offer", c.id),
                    },
                  ]
                : undefined
            }
            assignments={
              outputs.length || c.outputId
                ? [
                    {
                      id: "controller",
                      label: tr("Controller"),
                      icon: "slides",
                      selected: !c.outputId,
                      choose: () => send("assign", c.id, false, null),
                    },
                    ...outputs.map((o) => ({
                      id: "output:" + o.id,
                      label: outputName(o),
                      icon: o.kind === "confidence" ? "outputs" : "display",
                      selected: c.outputId === o.id,
                      choose: () => send("assign", c.id, false, o.id),
                    })),
                  ]
                : undefined
            }
            disconnect={() => send("reject", c.id)}
          />
        ),
      }))
    : (state.roster?.controllers ?? [me]).map((device, i) => {
        const self = i === (state.roster?.self ?? 0);
        const key = self ? "self" : (state.roster?.controllers[i].slot ?? i);
        return {
          outputId: state.roster?.controllers[i].outputId,
          node: (
            <Participant
              key={key}
              device={self ? me : device}
              self={self}
              audio={self ? role : state.roster?.controllers[i].audio}
              setAudio={self ? setRole : undefined}
              status={
                state.recovering
                  ? "reconnecting"
                  : self
                    ? status
                    : (state.roster?.controllers[i].progress ?? 0)
              }
              backup={state.roster?.controllers[i].backup}
            />
          ),
        };
      });
  for (const device of (hosting
    ? state.reconnecting
    : state.roster?.reconnecting) ?? []) {
    participants.push({
      outputId: device.outputId,
      node: (
        <Participant key={device.slot} device={device} status="reconnecting" />
      ),
    });
  }
  const count =
    1 +
    (hosting
      ? (state.controllers?.length ?? 0) + Number(!!state.musician)
      : (state.roster?.controllers.length ?? 1));
  const step = browsing ? 0 : mode === "request" ? 3 : inSession ? 2 : 1;
  const designated = state.controllers?.find((c) => c.id === state.backup);
  const endLabel = hosting ? tr("Stop sharing") : tr("Disconnect");
  function controls(device: Remembered, peer?: string) {
    const match = saved.find(
      (d) => d.key === device.key && d.host === device.host,
    );
    return {
      saved: !!match,
      asking: !!peer && !hosting && state.asking,
      toggle: () => {
        if (peer) {
          send(match ? "forget" : "remember", peer);
          return;
        }
        if (match) trust.forget(match);
        else trust.remember(device);
        setSaved(trust.devices);
        if (state.automatic && !trust.devices.some((x) => x.host)) stop();
      },
    };
  }

  const buttonClass =
    "toolbar-icon-button local-control-toggle" +
    (collisions.length ? " has-collisions" : "") +
    (state.recovering ? " local-recovering" : "");
  const active = inSession && mode !== "starting";
  const icon = state.recovering ? <SearchRadar /> : <DevicesIcon />;
  const content = (
    <div className="local-control-body">
      <DeviceMotion step={step} active={open}>
        <div key={step} className="local-page">
          <div>
            <div className="local-session-heading">
              {(!phone || state.recovering) && <strong>{label}</strong>}
              {browsing && hosts.length > 0 && (
                <span className="local-scanning">
                  <SearchRadar />
                  {tr("Searching")}
                </span>
              )}
              {inSession && !state.recovering && (
                <span className="local-count" aria-live="polite">
                  {tr("{v0} connected", { v0: count })}
                </span>
              )}
            </div>
            {!browsing && title && (
              <div className="local-session-title">
                <AppIcon name="display" />
                <bdi>{title}</bdi>
              </div>
            )}
          </div>
          {inSession && (
            <>
              <EditingNow room={room} />
              <ReviewCollisions items={collisions} room={room} />
            </>
          )}
          {browsing && (
            <section className="local-section">
              <strong>
                {tr("Available sessions")}
                {hosts.length > 0 && " (" + hosts.length + ")"}
              </strong>
              <div className="local-group local-results">
                <DeviceMotion>
                  {hosts.length === 0 && (
                    <div key="search" className="local-looking" role="status">
                      <SearchRadar />
                      {tr("Looking for presentations\u2026")}
                    </div>
                  )}
                  {hosts.map((id) => (
                    <button
                      key={id}
                      disabled={reconnecting || !canJoin}
                      className="secondary local-result"
                      onClick={() => send("join", id)}
                    >
                      <DeviceRow
                        name={
                          state.details?.[id]?.device || tr("Unknown device")
                        }
                        kind={state.details?.[id]?.kind}
                        displayName={state.details?.[id]?.username}
                        service={state.details?.[id]?.title}
                      />
                      {reconnecting && id === state.peer ? (
                        <span
                          role="status"
                          aria-label={tr("Connecting to the presenter\u2026")}
                        >
                          <SearchRadar />
                        </span>
                      ) : (
                        <AppIcon name="chevronRight" />
                      )}
                    </button>
                  ))}
                </DeviceMotion>
              </div>
            </section>
          )}
          {mode === "connecting" && !reconnecting && (
            <p>{tr("Connecting to the presenter\u2026")}</p>
          )}
          {mode === "request" && (
            <strong>
              {state.musicRequest
                ? tr("Music connection request")
                : tr("Connection request")}
            </strong>
          )}
          {(mode === "request" || mode === "waiting") && state.device && (
            <Participant device={state.device} />
          )}
          {code && (
            <>
              <strong className="local-control-code">
                {code.slice(0, 3)} {code.slice(3)}
              </strong>
              <p>
                {tr(
                  "Compare this code on both screens. Approve only if they match.",
                )}
              </p>
              {mode === "request" && (
                <>
                  {state.musicRequest ? (
                    <small>
                      {tr(
                        "Allow this device to advance lyrics automatically from Charts?",
                      )}
                    </small>
                  ) : (
                    <>
                      <small>
                        {tr(
                          "Approval shares this presentation and its media with the controller.",
                        )}
                      </small>
                      <label className="app-setting-check">
                        <input
                          type="checkbox"
                          checked={remember}
                          onChange={(e) => setRemember(e.currentTarget.checked)}
                        />
                        {tr("Remember this device")}
                      </label>
                    </>
                  )}
                  <div className="local-control-buttons">
                    <button
                      className="secondary"
                      onClick={() => send("reject", state.request)}
                    >
                      <AppIcon name="close" />
                      {tr("Decline")}
                    </button>
                    <button
                      onClick={() => {
                        send(
                          "approve",
                          state.request,
                          !state.musicRequest && remember,
                        );
                      }}
                    >
                      <AppIcon name="check" />
                      {tr("Approve")}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
          {asking && !code && (
            <section className="local-section">
              <strong>
                {tr("Remember {v0}?", { v0: asking.device.name })}
              </strong>
              <Participant device={asking.device} />
              <div className="local-control-buttons">
                <button
                  className="secondary"
                  onClick={() => send("declineRemember", asking.id)}
                >
                  {tr("Not now")}
                </button>
                <button onClick={() => send("remember", asking.id)}>
                  {tr("Remember")}
                </button>
              </div>
            </section>
          )}
          {inSession && (
            <>
              {designated && state.handoffId && (
                <section className="local-section" role="status">
                  <strong>
                    {tr("Waiting for {v0} to accept", {
                      v0: designated.device.name,
                    })}
                  </strong>
                  <button
                    className="secondary"
                    onClick={() => send("cancelTransfer")}
                  >
                    {tr("Cancel")}
                  </button>
                </section>
              )}
              {state.standby &&
                remote &&
                (state.recovering || state.offered) && (
                  <section className="local-section" role="status">
                    <strong>
                      {state.recovering
                        ? state.automaticTakeover
                          ? tr(
                              "Taking over automatically if the host stays disconnected…",
                            )
                          : tr("Host disconnected")
                        : tr("Take over this presentation?")}
                    </strong>
                    {state.transferFailed && (
                      <small>{tr("Could not start sharing. Try again.")}</small>
                    )}
                    {!ready && (
                      <small>
                        {state.recovering
                          ? tr(
                              "Some media is missing. Take over with the available files?",
                            )
                          : tr("Waiting for presentation resources")}
                      </small>
                    )}
                    <div className="local-row-actions">
                      {!state.recovering && (
                        <button
                          className="secondary"
                          disabled={state.takingOver}
                          onClick={() => send("cancelTransfer")}
                        >
                          {tr("Decline")}
                        </button>
                      )}
                      <button
                        disabled={
                          state.takingOver ||
                          (!state.recovering &&
                            (!ready ||
                              remote.frame.paused ||
                              remote.frame.handoffId !== state.standby))
                        }
                        onClick={() =>
                          send("takeOver", remote.room.service.title)
                        }
                      >
                        {tr("Take over")}
                      </button>
                    </div>
                  </section>
                )}
              <section className="local-section">
                <strong>{tr("Host")}</strong>
                <div className="local-group">
                  {hosting ? (
                    <Participant
                      device={me}
                      self
                      status={status}
                      audio={role}
                      setAudio={setRole}
                    />
                  ) : (
                    state.device && (
                      <Participant
                        device={state.device}
                        audio={state.roster?.hostAudio}
                        status={
                          state.recovering
                            ? "reconnecting"
                            : state.roster?.hostProgress
                        }
                        {...controls(state.device, "host")}
                      />
                    )
                  )}
                </div>
              </section>
              {hosting && state.musician && (
                <section className="local-section">
                  <strong>{tr("Music")}</strong>
                  <div className="local-participant">
                    <div className="local-device">
                      <DeviceRow {...state.musician.device} />
                      <button
                        className="secondary toolbar-icon-button"
                        title={tr("Disconnect")}
                        aria-label={tr("Disconnect")}
                        onClick={() => send("reject", state.musician?.id)}
                      >
                        <AppIcon name="close" />
                      </button>
                    </div>
                    <TrackStatus time={state.musician.time} />
                    <label className="app-setting-check">
                      <input
                        type="checkbox"
                        checked={follow.enabled}
                        onChange={follow.toggle}
                      />
                      {tr("Follow Charts")}
                    </label>
                    {follow.reason && (
                      <small role="status">
                        {follow.reason === "mismatch"
                          ? tr(
                              "Play the matching song from this service in Charts.",
                            )
                          : follow.reason === "missing"
                            ? tr("No slide timings saved for this track.")
                            : tr("Lyrics changed. Review the slide timings.")}
                      </small>
                    )}
                  </div>
                </section>
              )}
              {[undefined, ...outputs].map((config) => {
                const rows = participants.filter((p) =>
                  config
                    ? p.outputId === config.id
                    : !outputs.some((o) => o.id === p.outputId),
                );
                if (config && !rows.length) return null;
                return (
                  <section
                    className="local-section"
                    key={config ? "output:" + config.id : "controllers"}
                  >
                    <strong>
                      {config ? outputName(config) : tr("Controllers")}
                    </strong>
                    <div className="local-group">
                      <DeviceMotion>
                        {rows.length ? (
                          rows.map((row) => row.node)
                        ) : (
                          <small key="empty" className="local-empty">
                            {tr("No controllers connected")}
                          </small>
                        )}
                      </DeviceMotion>
                    </div>
                  </section>
                );
              })}
            </>
          )}
          {mode === "remote" &&
            !state.recovering &&
            (remote ? (
              <>
                {outputs.length > 0 && (
                  <section className="local-section">
                    <strong>{tr("Show on this device")}</strong>
                    <div className="local-group local-results local-outputs">
                      {outputs.map((o) => (
                        <button
                          className="secondary local-result"
                          key={o.id}
                          onClick={() => {
                            closePanel();
                            showOutput(o.id);
                          }}
                        >
                          <AppIcon
                            name={
                              o.kind === "confidence" ? "outputs" : "display"
                            }
                          />
                          <span>{outputName(o)}</span>
                          <AppIcon name="chevronRight" />
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                {remote.frame.paused && (
                  <p>{tr("Controls paused on the presenter")}</p>
                )}
                {retry && (
                  <button className="secondary" onClick={retry}>
                    <AppIcon name="reload" />
                    {tr("Retry missing resources")}
                  </button>
                )}
              </>
            ) : (
              <p>{tr("Connecting to the presenter\u2026")}</p>
            ))}
          {mode === "failed" && (
            <p role="alert">
              {state.joinFailure === "host"
                ? tr(
                    "The host did not respond. Check that it is still sharing and try again.",
                  )
                : state.joinFailure === "direct"
                  ? tr(
                      "The host responded, but the devices could not connect. Check the network on both devices. Across networks, a TURN relay may be required.",
                    )
                  : state.joinFailure === "pairing"
                    ? tr(
                        "The connection opened, but pairing did not finish. Try joining again.",
                      )
                    : tr(
                        "Local connection unavailable. Check the network and try again.",
                      )}
              {state.joinReport && (
                <>
                  <br />
                  <small>{state.joinReport}</small>
                </>
              )}
            </p>
          )}
          {(inSession || other.length > 0) && (
            <AnimatedDetails
              className="local-remembered"
              heading={
                <>
                  <AppIcon name="bookmark" />
                  {inSession
                    ? tr("Other remembered devices ({v0})", {
                        v0: other.length,
                      })
                    : tr("Remembered devices ({v0})", { v0: other.length })}
                </>
              }
            >
              <DeviceMotion>
                {other.length ? (
                  other.map((d) => (
                    <Participant
                      key={d.key + (d.host ?? "")}
                      device={d}
                      {...controls(d)}
                    />
                  ))
                ) : (
                  <small>{tr("No other remembered devices")}</small>
                )}
              </DeviceMotion>
            </AnimatedDetails>
          )}
          {browsing && (
            <>
              <button
                className="local-start"
                disabled={reconnecting || !available || !room}
                onClick={() => send("host", room?.service.title)}
              >
                <AppIcon name="cast" />
                {tr("Share this presentation")}
              </button>
              {(!available || !room) && (
                <small>{tr("Open a service to host a presentation.")}</small>
              )}
            </>
          )}
          {inSession && confirm ? (
            <div className="local-end">
              <p>
                {hosting
                  ? tr("Stop sharing for all devices?")
                  : tr("Leave this presentation?")}
              </p>
              <div className="local-row-actions">
                <button className="secondary" onClick={() => setConfirm(false)}>
                  {tr("Cancel")}
                </button>
                <button
                  onClick={() => {
                    setConfirm(false);
                    stop();
                  }}
                >
                  {endLabel}
                </button>
              </div>
            </div>
          ) : (
            !browsing && (
              <button
                className="secondary local-leave"
                onClick={() => (inSession ? setConfirm(true) : stop())}
              >
                <AppIcon
                  name={
                    hosting
                      ? "stop"
                      : mode === "remote"
                        ? "disconnect"
                        : mode === "failed"
                          ? "back"
                          : "close"
                  }
                />
                {inSession
                  ? endLabel
                  : mode === "failed"
                    ? tr("Back")
                    : tr("Cancel")}
              </button>
            )
          )}
        </div>
      </DeviceMotion>
    </div>
  );
  if (!phone)
    return (
      <ActionPopover
        label={label}
        triggerRef={trigger}
        active={active}
        className={buttonClass}
        icon={icon}
      >
        {content}
      </ActionPopover>
    );
  return (
    <>
      <button
        type="button"
        className={"secondary " + buttonClass}
        ref={trigger}
        aria-label={label}
        title={label}
        aria-pressed={active}
        aria-expanded={open}
        onClick={openPhone}
      >
        {icon}
      </button>
      {layer &&
        createPortal(
          <div className="app-settings-layer">
            <section
              className="app-settings-view local-devices-screen"
              data-open={open}
              inert={!open}
              aria-hidden={!open}
              aria-label={tr("Devices")}
            >
              <PanelToolbar
                app="slides"
                title={tr("Devices")}
                label={tr("Back to Slides")}
                back={closePanel}
                buttonRef={back}
              />
              <div ref={scroll} className="app-settings-scroll">
                {content}
              </div>
            </section>
          </div>,
          layer,
        )}
    </>
  );
}

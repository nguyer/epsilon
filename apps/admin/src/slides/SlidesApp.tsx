import { rejectUnhandledFiles } from "./service-media";
import { sectionLabel } from "./section-label";
import { SlideTimingAction } from "../SlideTimings";
import { PeerSources } from "./peer-sources";
import { mediaUrl as videoMediaUrl } from "@church/slides-model";
import { useTrackAdvance } from "./useTrackAdvance";
import { VideoBar } from "./VideoBar";
import { nativeOutput, useOutputScreen } from "./useOutputScreen";
import { useMusicPreparation } from "./useMusicPreparation";
import { sharingAudioRole, type AudioRole } from "./controller-roster";
import { matchesFrame, type Restart } from "./session-restart";
import { AudioDesk, DeskContext } from "./audio-desk";
import { RemoteAudio } from "./RemoteAudio";
import { useScreenPublisher } from "./screen-assets";
import { useConfirmation } from "../Confirmation";
import { serviceCovers } from "../offline/album-art";
import { remoteEditor, remotePlan, type PlanMutation } from "./remote-editor";
import { useEditing } from "./CollaborationActivity";
import { savedChange } from "./service-workspace";
import { useServiceProjection } from "./ServiceCollaboration";
import { readiness } from "./preflight";
import { advanceShared, continueTimeline } from "./shared-presenter";
import { LocalControl, type Remote, type Command } from "./LocalControl";
import { platform } from "../platform";
import { loadSong, saveLibraryEdit } from "../offline/songs";

import {
  parseSong,
  projectSongItem,
  projectLyrics,
  withLocalLyrics,
} from "./local-lyrics";
import {
  applyLocalThemes,
  localRoom,
  slidePlanSongs,
  summary,
} from "./local-room";
import { draftsForPlanner, isNewPlan } from "../offline/plans";
import {
  readCatalog,
  refreshCatalog,
  rememberCatalog,
} from "../offline/catalog";
import {
  editPlan,
  refreshPlan,
  saveOrder,
  projectItems,
  restoreSlideOrder,
  cachedPlan,
  rememberPlan,
} from "../offline/plans";
import { useSyncStatus, slideSyncEvents } from "../offline/PlanSync";
import { SlideConflict, writeChange, type SlideChange } from "./slide-drafts";
import { createPortal } from "react-dom";
import { useAudioOptions } from "../audio/options";
import { setPerforming } from "../offline/verification";
import { offlineChanged, onOfflineRemoval } from "../offline/store";
import { DownloadMenu } from "../DownloadMenu";
import { SlideAudioContext, useSlideDownloads } from "./SlideDownloads";
import { api } from "../api";
import { t as tr, localizeMessage } from "../i18n";
import { initialFrame, payload } from "./editor-state";
import { chartChangedWarning } from "@church/slides-model";
import { AppBrand, AccountToolbar } from "../AppHeader";
import { AppIcon } from "../AppIcon";
import { useCurrentUser, useOfflineSession } from "../auth";
import { accountDisplayName, hasAppGrant } from "../access";
import {
  emptyOutput,
  localCue,
  offlinePresentations,
} from "./offline-presentation";
import { useLocalOutputs, useLocalScreen } from "./local-outputs";
import {
  outputControlKey,
  useAudienceVideoReporter,
  useAudienceVideoRelay,
  useOutputKeyboard,
  useOutputNavigation,
} from "./output-keyboard";
import {
  readThemeReturn,
  themeReturnItem,
  isThemeRoute,
  writeThemeRoute,
  type ThemeReturn,
} from "./theme-return";
import { SlideThemes, mergeThemeCatalog } from "./SlideThemes";
import { itemThemeId } from "./theme-catalog";
import type { ThemeCatalog } from "@church/slides-model";
import { RemoteOutput } from "./RemoteOutput";
import { OutputPreviews } from "./OutputPreviews";
import {
  audienceFrame,
  defaultOutputs,
  outputThemeResources,
  popoutTheme,
  type SlideOutput,
} from "./output-settings";
import { useOutputFromLink } from "./useOutputSettings";
import {
  PresentationAssets,
  usePresentationMedia,
  useScreenMedia,
} from "./preparation";
import { slideResources } from "@church/slides-model";
import { useClockNow, WallClock } from "./Clock";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  defaultStyle,
  automationTarget,
  countdownText,
  itemTiming,
  loopRange,
  type AutomationReason,
  type DeckItem,
  type Room,
  type OutputState,
  type RecordState,
} from "@church/slides-model";
import type {
  ServiceDetail,
  ServiceItem,
  ServicePlan,
} from "@church/planning-model";
import { serviceEntry } from "./service-entry";
import { openSlidesChannel, applySnapshot } from "./channel";
import "./slides.css";
import "./appearance.css";
import {
  accentStyle,
  defaultAccent,
  resolveTheme,
  useAccountAppearance,
  useWorkspaceTheme,
} from "../appearance";
import { Sidebar, SidebarLevels, SidebarBack, useSidebar } from "../Sidebar";
import { useKeepAwake } from "../useKeepAwake";
import { useSlidesDisplayPreferences } from "../display-preferences";
import { SlidesSettings } from "./SlidesSettings";
import { useOutputAutosave } from "./useOutputAutosave";
import { useWorkspaceSettings } from "../settings-navigation";
import { SlidesIcon } from "./SlidesIcon";
import {
  globalSettingsApp,
  routeId,
  writeRoute,
  type AppLeaveGuard,
} from "../routes";
import { ServiceSelector } from "./ServiceSelector";
import { SlideAudioDock, type MusicControl } from "./SlidePlayback";
import { SlideActionBadges, SlideLoopTiles } from "./SlideActionBadges";
import { audioActionOnSlide } from "@church/slides-model";

import { ServiceOrder } from "./ServiceOrder";
import { AddServiceItem } from "./AddServiceItem";
import { Modal, ModalPresence } from "./Modal";
import type { ServiceItemInput } from "@church/planning-model";
import { SlideCanvas } from "./SlideCanvas";
import { SlideEditor, type SlideEditorHandle } from "./SlideEditor";
import {
  liveCursor,
  type Cursor,
  moveSlide,
  presentationKey,
  loopKeys,
  type Direction,
  type PresentationKey,
} from "./navigation";
type Session = { token: string; name: string };
async function request<T>(
  path: string,
  session: Session | null,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch("/api/slides" + path, {
    method,
    signal,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok)
    throw Object.assign(
      new Error(
        data.issues?.[0]?.message ??
          data.message ??
          tr("Slides request failed"),
      ),
      { status: res.status },
    );
  return data;
}
function useReadyOutput(
  output: OutputState,
  ready: boolean,
  serviceId: string,
) {
  const [last, setLast] = useState({ serviceId, output: emptyOutput });
  useEffect(() => {
    if (ready) setLast({ serviceId, output });
  }, [output, ready, serviceId]);
  return ready
    ? output
    : last.serviceId === serviceId
      ? last.output
      : emptyOutput;
}
function SlidePlaceholders({ grid = false }: { grid?: boolean }) {
  return (
    <div
      className={grid ? "slide-grid slide-placeholders" : "slide-placeholders"}
      aria-hidden="true"
    >
      {Array.from({ length: grid ? 6 : 5 }, (_, index) => (
        <div key={index} />
      ))}
    </div>
  );
}
function LiveTiming({ frame, exit }: { frame: OutputState; exit: () => void }) {
  const now = useClockNow(frame.automation?.at);
  const action = frame.automation;
  if (!action || frame.blank) return null;
  return (
    <div className="slides-live-timing">
      {action.at !== undefined && (
        <span>
          {tr("Auto in {v0}s", {
            v0: Math.max(0, Math.ceil((action.at - now) / 1000)),
          })}
        </span>
      )}
      {action.loop && (
        <>
          <span>
            {tr("Looping · Slide {v0} of {v1}", {
              v0: action.loop.position,
              v1: action.loop.length,
            })}
          </span>
          <button type="button" className="secondary" onClick={exit}>
            {tr("Exit loop")}
          </button>
        </>
      )}
    </div>
  );
}
export function AudienceScreen({ serviceId }: { serviceId: string }) {
  useKeepAwake("slides");
  const { frame: local } = useLocalScreen(serviceId, "audience");
  const options = useOutputFromLink("audience", local?.config?.outputs);
  const outputThemes = local?.config?.outputThemes;
  const hash = location.hash;
  const theme = useMemo(
    () => popoutTheme(hash, options, outputThemes),
    [hash, options, outputThemes],
  );
  const host = useRef<HTMLDivElement>(null);
  useOutputScreen(host);
  useOutputKeyboard(serviceId, host);
  const reportVideoEnd = useAudienceVideoReporter(serviceId);
  const source = local?.output ?? emptyOutput;
  const frame = useMemo(
    () => audienceFrame(source, options, theme),
    [source, options, theme],
  );
  const preparation = useScreenMedia(serviceId, frame);
  const displayed = useReadyOutput(frame, preparation.frameReady, serviceId);
  const videoStartedAt = displayed.automation?.videoStartedAt;
  return (
    <div
      className="audience-screen"
      ref={host}
      tabIndex={-1}
      style={{ background: options?.chromaKey }}
    >
      <PresentationAssets.Provider value={preparation.assets}>
        <SlideCanvas
          {...displayed}
          cueKey={`${displayed.itemId}:${displayed.slideId}:${displayed.media?.kind === "video" ? (displayed.timing?.id ?? videoStartedAt ?? "") : ""}`}
          onVideoEnded={
            videoStartedAt === undefined
              ? undefined
              : () => reportVideoEnd(videoStartedAt)
          }
          label={tr("Audience output")}
          keyColor={options?.chromaKey}
          mutedMedia={options?.muted}
          playMedia
        />
      </PresentationAssets.Provider>
      <div className="screen-actions">
        <button
          className="audience-fullscreen"
          aria-label={tr("Full screen")}
          title={tr("Full screen")}
          onClick={() => void host.current?.requestFullscreen?.()}
        >
          <SlidesIcon name="fullscreen" />
        </button>
        {!local?.active && (
          <span>{tr("Connection lost · holding last slide")}</span>
        )}
      </div>
    </div>
  );
}
export function SlidesApp({
  background = false,
  restart,
  onSession,
  hosting,
  onHosting,
  exit,
  route,
  leaveGuard,
}: {
  exit: () => void;
  route: string;
  leaveGuard?: Ref<AppLeaveGuard>;
  background?: boolean;
  restart?: Restart;
  onSession?: (active: boolean) => void;
  hosting: boolean;
  onHosting: (value: boolean) => void;
}) {
  const currentUser = useCurrentUser();
  const userId = currentUser!.id;
  const offline = useOfflineSession();
  const display = useSlidesDisplayPreferences(userId, offline);
  const canReadSongs = hasAppGrant(currentUser, "songs");
  const [remoteDesk, setRemoteDesk] =
    useState<import("./LocalControl").RemoteDesk>();
  const [desk] = useState(() => new AudioDesk());
  const [followingCharts, setFollowingCharts] = useState(false);

  const confirm = useConfirmation();
  useEffect(() => {
    if (!hosting) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hosting]);
  const [initial] = useState(() =>
    restart?.connection.role === "host" ? restart : undefined,
  );
  const [remote, setRemote] = useState<Remote | null>(() =>
    initial?.deck && initial.frame
      ? {
          presenter: true,
          room: initial.deck,
          frame: initial.frame,
          share: {
            recovered: true,
            active: false,
            session:
              initial.connection.role === "host" ? initial.connection.host : "",
            resources: new Map(),
          },
        }
      : null,
  );
  // Only remote assignments belong to the session roster. Local outputs also
  // work on a standalone controller or on the device sharing the service.
  const [assignedOutputId, setAssignedOutputId] = useState<string>();
  const [localOutputId, setLocalOutputId] = useState<string>();
  const outputId = remote ? assignedOutputId : localOutputId;
  function showOutput(id?: string) {
    if (!remote) {
      setLocalOutputId(id);
      return;
    }
    setAssignedOutputId(id);
    void platform.localSlides?.send({ action: "output", value: id ?? null });
  }
  const controlling = !!remote;
  const remotePlanner =
    remote &&
    !remote.presenter &&
    !outputId &&
    remote.frame.canPlan &&
    remote.share.collaboration?.editable &&
    remote.share.collaboration.permissions?.plans &&
    hasAppGrant(currentUser, "plans")
      ? remote.share.collaboration
      : undefined;
  const canPlan = !controlling && hasAppGrant(currentUser, "plans");
  function sendRemote(value: Command) {
    if (remote?.presenter) {
      setRemote((prev) => advanceShared(prev, value));
      return;
    }
    if (remote && !remote.frame.paused)
      void platform.localSlides?.send({ action: "command", value });
  }
  const session = useMemo<Session | null>(() => {
    if (offline) return null;
    try {
      return JSON.parse(
        sessionStorage.getItem("church.slides.session") || "null",
      );
    } catch {
      return null;
    }
  }, [currentUser, offline]);
  const token = controlling ? undefined : session?.token;
  const musicControl = useRef<MusicControl>(null);
  const [audioRemovalItemId, setAudioRemovalItemId] = useState<string | null>(
    null,
  );
  const exportAbort = useRef<AbortController | null>(null);
  const [exportProgress, setExportProgress] = useState<{
    done: number;
    total: number;
    title: string;
    error?: string;
  } | null>(null);
  useEffect(() => () => exportAbort.current?.abort(), []);
  async function exportService() {
    if (!room || exportAbort.current) return;
    const controller = new AbortController();
    exportAbort.current = controller;
    setExportProgress({ done: 0, total: 0, title: room.service.title });
    try {
      const saved = themes
        ? await themeEditor.current?.flush()
        : editing
          ? await editor.current?.flush()
          : true;
      if (saved === false)
        throw new Error(tr("Save the current changes before exporting."));
      controller.signal.throwIfAborted();
      const snapshot = remote
        ? room
        : await request<Room>(
            `/services/${room.service.id}`,
            session,
            "GET",
            undefined,
            controller.signal,
          );
      controller.signal.throwIfAborted();
      const { exportPowerPoint } = await import("./powerpoint-export");
      await exportPowerPoint(
        snapshot,
        controller.signal,
        (done, total, title) => setExportProgress({ done, total, title }),
        remote?.share.resources,
      );
      setExportProgress(null);
    } catch (error) {
      if (controller.signal.aborted) setExportProgress(null);
      else
        setExportProgress((old) => ({
          done: old?.done ?? 0,
          total: old?.total ?? 0,
          title: room.service.title,
          error: (error as Error).message,
        }));
    } finally {
      exportAbort.current = null;
    }
  }
  function closeExport() {
    exportAbort.current?.abort();
    setExportProgress(null);
  }
  const [liveServices, setServices] = useState<ServicePlan[]>([]),
    [selectedServiceId, setServiceId] = useState(
      () =>
        initial?.service ||
        routeId("slides") ||
        readThemeReturn(new URL(location.href))?.serviceId ||
        "",
    ),
    [serverRoom, setRoom] = useState<Room | null>(null),
    [selectedItemId, setItemId] = useState(
      () =>
        initial?.frame?.itemId ??
        new URLSearchParams(location.search).get("item") ??
        readThemeReturn(new URL(location.href))?.itemId ??
        "",
    ),
    [selectedPreview, setPreview] = useState(() =>
      Math.max(
        0,
        initial?.frame?.preview ??
          (Number(new URLSearchParams(location.search).get("slide")) ||
            readThemeReturn(new URL(location.href))?.slide ||
            0),
      ),
    ),
    [error, setError] = useState(""),
    [connected, setConnected] = useState(false),
    [busy, setBusy] = useState(false);
  // A paired controller never subscribes to, saves or bookmarks the host's room.
  const serviceId = controlling ? "" : selectedServiceId;
  useEffect(() => {
    setLocalOutputId(undefined);
    if (!controlling) setAssignedOutputId(undefined);
  }, [serviceId, background, controlling]);
  const sources = useMemo(() => new PeerSources(userId), [userId, serviceId]);
  const [remoteCursor, setRemoteCursor] = useState<{
    itemId: string;
    preview: number;
  } | null>(null);
  const itemId = remote
    ? (remoteCursor ?? remote.frame).itemId
    : selectedItemId;
  const preview = remote
    ? (remoteCursor ?? remote.frame).preview
    : selectedPreview;
  const [catalogReady, setCatalogReady] = useState(false);
  const [transportLost, setTransportLost] = useState(false);
  const [savedRevision, setSavedRevision] = useState<string>();
  const [savedServices, setSavedServices] = useState<ServicePlan[]>([]);
  const [savedRoom, setSavedRoom] = useState<Room | null>(null);
  const [cacheReady, setCacheReady] = useState(false);
  const [localFrame, setLocalFrame] = useState<{
    serviceId: string;
    output: OutputState;
  } | null>(() =>
    initial?.frame
      ? { serviceId: initial.service, output: initial.frame.live }
      : null,
  );
  const localMode = offline || (!connected && transportLost);
  const services = localMode ? savedServices : liveServices;
  const [themeCatalog, setThemeCatalog] = useState<ThemeCatalog | null>(null);
  const themedRoom = useMemo(
    () =>
      localMode && savedRoom && themeCatalog
        ? applyLocalThemes(savedRoom, themeCatalog)
        : savedRoom,
    [localMode, savedRoom, themeCatalog],
  );
  const baseRoom =
    remote?.room ??
    (localMode && themedRoom?.service.id === serviceId
      ? themedRoom
      : serverRoom?.service.id === serviceId
        ? serverRoom
        : null);
  const projected = useServiceProjection(
    remote && !remote.presenter ? null : baseRoom,
    userId,
  );
  const room = projected ?? baseRoom;
  const canPresent = remote
    ? !remote.frame.paused
    : !!room && !room.service.isTemplate;
  const returnToItem = useRef<ThemeReturn | null>(
    readThemeReturn(new URL(location.href)),
  );
  const themes = isThemeRoute(route);
  const themeReturn = useMemo(
    () => readThemeReturn(new URL(route, location.origin)),
    [route],
  );

  useEffect(() => {
    let live = true;
    if (!userId) return;
    if (!offline) void refreshCatalog(userId, "media").catch(() => {});
    void (
      offline ? readCatalog(userId, "themes") : refreshCatalog(userId, "themes")
    )
      .then((next) => {
        if (live && next) setThemeCatalog(next);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [offline, userId]);
  const updateThemes = (next: ThemeCatalog) => {
    if (!offline && userId)
      void rememberCatalog(userId, "themes", next).catch(() => {});
    setThemeCatalog((previous) =>
      offline ? next : mergeThemeCatalog(previous, next),
    );
  };
  const sidebar = useSidebar();

  const themesTrigger = useRef<HTMLButtonElement>(null);
  const settingsSlot = useWorkspaceSettings("slides");
  const outputs = room?.outputs ?? defaultOutputs;
  const settings = !!settingsSlot;
  const outputEditor = useOutputAutosave(
    settingsSlot?.page === "outputs",
    remote ? offline : localMode,
    room?.service.serviceTypeId,
  );
  const [downloadCancelled, setDownloadCancelled] = useState(false);
  useEffect(() => setDownloadCancelled(false), [serviceId]);
  const excludedService = useRef<string | null>(null);
  const [clearedId, setClearedId] = useState<string>();
  useEffect(
    () =>
      onOfflineRemoval((row) => {
        if (row.kind !== "slides") return;
        setSavedServices((list) =>
          list.filter((service) => service.id !== row.id),
        );
        if (row.id === serviceId) {
          excludedService.current = row.id;
          setClearedId(row.id);
          setSavedRevision(undefined);
        }
      }),
    [serviceId],
  );
  const manuallyCleared = !!serviceId && serviceId === clearedId;
  useEffect(() => {
    if (excludedService.current !== serviceId) {
      excludedService.current = null;
      setClearedId(undefined);
    }
  }, [serviceId]);
  const [acknowledgingWarning, setAcknowledgingWarning] = useState(false);
  const [sidebarItems, setSidebarItems] = useState(() =>
    Boolean(initial || routeId("slides")),
  );
  const keepAwake = useKeepAwake("slides");
  const theme = useWorkspaceTheme("slides");
  const accountAppearance = useAccountAppearance();
  const appearance = resolveTheme(
    theme.mode,
    accountAppearance.system,
    accountAppearance.appearance,
  );
  const inheritAccent = theme.mode === "epsilon";
  const accent = inheritAccent
    ? (accountAppearance.accentColor ??
      defaultAccent(accountAppearance.appearance))
    : display.accentColor;
  const [adding, setAdding] = useState<{
    id: string;
    revision: number;
    value?: ServiceItem;
    planner?: typeof remotePlanner;
    cachedSongs?: Awaited<ReturnType<typeof slidePlanSongs>>;
  } | null>(null);
  const [deleting, setDeleting] = useState<{
    planner?: typeof remotePlanner;
    id: string;
    itemId: string;
    title: string;
    revision: number;
  } | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [planDialog, setPlanDialog] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pairedEditor, setPairedEditor] = useState<ReturnType<
    typeof remoteEditor
  > | null>(null);
  const canEditRemote =
    !!remote &&
    !remote.presenter &&
    !outputId &&
    hasAppGrant(currentUser, "slides") &&
    !!remote.share.collaboration?.editable;
  const [initialEditorSlide, setInitialEditorSlide] = useState<string>();
  const [editingItem, setEditingItem] = useState<DeckItem | null>(null);
  useEditing(
    "slides",
    !background && editing && !!editingItem,
    editingItem?.id,
    pairedEditor?.service ?? serviceId,
  );
  const [editorPresence, setEditorPresence] = useState("");
  const [formatSidebar, setFormatSidebar] = useState<HTMLDivElement | null>(
    null,
  );
  const slideClipboard = useRef<import("./editor-state").SlideClipboard>([]);
  useEffect(() => {
    slideClipboard.current = [];
  }, [userId]);
  const editor = useRef<SlideEditorHandle>(null);
  const themeEditor = useRef<SlideEditorHandle>(null);
  const leaving = useRef(false);
  const clientId = useRef(
    Math.random().toString(36).slice(2) + Date.now().toString(36),
  );
  const target = useRef({ target: "", draft: "" });
  const [armed, setArmed] = useState<Cursor | null>(null);
  const pinnedSelection = useRef(false);
  // Keep the shared preview index valid even when no thumbnail is selected locally.
  const [clearedItem, setClearedItem] = useState<string>();
  const [directions, setDirections] = useState<Direction[]>([]);
  const selectedTile = useRef<HTMLButtonElement>(null);
  const channel = useRef<ReturnType<typeof openSlidesChannel> | null>(null);
  const selectedService = useRef(serviceId);
  selectedService.current = serviceId;
  const [localEditor, setLocalEditor] = useState(false);
  const draftMode = localMode || (editing && localEditor);
  const putSlide = (path: string, body: unknown) =>
    request<RecordState>(path, session, "PUT", body);
  const { slides: drafts, setSlideEditing } = useSyncStatus();
  useEffect(() => {
    setSlideEditing(editing);
    return () => setSlideEditing(false);
  }, [editing, setSlideEditing]);
  useEffect(() => {
    const receive = (event: Event) => {
      const fresh = (event as CustomEvent<Room>).detail;
      if (selectedService.current === fresh.service.id) {
        setRoom((current) => applySnapshot(current, fresh));
        setSavedRoom(fresh);
      }
    };
    slideSyncEvents.addEventListener("sync", receive);
    return () => slideSyncEvents.removeEventListener("sync", receive);
  }, []);
  useEffect(() => {
    if (editing && localMode) setLocalEditor(true);
  }, [editing, localMode]);
  async function readLyrics(source: DeckItem) {
    if (
      !canReadSongs ||
      !source.songId ||
      !source.arrangementId ||
      source.kind !== "song" ||
      room?.service.archivedAt
    )
      throw new Error(tr("Songs access is required to edit lyrics."));
    const song = await loadSong(userId, source.songId, localMode);
    const part = song.arrangements.find((a) => a.id === source.arrangementId);
    if (
      !part?.chart ||
      (await parseSong(part.chart))().sourceHash !== source.sourceHash
    )
      throw Object.assign(
        new Error(
          tr("The chart changed. Reopen the editor before editing lyrics."),
        ),
        { status: 409 },
      );
    return { song, part };
  }
  async function saveLyrics(source: DeckItem, chart: string) {
    const { song, part } = await readLyrics(source);
    const projection = await parseSong(chart, part.musicalKey);
    const project = projectLyrics(new Map([[part.id, projection]]));
    if (!room)
      throw new Error(tr("Connection lost. Try again when connected."));
    const updated = projectSongItem(source, projection);
    if (chart !== part.chart) {
      await saveLibraryEdit(userId, song, part.id, { chart }, localMode);
      const before = {
        kind: "lyrics" as const,
        arrangement: part.id,
        key: part.musicalKey,
        chart: part.chart,
      };
      savedChange(userId, undefined, { ...before, chart }, before);
    }
    const update = (current: Room | null) =>
      current ? project(current) : current;
    setRoom(update);
    setSavedRoom(update);
    setEditingItem((current) =>
      current?.id === source.id
        ? projectSongItem(current, projection)
        : current,
    );
    return updated;
  }
  async function saveSlideChange(
    source: DeckItem,
    change: SlideChange,
  ): Promise<RecordState> {
    if (
      source.kind === "song" &&
      change.kind === "audio-actions" &&
      !canReadSongs
    )
      throw new Error(
        tr("Songs access is required to edit song slide actions."),
      );
    if (pairedEditor) {
      if (
        !remote ||
        remote.share.collaboration !== pairedEditor.channel ||
        remote.room.service.id !== pairedEditor.service ||
        source.id !== pairedEditor.item ||
        !canEditRemote
      )
        throw new Error(
          tr(
            "Could not edit this item on the host. Check the connection and try again.",
          ),
        );
      return pairedEditor.save(source, change);
    }
    if (!draftMode && connected) {
      try {
        return await writeChange(putSlide, serviceId, source.id, change);
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
    }
    if (room?.service.isTemplate)
      throw new Error(tr("Connection lost. Try again when connected."));
    const result = await offlinePresentations
      .edit(userId, serviceId, source, change)
      .catch((error) => {
        if (error instanceof SlideConflict)
          throw Object.assign(
            new Error(
              tr(
                "Another operator saved changes to this item. Your local edits are kept.",
              ),
            ),
            { status: 409 },
          );
        throw new Error(tr("Could not save changes on this device."));
      });
    setSavedRoom((current) =>
      current?.service.id === serviceId
        ? restoreSlideOrder(current, result.room)
        : result.room,
    );
    setLocalEditor(true);
    return { ...source.record, revision: change.revision };
  }
  const selectFirstOnEntry = useRef(
    !initial && !new URLSearchParams(location.search).has("item"),
  );

  useEffect(() => {
    if (!token) {
      setConnected(false);
      if (offline) setTransportLost(true);
      return;
    }
    setConnected(false);
    const connection = openSlidesChannel({
      subscription: {
        role: "controller",
        serviceId: serviceId || null,
        token,
        clientId: clientId.current,
      },
      status: setConnected,
      unreachable: () => setTransportLost(true),
      error: (message) => {
        setTransportLost(false);
        setError(message);
      },
      event: (event) => {
        if (event.type === "snapshot") {
          if ((event.room?.service.id ?? "") !== selectedService.current)
            return;
          if (event.themes) updateThemes(event.themes);
          setServices(event.services);
          setCatalogReady(true);
          setError("");
          setTransportLost(false);
          if (event.room && event.room.service.id !== excludedService.current) {
            const presentation = event.room;
            const plan = event.services.find(
              ({ id }) => id === presentation.service.id,
            );
            if (plan)
              void offlinePresentations
                .put(userId, plan, presentation)
                .then(() =>
                  setSavedRevision(
                    plan.id + ":" + presentation.service.revision,
                  ),
                )
                .catch(() => setSavedRevision(undefined));
          }
          if (event.room && selectFirstOnEntry.current) {
            selectFirstOnEntry.current = false;
            const selection = serviceEntry(event.room);
            setItemId(selection.itemId);
            setPreview(selection.preview);
          }
          setRoom((current) => applySnapshot(current, event.room));
        } else if (event.type === "presence") {
          setRoom((current) =>
            current?.service.id === event.serviceId
              ? { ...current, peers: event.peers }
              : current,
          );
        }
      },
    });
    channel.current = connection;
    connection.presence(target.current);
    return () => {
      connection.close();
      if (channel.current === connection) channel.current = null;
    };
  }, [token, userId, offline]);
  useEffect(() => {
    channel.current?.selectService(serviceId || null);
  }, [token, serviceId]);
  useEffect(() => {
    if (!localMode) return;
    let active = true;
    setCacheReady(false);
    void Promise.all([
      offlinePresentations.list(userId),
      serviceId ? offlinePresentations.get(userId, serviceId) : null,
      serviceId && canPlan
        ? cachedPlan(userId, serviceId).catch(() => undefined)
        : undefined,
      canPlan ? draftsForPlanner(userId).catch(() => []) : [],
    ])
      .then(async ([available, original, plan, drafts]) => {
        const list = new Map(available.map((s) => [s.id, s]));
        for (const d of drafts)
          if (!d.isTemplate && (isNewPlan(d) || list.has(d.id)))
            list.set(d.id, summary(d));
        const cached =
          plan &&
          !plan.isTemplate &&
          (original
            ? plan.revision >= original.service.revision
            : isNewPlan(plan))
            ? await localRoom(userId, plan, canReadSongs, original)
            : original && canReadSongs
              ? await withLocalLyrics(userId, original)
              : original;
        if (!active) return;
        setSavedServices([...list.values()]);
        setSavedRoom(cached);
        if (!cached) return;
        if (selectFirstOnEntry.current) {
          selectFirstOnEntry.current = false;
          const selection = serviceEntry(cached);
          setItemId(selection.itemId);
          setPreview(selection.preview);
        }
      })
      .catch(() => {
        if (!active) return;
        setSavedServices([]);
        setSavedRoom(null);
      })
      .finally(() => {
        if (active) setCacheReady(true);
      });
    return () => {
      active = false;
    };
  }, [localMode, userId, serviceId, canPlan, canReadSongs]);
  const cachedRevision = serverRoom?.service.revision;
  useEffect(() => {
    if (
      !canPlan ||
      !connected ||
      localMode ||
      !serviceId ||
      cachedRevision === undefined
    )
      return;
    const controller = new AbortController();
    void refreshPlan(userId, serviceId, controller.signal)
      .then((p) => rememberPlan(userId, p))
      .catch(() => {});
    return () => controller.abort();
  }, [canPlan, connected, localMode, serviceId, cachedRevision, userId]);
  const item = room?.items.find((i) => i.id === itemId) ?? room?.items[0];
  const { enabled: audioEnabled } = useAudioOptions();
  const [musicRequested, setMusicRequested] = useState(false);
  const [playingAtStart, setPlayingAtStart] = useState(false);
  const [audioOverrides, setAudioOverrides] = useState<Partial<AudioRole>>({});
  const sharedSession = hosting || !!remote;
  const screen = outputs.find((o) => o.id === outputId);
  const role: AudioRole =
    screen?.kind === "confidence"
      ? { presentation: false, music: false }
      : sharedSession
        ? sharingAudioRole(hosting, playingAtStart, audioOverrides)
        : {
            presentation: screen?.kind === "audience" && !screen.muted,
            music: audioEnabled,
          };
  const sharingChanged = useCallback(
    (sharing: boolean) => {
      // Preserve the mounted player on the very first shared render.
      setPlayingAtStart(sharing && !!musicControl.current?.isActive());
      onHosting(sharing);
    },
    [onHosting],
  );
  function setRole(field: keyof AudioRole, enabled: boolean) {
    if (field === "music") musicControl.current?.enable(enabled);
    setAudioOverrides((prev) => ({ ...prev, [field]: enabled }));
  }
  useEffect(() => {
    if (!sharedSession) setAudioOverrides({});
  }, [sharedSession]);

  const audioRoom =
    !controlling &&
    (audioEnabled || hosting) &&
    room?.service.id === serviceId &&
    !room.service.isTemplate &&
    !room.service.archivedAt &&
    (!themes || hosting)
      ? room
      : null;
  const live =
    remote?.frame.live ??
    (localFrame?.serviceId === serviceId &&
    !(
      initial?.frame &&
      initial.frame.live === localFrame.output &&
      room &&
      !matchesFrame(initial.frame, room)
    )
      ? localFrame.output
      : emptyOutput);
  const chartsControl = remote
    ? !!remote.frame.chartsControl
    : hosting && followingCharts;
  const trackAdvance = useTrackAdvance(
    userId,
    remote ? null : room,
    desk,
    remoteDesk,
    !canPresent || chartsControl || !!remote || !!room?.service.archivedAt,
    live,
    (item, slideId) => void take(undefined, { item, slideId }, "controller"),
  );
  const timedItems = remote ? remote.frame.timedSongs : trackAdvance.settings;
  const timedItem =
    Array.isArray(timedItems) && timedItems.find((s) => s?.itemId === item?.id);
  const videoId =
    !live.blank && live.media?.kind === "video" ? live.timing?.id : undefined;
  const slides = item?.slides ?? [];
  const itemLoop = item ? loopRange(item) : undefined;
  const chosen =
    clearedItem === item?.id
      ? undefined
      : slides[Math.min(preview, slides.length - 1)];
  function browse(id: string, index: number) {
    setClearedItem(undefined);
    pinnedSelection.current = false;
    if (remote) setRemoteCursor({ itemId: id, preview: index });
    else {
      setItemId(id);
      setPreview(index);
    }
  }
  function selectPreview(id: string, index: number) {
    browse(id, index);
    pinnedSelection.current = true;
  }
  // A controller owns its preview. Only follow a live cue from the item
  // we were watching, never the presenter's sidebar or thumbnail selection.
  const previousLive = useRef<{
    session: string;
    itemId: string;
    slideId: string | null;
  }>(null);
  useLayoutEffect(() => {
    const session = (remote ? "remote:" : "local:") + room?.service.id;
    const prior = previousLive.current;
    const joining = prior?.session !== session;
    if (!remote && remoteCursor) setRemoteCursor(null);
    const id = live.itemId || (joining ? "" : prior.itemId);
    previousLive.current = { session, itemId: id, slideId: live.slideId };
    if (!room || editing) return;
    const target = room.items.find((i) => i.id === live.itemId);
    const index = target?.slides.findIndex((s) => s.id === live.slideId) ?? -1;
    if (joining || prior.itemId !== id || prior.slideId !== live.slideId)
      setArmed(null);
    if (joining) {
      pinnedSelection.current = false;
      setClearedItem(undefined);
    }
    if (joining && remote) {
      setRemoteCursor(
        target
          ? { itemId: target.id, preview: Math.max(index, 0) }
          : { itemId: remote.frame.itemId, preview: remote.frame.preview },
      );
    } else if (
      !joining &&
      target &&
      index >= 0 &&
      !pinnedSelection.current &&
      prior.itemId === item?.id &&
      prior.itemId !== id
    ) {
      browse(target.id, index);
    }
  }, [controlling, room?.service.id, live.itemId, live.slideId]);
  const [controlKey] = useState(outputControlKey);
  const cursor =
    room && item && !editing && !settings && !themes && !planDialog && !busy
      ? liveCursor(
          room.items,
          live,
          armed ?? { itemId: item.id, slideId: null, armed: null },
        )
      : null;
  // Existing projector windows on the original machine follow the new host.
  // Leave the cursor empty so their keyboard input goes through the session.
  const outputServiceId = remote?.room.service.id ?? serviceId;
  useScreenPublisher(outputServiceId, controlKey, remote?.share);
  const publishLocalOutput = useLocalOutputs(
    outputServiceId,
    !!outputServiceId &&
      (controlling || canPresent) &&
      room?.service.id === outputServiceId,
    live,
    {
      outputs,
      shared: hosting,
      outputThemes: room?.outputThemes,
      key: controlKey,
      controller: clientId.current,
      cursor: controlling ? null : cursor,
      follow(output, nextCursor) {
        if (controlling) return;
        const target = room?.items.find(({ id }) => id === nextCursor.itemId);
        if (!target) return;
        setArmed(nextCursor.armed ? nextCursor : null);
        if (
          nextCursor.armed &&
          !pinnedSelection.current &&
          (item?.id === live.itemId || item?.id === armed?.itemId)
        ) {
          browse(
            target.id,
            Math.max(
              0,
              target.slides.findIndex((s) => s.id === nextCursor.slideId),
            ),
          );
        }
        setLocalFrame({ serviceId, output });
      },
    },
  );
  useEffect(() => {
    selectedTile.current?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block: "nearest",
      inline: "nearest",
    });
  }, [item?.id, chosen?.id, editing]);
  // On reload the controller route restores the service, but normally opens in presentation mode.
  const timingReturn = useRef(
    history.state?.timingEditor?.itemId as string | undefined,
  );
  useEffect(() => {
    if (
      !timingReturn.current ||
      background ||
      !connected ||
      remote ||
      room?.service.id !== serviceId
    )
      return;
    const target = room.items.find((i) => i.id === timingReturn.current);
    timingReturn.current = undefined;
    if (
      !target ||
      !canReadSongs ||
      history.state?.timingEditor?.arrangementId !== target.arrangementId
    )
      return;
    setItemId(target.id);
    setLocalEditor(false);
    setInitialEditorSlide(target.slides[preview]?.id);
    setEditingItem(structuredClone(target));
    setEditing(true);
  }, [background, connected, room, serviceId, remote, canReadSongs]);
  const selectedStyle = item?.style ?? defaultStyle;
  const controllerPath = serviceId
    ? "/slides/services/" + serviceId
    : "/slides";
  const controllerSelection = {
    item: item?.id,
    slide: Math.max(0, Math.min(preview, Math.max(0, slides.length - 1))),
  };
  useEffect(() => {
    if (
      background ||
      controlling ||
      themes ||
      settings ||
      globalSettingsApp(location.pathname)
    )
      return;
    // Do not rewrite the bookmark until its subscribed room has arrived.
    if (serviceId && (!room || room.service.id !== serviceId)) return;
    if (!history.state?.timingEditor)
      writeRoute(controllerPath, controllerSelection);
  }, [
    background,
    controllerPath,
    serviceId,
    room?.service.id,
    item?.id,
    preview,
    slides.length,
    settings,
    themes,
  ]);
  useLayoutEffect(() => {
    if (!themes) return;
    returnToItem.current = themeReturn;
    if (history.state?.slidesThemeManager || !isThemeRoute(location.pathname))
      return;
    // A bookmark needs a controller entry under the theme manager for Back.
    const themeId = location.pathname.split("/")[3];
    writeRoute(controllerPath, {
      item: themeReturn?.itemId,
      slide: themeReturn?.slide,
    });
    writeThemeRoute(themeId, themeReturn, "push");
  }, [themes, themeReturn, controllerPath]);

  async function openThemes() {
    if (isThemeRoute(location.pathname)) return;
    const activeItem =
      editing && editingItem
        ? (room?.items.find(({ id }) => id === editingItem.id) ?? editingItem)
        : item;
    const selectedTheme =
      activeItem && themeCatalog
        ? itemThemeId(
            activeItem.theme,
            themeCatalog,
            activeItem.serviceDefaultThemeId,
          )
        : "custom";
    const themeId =
      selectedTheme === "custom"
        ? activeItem?.serviceDefaultThemeId
        : selectedTheme;
    const context: ThemeReturn | null = serviceId
      ? {
          serviceId,
          itemId: activeItem?.id ?? "",
          slide: controllerSelection.slide,
          ...(!editing ? { view: "controller" as const } : {}),
        }
      : null;
    if (!(await leaveDraft()) || isThemeRoute(location.pathname)) return;
    if (!remote) writeRoute(controllerPath, controllerSelection);
    writeThemeRoute(themeId, context, "push");
  }

  const themeWasOpen = useRef(themes);
  useLayoutEffect(() => {
    const wasOpen = themeWasOpen.current;
    themeWasOpen.current = themes;
    if (themes || !wasOpen) return;
    const focus = () =>
      requestAnimationFrame(() =>
        themesTrigger.current?.focus({ preventScroll: true }),
      );
    const context = returnToItem.current;
    returnToItem.current = null;
    if (!context) {
      const frame = focus();
      return () => cancelAnimationFrame(frame);
    }
    function restore(latest: Room | null, context: ThemeReturn) {
      const restored = themeReturnItem(latest, context);
      if (restored) {
        setItemId(restored.id);
        setPreview(context.slide);
        if (context.view !== "controller") {
          setLocalEditor(false);
          setInitialEditorSlide(restored.slides[context.slide]?.id);
          setEditingItem(structuredClone(restored));
          setEditing(true);
          setEditorPresence("");
        }
      } else if (context.view !== "controller") {
        setError(
          tr("The previous service item is no longer available for editing."),
        );
      }
    }
    if (context.view === "controller") {
      restore(room, context);
      const frame = focus();
      return () => cancelAnimationFrame(frame);
    }
    const controller = new AbortController();
    let frame = 0;
    setBusy(true);
    void request<Room>(
      `/services/${context.serviceId}`,
      session,
      "GET",
      undefined,
      controller.signal,
    )
      .then((latest) => {
        if (controller.signal.aborted) return;
        setRoom((current) => applySnapshot(current, latest));
        restore(latest, context);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setError((error as Error).message);
        restore(room, context);
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setBusy(false);
        frame = focus();
      });
    return () => {
      controller.abort();
      setBusy(false);
      cancelAnimationFrame(frame);
    };
  }, [themes]);
  async function chooseService(id: string) {
    if (id === serviceId) {
      setSidebarItems(true);
      return;
    }
    if (
      hosting &&
      !(await confirm(
        tr(
          "Switch services and stop sharing this presentation? Connected devices will be disconnected.",
        ),
      ))
    )
      return;
    if (!(await leaveDraft())) return;
    setSidebarItems(true);
    setDirections([]);
    setLocalFrame(null);
    setSavedRoom(null);
    setCacheReady(false);
    setArmed(null);
    selectedService.current = id;
    selectFirstOnEntry.current = true;
    setConnected(false);
    setRoom(null);
    setServiceId(id);
    setItemId("");
    setPreview(0);
    setError("");
    writeRoute(`/slides/services/${id}`);
  }

  target.current = {
    target:
      editing && editingItem
        ? tr("Editing {v0}", { v0: editingItem.title })
        : item
          ? tr("Viewing {v0}", { v0: item.title })
          : tr("Choosing service"),
    draft: editing ? editorPresence : "",
  };
  useEffect(() => {
    channel.current?.presence(target.current);
  }, [target.current.target, target.current.draft, session, serviceId]);
  async function leaveDraft() {
    if (!(await outputEditor.flush())) return false;
    if (themes) return (await themeEditor.current?.flush()) !== false;
    if (!editing) return true;
    if (leaving.current) return false;
    leaving.current = true;
    setBusy(true);
    try {
      const ok = await editor.current?.flush();
      if (!ok) return false;
      setEditing(false);
      setEditingItem(null);
      setPairedEditor(null);
      setEditorPresence("");
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      leaving.current = false;
      setBusy(false);
    }
  }
  useImperativeHandle(leaveGuard, () => ({
    beforeLeave: leaveDraft,
    protectHistory: themes,
    hasChanges: () =>
      outputEditor.hasChanges() ||
      ((themes ? themeEditor : editor).current?.hasChanges() ?? false),
  }));
  async function changePlan(
    id: string,
    path: string,
    method: string,
    data: unknown,
    before?: () => Promise<boolean>,
  ) {
    if (!connected)
      throw new Error(tr("Connection lost. Try again when connected."));
    setBusy(true);
    setError("");
    try {
      if (before && !(await before()))
        throw new Error(
          tr("Finish saving slide edits before changing the service."),
        );
      const next = await request<Room>(
        `/services/${id}/${path}`,
        session,
        method,
        data,
      );
      setRoom((current) =>
        current?.service.id === id ? applySnapshot(current, next) : current,
      );
      return next;
    } finally {
      setBusy(false);
    }
  }
  async function acknowledgeChartChange() {
    if (
      !item ||
      !room ||
      !session ||
      busy ||
      acknowledgingWarning ||
      !connected
    )
      return;
    const id = room.service.id;
    setAcknowledgingWarning(true);
    setError("");
    try {
      await request<RecordState>(
        `/services/${id}/items/${item.id}`,
        session,
        "PUT",
        {
          revision: item.record.revision,
          sourceHash: item.sourceHash,
          data: payload(item, initialFrame(item).document),
        },
      );
      await reloadPlan(id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAcknowledgingWarning(false);
    }
  }
  async function reloadPlan(id: string) {
    const next = await request<Room>(`/services/${id}`, session);
    setRoom((current) =>
      current?.service.id === id ? applySnapshot(current, next) : current,
    );
    return next.service.revision;
  }
  async function openAdd() {
    if (
      !room ||
      !(canPlan || remotePlanner) ||
      busy ||
      room.service.archivedAt ||
      !(await leaveDraft())
    )
      return;
    const { id, revision } = room.service;
    setBusy(true);
    setError("");
    try {
      const cachedSongs = (remote ? offline : localMode)
        ? await slidePlanSongs(userId, canReadSongs)
        : undefined;
      if (
        remote
          ? activeLink.current?.room.service.id !== id
          : selectedService.current !== id
      )
        return;
      setAdding({ id, revision, cachedSongs, planner: remotePlanner });
      setPlanDialog(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function openEditPlanItem(itemId: string) {
    if (!room || !(canPlan || remotePlanner) || busy || !(await leaveDraft()))
      return;
    const { id, revision } = room.service;
    setError("");
    try {
      const value = await submitPlanChange({
        action: "read",
        itemId,
        revision,
      });
      if (!value || typeof value === "string")
        throw new Error(tr("Service item no longer exists."));
      const cachedSongs = (remote ? offline : localMode)
        ? await slidePlanSongs(userId, canReadSongs)
        : undefined;
      if (
        remote
          ? activeLink.current?.share !== remote.share
          : selectedService.current !== id
      )
        return;
      setAdding({ id, revision, value, planner: remotePlanner, cachedSongs });
      setPlanDialog(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function checkDialog(dialog: { id: string; planner?: typeof remotePlanner }) {
    if (
      dialog.planner
        ? dialog.planner !== remotePlanner ||
          dialog.id !== remote?.room.service.id
        : !canPlan || dialog.id !== serviceId
    )
      throw new Error(tr("Service item list changed."));
  }
  async function savePlanItem(value: ServiceItemInput, revision: number) {
    if (!adding) return;
    checkDialog(adding);
    const added = await submitPlanChange(
      adding.value
        ? { action: "edit", itemId: adding.value.id, item: value, revision }
        : { item: value, revision },
    );
    if (typeof added === "string") browse(added, 0);
    setAdding(null);
    setPlanDialog(false);
  }
  async function submitPlanChange(change: PlanMutation) {
    if (!room || busy || room.service.archivedAt)
      throw new Error(tr("Service item list changed."));
    const service = room.service.id;
    setBusy(true);
    setError("");
    try {
      if (remotePlanner)
        return await remotePlan(remotePlanner, service, change);
      if (!canPlan || service !== serviceId)
        throw new Error(tr("Service item list changed."));
      const before = room.items.map((i) => i.id);
      if ("action" in change) {
        const { action, itemId, revision } = change;
        if (!before.includes(itemId))
          throw new Error(tr("Service item no longer exists."));
        const path = "/services/" + service;
        if (action === "read") {
          const plan = localMode
            ? await cachedPlan(userId, service)
            : await api<ServiceDetail>(path);
          if (plan?.revision !== revision)
            throw new Error(tr("Service item list changed."));
          return plan.items.find((entry) => entry.id === itemId);
        }
        const duplicate = action === "duplicate";
        const method = duplicate
          ? "POST"
          : action === "delete"
            ? "DELETE"
            : "PUT";
        const suffix = "/" + itemId + (duplicate ? "/duplicate" : "");
        const data =
          action === "edit" ? { revision, item: change.item } : { revision };
        if (localMode) {
          const plan = await editPlan(
            userId,
            service,
            path + "/items" + suffix,
            method,
            data,
          );
          await previewPlan(plan, duplicate ? itemId : undefined);
        } else if (action === "edit") {
          await api<ServiceDetail>(path + "/items" + suffix, "PUT", data);
          try {
            await reloadPlan(service);
          } catch (e) {
            setError((e as Error).message);
          }
        } else {
          await changePlan(service, "plan-items" + suffix, method, data);
        }
        return;
      }
      if ("item" in change) {
        if (!localMode) {
          const next = await changePlan(service, "plan-items", "POST", change);
          return next.items.find((i) => !before.includes(i.id))?.id;
        }
        if (room.service.isTemplate)
          throw new Error(tr("Service item list changed."));
        const plan = await editPlan(
          userId,
          service,
          "/services/" + service + "/items",
          "POST",
          change,
        );
        await previewPlan(plan);
        return plan.items.at(-1)?.id;
      }
      const { itemIds, revision } = change;
      if (localMode) {
        const plan = await saveOrder(userId, service, revision, itemIds);
        setSavedRoom((current) =>
          current?.service.id === service
            ? {
                ...current,
                service: { ...current.service, revision: plan.revision },
                items: projectItems(current.items, plan),
              }
            : current,
        );
      } else {
        setRoom((current) =>
          current?.service.id === service
            ? {
                ...current,
                items: itemIds
                  .map((id) => current.items.find((i) => i.id === id)!)
                  .filter(Boolean),
              }
            : current,
        );
        try {
          await changePlan(service, "plan-order", "PUT", change);
        } catch (e) {
          await reloadPlan(service).catch(() => {});
          throw e;
        }
      }
      savedChange(
        userId,
        service,
        { kind: "order", ids: itemIds },
        { kind: "order", ids: before },
      );
    } finally {
      setBusy(false);
    }
  }
  // A failed preview must not cause an already queued mutation to be resubmitted.
  async function previewPlan(plan: ServiceDetail, duplicate?: string) {
    try {
      const source = room?.items.find((i) => i.id === duplicate);
      const copy = source
        ? plan.items[plan.items.findIndex((i) => i.id === duplicate) + 1]
        : undefined;
      let existing = room;
      if (existing && source && copy) {
        const record = source.arrangementId
          ? source.record
          : {
              ...source.record,
              key: "item:" + copy.id,
              revision: source.record.revision ? 1 : 0,
            };
        existing = {
          ...existing,
          items: [
            ...existing.items,
            {
              ...source,
              id: copy.id,
              record,
              audioRevision: source.audioRevision ? 1 : 0,
              outputThemeRevision: source.outputThemeRevision ? 1 : 0,
            },
          ],
        };
      }
      const next = await localRoom(userId, plan, canReadSongs, existing);
      if (selectedService.current === plan.id) setSavedRoom(next);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function duplicateItem(itemId: string) {
    if (!room || !(canPlan || remotePlanner) || busy || room.service.archivedAt)
      return;
    try {
      if (editor.current && !(await editor.current.flush())) return;
      await submitPlanChange({
        action: "duplicate",
        itemId,
        revision: room.service.revision,
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function openDelete(itemId: string) {
    const target = room?.items.find((entry) => entry.id === itemId);
    if (
      !room ||
      !target ||
      !(canPlan || remotePlanner) ||
      busy ||
      room.service.archivedAt
    )
      return;
    setDeleteError("");
    setDeleting({
      id: room.service.id,
      itemId,
      title: target.title,
      revision: room.service.revision,
      planner: remotePlanner,
    });
    setPlanDialog(true);
  }
  async function deleteItem() {
    if (!deleting || !room) return;
    setDeleteError("");
    try {
      checkDialog(deleting);
      if (editor.current && !(await editor.current.flush())) return;
      const { itemId, revision } = deleting;
      const index = room.items.findIndex((i) => i.id === itemId);
      const neighbor = room.items[index + 1] ?? room.items[index - 1];
      await submitPlanChange({ action: "delete", itemId, revision });
      if (editingItem?.id === itemId) {
        setEditing(false);
        setEditingItem(null);
        setPairedEditor(null);
        setEditorPresence("");
      }
      if (item?.id === itemId) browse(neighbor?.id ?? "", 0);
      setDeleting(null);
      setPlanDialog(false);
    } catch (e) {
      setDeleteError((e as Error).message);
    }
  }
  const presentationItems = room?.items;
  const outputThemes = room?.outputThemes;
  const screenFrame = useMemo(
    () =>
      screen?.kind === "audience"
        ? audienceFrame(
            live,
            screen,
            screen.themeId ? outputThemes?.[screen.themeId] : undefined,
          )
        : live,
    [live, screen, outputThemes],
  );
  const presentationResources = useMemo(
    () => [
      ...(remote && presentationItems?.length
        ? priorityResources(
            presentationItems,
            live.itemId || item?.id,
            live.slideId,
          )
        : []),
      ...outputThemeResources(
        outputs,
        outputThemes,
        presentationItems,
        live.outputWatermarks,
      ),
      ...slideResources(presentationItems ?? []),
    ],
    [
      presentationItems,
      outputs,
      outputThemes,
      live.outputWatermarks,
      !!remote,
      remote ? live.slideId : null,
      remote ? live.itemId || item?.id : null,
    ],
  );
  const firstItem = room?.items.find((entry) => entry.slides.length > 0);
  const firstSlide = firstItem?.slides[0];
  const firstPresentationFrame =
    firstItem && firstSlide
      ? { style: firstItem.style, media: firstSlide.media }
      : undefined;
  const hasLiveFrame = !!live.itemId && !!live.slideId;
  const presenting = canPresent && hasLiveFrame && !live.blank && !editing;
  useEffect(() => {
    if (!presenting) return;
    const owner = {};
    setPerforming(owner, true);
    return () => setPerforming(owner, false);
  }, [presenting]);
  const preparation = usePresentationMedia(
    presentationResources,
    hasLiveFrame ? screenFrame : firstPresentationFrame,
    item?.style,
    controlling || localMode,
    manuallyCleared,
    downloadCancelled,
    remote?.share,
    remote ? serviceCovers(room?.items ?? []) : undefined,
    undefined,
    hosting && !remote,
    hosting && !remote ? sources : undefined,
  );
  const displayed = useReadyOutput(
    screenFrame,
    (screen?.kind === "confidence" && !screenFrame.media) ||
      preparation.frameReady,
    controlling ? "lan:" + (outputId ?? "controller") : serviceId,
  );
  const roomLoading =
    !!serviceId && !room && !error && (!localMode || !cacheReady);
  const canOpenOutputs =
    !!room &&
    (controlling || room.service.id === serviceId) &&
    preparation.frameReady;
  const [previewService, setPreviewService] = useState("");
  useEffect(() => {
    if (canOpenOutputs) setPreviewService(serviceId);
  }, [canOpenOutputs, serviceId]);
  const showOutputs =
    canOpenOutputs ||
    (room?.service.id === serviceId && previewService === serviceId);
  const audioDownloads = useSlideDownloads(
    userId,
    audioRoom?.service.id,
    audioRoom?.items ?? [],
    item,
    localMode,
  );
  const preparedMusic = useMusicPreparation(
    userId,
    audioRoom?.items,
    audioDownloads,
    remote,
    role.music && sharedSession,
    musicRequested,
    remote ? offline : localMode,
    hosting && !remote ? sources : undefined,
  );
  const receivedMusic = preparedMusic.playback;
  const playbackRoom =
    screen?.kind === "confidence"
      ? null
      : remote
        ? role.music && receivedMusic
          ? room
          : null
        : audioEnabled || role.music
          ? audioRoom
          : null;
  const playbackContext =
    remote || (preparedMusic.viaPeers && receivedMusic)
      ? {
          ...audioDownloads.context,
          offline: true,
          catalog: receivedMusic,
          sessionPads: receivedMusic,
          available: preparedMusic.available,
        }
      : audioDownloads.context;
  async function changeSlideDownload(clear: boolean, signal: AbortSignal) {
    if (!room) return;
    const id = room.service.id;
    if (clear) {
      excludedService.current = id;
      try {
        if (!(await offlinePresentations.clear(userId, id)))
          throw new Error(
            tr(
              "Reconnect to sync pending changes before clearing this service.",
            ),
          );
        setSavedRevision(undefined);
        setSavedServices((list) => list.filter((service) => service.id !== id));
        setClearedId(id);
      } catch (error) {
        excludedService.current = null;
        throw error;
      }
    } else {
      const plan = liveServices.find((service) => service.id === id);
      if (!plan)
        throw new Error(
          tr(
            "Could not download this service. Check your connection and access.",
          ),
        );
      await offlinePresentations.put(userId, plan, baseRoom ?? room);
      signal.throwIfAborted();
      if (audioDownloads.context.catalog)
        await offlinePresentations.saveAudio(
          userId,
          id,
          audioDownloads.context.catalog,
        );
      excludedService.current = null;
      setClearedId(undefined);
      signal.throwIfAborted();
      setDownloadCancelled(false);
      setSavedRevision(id + ":" + room.service.revision);
      preparation.restart();
    }
  }
  const storedRoom =
    !!room &&
    !room.service.isTemplate &&
    (localMode
      ? !!savedRoom && savedRoom.service.id === room.service.id
      : savedRevision === room.service.id + ":" + room.service.revision);
  const downloaded =
    storedRoom && !localMode && preparation.stored === preparation.total;
  useEffect(() => {
    if (downloaded) offlineChanged();
  }, [downloaded, savedRevision]);
  const contentProgress = manuallyCleared
    ? 0
    : (Number(storedRoom) + preparation.stored + preparation.partial) /
      (1 + preparation.total);
  const connectionLabel = !serviceId
    ? tr("Choose a service")
    : connected
      ? tr("Connected")
      : canPresent
        ? tr("Presenting on this device")
        : tr("Reconnecting - Live controls paused");
  const activeLink = useRef(remote);
  activeLink.current = remote;
  async function edit() {
    if (!item) return;
    setError("");
    if (remote) {
      if (!canEditRemote || !remote.share.collaboration || busy) return;
      const link = remoteEditor(
        remote.share.collaboration,
        remote.room.service.id,
        item.id,
      );
      setBusy(true);
      try {
        const current = await link.open();
        if (
          activeLink.current?.share !== remote.share ||
          activeLink.current.room.service.id !== link.service
        )
          return;
        setPairedEditor(link);
        setEditingItem(current);
      } catch (error) {
        setError((error as Error).message);
        return;
      } finally {
        setBusy(false);
      }
    } else {
      setPairedEditor(null);
      setEditingItem(structuredClone(item));
    }
    setInitialEditorSlide(chosen?.id);
    setLocalEditor(!!remote || localMode);
    setEditing(true);
    setEditorPresence("");
  }
  async function take(
    blank?: boolean,
    selection?: { item: DeckItem; slideId: string },
    origin: "manual" | "controller" | "charts" = "manual",
  ) {
    if (
      !room ||
      !canPresent ||
      (blank === undefined && (!selection || (editing && origin === "manual")))
    )
      return false;
    if (remote) {
      if (selection)
        sendRemote({
          itemId: selection.item.id,
          slideId: selection.slideId,
          take: true,
        });
      else sendRemote(blank ? "blank" : "restore");
      return true;
    }
    const next = localCue(
      room,
      live,
      blank !== undefined
        ? { blank, itemId: item?.id }
        : { itemId: selection!.item.id, slideId: selection!.slideId },
      undefined,
      hosting,
    );
    if (!next) return false;
    if (origin === "charts") next.fromCharts = true;
    publishLocalOutput(
      next,
      selection && blank === undefined
        ? {
            itemId: selection.item.id,
            slideId: selection.slideId,
            armed: null,
          }
        : cursor,
    );
    setLocalFrame({ serviceId, output: next });
    return true;
  }
  async function runAutomation(reason: AutomationReason) {
    if (remote && !remote.presenter && reason !== "exit-loop") {
      setRemote((prev) => continueTimeline(prev, reason, live));
      return;
    }
    if (remote?.presenter) {
      setRemote((prev) =>
        prev?.frame.live === live ? advanceShared(prev, reason) : prev,
      );
      return;
    }
    if (remote) {
      if (reason === "exit-loop") sendRemote("exit-loop");
      return;
    }
    if (!room || !canPresent || room.service.id !== serviceId) return;
    const target = automationTarget(room, live, reason);
    if (!target) return;
    const output = localCue(
      room,
      live,
      target,
      reason === "timer" ? live.automation?.at : undefined,
      hosting,
    );
    if (!output) return;
    if ("slideId" in target) {
      publishLocalOutput(output, { ...target, armed: null });
    } else publishLocalOutput(output, cursor);
    setLocalFrame({ serviceId, output });
  }
  const runAutomationRef = useRef(runAutomation);
  runAutomationRef.current = runAutomation;
  const localDeadline =
    (remote?.presenter ||
      (remote?.frame.paused && !remote.share.active) ||
      (!controlling && canPresent && room?.service.id === serviceId)) &&
    !live.blank
      ? live.automation?.at
      : undefined;
  useEffect(() => {
    if (localDeadline === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const at = localDeadline;
    function schedule() {
      timer = setTimeout(
        () => {
          if (Date.now() < at) schedule();
          else void runAutomationRef.current("timer");
        },
        Math.max(0, Math.min(at - Date.now(), 2147483647)),
      );
    }
    schedule();
    return () => clearTimeout(timer);
  }, [localDeadline, live.itemId, live.slideId, serviceId]);
  const previewVideoEnded = useAudienceVideoRelay(
    serviceId,
    controlKey,
    (startedAt) => {
      if (!live.blank && live.automation?.videoStartedAt === startedAt)
        void runAutomation("video");
    },
    remote?.presenter,
  );
  const dispatchKey = useRef<(key: PresentationKey) => void>(() => {});
  dispatchKey.current = (key) => {
    if (
      editing ||
      settings ||
      themes ||
      planDialog ||
      !canPresent ||
      !item ||
      busy
    )
      return;
    if (key === 1 || key === -1) {
      navigate(key);
      return;
    }
    setArmed(null);
    setDirections([]);
    if (key === "black" && !live.blank) void take(true);
    if (key === "exit-loop" && !live.blank && live.automation?.loop)
      void runAutomation("exit-loop");
  };
  const controlPaused = !!(
    editing ||
    settings ||
    themes ||
    planDialog ||
    busy ||
    !item ||
    !canPresent
  );
  const keys = useMemo(
    () => loopKeys((key) => dispatchKey.current(key)),
    [serviceId],
  );
  useEffect(() => () => keys.cancel(), [keys]);
  const looping = !live.blank && !!live.automation?.loop;
  useOutputNavigation(outputServiceId, controlKey, (key) =>
    keys.handle(key, looping),
  );
  function navigate(direction: Direction) {
    if (
      editing ||
      settings ||
      themes ||
      planDialog ||
      !room ||
      !item ||
      !canPresent ||
      busy ||
      room.service.isTemplate
    )
      return;
    setDirections((current) => [...current, direction]);
  }
  useEffect(() => {
    if (!directions.length) return;
    if (
      editing ||
      settings ||
      themes ||
      planDialog ||
      !room ||
      !item ||
      !canPresent ||
      (!remote && room.service.id !== serviceId)
    ) {
      setDirections([]);
      return;
    }
    if (busy) return;
    const direction = directions[0];
    setDirections((current) => current.slice(1));
    if (!cursor) return;
    const next = moveSlide(room.items, cursor, direction);
    if (!next) return;
    const nextItem = room.items.find((i) => i.id === next.itemId)!;
    setArmed(
      next.armed
        ? { itemId: next.itemId, slideId: next.slideId, armed: next.armed }
        : null,
    );
    if (next.armed && !pinnedSelection.current && item.id === cursor.itemId) {
      browse(
        next.itemId,
        Math.max(
          0,
          nextItem.slides.findIndex((s) => s.id === next.slideId),
        ),
      );
    }
    if (next.show && next.slideId)
      void take(undefined, { item: nextItem, slideId: next.slideId }).then(
        (ok) => {
          if (!ok) {
            setDirections([]);
            setArmed({
              itemId: next.itemId,
              slideId: next.slideId,
              armed: direction,
            });
          }
        },
      );
  }, [
    directions,
    editing,
    settings,
    themes,
    planDialog,
    session,
    room,
    item,
    cursor,
    canPresent,
    localMode,
    live,
    busy,
    serviceId,
  ]);
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (!location.pathname.startsWith("/slides")) return;
      const element = event.target instanceof HTMLElement ? event.target : null;
      const seek = element?.matches(".charts-playback-bar input[type=range]");
      const typing =
        !!element?.closest(
          "dialog, textarea, select, [role=textbox], .sidebar-item-menu",
        ) ||
        (!!element?.matches("input") && !seek) ||
        !!element?.isContentEditable;
      const blocked =
        editing ||
        settings ||
        themes ||
        planDialog ||
        !!document.querySelector(
          'dialog[open], [popover]:popover-open, .local-devices-screen[data-open="true"]',
        );
      const command = presentationKey(
        event,
        blocked || !!globalSettingsApp(location.pathname),
        typing,
      );
      if (
        !command ||
        !canPresent ||
        !item ||
        busy ||
        (command === "exit-loop" && !looping)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      keys.handle(command, looping);
    }
    // Presentation keys belong to the controller even when a sidebar row has focus.
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [
    canPresent,
    item,
    busy,
    editing,
    settings,
    themes,
    planDialog,
    keys,
    looping,
  ]);
  if (!session && !offline)
    return (
      <div
        className="slides-app"
        data-appearance={appearance}
        onDragOver={rejectUnhandledFiles}
        onDrop={rejectUnhandledFiles}
      >
        <p className="content">{tr("Please sign in again to continue.")}</p>
        <button
          onClick={() => {
            sessionStorage.removeItem("church.slides.session");
            location.reload();
          }}
        >
          {tr("Sign in")}
        </button>
      </div>
    );
  return (
    <div
      className="slides-app slides-console"
      onDragOver={rejectUnhandledFiles}
      onDrop={rejectUnhandledFiles}
      data-appearance={appearance}
      data-custom-accent={accent ? "true" : undefined}
      style={accentStyle(accent)}
    >
      <div
        className="slides-controller"
        inert={settings || themes}
        aria-hidden={settings || themes}
      >
        <header className="slides-header">
          <AppBrand app="slides" />

          <span className="toolbar-service-title">
            {remote?.room.service.title ??
              services.find((s) => s.id === serviceId)?.title}
          </span>
          <AccountToolbar
            beforeLeave={leaveDraft}
            beforeApps={
              <>
                {platform.localSlides && (
                  <LocalControl
                    sources={sources}
                    role={sharedSession ? role : undefined}
                    setRole={setRole}
                    onMusicRequested={setMusicRequested}
                    music={preparedMusic.music}
                    audioProgress={preparedMusic.progress}
                    cacheOnly={localMode || !!remote}
                    onRemoteDesk={setRemoteDesk}
                    onChartsControl={setFollowingCharts}
                    desk={desk}
                    restart={restart}
                    outputId={assignedOutputId}
                    savePlan={
                      !controlPaused &&
                      canPlan &&
                      room &&
                      !room.service.isTemplate &&
                      !room.service.archivedAt &&
                      (localMode ? cacheReady && storedRoom : connected)
                        ? submitPlanChange
                        : undefined
                    }
                    saveEdit={
                      !editing &&
                      !busy &&
                      !themes &&
                      !planDialog &&
                      hasAppGrant(currentUser, "slides") &&
                      !drafts.syncing &&
                      (localMode
                        ? cacheReady && savedRoom?.service.id === serviceId
                        : connected && !drafts.blocked(serviceId))
                        ? saveSlideChange
                        : undefined
                    }
                    onSession={onSession}
                    onHosting={sharingChanged}
                    bridge={platform.localSlides}
                    displayName={accountDisplayName(currentUser!)}
                    userId={userId}
                    autoJoin={
                      !selectedServiceId &&
                      !themes &&
                      !settings &&
                      (!offline || platform.host !== "web")
                    }
                    key={"lan:" + selectedServiceId}
                    check={preparation.check}
                    status={
                      preparation.verificationStalled
                        ? "attention"
                        : readiness({
                            partial:
                              preparation.verificationPartial ??
                              preparation.partial,
                            total: preparation.total,
                            stored: preparation.verified ?? preparation.stored,
                            done: Math.min(
                              preparation.checked ?? preparation.done,
                              preparation.done,
                            ),
                          })
                    }
                    available={!controlPaused}
                    room={room}
                    remote={remote}
                    onRemote={setRemote}
                    showOutput={showOutput}
                    canJoin={!editing && !busy && !themes && !planDialog}
                    retry={
                      preparation.verificationStalled
                        ? preparation.restart
                        : preparation.done === preparation.total &&
                            preparation.stored < preparation.total
                          ? preparation.retryMissing
                          : undefined
                    }
                    frame={{
                      timedSongs: trackAdvance.settings,
                      itemId: item?.id ?? "",
                      preview,
                      live,
                      paused: !canPresent || !room,
                    }}
                    control={(command, fromCharts) => {
                      if (!canPresent || !room) return;
                      if (
                        typeof command === "object" &&
                        typeof command.followTrack === "boolean"
                      ) {
                        if (!remote && !chartsControl)
                          trackAdvance.set(command.itemId, command.followTrack);
                        return;
                      }
                      if (remote?.presenter) return sendRemote(command);
                      if (typeof command === "object") {
                        const target = room.items.find(
                          (i) => i.id === command.itemId,
                        );
                        if (!target) return;
                        const index =
                          command.slideId === undefined
                            ? 0
                            : target.slides.findIndex(
                                (s) => s.id === command.slideId,
                              );
                        if (index < 0) return;
                        if (command.take && command.slideId)
                          void take(
                            undefined,
                            {
                              item: target,
                              slideId: command.slideId,
                            },
                            fromCharts ? "charts" : "controller",
                          );
                        return;
                      }
                      if (command === "blank") {
                        void take(true);
                        return;
                      }
                      if (command === "exit-loop") {
                        if (!live.blank && live.automation?.loop)
                          void runAutomation("exit-loop");
                        return;
                      }
                      if (command === "restore") {
                        if (live.blank && live.itemId) void take(false);
                        return;
                      }
                      dispatchKey.current(command === "next" ? 1 : -1);
                    }}
                  />
                )}
                {controlling ? (
                  <button
                    className="secondary toolbar-icon-button"
                    title={tr("Export service to PowerPoint")}
                    aria-label={tr("Export service to PowerPoint")}
                    disabled={busy || !!exportProgress || !room}
                    onClick={() => void exportService()}
                  >
                    <AppIcon name="download" />
                  </button>
                ) : (
                  <DownloadMenu
                    key={serviceId}
                    app="slides"
                    connection={serviceId ? connectionLabel : undefined}
                    disconnected={localMode}
                    reconnecting={!!serviceId && !connected && !localMode}
                    cancelContent={() => setDownloadCancelled(true)}
                    changeContent={
                      room && !room.service.isTemplate
                        ? changeSlideDownload
                        : undefined
                    }
                    available={!!room}
                    working={
                      !!room &&
                      !localMode &&
                      !manuallyCleared &&
                      !downloadCancelled &&
                      preparation.done < preparation.total
                    }
                    content={contentProgress}
                    powerPoint={
                      room && connected && !busy && !exportProgress
                        ? () => void exportService()
                        : undefined
                    }
                    {...audioDownloads.menu}
                  />
                )}
              </>
            }
          >
            <button
              type="button"
              className="secondary toolbar-icon-button"
              aria-label={tr("Slide themes")}
              title={tr("Slide themes")}
              ref={themesTrigger}
              disabled={
                themes ||
                busy ||
                (remote
                  ? !canEditRemote || !themeCatalog
                  : localMode
                    ? !themeCatalog
                    : !connected)
              }
              onClick={() => void openThemes()}
            >
              <AppIcon name="palette" />
            </button>
          </AccountToolbar>
        </header>
        <ModalPresence>
          {exportProgress && (
            <Modal
              title={
                exportProgress.error
                  ? tr("PowerPoint export")
                  : tr("Exporting PowerPoint")
              }
              close={closeExport}
            >
              {exportProgress.error ? (
                <p className="error" role="alert">
                  {exportProgress.error}
                </p>
              ) : (
                <>
                  <p role="status">
                    {exportProgress.total
                      ? tr("{v0} of {v1} slides · {v2}", {
                          v0: exportProgress.done,
                          v1: exportProgress.total,
                          v2: exportProgress.title,
                        })
                      : tr("Preparing service slides…")}
                  </p>
                  {exportProgress.total > 0 && (
                    <progress
                      max={exportProgress.total}
                      value={exportProgress.done}
                      aria-label={tr("Export progress")}
                    />
                  )}
                </>
              )}
              <div className="modal-actions">
                <button className="secondary" onClick={closeExport}>
                  {exportProgress.error ? tr("Close") : tr("Cancel")}
                </button>
              </div>
            </Modal>
          )}
        </ModalPresence>
        <ModalPresence>
          {adding && (
            <AddServiceItem
              template={!!room?.service.isTemplate}
              revision={adding.revision}
              cachedSongs={adding.cachedSongs}
              value={adding.value}
              busy={busy}
              save={savePlanItem}
              reload={async () => {
                checkDialog(adding);
                if (adding.planner || localMode) {
                  if (room?.service.id !== adding.id)
                    throw new Error(tr("Service item list changed."));
                  return room.service.revision;
                }
                return reloadPlan(adding.id);
              }}
              close={() => {
                if (!busy) {
                  setAdding(null);
                  setPlanDialog(false);
                }
              }}
            />
          )}
        </ModalPresence>
        <ModalPresence>
          {deleting && (
            <Modal
              title={tr("Remove service item?")}
              alert
              busy={busy}
              close={() => {
                if (!busy) {
                  setDeleting(null);
                  setPlanDialog(false);
                }
              }}
            >
              <p>
                {tr("Remove “")}
                {deleting.title}
                {tr("” from this service?")}
              </p>
              {deleteError && (
                <p role="alert" className="error">
                  {deleteError}
                </p>
              )}
              <div className="modal-actions">
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    setDeleting(null);
                    setPlanDialog(false);
                  }}
                >
                  {tr("Cancel")}
                </button>
                <button
                  className="delete-service-item"
                  disabled={busy}
                  onClick={() => void deleteItem()}
                >
                  {tr("Remove item")}
                </button>
              </div>
            </Modal>
          )}
        </ModalPresence>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {localMode && cacheReady && serviceId && !room && (
          <p role="status">
            {tr(
              "Open this presentation while connected before using it offline.",
            )}
          </p>
        )}
        {!controlling &&
          localMode &&
          cacheReady &&
          !serviceId &&
          !savedServices.length && (
            <p role="status">
              {tr("No presentations are available offline yet.")}
            </p>
          )}
        <div
          className="slides-layout shared-slides-layout"
          inert={settings}
          aria-hidden={settings}
        >
          <Sidebar beforeNavigate={leaveDraft}>
            <SidebarLevels
              showItems={controlling || sidebarItems}
              services={
                !(localMode ? cacheReady : catalogReady) && !error ? (
                  <div className="slides-order">
                    <SlidePlaceholders />
                  </div>
                ) : (
                  <ServiceSelector
                    services={services}
                    selected={serviceId}
                    choose={(id) => void chooseService(id)}
                    disabled={busy}
                  />
                )
              }
              items={
                <ServiceOrder
                  sidebarToggle={
                    controlling ? null : (
                      <SidebarBack onClick={() => setSidebarItems(false)} />
                    )
                  }
                  key={serviceId}
                  room={room}
                  art={remote ? preparation.assets.ready : undefined}
                  readOnly={controlling && !remotePlanner}
                  loading={roomLoading}
                  placeholder={<SlidePlaceholders />}
                  selected={item?.id}
                  canReorder={
                    !!room &&
                    (canPlan || !!remotePlanner) &&
                    !busy &&
                    !editing &&
                    !room.service.archivedAt &&
                    (remote ? canPresent : connected || localMode)
                  }
                  canAdd={
                    (canPlan || !!remotePlanner) &&
                    !!room &&
                    !busy &&
                    !room.service.archivedAt &&
                    (remote
                      ? canPresent
                      : localMode
                        ? cacheReady && storedRoom
                        : connected && !draftMode)
                  }
                  canEdit={
                    (canPlan || !!remotePlanner) &&
                    !!room &&
                    (remote
                      ? canPresent
                      : localMode
                        ? cacheReady && storedRoom
                        : connected && !draftMode) &&
                    !busy &&
                    !room.service.archivedAt
                  }
                  choose={async (id) => {
                    if (!(await leaveDraft())) return;
                    browse(id, 0);
                    sidebar?.closeSmall();
                  }}
                  add={() => void openAdd()}
                  edit={(id) => void openEditPlanItem(id)}
                  duplicate={(id) => void duplicateItem(id)}
                  remove={openDelete}
                  reorder={(itemIds, revision) => {
                    void submitPlanChange({ itemIds, revision }).catch((e) =>
                      setError(e.message),
                    );
                  }}
                />
              }
            />
          </Sidebar>
          {(controlling || serviceId || pairedEditor) && (
            <>
              <div className="slides-center">
                <section
                  className="slides-work"
                  onClick={(event) => {
                    if (
                      editing ||
                      !item ||
                      !(event.target instanceof Element) ||
                      !event.target.matches(
                        ".slides-work, .slide-grid, .slide-loop-group",
                      )
                    )
                      return;
                    pinnedSelection.current = false;
                    setClearedItem(item.id);
                  }}
                >
                  {editing && editingItem ? (
                    <PresentationAssets.Provider
                      value={draftMode ? preparation.assets : null}
                    >
                      <SlideEditor
                        service={
                          pairedEditor ? remote?.room.service : room?.service
                        }
                        clipboard={slideClipboard}
                        initialSlideId={initialEditorSlide}
                        lyricStore={
                          canReadSongs &&
                          editingItem.kind === "song" &&
                          !room?.service.archivedAt
                            ? {
                                load: async (source) =>
                                  (await readLyrics(source)).part.chart!,
                                save: saveLyrics,
                              }
                            : undefined
                        }
                        key={editingItem.id + (pairedEditor?.session ?? "")}
                        reload={
                          pairedEditor
                            ? () => {
                                void edit();
                              }
                            : undefined
                        }
                        ref={editor}
                        item={
                          draftMode
                            ? editingItem
                            : (room?.items.find(
                                (i) => i.id === editingItem.id,
                              ) ?? editingItem)
                        }
                        removed={
                          !draftMode &&
                          !room?.items.some((i) => i.id === editingItem.id)
                        }
                        connected={connected || draftMode}
                        cachedMedia={
                          draftMode && (!pairedEditor || offline)
                            ? slideResources(
                                (savedRoom?.service.id === serviceId
                                  ? savedRoom
                                  : room
                                )?.items ?? [],
                              ).flatMap((r) => r.media)
                            : undefined
                        }
                        themeCatalog={themeCatalog ?? undefined}
                        outputs={outputs}
                        saveOutputThemes={(overrides, revision) =>
                          saveSlideChange(editingItem, {
                            kind: "output-themes",
                            overrides,
                            revision,
                          })
                        }
                        mediaToken={
                          pairedEditor
                            ? (session?.token ?? "")
                            : draftMode
                              ? ""
                              : (token ?? "")
                        }
                        sidebar={formatSidebar}
                        presence={setEditorPresence}
                        timingAction={
                          editingItem.songId &&
                          editingItem.arrangementId &&
                          canReadSongs ? (
                            <SlideTimingAction
                              display={{ appearance, accentColor: accent }}
                              item={editingItem}
                              disabled={offline}
                              saved={() => {
                                if (!remote)
                                  void reloadPlan(serviceId).catch(
                                    (err: Error) => setError(err.message),
                                  );
                              }}
                            />
                          ) : undefined
                        }
                        done={async (index) => {
                          if (await leaveDraft())
                            selectPreview(editingItem.id, index);
                        }}
                        removeDisabled={
                          !canPlan ||
                          draftMode ||
                          busy ||
                          !connected ||
                          !!room?.service.archivedAt
                        }
                        removeItem={() =>
                          editingItem && openDelete(editingItem.id)
                        }

                        discard={() => {
                          setEditing(false);
                          setEditingItem(null);
                          setPairedEditor(null);
                          setEditorPresence("");
                        }}
                        previewAudioRemoval={setAudioRemovalItemId}
                        saveAudioActions={
                          editingItem.kind === "song" && !canReadSongs
                            ? undefined
                            : async (data, revision) => {
                                const id = editingItem.id;
                                const saved = await saveSlideChange(
                                  editingItem,
                                  {
                                    kind: "audio-actions",
                                    revision,
                                    data,
                                  },
                                );
                                setRoom((current) =>
                                  current?.service.id === serviceId
                                    ? {
                                        ...current,
                                        items: current.items.map((entry) =>
                                          entry.id === id &&
                                          (entry.audioRevision ?? 0) <
                                            saved.revision
                                            ? {
                                                ...entry,
                                                audioActions: data,
                                                audioRevision: saved.revision,
                                              }
                                            : entry,
                                        ),
                                      }
                                    : current,
                                );
                                return saved;
                              }
                        }
                        save={(data, revision, sourceHash) =>
                          saveSlideChange(editingItem, {
                            kind: "slides",
                            data,
                            revision,
                            sourceHash,
                          })
                        }
                      />
                    </PresentationAssets.Provider>
                  ) : (
                    <>
                      <div className="editor-toolbar">
                        <h2>{item?.title ?? tr("Slides")}</h2>
                        {(!controlling || canEditRemote) && (
                          <button
                            disabled={
                              controlling
                                ? !item || !canPresent || busy
                                : !item ||
                                  drafts.syncing ||
                                  (!localMode && drafts.blocked(serviceId)) ||
                                  (localMode
                                    ? !cacheReady ||
                                      savedRoom?.service.id !== serviceId ||
                                      room?.service.isTemplate
                                    : !connected) ||
                                  busy ||
                                  !!room?.service.archivedAt
                            }
                            className="secondary slide-edit-button"
                            onClick={edit}
                          >
                            <svg
                              viewBox="0 0 24 24"
                              aria-hidden="true"
                              focusable="false"
                            >
                              <path d="m16 3 5 5L8 21H3v-5ZM14 5l5 5" />
                            </svg>
                            {tr("Edit")}
                          </button>
                        )}
                      </div>
                      {item?.warnings.map((w) => (
                        <p className="slide-warning" key={w}>
                          <span>{localizeMessage(w)}</span>
                          {w === chartChangedWarning && canReadSongs && (
                            <button
                              type="button"
                              className="secondary warning-dismiss"
                              aria-label={tr("Acknowledge chart changes")}
                              title={tr("Acknowledge and dismiss")}
                              disabled={
                                busy ||
                                acknowledgingWarning ||
                                !connected ||
                                !!room?.service.archivedAt
                              }
                              onClick={() => void acknowledgeChartChange()}
                            >
                              <SlidesIcon name="close" />
                            </button>
                          )}
                        </p>
                      ))}
                      {roomLoading || !preparation.centerReady ? (
                        <SlidePlaceholders grid />
                      ) : (
                        <div className="slide-grid">
                          <SlideLoopTiles
                            range={itemLoop}
                            tiles={slides.map((slide, n) => {
                              const section =
                                item?.kind === "song"
                                  ? sectionLabel(slide.section)
                                  : slide.section;
                              const timing = item
                                ? itemTiming(item)?.slides[slide.id]
                                : undefined;
                              const countdown = timing?.countdown;
                              const selected = chosen?.id === slide.id;
                              return (
                                <button
                                  className={
                                    "slide-tile" +
                                    (selected ? " selected" : "") +
                                    (live.itemId === item?.id &&
                                    live.slideId === slide.id &&
                                    !live.blank
                                      ? " is-live"
                                      : "")
                                  }
                                  key={slide.id}
                                  data-no-press-feedback
                                  ref={selected ? selectedTile : undefined}
                                  aria-pressed={selected}
                                  onClick={(event) => {
                                    // Arrow keys control the presentation. Don't let them
                                    // reveal a focus ring left by a pointer click.
                                    if (event.detail > 0)
                                      event.currentTarget.blur();
                                    if (item) selectPreview(item.id, n);
                                  }}
                                  onDoubleClick={() => {
                                    if (editing || busy || !canPresent || !item)
                                      return;
                                    setArmed(null);
                                    setDirections([]);
                                    void take(undefined, {
                                      item,
                                      slideId: slide.id,
                                    });
                                  }}
                                >
                                  <PresentationAssets.Provider
                                    value={preparation.assets}
                                  >
                                    <SlideCanvas
                                      media={slide.media}
                                      bounds={slide.bounds}
                                      reference={slide.reference}
                                      countdown={countdown}
                                      text={
                                        countdown
                                          ? countdownText(
                                              countdown.mode === "duration"
                                                ? countdown.seconds * 1000
                                                : null,
                                              0,
                                            )
                                          : slide.text
                                      }
                                      style={selectedStyle}
                                      label={tr("Slide {v0}{v1}", {
                                        v0: n + 1,
                                        v1: section ? `: ${section}` : "",
                                      })}
                                    />
                                  </PresentationAssets.Provider>
                                  {item && (
                                    <SlideActionBadges
                                      slide={slide}
                                      timing={timing}
                                      audio={audioActionOnSlide(item, slide.id)}
                                      looped={
                                        !!itemLoop &&
                                        n >= itemLoop.first &&
                                        n <= itemLoop.last
                                      }
                                    />
                                  )}
                                  <span>
                                    {n + 1}
                                    {section ? ` · ${section}` : ""}
                                    {live.itemId === item?.id &&
                                    live.slideId === slide.id &&
                                    !live.blank ? (
                                      <span className="slide-live-label">
                                        {" "}
                                        {tr("· LIVE")}
                                      </span>
                                    ) : (
                                      ""
                                    )}
                                  </span>
                                </button>
                              );
                            })}
                          />
                        </div>
                      )}
                      {item && !slides.length && !editing && (
                        <p>
                          {tr("No slides here yet.")}{" "}
                          {item.kind === "song"
                            ? tr(
                                "Add lyrics to this arrangement's ChordPro chart in the library.",
                              )
                            : tr(
                                "Keep this as a divider, or add a text slide.",
                              )}
                        </p>
                      )}
                    </>
                  )}
                </section>
                {videoId !== undefined && (
                  <VideoBar
                    key={videoId}
                    id={videoId}
                    disabled={!canPresent || !!outputId}
                  />
                )}
                {!chartsControl && playbackRoom && (
                  <DeskContext.Provider value={desk}>
                    <SlideAudioContext.Provider value={playbackContext}>
                      <SlideAudioDock
                        shared={sharedSession}
                        key={playbackRoom.service.id}
                        videoId={videoId}
                        soundtrack={
                          live.media?.kind === "video" &&
                          preparation.assets.ready.get(
                            videoMediaUrl(live.media),
                          )?.soundtrack
                        }
                        owner={role.music}
                        musicControl={musicControl}
                        items={playbackRoom.items}
                        audioRemovalItemId={audioRemovalItemId}
                        selected={
                          remote
                            ? (room?.items.find(
                                (i) => i.id === remote.frame.itemId,
                              ) ?? item)
                            : item
                        }
                        live={live}
                      />
                    </SlideAudioContext.Provider>
                  </DeskContext.Provider>
                )}
                {!chartsControl &&
                  videoId === undefined &&
                  !role.music &&
                  remoteDesk && <RemoteAudio {...remoteDesk} />}
                {!chartsControl &&
                  videoId === undefined &&
                  !role.music &&
                  remote &&
                  canEditRemote &&
                  remote.share.collaboration && (
                    <RemoteAudio channel={remote.share.collaboration} />
                  )}
              </div>
              <aside
                className="slides-live"
                aria-label={
                  editing
                    ? tr("Formatting controls")
                    : tr("Live output controls")
                }
              >
                {editing && <div ref={setFormatSidebar} />}
                <>
                  {!outputId && (
                    <OutputPreviews
                      outputs={outputs}
                      themes={outputThemes}
                      output={displayed}
                      assets={preparation.assets}
                      serviceId={outputServiceId}
                      shared={!!remote}
                      controlKey={controlKey}
                      ready={showOutputs}
                      showHere={nativeOutput ? showOutput : undefined}
                      presentationAudio={sharedSession && role.presentation}
                      videoEnded={previewVideoEnded}
                    />
                  )}
                  {!editing && (
                    <>
                      <button
                        disabled={
                          busy || !canPresent || (live.blank && !live.itemId)
                        }
                        className="secondary"
                        onClick={() => void take(!live.blank)}
                      >
                        {live.blank
                          ? tr("Restore previous slide")
                          : tr("Black screen")}
                      </button>
                      <div
                        className="slide-navigation"
                        aria-label={tr("Slide navigation")}
                      >
                        <button
                          aria-label={tr("Previous slide")}
                          title={tr("Previous slide")}
                          disabled={!item || busy || !canPresent}
                          onClick={() => keys.handle(-1, looping)}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                            focusable="false"
                          >
                            <path d="M19 12H5m7-7-7 7 7 7" />
                          </svg>
                        </button>
                        <button
                          aria-label={tr("Next slide")}
                          title={tr("Next slide")}
                          disabled={!item || busy || !canPresent}
                          onClick={() => keys.handle(1, looping)}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                            focusable="false"
                          >
                            <path d="M5 12h14m-7-7 7 7-7 7" />
                          </svg>
                        </button>
                      </div>
                      {!chartsControl &&
                        timedItem &&
                        !remote?.presenter &&
                        !room?.service.archivedAt && (
                          <label className="app-setting-check slides-follow-track">
                            <input
                              type="checkbox"
                              disabled={!canPresent}
                              checked={timedItem.enabled}
                              onChange={(e) => {
                                const enabled = e.currentTarget.checked;
                                if (remote)
                                  sendRemote({
                                    itemId: timedItem.itemId,
                                    followTrack: enabled,
                                  });
                                else
                                  trackAdvance.set(timedItem.itemId, enabled);
                              }}
                            />
                            {tr("Auto advance slides with track")}
                          </label>
                        )}
                      {live.automation && (
                        <LiveTiming
                          frame={live}
                          exit={() => void runAutomation("exit-loop")}
                        />
                      )}
                      <WallClock />
                    </>
                  )}
                </>
              </aside>
            </>
          )}
        </div>
      </div>
      {outputId && (
        <RemoteOutput
          presentationAudio={role.presentation}
          config={screen}
          frame={displayed}
          assets={preparation.assets}
          videoEnded={() => {
            if (
              displayed.slideId === live.slideId &&
              displayed.itemId === live.itemId &&
              displayed.timing?.id === live.timing?.id
            )
              void runAutomation("video");
          }}
          exit={() => showOutput()}
        />
      )}
      <SlideThemes
        ref={themeEditor}
        open={themes}
        catalog={themeCatalog}
        update={updateThemes}
        token={session?.token ?? ""}
        connected={remote ? canEditRemote : connected || offline}
        returnTo={themeReturn}
        back={() => history.back()}
      />
      {settingsSlot &&
        createPortal(
          <SlidesSettings
            page={settingsSlot.page}
            keepAwake={keepAwake}
            appearance={appearance}
            theme={theme}
            inheritedAccent={
              inheritAccent ? accountAppearance.accentColor : undefined
            }
            display={display}
            outputEditor={outputEditor}
            canEditOutputs={
              hasAppGrant(currentUser, "plans") &&
              !(remote ? offline : localMode)
            }
            offline={remote ? offline : localMode}
          />,
          settingsSlot.target,
        )}
    </div>
  );
}

// Insert the live and next two slides first. The media hook deduplicates
// these entries against the complete service and all output themes.
function priorityResources(
  items: DeckItem[],
  itemId?: string | null,
  slideId?: string | null,
) {
  let index = Math.max(
    0,
    items.findIndex((i) => i.id === itemId),
  );
  let remaining = 3;
  const upcoming: DeckItem[] = [];
  for (; index < items.length && remaining > 0; index++) {
    const item = items[index];
    const start =
      item.id === itemId
        ? Math.max(
            0,
            item.slides.findIndex((s) => s.id === slideId),
          )
        : 0;
    const slides = item.slides.slice(start, start + remaining);
    if (slides.length) upcoming.push({ ...item, slides });
    remaining -= slides.length;
  }
  return slideResources(upcoming);
}

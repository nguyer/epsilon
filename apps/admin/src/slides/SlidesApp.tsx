import { withLocalLyrics } from "./local-lyrics";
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
import { hasAppGrant } from "../access";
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
import { OutputPreviews } from "./OutputPreviews";
import {
  audienceFrame,
  defaultOutputs,
  outputThemeResources,
  popoutTheme,
  type SlideOutput,
} from "./output-settings";
import { useOutputFromLink } from "./useOutputSettings";
import { PresentationAssets, usePresentationMedia } from "./preparation";
import { slideResources } from "@church/slides-model";
import { useClockNow, WallClock } from "./Clock";
import {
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
import { openSlidesChannel, applyLive, applySnapshot } from "./channel";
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
import { SlideAudioDock, SlideAudioToggle } from "./SlidePlayback";
import { SlideActionBadges, SlideLoopTiles } from "./SlideActionBadges";
import { audioActionOnSlide } from "@church/slides-model";
import { serviceEntry } from "./service-entry";
import { ServiceOrder } from "./ServiceOrder";
import { AddServiceItem } from "./AddServiceItem";
import { Modal, ModalPresence } from "./Modal";
import type { ServiceItemInput } from "@church/planning-model";
import { SlideCanvas } from "./SlideCanvas";
import { SlideEditor, type SlideEditorHandle } from "./SlideEditor";
import {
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
  const now = useClockNow();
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
  const [outputs, setOutputs] = useState<SlideOutput[]>();
  const options = useOutputFromLink("audience", outputs);
  const [outputThemes, setOutputThemes] = useState<Room["outputThemes"]>();
  const hash = location.hash;
  const theme = useMemo(
    () => popoutTheme(hash, options, outputThemes),
    [hash, options, outputThemes],
  );
  const [output, setOutput] = useState<OutputState>(),
    [connected, setConnected] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  useOutputKeyboard(serviceId, host);
  const reportVideoEnd = useAudienceVideoReporter(serviceId);
  useEffect(() => {
    const channel = openSlidesChannel({
      subscription: { role: "audience", serviceId },
      status: setConnected,
      error: () => {},
      event: (event) => {
        if (event.type === "output") {
          setOutput(event.output);
          if (event.outputs) setOutputs(event.outputs);
          if (event.outputThemes) setOutputThemes(event.outputThemes);
        }
      },
    });
    return () => channel.close();
  }, [serviceId]);
  const { frame: local, bootstrap } = useLocalScreen(serviceId, "audience");
  const source =
    local && (local.active || !connected)
      ? local.output
      : (output ?? bootstrap ?? emptyOutput);
  const frame = useMemo(
    () => audienceFrame(source, options, theme),
    [source, options, theme],
  );
  // The controller prepares the full presentation. The output only needs the current frame.
  const preparation = usePresentationMedia(
    [],
    frame,
    undefined,
    !!local?.active || !navigator.onLine,
    true,
  );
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
          cueKey={`${displayed.itemId}:${displayed.slideId}:${videoStartedAt ?? ""}`}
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
        {!connected && !local?.active && (
          <span>{tr("Connection lost · holding last slide")}</span>
        )}
      </div>
    </div>
  );
}
export function SlidesApp({
  exit,
  route,
  leaveGuard,
}: {
  exit: () => void;
  route: string;
  leaveGuard?: Ref<AppLeaveGuard>;
}) {
  const currentUser = useCurrentUser();
  const userId = currentUser!.id;
  const offline = useOfflineSession();
  const display = useSlidesDisplayPreferences(userId, offline);
  const canReadSongs = hasAppGrant(currentUser, "songs");
  const canPlan = hasAppGrant(currentUser, "plans");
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
  const token = session?.token;
  const [audioToolbarSlot, setAudioToolbarSlot] =
    useState<HTMLSpanElement | null>(null);
  const [audioRemovalItemId, setAudioRemovalItemId] = useState<string | null>(
    null,
  );
  const [audioDevice, setAudioDevice] = useState<{
    serviceId: string;
    clientId: string;
    name: string;
  } | null>(null);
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
      const snapshot = await request<Room>(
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
    [serviceId, setServiceId] = useState(
      () =>
        routeId("slides") ||
        readThemeReturn(new URL(location.href))?.serviceId ||
        "",
    ),
    [serverRoom, setRoom] = useState<Room | null>(null),
    [itemId, setItemId] = useState(
      () =>
        new URLSearchParams(location.search).get("item") ??
        readThemeReturn(new URL(location.href))?.itemId ??
        "",
    ),
    [preview, setPreview] = useState(() =>
      Math.max(
        0,
        Number(new URLSearchParams(location.search).get("slide")) ||
          readThemeReturn(new URL(location.href))?.slide ||
          0,
      ),
    ),
    [error, setError] = useState(""),
    [connected, setConnected] = useState(false),
    [busy, setBusy] = useState(false);
  const [catalogReady, setCatalogReady] = useState(false);
  const [transportLost, setTransportLost] = useState(false);
  const [savedRevision, setSavedRevision] = useState<string>();
  const [savedServices, setSavedServices] = useState<ServicePlan[]>([]);
  const [savedRoom, setSavedRoom] = useState<Room | null>(null);
  const [cacheReady, setCacheReady] = useState(false);
  const [localFrame, setLocalFrame] = useState<{
    serviceId: string;
    output: OutputState;
  } | null>(null);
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
  const room =
    localMode && themedRoom?.service.id === serviceId
      ? themedRoom
      : serverRoom?.service.id === serviceId
        ? serverRoom
        : null;
  const canPresent =
    !!room && !room.service.isTemplate && (connected || localMode);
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
    localMode,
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
    Boolean(routeId("slides")),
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
    cachedSongs?: Awaited<ReturnType<typeof slidePlanSongs>>;
  } | null>(null);
  const [deleting, setDeleting] = useState<{
    id: string;
    itemId: string;
    title: string;
    revision: number;
  } | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [planDialog, setPlanDialog] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editingItem, setEditingItem] = useState<DeckItem | null>(null);
  const [editorPresence, setEditorPresence] = useState("");
  const [formatSidebar, setFormatSidebar] = useState<HTMLDivElement | null>(
    null,
  );
  const editor = useRef<SlideEditorHandle>(null);
  const themeEditor = useRef<SlideEditorHandle>(null);
  const leaving = useRef(false);
  const clientId = useRef(
    Math.random().toString(36).slice(2) + Date.now().toString(36),
  );
  const target = useRef({ target: "", draft: "" });
  const armed = useRef<{
    itemId: string;
    slideId: string | null;
    direction: Direction;
  } | null>(null);
  const sending = useRef(false);
  const [cuePending, setCuePending] = useState(false);
  const [directions, setDirections] = useState<Direction[]>([]);
  const [remoteCue, setRemoteCue] = useState<{
    serviceId: string;
    record: RecordState;
  } | null>(null);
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
  async function saveSlideChange(
    source: DeckItem,
    change: SlideChange,
  ): Promise<RecordState> {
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
  const preferLiveOnEntry = useRef(
    !new URLSearchParams(location.search).has("item"),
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
      status: (ready) => {
        setConnected(ready);
        if (!ready) setAudioDevice(null);
      },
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
          setLocalFrame(null);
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
          if (event.room && preferLiveOnEntry.current) {
            preferLiveOnEntry.current = false;
            const selection = serviceEntry(event.room);
            setItemId(selection.itemId);
            setPreview(selection.preview);
          }
          setRoom((current) => applySnapshot(current, event.room));
        } else if (event.type === "live") {
          setRoom((current) => applyLive(current, event.record));
          if (event.originClientId !== clientId.current) setRemoteCue(event);
        } else if (event.type === "presence") {
          setAudioDevice(
            event.audioDevice
              ? { ...event.audioDevice, serviceId: event.serviceId }
              : null,
          );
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
        if (preferLiveOnEntry.current) {
          preferLiveOnEntry.current = false;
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
  const audioRoom =
    audioEnabled &&
    room?.service.id === serviceId &&
    !room.service.isTemplate &&
    !room.service.archivedAt &&
    !themes
      ? room
      : null;
  const live =
    localMode && localFrame?.serviceId === serviceId
      ? localFrame.output
      : ((room?.live.data as OutputState | null) ?? emptyOutput);
  const slides = item?.slides ?? [];
  const itemLoop = item ? loopRange(item) : undefined;
  const chosen = slides[Math.min(preview, slides.length - 1)];
  const [controlKey] = useState(outputControlKey);
  const cursor =
    item && !editing && !settings && !themes && !planDialog && !busy
      ? {
          itemId: item.id,
          slideId: chosen?.id ?? null,
          armed:
            armed.current?.itemId === item.id &&
            armed.current.slideId === (chosen?.id ?? null)
              ? armed.current.direction
              : null,
        }
      : null;
  const publishLocalOutput = useLocalOutputs(
    serviceId,
    localMode && canPresent && room?.service.id === serviceId,
    live,
    connected && canPresent,
    {
      key: controlKey,
      controller: clientId.current,
      cursor,
      follow(output, nextCursor) {
        const target = room?.items.find(({ id }) => id === nextCursor.itemId);
        if (!target) return;
        armed.current = nextCursor.armed
          ? {
              itemId: target.id,
              slideId: nextCursor.slideId,
              direction: nextCursor.armed,
            }
          : null;
        setItemId(target.id);
        setPreview(
          Math.max(
            0,
            target.slides.findIndex(({ id }) => id === nextCursor.slideId),
          ),
        );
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
  }, [item?.id, chosen?.id]);
  useEffect(() => {
    if (!remoteCue) return;
    setRemoteCue(null);
    if (
      editing ||
      settings ||
      themes ||
      planDialog ||
      room?.service.id !== remoteCue.serviceId ||
      room.live.revision !== remoteCue.record.revision
    )
      return;
    const output = remoteCue.record.data as OutputState | null;
    if (!output?.itemId || output.blank) return;
    const targetItem = room.items.find((entry) => entry.id === output.itemId);
    const targetIndex =
      targetItem?.slides.findIndex((slide) => slide.id === output.slideId) ??
      -1;
    if (targetItem && targetIndex >= 0) {
      armed.current = null;
      setDirections([]);
      setItemId(targetItem.id);
      setPreview(targetIndex);
    }
  }, [remoteCue, room, editing, settings, themes, planDialog]);
  const selectedStyle = item?.style ?? defaultStyle;
  const controllerPath = serviceId
    ? "/slides/services/" + serviceId
    : "/slides";
  const controllerSelection = {
    item: item?.id,
    slide: Math.max(0, Math.min(preview, Math.max(0, slides.length - 1))),
  };
  useEffect(() => {
    if (themes || settings || globalSettingsApp(location.pathname)) return;
    // Do not rewrite the bookmark until its subscribed room has arrived.
    if (serviceId && (!room || room.service.id !== serviceId)) return;
    writeRoute(controllerPath, controllerSelection);
  }, [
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
    writeRoute(controllerPath, controllerSelection);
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
    if (!(await leaveDraft())) return;
    setSidebarItems(true);
    setDirections([]);
    setRemoteCue(null);
    setLocalFrame(null);
    setSavedRoom(null);
    setCacheReady(false);
    armed.current = null;
    selectedService.current = id;
    preferLiveOnEntry.current = true;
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
      !canPlan ||
      busy ||
      room.service.archivedAt ||
      !(await leaveDraft())
    )
      return;
    const { id, revision } = room.service;
    setBusy(true);
    setError("");
    try {
      const cachedSongs = localMode
        ? await slidePlanSongs(userId, canReadSongs)
        : undefined;
      if (selectedService.current !== id) return;
      setAdding({ id, revision, cachedSongs });
      setPlanDialog(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function openEditPlanItem(itemId: string) {
    if (!room || !canPlan || busy || !(await leaveDraft())) return;
    const id = room.service.id;
    setBusy(true);
    setError("");
    try {
      const plan = await api<ServiceDetail>(`/services/${id}`);
      if (selectedService.current !== id) return;
      const value = plan.items.find((entry) => entry.id === itemId);
      if (!value) throw new Error(tr("Service item no longer exists."));
      setAdding({ id, revision: plan.revision, value });
      setPlanDialog(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function savePlanItem(value: ServiceItemInput, revision: number) {
    if (!adding?.value) return addItem(value, revision);
    const { id, value: current } = adding;
    setBusy(true);
    setError("");
    try {
      await api<ServiceDetail>(`/services/${id}/items/${current.id}`, "PUT", {
        revision,
        item: value,
      });
      setAdding(null);
      setPlanDialog(false);
      try {
        await reloadPlan(id);
      } catch (e) {
        setError((e as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }
  async function addItem(value: ServiceItemInput, revision: number) {
    if (!adding) return;
    if (localMode) {
      const { id } = adding;
      if (
        !room ||
        room.service.id !== id ||
        !canPlan ||
        room.service.isTemplate ||
        room.service.archivedAt
      )
        throw new Error(tr("Service item list changed."));
      setBusy(true);
      try {
        const plan = await editPlan(
          userId,
          id,
          "/services/" + id + "/items",
          "POST",
          { revision, item: value },
        );
        // The plan is already queued. A preview failure must not prompt a second submission.
        setAdding(null);
        setPlanDialog(false);
        try {
          const next = await localRoom(userId, plan, canReadSongs, room);
          if (selectedService.current !== id) return;
          setSavedRoom(next);
          const added = plan.items.at(-1);
          if (added && next.items.some((i) => i.id === added.id)) {
            setItemId(added.id);
            setPreview(0);
          }
        } catch (e) {
          setError((e as Error).message);
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    const prior = new Set(room?.items.map((i) => i.id));
    const next = await changePlan(adding.id, "plan-items", "POST", {
      revision,
      item: value,
    });
    const added = next.items.find((i) => !prior.has(i.id));
    if (added) {
      setItemId(added.id);
      setPreview(0);
    }
    setAdding(null);
    setPlanDialog(false);
  }
  async function duplicateItem(itemId: string) {
    if (!room || !canPlan || busy || room.service.archivedAt) return;
    try {
      await changePlan(
        room.service.id,
        `plan-items/${itemId}/duplicate`,
        "POST",
        { revision: room.service.revision },
        () => editor.current?.flush() ?? Promise.resolve(true),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function openDelete(itemId: string) {
    const target = room?.items.find((entry) => entry.id === itemId);
    if (
      !room ||
      !target ||
      !canPlan ||
      busy ||
      !connected ||
      room.service.archivedAt
    )
      return;
    setDeleteError("");
    setDeleting({
      id: room.service.id,
      itemId: target.id,
      title: target.title,
      revision: room.service.revision,
    });
    setPlanDialog(true);
  }
  async function deleteItem() {
    if (!deleting) return;
    setDeleteError("");
    try {
      const index = room?.items.findIndex((i) => i.id === deleting.itemId) ?? 0;
      const next = await changePlan(
        deleting.id,
        `plan-items/${deleting.itemId}`,
        "DELETE",
        { revision: deleting.revision },
        () => editor.current?.flush() ?? Promise.resolve(true),
      );
      if (editingItem?.id === deleting.itemId) {
        setEditing(false);
        setEditingItem(null);
        setEditorPresence("");
      }
      if (item?.id === deleting.itemId) {
        setItemId(
          next.items[Math.max(0, Math.min(index, next.items.length - 1))]?.id ??
            "",
        );
        setPreview(0);
      }
      setDeleting(null);
      setPlanDialog(false);
    } catch (e) {
      setDeleteError((e as Error).message);
    }
  }
  const presentationItems = room?.items;
  const outputThemes = room?.outputThemes;
  const presentationResources = useMemo(
    () => [
      ...outputThemeResources(
        outputs,
        outputThemes,
        presentationItems,
        live.outputWatermarks,
      ),
      ...slideResources(presentationItems ?? []),
    ],
    [presentationItems, outputs, outputThemes, live.outputWatermarks],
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
    hasLiveFrame ? live : firstPresentationFrame,
    item?.style,
    localMode,
    manuallyCleared,
    downloadCancelled,
  );
  const displayed = useReadyOutput(live, preparation.frameReady, serviceId);
  const roomLoading =
    !!serviceId && !room && !error && (!localMode || !cacheReady);
  const canOpenOutputs =
    !!room && room.service.id === serviceId && preparation.frameReady;
  const [previewService, setPreviewService] = useState("");
  useEffect(() => {
    if (canOpenOutputs) setPreviewService(serviceId);
  }, [canOpenOutputs, serviceId]);
  const showOutputs =
    canOpenOutputs ||
    (room?.service.id === serviceId && previewService === serviceId);
  useEffect(() => {
    if (!audioEnabled && audioDevice?.clientId === clientId.current)
      channel.current?.audioDevice(false);
  }, [audioEnabled, audioDevice, clientId]);
  const audioDownloads = useSlideDownloads(
    userId,
    audioRoom?.service.id,
    audioRoom?.items ?? [],
    item,
    localMode,
  );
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
      await offlinePresentations.put(userId, plan, room);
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
      : localMode && canPresent
        ? tr("Presenting on this device")
        : tr("Reconnecting; live controls paused");
  function edit() {
    if (!item) return;
    setError("");
    setLocalEditor(localMode);
    setEditingItem(structuredClone(item));
    setEditing(true);
    setEditorPresence("");
  }
  async function take(
    blank?: boolean,
    selection?: { item: DeckItem; slideId: string },
  ) {
    if (
      !room ||
      !canPresent ||
      sending.current ||
      (blank === undefined && (!selection || editing))
    )
      return false;
    if (localMode) {
      const next = localCue(
        room,
        live,
        blank !== undefined
          ? { blank, itemId: item?.id }
          : { itemId: selection!.item.id, slideId: selection!.slideId },
      );
      if (!next) return false;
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
    const socket = channel.current;
    if (!socket) return false;
    sending.current = true;
    setCuePending(true);
    setError("");
    try {
      const next = await socket.takeLive(
        blank !== undefined
          ? { revision: room.live.revision, blank, itemId: item?.id }
          : {
              revision: room.live.revision,
              itemId: selection!.item.id,
              slideId: selection!.slideId,
              itemRevision: selection!.item.record.revision,
              sourceHash: selection!.item.sourceHash,
            },
      );
      setRoom((current) => applyLive(current, next));
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      sending.current = false;
      setCuePending(false);
    }
  }
  async function runAutomation(reason: AutomationReason) {
    if (!room || !canPresent || room.service.id !== serviceId) return;
    if (localMode) {
      const target = automationTarget(room, live, reason);
      if (!target) return;
      const output = localCue(room, live, target);
      if (!output) return;
      if ("slideId" in target) {
        const targetItem = room.items.find(({ id }) => id === target.itemId);
        if (!targetItem) return;
        armed.current = null;
        setDirections([]);
        setItemId(target.itemId);
        setPreview(
          targetItem.slides.findIndex(({ id }) => id === target.slideId),
        );
        publishLocalOutput(output, { ...target, armed: null });
      } else publishLocalOutput(output, cursor);
      setLocalFrame({ serviceId, output });
    } else if (reason !== "timer" && !sending.current) {
      try {
        const next = await channel.current?.takeLive({
          revision: room.live.revision,
          automation: reason,
        });
        if (next) setRoom((current) => applyLive(current, next));
      } catch (e) {
        if (reason === "exit-loop") setError((e as Error).message);
      }
    }
  }
  const runAutomationRef = useRef(runAutomation);
  runAutomationRef.current = runAutomation;
  const localDeadline =
    localMode && canPresent && room?.service.id === serviceId && !live.blank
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
    armed.current = null;
    setDirections([]);
    if (key === "black" && !live.blank) void take(true);
    if (key === "exit-loop" && !live.blank && live.automation?.loop)
      void runAutomation("exit-loop");
  };
  const keys = useMemo(
    () => loopKeys((key) => dispatchKey.current(key)),
    [serviceId],
  );
  useEffect(() => () => keys.cancel(), [keys]);
  const looping = !live.blank && !!live.automation?.loop;
  useOutputNavigation(serviceId, controlKey, (key) =>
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
      room.service.id !== serviceId
    ) {
      setDirections([]);
      return;
    }
    if (busy || cuePending || sending.current || remoteCue) return;
    const direction = directions[0];
    setDirections((current) => current.slice(1));
    const cue = armed.current;
    const next = moveSlide(
      room.items,
      {
        itemId: item.id,
        slideId: chosen?.id ?? null,
        armed:
          cue?.itemId === item.id && cue.slideId === (chosen?.id ?? null)
            ? cue.direction
            : null,
      },
      direction,
    );
    if (!next) return;
    const nextItem = room.items.find((i) => i.id === next.itemId)!;
    setItemId(next.itemId);
    setPreview(
      Math.max(
        0,
        nextItem.slides.findIndex((slide) => slide.id === next.slideId),
      ),
    );
    armed.current = next.armed
      ? { itemId: next.itemId, slideId: next.slideId, direction: next.armed }
      : null;
    if (next.show && next.slideId)
      void take(undefined, { item: nextItem, slideId: next.slideId }).then(
        (ok) => {
          if (!ok) {
            setDirections([]);
            armed.current = {
              itemId: next.itemId,
              slideId: next.slideId,
              direction,
            };
          }
        },
      );
  }, [
    directions,
    cuePending,
    remoteCue,
    editing,
    settings,
    themes,
    planDialog,
    session,
    room,
    item,
    chosen,
    canPresent,
    localMode,
    live,
    busy,
    serviceId,
  ]);
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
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
        !!document.querySelector("dialog[open], [popover]:popover-open");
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
      <div className="slides-app" data-appearance={appearance}>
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
            {services.find((s) => s.id === serviceId)?.title}
          </span>
          <AccountToolbar
            beforeLeave={leaveDraft}
            beforeApps={
              <>
                <span
                  className="slides-audio-toolbar-slot"
                  ref={setAudioToolbarSlot}
                >
                  {(!audioRoom || !audioToolbarSlot) && (
                    <SlideAudioToggle disabled />
                  )}
                </span>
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
                themes || busy || (localMode ? !themeCatalog : !connected)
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
              reload={() => reloadPlan(adding.id)}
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
        {localMode && cacheReady && !serviceId && !savedServices.length && (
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
              showItems={sidebarItems}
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
                    <SidebarBack onClick={() => setSidebarItems(false)} />
                  }
                  key={serviceId}
                  room={room}
                  loading={roomLoading}
                  placeholder={<SlidePlaceholders />}
                  selected={item?.id}
                  canReorder={
                    !!room &&
                    canPlan &&
                    !busy &&
                    !editing &&
                    !room.service.archivedAt &&
                    (connected || localMode)
                  }
                  canAdd={
                    canPlan &&
                    !!room &&
                    !busy &&
                    !room.service.archivedAt &&
                    (localMode
                      ? cacheReady && storedRoom
                      : connected && !draftMode)
                  }
                  canEdit={
                    canPlan &&
                    !!room &&
                    connected &&
                    !draftMode &&
                    !busy &&
                    !room.service.archivedAt
                  }
                  choose={async (id) => {
                    if (!(await leaveDraft())) return;
                    armed.current = null;
                    setDirections([]);
                    setItemId(id);
                    setPreview(0);
                    sidebar?.closeSmall();
                  }}
                  add={() => void openAdd()}
                  edit={(id) => void openEditPlanItem(id)}
                  duplicate={(id) => void duplicateItem(id)}
                  remove={openDelete}
                  reorder={(itemIds, revision) => {
                    if (!room) return;
                    const service = room.service.id;
                    if (localMode) {
                      setBusy(true);
                      void saveOrder(userId, service, revision, itemIds)
                        .then((p) => {
                          setSavedRoom((current) =>
                            current?.service.id === service
                              ? {
                                  ...current,
                                  service: {
                                    ...current.service,
                                    revision: p.revision,
                                  },
                                  items: projectItems(current.items, p),
                                }
                              : current,
                          );
                        })
                        .catch((e) => setError(e.message))
                        .finally(() => setBusy(false));
                      return;
                    }
                    setRoom((current) =>
                      current?.service.id === service
                        ? {
                            ...current,
                            items: itemIds
                              .map((id) =>
                                current.items.find((item) => item.id === id)!,
                              )
                              .filter(Boolean),
                          }
                        : current,
                    );
                    void changePlan(room.service.id, "plan-order", "PUT", {
                      revision,
                      itemIds,
                    }).catch(async (e) => {
                      setError(e.message);
                      try {
                        await reloadPlan(service);
                      } catch {
                        /* Keep the connection error visible. */
                      }
                    });
                  }}
                />
              }
            />
          </Sidebar>
          {serviceId && (
            <>
              <div className="slides-center">
                <section className="slides-work">
                  {editing && editingItem ? (
                    <PresentationAssets.Provider
                      value={draftMode ? preparation.assets : null}
                    >
                      <SlideEditor
                        key={editingItem.id}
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
                          draftMode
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
                        mediaToken={draftMode ? "" : (token ?? "")}
                        sidebar={formatSidebar}
                        presence={setEditorPresence}
                        done={() => {
                          void leaveDraft();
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
                          setEditorPresence("");
                        }}
                        previewAudioRemoval={setAudioRemovalItemId}
                        saveAudioActions={async (data, revision) => {
                          const id = editingItem.id;
                          const saved = await saveSlideChange(editingItem, {
                            kind: "audio-actions",
                            revision,
                            data,
                          });
                          setRoom((current) =>
                            current?.service.id === serviceId
                              ? {
                                  ...current,
                                  items: current.items.map((entry) =>
                                    entry.id === id &&
                                    (entry.audioRevision ?? 0) < saved.revision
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
                        }}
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
                        <button
                          disabled={
                            !item ||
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
                      </div>
                      {item?.warnings.map((w) => (
                        <p className="slide-warning" key={w}>
                          <span>{localizeMessage(w)}</span>
                          {w === chartChangedWarning && (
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
                              const timing = item
                                ? itemTiming(item)?.slides[slide.id]
                                : undefined;
                              const countdown = timing?.countdown;
                              return (
                                <button
                                  className={
                                    "slide-tile" +
                                    (live.itemId === item?.id &&
                                    live.slideId === slide.id &&
                                    !live.blank
                                      ? " is-live"
                                      : "")
                                  }
                                  key={slide.id}
                                  ref={preview === n ? selectedTile : undefined}
                                  aria-pressed={preview === n}
                                  onClick={() => {
                                    armed.current = null;
                                    setDirections([]);
                                    setPreview(n);
                                  }}
                                  onDoubleClick={() => {
                                    if (editing || busy || !canPresent || !item)
                                      return;
                                    armed.current = null;
                                    setDirections([]);
                                    setPreview(n);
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
                                        v1: slide.section
                                          ? `: ${slide.section}`
                                          : "",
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
                                    {slide.section ? ` · ${slide.section}` : ""}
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
                {audioRoom && (
                  <SlideAudioContext.Provider value={audioDownloads.context}>
                    <SlideAudioDock
                      key={serviceId}
                      items={audioRoom.items}
                      audioRemovalItemId={audioRemovalItemId}
                      selected={item}
                      live={live}
                      connected={connected}
                      device={
                        audioDevice?.serviceId === serviceId
                          ? audioDevice
                          : null
                      }
                      clientId={clientId.current}
                      toolbarSlot={audioToolbarSlot}
                      claim={(active) => channel.current?.audioDevice(active)}
                    />
                  </SlideAudioContext.Provider>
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
                {editing ? (
                  <div ref={setFormatSidebar} />
                ) : (
                  <>
                    <OutputPreviews
                      outputs={outputs}
                      themes={outputThemes}
                      output={displayed}
                      assets={preparation.assets}
                      serviceId={serviceId}
                      controlKey={controlKey}
                      ready={showOutputs}
                      videoEnded={previewVideoEnded}
                    />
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
                        onClick={() => navigate(-1)}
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
                        onClick={() => navigate(1)}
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
                    {live.automation && (
                      <LiveTiming
                        frame={live}
                        exit={() => void runAutomation("exit-loop")}
                      />
                    )}
                    <WallClock />
                  </>
                )}
              </aside>
            </>
          )}
        </div>
      </div>
      <SlideThemes
        ref={themeEditor}
        open={themes}
        catalog={themeCatalog}
        update={updateThemes}
        token={token ?? ""}
        connected={connected || offline}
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
            canEditOutputs={canPlan && !localMode}
            offline={localMode}
          />,
          settingsSlot.target,
        )}
    </div>
  );
}

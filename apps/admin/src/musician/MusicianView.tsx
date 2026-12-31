import type { State as DeviceState } from "../slides/LocalControl";
import { MusicConnection } from "./MusicConnection";
import { draftsForPlanner, isNewPlan } from "../offline/plans";
import { savedServiceKey } from "../offline/store";
import { practiceSongs, songEvents } from "../offline/songs";
import { withTransfers } from "../offline/transfers";
import {
  SortableServiceItems,
  SortableChartItem,
} from "../SortableServiceItems";
import {
  saveOrder,
  cachedPlan,
  rememberPlan,
  planEvents,
} from "../offline/plans";
import { hasAppGrant } from "../access";
import { createPortal } from "react-dom";
import {
  accentStyle,
  defaultAccent,
  resolveTheme,
  useAccountAppearance,
  useWorkspaceTheme,
} from "../appearance";
import { t as tr } from "../i18n";
import { audioCache } from "../audio/range-cache";
import { downloadPracticeChart } from "../offline/practice-download";
import { useServiceCache } from "../offline/useServiceCache";
import {
  offlineServices,
  offlineChanges,
  offlineChanged,
  onOfflineRemoval,
  verifyService,
  type SavedService,
  type ChartSummary,
  type SavedPractice,
} from "../offline/store";
import { isConnectionError, reportOffline } from "../offline/account";
import {
  useBrowserBoolean,
  chartsLyricsOnlyKey,
  chartsTracksKey,
} from "../browser-setting";
import { CapoMenu } from "./CapoMenu";
import { AnnotationMenu } from "./AnnotationMenu";
import type { AnnotationOptions } from "./AnnotationLayer";
import { capoKey } from "./capo";
import { WorkspaceTabs } from "../WorkspaceNavigation";
import {
  ChartMusicMenu,
  ChartSongBrowser,
  ChartSongIcon,
} from "./ChartSongBrowser";
import {
  arrangementForKey,
  arrangementTracks,
  musicChoices,
  musicResource,
  selectTrack,
  practiceArrangement,
  summarizeArrangement,
} from "./chart-music";
import { Sidebar, SidebarLevels, SidebarBack, useSidebar } from "../Sidebar";
import { ServiceSelector } from "../slides/ServiceSelector";
import { SlidesIcon } from "../slides/SlidesIcon";
import { SidebarRow } from "../slides/SidebarRow";
import { AppIcon } from "../AppIcon";
import { useKeepAwake } from "../useKeepAwake";
import { useCurrentUser, useOfflineSession } from "../auth";
import {
  ChartControlsProvider,
  PedalControls,
  useChartAction,
} from "./ChartControls";

import { AppBrand, AccountToolbar } from "../AppHeader";
import {
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ServiceDetail, ServicePlan } from "@church/planning-model";
import type { Song } from "@church/music-model";
import { api, ApiError } from "../api";
import { useTrackDownloads, arrangementAudio } from "./ServiceAudioCache";
import { TrackSelector } from "./ChartMixerTabs";
import { AccentColorPicker } from "../AccentColorPicker";
import { useChartDisplayPreferences } from "../display-preferences";
import { useSyncStatus } from "../offline/PlanSync";
import { prepareAudioBeginning } from "../audio/preparation";
import { DownloadMenu } from "../DownloadMenu";
import { useSavedAudio } from "./ServiceAudioCache";

import { serviceAudioSaved, trackDownloaded } from "./offline-status";
import { RehearsalPlayer } from "../RehearsalPlayer";
import { ChartsPlayback } from "./charts-playback";
import { useAudioOptions } from "../audio/options";
import { FadeControl, PlaybackBar } from "../PlaybackBar";
import { useChartPads } from "./ChartPads";
import { ChartMixerTabs, type ChartMixerControls } from "./ChartMixerTabs";
import { ReaderMotion } from "./reader-motion";
import type { ReaderSelection, ReaderSong } from "./reader-pages";
import { MusicPage } from "./MusicPage";
import { chartIdentity } from "./annotations";
import "./musician.css";
import { SettingsAppearance } from "../SettingsView";
import {
  useWorkspaceSettings,
  type SettingsSection,
} from "../settings-navigation";
import { routeId, writeChartRoute } from "../routes";
function assignedSongs(items: ServiceDetail["items"]) {
  return items.filter(
    (item) => item.kind === "song" && item.songId && item.arrangementId,
  );
}

function practiceSongId() {
  return routeId("charts", "songs");
}

export function MusicianView(props: { exit: () => void }) {
  const user = useCurrentUser();
  return (
    <ChartControlsProvider key={user?.id}>
      <MusicianWorkspace {...props} />
    </ChartControlsProvider>
  );
}
function MusicianWorkspace({ exit }: { exit: () => void }) {
  const user = useCurrentUser()!,
    offline = useOfflineSession();

  const [snapshot, setSnapshot] = useState<SavedService | null>(null);
  const snapshotRef = useRef<SavedService | null>(null);
  const [downloads, setDownloads] = useState<ChartSummary<SavedService>[]>([]);
  const requestEpoch = useRef(0);
  const unavailable = (error: unknown) =>
    isConnectionError(error) ||
    (error instanceof ApiError && error.status >= 500);
  const readChart = <T,>(path: string) =>
    api<T>(path, "GET", undefined, AbortSignal.timeout(5000));
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void offlineServices
        .list(user.id)
        .then((value) => {
          if (active) setDownloads(value);
        })
        .catch(() => {});
    };
    const whenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    refresh();
    document.addEventListener("visibilitychange", whenVisible);
    offlineChanges.addEventListener("change", refresh);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", whenVisible);
      offlineChanges.removeEventListener("change", refresh);
    };
  }, [user.id]);

  const capoSaves = useRef<Promise<unknown>>(Promise.resolve());
  const [capos, setCapos] = useState<Record<string, number>>({});
  const [annotations, setAnnotations] = useState<AnnotationOptions>({
    enabled: false,
    tool: "pen",
    text: "",
    penColor: "#d94634",
    highlightColor: "#ffdf42",
    penThickness: 2.5,
    highlightThickness: 24,
  });
  const [annotationActions, setAnnotationActions] =
    useState<HTMLDivElement | null>(null);
  const preferencesView = useChartSettings(user.id, offline);
  const { display, tracksEnabled, appearance, accent, lyricsOnly } =
    preferencesView;
  const transition = useMemo(() => new ReaderMotion(), []);
  useEffect(() => () => transition.cancel(), [transition]);
  const [services, setServices] = useState<ServicePlan[]>([]),
    [plan, setPlan] = useState<ServiceDetail | null>(null),
    [song, setSong] = useState<{ itemId: string; song: Song } | null>(null);
  const [practice, setPractice] = useState<{
    song: Song;
    arrangementId: string;
    pdfs?: SavedPractice["pdfs"];
  } | null>(null);
  const [savedPractice, setSavedPractice] =
    useState<(Pick<SavedPractice, "song"> & { catalogOnly?: boolean })[]>();
  useEffect(() => {
    function synced(event: Event) {
      const fresh = (event as CustomEvent<Song>).detail;
      setPractice((old) =>
        old?.song.id === fresh.id ? { ...old, song: fresh } : old,
      );
      setSong((old) =>
        old?.song.id === fresh.id ? { ...old, song: fresh } : old,
      );
      setNeighbors((old) =>
        Object.fromEntries(
          Object.entries(old).map(([key, s]) => [
            key,
            s.id === fresh.id ? fresh : s,
          ]),
        ),
      );
      songCache.current.delete(fresh.id);
    }
    songEvents.addEventListener("synced", synced);
    return () => songEvents.removeEventListener("synced", synced);
  }, []);
  const [browse, setBrowse] = useState(() =>
    practiceSongId() ? "songs" : "services",
  );
  const [loadingPractice, setLoadingPractice] = useState(false);
  const chartPath = plan
    ? `/charts/services/${plan.id}`
    : practice
      ? `/charts/songs/${practice.song.id}`
      : "/charts";
  const chartCache = useServiceCache(
    user.id,
    plan?.id,
    plan?.revision,
    offline || !!snapshot,
  );
  const [preparedItem, setPreparedItem] = useState<string | null>(null);
  const [index, setIndex] = useState(0),
    [readerSelection, setReaderSelection] = useState<ReaderSelection>({
      itemId: "",
      page: 0,
    }),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [sidebarItems, setSidebarItems] = useState(
      () =>
        !!routeId("charts") ||
        !!new URLSearchParams(location.search).get("service"),
    );

  const [documentChoices, setDocumentChoices] = useState<
    Record<string, string | null>
  >({});
  const { uploads } = useSyncStatus();
  const preferences = useSyncStatus().charts.preferences;

  function chooseDocument(
    itemId: string,
    arrangementId: string,
    document: string | null,
  ) {
    preferences.choose(arrangementId, { document: document ?? "chart" });
    setDocumentChoices((old) => {
      if (!Object.hasOwn(old, itemId)) return old;
      const next = { ...old };
      delete next[itemId];
      return next;
    });
  }
  const sidebar = useSidebar();
  const currentPage = useRef<ReaderSelection>({ itemId: "", page: 0 });
  const [ordering, setOrdering] = useState(false);
  const canReorder =
    hasAppGrant(user, "plans") && !plan?.archivedAt && !ordering;
  function applyOrder(next: ServiceDetail) {
    if (next.id !== plan?.id) return;
    const songs = assignedSongs(next.items);
    setPlan(next);
    setIndex(
      Math.max(
        0,
        songs.findIndex((s) => s.id === currentPage.current.itemId),
      ),
    );
  }
  useEffect(() => {
    const sync = (e: Event) =>
      applyOrder((e as CustomEvent<ServiceDetail>).detail);
    planEvents.addEventListener("sync", sync);
    return () => planEvents.removeEventListener("sync", sync);
  }, [plan?.id]);
  async function reorder(itemIds: string[], revision: number) {
    if (!plan || !canReorder) return;
    setOrdering(true);
    const epoch = requestEpoch.current;
    try {
      const next = cacheOnly
        ? await saveOrder(user.id, plan.id, revision, itemIds)
        : await api<ServiceDetail>("/services/" + plan.id + "/order", "PUT", {
            revision,
            itemIds,
          });
      if (epoch === requestEpoch.current) applyOrder(next);
      if (!cacheOnly) void rememberPlan(user.id, next).catch(() => {});
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOrdering(false);
    }
  }
  const serviceSongs = assignedSongs(plan?.items ?? []);
  const queue = practice
    ? [
        {
          id: practice.song.id,
          songId: practice.song.id,
          arrangementId: practice.arrangementId,
          title: practice.song.title,
          songTitle: practice.song.title,
          scheduledKey: null,
        },
      ]
    : serviceSongs;
  const item = queue[index];
  const nextItem = queue[index + 1];
  const routeSelection = () => ({
    item: plan ? currentPage.current.itemId : undefined,
    arrangement: practice?.arrangementId,
    document:
      item && Object.hasOwn(documentChoices, item.id)
        ? (documentChoices[item.id] ?? "chart")
        : undefined,
    page: currentPage.current.page,
  });
  const settingsSlot = useWorkspaceSettings("charts");
  const settings = !!settingsSlot;
  const playback = useMemo(() => new ChartsPlayback(), []);
  const previousTrack = useSyncExternalStore(
    playback.subscribe,
    playback.snapshot,
    playback.snapshot,
  );
  const selectedPlayer = useSyncExternalStore(
    playback.subscribe,
    playback.selectedPlayer,
    playback.selectedPlayer,
  );
  const [fadeSeconds, setFadeSeconds] = useState(0);
  useEffect(() => {
    if (!fadeSeconds) return;
    const timer = window.setTimeout(
      () => setFadeSeconds(0),
      fadeSeconds * 1000,
    );
    return () => window.clearTimeout(timer);
  }, [fadeSeconds]);
  const cacheOnly = offline || !!snapshot;
  const remoteTime = useRef<DeviceState["trackTime"]>(undefined);
  const [following, setFollowing] = useState(false);
  const [remoteSong, setRemoteSong] = useState<string>();
  const onSession = useMemo(
    () => (state: DeviceState) => {
      remoteTime.current = state.trackTime;
      const time = state.trackTime;
      setRemoteSong(
        time && !state.musicRole && time.status === "playing"
          ? JSON.stringify([time.serviceId, time.itemId, time.trackId])
          : undefined,
      );
      setFollowing(state.mode === "remote" && !state.musicRole);
    },
    [],
  );
  const clock = useMemo(
    () => (following ? () => remoteTime.current : () => playback.trackTime()),
    [following, playback],
  );
  const playbackEnabled = tracksEnabled && !following;
  const audioOptions = useAudioOptions();
  useEffect(() => {
    setPreparedItem(null);
  }, [playbackEnabled]);
  const savedAudio = useSavedAudio(user.id, tracksEnabled);
  const [practiceVersion, refreshPractice] = useState(0);
  useEffect(
    () =>
      onOfflineRemoval((row) => {
        if (row.kind === "charts" && row.song) refreshPractice((n) => n + 1);
      }),
    [],
  );
  const practiceSaved =
    !!practice &&
    savedPractice?.some(
      ({ song, catalogOnly }) =>
        !catalogOnly &&
        song.arrangements.some((a) => a.id === practice.arrangementId),
    );
  useEffect(() => {
    if (!practice && !offline) return;
    let active = true;
    void offlineServices
      .practiceSummaries(user.id)
      .then(async (items) => {
        const combined: (Pick<SavedPractice, "song"> & {
          catalogOnly?: boolean;
        })[] = [...items];
        if (offline) {
          const catalog = await practiceSongs(
            user.id,
            hasAppGrant(user, "songs"),
          ).catch(() => []);
          const saved = new Set(items.map((row) => row.song.id));
          for (const song of catalog)
            if (!saved.has(song.id)) {
              const arrangements = song.arrangements.filter(
                (a) =>
                  a.chart.trim() ||
                  uploads.files.some((t) => t.arrangement === a.id),
              );
              if (arrangements.length)
                combined.push({
                  song: { ...song, arrangements },
                  catalogOnly: true,
                });
            }
          combined.sort((a, b) => a.song.title.localeCompare(b.song.title));
        }
        if (active) setSavedPractice(combined);
      })
      .catch(() => {
        if (active) setSavedPractice([]);
      });
    return () => {
      active = false;
    };
  }, [offline, user.id, savedAudio, practice, practiceVersion, uploads.files]);
  const practiceCatalog = savedPractice?.flatMap(({ song }) => {
    const arrangements = withTransfers(song, uploads.files).arrangements.map(
      summarizeArrangement,
    );
    return arrangements.length
      ? [
          {
            id: song.id,
            title: song.title,
            author: song.author,
            folderId: song.folderId,
            folderName: song.folderName,
            arrangements,
          },
        ]
      : [];
  });
  useLayoutEffect(() => () => playback.select(null), [playback]);
  useLayoutEffect(() => {
    playback.select(
      playbackEnabled ? { serviceId: plan?.id ?? "", itemId: item?.id } : null,
    );
  }, [playback, playbackEnabled, plan?.id, item?.id]);
  useEffect(() => {
    if (!previousTrack) return;
    const timer = window.setInterval(playback.collectTail, 100);
    return () => window.clearInterval(timer);
  }, [playback, previousTrack]);
  const [neighbors, setNeighbors] = useState<Record<string, Song>>({});
  const originalSong =
    practice?.song ??
    (song && song.itemId === item?.id ? song.song : neighbors[item?.id ?? ""]);
  const activeSong = useMemo(
    () => originalSong && withTransfers(originalSong, uploads.files),
    [originalSong, uploads.files],
  );
  const arrangement = activeSong?.arrangements.find(
    (a) => a.id === item?.arrangementId,
  );
  const activeKey = item?.scheduledKey ?? arrangement?.musicalKey;
  const [approaching, setApproaching] = useState<string>();
  const padCandidate =
    (approaching && approaching !== item?.id
      ? queue.find((entry) => entry.id === approaching)
      : undefined) ?? nextItem;
  const nextPadKey =
    padCandidate?.scheduledKey ??
    neighbors[padCandidate?.id ?? ""]?.arrangements.find(
      ({ id }) => id === padCandidate?.arrangementId,
    )?.musicalKey;
  const [mixerExpanded, setMixerExpanded] = useState(false);
  const [mixerTab, setMixerTab] = useState<ChartMixerControls["tab"]>("track");

  const emptyMixerId = useId();
  const pads = useChartPads({
    userId: user.id,
    song: item?.id,
    arrangementId: item?.arrangementId ?? undefined,
    musicalKey: activeKey,
    next:
      padCandidate?.arrangementId && nextPadKey
        ? { arrangementId: padCandidate.arrangementId, musicalKey: nextPadKey }
        : undefined,
    playbackEnabled,
    offline: cacheOnly,
    savedAudio,
    createPlayer: playback.createPlayer,
  });
  useEffect(
    () => pads.activate(mixerExpanded && mixerTab === "pad"),
    [mixerExpanded, mixerTab],
  );
  const chartMixer: ChartMixerControls = {
    expanded: mixerExpanded,
    toggle: () => setMixerExpanded((open) => !open),
    tab: pads.selector ? mixerTab : "track",
    selector: pads.selector,
    choose: setMixerTab,
    panel: pads.panel,
    button: pads.button,
    notice: pads.notice,
  };
  const activeCapoKey =
    plan && item ? capoKey(plan.id, item.id) : arrangement?.id;
  const songCache = useRef(new Map<string, Promise<Song>>());
  function loadSong(id: string) {
    if (snapshotRef.current) {
      const song = snapshotRef.current.songs[id];
      return song
        ? Promise.resolve(song)
        : Promise.reject(
            new Error(tr("This song is not in the downloaded service.")),
          );
    }
    let pending = songCache.current.get(id);
    if (!pending) {
      pending = readChart<Song>(`/songs/${id}`)
        .then((song) => {
          audioCache.registerSong(user.id, song);
          return song;
        })
        .catch((error) => {
          if (unavailable(error)) reportOffline();
          songCache.current.delete(id);
          throw error;
        });
      songCache.current.set(id, pending);
    }
    return pending;
  }
  useEffect(() => {
    let active = true;
    const order = [
      ...new Map(
        [
          serviceSongs[index],
          serviceSongs[index + 1],
          serviceSongs[index - 1],
          ...serviceSongs,
        ]
          .filter(Boolean)
          .map((item) => [item.id, item]),
      ).values(),
    ];
    let cursor = 0;
    const worker = async () => {
      while (active && cursor < order.length) {
        const adjacent = order[cursor++];
        if (!adjacent.songId) continue;
        try {
          const value = await loadSong(adjacent.songId);
          if (active)
            setNeighbors((old) =>
              old[adjacent.id] === value
                ? old
                : { ...old, [adjacent.id]: value },
            );
        } catch {
          /* The selected song reports its own loading error. */
        }
      }
    };
    for (let n = 0; n < Math.min(3, order.length); n++) void worker();
    return () => {
      active = false;
    };
  }, [plan]);
  useEffect(() => {
    let active = true;
    void (async () => {
      let list: ServicePlan[];
      try {
        list = offline
          ? (await offlineServices.list(user.id))
              .filter((record) => {
                try {
                  verifyService(record);
                  return true;
                } catch {
                  return false;
                }
              })
              .map((record) => record.service)
          : await readChart<ServicePlan[]>("/services?view=charts");
      } catch (error) {
        if (!unavailable(error)) throw error;
        reportOffline();
        list = (await offlineServices.list(user.id)).map(
          (record) => record.service,
        );
      }
      if (offline && hasAppGrant(user, "plans") && hasAppGrant(user, "songs")) {
        const drafts = await draftsForPlanner(user.id);
        const services = new Map(list.map((s) => [s.id, s]));
        for (const d of drafts)
          if (!d.isTemplate && (isNewPlan(d) || services.has(d.id)))
            services.set(d.id, d);
        list = [...services.values()];
      }
      if (!active) return;
      setServices(list);
      const id =
        plan?.id ||
        routeId("charts") ||
        new URLSearchParams(location.search).get("service");
      if (practiceSongId()) return;
      if (id && (!plan || (offline && !snapshotRef.current)))
        void selectService(id, true);
      if (offline && !list.length && !savedPractice?.length)
        setError(
          tr(
            "No services are cached for this account. Open a service while connected first.",
          ),
        );
    })().catch((error) => {
      if (active) setError(error.message);
    });
    return () => {
      active = false;
    };
  }, [
    offline,
    user.id,
    offline ? downloads : null,
    offline && !!savedPractice?.length,
  ]);
  useEffect(() => {
    let active = true;
    if (item?.songId && !practice) {
      setError("");
      void loadSong(item.songId)
        .then((value) => {
          if (active) {
            const arr = value.arrangements.find(
              (a) => a.id === item.arrangementId,
            );
            if (!arr)
              throw new Error(tr("Planned arrangement is unavailable."));
            setNeighbors((old) =>
              old[item.id] === value ? old : { ...old, [item.id]: value },
            );
            setSong({ itemId: item.id, song: value });
          }
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    }
    return () => {
      active = false;
    };
  }, [item?.id, snapshot, practice?.song.id]);
  useEffect(() => {
    if (error) transition.cancel();
  }, [error, transition]);
  useEffect(() => {
    if (!offline && snapshot)
      void selectService(snapshot.service.id, true, true);
  }, [offline, snapshot?.service.id]);
  useEffect(() => {
    const id = practiceSongId();
    if (id && (!practice || (offline && !practice.pdfs)))
      void selectPracticeSong(id, undefined, undefined, true);
  }, [offline, user.id]);
  async function selectPracticeSong(
    id: string,
    requestedArrangement?: string,
    document?: string | null,
    restore = false,
  ) {
    const epoch = ++requestEpoch.current;
    transition.cancel();
    setLoading(false);
    setSidebarItems(false);
    setBrowse("songs");
    setError("");
    const params = new URLSearchParams(location.search);
    const previous = practice?.song.id === id ? practice : null;
    if (!restore && !previous) writeChartRoute(`/charts/songs/${id}`);
    if (!previous) {
      setPractice(null);
      setLoadingPractice(true);
    }
    snapshotRef.current = null;
    setSnapshot(null);
    setPlan(null);
    setPreparedItem(null);
    try {
      const saved = offline
        ? await offlineServices.getPractice(user.id, id)
        : undefined;
      const local = offline
        ? (savedPractice?.find((s) => s.song.id === id && s.catalogOnly)
            ?.song ??
          (await practiceSongs(user.id, hasAppGrant(user, "songs"))).find(
            (s) => s.id === id,
          ))
        : undefined;
      if (offline && !saved && !previous && !local)
        throw new Error(tr("This song is not downloaded on this device."));
      const detail =
        previous?.song ??
        (local && uploads.files.some((t) => t.songId === id)
          ? local
          : saved?.song) ??
        local ??
        (await readChart<Song>(`/songs/${id}`));
      if (epoch !== requestEpoch.current) return;
      audioCache.registerSong(user.id, detail);
      const arr = practiceArrangement(
        detail.arrangements,
        requestedArrangement ??
          (restore
            ? (params.get("arrangement") ?? undefined)
            : previous?.arrangementId),
      );
      if (!arr) throw new Error(tr("This song has no available arrangement."));
      const restoredDocument = restore ? params.get("document") : undefined;
      const choice =
        document !== undefined
          ? undefined
          : restoredDocument === "chart"
            ? null
            : (restoredDocument ??
              (previous?.arrangementId === arr.id
                ? documentChoices[id]
                : undefined));
      setDocumentChoices(choice === undefined ? {} : { [id]: choice });
      if (document !== undefined)
        preferences.choose(arr.id, { document: document ?? "chart" });
      setIndex(0);
      currentPage.current = {
        itemId: id,
        page: restore ? Math.max(0, Number(params.get("page")) || 0) : 0,
      };
      setReaderSelection(currentPage.current);
      setPractice({
        song: detail,
        arrangementId: arr.id,
        pdfs: saved?.pdfs ?? previous?.pdfs,
      });
      if (!restore)
        writeChartRoute(`/charts/songs/${id}`, {
          arrangement: arr.id,
          document: choice === null ? "chart" : choice,
        });
    } catch (error) {
      if (epoch === requestEpoch.current) {
        if (unavailable(error)) reportOffline();
        setError((error as Error).message);
      }
    } finally {
      if (epoch === requestEpoch.current) setLoadingPractice(false);
    }
  }
  async function selectService(id: string, restore = false, resume = false) {
    const epoch = ++requestEpoch.current;
    if (!resume) {
      transition.cancel();
      setPractice(null);
      setLoadingPractice(false);
      setBrowse("services");
      songCache.current.clear();
      setNeighbors({});
      setDocumentChoices({});
      setLoading(true);
      setError("");
      setPlan(null);
      setSong(null);
    }
    try {
      await capoSaves.current;
      if (epoch !== requestEpoch.current) return;
      if (!resume) {
        snapshotRef.current = null;
        setSnapshot(null);
      }
      let next: ServiceDetail, preferences: Record<string, number>;
      let saved: SavedService | null = null;
      try {
        if (offline) throw new TypeError(tr("Offline"));
        [next, preferences] = await Promise.all([
          readChart<ServiceDetail>(`/services/${id}?view=charts`),
          readChart<Record<string, number>>(
            `/chart-preferences/services/${id}`,
          ),
        ]);
      } catch (error) {
        if (!unavailable(error)) throw error;
        if (resume) {
          if (epoch === requestEpoch.current) reportOffline();
          return;
        }
        saved = await offlineServices.get(user.id, id);
        const local = hasAppGrant(user, "plans")
          ? await cachedPlan(user.id, id).catch(() => undefined)
          : undefined;
        if (
          local &&
          !local.isTemplate &&
          hasAppGrant(user, "songs") &&
          (saved || isNewPlan(local))
        ) {
          const ids = new Set(local.items.map((i) => i.songId));
          const songs = { ...saved?.songs };
          for (const song of await practiceSongs(user.id, true))
            if (ids.has(song.id)) {
              const previous = songs[song.id];
              songs[song.id] = previous
                ? {
                    ...song,
                    arrangements: song.arrangements.map((a) => ({
                      ...a,
                      resources:
                        previous.arrangements.find((p) => p.id === a.id)
                          ?.resources ?? a.resources,
                    })),
                  }
                : song;
            }
          saved = saved
            ? { ...saved, songs }
            : {
                key: savedServiceKey(user.id, id),
                user: user.id,
                version: 1,
                savedAt: new Date().toISOString(),
                service: local,
                songs,
                preferences: {},
                pdfs: {},
              };
        }
        if (!saved)
          throw new Error(
            tr(
              "This service is not cached on this device. Connect to open it.",
            ),
          );
        next =
          local && local.revision >= saved.service.revision
            ? local
            : saved.service;
        if (
          hasAppGrant(user, "plans") &&
          (!local || local.revision < saved.service.revision)
        )
          await rememberPlan(user.id, next).catch(() => {});
        preferences = saved.preferences;
        reportOffline();
      }
      if (epoch !== requestEpoch.current) return;
      if (!saved) {
        if (hasAppGrant(user, "plans"))
          void rememberPlan(user.id, next).catch(() => {});
        const cached = await offlineServices.get(user.id, id).catch(() => null);
        preferences = { ...preferences, ...cached?.pendingPreferences };
      }
      if (epoch !== requestEpoch.current) return;
      if (resume) {
        songCache.current.clear();
        setNeighbors((old) =>
          Object.fromEntries(
            next.items.flatMap((entry) => {
              const previous = old[entry.id];
              return previous?.id === entry.songId
                ? [[entry.id, previous]]
                : [];
            }),
          ),
        );
        setSong(null);
        setError("");
      }
      snapshotRef.current = saved;
      setSnapshot(saved);
      if (saved)
        setNeighbors(
          Object.fromEntries(
            next.items.flatMap((item) =>
              item.songId && saved!.songs[item.songId]
                ? [[item.id, saved!.songs[item.songId]]]
                : [],
            ),
          ),
        );
      setCapos((old) => ({
        ...old,
        ...Object.fromEntries(
          next.items.map(({ id: itemId }) => [
            capoKey(id, itemId),
            preferences[itemId] ?? 0,
          ]),
        ),
      }));
      setPlan(next);
      const songs = assignedSongs(next.items);
      if (resume) {
        const previous = currentPage.current.itemId || item?.id;
        const selected = songs.findIndex((entry) => entry.id === previous);
        if (selected >= 0) setIndex(selected);
        else {
          setIndex(0);
          currentPage.current = { itemId: songs[0]?.id ?? "", page: 0 };
          setReaderSelection(currentPage.current);
        }
        return;
      }
      const params = new URLSearchParams(location.search);
      const itemId = restore ? params.get("item") : null;
      const selected = Math.max(
        0,
        songs.findIndex((item) => item.id === itemId),
      );
      const document = restore ? params.get("document") : null;
      if (document && songs[selected])
        setDocumentChoices({
          [songs[selected].id]: document === "chart" ? null : document,
        });
      setIndex(selected);
      currentPage.current = {
        itemId: songs[selected]?.id ?? "",
        page: restore ? Math.max(0, Number(params.get("page")) || 0) : 0,
      };
      setReaderSelection(currentPage.current);
      if (!restore) writeChartRoute(`/charts/services/${id}`);
      setSidebarItems(true);
    } catch (e) {
      if (epoch !== requestEpoch.current) return;
      if (
        resume &&
        e instanceof ApiError &&
        [401, 403, 404].includes(e.status)
      ) {
        snapshotRef.current = null;
        setSnapshot(null);
        setPlan(null);
      }
      setError((e as Error).message);
    } finally {
      if (epoch === requestEpoch.current) setLoading(false);
    }
  }
  function navigate(
    n: number,
    last = false,
    swiped = false,
    document?: string | null,
  ) {
    if (!plan || n < 0 || n >= queue.length) return;
    if (!swiped) transition.cancel();
    const target = queue[n];
    setIndex(n);
    if (document !== undefined && target.arrangementId)
      chooseDocument(target.id, target.arrangementId, document);
    writeChartRoute(chartPath, {
      item: target.id,
      document:
        document === undefined && Object.hasOwn(documentChoices, target.id)
          ? (documentChoices[target.id] ?? "chart")
          : undefined,
    });
    currentPage.current = { itemId: target.id, page: last ? -1 : 0 };
    setReaderSelection(currentPage.current);
    setSidebarItems(true);
  }
  // Follow a new track once. A musician can still browse ahead manually.
  useEffect(() => {
    const time = remoteTime.current;
    if (
      !remoteSong ||
      !time ||
      !preferencesView.showLine ||
      !preferencesView.autoTurn ||
      !plan ||
      time.serviceId !== plan.id ||
      annotations.enabled ||
      settings ||
      !following
    )
      return;
    const n = queue.findIndex(
      (entry) =>
        entry.id === time.itemId && entry.arrangementId === time.arrangementId,
    );
    if (n >= 0 && n !== index) navigate(n);
  }, [
    remoteSong,
    following,
    plan?.id,
    preferencesView.showLine,
    preferencesView.autoTurn,
  ]);
  useChartAction("previous-song", () => {
    if (!annotations.enabled) navigate(index - 1);
  });
  useChartAction("next-song", () => {
    if (!annotations.enabled) navigate(index + 1);
  });
  const nextTrack = nextItem?.arrangementId
    ? preferences.choices[nextItem.arrangementId]?.track
    : undefined;
  useEffect(() => {
    const controller = new AbortController();
    if (
      tracksEnabled &&
      !offline &&
      !snapshot &&
      preparedItem === item?.id &&
      nextItem?.songId &&
      nextItem.arrangementId
    ) {
      void api<Song>(`/songs/${nextItem.songId}`)
        .then(async (song) => {
          controller.signal.throwIfAborted();
          const next = song.arrangements.find(
            (arrangement) => arrangement.id === nextItem.arrangementId,
          );
          const files = next
            ? arrangementAudio(next, nextTrack, nextItem.scheduledKey)
            : [];
          if (files.length)
            await prepareAudioBeginning(files, controller.signal);
        })
        .catch(() => {
          // Preloading is best effort. Playback retries on demand.
        });
    }
    return () => controller.abort();
  }, [
    tracksEnabled,
    offline,
    snapshot,
    preparedItem,
    item?.id,
    nextItem?.songId,
    nextItem?.arrangementId,
    nextItem?.scheduledKey,
    nextTrack,
  ]);
  const serviceAudio = useMemo(() => {
    if (!plan) return [];
    return plan.items.flatMap((entry) => {
      if (entry.kind !== "song" || !entry.arrangementId) return [];
      const value =
        neighbors[entry.id] ??
        (song?.itemId === entry.id ? song.song : undefined);
      const arrangement = value?.arrangements.find(
        ({ id }) => id === entry.arrangementId,
      );
      if (!arrangement) return [null];
      return [
        {
          target: {
            arrangementId: arrangement.id,
            musicalKey: entry.scheduledKey ?? arrangement.musicalKey,
          },
          tracks: arrangementTracks(
            arrangementForKey(arrangement, entry.scheduledKey),
          ),
        },
      ];
    });
  }, [plan, neighbors, song]);
  const serviceEntries = serviceAudio.filter((entry) => entry !== null);
  const currentTarget =
    arrangement && activeKey
      ? { arrangementId: arrangement.id, musicalKey: activeKey }
      : undefined;
  const offlineResources = serviceAudio.includes(null)
    ? null
    : [
        ...new Map(
          serviceEntries.flatMap(({ tracks }) =>
            tracks.flatMap(({ resources }) =>
              resources.map((resource) => [resource.id, resource] as const),
            ),
          ),
        ).values(),
      ];
  const trackPads = currentTarget ? pads.resourcesFor([currentTarget]) : [];
  const servicePads = pads.resourcesFor(
    serviceEntries
      .filter(({ tracks }) => tracks.length)
      .map(({ target }) => target),
  );
  const downloadedTargets = serviceEntries
    .filter(({ tracks }) =>
      tracks.some(({ resources }) => trackDownloaded(resources, savedAudio)),
    )
    .map(({ target }) => target);
  if (
    currentTarget &&
    arrangement &&
    arrangementTracks(arrangementForKey(arrangement, item?.scheduledKey)).some(
      ({ resources }) => trackDownloaded(resources, savedAudio),
    )
  )
    downloadedTargets.push(currentTarget);
  const pendingPads = pads
    .resourcesFor(downloadedTargets)
    .filter((part) => !serviceAudioSaved([part], savedAudio));
  const practiceChart = practice
    ? (signal: AbortSignal) =>
        downloadPracticeChart(
          user.id,
          practice.song,
          practice.arrangementId,
          signal,
        )
    : undefined;
  const trackDownloads = useTrackDownloads(
    playbackEnabled && !cacheOnly,
    pendingPads,
    practiceChart,
  );
  const activeArrangement = arrangement;
  function audioFor(
    item: (typeof queue)[number] | undefined,
    arrangement: typeof activeArrangement,
  ) {
    const activeKey = item?.scheduledKey ?? arrangement?.musicalKey;
    const tracks = arrangement
      ? arrangementTracks(
          arrangementForKey(arrangement, item?.scheduledKey),
          (files) => !cacheOnly || serviceAudioSaved(files, savedAudio),
        )
      : [];
    const track = arrangement
      ? selectTrack(
          tracks,
          activeKey ?? arrangement.musicalKey,
          preferences.choices[arrangement.id]?.track,
        )
      : undefined;
    const trackReady = preferences.ready || tracks.length < 2;
    const audioArrangement =
      arrangement && track
        ? { ...arrangement, resources: track.resources }
        : undefined;

    return { tracks, track, trackReady, audioArrangement };
  }

  const currentAudio = audioFor(item, arrangement);
  const { audioArrangement } = currentAudio;
  const readerSongs: ReaderSong[] = queue.map((entry) => {
    const value =
      practice?.song ??
      neighbors[entry.id] ??
      (song?.itemId === entry.id ? song.song : undefined);
    const original =
      value &&
      withTransfers(value, uploads.files).arrangements.find(
        (a) => a.id === entry.arrangementId,
      );
    const arr = original && arrangementForKey(original, entry.scheduledKey);
    const musicalKey = entry.scheduledKey ?? arr?.musicalKey;
    const capo =
      capos[plan ? capoKey(plan.id, entry.id) : (arr?.id ?? "")] ?? 0;
    const saved = arr ? preferences.choices[arr.id]?.document : undefined;
    const override = documentChoices[entry.id];
    const chosen =
      override !== undefined ? override : saved === "chart" ? null : saved;
    const ready =
      !!arr &&
      (preferences.ready ||
        override !== undefined ||
        musicChoices(summarizeArrangement(arr)).length < 2);
    return {
      capo,
      lyricsOnly,
      localPdfs: uploads.files.filter(
        (t) => t.kind === "pdf" && t.arrangement === arr?.id,
      ),
      pdfs: snapshot?.pdfs ?? (offline ? practice?.pdfs : undefined),
      musicalKey,
      sourceKey: arr?.musicalKey,
      itemId: entry.id,
      ready,
      resourceId: ready ? musicResource(arr, chosen, lyricsOnly, capo) : null,
      trackTimings: arr?.trackTimings,
      chart: arr?.chart ?? "",
      arrangementId: arr?.id,
      albumArt:
        display.showAlbumArt && arr?.albumArtVersion
          ? { arrangementId: arr.id, version: arr.albumArtVersion }
          : undefined,
      title: value?.title ?? entry.songTitle ?? tr("Song"),
      identity: arr ? `${arr.id}:${chartIdentity(arr.chart)}` : entry.id,
      arrangementInfo: arr
        ? tr("{v0} · Key {v1}{v2}{v3} · {v4}", {
            v0: arr.name,
            v1: musicalKey,
            v2: capo ? tr(" · Capo {v0}", { v0: capo }) : "",
            v3: arr.bpm ? ` · ${arr.bpm} BPM` : "",
            v4: arr.timeSignature,
          })
        : "",
    };
  });

  const activeItem = item;
  const placeholder = (
    otherTrack: ReturnType<typeof playback.previousControls>,
  ) => (
    <div aria-hidden="true" inert className="musician-audio next-audio-preview">
      <section className="player musician-player">
        <PlaybackBar
          previousTrack={otherTrack}
          dock
          padButton={
            pads.button ? (
              <button type="button" disabled className="secondary">
                <AppIcon name="pianoKeys" />
              </button>
            ) : null
          }
        />
      </section>
    </div>
  );
  function renderDock(
    id: string | undefined,
    visible: boolean,
    finish?: () => void,
  ) {
    if (following) return placeholder(undefined);
    const current = activeItem?.id === id;
    const otherTrack =
      plan && id
        ? playback.previousControls(plan.id, id, activeItem?.id)
        : undefined;
    // Paint the two neighboring mixers before native scrolling exposes them.
    // Audio engines are still only needed for visible or playing songs.
    const previewOnly =
      !current &&
      !visible &&
      !(plan && id && playback.playingItem(plan.id, id));
    if (
      previewOnly &&
      (!mixerExpanded || (id !== nextItem?.id && id !== queue[index - 1]?.id))
    )
      return placeholder(otherTrack);
    const item = current ? activeItem : queue.find((entry) => entry.id === id);
    const arrangement = current
      ? activeArrangement
      : item &&
        (
          neighbors[item.id] ??
          (song?.itemId === item.id ? song.song : undefined)
        )?.arrangements.find((a) => a.id === item.arrangementId);
    const { audioArrangement, tracks, track, trackReady } = current
      ? currentAudio
      : audioFor(item, arrangement);
    const target =
      arrangement && item
        ? {
            arrangementId: arrangement.id,
            musicalKey: item.scheduledKey ?? arrangement.musicalKey,
          }
        : undefined;
    const mixer: ChartMixerControls = current
      ? chartMixer
      : {
          ...chartMixer,
          ...(chartMixer.tab === "pad" ? pads.incomingMixer(target) : {}),
          notice: "",
          button:
            item && finish && pads.incomingButton(item.id, target, finish),
        };
    return (
      <footer className="musician-audio">
        {item && audioArrangement && track && trackReady ? (
          <RehearsalPlayer
            key={[item.id, audioArrangement.id, track.id].join(":")}
            arrangement={audioArrangement}
            chartMixer={mixer}
            trackSelector={
              <TrackSelector
                choices={tracks.map(({ id, kind, resources, musicalKey }) => ({
                  id,
                  name: tr("{v0} · {v1}", {
                    v0: kind === "stem" ? tr("Multitrack") : resources[0].name,
                    v1: musicalKey,
                  }),
                }))}
                selected={track.id}
                choose={(id) =>
                  preferences.choose(audioArrangement.id, { track: id })
                }
              />
            }
            onPrepared={(player) => {
              playback.trackPrepared(player, {
                serviceId: plan?.id ?? "",
                itemId: item.id,
                arrangementId: audioArrangement.id,
                trackId: track.id,
                musicalKey: track.musicalKey,
                title: item.title || item.songTitle || audioArrangement.name,
              });
              if (current) setPreparedItem(item.id);
            }}
            onTransportChange={playback.transportChanged}
            pedalsEnabled={current}
            createPlayer={playback.createPlayer}
            previousTrack={otherTrack}
            close={() => sidebar?.setOpen(true)}
            dock
            autoLoad
            previewOnly={previewOnly}
            audioMode={track.kind === "stem" ? "stems" : "practice"}
            cacheOnly={cacheOnly}
          />
        ) : (
          <section
            className={
              "player musician-player" + (mixerExpanded ? " expanded" : "")
            }
          >
            <div
              id={current ? emptyMixerId : undefined}
              className="player-mixer-viewport"
              inert={!mixerExpanded}
            >
              <div className="player-mixer-panel">
                <ChartMixerTabs {...mixer} />
                {mixer.tab === "pad" ? (
                  mixer.panel
                ) : (
                  <p className="pad-track-empty" role="status">
                    {track || (item && !arrangement && !error)
                      ? tr("Track loading...")
                      : tr("No track available for this arrangement and key.")}
                  </p>
                )}
              </div>
            </div>
            <PlaybackBar
              dock
              padButton={mixer.button}
              padNotice={mixer.notice}
              mixerAvailable
              expanded={mixerExpanded}
              mixerId={current ? emptyMixerId : undefined}
              toggleMixer={chartMixer.toggle}
              previousTrack={otherTrack}
            />
          </section>
        )}
      </footer>
    );
  }
  return (
    <div
      className="musician-app"
      data-custom-accent={accent ? "true" : undefined}
      data-chords-use-accent={display.chordsUseAccentColor}
      style={accentStyle(accent)}
    >
      <header className="musician-top" inert={settings} aria-hidden={settings}>
        <AppBrand app="charts" />
        <div>
          {plan && <small>{plan.title}</small>}
          {item && <h2>{item.title || item.songTitle}</h2>}
        </div>
        <AccountToolbar
          beforeApps={
            <>
              <MusicConnection playback={playback} onSession={onSession} />
              <DownloadMenu
                app="charts"
                disconnected={cacheOnly}
                available={!!plan || !!practice}
                key={practice?.arrangementId ?? plan?.id}
                working={chartCache.progress !== null}
                cancelContent={chartCache.cancel}
                changeContent={
                  practice
                    ? async (clear, signal) => {
                        if (clear)
                          await offlineServices.removePractice(
                            user.id,
                            practice.song.id,
                            practice.arrangementId,
                          );
                        else
                          await practiceChart?.(
                            AbortSignal.any([
                              signal,
                              AbortSignal.timeout(600000),
                            ]),
                          );
                        refreshPractice((n) => n + 1);
                      }
                    : chartCache.change
                }
                content={
                  practice
                    ? practiceSaved
                      ? 1
                      : 0
                    : chartCache.cleared
                      ? 0
                      : snapshot ||
                          downloads.some(
                            (d) =>
                              d.service.id === plan?.id &&
                              d.service.revision === plan?.revision,
                          )
                        ? 1
                        : (chartCache.progress ?? 0)
                }
                downloads={trackDownloads}
                track={
                  tracksEnabled && audioArrangement
                    ? {
                        resources: audioArrangement.resources,
                        arrangementIds: [audioArrangement.id],
                        pads: trackPads,
                        chart: practiceChart,
                      }
                    : undefined
                }
                service={
                  plan && tracksEnabled
                    ? {
                        resources: offlineResources,
                        pads: servicePads,
                        arrangementIds: queue.flatMap(({ arrangementId }) =>
                          arrangementId ? [arrangementId] : [],
                        ),
                      }
                    : undefined
                }
                savedAudio={savedAudio}
                cacheOnly={cacheOnly}
              />
              <AnnotationMenu
                options={annotations}
                disabled={settings || !arrangement}
                change={(update) =>
                  setAnnotations((options) => ({ ...options, ...update }))
                }
                actionsRef={setAnnotationActions}
              />
              <CapoMenu
                musicalKey={activeKey}
                value={capos[activeCapoKey ?? ""] ?? 0}
                disabled={annotations.enabled || !arrangement?.chart.trim()}
                change={(value) => {
                  if (!activeCapoKey || !item || !arrangement?.chart.trim())
                    return;
                  transition.cancel();
                  setCapos((old) => ({
                    ...old,
                    [activeCapoKey]: value,
                  }));
                  setDocumentChoices((old) => ({ ...old, [item.id]: null }));
                  setReaderSelection({ itemId: item.id, page: 0 });
                  if (!plan) return;
                  const path = `/chart-preferences/services/${plan.id}/items/${item.id}`;
                  capoSaves.current = capoSaves.current
                    .then(async () => {
                      const stored = await offlineServices
                        .updatePreference(
                          user.id,
                          plan.id,
                          item.id,
                          value,
                          true,
                        )
                        .catch(() => false);
                      if (stored) {
                        offlineChanged();
                        return;
                      }
                      if (offline) throw new Error();
                      await api(path, "PATCH", { capo: value });
                    })
                    .catch(() => {
                      setError(
                        tr(
                          "Transpose could not be saved. Check your connection and select the value again.",
                        ),
                      );
                    });
                }}
              />
            </>
          }
        />
      </header>
      <div className="charts-layout" inert={settings} aria-hidden={settings}>
        <Sidebar>
          <SidebarLevels
            showItems={sidebarItems}
            services={
              <div className="charts-browse">
                <WorkspaceTabs
                  label={tr("Browse Charts")}
                  items={[
                    { id: "services", label: tr("Services") },
                    { id: "songs", label: tr("Songs") },
                  ]}
                  value={browse}
                  choose={setBrowse}
                />
                <div
                  className="charts-browse-services"
                  hidden={browse !== "services"}
                >
                  <ServiceSelector
                    services={services.filter((s) => !s.isTemplate)}
                    selected={plan?.id ?? ""}
                    disabled={loading}
                    choose={(id) => {
                      if (plan?.id === id) {
                        setSidebarItems(true);
                        writeChartRoute(`/charts/services/${id}`, {
                          ...routeSelection(),
                        });
                      } else void selectService(id);
                    }}
                  />
                </div>
                <div
                  className="charts-browse-songs"
                  hidden={browse !== "songs"}
                >
                  <ChartSongBrowser
                    active={browse === "songs"}
                    offline={offline}
                    saved={practiceCatalog}
                    selected={practice?.song.id}
                    arrangementId={practice?.arrangementId}
                    resourceId={readerSongs[index]?.resourceId ?? null}
                    choose={(id, arrangementId, resourceId) => {
                      void selectPracticeSong(id, arrangementId, resourceId);
                      sidebar?.closeSmall();
                    }}
                  />
                </div>
              </div>
            }
            items={
              <div
                className="charts-items"
                role="group"
                aria-label={plan?.title ?? tr("Order of Service")}
              >
                <SidebarBack onClick={() => setSidebarItems(false)} />
                <SortableServiceItems
                  sidebar
                  ids={plan?.items.map((i) => i.id) ?? []}
                  revision={plan?.revision ?? 0}
                  disabled={!canReorder}
                  reorder={reorder}
                >
                  {plan?.items.map((entry) => {
                    if (entry.kind === "song") {
                      const rowIndex = queue.findIndex(
                        (song) => song.id === entry.id,
                      );
                      const arr = (
                        neighbors[entry.id] ??
                        (song?.itemId === entry.id ? song.song : undefined)
                      )?.arrangements.find(
                        ({ id }) => id === entry.arrangementId,
                      );
                      const title = entry.songTitle ?? entry.title;
                      return (
                        <SortableChartItem
                          key={entry.id}
                          id={entry.id}
                          disabled={!canReorder}
                        >
                          <SidebarRow
                            className="chart-song-row"
                            title={title}
                            icon={
                              <span role="img" aria-label={entry.kind}>
                                <ChartSongIcon
                                  arrangementId={entry.arrangementId}
                                  version={entry.albumArtVersion}
                                />
                              </span>
                            }
                            detail={
                              entry.arrangementId
                                ? tr("{v0}{v1}", {
                                    v0: entry.arrangementName ?? "",
                                    v1: entry.musicalKey
                                      ? tr(" · Key {v0}", {
                                          v0: entry.musicalKey,
                                        })
                                      : "",
                                  })
                                : tr("Song not assigned")
                            }
                            disabled={!canReorder && rowIndex < 0}
                            aria-disabled={rowIndex < 0}
                            selected={item?.id === entry.id}
                            onClick={() => {
                              if (rowIndex < 0) return;
                              navigate(rowIndex);
                              sidebar?.closeSmall();
                            }}
                          />
                          {arr && (
                            <ChartMusicMenu
                              title={title}
                              arrangement={summarizeArrangement(
                                arrangementForKey(arr, entry.scheduledKey),
                              )}
                              selected={readerSongs[rowIndex]?.resourceId}
                              choose={(resourceId) => {
                                navigate(rowIndex, false, false, resourceId);
                                sidebar?.closeSmall();
                              }}
                            />
                          )}
                        </SortableChartItem>
                      );
                    }
                    return (
                      <SortableChartItem
                        key={entry.id}
                        id={entry.id}
                        disabled={!canReorder}
                      >
                        <SidebarRow
                          title={entry.title}
                          detail=""
                          selected={false}
                          disabled={!canReorder}
                          aria-disabled="true"
                          tabIndex={-1}
                          className="chart-service-divider"
                          onClick={() => {}}
                          icon={
                            <span role="img" aria-label={entry.kind}>
                              <SlidesIcon name={entry.kind} />
                            </span>
                          }
                        />
                      </SortableChartItem>
                    );
                  })}
                </SortableServiceItems>
                {!plan?.items.length && (
                  <p className="workspace-list-empty">
                    {tr("No items in this service.")}
                  </p>
                )}
              </div>
            }
          />
        </Sidebar>
        <FadeControl.Provider
          value={{
            active: pads.active || !!selectedPlayer,
            fading: fadeSeconds > 0,
            start: () => {
              setFadeSeconds(audioOptions.seconds);
              pads.fadeAll();
              playback.fadeAll(audioOptions.seconds, audioOptions.eased);
            },
          }}
        >
          <div className="charts-main">
            <div className="musician-workspace">
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              {loading && <p role="status">{tr("Loading service…")}</p>}
              {loadingPractice && <p role="status">{tr("Loading song…")}</p>}
              {plan && item && !arrangement && !error && (
                <p role="status">{tr("Loading song…")}</p>
              )}
              {plan && !queue.length && !loading && (
                <p>{tr("No assigned songs in this service.")}</p>
              )}
              {(plan || practice) && item && (
                <MusicPage
                  key={chartPath}
                  userId={user.id}
                  offlineSnapshot={snapshot}
                  motion={transition}
                  onApproach={setApproaching}
                  audioDock={tracksEnabled ? renderDock : undefined}
                  serviceId={plan?.id ?? ""}
                  clock={preferencesView.showLine ? clock : undefined}
                  autoTurn={preferencesView.autoTurn}
                  selection={readerSelection}
                  songs={readerSongs}
                  onSelect={(itemId, page, resourceId) => {
                    const selected = queue.findIndex(
                      (entry) => entry.id === itemId,
                    );
                    if (
                      selected < 0 ||
                      readerSongs[selected].resourceId !== resourceId
                    )
                      return;
                    currentPage.current = { itemId, page };
                    setIndex(selected);
                    if (!settings)
                      writeChartRoute(chartPath, {
                        item: plan ? itemId : undefined,
                        arrangement: practice?.arrangementId,
                        document: Object.hasOwn(documentChoices, itemId)
                          ? (documentChoices[itemId] ?? "chart")
                          : undefined,
                        page,
                      });
                  }}
                  annotations={annotations}
                  annotationActions={annotationActions}
                />
              )}
            </div>
            {!item &&
              playbackEnabled &&
              pads.active &&
              renderDock(undefined, false)}
          </div>
        </FadeControl.Provider>
      </div>
      {settingsSlot &&
        createPortal(
          <ChartSettingsPanels
            page={settingsSlot.page}
            view={preferencesView}
          />,
          settingsSlot.target,
        )}
    </div>
  );
}

function useChartSettings(userId: string, offline: boolean, active = true) {
  const display = useChartDisplayPreferences(userId, offline);
  const keepAwake = useKeepAwake("charts", active);
  const [showLine, setShowLine] = useBrowserBoolean(
    "charts:show-line:" + userId,
    true,
  );
  const [autoTurn, setAutoTurn] = useBrowserBoolean(
    "charts:auto-turn:" + userId,
    false,
  );
  const [tracksEnabled] = useBrowserBoolean(chartsTracksKey, true);
  const theme = useWorkspaceTheme("charts");
  const accountAppearance = useAccountAppearance();
  const appearance = resolveTheme(
    theme.mode,
    accountAppearance.system,
    accountAppearance.appearance,
  );
  const inheritAccent = theme.mode === "epsilon";
  const accent = inheritAccent
    ? accountAppearance.accentColor
    : display.accentColor;
  const [lyricsOnly, setLyricsOnly] = useBrowserBoolean(
    chartsLyricsOnlyKey,
    false,
  );

  return {
    showLine,
    setShowLine,
    autoTurn,
    setAutoTurn,
    display,
    keepAwake,
    tracksEnabled,
    theme,
    appearance,
    inheritAccent,
    accent,
    lyricsOnly,
    setLyricsOnly,
  };
}

export function StandaloneChartsSettings({ page }: { page: SettingsSection }) {
  const user = useCurrentUser()!;
  const offline = useOfflineSession();
  const view = useChartSettings(user.id, offline, false);
  const panels = <ChartSettingsPanels page={page} view={view} />;
  return page === "pedals" ? (
    <ChartControlsProvider>{panels}</ChartControlsProvider>
  ) : (
    panels
  );
}

function ChartSettingsPanels({
  page,
  view,
}: {
  page: SettingsSection;
  view: ReturnType<typeof useChartSettings>;
}) {
  const {
    display,
    keepAwake,
    theme,
    appearance,
    inheritAccent,
    accent,
    lyricsOnly,
    setLyricsOnly,
  } = view;
  if (page === "pedals") return <PedalControls />;
  return (
    <div className="app-settings-group">
      <h2>{tr("Charts")}</h2>
      <SettingsAppearance
        value={theme.mode}
        change={theme.change}
        followEpsilon
      />
      <label className="app-setting-check">
        <input
          type="checkbox"
          checked={keepAwake.enabled}
          onChange={(event) => keepAwake.change(event.target.checked)}
        />
        {tr("Keep screen awake")}
      </label>
      {keepAwake.message && <p role="status">{keepAwake.message}</p>}
      <label className="app-setting-check">
        <input
          type="checkbox"
          checked={!lyricsOnly}
          onChange={(event) => setLyricsOnly(!event.target.checked)}
        />
        {tr("Show chords")}
      </label>
      <label className="app-setting-check">
        <input
          type="checkbox"
          checked={display.showAlbumArt}
          disabled={display.disabled}
          onChange={(event) =>
            void display.change({ showAlbumArt: event.target.checked })
          }
        />
        {tr("Show album art")}
      </label>
      <label className="app-setting-check">
        <input
          type="checkbox"
          checked={view.showLine}
          onChange={(e) => view.setShowLine(e.currentTarget.checked)}
        />
        {tr("Show current line during playback")}
      </label>
      {view.showLine && (
        <label className="app-setting-check">
          <input
            type="checkbox"
            checked={view.autoTurn}
            onChange={(e) => view.setAutoTurn(e.currentTarget.checked)}
          />
          {tr("Automatically turn pages")}
        </label>
      )}
      <AccentColorPicker
        color={accent}
        defaultColor={defaultAccent(appearance)}
        disabled={display.disabled || inheritAccent}
        change={(accentColor) => display.change({ accentColor })}
      />
      <label className="app-setting-check">
        <input
          type="checkbox"
          checked={display.chordsUseAccentColor}
          disabled={display.disabled}
          onChange={(event) =>
            void display.change({
              chordsUseAccentColor: event.target.checked,
            })
          }
        />
        {tr("Chords use accent color")}
      </label>
      {!theme.saved && (
        <p role="status">
          {tr(
            "Applied for this session. This browser could not save your preference.",
          )}
        </p>
      )}
      {display.error && (
        <p className="error" role="alert">
          {display.error}
        </p>
      )}
    </div>
  );
}

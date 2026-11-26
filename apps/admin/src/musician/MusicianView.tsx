import { t as tr } from "../i18n";
import { OfflineServiceSettings } from "../offline/OfflineServices";
import { useServiceCache } from "../offline/useServiceCache";
import {
  offlineServices,
  offlineChanges,
  verifyService,
  type SavedService,
} from "../offline/store";
import { isConnectionError, reportOffline } from "../offline/account";
import {
  useBrowserBoolean,
  chartsLightModeKey,
  chartsTracksKey,
} from "../browser-setting";
import { CapoMenu } from "./CapoMenu";
import { AnnotationMenu } from "./AnnotationMenu";
import type { AnnotationOptions } from "./AnnotationLayer";
import { capoKey } from "./capo";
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
  PedalCompatibilityInput,
  PedalCompatibilityStatus,
  useChartAction,
} from "./ChartControls";
import { AudioPartRouting } from "../AudioPartRouting";
import { AppBrand, AccountToolbar } from "../AppHeader";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ServiceDetail, ServicePlan } from "@church/planning-model";
import type { Song } from "@church/music-model";
import { api, ApiError } from "../api";
import {
  ServiceAudioCache,
  AudioDownloadSettings,
  arrangementAudio,
} from "./ServiceAudioCache";
import { prepareAudioBeginning } from "../audio/preparation";
import { audioCache } from "../audio/range-cache";
import type { SavedAudio } from "../audio/device-store";
import { serviceAudioSaved } from "./offline-status";
import { RehearsalPlayer } from "../RehearsalPlayer";
import { ChartsPlayback } from "./charts-playback";
import { StopPreviousTrack } from "./StopPreviousTrack";
import { ReaderMotion } from "./reader-motion";
import type { ReaderSelection } from "./reader-pages";
import { MusicPage } from "./MusicPage";
import { chartIdentity } from "./annotations";
import "./musician.css";
import { routeId, writeRoute } from "../routes";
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
  const [downloads, setDownloads] = useState<SavedService[]>([]);
  const requestEpoch = useRef(0);
  const unavailable = (error: unknown) =>
    isConnectionError(error) ||
    (error instanceof ApiError && error.status >= 500);
  const readChart = <T,>(path: string) =>
    api<T>(path, "GET", undefined, AbortSignal.timeout(5000));
  const savedTypes = useMemo(
    () => [
      ...new Map(
        downloads.flatMap((record) => record.types).map((t) => [t.id, t]),
      ).values(),
    ],
    [downloads],
  );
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
  const keepAwake = useKeepAwake("charts");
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
  const [tracksEnabled, setTracksEnabled] = useBrowserBoolean(
    chartsTracksKey,
    true,
  );
  const [lightMode, setLightMode] = useBrowserBoolean(
    chartsLightModeKey,
    false,
  );
  const [lyricsOnly, setLyricsOnly] = useState(false);
  const transition = useMemo(() => new ReaderMotion(), []);
  useEffect(() => () => transition.cancel(), [transition]);
  const [services, setServices] = useState<ServicePlan[]>([]),
    [plan, setPlan] = useState<ServiceDetail | null>(null),
    [song, setSong] = useState<{ itemId: string; song: Song } | null>(null);
  useServiceCache(user.id, plan?.id, plan?.revision, offline || !!snapshot);
  const [preparedItem, setPreparedItem] = useState<string | null>(null),
    [nextStatus, setNextStatus] = useState("");
  const [index, setIndex] = useState(0),
    [readerSelection, setReaderSelection] = useState<ReaderSelection>({
      itemId: "",
      page: 0,
    }),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [settings, setSettings] = useState(() =>
      location.pathname.endsWith("/settings"),
    ),
    [sidebarItems, setSidebarItems] = useState(
      () =>
        !!routeId("charts") ||
        !!new URLSearchParams(location.search).get("service"),
    );
  const [documentChoices, setDocumentChoices] = useState<
      Record<string, string | null>
    >({}),
    [audioMode, setAudioMode] = useState<"stems" | "practice">("stems");
  const sidebar = useSidebar();
  const currentPage = useRef<ReaderSelection>({ itemId: "", page: 0 });
  const queue =
      plan?.items.filter(
        (i) => i.kind === "song" && i.songId && i.arrangementId,
      ) ?? [],
    item = queue[index];
  const playback = useMemo(() => new ChartsPlayback(), []);
  const previousTrack = useSyncExternalStore(
    playback.subscribe,
    playback.snapshot,
    playback.snapshot,
  );
  const cacheOnly = offline || !!snapshot;
  const playbackEnabled = tracksEnabled;
  const [savedAudio, setSavedAudio] = useState<SavedAudio[]>([]);
  useEffect(() => {
    if (!tracksEnabled) return;
    let active = true;
    const refresh = () => {
      void audioCache
        .status()
        .then(({ files }) => {
          if (active) setSavedAudio(files);
        })
        .catch(() => {});
    };
    refresh();
    audioCache.changes.addEventListener("change", refresh);
    return () => {
      active = false;
      audioCache.changes.removeEventListener("change", refresh);
    };
  }, [tracksEnabled, user.id]);
  useLayoutEffect(() => () => playback.select(null), [playback]);
  useLayoutEffect(() => {
    playback.select(
      playbackEnabled && plan ? { serviceId: plan.id, itemId: item?.id } : null,
    );
  }, [playback, playbackEnabled, plan?.id, item?.id]);
  useEffect(() => {
    if (!previousTrack) return;
    const timer = window.setInterval(playback.collectTail, 100);
    return () => window.clearInterval(timer);
  }, [playback, previousTrack]);
  const [neighbors, setNeighbors] = useState<Record<string, Song>>({});
  const activeSong =
    song && song.itemId === item?.id ? song.song : neighbors[item?.id ?? ""];
  const arrangement = activeSong?.arrangements.find(
    (a) => a.id === item?.arrangementId,
  );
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
      pending = readChart<Song>(`/songs/${id}`).catch((error) => {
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
        [queue[index], queue[index + 1], queue[index - 1], ...queue]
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
          : await readChart<ServicePlan[]>("/services");
      } catch (error) {
        if (!unavailable(error)) throw error;
        reportOffline();
        list = (await offlineServices.list(user.id)).map(
          (record) => record.service,
        );
      }
      if (!active) return;
      setServices(list);
      const id =
        plan?.id ||
        routeId("charts") ||
        new URLSearchParams(location.search).get("service");
      if (id && (!plan || (offline && !snapshotRef.current)))
        void selectService(id, true);
      if (offline && !list.length)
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
  }, [offline, user.id, offline ? downloads : null]);
  useEffect(() => {
    let active = true;
    setError("");
    if (item?.songId)
      void loadSong(item.songId)
        .then((value) => {
          if (active) {
            const arr = value.arrangements.find(
              (a) => a.id === item.arrangementId,
            );
            if (!arr)
              throw new Error(tr("Planned arrangement is unavailable."));
            setAudioMode(
              arr.resources.some((r) => r.kind === "stem")
                ? "stems"
                : "practice",
            );
            setSong({ itemId: item.id, song: value });
          }
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    return () => {
      active = false;
    };
  }, [item?.id, snapshot]);
  useEffect(() => {
    if (error) transition.cancel();
  }, [error, transition]);
  useEffect(() => {
    if (!offline && snapshot)
      void selectService(snapshot.service.id, true, true);
  }, [offline, snapshot?.service.id]);
  async function selectService(id: string, restore = false, resume = false) {
    const epoch = ++requestEpoch.current;
    if (!resume) {
      transition.cancel();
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
          readChart<ServiceDetail>(`/services/${id}`),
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
        if (!saved)
          throw new Error(
            tr(
              "This service is not cached on this device. Connect to open it.",
            ),
          );
        next = saved.service;
        preferences = saved.preferences;
        reportOffline();
      }
      if (epoch !== requestEpoch.current) return;
      if (!saved) {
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
      if (resume) {
        const songs = next.items.filter((entry) => entry.kind === "song");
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
      const songs = next.items.filter((item) => item.kind === "song");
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
      if (!restore) writeRoute(`/charts/services/${id}`);
      setSidebarItems(true);
      if (!restore) setSettings(false);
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
  function navigate(n: number, last = false, swiped = false) {
    if (n < 0 || n >= queue.length) return;
    if (!swiped) transition.cancel();
    const target = queue[n];
    const arr = neighbors[target.id]?.arrangements.find(
      (arrangement) => arrangement.id === target.arrangementId,
    );
    if (arr)
      setAudioMode(
        arr.resources.some((resource) => resource.kind === "stem")
          ? "stems"
          : "practice",
      );
    setIndex(n);
    writeRoute(`/charts/services/${plan!.id}`, { item: queue[n].id });
    currentPage.current = { itemId: target.id, page: last ? -1 : 0 };
    setReaderSelection(currentPage.current);
    setSidebarItems(true);
  }
  useChartAction("previous-song", () => {
    if (!annotations.enabled) navigate(index - 1);
  });
  useChartAction("next-song", () => {
    if (!annotations.enabled) navigate(index + 1);
  });
  const nextItem = queue[index + 1];
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setNextStatus("");
    if (
      tracksEnabled &&
      !offline &&
      !snapshot &&
      preparedItem === item?.id &&
      nextItem?.songId &&
      nextItem.arrangementId
    ) {
      setNextStatus(tr("Preparing the next song’s audio…"));
      void api<Song>(`/songs/${nextItem.songId}`)
        .then(async (song) => {
          controller.signal.throwIfAborted();
          const next = song.arrangements.find(
            (arrangement) => arrangement.id === nextItem.arrangementId,
          );
          if (next && arrangementAudio(next).length)
            await prepareAudioBeginning(
              arrangementAudio(next),
              controller.signal,
            );
          if (active)
            setNextStatus(
              next && arrangementAudio(next).length
                ? tr("The next song’s starting audio is prepared.")
                : "",
            );
        })
        .catch(() => {
          if (active) setNextStatus("");
        });
    }
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    tracksEnabled,
    offline,
    snapshot,
    preparedItem,
    item?.id,
    nextItem?.songId,
    nextItem?.arrangementId,
  ]);
  const stems = arrangement?.resources.filter((r) => r.kind === "stem") ?? [];
  const hasStems = cacheOnly
    ? serviceAudioSaved(stems, savedAudio)
    : stems.length > 0;
  const practices =
    arrangement?.resources.filter(
      (r) =>
        r.kind === "practice" &&
        (!cacheOnly || serviceAudioSaved([r], savedAudio)),
    ) ?? [];
  const activeAudioMode =
    hasStems && (audioMode === "stems" || !practices.length)
      ? "stems"
      : "practice";
  const [practiceId, setPracticeId] = useState("");
  const selectedPractice =
    practices.find((r) => r.id === practiceId) ?? practices[0];
  const audioHeight = queue.some((entry) => {
    const value =
      neighbors[entry.id] ??
      (song?.itemId === entry.id ? song.song : undefined);
    const resources =
      value?.arrangements.find((arr) => arr.id === entry.arrangementId)
        ?.resources ?? [];
    return (
      resources.some((resource) => resource.kind === "practice") &&
      (resources.some((resource) => resource.kind === "stem") ||
        resources.filter((resource) => resource.kind === "practice").length > 1)
    );
  })
    ? 86
    : 51;
  const offlineResources = useMemo(() => {
    if (!plan) return null;
    const found = [];
    for (const entry of plan.items.filter(
      (entry) => entry.kind === "song" && entry.arrangementId,
    )) {
      const value =
        neighbors[entry.id] ??
        (song?.itemId === entry.id ? song.song : undefined);
      const arr = value?.arrangements.find(
        (arr) => arr.id === entry.arrangementId,
      );
      if (!arr) return null;
      found.push(
        ...arr.resources.filter(
          (resource) =>
            resource.kind === "stem" || resource.kind === "practice",
        ),
      );
    }
    return [
      ...new Map(found.map((resource) => [resource.id, resource])).values(),
    ];
  }, [plan, neighbors, song]);
  const audioArrangement = arrangement
    ? {
        ...arrangement,
        resources:
          activeAudioMode === "practice"
            ? selectedPractice
              ? [selectedPractice]
              : []
            : stems,
      }
    : undefined;
  return (
    <div className="musician-app">
      <PedalCompatibilityInput />
      <header className="musician-top">
        <AppBrand app="charts" />
        <div>
          <small>{plan?.title ?? "CHARTS"}</small>
          <h2>{item?.title || item?.songTitle || tr("Choose a service")}</h2>
        </div>
        <AccountToolbar
          status={<PedalCompatibilityStatus />}
          beforeApps={
            <>
              <AnnotationMenu
                options={annotations}
                disabled={settings || !arrangement}
                change={(update) =>
                  setAnnotations((options) => ({ ...options, ...update }))
                }
                actionsRef={setAnnotationActions}
              />
              <CapoMenu
                musicalKey={arrangement?.musicalKey}
                value={
                  plan && item ? (capos[capoKey(plan.id, item.id)] ?? 0) : 0
                }
                disabled={annotations.enabled || !arrangement?.chart.trim()}
                change={(value) => {
                  if (!plan || !item || !arrangement?.chart.trim()) return;
                  transition.cancel();
                  setCapos((old) => ({
                    ...old,
                    [capoKey(plan.id, item.id)]: value,
                  }));
                  const path = `/chart-preferences/services/${plan.id}/items/${item.id}`;
                  capoSaves.current = capoSaves.current
                    .then(async () => {
                      if (
                        offline ||
                        snapshotRef.current?.service.id === plan.id
                      ) {
                        await offlineServices.updatePreference(
                          user.id,
                          plan.id,
                          item.id,
                          value,
                          true,
                        );
                        return;
                      }
                      await api(path, "PATCH", { capo: value });
                      await offlineServices
                        .updatePreference(
                          user.id,
                          plan.id,
                          item.id,
                          value,
                          false,
                        )
                        .catch(() => {});
                    })
                    .catch(() => {
                      setError(
                        tr(
                          "Transpose could not be saved. Check your connection and select the value again.",
                        ),
                      );
                    });
                  setDocumentChoices((old) => ({ ...old, [item.id]: null }));
                  setReaderSelection({ itemId: item.id, page: 0 });
                }}
              />
            </>
          }
        >
          <button
            type="button"
            className="secondary"
            aria-label={tr("Settings")}
            title={tr("Settings")}
            aria-pressed={settings}
            onClick={() => {
              if (settings) {
                setSettings(false);
                writeRoute(plan ? `/charts/services/${plan.id}` : "/charts", {
                  item: item?.id,
                  page: currentPage.current.page,
                });
              } else {
                setReaderSelection(
                  currentPage.current.itemId
                    ? currentPage.current
                    : readerSelection,
                );
                setSettings(true);
                writeRoute("/charts/settings", {
                  service: plan?.id,
                  item: item?.id,
                  page: currentPage.current.page,
                });
              }
            }}
          >
            <AppIcon name="settings" />
          </button>
        </AccountToolbar>
      </header>
      <div className="charts-layout">
        <Sidebar>
          <SidebarLevels
            showItems={sidebarItems}
            services={
              <ServiceSelector
                services={services.filter((s) => !s.isTemplate)}
                selected={plan?.id ?? ""}
                disabled={loading}
                scope="charts"
                serviceTypes={offline ? savedTypes : undefined}
                choose={(id) => {
                  if (plan?.id === id) {
                    setSidebarItems(true);
                    setSettings(false);
                    writeRoute(`/charts/services/${id}`, {
                      item: item?.id,
                      page: currentPage.current.page,
                    });
                  } else void selectService(id);
                }}
              />
            }
            items={
              <div className="charts-items">
                <SidebarBack onClick={() => setSidebarItems(false)} />
                {tracksEnabled && !offline && !snapshot && plan && (
                  <ServiceAudioCache
                    key={`audio-download:${plan.id}`}
                    resources={offlineResources}
                    arrangementIds={queue.flatMap((entry) =>
                      entry.arrangementId ? [entry.arrangementId] : [],
                    )}
                    enabled={tracksEnabled}
                    visible={!!sidebar?.open && sidebarItems}
                  />
                )}
                <h2>{plan?.title ?? tr("Order of Service")}</h2>
                {plan?.items.map((entry) =>
                  entry.kind === "song" ? (
                    <SidebarRow
                      key={entry.id}
                      title={entry.songTitle ?? entry.title}
                      icon={
                        <span role="img" aria-label={entry.kind}>
                          <SlidesIcon name={entry.kind} />
                        </span>
                      }
                      detail={
                        entry.arrangementId
                          ? tr("{v0}{v1}", {
                              v0: entry.arrangementName ?? "",
                              v1: entry.musicalKey
                                ? tr(" · Key {v0}", { v0: entry.musicalKey })
                                : "",
                            })
                          : tr("Song not assigned")
                      }
                      disabled={!entry.songId || !entry.arrangementId}
                      selected={item?.id === entry.id}
                      onClick={() => {
                        setSettings(false);
                        navigate(
                          queue.findIndex((song) => song.id === entry.id),
                        );
                        sidebar?.closeSmall();
                      }}
                    />
                  ) : (
                    <SidebarRow
                      key={entry.id}
                      title={entry.title}
                      detail=""
                      selected={false}
                      disabled
                      className="chart-service-divider"
                      onClick={() => {}}
                      icon={
                        <span role="img" aria-label={entry.kind}>
                          <SlidesIcon name={entry.kind} />
                        </span>
                      }
                    />
                  ),
                )}
                {!plan?.items.length && (
                  <p className="workspace-list-empty">
                    {tr("No items in this service.")}
                  </p>
                )}
              </div>
            }
          />
        </Sidebar>
        <div className="charts-main">
          {settings && (
            <section className="charts-settings">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setSettings(false);
                  writeRoute(plan ? `/charts/services/${plan.id}` : "/charts", {
                    item: item?.id,
                    page: currentPage.current.page,
                  });
                }}
              >
                {tr("Back to Charts")}
              </button>
              <h1>{tr("Settings")}</h1>
              <label className="charts-setting-check">
                <input
                  type="checkbox"
                  checked={lightMode}
                  onChange={(event) => setLightMode(event.target.checked)}
                />
                {tr("Light mode")}
              </label>
              <label className="charts-setting-check">
                <input
                  type="checkbox"
                  checked={keepAwake.enabled}
                  onChange={(event) => keepAwake.change(event.target.checked)}
                />
                {tr("Keep screen awake")}
              </label>
              {keepAwake.message && <p role="status">{keepAwake.message}</p>}
              <label className="charts-setting-check">
                <input
                  type="checkbox"
                  checked={tracksEnabled}
                  onChange={(event) => {
                    setTracksEnabled(event.target.checked);
                    setPreparedItem(null);
                    setNextStatus("");
                  }}
                />
                {tr("Enable tracks")}
              </label>
              <label className="charts-setting-check">
                <input
                  type="checkbox"
                  checked={lyricsOnly}
                  onChange={(event) => setLyricsOnly(event.target.checked)}
                />
                {tr("Lyrics only")}
              </label>
              <OfflineServiceSettings
                cleared={async () => {
                  const saved = snapshotRef.current;
                  if (
                    !saved ||
                    (await offlineServices.get(
                      user.id,
                      saved.service.id,
                      false,
                    ))
                  )
                    return;
                  snapshotRef.current = null;
                  setSnapshot(null);
                  setPlan(null);
                  setSong(null);
                  setNeighbors({});
                  setSidebarItems(false);
                  writeRoute("/charts/settings");
                }}
              />
              <AudioDownloadSettings />
              {nextStatus && <p className="muted">{nextStatus}</p>}
              <PedalControls />
              {tracksEnabled && !offline && !snapshot && <AudioPartRouting />}
              <p className="muted">
                {tr("Charts build {v0}", {
                  v0: import.meta.env.DEV
                    ? tr("Development build")
                    : new URL(import.meta.url).pathname
                        .split("/")
                        .at(-1)
                        ?.replace(/^MusicianView-|\.js$/g, ""),
                })}
              </p>
            </section>
          )}
          <div
            className="musician-workspace"
            style={settings ? { display: "none" } : undefined}
          >
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {loading && <p role="status">{tr("Loading service…")}</p>}
            {plan && item && !arrangement && !error && (
              <p role="status">{tr("Loading song…")}</p>
            )}
            {plan && !queue.length && !loading && (
              <p>{tr("No assigned songs in this service.")}</p>
            )}
            {plan && item && (
              <MusicPage
                key={plan.id}
                userId={user.id}
                offlineSnapshot={snapshot}
                motion={transition}
                selection={readerSelection}
                songs={queue.map((entry) => {
                  const value =
                    neighbors[entry.id] ??
                    (song?.itemId === entry.id ? song.song : undefined);
                  const arr = value?.arrangements.find(
                    (a) => a.id === entry.arrangementId,
                  );
                  const capo = capos[capoKey(plan.id, entry.id)] ?? 0;
                  const chosen = documentChoices[entry.id];
                  const pdfs = arr?.resources.filter((r) => r.kind === "pdf");
                  return {
                    capo,
                    lyricsOnly,
                    pdfs: snapshot?.pdfs,
                    musicalKey: arr?.musicalKey,
                    itemId: entry.id,
                    ready: !!arr,
                    resourceId:
                      (capo || lyricsOnly) && arr?.chart.trim()
                        ? null
                        : chosen === null ||
                            pdfs?.some(({ id }) => id === chosen)
                          ? (chosen ?? null)
                          : (pdfs?.[0]?.id ?? null),
                    chart: arr?.chart ?? "",
                    arrangementId: arr?.id,
                    title: value?.title ?? entry.songTitle ?? tr("Song"),
                    identity: arr
                      ? `${arr.id}:${chartIdentity(arr.chart)}`
                      : entry.id,
                    arrangementInfo: arr
                      ? tr("{v0} · Key {v1}{v2}{v3} · {v4}", {
                          v0: arr.name,
                          v1: arr.musicalKey,
                          v2: capo ? tr(" · Capo {v0}", { v0: capo }) : "",
                          v3: arr.bpm ? ` · ${arr.bpm} BPM` : "",
                          v4: arr.timeSignature,
                        })
                      : "",
                  };
                })}
                onSelect={(itemId, page, resourceId) => {
                  const selected = queue.findIndex(
                    (entry) => entry.id === itemId,
                  );
                  if (selected < 0) return;
                  currentPage.current = { itemId, page };
                  setIndex(selected);
                  setDocumentChoices((old) =>
                    Object.hasOwn(old, itemId) && old[itemId] === resourceId
                      ? old
                      : { ...old, [itemId]: resourceId },
                  );
                  if (!settings)
                    writeRoute(`/charts/services/${plan.id}`, {
                      item: itemId,
                      document: resourceId ?? "chart",
                      page,
                    });
                }}
                annotations={annotations}
                annotationActions={annotationActions}
              />
            )}
            {!plan && !loading && (
              <div className="musician-welcome">
                <h2>{tr("Music first. Everything else close at hand.")}</h2>
                <p>
                  {tr(
                    "Choose a service from the sidebar. Swipe through music pages and into the next song.",
                  )}
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => sidebar?.setOpen(true)}
                >
                  {tr("Choose service")}
                </button>
              </div>
            )}
          </div>
          {playbackEnabled &&
            plan &&
            item &&
            audioArrangement &&
            (hasStems || selectedPractice) && (
              <footer
                style={{ minHeight: audioHeight }}
                className="musician-audio"
              >
                {hasStems && practices.length > 0 && (
                  <label className="audio-choice">
                    {tr("Audio")}
                    <select
                      value={activeAudioMode}
                      onChange={(e) =>
                        setAudioMode(e.target.value as "stems" | "practice")
                      }
                    >
                      <option value="stems">{tr("Stems")}</option>
                      <option value="practice">{tr("Practice track")}</option>
                    </select>
                  </label>
                )}
                {activeAudioMode === "practice" && practices.length > 1 && (
                  <label className="audio-choice">
                    {tr("Practice track")}
                    <select
                      value={selectedPractice?.id}
                      onChange={(e) => setPracticeId(e.target.value)}
                    >
                      {practices.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <RehearsalPlayer
                  key={`${item.id}:${activeAudioMode}:${activeAudioMode === "practice" ? selectedPractice?.id : ""}`}
                  arrangement={audioArrangement}
                  onPrepared={() => setPreparedItem(item.id)}
                  beforeLoad={transition.whenIdle}
                  createPlayer={playback.createPlayer}
                  releasePlayer={(player) =>
                    playback.retire(player, {
                      serviceId: plan.id,
                      itemId: item.id,
                      title:
                        item.title || item.songTitle || audioArrangement.name,
                    })
                  }
                  beforePlay={() => playback.restartIfPlaying(item.id)}
                  previousTrack={
                    previousTrack
                      ? { title: previousTrack.title, stop: playback.stopTail }
                      : undefined
                  }
                  close={() => sidebar?.setOpen(true)}
                  dock
                  autoLoad
                  audioMode={activeAudioMode}
                  cacheOnly={cacheOnly}
                />
              </footer>
            )}
          {playbackEnabled &&
            previousTrack &&
            !(audioArrangement && (hasStems || selectedPractice)) && (
              <footer className="musician-audio charts-tail-only">
                <StopPreviousTrack
                  title={previousTrack.title}
                  stop={playback.stopTail}
                  showLabel
                />
              </footer>
            )}
        </div>
      </div>
    </div>
  );
}

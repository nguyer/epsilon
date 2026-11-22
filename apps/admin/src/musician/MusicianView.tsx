import { CapoMenu } from "./CapoMenu";
import { capoKey } from "./capo";
import { useKeepAwake } from "../useKeepAwake";
import { useCurrentUser } from "../auth";
import {
  ChartControlsProvider,
  PedalControls,
  PedalCompatibilityInput,
  PedalCompatibilityStatus,
  useChartAction,
} from "./ChartControls";
import { AudioPartRouting } from "../AudioPartRouting";
import { ServiceTypeFilter, useServiceTypeFilter } from "../ServiceTypeFilter";
import { matchesServiceType } from "../service-type-filter";
import { AppBrand, AccountToolbar } from "../AppHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ServiceDetail, ServicePlan } from "@church/planning-model";
import type { Song } from "@church/music-model";
import { api } from "../api";
import { ServiceAudioCache, arrangementAudio } from "./ServiceAudioCache";
import { prepareAudioBeginning } from "../audio/preparation";
import { RehearsalPlayer } from "../RehearsalPlayer";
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
  const keepAwake = useKeepAwake("charts");
  const capoSaves = useRef<Promise<unknown>>(Promise.resolve());
  const [capos, setCapos] = useState<Record<string, number>>({});
  const [tracksEnabled, setTracksEnabled] = useState(true);
  const transition = useMemo(() => new ReaderMotion(), []);
  useEffect(() => () => transition.cancel(), [transition]);
  const [services, setServices] = useState<ServicePlan[]>([]),
    [plan, setPlan] = useState<ServiceDetail | null>(null),
    [song, setSong] = useState<{ itemId: string; song: Song } | null>(null);
  const [preparedItem, setPreparedItem] = useState<string | null>(null),
    [nextStatus, setNextStatus] = useState("");
  const [index, setIndex] = useState(0),
    [readerSelection, setReaderSelection] = useState<ReaderSelection>({
      itemId: "",
      page: 0,
    }),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [showList, setShowList] = useState(true);
  const [documentChoices, setDocumentChoices] = useState<
      Record<string, string | null>
    >({}),
    [audioMode, setAudioMode] = useState<"stems" | "practice">("stems");
  const typeFilter = useServiceTypeFilter("charts");
  const filteredServices = services.filter((s) =>
    matchesServiceType(s, typeFilter.selection),
  );
  const queue = plan?.items.filter((i) => i.kind === "song") ?? [],
    item = queue[index];
  const [neighbors, setNeighbors] = useState<Record<string, Song>>({});
  const activeSong =
    song && song.itemId === item?.id ? song.song : neighbors[item?.id ?? ""];
  const arrangement = activeSong?.arrangements.find(
    (a) => a.id === item?.arrangementId,
  );
  const songCache = useRef(new Map<string, Promise<Song>>());
  function loadSong(id: string) {
    let pending = songCache.current.get(id);
    if (!pending) {
      pending = api<Song>(`/songs/${id}`).catch((error) => {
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
    void api<ServicePlan[]>("/services")
      .then((value) => {
        if (active) {
          setServices(value);
          const id = routeId("charts");
          if (id) void selectService(id, true);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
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
            if (!arr) throw new Error("Planned arrangement is unavailable.");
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
  }, [item?.id]);
  useEffect(() => {
    if (error) transition.cancel();
  }, [error, transition]);
  async function selectService(id: string, restore = false) {
    transition.cancel();
    songCache.current.clear();
    setNeighbors({});
    setDocumentChoices({});
    setLoading(true);
    setError("");
    setPlan(null);
    try {
      await capoSaves.current;
      const [next, preferences] = await Promise.all([
        api<ServiceDetail>(`/services/${id}`),
        api<Record<string, number>>(`/chart-preferences/services/${id}`),
      ]);
      setCapos((old) => ({
        ...old,
        ...Object.fromEntries(
          Object.entries(preferences).map(([itemId, value]) => [
            capoKey(id, itemId),
            value,
          ]),
        ),
      }));
      setPlan(next);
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
      setReaderSelection({
        itemId: songs[selected]?.id ?? "",
        page: restore ? Math.max(0, Number(params.get("page")) || 0) : 0,
      });
      if (!restore) writeRoute(`/charts/services/${id}`);
      setShowList(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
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
    setReaderSelection({ itemId: target.id, page: last ? -1 : 0 });
    setShowList(false);
  }
  useChartAction("previous-song", () => navigate(index - 1));
  useChartAction("next-song", () => navigate(index + 1));
  const nextItem = queue[index + 1];
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setNextStatus("");
    if (
      tracksEnabled &&
      preparedItem === item?.id &&
      nextItem?.songId &&
      nextItem.arrangementId
    ) {
      setNextStatus("Preparing the next song’s audio…");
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
                ? "The next song’s starting audio is prepared."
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
    preparedItem,
    item?.id,
    nextItem?.songId,
    nextItem?.arrangementId,
  ]);
  const hasStems = arrangement?.resources.some((r) => r.kind === "stem"),
    practices =
      arrangement?.resources.filter((r) => r.kind === "practice") ?? [];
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
  const audioArrangement = arrangement
    ? {
        ...arrangement,
        resources:
          audioMode === "practice"
            ? arrangement.resources.filter(
                (r) => r.kind !== "practice" || r.id === selectedPractice?.id,
              )
            : arrangement.resources,
      }
    : undefined;
  return (
    <div className="musician-app">
      <PedalCompatibilityInput />
      <header className="musician-top">
        <AppBrand app="charts" />
        <button aria-expanded={showList} onClick={() => setShowList(!showList)}>
          ☷ Set list
        </button>
        <div>
          <small>{plan?.title ?? "CHARTS"}</small>
          <h2>{item?.title || item?.songTitle || "Choose a service"}</h2>
        </div>
        <CapoMenu
          musicalKey={arrangement?.musicalKey}
          value={plan && item ? (capos[capoKey(plan.id, item.id)] ?? 0) : 0}
          disabled={!arrangement?.chart.trim()}
          change={(value) => {
            if (!plan || !item || !arrangement?.chart.trim()) return;
            transition.cancel();
            setCapos((old) => ({ ...old, [capoKey(plan.id, item.id)]: value }));
            const path = `/chart-preferences/services/${plan.id}/items/${item.id}`;
            capoSaves.current = capoSaves.current
              .then(() => api(path, "PATCH", { capo: value }))
              .catch(() => {
                setError(
                  "Transpose could not be saved. Check your connection and select the value again.",
                );
              });
            setDocumentChoices((old) => ({ ...old, [item.id]: null }));
            setReaderSelection({ itemId: item.id, page: 0 });
          }}
        />
        <PedalCompatibilityStatus />
        <AccountToolbar />
      </header>
      {
        <aside className="musician-list" hidden={!showList}>
          <ServiceTypeFilter
            filter={typeFilter}
            disabled={loading}
            heading={<h2>Your service</h2>}
          />
          <label>
            Select service
            <select
              disabled={loading}
              value={plan?.id ?? ""}
              onChange={(e) => void selectService(e.target.value)}
            >
              <option value="" disabled>
                Choose a service
              </option>
              {plan && !filteredServices.some((s) => s.id === plan.id) && (
                <option value={plan.id} disabled>
                  {plan.title} (outside filter)
                </option>
              )}
              {filteredServices.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.serviceDate} · {s.title}
                </option>
              ))}
            </select>
          </label>
          {plan && (
            <>
              <p>
                {plan.serviceDate} · {queue.length} songs
              </p>
              <ol>
                {queue.map((entry, n) => (
                  <li key={entry.id}>
                    <button
                      aria-current={index === n ? "step" : undefined}
                      onClick={() => navigate(n)}
                    >
                      <strong>{entry.songTitle}</strong>
                      <small>
                        {entry.arrangementName} · Key {entry.musicalKey}
                      </small>
                    </button>
                  </li>
                ))}
              </ol>
              {!queue.length && (
                <p>No songs have been added to this service yet.</p>
              )}
            </>
          )}
          <label className="charts-enable-tracks">
            <input
              type="checkbox"
              checked={keepAwake.enabled}
              onChange={(event) => keepAwake.change(event.target.checked)}
            />
            Keep screen awake
          </label>
          {keepAwake.message && (
            <p className="muted" role="status">
              {keepAwake.message}
            </p>
          )}
          <label className="charts-enable-tracks">
            <input
              type="checkbox"
              checked={tracksEnabled}
              onChange={(event) => {
                setTracksEnabled(event.target.checked);
                setPreparedItem(null);
                setNextStatus("");
              }}
            />
            Enable tracks
          </label>
          {tracksEnabled && plan && (
            <ServiceAudioCache
              key={plan.id}
              service={plan}
              nextStatus={nextStatus}
              visible={showList}
            />
          )}
          <PedalControls visible={showList} />
          {tracksEnabled && <AudioPartRouting />}
        </aside>
      }
      <div className="musician-workspace">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {loading && <p role="status">Loading service…</p>}
        {plan && item && !arrangement && !error && (
          <p role="status">Loading song…</p>
        )}
        {plan && item && (
          <MusicPage
            key={plan.id}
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
              return {
                capo,
                musicalKey: arr?.musicalKey,
                itemId: entry.id,
                ready: !!arr,
                resourceId:
                  capo && arr?.chart.trim()
                    ? null
                    : Object.hasOwn(documentChoices, entry.id)
                      ? documentChoices[entry.id]
                      : (arr?.resources.find((r) => r.kind === "pdf")?.id ??
                        null),
                chart: arr?.chart ?? "",
                title: value?.title ?? entry.songTitle ?? "Song",
                identity: arr
                  ? `${arr.id}:${chartIdentity(arr.chart)}`
                  : entry.id,
                arrangementInfo: arr
                  ? `${arr.name} · Key ${arr.musicalKey}${capo ? ` · Capo ${capo}` : ""}${arr.bpm ? ` · ${arr.bpm} BPM` : ""} · ${arr.timeSignature}`
                  : "",
              };
            })}
            onSelect={(itemId, page, resourceId) => {
              const selected = queue.findIndex((entry) => entry.id === itemId);
              if (selected < 0) return;
              setIndex(selected);
              setDocumentChoices((old) =>
                Object.hasOwn(old, itemId) && old[itemId] === resourceId
                  ? old
                  : { ...old, [itemId]: resourceId },
              );
              writeRoute(`/charts/services/${plan.id}`, {
                item: itemId,
                document: resourceId ?? "chart",
                page,
              });
            }}
            tool="turn"
            text=""
            color="#d94634"
            penOnly
          />
        )}
        {!plan && !loading && (
          <div className="musician-welcome">
            <h2>Music first. Everything else close at hand.</h2>
            <p>
              Choose a service from the set list. Swipe through music pages and
              into the next song.
            </p>
          </div>
        )}
      </div>
      {tracksEnabled &&
        plan &&
        queue.length > 0 &&
        !(audioArrangement && (hasStems || selectedPractice)) && (
          <footer
            style={{ minHeight: audioHeight }}
            className="musician-audio chart-empty-audio"
            aria-hidden="true"
          />
        )}
      {tracksEnabled && audioArrangement && (hasStems || selectedPractice) && (
        <footer style={{ minHeight: audioHeight }} className="musician-audio">
          {hasStems && practices.length > 0 && (
            <label className="audio-choice">
              Audio
              <select
                value={audioMode}
                onChange={(e) =>
                  setAudioMode(e.target.value as "stems" | "practice")
                }
              >
                <option value="stems">Stems</option>
                <option value="practice">Practice track</option>
              </select>
            </label>
          )}
          {audioMode === "practice" && practices.length > 1 && (
            <label className="audio-choice">
              Practice track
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
            key={`${item.id}:${audioMode}:${audioMode === "practice" ? selectedPractice?.id : ""}`}
            arrangement={audioArrangement}
            onPrepared={() => setPreparedItem(item.id)}
            beforeLoad={transition.whenIdle}
            close={() => setShowList(true)}
            dock
            autoLoad
            audioMode={audioMode}
          />
        </footer>
      )}
    </div>
  );
}

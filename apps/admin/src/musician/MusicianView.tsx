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
import { PageTransition } from "./page-transition";
import { MusicPage } from "./MusicPage";
import { chartIdentity } from "./annotations";
import "./musician.css";
import { routeId, writeRoute } from "../routes";
export function MusicianView({ exit }: { exit: () => void }) {
  const transition = useMemo(() => new PageTransition(), []);
  useEffect(() => () => transition.cancel(), [transition]);
  const [services, setServices] = useState<ServicePlan[]>([]),
    [plan, setPlan] = useState<ServiceDetail | null>(null),
    [song, setSong] = useState<{ itemId: string; song: Song } | null>(null);
  const [preparedItem, setPreparedItem] = useState<string | null>(null),
    [nextStatus, setNextStatus] = useState("");
  const [index, setIndex] = useState(0),
    [firstPage, setFirstPage] = useState(0),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [showList, setShowList] = useState(true);
  const [documentId, setDocumentId] = useState<string | null>(null),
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
    for (const adjacent of [queue[index - 1], queue[index + 1]]) {
      if (!adjacent?.songId) continue;
      void loadSong(adjacent.songId)
        .then((value) => {
          if (active) setNeighbors((old) => ({ ...old, [adjacent.id]: value }));
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [plan, index]);
  const neighborPage = (n: number) => {
    const adjacent = queue[n],
      value = adjacent && neighbors[adjacent.id];
    const arr = value?.arrangements.find(
      (a) => a.id === adjacent.arrangementId,
    );
    return arr && value
      ? {
          chart: arr.chart,
          resourceId: arr.resources.find((r) => r.kind === "pdf")?.id ?? null,
          identity: `${arr.id}:${chartIdentity(arr.chart)}`,
          title: value.title,
          arrangementInfo: `${arr.name} · Key ${arr.musicalKey}${arr.bpm ? ` · ${arr.bpm} BPM` : ""} · ${arr.timeSignature}`,
        }
      : undefined;
  };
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
            const remembered = new URLSearchParams(location.search).get(
              "document",
            );
            setDocumentId(
              remembered === "chart"
                ? null
                : (arr.resources.find(
                    (r) => r.kind === "pdf" && r.id === remembered,
                  )?.id ??
                    arr.resources.find((r) => r.kind === "pdf")?.id ??
                    null),
            );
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
    setLoading(true);
    setError("");
    setPlan(null);
    try {
      const next = await api<ServiceDetail>(`/services/${id}`);
      setPlan(next);
      const params = new URLSearchParams(location.search);
      const itemId = restore ? params.get("item") : null;
      setIndex(
        Math.max(
          0,
          next.items
            .filter((i) => i.kind === "song")
            .findIndex((i) => i.id === itemId),
        ),
      );
      setFirstPage(restore ? Math.max(0, Number(params.get("page")) || 0) : 0);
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
    setDocumentId(
      arr?.resources.find((resource) => resource.kind === "pdf")?.id ?? null,
    );
    if (arr)
      setAudioMode(
        arr.resources.some((resource) => resource.kind === "stem")
          ? "stems"
          : "practice",
      );
    setIndex(n);
    writeRoute(`/charts/services/${plan!.id}`, { item: queue[n].id });
    setFirstPage(last ? -1 : 0);
    setShowList(false);
  }
  const nextItem = queue[index + 1];
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setNextStatus("");
    if (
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
  }, [preparedItem, item?.id, nextItem?.songId, nextItem?.arrangementId]);
  const hasStems = arrangement?.resources.some((r) => r.kind === "stem"),
    practices =
      arrangement?.resources.filter((r) => r.kind === "practice") ?? [];
  const [practiceId, setPracticeId] = useState("");
  const selectedPractice =
    practices.find((r) => r.id === practiceId) ?? practices[0];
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
      <header className="musician-top">
        <AppBrand app="charts" />
        <button aria-expanded={showList} onClick={() => setShowList(!showList)}>
          ☷ Set list
        </button>
        <div>
          <small>{plan?.title ?? "CHARTS"}</small>
          <h2>{item?.title || item?.songTitle || "Choose a service"}</h2>
        </div>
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
          {plan && (
            <ServiceAudioCache
              key={plan.id}
              service={plan}
              nextStatus={nextStatus}
              visible={showList}
            />
          )}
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
        {arrangement && (
          <>
            <MusicPage
              key={`${item.id}:${documentId ?? "chart"}`}
              transition={transition}
              previousPage={neighborPage(index - 1)}
              nextPage={neighborPage(index + 1)}
              resourceId={documentId}
              chart={arrangement.chart}
              title={activeSong?.title ?? item.songTitle ?? "Song"}
              arrangementInfo={`${arrangement.name} · Key ${arrangement.musicalKey}${arrangement.bpm ? ` · ${arrangement.bpm} BPM` : ""} · ${arrangement.timeSignature}`}
              identity={`${arrangement.id}:${chartIdentity(arrangement.chart)}`}
              firstPage={firstPage}
              onPage={(page) => {
                if (plan && item)
                  writeRoute(`/charts/services/${plan.id}`, {
                    item: item.id,
                    document: documentId ?? "chart",
                    page,
                  });
              }}
              nextSong={() => navigate(index + 1, false, true)}
              previousSong={() => navigate(index - 1, true, true)}
              hasNextSong={index < queue.length - 1}
              hasPreviousSong={index > 0}
              tool="turn"
              text=""
              color="#d94634"
              penOnly
            />
          </>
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
        <div
          ref={transition.attach}
          className="chart-transition-layer"
          aria-hidden="true"
        />
      </div>
      {audioArrangement && (hasStems || selectedPractice) && (
        <footer className="musician-audio">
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

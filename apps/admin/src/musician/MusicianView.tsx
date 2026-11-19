import { ServiceTypeFilter, useServiceTypeFilter } from "../ServiceTypeFilter";
import { matchesServiceType } from "../service-type-filter";
import { AppBrand, AccountToolbar } from "../AppHeader";
import { useEffect, useState } from "react";
import type { ServiceDetail, ServicePlan } from "@church/planning-model";
import type { Song } from "@church/music-model";
import { api } from "../api";
import { RehearsalPlayer } from "../RehearsalPlayer";
import { MusicPage } from "./MusicPage";
import type { Tool } from "./AnnotationLayer";
import { chartIdentity } from "./annotations";
import "./musician.css";
import { routeId, writeRoute } from "../routes";
export function MusicianView({ exit }: { exit: () => void }) {
  const [services, setServices] = useState<ServicePlan[]>([]),
    [plan, setPlan] = useState<ServiceDetail | null>(null),
    [song, setSong] = useState<{ itemId: string; song: Song } | null>(null);
  const [index, setIndex] = useState(0),
    [firstPage, setFirstPage] = useState(0),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [showList, setShowList] = useState(true);
  const [tool, setTool] = useState<Tool>("turn"),
    [text, setText] = useState(""),
    [color, setColor] = useState("#d94634"),
    [penOnly, setPenOnly] = useState(true);
  const [documentId, setDocumentId] = useState<string | null>(null),
    [audioMode, setAudioMode] = useState<"stems" | "practice">("stems");
  const typeFilter = useServiceTypeFilter("charts");
  const filteredServices = services.filter((s) =>
    matchesServiceType(s, typeFilter.selection),
  );
  const queue = plan?.items.filter((i) => i.kind === "song") ?? [],
    item = queue[index];
  const arrangement =
    song?.itemId === item?.id
      ? song?.song.arrangements.find((a) => a.id === item?.arrangementId)
      : undefined;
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
    setSong(null);
    setError("");
    setTool("turn");
    setDocumentId(null);
    if (item?.songId)
      void api<Song>(`/songs/${item.songId}`)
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
  async function selectService(id: string, restore = false) {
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
  function navigate(n: number, last = false) {
    if (n < 0 || n >= queue.length) return;
    setIndex(n);
    writeRoute(`/charts/services/${plan!.id}`, { item: queue[n].id });
    setFirstPage(last ? -1 : 0);
    setShowList(false);
  }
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
        {arrangement && (
          <span className="musical-key">{arrangement.musicalKey}</span>
        )}
        <AccountToolbar />
      </header>
      {showList && (
        <aside className="musician-list">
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
          <p className="muted">
            Annotations are private to this device and browser. Export page
            notes to keep a separate copy.
          </p>
        </aside>
      )}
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
            <div
              className="musician-toolbar"
              role="toolbar"
              aria-label="Music tools"
            >
              <label>
                Music
                <select
                  value={documentId ?? "chart"}
                  onChange={(e) => {
                    setDocumentId(
                      e.target.value === "chart" ? null : e.target.value,
                    );
                    setFirstPage(0);
                    writeRoute(`/charts/services/${plan!.id}`, {
                      item: item.id,
                      document: e.target.value,
                      page: 0,
                    });
                  }}
                >
                  {arrangement.resources
                    .filter((r) => r.kind === "pdf")
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  <option value="chart">Editable chart / lyrics</option>
                </select>
              </label>
              <label>
                Tool
                <select
                  value={tool}
                  onChange={(e) => setTool(e.target.value as Tool)}
                >
                  <option value="turn">Turn pages</option>
                  <option value="text">Type note</option>
                  <option value="highlight">Highlight</option>
                  <option value="pen">Draw</option>
                </select>
              </label>
              {tool !== "turn" && (
                <label>
                  Ink
                  <input
                    aria-label="Ink color"
                    type="color"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                  />
                </label>
              )}
              {tool === "text" && (
                <label>
                  Note
                  <input
                    maxLength={300}
                    value={text}
                    placeholder="Type, then tap the music"
                    onChange={(e) => setText(e.target.value)}
                  />
                </label>
              )}
              {(tool === "pen" || tool === "highlight") && (
                <label className="pen-only">
                  <input
                    type="checkbox"
                    checked={penOnly}
                    onChange={(e) => setPenOnly(e.target.checked)}
                  />{" "}
                  Pen only (ignore fingers)
                </label>
              )}
            </div>
            {tool !== "turn" && (
              <p className="annotation-hint">
                {tool === "text"
                  ? "Type a note above, then tap to place it."
                  : penOnly
                    ? "Draw with your pen or mouse. Turn off Pen only to use a finger."
                    : "Draw on the page with a pen or finger."}{" "}
                Choose Turn pages to swipe again.
              </p>
            )}
            <MusicPage
              key={`${item.id}:${documentId ?? "chart"}`}
              resourceId={documentId}
              chart={arrangement.chart || song?.song.lyrics || ""}
              identity={`${arrangement.id}:${chartIdentity(arrangement.chart || song?.song.lyrics || "")}`}
              firstPage={firstPage}
              onPage={(page) => {
                if (plan && item)
                  writeRoute(`/charts/services/${plan.id}`, {
                    item: item.id,
                    document: documentId ?? "chart",
                    page,
                  });
              }}
              nextSong={() => navigate(index + 1)}
              previousSong={() => navigate(index - 1, true)}
              hasNextSong={index < queue.length - 1}
              hasPreviousSong={index > 0}
              tool={tool}
              text={text}
              color={color}
              penOnly={penOnly}
            />
            <div className="musician-song-nav">
              <button
                disabled={index === 0}
                onClick={() => navigate(index - 1)}
              >
                Previous song
              </button>
              <span>
                Song {index + 1} / {queue.length}
              </span>
              <button
                disabled={index === queue.length - 1}
                onClick={() => navigate(index + 1)}
              >
                Next song
              </button>
            </div>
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

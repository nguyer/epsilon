import { Modal, ModalPresence } from "./slides/Modal";
import { sectionLabel } from "./slides/section-label";
import { importLrc, exportLrc } from "./timing-lrc";
import { createPortal } from "react-dom";
import {
  accentStyle,
  useAccountAppearance,
  type Appearance,
} from "./appearance";
import { selectTimingTrack, timingTracks } from "./timing-tracks";
import type { DeckItem } from "@church/slides-model";
import { nextLyricLine } from "./slides/next-lyric";
import {
  useLayoutEffect,
  useMemo,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent,
} from "react";
import { RehearsalPlayer, type TimingPreview } from "./RehearsalPlayer";
import "./musician/musician.css";
import {
  musicalKeyLabel,
  type Arrangement,
  type MusicalKey,
  type Song,
} from "@church/music-model";
import {
  defaultStyle,
  lyricLines,
  lyricSlides,
  type ThemeCatalog,
} from "@church/slides-model";
import { api } from "./api";
import { useCurrentUser } from "./auth";
import { appStorage } from "./platform/preferences";
import { TimingWaveform } from "./TimingWaveform";
import { PanelToolbar } from "./SettingsView";
import { ActionPopover } from "./SidebarItemMenu";
import { AppIcon } from "./AppIcon";
import { lyricCues, type Cue } from "./slides/track-cues";
import { SlideCanvas } from "./slides/SlideCanvas";
import "./slides/slides.css";
import { t as tr } from "./i18n";
import "./slide-timings.css";

type Marker = { ms: number; line: number; text: string };
type Member = {
  musicalKey: MusicalKey;
  trackId: string;
  name: string | null;
  revision: number;
};
type Sheet = {
  revision: number;
  markers: Marker[];
  shared: string;
  sets: { id: string; members: Member[]; markers: Marker[] }[];
};

type Point = Marker & { id: number };
type TimingSnapshot = {
  points: Point[];
  selected: string;
  selectedMarker: number | null;
  picked: number | null;
};
const historyLimit = 100;

type TimingEntry = {
  arrangementId: string;
  itemId?: string;
  key: MusicalKey;
  track: string;
  scroll: number[];
  listTop?: number;
};

type TimingAppearance = { appearance: Appearance; accentColor: string | null };

export function SlideTimingAction({
  display,
  item,
  disabled,
  saved,
}: {
  display: TimingAppearance;
  item: DeckItem;
  disabled: boolean;
  saved: () => void;
}) {
  const [song, setSong] = useState<Song>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!item.songId || disabled) return;
    const abort = new AbortController();
    setFailed(false);
    api<Song>("/songs/" + item.songId, "GET", undefined, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted) setSong(data);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [item.songId, disabled]);
  const arrangement = song?.arrangements.find(
    (a) => a.id === item.arrangementId,
  );
  return (
    <SlideTimings
      display={display}
      itemId={item.id}
      arrangement={arrangement}
      songTitle={song?.title ?? item.title}
      musicalKey={item.scheduledKey}
      trackId={item.audio?.source === "songs" ? item.audio.trackId : undefined}
      disabled={disabled || failed}
      saved={saved}
    />
  );
}

function scrollParents(button: HTMLElement) {
  const parents: HTMLElement[] = [];
  for (let el = button.parentElement; el; el = el.parentElement) {
    if (
      el === document.scrollingElement ||
      /auto|scroll/.test(getComputedStyle(el).overflowY)
    )
      parents.push(el);
  }
  return parents;
}

export function SlideTimings({
  display,
  arrangement,
  songTitle,
  musicalKey,
  trackId,
  disabled,
  itemId,
  saved,
}: {
  display?: TimingAppearance;
  arrangement?: Arrangement;
  songTitle?: string;
  musicalKey?: string | null;
  trackId?: string;
  disabled: boolean;
  itemId?: string;
  saved?: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const account = useAccountAppearance();
  const { appearance, accentColor } = display ?? account;
  const tracks = useMemo(
    () => (arrangement ? timingTracks(arrangement) : []),
    [arrangement],
  );
  const [entry, setEntry] = useState<TimingEntry | undefined>(
    () => history.state?.timingEditor,
  );
  const active =
    entry && entry.arrangementId === arrangement?.id && entry.itemId === itemId
      ? entry
      : undefined;
  const choice = selectTimingTrack(
    tracks,
    active?.key ?? musicalKey ?? arrangement?.musicalKey,
    active?.track ?? trackId,
    arrangement?.musicalKey,
  );
  // Paint the closed position first, as in Settings. Keep the entrance
  // state above the keyed player so switching mixes doesn't replay it.
  const mounted = !!(active && choice && arrangement);
  const [entered, setEntered] = useState(false);
  useLayoutEffect(() => {
    if (!mounted) {
      setEntered(false);
      return;
    }
    let next = 0;
    const first = requestAnimationFrame(() => {
      next = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(next);
    };
  }, [mounted]);
  const url =
    choice && arrangement
      ? "/arrangements/" +
        arrangement.id +
        "/slide-timings/" +
        encodeURIComponent(choice.key) +
        "/" +
        choice.id
      : "";
  function launch() {
    if (!choice || !arrangement || !trigger.current) return;
    const next: TimingEntry = {
      arrangementId: arrangement.id,
      itemId,
      key: choice.key,
      track: choice.id,
      scroll: scrollParents(trigger.current).map((el) => el.scrollTop),
      listTop: trigger.current
        .closest(".visual-slide-editor")
        ?.querySelector(".editor-slide-list")?.scrollTop,
    };
    history.pushState({ ...history.state, timingEditor: next }, "");
    setEntry(next);
  }
  useEffect(() => {
    const pop = () => {
      if (history.state?.timingEditor) setEntry(history.state.timingEditor);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  function close() {
    setEntry(undefined);
    const button = trigger.current;
    if (!button || !active) return;
    requestAnimationFrame(() => {
      if (button.isConnected) button.focus({ preventScroll: true });
    });
    scrollParents(button).forEach((el, i) => {
      el.scrollTop = active.scroll[i] ?? 0;
    });
    const list = button
      .closest(".visual-slide-editor")
      ?.querySelector(".editor-slide-list");
    if (list && active.listTop !== undefined) list.scrollTop = active.listTop;
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        title={tr("Slide timings")}
        aria-label={tr("Slide timings")}
        className="secondary timing-launch"
        disabled={disabled || !choice}
        onClick={launch}
      >
        <AppIcon name="stopwatch" />
        <span>{tr("Slide timings")}</span>
      </button>
      {active &&
        choice &&
        arrangement &&
        createPortal(
          <div
            className="platform-app timing-host"
            data-appearance={appearance}
            data-custom-accent={accentColor ? "true" : undefined}
            style={{
              ...accentStyle(accentColor),
              display: "contents",
            }}
          >
            <TimingEditor
              key={url}
              entered={entered}
              songTitle={songTitle}
              url={url}
              arrangement={{
                ...arrangement,
                musicalKey: choice.key,
                resources: choice.files,
              }}
              close={close}
              saved={saved}
              selectors={(change) => {
                const choose = (key: string, id?: string) => {
                  const track = selectTimingTrack(tracks, key, id);
                  if (!track || track === choice) return;
                  change(() => {
                    const next = { ...active, key: track.key, track: track.id };
                    history.replaceState(
                      { ...history.state, timingEditor: next },
                      "",
                    );
                    setEntry(next);
                  });
                };
                return (
                  <>
                    <select
                      aria-label={tr("Key")}
                      value={choice.key}
                      onChange={(e) => choose(e.target.value)}
                    >
                      {[...new Set(tracks.map((t) => t.key))].map((key) => (
                        <option key={key} value={key}>
                          {musicalKeyLabel(key)}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={tr("Track")}
                      value={choice.id}
                      onChange={(e) => choose(choice.key, e.target.value)}
                    >
                      {tracks
                        .filter((t) => t.key === choice.key)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.id === "multitrack"
                              ? tr("Multitrack")
                              : t.files[0].name}
                          </option>
                        ))}
                    </select>
                  </>
                );
              }}
            />
          </div>,
          document.body,
        )}
    </>
  );
}

function TimingEditor({
  entered,
  url,
  arrangement,
  songTitle,
  close,
  saved,
  selectors,
}: {
  saved?: () => void;
  entered: boolean;
  selectors: (change: (choose: () => void) => void) => ReactNode;
  url: string;
  arrangement: Arrangement;
  songTitle?: string;
  close: () => void;
}) {
  const { resources: files, chart } = arrangement;
  const [gains, setGains] = useState<Record<string, number>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [lines] = useState(() => lyricLines(chart).lines);
  const [upcoming, setUpcoming] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const line = picked ?? upcoming;
  const lineLabel = (i: number) =>
    lines[i]?.text ||
    sectionLabel(lines[i]?.section ?? "") ||
    tr("Instrumental");
  const [sheet, setSheet] = useState<Sheet>();
  const [selected, setSelected] = useState("");
  const revision = sheet?.revision;
  const linking =
    sheet && selected !== sheet.shared
      ? sheet.sets.find((s) => s.id === selected)
      : undefined;
  const independent = !!sheet?.shared && !selected;
  const [points, setPoints] = useState<Point[]>([]);
  const [duration, setDuration] = useState(0);
  const playhead = useRef<HTMLElement>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const audio = useRef<TimingPreview>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const tabNavigation = useRef(false);
  const [closing, setClosing] = useState(false);
  const onClosed = useRef(close);
  onClosed.current = close;
  const [catalog, setCatalog] = useState<ThemeCatalog>();
  const user = useCurrentUser();
  const themeKey = user && "epsilon.slideTimings.previewTheme." + user.id;
  const [theme, setTheme] = useState("");
  function chooseTheme(id: string) {
    setTheme(id);
    if (themeKey) {
      try {
        appStorage().setItem(themeKey, id);
      } catch {
        /* Storage can be disabled. */
      }
    }
  }
  const previewStyle = useMemo(() => {
    const selected = catalog?.themes.find(
      (t) => t.id === (theme || catalog.defaultThemeId),
    );
    return { ...defaultStyle, ...selected?.style };
  }, [catalog, theme]);
  const slides = useMemo(
    () => lyricSlides(lines, previewStyle),
    [lines, previewStyle],
  );
  const [zoom, setZoom] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const [cue, setCue] = useState("");
  const active = slides.find((slide) => slide.id === cue);
  const shown = linking
    ? linking.markers.map((marker, id) => ({ ...marker, id }))
    : points;
  const ordered = [...shown].sort((a, b) => a.ms - b.ms);
  const dirty =
    sheet &&
    (sheet.shared !== selected ||
      sheet.markers.length !== ordered.length ||
      ordered.some((p, i) => {
        const m = sheet.markers[i];
        return !m || m.ms !== p.ms || m.line !== p.line || m.text !== p.text;
      }));

  const [pendingLeave, setPendingLeave] = useState<{ proceed: () => void }>();
  function requestLeave(proceed: () => void) {
    if (saving || importing || leaving.current) return;
    if (dirty) setPendingLeave({ proceed });
    else proceed();
  }
  const leaving = useRef(false);
  const dismiss = () => {
    leaving.current = true;
    audio.current?.stop();
    setClosing(true);
    if (history.state?.timingEditor?.arrangementId === arrangement.id)
      history.back();
  };
  function requestClose() {
    requestLeave(dismiss);
  }
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const entry = history.state;
    const url = location.href;
    const pop = (event: PopStateEvent) => {
      if (leaving.current) return;
      if (dirty || saving || importing) {
        // Back already moved history. Keep the editor entry in place until
        // the user decides, then dismiss through the normal Back path.
        event.stopImmediatePropagation();
        history.pushState(entry, "", url);
        if (pendingLeave) setPendingLeave(undefined);
        else requestClose();
        return;
      }
      audio.current?.stop();
      setClosing(true);
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (leaving.current) return;
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("popstate", pop, true);
    if (dirty) window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("popstate", pop, true);
      window.removeEventListener("beforeunload", unload);
    };
  }, [dirty, saving, importing, pendingLeave]);
  useLayoutEffect(() => {
    if (entered && !closing) back.current?.focus({ preventScroll: true });
  }, [entered, closing]);
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => onClosed.current(), 270);
    return () => clearTimeout(timer);
  }, [closing]);
  useEffect(() => {
    const abort = new AbortController();
    api<ThemeCatalog>("/slides/themes", "GET", undefined, abort.signal)
      .then((data) => {
        if (abort.signal.aborted) return;
        setCatalog(data);
        let saved: string | null = null;
        try {
          if (themeKey) saved = appStorage().getItem(themeKey);
        } catch {
          /* Use the catalog default. */
        }
        setTheme(
          data.themes.find((t) => t.id === saved)?.id ?? data.defaultThemeId,
        );
      })
      .catch(() => {}); // Songs-only accounts can still preview the built-in style.
    return () => abort.abort();
  }, [themeKey]);
  useLayoutEffect(() => {
    const view = viewport.current;
    if (view && duration)
      view.scrollLeft =
        (((audio.current?.position() ?? 0) * 1000) / duration) *
          view.scrollWidth -
        view.clientWidth / 2;
  }, [zoom, duration]);
  const next = useRef(0);
  const pointerStart = useRef(0);
  const moved = useRef(false);
  const touch = useRef<{ y: number; start: number; double: boolean } | null>(
    null,
  );
  const lastTap = useRef<{ id: number; time: number } | null>(null);
  const [selectedMarker, setSelectedMarker] = useState<number | null>(null);
  const [past, setPast] = useState<TimingSnapshot[]>([]);
  const [future, setFuture] = useState<TimingSnapshot[]>([]);
  const editGroup = useRef<"drag" | "time" | null>(null);
  const snapshot = { points, selected, selectedMarker, picked };

  function remember(group: typeof editGroup.current = null) {
    if (group && editGroup.current === group) return;
    editGroup.current = group;
    setPast((stack) => [...stack.slice(1 - historyLimit), snapshot]);
    setFuture([]);
  }

  function restore(redo: boolean) {
    const target = (redo ? future : past).at(-1);
    if (!target || saving || importing || closing || dragging.current !== null)
      return;
    if (redo) {
      setFuture((stack) => stack.slice(0, -1));
      setPast((stack) => [...stack, snapshot]);
    } else {
      setPast((stack) => stack.slice(0, -1));
      setFuture((stack) => [...stack, snapshot]);
    }
    editGroup.current = null;
    lastTap.current = null;
    setError("");
    setPoints(target.points);
    setSelected(target.selected);
    setSelectedMarker(target.selectedMarker);
    setPicked(target.picked);
  }
  const lyricLabel = useRef<HTMLSpanElement>(null);
  const dragging = useRef<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<Sheet>(url + "?sets=1", "GET", undefined, abort.signal)
      .then((data) => {
        if (abort.signal.aborted) return;
        setSheet(data);
        setSelected(data.shared);
        setPoints(data.markers.map((m) => ({ ...m, id: next.current++ })));
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError(tr("Could not load slide timings."));
      });
    return () => abort.abort();
  }, [url]);
  const lyricList = useRef<HTMLDivElement>(null);
  const editingMarkers = editing && shown.length > 0 && !linking;
  useLayoutEffect(() => {
    const container = lyricList.current;
    const row = container?.querySelector<HTMLElement>('[data-next="true"]');
    if (!drawerOpen || !container || !row) return;
    // Keep scrolling local to the drawer, including when the mixer or the
    // on-screen keyboard changes the available height.
    function reveal(list: HTMLElement, target: HTMLElement) {
      const bounds = list.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      if (rect.top >= bounds.top && rect.bottom <= bounds.bottom) return;
      list.scrollTo({
        top:
          list.scrollTop +
          rect.top -
          bounds.top -
          Math.max(0, (bounds.height - rect.height) / 2),
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    }
    const observer = new ResizeObserver(() => reveal(container, row));
    observer.observe(container);
    observer.observe(row);
    return () => observer.disconnect();
  }, [drawerOpen, editingMarkers, line]);
  const marker = shown.find((p) => p.id === selectedMarker);
  const markerMs = marker?.ms;
  useLayoutEffect(() => {
    const view = viewport.current;
    const label = lyricLabel.current;
    if (!view || !label || markerMs === undefined || !duration) return;
    // Center on the marker, clamping the lyric to the visible part of the timeline.
    const place = () => {
      const x =
        Math.min(1, markerMs / duration) * view.clientWidth * zoom -
        view.scrollLeft;
      label.style.visibility =
        x < 0 || x > view.clientWidth ? "hidden" : "visible";
      const w = label.offsetWidth;
      label.style.transform =
        "translateX(" +
        Math.max(
          0,
          Math.min(x - w / 2, label.parentElement!.clientWidth - 130 - w),
        ) +
        "px)";
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(view);
    resize.observe(label);
    view.addEventListener("scroll", place);
    return () => {
      resize.disconnect();
      view.removeEventListener("scroll", place);
    };
  }, [markerMs, zoom, duration]);
  const latest = useRef<Cue[]>([]);
  const lyrics = useRef<Point[]>([]);
  useLayoutEffect(() => {
    lyrics.current = ordered.filter((p) => lines[p.line]?.text === p.text);
    const cues = lyricCues(lines, slides, lyrics.current);
    latest.current = cues === "changed" ? [] : cues.reverse();
  }, [ordered, slides, lines]);
  useEffect(() => {
    if (!duration || closing) return;
    let previous = -1;
    let lastCue: string | undefined;
    let lastLine = -1;
    function tick() {
      const position = audio.current?.position();
      if (position === undefined) return;
      const ms = position * 1000;
      const fraction = Math.min(1, ms / duration);
      const view = viewport.current;
      const width = playhead.current?.parentElement?.clientWidth ?? 0;
      const x = Math.round(fraction * Math.max(0, width - 2));
      if (playhead.current)
        playhead.current.style.transform = "translate3d(" + x + "px,0,0)";
      if (view && previous !== ms && dragging.current === null) {
        if (x < view.scrollLeft || x > view.scrollLeft + view.clientWidth)
          view.scrollLeft = x - view.clientWidth * 0.25;
      }
      previous = ms;
      const nextLine = nextLyricLine(lyrics.current, ms);
      if (nextLine !== lastLine) {
        lastLine = nextLine;
        setUpcoming(nextLine);
      }
      const id = latest.current.find((cue) => cue.ms <= ms)?.slideId ?? "";
      if (id !== lastCue) {
        lastCue = id;
        setCue(id);
      }
    }
    tick();
    const timer = setInterval(tick, 25);
    return () => clearInterval(timer);
  }, [duration, slides, lines, closing]);
  const duplicate = ordered.some((p, i) => p.ms === ordered[i - 1]?.ms);
  const changed = shown.some((p) => p.text !== lines[p.line]?.text);
  function update(
    id: number,
    patch: Partial<Marker>,
    group: typeof editGroup.current = null,
  ) {
    const point = points.find((p) => p.id === id);
    if (!point || (patch.ms !== undefined && patch.ms === point.ms)) return;
    remember(group);
    setPoints((rows) =>
      rows.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    );
  }
  function removeMarker(id: number) {
    if (linking || saving || importing || closing) return;
    remember();
    setPoints((rows) => rows.filter((p) => p.id !== id));
    setSelectedMarker((current) => (current === id ? null : current));
    lastTap.current = null;
  }
  function record() {
    if (
      linking ||
      !audio.current ||
      !lines[line] ||
      revision === undefined ||
      !duration
    )
      return;
    const position = audio.current.position();
    if (position === undefined) return;
    const ms = Math.round(position * 1000);
    const point = { ms, line, text: lines[line].text, id: next.current++ };
    remember();
    setPoints((rows) => [...rows, point]);
    setPicked(null);
    setUpcoming(ordered.find((m) => m.ms > ms)?.line ?? line + 1);
    setSelectedMarker(point.id);
    if (drawerOpen && editing)
      requestAnimationFrame(() =>
        list.current
          ?.querySelector('[data-id="' + point.id + '"]')
          ?.scrollIntoView({ block: "nearest" }),
      );
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (dragging.current !== null) {
      // Small movements while tapping must never retime a lyric.
      if (
        linking ||
        (!moved.current && Math.abs(e.clientX - pointerStart.current) < 5)
      )
        return;
      moved.current = true;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const ms = Math.round(
      Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * duration,
    );
    if (dragging.current !== null) update(dragging.current, { ms }, "drag");
    else if (duration && e.type === "pointerup") {
      setPicked(null);
      audio.current?.seek(ms / 1000);
    }
  }
  function reviewMarkers() {
    setEditing(true);
    setDrawerOpen(true);
    requestAnimationFrame(() => {
      const first = dialog.current?.querySelector<HTMLElement>(
        ".timing-list [aria-invalid=true]",
      );
      if (first) first.scrollIntoView({ block: "nearest" });
      else list.current?.scrollTo(0, 0);
    });
  }
  async function readTimings(file: File) {
    setImporting(true);
    setError("");
    try {
      const imported =
        file.size <= 32 * 1024 * 1024
          ? importLrc(await file.text(), lines)
          : null;
      if (
        !dialog.current?.open ||
        dialog.current.querySelector(".timing-editor[inert]")
      )
        return;
      if (!imported) {
        setError(
          tr(
            "Could not import this file. Choose an LRC file with up to 2,000 timestamped lines.",
          ),
        );
        return;
      }
      if (
        (points.length || selected) &&
        !window.confirm(
          selected
            ? tr(
                "Replace these timings? Saving will update all tracks sharing this set.",
              )
            : tr("Replace the current markers with the imported timings?"),
        )
      )
        return;
      audio.current?.stop();
      setSelectedMarker(null);
      setPicked(null);
      remember();
      setPoints(imported.map((m) => ({ ...m, id: next.current++ })));
      reviewMarkers();
    } catch {
      setError(
        tr(
          "Could not import this file. Choose an LRC file with up to 2,000 timestamped lines.",
        ),
      );
    } finally {
      setImporting(false);
    }
  }
  function downloadTimings() {
    const name = [
      songTitle,
      arrangement.name,
      musicalKeyLabel(arrangement.musicalKey),
      files[0].kind === "stem" ? tr("Multitrack") : files[0].name,
    ]
      .filter(Boolean)
      .join(" - ");
    const link = document.createElement("a");
    const href = URL.createObjectURL(
      new Blob([exportLrc(ordered, lines)], {
        type: "text/plain;charset=utf-8",
      }),
    );
    link.href = href;
    link.download = name.replace(/[\\/:*?"<>|]/g, "-").slice(0, 160) + ".lrc";
    dialog.current?.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60000);
  }
  async function save(proceed: () => void = dismiss) {
    setSaving(true);
    setError("");
    try {
      const from = linking?.members[0];
      await api(
        url,
        "PUT",
        from
          ? {
              revision,
              link: {
                trackId: from.trackId,
                musicalKey: from.musicalKey,
                revision: from.revision,
              },
            }
          : {
              revision,
              ...(independent ? { independent: true } : {}),
              markers: ordered.map(({ ms, line, text }) => ({
                ms,
                line,
                text,
              })),
            },
      );
      proceed();
      saved?.();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : tr("Unable to save slide timings."),
      );
      setSaving(false);
    }
  }
  const reviewMessage = !(changed || duplicate)
    ? undefined
    : linking
      ? tr(
          "Fix the markers on the original track before linking these timings.",
        )
      : changed
        ? tr(
            "Some markers no longer match the chart. In Lines, reassign or remove the flagged markers to save.",
          )
        : tr("Each marker needs a different time.");
  const saveDisabled =
    saving || importing || revision === undefined || !!reviewMessage;
  const choices = lines.map((l, i) => (
    <option key={i} value={i}>
      {i + 1}. {lineLabel(i)}
    </option>
  ));
  return (
    <dialog
      ref={dialog}
      aria-label={tr("Slide timings")}
      className="timing-screen"
      onPointerDownCapture={() => {
        tabNavigation.current = false;
      }}
      onKeyDown={(event) => {
        if ((event.target as Element).closest("dialog") !== event.currentTarget)
          return;
        if (event.key === "Tab") tabNavigation.current = true;
        const target = event.target as HTMLElement;
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.altKey ||
          target.isContentEditable ||
          target.closest("input:not([type=range]),textarea,[role=textbox]") ||
          event.currentTarget.querySelector(".sidebar-item-menu:popover-open")
        )
          return;
        if (event.ctrlKey || event.metaKey) {
          const key = event.key.toLowerCase();
          if (key === "z" || (key === "y" && !event.shiftKey)) {
            event.preventDefault();
            event.stopPropagation();
            restore(key === "y" || event.shiftKey);
          }
          return;
        }
        const remove = event.key === "Delete" || event.key === "Backspace";
        const nudge = event.key === "ArrowLeft" || event.key === "ArrowRight";
        if (
          event.shiftKey ||
          (!remove && !nudge && ![" ", "Spacebar", "Enter"].includes(event.key))
        )
          return;
        // Keep form editing and keyboard navigation intact. Pointer clicks on
        // toolbar buttons should leave the timing shortcuts available.
        if (
          target.closest("select,[role=combobox]") ||
          (nudge && target.closest("input,[role=slider]")) ||
          (tabNavigation.current &&
            target.closest("button,[role=button],a") &&
            !target.closest("[data-marker]"))
        )
          return;
        if (remove) {
          if (!marker || linking) return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) removeMarker(marker.id);
          return;
        }
        if (nudge) {
          if (!marker || linking || !duration || saving || closing) return;
          event.preventDefault();
          event.stopPropagation();
          const delta = event.key === "ArrowRight" ? 10 : -10;
          update(marker.id, {
            ms: Math.max(0, Math.min(duration, marker.ms + delta)),
          });
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat || saving || importing || closing) return;
        if (event.key === "Enter") record();
        else
          event.currentTarget
            .querySelector<HTMLButtonElement>(
              '.timing-player [data-transport="play"]',
            )
            ?.click();
      }}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (drawerOpen) setDrawerOpen(false);
      }}
    >
      <section
        className="app-settings-view timing-editor"
        data-open={entered && !closing}
        inert={closing}
      >
        <PanelToolbar
          app="songs"
          title={tr("Slide timings")}
          buttonRef={back}
          label={tr("Back")}
          back={() => {
            if (drawerOpen) setDrawerOpen(false);
            else requestClose();
          }}
        >
          <span className="timing-song">
            {songTitle ?? arrangement.name} ·{" "}
            {musicalKeyLabel(arrangement.musicalKey)}
          </span>
          <div className="account-toolbar">
            <input
              ref={fileInput}
              hidden
              type="file"
              accept=".lrc,.txt,text/plain"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void readTimings(file);
              }}
            />
            {(["undo", "redo"] as const).map((action) => {
              const redo = action === "redo";
              const label = redo ? tr("Redo") : tr("Undo");
              return (
                <button
                  key={action}
                  type="button"
                  className="secondary toolbar-icon-button"
                  title={label}
                  aria-label={label}
                  aria-keyshortcuts={
                    redo ? "Control+y Meta+Shift+z" : "Control+z Meta+z"
                  }
                  disabled={
                    saving || importing || !(redo ? future : past).length
                  }
                  onClick={() => restore(redo)}
                >
                  <AppIcon name={action} />
                </button>
              );
            })}
            <ActionPopover
              label={tr("Timing files")}
              icon="more"
              className="toolbar-icon-button"
              disabled={saving || importing || revision === undefined}
              actions={[
                {
                  id: "import",
                  icon: "download",
                  label: tr("Import timings"),
                  disabled: !!linking,
                  choose: () => fileInput.current?.click(),
                },
                {
                  id: "export",
                  icon: "upload",
                  label: tr("Export timings"),
                  disabled: !ordered.length || changed || duplicate,
                  choose: downloadTimings,
                },
              ]}
            />

            <button
              type="button"
              disabled={saveDisabled}
              onClick={() => void save()}
            >
              <AppIcon name="save" />
              {linking ? tr("Link timings") : tr("Save")}
            </button>
          </div>
        </PanelToolbar>
        <fieldset disabled={saving || importing}>
          <div className="timing-stage" data-drawer={drawerOpen}>
            <div className="timing-stage-body">
              <div className="timing-preview">
                <SlideCanvas
                  style={previewStyle}
                  cueKey={active?.id ?? "intro"}
                  text={active?.text ?? ""}
                  label={tr("Slide timings")}
                  playMedia
                  mutedMedia
                />
              </div>
            </div>
            <aside
              className="timing-drawer"
              inert={!drawerOpen}
              data-open={drawerOpen}
            >
              <div className="timing-heading">
                <strong>{tr("Lyric lines")}</strong>
                {shown.length > 0 && !linking && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setEditing(!editing)}
                  >
                    <AppIcon name={editing ? "check" : "edit"} />
                    {editing ? tr("Done") : tr("Edit")}
                  </button>
                )}
                <button
                  type="button"
                  className="secondary toolbar-icon-button"
                  aria-label={tr("Close")}
                  onClick={() => setDrawerOpen(false)}
                >
                  <AppIcon name="close" />
                </button>
              </div>
              {editingMarkers ? (
                <>
                  {shown.length > 0 && (
                    <>
                      <small>
                        {tr("Time (seconds)")} · {tr("Lyric line")}
                      </small>
                      <div className="timing-list" ref={list}>
                        {ordered.map((p, i) => (
                          <div key={p.id} data-id={p.id}>
                            <input
                              disabled={!!linking}
                              type="number"
                              aria-label={tr("Time (seconds)")}
                              aria-invalid={
                                ordered[i - 1]?.ms === p.ms ||
                                ordered[i + 1]?.ms === p.ms
                              }
                              step=".001"
                              min="0"
                              value={p.ms / 1000}
                              onBlur={() => {
                                editGroup.current = null;
                              }}
                              onChange={(e) => {
                                if (Number.isFinite(e.target.valueAsNumber))
                                  update(
                                    p.id,
                                    {
                                      ms: Math.max(
                                        0,
                                        Math.round(
                                          e.target.valueAsNumber * 1000,
                                        ),
                                      ),
                                    },
                                    "time",
                                  );
                              }}
                            />
                            <select
                              disabled={!!linking}
                              aria-label={tr("Lyric line")}
                              aria-invalid={lines[p.line]?.text !== p.text}
                              value={
                                lines[p.line]?.text === p.text ? p.line : ""
                              }
                              onChange={(e) => {
                                const line = Number(e.target.value);
                                update(p.id, { line, text: lines[line].text });
                              }}
                            >
                              {lines[p.line]?.text !== p.text && (
                                <option disabled value="">
                                  ⚠ {p.text || tr("Instrumental")}
                                </option>
                              )}
                              {choices}
                            </select>
                            <button
                              className="secondary"
                              type="button"
                              disabled={!!linking}
                              aria-label={tr("Remove")}
                              onClick={() => removeMarker(p.id)}
                            >
                              <AppIcon name="close" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              ) : (
                <div className="timing-lyrics" ref={lyricList}>
                  {lines.map((l, i) => {
                    const markers = ordered.filter((p) => p.line === i);
                    return (
                      <div
                        key={i}
                        className="timing-lyric"
                        data-next={line === i}
                      >
                        <div>
                          {markers.map((m) => (
                            <button
                              type="button"
                              key={m.id}
                              className="secondary"
                              disabled={!duration}
                              aria-pressed={selectedMarker === m.id}
                              onClick={() => {
                                setPicked(null);
                                setSelectedMarker(m.id);
                                audio.current?.seek(m.ms / 1000);
                              }}
                            >
                              {Math.floor(m.ms / 60000)}:
                              {String(Math.floor(m.ms / 1000) % 60).padStart(
                                2,
                                "0",
                              )}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="secondary"
                          disabled={!!linking}
                          aria-pressed={line === i}
                          onClick={() => {
                            setPicked(i);
                            if (window.matchMedia("(max-width: 700px)").matches)
                              setDrawerOpen(false);
                          }}
                        >
                          {lineLabel(i)}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </aside>
          </div>
          {error && <p role="alert">{error}</p>}
          {reviewMessage && (
            <div role="alert" className="timing-review">
              {reviewMessage}
              {!linking && (
                <button
                  type="button"
                  className="secondary"
                  onClick={reviewMarkers}
                >
                  {tr("Review in Lines")}
                </button>
              )}
            </div>
          )}

          <div className="timing-cue">
            <div className="timing-tools">
              <button
                type="button"
                className="secondary"
                aria-expanded={drawerOpen}
                onClick={() => {
                  if (drawerOpen) setDrawerOpen(false);
                  else if (changed || duplicate) reviewMarkers();
                  else {
                    setEditing(false);
                    setDrawerOpen(true);
                  }
                }}
              >
                <AppIcon name="lyricList" />
                {tr("Lines")}
              </button>
              <div className="timing-theme">
                <label>
                  {tr("Preview theme")}
                  <select
                    value={theme || catalog?.defaultThemeId || ""}
                    onChange={(e) => chooseTheme(e.target.value)}
                    disabled={!catalog}
                  >
                    {catalog?.themes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.id === catalog.defaultThemeId
                          ? tr("Default")
                          : t.name}
                      </option>
                    )) ?? <option value="">{tr("Default")}</option>}
                  </select>
                </label>
              </div>
            </div>
            <div className="timing-next" aria-live="polite">
              {lines.length ? (
                <>
                  <small>{tr("Next line")}</small>
                  <span>
                    {lines[line] ? lineLabel(line) : tr("End of lyrics")}
                  </span>
                </>
              ) : (
                tr("Save lyrics in the chord chart first.")
              )}
            </div>
            <div className="timing-actions">
              <div className="timing-selectors">
                {selectors((choose) =>
                  requestLeave(() => {
                    audio.current?.stop();
                    choose();
                  }),
                )}
                <ActionPopover
                  label={tr("Share timings")}
                  icon={<AppIcon name="link" />}
                  className="toolbar-icon-button timing-share"
                  active={!!selected}
                  disabled={!sheet || saving}
                >
                  <div className="timing-options">
                    <strong>
                      {files.length === 1 ? files[0].name : tr("Multitrack")}
                    </strong>
                    {sheet?.sets.length ? (
                      <>
                        <label>
                          {tr("Use timings from")}
                          <select
                            value={selected}
                            onChange={(e) => {
                              setSelectedMarker(null);
                              setPicked(null);
                              remember();
                              setSelected(e.target.value);
                              setError("");
                            }}
                          >
                            <option value="">
                              {tr("Independent timings")}
                            </option>
                            {sheet.sets.map((s) => (
                              <option value={s.id} key={s.id}>
                                {s.members
                                  .map(
                                    (m) =>
                                      musicalKeyLabel(m.musicalKey) +
                                      " · " +
                                      (m.name ?? tr("Multitrack")),
                                  )
                                  .join(", ")}
                              </option>
                            ))}
                          </select>
                        </label>
                        {linking ? (
                          <small>
                            {points.length
                              ? tr(
                                  "Linking replaces this track’s markers with the selected set.",
                                )
                              : tr(
                                  "This track will follow changes to the selected timings.",
                                )}
                          </small>
                        ) : independent ? (
                          <small>
                            {tr(
                              "Save to keep a separate copy of these timings.",
                            )}
                          </small>
                        ) : selected ? (
                          <small>
                            {tr(
                              "Shared edits apply to all tracks in this set.",
                            )}
                          </small>
                        ) : null}
                      </>
                    ) : (
                      <small>
                        {tr(
                          "No other timing sets are available for this arrangement.",
                        )}
                      </small>
                    )}
                  </div>
                </ActionPopover>
              </div>
              <button
                type="button"
                aria-keyshortcuts="Enter"
                onClick={record}
                disabled={
                  !!linking ||
                  revision === undefined ||
                  !duration ||
                  !lines[line]
                }
              >
                <AppIcon name="flag" />
                {tr("Mark line")}
              </button>
            </div>
          </div>
          {duration > 0 && (
            <div className="timing-timeline">
              <div className="timing-track">
                <div className="timing-caption" aria-live="polite">
                  {marker && (
                    <span ref={lyricLabel} dir="auto">
                      <bdi>
                        {Math.floor(marker.ms / 60000)}:
                        {((marker.ms % 60000) / 1000)
                          .toFixed(3)
                          .padStart(6, "0")}
                      </bdi>
                      {" · "}
                      {marker.text || lineLabel(marker.line)}
                    </span>
                  )}
                </div>
                <div className="timing-viewport" ref={viewport}>
                  <div
                    style={{ width: zoom * 100 + "%" }}
                    className="timing-wave"
                    onPointerDown={(e) => {
                      if (!e.isPrimary || e.button !== 0) return;
                      const id = (e.target as Element).closest<HTMLElement>(
                        "[data-marker]",
                      )?.dataset.marker;
                      editGroup.current = null;
                      pointerStart.current = e.clientX;
                      moved.current = false;
                      dragging.current = id === undefined ? null : Number(id);
                      const prior = lastTap.current;
                      lastTap.current = null;
                      touch.current =
                        e.pointerType === "touch" && dragging.current !== null
                          ? {
                              y: e.clientY,
                              start: e.timeStamp,
                              double:
                                prior?.id === dragging.current &&
                                e.timeStamp - prior.time <= 350,
                            }
                          : null;
                      setSelectedMarker(dragging.current);
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                      if (!e.currentTarget.hasPointerCapture(e.pointerId))
                        return;
                      if (
                        touch.current &&
                        Math.abs(e.clientY - touch.current.y) > 10
                      )
                        touch.current = null;
                      drag(e);
                    }}
                    onPointerUp={(e) => {
                      if (!e.currentTarget.hasPointerCapture(e.pointerId))
                        return;
                      drag(e);
                      const tap = touch.current,
                        id = dragging.current;
                      if (
                        !tap ||
                        id === null ||
                        moved.current ||
                        Math.abs(e.clientY - tap.y) > 10 ||
                        e.timeStamp - tap.start > 350
                      )
                        return;
                      if (tap.double) removeMarker(id);
                      else lastTap.current = { id, time: e.timeStamp };
                    }}
                    onLostPointerCapture={() => {
                      dragging.current = null;
                      editGroup.current = null;
                    }}
                  >
                    <TimingWaveform
                      arrangement={arrangement}
                      gains={gains}
                      duration={duration}
                    />
                    {shown.map((p) => (
                      <span
                        key={p.id}
                        role="button"
                        tabIndex={0}
                        aria-pressed={p.id === selectedMarker}
                        aria-keyshortcuts={
                          p.id === selectedMarker && !linking
                            ? "ArrowLeft ArrowRight Delete Backspace"
                            : undefined
                        }
                        aria-label={p.text || lineLabel(p.line)}
                        onKeyDown={(e) => {
                          if (
                            tabNavigation.current &&
                            p.id !== selectedMarker &&
                            (e.key === "Enter" || e.key === " ")
                          ) {
                            e.preventDefault();
                            setSelectedMarker(p.id);
                          }
                        }}
                        title={p.text}
                        data-marker={p.id}
                        style={{
                          left: Math.min(100, (100 * p.ms) / duration) + "%",
                        }}
                      />
                    ))}
                    <i ref={playhead} aria-hidden="true" />
                  </div>
                </div>
              </div>
              <div className="timing-zoom">
                <button
                  type="button"
                  className="secondary toolbar-icon-button"
                  disabled={zoom <= 1}
                  title={tr("Zoom out")}
                  aria-label={tr("Zoom out")}
                  onClick={() => setZoom(zoom / 2)}
                >
                  <AppIcon name="minus" />
                </button>
                <span>{zoom}×</span>
                <button
                  type="button"
                  className="secondary toolbar-icon-button"
                  disabled={zoom >= 64}
                  title={tr("Zoom in")}
                  aria-label={tr("Zoom in")}
                  onClick={() => setZoom(zoom * 2)}
                >
                  <AppIcon name="add" />
                </button>
              </div>
            </div>
          )}
          <div className="timing-player">
            <RehearsalPlayer
              arrangement={arrangement}
              timingPreview={audio}
              onPreviewGains={setGains}
              autoLoad
              dock
              pedalsEnabled={false}
              close={requestClose}
              audioMode={files[0].kind === "stem" ? "stems" : "practice"}
              onPrepared={(player) =>
                setDuration(Math.round(player.duration * 1000))
              }
            />
          </div>
        </fieldset>
      </section>
      <ModalPresence>
        {pendingLeave && (
          <Modal
            title={tr("Unsaved changes")}
            alert
            className="timing-leave"
            close={() => setPendingLeave(undefined)}
          >
            <p>{reviewMessage ?? tr("Save your changes before leaving?")}</p>
            <div className="modal-actions">
              <button
                type="button"
                className="secondary"
                autoFocus
                onClick={() => setPendingLeave(undefined)}
              >
                {tr("Keep editing")}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setPendingLeave(undefined);
                  pendingLeave.proceed();
                }}
              >
                {tr("Leave without saving")}
              </button>
              <button
                type="button"
                disabled={saveDisabled}
                onClick={() => {
                  setPendingLeave(undefined);
                  void save(pendingLeave.proceed);
                }}
              >
                {linking ? tr("Link timings") : tr("Save")}
              </button>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </dialog>
  );
}

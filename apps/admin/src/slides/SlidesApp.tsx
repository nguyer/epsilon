import { useEffect, useRef, useState } from "react";
import {
  defaultStyle,
  styleInput,
  customInput,
  lyricSlides,
  type DeckItem,
  type Room,
  type OutputState,
  type SlideStyle,
  type RecordState,
  type CustomSlides,
} from "@church/slides-model";
import type { ServicePlan } from "@church/planning-model";
import { openSlidesChannel, applyLive, applySnapshot } from "./channel";
import "./slides.css";
import { moveSlide, arrowDirection, type Direction } from "./navigation";
type Session = { token: string; name: string };
async function request<T>(
  path: string,
  session: Session | null,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const res = await fetch("/api/slides" + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok)
    throw new Error(
      data.issues?.[0]?.message ?? data.message ?? "Slides request failed",
    );
  return data;
}
const emptyOutput: OutputState = {
  itemId: null,
  slideId: null,
  text: "",
  style: defaultStyle,
  blank: true,
};
export function SlideCanvas({
  text,
  style,
  blank = false,
  label,
}: {
  text: string;
  style: SlideStyle;
  blank?: boolean;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current || !content.current) return;
    const fit = () => {
      if (!box.current || !content.current) return;
      const scale = box.current.clientWidth / 1280;
      let size = style.fontSize * scale;
      content.current.style.fontSize = `${size}px`;
      while (
        (content.current.scrollHeight > content.current.clientHeight + 1 ||
          content.current.scrollWidth > content.current.clientWidth + 1) &&
        size > 8 * scale
      ) {
        size -= Math.max(0.1, scale);
        content.current.style.fontSize = `${size}px`;
      }
    };
    const observer = new ResizeObserver(fit);
    observer.observe(box.current);
    fit();
    return () => observer.disconnect();
  }, [text, style]);
  return (
    <div
      ref={box}
      className="slide-canvas"
      role="img"
      aria-label={label}
      style={{
        background: blank ? "#000000" : style.background,
        color: style.foreground,
        textAlign: style.align,
      }}
    >
      <div ref={content}>{blank ? "" : text}</div>
    </div>
  );
}
export function AudienceScreen({ serviceId }: { serviceId: string }) {
  const [output, setOutput] = useState(emptyOutput),
    [connected, setConnected] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const channel = openSlidesChannel({
      subscription: { role: "audience", serviceId },
      status: setConnected,
      error: () => {},
      event: (event) => {
        if (event.type === "output") setOutput(event.output);
      },
    });
    return () => channel.close();
  }, [serviceId]);
  return (
    <div className="audience-screen" ref={host}>
      <SlideCanvas {...output} label="Audience output" />
      <div className="screen-actions">
        <button onClick={() => void host.current?.requestFullscreen?.()}>
          Full screen
        </button>
        {!connected && <span>Connection lost · holding last slide</span>}
      </div>
    </div>
  );
}
export function SlidesApp({ exit }: { exit: () => void }) {
  const [session, setSession] = useState<Session | null>(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem("church.slides.session") || "null",
      );
    } catch {
      return null;
    }
  });
  const [services, setServices] = useState<ServicePlan[]>([]),
    [serviceId, setServiceId] = useState(""),
    [room, setRoom] = useState<Room | null>(null),
    [itemId, setItemId] = useState(""),
    [preview, setPreview] = useState(0),
    [error, setError] = useState(""),
    [connected, setConnected] = useState(false),
    [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false),
    [draft, setDraft] = useState<{
      item: DeckItem;
      style: SlideStyle;
      custom: CustomSlides;
    } | null>(null),
    [dirty, setDirty] = useState(false);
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
  const selectedTile = useRef<HTMLButtonElement>(null);
  const channel = useRef<ReturnType<typeof openSlidesChannel> | null>(null);
  useEffect(() => {
    if (!session) return;
    setConnected(false);
    const connection = openSlidesChannel({
      subscription: {
        role: "controller",
        serviceId: serviceId || null,
        token: session.token,
        clientId: clientId.current,
      },
      status: setConnected,
      error: setError,
      event: (event) => {
        if (event.type === "snapshot") {
          setServices(event.services);
          setRoom((current) => applySnapshot(current, event.room));
        } else if (event.type === "live")
          setRoom((current) => applyLive(current, event.record));
        else if (event.type === "presence")
          setRoom((current) =>
            current?.service.id === event.serviceId
              ? { ...current, peers: event.peers }
              : current,
          );
      },
    });
    channel.current = connection;
    connection.presence(target.current);
    return () => {
      connection.close();
      if (channel.current === connection) channel.current = null;
    };
  }, [session, serviceId]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const item = room?.items.find((i) => i.id === itemId) ?? room?.items[0];
  const live = (room?.live.data as OutputState | null) ?? emptyOutput;
  const slides =
    draft && editing
      ? draft.item.kind === "song"
        ? lyricSlides(draft.item.lines, draft.style)
        : draft.custom.slides.map((s) => ({ ...s, section: s.title }))
      : (item?.slides ?? []);
  const chosen = slides[Math.min(preview, slides.length - 1)];
  useEffect(() => {
    selectedTile.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [item?.id, chosen?.id]);
  const selectedStyle =
    draft && editing ? draft.style : (item?.style ?? defaultStyle);
  target.current = {
    target:
      editing && draft
        ? `Editing ${draft.item.title}`
        : item
          ? `Viewing ${item.title}`
          : "Choosing service",
    draft:
      editing && dirty
        ? draft?.item.kind === "song"
          ? `${draft.style.linesPerSlide} lines per slide · ${draft.style.fontSize}px · formatting draft`
          : (draft?.custom.slides
              .map((s) => `${s.title}: ${s.text}`)
              .join("\n")
              .slice(0, 2000) ?? "")
        : "",
  };
  useEffect(() => {
    channel.current?.presence(target.current);
  }, [target.current.target, target.current.draft, session, serviceId]);
  function leaveDraft() {
    if (dirty && !window.confirm("Discard your unsaved slide changes?"))
      return false;
    setEditing(false);
    setDraft(null);
    setDirty(false);
    return true;
  }
  function edit() {
    if (!item) return;
    setDraft({
      item: structuredClone(item),
      style: structuredClone(item.style),
      custom: customInput.parse(
        item.kind === "song"
          ? { slides: [], style: item.style }
          : (item.record.data ?? { slides: [], style: item.style }),
      ),
    });
    setEditing(true);
    setDirty(false);
    setPreview(0);
  }
  async function save() {
    if (!draft || !session || !room) return;
    setBusy(true);
    setError("");
    try {
      await request(
        `/services/${serviceId}/items/${draft.item.id}`,
        session,
        "PUT",
        {
          revision: draft.item.record.revision,
          sourceHash: draft.item.sourceHash,
          data:
            draft.item.kind === "song"
              ? draft.style
              : { ...draft.custom, style: draft.style },
        },
      );
      setEditing(false);
      setDraft(null);
      setDirty(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function take(
    blank?: boolean,
    selection?: { item: DeckItem; slideId: string },
  ) {
    if (
      !session ||
      !room ||
      !connected ||
      sending.current ||
      (blank === undefined && (!selection || editing))
    )
      return false;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await request<RecordState>(
        `/services/${serviceId}/live`,
        session,
        "PUT",
        blank !== undefined
          ? { revision: room.live.revision, blank }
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
      setBusy(false);
    }
  }
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const element = event.target instanceof HTMLElement ? event.target : null;
      const typing =
        !!element?.closest("input, textarea, select, [role=textbox]") ||
        !!element?.isContentEditable;
      const direction = arrowDirection(event, editing, typing);
      if (
        !direction ||
        !session ||
        !room ||
        !item ||
        !connected ||
        busy ||
        sending.current
      )
        return;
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
      event.preventDefault();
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
            if (!ok)
              armed.current = {
                itemId: next.itemId,
                slideId: next.slideId,
                direction,
              };
          },
        );
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [session, room, item, chosen, connected, busy, editing]);
  if (!session)
    return (
      <SignIn
        exit={exit}
        enter={(value) => {
          sessionStorage.setItem(
            "church.slides.session",
            JSON.stringify(value),
          );
          setError("");
          setSession(value);
        }}
      />
    );
  return (
    <div className="slides-app">
      <header className="slides-header">
        <button
          className="secondary"
          onClick={() => {
            if (leaveDraft()) exit();
          }}
        >
          Library
        </button>
        <div>
          <small>SLIDES CONTROLLER</small>
          <h1>Plan it. Preview it. Show it.</h1>
        </div>
        <span>{session.name}</span>
        <button
          className="secondary"
          onClick={() => {
            if (!leaveDraft()) return;
            void request("/auth/logout", session, "POST").finally(() => {
              sessionStorage.removeItem("church.slides.session");
              setSession(null);
              setRoom(null);
            });
          }}
        >
          Sign out
        </button>
      </header>
      <div className="slides-service">
        <label>
          Service
          <select
            value={serviceId}
            disabled={busy}
            onChange={(e) => {
              if (!leaveDraft()) return;
              armed.current = null;
              setRoom(null);
              setServiceId(e.target.value);
              setItemId("");
              setPreview(0);
              setError("");
            }}
          >
            <option value="">Choose a service</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.serviceDate} · {s.title}
              </option>
            ))}
          </select>
        </label>
        <span role="status">
          {serviceId
            ? connected
              ? "● Connected · live updates"
              : "○ Reconnecting; live controls paused"
            : "Choose a service to begin"}
        </span>
        {serviceId && (
          <a href={`/?screen=${serviceId}`} target="_blank" rel="noreferrer">
            Open audience screen ↗
          </a>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="slides-layout">
        <aside className="slides-order">
          <h2>Service order</h2>
          {room?.items.map((i) => (
            <button
              key={i.id}
              className={item?.id === i.id ? "selected" : "secondary"}
              onClick={() => {
                if (!leaveDraft()) return;
                armed.current = null;
                setItemId(i.id);
                setPreview(0);
              }}
            >
              <small>{i.kind === "song" ? "SONG" : i.kind.toUpperCase()}</small>
              <strong>{i.title}</strong>
              <span>
                {i.slides.length
                  ? `${i.slides.length} slides`
                  : "Divider · no slides"}
              </span>
            </button>
          ))}
          {!room && (
            <p>
              Welcome, prayer and other items appear here alongside the service
              songs.
            </p>
          )}
        </aside>
        <section className="slides-work">
          <div className="slides-controls">
            <button
              disabled={!item || editing || busy || !!room?.service.archivedAt}
              className="secondary"
              onClick={edit}
            >
              {item?.kind === "song"
                ? "Arrange & style lyrics"
                : "Edit this item's slides"}
            </button>
          </div>
          {editing && draft && (
            <section className="slide-editor">
              <div className="row">
                <h2>
                  {draft.item.kind === "song"
                    ? "Song formatting"
                    : "Text slides"}{" "}
                  · {draft.item.title}
                </h2>
                <span>{dirty ? "Unsaved draft" : "Editing"}</span>
              </div>
              {room?.items.find((i) => i.id === draft.item.id)?.record
                .revision !== draft.item.record.revision && (
                <p className="error">
                  Another operator saved this item. Your draft remains here.
                  Copy any text you need, then reload this editor.
                </p>
              )}
              <div className="format-controls">
                <label>
                  Lines per song slide
                  <select
                    value={draft.style.linesPerSlide}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        style: {
                          ...draft.style,
                          linesPerSlide: Number(e.target.value),
                        },
                      });
                      setDirty(true);
                    }}
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Text size
                  <input
                    type="number"
                    min={24}
                    max={100}
                    value={draft.style.fontSize}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        style: {
                          ...draft.style,
                          fontSize: Number(e.target.value),
                        },
                      });
                      setDirty(true);
                    }}
                  />
                </label>
                <label>
                  Alignment
                  <select
                    value={draft.style.align}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        style: {
                          ...draft.style,
                          align: e.target.value as "left" | "center",
                        },
                      });
                      setDirty(true);
                    }}
                  >
                    <option value="center">Center</option>
                    <option value="left">Left</option>
                  </select>
                </label>
                {(["foreground", "background"] as const).map((field) => (
                  <label key={field}>
                    {field === "foreground" ? "Text color" : "Background"}
                    <input
                      type="color"
                      value={draft.style[field]}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          style: { ...draft.style, [field]: e.target.value },
                        });
                        setDirty(true);
                      }}
                    />
                  </label>
                ))}
              </div>
              {draft.item.kind === "song" ? (
                <>
                  <p>
                    Lyrics come only from this arrangement's ChordPro chart.
                    Edit words in the music library. Section boundaries are
                    kept; add a break before any line below.
                  </p>
                  <div className="lyric-breaks">
                    {draft.item.lines.map((line) => (
                      <label key={line.index}>
                        <input
                          type="checkbox"
                          disabled={line.index === 0 || line.boundary}
                          checked={
                            line.boundary ||
                            line.index === 0 ||
                            draft.style.breaks.includes(line.index)
                          }
                          onChange={(e) => {
                            setDraft({
                              ...draft,
                              style: {
                                ...draft.style,
                                breaks: e.target.checked
                                  ? [...draft.style.breaks, line.index]
                                  : draft.style.breaks.filter(
                                      (n) => n !== line.index,
                                    ),
                              },
                            });
                            setDirty(true);
                          }}
                        />
                        <span>
                          <small>{line.section}</small>
                          {line.text}
                        </span>
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <p>
                    Leave this item empty to use it only as a service divider.
                  </p>
                  {draft.custom.slides.map((slide, n) => (
                    <div className="custom-slide-editor" key={slide.id}>
                      <label>
                        Slide {n + 1} label
                        <input
                          value={slide.title}
                          maxLength={120}
                          onChange={(e) => {
                            setDraft({
                              ...draft,
                              custom: {
                                ...draft.custom,
                                slides: draft.custom.slides.map((s, i) =>
                                  i === n ? { ...s, title: e.target.value } : s,
                                ),
                              },
                            });
                            setDirty(true);
                          }}
                        />
                      </label>
                      <label>
                        Slide {n + 1} text
                        <textarea
                          value={slide.text}
                          maxLength={2000}
                          onChange={(e) => {
                            setDraft({
                              ...draft,
                              custom: {
                                ...draft.custom,
                                slides: draft.custom.slides.map((s, i) =>
                                  i === n ? { ...s, text: e.target.value } : s,
                                ),
                              },
                            });
                            setDirty(true);
                          }}
                        />
                      </label>
                      <button
                        className="secondary"
                        onClick={() => {
                          setDraft({
                            ...draft,
                            custom: {
                              ...draft.custom,
                              slides: draft.custom.slides.filter(
                                (_, i) => i !== n,
                              ),
                            },
                          });
                          setDirty(true);
                        }}
                      >
                        Remove slide {n + 1}
                      </button>
                    </div>
                  ))}
                  <button
                    disabled={draft.custom.slides.length >= 50}
                    className="secondary"
                    onClick={() => {
                      const bytes = new Uint8Array(16);
                      crypto.getRandomValues(bytes);
                      bytes[6] = (bytes[6] & 15) | 64;
                      bytes[8] = (bytes[8] & 63) | 128;
                      const hex = Array.from(bytes, (b) =>
                        b.toString(16).padStart(2, "0"),
                      ).join("");
                      const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
                      setDraft({
                        ...draft,
                        custom: {
                          ...draft.custom,
                          slides: [
                            ...draft.custom.slides,
                            { id, title: "", text: "" },
                          ],
                        },
                      });
                      setDirty(true);
                    }}
                  >
                    + Add text slide
                  </button>
                </>
              )}
              <div className="slides-controls">
                <button
                  disabled={
                    busy || !dirty || !styleInput.safeParse(draft.style).success
                  }
                  onClick={() => void save()}
                >
                  Save changes
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    if (leaveDraft()) setError("");
                  }}
                >
                  Cancel
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    if (
                      dirty &&
                      !window.confirm(
                        "Discard this draft and load the latest saved version?",
                      )
                    )
                      return;
                    edit();
                    setError("");
                  }}
                >
                  Reload editor
                </button>
              </div>
            </section>
          )}
          {item?.warnings.map((w) => (
            <p className="slide-warning" key={w}>
              {w}
            </p>
          ))}
          <div className="slide-grid">
            {slides.map((slide, n) => (
              <button
                className={preview === n ? "slide-tile selected" : "slide-tile"}
                key={slide.id}
                ref={preview === n ? selectedTile : undefined}
                aria-pressed={preview === n}
                onClick={() => {
                  armed.current = null;
                  setPreview(n);
                }}
                onDoubleClick={() => {
                  if (editing || busy || !connected || !item) return;
                  armed.current = null;
                  setPreview(n);
                  void take(undefined, { item, slideId: slide.id });
                }}
              >
                <SlideCanvas
                  text={slide.text}
                  style={selectedStyle}
                  label={`Slide ${n + 1}: ${slide.section ?? "Text"}`}
                />
                <span>
                  {n + 1} · {slide.section || "Text"}
                  {live.itemId === item?.id &&
                  live.slideId === slide.id &&
                  !live.blank
                    ? " · LIVE"
                    : ""}
                </span>
              </button>
            ))}
          </div>
          {item && !slides.length && !editing && (
            <p>
              No slides here yet.{" "}
              {item.kind === "song"
                ? "Add lyrics to this arrangement's ChordPro chart in the library."
                : "Keep this as a divider, or add a text slide."}
            </p>
          )}
        </section>
        <aside className="slides-live" aria-label="Live output controls">
          <h2 className="live-label">Audience · LIVE</h2>
          <SlideCanvas {...live} label="Current audience slide" />
          <button
            disabled={busy || !connected || (live.blank && !live.text)}
            className="secondary"
            onClick={() => void take(!live.blank)}
          >
            {live.blank ? "Restore audience" : "Black screen"}
          </button>
        </aside>
      </div>
    </div>
  );
}
function SignIn({
  enter,
  exit,
}: {
  enter: (s: Session) => void;
  exit: () => void;
}) {
  const [name, setName] = useState(""),
    [password, setPassword] = useState(""),
    [register, setRegister] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <div className="slides-login">
      <button className="secondary" onClick={exit}>
        Back to library
      </button>
      <small>CHURCH WORSHIP · SLIDES</small>
      <h1>Make Sunday easy to follow.</h1>
      <p>
        Sign in with your operator name so your team can see who is working on
        each part of the service.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          void request<Session>(
            register ? "/auth/register" : "/auth/login",
            null,
            "POST",
            { name, password },
          )
            .then(enter)
            .catch((e) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Operator name
          <input
            required
            minLength={3}
            maxLength={40}
            pattern="[A-Za-z0-9_-]+"
            autoComplete="username"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            required
            minLength={10}
            maxLength={200}
            autoComplete={register ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button disabled={busy}>
          {busy
            ? "Please wait…"
            : register
              ? "Create operator account"
              : "Sign in"}
        </button>
      </form>
      <button className="secondary" onClick={() => setRegister(!register)}>
        {register
          ? "Use an existing account"
          : "Create a local operator account"}
      </button>
      <p className="muted">
        Local-network proof of concept. Registration is open to this network;
        all operators have the same slides permissions.
      </p>
    </div>
  );
}

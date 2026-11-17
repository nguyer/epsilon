import { useEffect, useRef, useState } from "react";
import {
  defaultStyle,
  type DeckItem,
  type Room,
  type OutputState,
  type RecordState,
} from "@church/slides-model";
import type { ServicePlan } from "@church/planning-model";
import { openSlidesChannel, applyLive, applySnapshot } from "./channel";
import "./slides.css";
import { SlideCanvas } from "./SlideCanvas";
import { SlideEditor, type SlideEditorHandle } from "./SlideEditor";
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
    throw Object.assign(
      new Error(
        data.issues?.[0]?.message ?? data.message ?? "Slides request failed",
      ),
      { status: res.status },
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
  const [editing, setEditing] = useState(false);
  const [editingItem, setEditingItem] = useState<DeckItem | null>(null);
  const [editorPresence, setEditorPresence] = useState("");
  const [formatSidebar, setFormatSidebar] = useState<HTMLDivElement | null>(
    null,
  );
  const editor = useRef<SlideEditorHandle>(null);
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
  const item = room?.items.find((i) => i.id === itemId) ?? room?.items[0];
  const live = (room?.live.data as OutputState | null) ?? emptyOutput;
  const slides = item?.slides ?? [];
  const chosen = slides[Math.min(preview, slides.length - 1)];
  useEffect(() => {
    selectedTile.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [item?.id, chosen?.id]);
  const selectedStyle = item?.style ?? defaultStyle;
  target.current = {
    target:
      editing && editingItem
        ? `Editing ${editingItem.title}`
        : item
          ? `Viewing ${item.title}`
          : "Choosing service",
    draft: editing ? editorPresence : "",
  };
  useEffect(() => {
    channel.current?.presence(target.current);
  }, [target.current.target, target.current.draft, session, serviceId]);
  async function leaveDraft() {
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
  function edit() {
    if (!item) return;
    setError("");
    setEditingItem(structuredClone(item));
    setEditing(true);
    setEditorPresence("");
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
          onClick={async () => {
            if (await leaveDraft()) exit();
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
          onClick={async () => {
            if (!(await leaveDraft())) return;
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
            onChange={async (e) => {
              const selectedService = e.currentTarget.value;
              if (!(await leaveDraft())) return;
              armed.current = null;
              setRoom(null);
              setServiceId(selectedService);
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
              onClick={async () => {
                if (!(await leaveDraft())) return;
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
          {editing && editingItem ? (
            <SlideEditor
              key={editingItem.id}
              ref={editor}
              item={
                room?.items.find((i) => i.id === editingItem.id) ?? editingItem
              }
              removed={!room?.items.some((i) => i.id === editingItem.id)}
              connected={connected}
              sidebar={formatSidebar}
              presence={setEditorPresence}
              done={() => {
                void leaveDraft();
              }}
              discard={() => {
                setEditing(false);
                setEditingItem(null);
                setEditorPresence("");
              }}
              save={async (data, revision, sourceHash) => {
                if (!connected)
                  throw new Error(
                    "Connection lost. Your edits will retry when the connection returns.",
                  );
                return request<RecordState>(
                  `/services/${serviceId}/items/${editingItem.id}`,
                  session,
                  "PUT",
                  { revision, sourceHash, data },
                );
              }}
            />
          ) : (
            <>
              <div className="slides-controls">
                <button
                  disabled={!item || busy || !!room?.service.archivedAt}
                  className="secondary"
                  onClick={edit}
                >
                  {item?.kind === "song"
                    ? "Arrange & style lyrics"
                    : "Edit this item's slides"}
                </button>
              </div>
              {item?.warnings.map((w) => (
                <p className="slide-warning" key={w}>
                  {w}
                </p>
              ))}
              <div className="slide-grid">
                {slides.map((slide, n) => (
                  <button
                    className={
                      preview === n ? "slide-tile selected" : "slide-tile"
                    }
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
            </>
          )}
        </section>
        <aside
          className="slides-live"
          aria-label={editing ? "Formatting controls" : "Live output controls"}
        >
          {editing ? (
            <div ref={setFormatSidebar} />
          ) : (
            <>
              <h2 className="live-label">Audience · LIVE</h2>
              <SlideCanvas {...live} label="Current audience slide" />
              <button
                disabled={busy || !connected || (live.blank && !live.text)}
                className="secondary"
                onClick={() => void take(!live.blank)}
              >
                {live.blank ? "Restore audience" : "Black screen"}
              </button>
            </>
          )}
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

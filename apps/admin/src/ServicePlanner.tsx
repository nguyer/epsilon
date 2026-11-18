import { useEffect, useRef, useState } from "react";
import type {
  ServicePlan,
  ServiceDetail,
  ServiceInput,
  ServiceItem,
  ServiceItemInput,
} from "@church/planning-model";
import { itemKinds } from "@church/planning-model";
import type { Song, Arrangement } from "@church/music-model";
import { api } from "./api";
import { routeId, writeRoute } from "./routes";
import { ServiceTools } from "./ServiceTools";

const prettyDate = (date: string) =>
  new Date(date + "T12:00:00").toLocaleDateString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
const sortPlans = (plans: ServicePlan[]) =>
  [...plans].sort(
    (a, b) =>
      b.serviceDate.localeCompare(a.serviceDate) ||
      a.title.localeCompare(b.title),
  );
function timeAt(start: string, elapsed: number) {
  const [h, m] = start.split(":").map(Number),
    total = h * 60 + m + elapsed;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}${total >= 1440 ? " +" + Math.floor(total / 1440) + "d" : ""}`;
}
const itemName = (item: ServiceItem) => item.title || item.songTitle || "Song";
export function ServicePlanner({
  readOnly,
  openSong,
}: {
  readOnly: boolean;
  openSong: (songId: string, arrangementId: string | null) => void;
}) {
  const [plans, setPlans] = useState<ServicePlan[]>([]),
    [songs, setSongs] = useState<Song[]>([]),
    [plan, setPlan] = useState<ServiceDetail | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [creating, setCreating] = useState(false),
    [editing, setEditing] = useState<string | null>(null);
  const alive = useRef(true);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (e) {
      if (alive.current) setError((e as Error).message);
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void run(async () => {
      const [services, library] = await Promise.all([
        api<ServicePlan[]>("/services?archived=all"),
        api<Song[]>("/songs"),
      ]);
      if (alive.current) {
        setPlans(services);
        setSongs(library);
        const id = routeId("planning");
        if (id) accept(await api<ServiceDetail>(`/services/${id}`));
      }
    });
    return () => {
      alive.current = false;
    };
  }, []);
  function accept(next: ServiceDetail) {
    if (!alive.current) return;
    setPlan(next);
    writeRoute(`/planning/services/${next.id}`);
    setPlans((current) =>
      sortPlans([...current.filter((p) => p.id !== next.id), next]),
    );
  }
  function select(id: string) {
    void run(async () => {
      const next = await api<ServiceDetail>("/services/" + id);
      if (alive.current) {
        accept(next);
        setCreating(false);
        setEditing(null);
      }
    });
  }
  async function change(path: string, method: string, body: unknown) {
    return run(async () =>
      accept(await api<ServiceDetail>(path, method, body)),
    );
  }
  const root = plan ? "/services/" + plan.id : "";
  const total =
    plan?.items.reduce((sum, item) => sum + item.durationMinutes, 0) ?? 0;
  const unspecified =
    plan?.items.filter((item) => !item.durationMinutes).length ?? 0;
  function move(index: number, direction: number) {
    if (!plan) return;
    const ids = plan.items.map((item) => item.id),
      target = index + direction;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void change(root + "/order", "PUT", {
      revision: plan.revision,
      itemIds: ids,
    });
  }
  return (
    <main className="planner-shell">
      {readOnly && (
        <p className="device-banner">
          Service plans · View only on this connection. Use the desktop
          connection to edit.
        </p>
      )}
      <aside>
        <div className="row">
          <h2>Services</h2>
          {!readOnly && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setCreating(true);
                setPlan(null);
                writeRoute("/planning");
                setEditing(null);
                setError("");
              }}
            >
              + New service
            </button>
          )}
        </div>
        <p className="muted">Plan the order, music and moments of worship.</p>
        <label>
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />{" "}
          Show archived services
        </label>
        <nav aria-label="Service list">
          {plans
            .filter((p) => Boolean(p.archivedAt) === showArchived)
            .map((service) => (
              <button
                type="button"
                key={service.id}
                disabled={busy}
                className={service.id === plan?.id ? "selected" : ""}
                onClick={() => select(service.id)}
              >
                <strong>{service.title}</strong>
                <small>
                  {prettyDate(service.serviceDate)}
                  {service.startTime ? " · " + service.startTime : ""}
                </small>
              </button>
            ))}
        </nav>
        {!plans.length && !busy && <p className="muted">No services yet.</p>}
      </aside>
      <section className="content planner-content">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {busy && <p role="status">Saving or loading service…</p>}
        {creating ? (
          <>
            <small>NEW SERVICE</small>
            <h2>Build a service</h2>
            <MetadataForm
              busy={busy}
              save={(data) =>
                run(async () => {
                  accept(await api<ServiceDetail>("/services", "POST", data));
                  setCreating(false);
                  setShowArchived(false);
                })
              }
            />
          </>
        ) : plan ? (
          <>
            <div className="row">
              <div>
                <small>SERVICE ORDER</small>
                <h2>{plan.title}</h2>
                <p>
                  {prettyDate(plan.serviceDate)}
                  {plan.startTime ? " · " + plan.startTime : ""}
                  {plan.location ? " · " + plan.location : ""}
                </p>
              </div>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => select(plan.id)}
              >
                Reload plan
              </button>
            </div>
            <ServiceTools
              key={plan.id}
              plan={plan}
              readOnly={readOnly}
              busy={busy}
              act={run}
              accept={(next) => {
                accept(next);
                setShowArchived(Boolean(next.archivedAt));
                setEditing(null);
              }}
            />
            {readOnly || plan.archivedAt ? (
              plan.notes && <p className="plan-notes">{plan.notes}</p>
            ) : (
              <details className="plan-settings">
                <summary>Service details</summary>
                <MetadataForm
                  key={plan.id}
                  value={plan}
                  busy={busy}
                  save={(data) =>
                    change(root, "PUT", { ...data, revision: plan.revision })
                  }
                />
              </details>
            )}
            <p className="plan-summary">
              {plan.items.length} items · {total} estimated minutes
              {unspecified ? ` · ${unspecified} without an estimate` : ""}
            </p>
            {!plan.items.length && (
              <div className="plan-empty">
                <h3>Start the order of service</h3>
                <p>
                  Add a song, prayer, reading, announcement or another service
                  moment.
                </p>
              </div>
            )}
            <ol className="service-order">
              {plan.items.map((item, index) => {
                const elapsed = plan.items
                  .slice(0, index)
                  .reduce((sum, i) => sum + i.durationMinutes, 0);
                return (
                  <li key={item.id} className="service-item">
                    <div className="service-item-heading">
                      <span className="item-number">{index + 1}</span>
                      <div>
                        <small>
                          {item.kind.toUpperCase()}
                          {plan.startTime
                            ? " · est. " + timeAt(plan.startTime, elapsed)
                            : ""}
                        </small>
                        <h3>{itemName(item)}</h3>
                        {item.kind === "song" && (
                          <p className="muted">
                            {item.songTitle} · {item.arrangementName} · Key{" "}
                            {item.musicalKey}
                          </p>
                        )}
                      </div>
                      <span className="item-duration">
                        {item.durationMinutes
                          ? item.durationMinutes + " min"
                          : "No estimate"}
                      </span>
                    </div>
                    {item.notes && <p className="plan-notes">{item.notes}</p>}
                    <div className="item-actions">
                      {item.songId && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() =>
                            openSong(item.songId!, item.arrangementId)
                          }
                        >
                          Open arrangement
                        </button>
                      )}
                      {!readOnly && !plan.archivedAt && (
                        <>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy || index === 0}
                            aria-label={`Move ${itemName(item)} up`}
                            onClick={() => move(index, -1)}
                          >
                            ↑ Up
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy || index === plan.items.length - 1}
                            aria-label={`Move ${itemName(item)} down`}
                            onClick={() => move(index, 1)}
                          >
                            ↓ Down
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() =>
                              setEditing(editing === item.id ? null : item.id)
                            }
                          >
                            {editing === item.id ? "Cancel edit" : "Edit item"}
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Remove “${itemName(item)}” from this service? Its service notes will be removed. The library song and arrangement will be kept.`,
                                )
                              )
                                void change(
                                  root + "/items/" + item.id,
                                  "DELETE",
                                  { revision: plan.revision },
                                );
                            }}
                          >
                            Remove item
                          </button>
                        </>
                      )}
                    </div>
                    {editing === item.id && !readOnly && !plan.archivedAt && (
                      <ItemForm
                        value={item}
                        songs={songs}
                        busy={busy}
                        save={async (data) => {
                          const ok = await change(
                            root + "/items/" + item.id,
                            "PUT",
                            { revision: plan.revision, item: data },
                          );
                          if (ok) setEditing(null);
                          return ok;
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
            {!readOnly && !plan.archivedAt && (
              <section className="add-service-item">
                <h3>Add service item</h3>
                <ItemForm
                  key={plan.id}
                  songs={songs}
                  busy={busy}
                  save={(item) =>
                    change(root + "/items", "POST", {
                      revision: plan.revision,
                      item,
                    })
                  }
                />
              </section>
            )}
          </>
        ) : (
          <div className="welcome">
            <small>PLAN TOGETHER</small>
            <h2>A place for every part of Sunday.</h2>
            <p>
              Choose a service to view its order
              {readOnly ? "." : ", or create one to begin."}
            </p>
          </div>
        )}
      </section>
    </main>
  );
}

function MetadataForm({
  value,
  busy,
  save,
}: {
  value?: ServicePlan;
  busy: boolean;
  save: (data: ServiceInput) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(value?.title ?? "Sunday worship"),
    [date, setDate] = useState(value?.serviceDate ?? ""),
    [time, setTime] = useState(value?.startTime ?? ""),
    [location, setLocation] = useState(value?.location ?? ""),
    [notes, setNotes] = useState(value?.notes ?? "");
  useEffect(() => {
    if (value) {
      setTitle(value.title);
      setDate(value.serviceDate);
      setTime(value.startTime ?? "");
      setLocation(value.location);
      setNotes(value.notes);
    }
  }, [
    value?.id,
    value?.title,
    value?.serviceDate,
    value?.startTime,
    value?.location,
    value?.notes,
  ]);
  return (
    <form
      className="planner-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save({
          title,
          serviceDate: date,
          startTime: time || null,
          location,
          notes,
        });
      }}
    >
      <fieldset disabled={busy}>
        <div className="grid">
          <label>
            Service title
            <input
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            Service date
            <input
              required
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label>
            Start time (optional)
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </label>
          <label>
            Location
            <input
              maxLength={200}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </label>
        </div>
        <label>
          Service notes
          <textarea
            rows={3}
            maxLength={20000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <button>{value ? "Save service details" : "Create service"}</button>
      </fieldset>
    </form>
  );
}

function ItemForm({
  value,
  songs,
  busy,
  save,
}: {
  value?: ServiceItem;
  songs: Song[];
  busy: boolean;
  save: (data: ServiceItemInput) => Promise<boolean>;
}) {
  const [kind, setKind] = useState<ServiceItemInput["kind"]>(
      value?.kind ?? "song",
    ),
    [title, setTitle] = useState(value?.title ?? ""),
    [notes, setNotes] = useState(value?.notes ?? ""),
    [duration, setDuration] = useState(value?.durationMinutes ?? 0);
  const [songId, setSongId] = useState(value?.songId ?? ""),
    [arrangementId, setArrangementId] = useState(value?.arrangementId ?? ""),
    [arrangements, setArrangements] = useState<Arrangement[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setArrangements([]);
    setError("");
    if (!songId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void api<Song>("/songs/" + songId)
      .then((song) => {
        if (active) setArrangements(song.arrangements);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [songId]);
  return (
    <form
      className="planner-form"
      aria-label={value ? "Edit service item" : "Add service item"}
      onSubmit={(e) => {
        e.preventDefault();
        void (async () => {
          const ok = await save({
            kind,
            title,
            notes,
            durationMinutes: duration,
            arrangementId: kind === "song" ? arrangementId : null,
          });
          if (ok && !value) {
            setTitle("");
            setNotes("");
            setDuration(0);
            setSongId("");
            setArrangementId("");
          }
        })();
      }}
    >
      <fieldset disabled={busy}>
        <div className="grid">
          <label>
            Item type
            <select
              value={kind}
              onChange={(e) =>
                setKind(e.target.value as ServiceItemInput["kind"])
              }
            >
              {itemKinds.map((k) => (
                <option key={k} value={k}>
                  {k.charAt(0).toUpperCase() + k.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {kind === "song" ? "Item label (optional)" : "Item title"}
            <input
              required={kind !== "song"}
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                kind === "song" ? "Uses the song title if blank" : ""
              }
            />
          </label>
          <label>
            Estimated minutes
            <input
              type="number"
              min={0}
              max={240}
              step={1}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
            />
          </label>
        </div>
        {kind === "song" && (
          <div className="grid">
            <label>
              Song
              <select
                required
                value={songId}
                onChange={(e) => {
                  setSongId(e.target.value);
                  setArrangementId("");
                }}
              >
                <option value="">Choose a song</option>
                {songs.map((song) => (
                  <option key={song.id} value={song.id}>
                    {song.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Arrangement
              <select
                required
                disabled={loading || !songId}
                value={arrangementId}
                onChange={(e) => setArrangementId(e.target.value)}
              >
                <option value="">
                  {loading ? "Loading arrangements…" : "Choose an arrangement"}
                </option>
                {arrangements.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · Key {a.musicalKey}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {kind === "song" &&
          songId &&
          !loading &&
          !arrangements.length &&
          !error && (
            <p className="muted">
              This song has no arrangements. Add one in the music library first.
            </p>
          )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <label>
          Item notes
          <textarea
            rows={3}
            maxLength={20000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Reading reference, transition, speaker or other instructions"
          />
        </label>
        <button
          disabled={loading || !!error || (kind === "song" && !arrangementId)}
        >
          {value ? "Save item" : "Add item"}
        </button>
      </fieldset>
    </form>
  );
}

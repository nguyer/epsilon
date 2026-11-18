import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ServiceDetail } from "@church/planning-model";
import type { Song, Arrangement } from "@church/music-model";
import { api } from "./api";
import { RehearsalPlayer } from "./RehearsalPlayer";

export function ServiceTools({
  plan,
  readOnly,
  busy,
  act,
  accept,
}: {
  plan: ServiceDetail;
  readOnly: boolean;
  busy: boolean;
  act: (action: () => Promise<void>) => Promise<boolean>;
  accept: (plan: ServiceDetail) => void;
}) {
  const [duplicating, setDuplicating] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [rehearsing, setRehearsing] = useState(false);
  const [title, setTitle] = useState(plan.title);
  const [date, setDate] = useState(() => {
    const d = plan.serviceDate
      ? new Date(plan.serviceDate + "T12:00:00Z")
      : new Date();
    d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
  });
  return (
    <section className="service-tools">
      {plan.archivedAt && (
        <p className="device-banner">
          Archived service. Restore it to make changes.
        </p>
      )}
      <div className="row">
        {!readOnly && (
          <>
            {!plan.isTemplate && (
              <button
                disabled={busy}
                onClick={() => setDuplicating(!duplicating)}
              >
                Duplicate service
              </button>
            )}
            <button
              disabled={busy}
              className="secondary"
              onClick={() =>
                void act(async () =>
                  accept(
                    await api<ServiceDetail>(
                      `/services/${plan.id}/archive`,
                      "POST",
                      { revision: plan.revision, archived: !plan.archivedAt },
                    ),
                  ),
                )
              }
            >
              {plan.archivedAt ? "Restore service" : "Archive service"}
            </button>
          </>
        )}
        <button className="secondary" onClick={() => setPrinting(!printing)}>
          Print saved order
        </button>
        <button
          disabled={
            !plan.items.some((i) => i.kind === "song" && i.arrangementId)
          }
          onClick={() => setRehearsing(!rehearsing)}
        >
          {rehearsing ? "Close rehearsal setlist" : "Rehearse service songs"}
        </button>
      </div>
      {duplicating && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              accept(
                await api<ServiceDetail>(
                  `/services/${plan.id}/duplicate`,
                  "POST",
                  { revision: plan.revision, title, serviceDate: date },
                ),
              );
              setDuplicating(false);
            });
          }}
        >
          <h3>Start another service</h3>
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
          <p className="muted">
            Copies the saved order, notes and estimates. Songs and arrangements
            remain linked to the music library.
          </p>
          <button disabled={busy}>Create duplicate</button>
        </form>
      )}
      {printing &&
        createPortal(
          <section className="service-print">
            <div className="print-controls row">
              <button onClick={() => window.print()}>Print / Save PDF</button>
              <button onClick={() => setPrinting(false)}>
                Close print preview
              </button>
            </div>
            <PrintableOrder plan={plan} />
          </section>,
          document.body,
        )}
      {rehearsing && <ServiceSetlist key={plan.id} plan={plan} />}
    </section>
  );
}

export function PrintableOrder({ plan }: { plan: ServiceDetail }) {
  let elapsed = 0;
  return (
    <article className="print-order">
      <h1>{plan.title}</h1>
      <p>
        {plan.serviceDate} {plan.startTime} {plan.location}
      </p>
      {plan.notes && <p className="plan-notes">{plan.notes}</p>}
      <p>
        Estimated duration:{" "}
        {plan.items.reduce((n, i) => n + i.durationMinutes, 0)} min.{" "}
        {plan.items.some((i) => !i.durationMinutes)
          ? "Some items have no estimate; times are approximate."
          : "Times are approximate."}
      </p>
      <ol>
        {plan.items.map((item) => {
          const start = elapsed;
          elapsed += item.durationMinutes;
          const minutes = plan.startTime
            ? Number(plan.startTime.slice(0, 2)) * 60 +
              Number(plan.startTime.slice(3)) +
              start
            : start;
          const time = plan.startTime
            ? `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}${minutes >= 1440 ? ` +${Math.floor(minutes / 1440)}d` : ""}`
            : `+${start} min`;
          return (
            <li key={item.id}>
              <small>
                {time} · {item.kind} ·{" "}
                {item.durationMinutes
                  ? `${item.durationMinutes} min`
                  : "No estimate"}
              </small>
              <h2>{item.title || item.songTitle}</h2>
              {item.kind === "song" && (
                <p>
                  {item.songTitle} · {item.arrangementName} · Key{" "}
                  {item.musicalKey}
                </p>
              )}
              {item.notes && <p className="plan-notes">{item.notes}</p>}
            </li>
          );
        })}
      </ol>
    </article>
  );
}

function ServiceSetlist({ plan }: { plan: ServiceDetail }) {
  // Snapshot the saved order so edits elsewhere cannot switch a playing item.
  const [queue] = useState(() =>
    plan.items.filter((i) => i.kind === "song" && i.arrangementId),
  );
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState<{
    id: string;
    arrangement: Arrangement;
  } | null>(null);
  const [error, setError] = useState("");
  const [closed, setClosed] = useState(false);
  const item = queue[index];
  useEffect(() => {
    let active = true;
    setError("");
    setClosed(false);
    if (item?.songId)
      void api<Song>(`/songs/${item.songId}`)
        .then((song) => {
          const arrangement = song.arrangements.find(
            (a) => a.id === item.arrangementId,
          );
          if (!arrangement)
            throw new Error("The planned arrangement is unavailable.");
          if (active) setLoaded({ id: item.id, arrangement });
        })
        .catch((e) => {
          if (active) setError((e as Error).message);
        });
    return () => {
      active = false;
    };
  }, [item]);
  if (!item) return <p>No songs in this service.</p>;
  return (
    <section className="service-setlist">
      <h3>
        Service rehearsal · Song {index + 1} of {queue.length}
      </h3>
      <p className="muted">
        Changing songs stops playback. Load stems and press Play for each song.
        Your saved arrangement presets are available in the player.
      </p>
      <div className="row">
        <button disabled={index === 0} onClick={() => setIndex(index - 1)}>
          Previous song
        </button>
        <button
          disabled={index === queue.length - 1}
          onClick={() => setIndex(index + 1)}
        >
          Next song
        </button>
      </div>
      <ol>
        {queue.map((entry, n) => (
          <li key={entry.id}>
            <button
              aria-current={n === index ? "step" : undefined}
              onClick={() => setIndex(n)}
            >
              {entry.position + 1}. {entry.title || entry.songTitle} ·{" "}
              {entry.arrangementName} · {entry.musicalKey}
            </button>
          </li>
        ))}
      </ol>
      <h3>{item.title || item.songTitle}</h3>
      {item.notes && <p className="plan-notes">{item.notes}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!error && loaded?.id !== item.id && (
        <p role="status">Loading arrangement…</p>
      )}
      {loaded?.id === item.id && !closed && (
        <RehearsalPlayer
          key={item.id}
          arrangement={loaded.arrangement}
          close={() => setClosed(true)}
        />
      )}
      {closed && <button onClick={() => setClosed(false)}>Open player</button>}
    </section>
  );
}

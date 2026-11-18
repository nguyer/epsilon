import { localDate } from "./slides/service-groups";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { ServiceDetail } from "@church/planning-model";
import { api } from "./api";
import { AppIcon } from "./AppIcon";
import { canAccess, useCurrentUser } from "./auth";
import { Modal } from "./slides/Modal";
export function ServiceTools({
  plan,
  readOnly,
  busy,
  act,
  accept,
  error,
}: {
  plan: ServiceDetail;
  readOnly: boolean;
  busy: boolean;
  act: (action: () => Promise<void>) => Promise<boolean>;
  accept: (plan: ServiceDetail) => void;
  error?: string;
}) {
  const [duplicating, setDuplicating] = useState(false),
    [printing, setPrinting] = useState(false),
    [title, setTitle] = useState(plan.title),
    [date, setDate] = useState(() => {
      if (plan.isTemplate) return localDate();
      const d = plan.serviceDate
        ? new Date(plan.serviceDate + "T12:00:00Z")
        : new Date();
      d.setUTCDate(d.getUTCDate() + 7);
      return d.toISOString().slice(0, 10);
    });
  const current = useCurrentUser(),
    kind = plan.isTemplate ? "template" : "service";
  return (
    <div
      className="service-pane-actions"
      role="group"
      aria-label="Service actions"
    >
      {!readOnly && plan.isTemplate && (
        <button
          type="button"
          className="template-create-action"
          title={
            plan.isTemplate ? "New service from template" : "Duplicate service"
          }
          aria-label={
            plan.isTemplate ? "New service from template" : "Duplicate service"
          }
          disabled={busy || !!(plan.isTemplate && plan.archivedAt)}
          onClick={() => setDuplicating(true)}
        >
          <AppIcon name="copy" />
          {plan.isTemplate && <span>New service from template</span>}
        </button>
      )}
      <button
        type="button"
        className="secondary"
        title="Print order of service"
        aria-label="Print order of service"
        disabled={busy}
        onClick={() => setPrinting(true)}
      >
        <AppIcon name="print" />
      </button>
      {!readOnly && !plan.isTemplate && (
        <button
          type="button"
          className="secondary"
          title="Duplicate service"
          aria-label="Duplicate service"
          disabled={busy}
          onClick={() => setDuplicating(true)}
        >
          <AppIcon name="copy" />
        </button>
      )}
      {!readOnly && (
        <button
          type="button"
          className="secondary"
          title={plan.archivedAt ? `Restore ${kind}` : `Archive ${kind}`}
          aria-label={plan.archivedAt ? `Restore ${kind}` : `Archive ${kind}`}
          disabled={busy}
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
          <AppIcon name={plan.archivedAt ? "restore" : "archive"} />
        </button>
      )}
      {canAccess(current, "slides") && (
        <a
          className="service-pane-icon-link"
          href={`/slides/services/${plan.id}`}
          title="Open in Slides"
          aria-label="Open in Slides"
        >
          <AppIcon name="popout" />
        </a>
      )}
      {duplicating && (
        <Modal
          title={
            plan.isTemplate ? "New service from template" : "Duplicate service"
          }
          busy={busy}
          close={() => setDuplicating(false)}
        >
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <form
            className="planner-form"
            onSubmit={(e) => {
              e.preventDefault();
              void (async () => {
                const ok = await act(async () =>
                  accept(
                    await api<ServiceDetail>(
                      plan.isTemplate
                        ? "/services"
                        : `/services/${plan.id}/duplicate`,
                      "POST",
                      plan.isTemplate
                        ? {
                            title,
                            serviceDate: date,
                            serviceTypeId: plan.serviceTypeId,
                            templateId: plan.id,
                          }
                        : { revision: plan.revision, title, serviceDate: date },
                    ),
                  ),
                );
                if (ok) setDuplicating(false);
              })();
            }}
          >
            <fieldset disabled={busy}>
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
              <button>
                {plan.isTemplate ? "Create service" : "Create duplicate"}
              </button>
            </fieldset>
          </form>
        </Modal>
      )}
      {printing && (
        <>
          <Modal
            title="Print order of service"
            close={() => setPrinting(false)}
          >
            <div className="print-controls">
              <button onClick={() => window.print()}>Print / Save PDF</button>
            </div>
            <PrintableOrder plan={plan} />
          </Modal>
          {createPortal(
            <section className="service-print">
              <PrintableOrder plan={plan} />
            </section>,
            document.body,
          )}
        </>
      )}
    </div>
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

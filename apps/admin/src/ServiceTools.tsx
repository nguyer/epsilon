import { t as tr } from "./i18n";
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
    kind = plan.isTemplate ? tr("template") : tr("service");
  return (
    <div
      className="service-pane-actions"
      role="group"
      aria-label={tr("Service actions")}
    >
      {!readOnly && plan.isTemplate && (
        <button
          type="button"
          className="template-create-action"
          title={
            plan.isTemplate
              ? tr("New service from template")
              : tr("Duplicate service")
          }
          aria-label={
            plan.isTemplate
              ? tr("New service from template")
              : tr("Duplicate service")
          }
          disabled={busy || !!(plan.isTemplate && plan.archivedAt)}
          onClick={() => setDuplicating(true)}
        >
          <AppIcon name="copy" />
          {plan.isTemplate && <span>{tr("New service from template")}</span>}
        </button>
      )}
      <button
        type="button"
        className="secondary"
        title={tr("Print order of service")}
        aria-label={tr("Print order of service")}
        disabled={busy}
        onClick={() => setPrinting(true)}
      >
        <AppIcon name="print" />
      </button>
      {!readOnly && !plan.isTemplate && (
        <button
          type="button"
          className="secondary"
          title={tr("Duplicate service")}
          aria-label={tr("Duplicate service")}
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
          title={
            plan.archivedAt
              ? tr("Restore {v0}", { v0: kind })
              : tr("Archive {v0}", { v0: kind })
          }
          aria-label={
            plan.archivedAt
              ? tr("Restore {v0}", { v0: kind })
              : tr("Archive {v0}", { v0: kind })
          }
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
          title={tr("Open in Slides")}
          aria-label={tr("Open in Slides")}
        >
          <AppIcon name="popout" />
        </a>
      )}
      {duplicating && (
        <Modal
          title={
            plan.isTemplate
              ? tr("New service from template")
              : tr("Duplicate service")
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
                {tr("Service title")}
                <input
                  required
                  maxLength={200}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label>
                {tr("Service date")}
                <input
                  required
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <button>
                {plan.isTemplate
                  ? tr("Create service")
                  : tr("Create duplicate")}
              </button>
            </fieldset>
          </form>
        </Modal>
      )}
      {printing && (
        <>
          <Modal
            title={tr("Print order of service")}
            close={() => setPrinting(false)}
          >
            <div className="print-controls">
              <button onClick={() => window.print()}>
                {tr("Print / Save PDF")}
              </button>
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
        {tr("Estimated duration:")}{" "}
        {plan.items.reduce((n, i) => n + i.durationMinutes, 0)} {tr("min.")}{" "}
        {plan.items.some((i) => !i.durationMinutes)
          ? tr("Some items have no estimate; times are approximate.")
          : tr("Times are approximate.")}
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
                {time} ·{" "}
                {tr(item.kind.charAt(0).toUpperCase() + item.kind.slice(1))} ·{" "}
                {item.durationMinutes
                  ? tr("{v0} min", { v0: item.durationMinutes })
                  : tr("No estimate")}
              </small>
              <h2>{item.title || item.songTitle}</h2>
              {item.kind === "song" && (
                <p>
                  {item.songTitle} · {item.arrangementName} {tr("· Key")}{" "}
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

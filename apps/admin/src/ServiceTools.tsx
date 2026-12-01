import { getLanguage, t as tr } from "./i18n";
import { localDate } from "./slides/service-groups";
import { useState } from "react";
import { createPortal } from "react-dom";
import { musicalKeyLabel } from "@church/music-model";
import type { ServiceDetail } from "@church/planning-model";
import { api } from "./api";
import { AppIcon } from "./AppIcon";
import { canAccess, useCurrentUser } from "./auth";
import { Modal } from "./slides/Modal";
import { condenseLyrics, type LyricStanza } from "./print-lyrics";
type SongLyrics = { itemId: string; title: string; stanzas: LyricStanza[] };
const lyricFontSizes = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24];
const lyricColumnCounts = [1, 2, 3, 4];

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
    [printing, setPrinting] = useState<"order" | SongLyrics[] | null>(null),
    [condensed, setCondensed] = useState(false),
    [showHeadings, setShowHeadings] = useState(false),
    [fontSize, setFontSize] = useState(10.5),
    [columns, setColumns] = useState(2),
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
  const printable =
    printing === "order" ? (
      <PrintableOrder plan={plan} />
    ) : printing ? (
      <PrintableLyrics
        songs={printing}
        condensed={condensed}
        showHeadings={showHeadings}
        fontSize={fontSize}
        columns={columns}
      />
    ) : null;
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
        onClick={() => setPrinting("order")}
      >
        <AppIcon name="print" />
      </button>
      {!plan.isTemplate && (
        <button
          type="button"
          className="secondary"
          title={tr("Print lyrics sheet")}
          aria-label={tr("Print lyrics sheet")}
          disabled={
            busy ||
            !plan.items.some(
              (item) => item.kind === "song" && item.arrangementId,
            )
          }
          onClick={() =>
            void act(async () =>
              setPrinting(
                await api<SongLyrics[]>(`/services/${plan.id}/lyrics`),
              ),
            )
          }
        >
          <AppIcon name="lyricsSheet" />
        </button>
      )}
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
      {printable && (
        <>
          <Modal
            title={
              printing === "order"
                ? tr("Print order of service")
                : tr("Print lyrics sheet")
            }
            close={() => setPrinting(null)}
          >
            <div className="print-controls">
              {Array.isArray(printing) && (
                <div className="print-lyrics-options">
                  <label>
                    <input
                      type="checkbox"
                      checked={condensed}
                      onChange={(e) => setCondensed(e.target.checked)}
                    />
                    {tr("Condense repeated lines and sections")}
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={showHeadings}
                      onChange={(e) => setShowHeadings(e.target.checked)}
                    />
                    {tr("Include section headers")}
                  </label>
                  <div className="print-lyrics-layout">
                    <label>
                      {tr("Font size (pt)")}
                      <select
                        value={fontSize}
                        onChange={(e) => setFontSize(Number(e.target.value))}
                      >
                        {lyricFontSizes.map((size) => (
                          <option key={size} value={size}>
                            {size.toLocaleString(getLanguage())}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {tr("Number of columns")}
                      <select
                        value={columns}
                        onChange={(e) => setColumns(Number(e.target.value))}
                      >
                        {lyricColumnCounts.map((count) => (
                          <option key={count} value={count}>
                            {count}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              )}
              <button onClick={() => window.print()}>
                {tr("Print / Save PDF")}
              </button>
            </div>
            {printable}
          </Modal>
          {createPortal(
            <section className="service-print">{printable}</section>,
            document.body,
          )}
        </>
      )}
    </div>
  );
}
function PrintableLyrics({
  songs,
  condensed,
  showHeadings,
  fontSize,
  columns,
}: {
  songs: SongLyrics[];
  condensed: boolean;
  showHeadings: boolean;
  fontSize: number;
  columns: number;
}) {
  return (
    <article
      className="print-lyrics"
      style={{ fontSize: `${fontSize}pt`, columnCount: columns }}
    >
      {songs.map(({ itemId, title, stanzas }) => {
        const withLyrics = stanzas.filter(({ text }) => text.trim());
        const lyrics = condensed ? condenseLyrics(withLyrics) : withLyrics;
        return (
          <section key={itemId}>
            <h2>{title}</h2>
            {lyrics.map(({ text, heading }, i) => (
              <div key={i}>
                {showHeadings && heading && <h3>{heading}</h3>}
                {text && <p>{text}</p>}
              </div>
            ))}
          </section>
        );
      })}
    </article>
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
                  {musicalKeyLabel(item.musicalKey ?? "")}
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

import { useOfflineSession } from "./auth";
import { createPlan } from "./offline/plans";
import { getLanguage, t as tr } from "./i18n";
import { localDate } from "./slides/service-groups";
import { useState } from "react";
import { createPortal } from "react-dom";
import { musicalKeyLabel } from "@church/music-model";
import type { ServiceDetail, ServicePlan } from "@church/planning-model";
import { api } from "./api";
import { AppIcon } from "./AppIcon";
import { ActionPopover, type PopoverAction } from "./SidebarItemMenu";
import { canAccess, useCurrentUser } from "./auth";
import { Modal, ModalPresence } from "./slides/Modal";
import { condenseLyrics, type LyricStanza } from "./print-lyrics";
type SongLyrics = { itemId: string; title: string; stanzas: LyricStanza[] };
const lyricFontSizes = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24];
const lyricColumnCounts = [1, 2, 3, 4];

export function CopyServiceDialog({
  source,
  mode,
  busy,
  error,
  act,
  accept,
  close,
}: {
  source: ServicePlan;
  mode: "create-service" | "duplicate";
  busy: boolean;
  error?: string;
  act: (action: () => Promise<void>) => Promise<boolean>;
  accept: (service: ServiceDetail) => void;
  close: () => void;
}) {
  const offline = useOfflineSession(),
    user = useCurrentUser()?.id;
  const createService = mode === "create-service";
  const duplicateTemplate = !createService && source.isTemplate;
  const duplicateLabel = source.isTemplate
    ? "Duplicate template"
    : "Duplicate service";
  const [title, setTitle] = useState(source.title);
  const [date, setDate] = useState(() => {
    if (source.isTemplate) return localDate();
    const next = source.serviceDate
      ? new Date(source.serviceDate + "T12:00:00Z")
      : new Date();
    next.setUTCDate(next.getUTCDate() + 7);
    return next.toISOString().slice(0, 10);
  });
  return (
    <Modal
      title={tr(createService ? "New service from template" : duplicateLabel)}
      busy={busy}
      close={close}
    >
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <form
        className="planner-form"
        onSubmit={(event) => {
          event.preventDefault();
          void act(async () => {
            const service =
              offline && user && createService
                ? await createPlan(user, {
                    title,
                    serviceDate: date,
                    startTime: source.startTime,
                    location: source.location,
                    notes: source.notes,
                    isTemplate: false,
                    serviceTypeId: source.serviceTypeId ?? null,
                    templateId: source.id,
                  })
                : await api<ServiceDetail>(
                    createService
                      ? "/services"
                      : `/services/${source.id}/duplicate`,
                    "POST",
                    createService
                      ? {
                          title,
                          serviceDate: date,
                          serviceTypeId: source.serviceTypeId,
                          templateId: source.id,
                        }
                      : {
                          revision: source.revision,
                          title,
                          serviceDate: duplicateTemplate ? null : date,
                        },
                  );
            close();
            accept(service);
          });
        }}
      >
        <fieldset disabled={busy}>
          <label>
            {tr(duplicateTemplate ? "Template title" : "Service title")}
            <input
              required
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          {!duplicateTemplate && (
            <label>
              {tr("Service date")}
              <input
                required
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
          )}
          <button>
            {tr(createService ? "Create service" : "Create duplicate")}
          </button>
        </fieldset>
      </form>
    </Modal>
  );
}

export function ServiceTools({
  plan,
  readOnly,
  busy,
  act,
  accept,
  createFromTemplate,
  error,
}: {
  plan: ServiceDetail;
  readOnly: boolean;
  busy: boolean;
  act: (action: () => Promise<void>) => Promise<boolean>;
  accept: (plan: ServiceDetail) => void;
  createFromTemplate: () => void;
  error?: string;
}) {
  const [duplicating, setDuplicating] = useState(false),
    [printing, setPrinting] = useState<"order" | SongLyrics[] | null>(null),
    [condensed, setCondensed] = useState(false),
    [showHeadings, setShowHeadings] = useState(false),
    [fontSize, setFontSize] = useState(10.5),
    [columns, setColumns] = useState(2);
  const offline = useOfflineSession();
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
  const actions: PopoverAction[] = [
    {
      id: "print",
      icon: "print",
      label: tr("Print order of service"),
      choose: () => setPrinting("order"),
    },
  ];
  if (!plan.isTemplate) {
    actions.push({
      id: "lyrics",
      icon: "lyricsSheet",
      label: tr("Print lyrics sheet"),
      disabled: !plan.items.some(
        (item) => item.kind === "song" && item.arrangementId,
      ),
      choose: () =>
        void act(async () =>
          setPrinting(await api<SongLyrics[]>(`/services/${plan.id}/lyrics`)),
        ),
    });
  }
  if (!readOnly) {
    actions.push({
      id: "duplicate",
      icon: "copy",
      label: tr(plan.isTemplate ? "Duplicate template" : "Duplicate service"),
      choose: () => setDuplicating(true),
    });
    actions.push({
      id: "archive",
      icon: plan.archivedAt ? "restore" : "archive",
      label: plan.archivedAt
        ? tr("Restore {v0}", { v0: kind })
        : tr("Archive {v0}", { v0: kind }),
      choose: () =>
        void act(async () =>
          accept(
            await api<ServiceDetail>(`/services/${plan.id}/archive`, "POST", {
              revision: plan.revision,
              archived: !plan.archivedAt,
            }),
          ),
        ),
    });
  }
  if (canAccess(current, "slides")) {
    actions.push({
      id: "slides",
      label: tr("Open in Slides"),
      icon: "popout",
      href: `/slides/services/${plan.id}`,
    });
  }
  return (
    <>
      <div className="service-pane-actions">
        {plan.isTemplate && !readOnly && (
          <button
            type="button"
            className="plan-create-service"
            disabled={busy || !!plan.archivedAt}
            onClick={createFromTemplate}
          >
            <AppIcon name="calendarAdd" />
            <span>{tr("New service from template")}</span>
          </button>
        )}
        {!offline && (
          <ActionPopover
            label={tr("Service actions")}
            icon="more"
            className="plan-more"
            disabled={busy}
            actions={actions}
          />
        )}
      </div>
      <ModalPresence>
        {duplicating && (
          <CopyServiceDialog
            source={plan}
            mode="duplicate"
            busy={busy}
            error={error}
            act={act}
            accept={accept}
            close={() => setDuplicating(false)}
          />
        )}
      </ModalPresence>
      <ModalPresence>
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
      </ModalPresence>
    </>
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

import { ServiceStaffing } from "./ServiceStaffing";
import { StaffingIndicator } from "./StaffingIndicator";
import { plannerServiceGroups } from "./planner-service-groups";
import { t as tr, getLanguage } from "./i18n";
import { ServiceTypeFilter, useServiceTypeFilter } from "./ServiceTypeFilter";
import { matchesServiceType } from "./service-type-filter";
import { SlidesIcon } from "./slides/SlidesIcon";
import {
  SortableServiceItems,
  SortableServiceItem,
} from "./SortableServiceItems";
import { AddServiceItem } from "./slides/AddServiceItem";
import { AppIcon } from "./AppIcon";
import { WorkspaceTabs, WorkspaceSidebar } from "./WorkspaceNavigation";
import { ServiceTypeManager } from "./ServiceTypeManager";
import type { ServiceType } from "@church/planning-model";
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
import { ItemForm } from "./ServiceItemForm";

const prettyDate = (date: string | null) =>
  !date
    ? tr("Template")
    : new Date(date + "T12:00:00").toLocaleDateString(getLanguage(), {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
      });
function timeAt(start: string, elapsed: number) {
  const [h, m] = start.split(":").map(Number),
    total = h * 60 + m + elapsed;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}${total >= 1440 ? " +" + Math.floor(total / 1440) + "d" : ""}`;
}
const itemName = (item: ServiceItem) =>
  item.title || item.songTitle || tr("Song");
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
  const [viewTemplates, setViewTemplates] = useState(
      new URLSearchParams(location.search).get("tab") === "templates",
    ),
    [manageTypes, setManageTypes] = useState(
      new URLSearchParams(location.search).get("tab") === "types",
    ),
    [typeBusy, setTypeBusy] = useState(false),
    [types, setTypes] = useState<ServiceType[]>([]);
  async function loadTypes() {
    setTypes((await api<{ types: ServiceType[] }>("/service-types")).types);
  }
  const typeFilter = useServiceTypeFilter("plans", types);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [creating, setCreating] = useState(false),
    [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<{
    id: string;
    revision: number;
    template: boolean;
  } | null>(null);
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
        api<ServicePlan[]>("/services?archived=all&templates=include"),
        api<Song[]>("/songs"),
      ]);
      await loadTypes();
      if (alive.current) {
        setPlans(services);
        setSongs(library);
        const id = routeId("plans");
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
    setViewTemplates(!!next.isTemplate);
    writeRoute(`/plans/services/${next.id}`, {
      tab: next.isTemplate ? "templates" : undefined,
    });
    setPlans((current) => [...current.filter((p) => p.id !== next.id), next]);
  }
  function select(id: string) {
    void run(async () => {
      const next = await api<ServiceDetail>("/services/" + id);
      if (alive.current) {
        accept(next);
        setManageTypes(false);
        setCreating(false);
        setEditing(null);
        setAdding(null);
      }
    });
  }
  async function change(path: string, method: string, body: unknown) {
    return run(async () =>
      accept(await api<ServiceDetail>(path, method, body)),
    );
  }
  const visiblePlans = plans.filter(
    (p) =>
      Boolean(p.archivedAt) === showArchived &&
      !!p.isTemplate === viewTemplates &&
      matchesServiceType(p, typeFilter.selection),
  );
  const serviceGroups = plannerServiceGroups(visiblePlans);
  const listedPlans = viewTemplates
    ? [...visiblePlans].sort((a, b) =>
        a.title.localeCompare(b.title, getLanguage()),
      )
    : serviceGroups.upcoming;
  const sidebarItem = (service: ServicePlan) => ({
    id: service.id,
    label: service.title,
    icon:
      service.staffingStatus && service.staffingStatus !== "empty" ? (
        <StaffingIndicator status={service.staffingStatus} />
      ) : undefined,
    detail:
      (service.isTemplate
        ? (types.find((t) => t.id === service.serviceTypeId)?.name ??
          tr("Template"))
        : prettyDate(service.serviceDate)) +
      (service.startTime ? " · " + service.startTime : ""),
  });
  useEffect(() => {
    if (busy || creating || manageTypes || plan || error) return;
    const first = listedPlans[0] ?? serviceGroups.past[0];
    if (first) select(first.id);
  }, [
    plans,
    busy,
    creating,
    manageTypes,
    plan,
    error,
    showArchived,
    viewTemplates,
    typeFilter.selection,
  ]);
  const root = plan ? "/services/" + plan.id : "";
  const total =
    plan?.items.reduce((sum, item) => sum + item.durationMinutes, 0) ?? 0;
  const unspecified =
    plan?.items.filter((item) => !item.durationMinutes).length ?? 0;
  async function reorderItems(ids: string[], revision: number) {
    if (!plan || busy || readOnly || plan.archivedAt) return;
    const before = plan;
    setPlan({
      ...plan,
      items: ids.map((id, position) => ({
        ...plan.items.find((item) => item.id === id)!,
        position,
      })),
    });
    const ok = await change(`/services/${before.id}/order`, "PUT", {
      revision,
      itemIds: ids,
    });
    if (!ok)
      setPlan((current) =>
        current?.id === before.id && current.revision === before.revision
          ? before
          : current,
      );
  }
  return (
    <main className="planner-shell people-page planner-workspace">
      <WorkspaceTabs
        label={tr("Plans sections")}
        items={[
          { id: "services", label: tr("Services") },
          { id: "templates", label: tr("Templates") },
          { id: "types", label: tr("Service Types") },
        ]}
        value={manageTypes ? "types" : viewTemplates ? "templates" : "services"}
        disabled={busy || typeBusy}
        choose={(tab) => {
          setManageTypes(tab === "types");
          setViewTemplates(tab === "templates");
          setCreating(false);
          setPlan(null);
          setEditing(null);
          setError("");
          writeRoute("/plans", { tab: tab === "services" ? undefined : tab });
        }}
      />
      {readOnly && (
        <p className="device-banner">
          {tr(
            "Service plans · View only on this connection. Use the desktop connection to edit.",
          )}
        </p>
      )}
      {manageTypes ? (
        <ServiceTypeManager
          changed={loadTypes}
          readOnly={readOnly}
          onBusyChange={setTypeBusy}
        />
      ) : (
        <div className="people-layout">
          <WorkspaceSidebar
            tools={<ServiceTypeFilter filter={typeFilter} disabled={busy} />}
            label={viewTemplates ? tr("Templates") : tr("Services")}
            items={listedPlans.map(sidebarItem)}
            sections={
              viewTemplates
                ? []
                : [
                    {
                      id: "past",
                      label: tr("Past services"),
                      items: serviceGroups.past.map(sidebarItem),
                    },
                  ]
            }
            selected={plan?.id}
            choose={select}
            disabled={busy}
            addLabel={viewTemplates ? tr("Add template") : tr("Add service")}
            add={
              readOnly
                ? undefined
                : () => {
                    setCreating(true);
                    setPlan(null);
                    writeRoute("/plans", {
                      tab: viewTemplates ? "templates" : undefined,
                    });
                    setEditing(null);
                    setError("");
                  }
            }
            filters={
              <label>
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => setShowArchived(e.target.checked)}
                />
                {viewTemplates
                  ? tr("Show archived templates")
                  : tr("Show archived services")}
              </label>
            }
          />
          <section className="people-detail planner-content">
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {busy && <p role="status">{tr("Saving or loading service…")}</p>}
            {creating ? (
              <>
                <small>{tr("NEW SERVICE")}</small>
                <h2>
                  {viewTemplates
                    ? tr("Build a template")
                    : tr("Build a service")}
                </h2>
                <MetadataForm
                  template={viewTemplates}
                  types={types}
                  templates={plans.filter((p) => p.isTemplate && !p.archivedAt)}
                  busy={busy}
                  save={(data) =>
                    run(async () => {
                      accept(
                        await api<ServiceDetail>("/services", "POST", data),
                      );
                      setCreating(false);
                      setShowArchived(false);
                    })
                  }
                />
              </>
            ) : plan ? (
              <>
                <div className="service-pane-heading">
                  <div>
                    <small>
                      {plan.isTemplate ? tr("TEMPLATE") : tr("SERVICE")}
                    </small>
                    <h2>{plan.title}</h2>
                    <p>
                      {prettyDate(plan.serviceDate)}
                      {plan.startTime ? " · " + plan.startTime : ""}
                      {plan.location ? " · " + plan.location : ""}
                    </p>
                  </div>
                  <ServiceTools
                    key={plan.id}
                    plan={plan}
                    readOnly={readOnly}
                    busy={busy}
                    act={run}
                    error={error}
                    accept={(next) => {
                      accept(next);
                      setShowArchived(Boolean(next.archivedAt));
                      setEditing(null);
                    }}
                  />
                </div>
                {plan.archivedAt && (
                  <p className="device-banner">
                    {plan.isTemplate
                      ? tr("Archived template. Restore it to make changes.")
                      : tr("Archived service. Restore it to make changes.")}
                  </p>
                )}
                {readOnly || plan.archivedAt ? (
                  plan.notes && <p className="plan-notes">{plan.notes}</p>
                ) : (
                  <details className="plan-settings">
                    <summary>{tr("Service details")}</summary>
                    <MetadataForm
                      template={!!plan.isTemplate}
                      types={types}
                      templates={[]}
                      key={plan.id}
                      value={plan}
                      busy={busy}
                      save={(data) =>
                        change(root, "PUT", {
                          ...data,
                          revision: plan.revision,
                        })
                      }
                    />
                  </details>
                )}
                <ServiceStaffing
                  key={`staffing:${plan.id}`}
                  plan={plan}
                  readOnly={readOnly || !!plan.archivedAt}
                  changed={async () =>
                    accept(await api<ServiceDetail>(`/services/${plan.id}`))
                  }
                />
                <p className="plan-summary">
                  {plan.items.length} {tr("items ·")} {total}{" "}
                  {tr("estimated minutes")}
                  {unspecified
                    ? tr(" · {v0} without an estimate", { v0: unspecified })
                    : ""}
                </p>
                {!plan.items.length && (
                  <div className="plan-empty">
                    <h3>{tr("Order of Service")}</h3>
                    <p>
                      {tr(
                        "The are currently no items in this service. Add an item below to get started building your service.",
                      )}
                    </p>
                  </div>
                )}
                <SortableServiceItems
                  key={plan.id}
                  ids={plan.items.map((i) => i.id)}
                  revision={plan.revision}
                  disabled={busy || readOnly || !!plan.archivedAt}
                  reorder={(ids, revision) => void reorderItems(ids, revision)}
                >
                  {plan.items.map((item, index) => {
                    const elapsed = plan.items
                      .slice(0, index)
                      .reduce((sum, i) => sum + i.durationMinutes, 0);
                    return (
                      <SortableServiceItem
                        key={item.id}
                        id={item.id}
                        label={itemName(item)}
                        disabled={
                          busy ||
                          readOnly ||
                          !!plan.archivedAt ||
                          editing === item.id
                        }
                      >
                        <div className="service-item-heading">
                          <span
                            className="service-item-kind"
                            role="img"
                            aria-label={tr(
                              item.kind.charAt(0).toUpperCase() +
                                item.kind.slice(1),
                            )}
                            title={tr(
                              item.kind.charAt(0).toUpperCase() +
                                item.kind.slice(1),
                            )}
                          >
                            <SlidesIcon name={item.kind} />
                          </span>
                          <div className="service-item-description">
                            <h3>{itemName(item)}</h3>
                            <small>
                              {tr(
                                item.kind.charAt(0).toUpperCase() +
                                  item.kind.slice(1),
                              ).toLocaleUpperCase()}
                              {plan.startTime
                                ? tr(" · est. ") +
                                  timeAt(plan.startTime, elapsed)
                                : ""}
                            </small>
                            {item.kind === "song" && item.arrangementId && (
                              <p className="muted">
                                {item.songTitle} · {item.arrangementName}{" "}
                                {tr("· Key")} {item.musicalKey}
                              </p>
                            )}
                            {item.notes && (
                              <p className="plan-notes">{item.notes}</p>
                            )}
                            <p className="item-duration">
                              {item.durationMinutes
                                ? item.durationMinutes + tr(" min")
                                : tr("No estimate")}
                            </p>
                          </div>
                          <div
                            className="service-item-actions"
                            role="group"
                            aria-label={tr("Actions for {v0}", {
                              v0: itemName(item),
                            })}
                          >
                            {item.songId && (
                              <button
                                type="button"
                                className="secondary"
                                disabled={busy}
                                aria-label={tr("Open arrangement")}
                                title={tr("Open arrangement")}
                                onClick={() =>
                                  openSong(item.songId!, item.arrangementId)
                                }
                              >
                                <AppIcon name="music" />
                              </button>
                            )}
                            {!readOnly && !plan.archivedAt && (
                              <>
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={busy}
                                  aria-label={
                                    editing === item.id
                                      ? tr("Cancel edit")
                                      : tr("Edit item")
                                  }
                                  title={
                                    editing === item.id
                                      ? tr("Cancel edit")
                                      : tr("Edit item")
                                  }
                                  aria-pressed={editing === item.id}
                                  onClick={() =>
                                    setEditing(
                                      editing === item.id ? null : item.id,
                                    )
                                  }
                                >
                                  <AppIcon name="edit" />
                                </button>
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={busy || plan.items.length >= 200}
                                  aria-label={tr("Duplicate item")}
                                  title={tr("Duplicate item")}
                                  onClick={() =>
                                    void change(
                                      `${root}/items/${item.id}/duplicate`,
                                      "POST",
                                      { revision: plan.revision },
                                    )
                                  }
                                >
                                  <AppIcon name="copy" />
                                </button>
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={busy}
                                  aria-label={tr("Remove item")}
                                  title={tr("Remove item")}
                                  onClick={() => {
                                    if (
                                      confirm(
                                        tr("Remove “{v0}” from this service?", {
                                          v0: itemName(item),
                                        }),
                                      )
                                    )
                                      void change(
                                        root + "/items/" + item.id,
                                        "DELETE",
                                        { revision: plan.revision },
                                      );
                                  }}
                                >
                                  <AppIcon name="trash" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        {editing === item.id &&
                          !readOnly &&
                          !plan.archivedAt && (
                            <ItemForm
                              template={!!plan.isTemplate}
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
                      </SortableServiceItem>
                    );
                  })}
                </SortableServiceItems>
                {!readOnly && !plan.archivedAt && (
                  <button
                    type="button"
                    className="planner-add-item"
                    disabled={busy || plan.items.length >= 200}
                    onClick={() =>
                      setAdding({
                        id: plan.id,
                        revision: plan.revision,
                        template: !!plan.isTemplate,
                      })
                    }
                  >
                    <AppIcon name="add" />
                    {tr("Add item")}
                  </button>
                )}
              </>
            ) : (
              <p className="planner-empty">
                {viewTemplates
                  ? tr("Select a template or add a new template.")
                  : tr("Select a service or add a new service.")}
              </p>
            )}
          </section>
        </div>
      )}
      {adding && (
        <AddServiceItem
          key={adding.id}
          template={adding.template}
          revision={adding.revision}
          busy={busy}
          close={() => {
            if (!busy) setAdding(null);
          }}
          reload={async () => {
            const fresh = await api<ServiceDetail>(`/services/${adding.id}`);
            accept(fresh);
            return fresh.revision;
          }}
          save={async (item, revision) => {
            setBusy(true);
            try {
              const next = await api<ServiceDetail>(
                `/services/${adding.id}/items`,
                "POST",
                { revision, item },
              );
              accept(next);
              setAdding(null);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </main>
  );
}

function MetadataForm({
  value,
  busy,
  save,
  types,
  templates,
  template = false,
}: {
  types: ServiceType[];
  templates: ServicePlan[];
  template?: boolean;
  value?: ServicePlan;
  busy: boolean;
  save: (data: ServiceInput & { templateId?: string }) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(value?.title ?? ""),
    [date, setDate] = useState(value?.serviceDate ?? ""),
    [time, setTime] = useState(value?.startTime ?? ""),
    [location, setLocation] = useState(value?.location ?? ""),
    [notes, setNotes] = useState(value?.notes ?? "");
  const [serviceTypeId, setServiceTypeId] = useState(
      value?.serviceTypeId ?? "",
    ),
    [templateId, setTemplateId] = useState("");
  useEffect(() => {
    if (value) {
      setTitle(value.title);
      setDate(value.serviceDate ?? "");
      setServiceTypeId(value.serviceTypeId ?? "");
      setTime(value.startTime ?? "");
      setLocation(value.location);
      setNotes(value.notes);
    }
  }, [
    value?.id,
    value?.title,
    value?.serviceDate,
    value?.serviceTypeId,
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
          serviceDate: template ? null : date,
          isTemplate: template,
          serviceTypeId: serviceTypeId || null,
          ...(!value && templateId ? { templateId } : {}),
          startTime: time || null,
          location,
          notes,
        });
      }}
    >
      <fieldset disabled={busy}>
        <div className="grid">
          <label>
            {tr("Service type")}
            <select
              required={template}
              value={serviceTypeId}
              onChange={(e) => {
                setServiceTypeId(e.target.value);
                setTemplateId("");
                if (!value && !template)
                  setTitle(
                    types.find((t) => t.id === e.target.value)?.name ?? "",
                  );
              }}
            >
              <option value="">
                {template ? tr("Choose a service type") : tr("No service type")}
              </option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {!value && !template && serviceTypeId && (
            <label>
              {tr("Create from template")}
              <select
                value={templateId}
                onChange={(e) => {
                  setTemplateId(e.target.value);
                  const source = templates.find((t) => t.id === e.target.value);
                  setTitle(
                    source?.title ??
                      types.find((t) => t.id === serviceTypeId)?.name ??
                      "",
                  );
                  if (source) {
                    setTime(source.startTime ?? "");
                    setLocation(source.location);
                    setNotes(source.notes);
                  }
                }}
              >
                <option value="">{tr("Start empty")}</option>
                {templates
                  .filter((t) => t.serviceTypeId === serviceTypeId)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label>
            {template ? tr("Template title") : tr("Service title")}
            <input
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          {!template && (
            <>
              <label>
                {tr("Service date")}
                <input
                  required
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
            </>
          )}
          <label>
            {tr("Start time (optional)")}
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </label>
          <label>
            {tr("Location")}
            <input
              maxLength={200}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </label>
        </div>
        <label>
          {tr("Service notes")}
          <textarea
            rows={3}
            maxLength={20000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <button>
          {value
            ? tr("Save details")
            : template
              ? tr("Create template")
              : tr("Create service")}
        </button>
      </fieldset>
    </form>
  );
}

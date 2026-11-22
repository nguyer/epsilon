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
    ? "Template"
    : new Date(date + "T12:00:00").toLocaleDateString(undefined, {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
      });
const sortPlans = (plans: ServicePlan[]) =>
  [...plans].sort(
    (a, b) =>
      (b.serviceDate ?? "").localeCompare(a.serviceDate ?? "") ||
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
    setPlans((current) =>
      sortPlans([...current.filter((p) => p.id !== next.id), next]),
    );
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
  useEffect(() => {
    if (busy || creating || manageTypes || plan || error) return;
    const first = sortPlans(plans).find(
      (p) =>
        Boolean(p.archivedAt) === showArchived &&
        !!p.isTemplate === viewTemplates &&
        matchesServiceType(p, typeFilter.selection),
    );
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
        label="Plans sections"
        items={[
          { id: "services", label: "Services" },
          { id: "templates", label: "Templates" },
          { id: "types", label: "Service Types" },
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
          Service plans · View only on this connection. Use the desktop
          connection to edit.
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
            label={viewTemplates ? "Templates" : "Services"}
            items={plans
              .filter(
                (p) =>
                  Boolean(p.archivedAt) === showArchived &&
                  !!p.isTemplate === viewTemplates &&
                  matchesServiceType(p, typeFilter.selection),
              )
              .map((service) => ({
                id: service.id,
                label: service.title,
                detail:
                  (service.isTemplate
                    ? (types.find((t) => t.id === service.serviceTypeId)
                        ?.name ?? "Template")
                    : prettyDate(service.serviceDate)) +
                  (service.startTime ? " · " + service.startTime : ""),
              }))}
            selected={plan?.id}
            choose={select}
            disabled={busy}
            addLabel={viewTemplates ? "Add template" : "Add service"}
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
                Show archived {viewTemplates ? "templates" : "services"}
              </label>
            }
          />
          <section className="people-detail planner-content">
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {busy && <p role="status">Saving or loading service…</p>}
            {creating ? (
              <>
                <small>NEW SERVICE</small>
                <h2>
                  {viewTemplates ? "Build a template" : "Build a service"}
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
                    <small>{plan.isTemplate ? "TEMPLATE" : "SERVICE"}</small>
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
                    Archived {plan.isTemplate ? "template" : "service"}. Restore
                    it to make changes.
                  </p>
                )}
                {readOnly || plan.archivedAt ? (
                  plan.notes && <p className="plan-notes">{plan.notes}</p>
                ) : (
                  <details className="plan-settings">
                    <summary>Service details</summary>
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
                <p className="plan-summary">
                  {plan.items.length} items · {total} estimated minutes
                  {unspecified ? ` · ${unspecified} without an estimate` : ""}
                </p>
                {!plan.items.length && (
                  <div className="plan-empty">
                    <h3>Order of Service</h3>
                    <p>
                      The are currently no items in this service. Add an item
                      below to get started building your service.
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
                            aria-label={item.kind}
                            title={item.kind}
                          >
                            <SlidesIcon name={item.kind} />
                          </span>
                          <div className="service-item-description">
                            <h3>{itemName(item)}</h3>
                            <small>
                              {item.kind.toUpperCase()}
                              {plan.startTime
                                ? " · est. " + timeAt(plan.startTime, elapsed)
                                : ""}
                            </small>
                            {item.kind === "song" && item.arrangementId && (
                              <p className="muted">
                                {item.songTitle} · {item.arrangementName} · Key{" "}
                                {item.musicalKey}
                              </p>
                            )}
                            {item.notes && (
                              <p className="plan-notes">{item.notes}</p>
                            )}
                            <p className="item-duration">
                              {item.durationMinutes
                                ? item.durationMinutes + " min"
                                : "No estimate"}
                            </p>
                          </div>
                          <div
                            className="service-item-actions"
                            role="group"
                            aria-label={`Actions for ${itemName(item)}`}
                          >
                            {item.songId && (
                              <button
                                type="button"
                                className="secondary"
                                disabled={busy}
                                aria-label="Open arrangement"
                                title="Open arrangement"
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
                                      ? "Cancel edit"
                                      : "Edit item"
                                  }
                                  title={
                                    editing === item.id
                                      ? "Cancel edit"
                                      : "Edit item"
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
                                  disabled={busy}
                                  aria-label="Remove item"
                                  title="Remove item"
                                  onClick={() => {
                                    if (
                                      confirm(
                                        `Remove “${itemName(item)}” from this service?`,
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
                    Add item
                  </button>
                )}
              </>
            ) : (
              <p className="planner-empty">
                Select a {viewTemplates ? "template" : "service"} or add a new{" "}
                {viewTemplates ? "template" : "service"}.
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
            Service type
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
                {template ? "Choose a service type" : "No service type"}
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
              Create from template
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
                <option value="">Start empty</option>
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
            {template ? "Template title" : "Service title"}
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
                Service date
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
        <button>
          {value
            ? "Save details"
            : template
              ? "Create template"
              : "Create service"}
        </button>
      </fieldset>
    </form>
  );
}

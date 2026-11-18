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
            label={viewTemplates ? "Templates" : "Services"}
            items={plans
              .filter(
                (p) =>
                  Boolean(p.archivedAt) === showArchived &&
                  !!p.isTemplate === viewTemplates,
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
                <p>
                  <a href={`/slides/services/${plan.id}`}>Open in Slides</a>
                </p>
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
                    <h3>Start the order of service</h3>
                    <p>
                      Add a song, prayer, reading, announcement or another
                      service moment.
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
                        {item.notes && (
                          <p className="plan-notes">{item.notes}</p>
                        )}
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
                                disabled={
                                  busy || index === plan.items.length - 1
                                }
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
                                  setEditing(
                                    editing === item.id ? null : item.id,
                                  )
                                }
                              >
                                {editing === item.id
                                  ? "Cancel edit"
                                  : "Edit item"}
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
                      </li>
                    );
                  })}
                </ol>
                {!readOnly && !plan.archivedAt && (
                  <section className="add-service-item">
                    <h3>Add service item</h3>
                    <ItemForm
                      template={!!plan.isTemplate}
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
              <p className="planner-empty">
                Select a {viewTemplates ? "template" : "service"} or add a new{" "}
                {viewTemplates ? "template" : "service"}.
              </p>
            )}
          </section>
        </div>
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
  const [title, setTitle] = useState(value?.title ?? "Sunday worship"),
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

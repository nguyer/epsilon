import { AlbumArtwork } from "./AlbumArtwork";
import { useConfirmation } from "./Confirmation";
import { ModalPresence } from "./slides/Modal";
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
import { ActionPopover, type PopoverAction } from "./SidebarItemMenu";
import { WorkspaceTabs, WorkspaceSidebar } from "./WorkspaceNavigation";
import {
  ServiceTypeManager,
  type ServiceTypeCatalog,
} from "./ServiceTypeManager";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  ServicePlan,
  ServiceType,
  ServiceDetail,
  ServiceInput,
  ServiceItem,
  ServiceItemInput,
} from "@church/planning-model";
import { itemKinds } from "@church/planning-model";
import {
  musicalKeyLabel,
  type Song,
  type Arrangement,
} from "@church/music-model";
import { api } from "./api";
import { routeId, writeRoute } from "./routes";
import { ServiceTools } from "./ServiceTools";
import { ItemForm } from "./ServiceItemForm";
import { ServiceHeading, prettyDate } from "./ServiceHeading";

function timeAt(start: string, elapsed: number) {
  const [h, m] = start.split(":").map(Number),
    total = h * 60 + m + elapsed;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}${total >= 1440 ? " +" + Math.floor(total / 1440) + "d" : ""}`;
}
const itemName = (item: ServiceItem) =>
  item.title || item.songTitle || tr("Song");
const emptyTypeCatalog: ServiceTypeCatalog = { types: [], themes: [] };

export function ServicePlanner({
  readOnly,
  openSong,
}: {
  readOnly: boolean;
  openSong: (songId: string, arrangementId: string | null) => void;
}) {
  const confirmAction = useConfirmation();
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
    [typeCatalog, setTypeCatalog] = useState<ServiceTypeCatalog | null>(null);
  const types = (typeCatalog ?? emptyTypeCatalog).types;
  async function loadTypes() {
    setTypeCatalog(await api<ServiceTypeCatalog>("/service-types"));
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
  const selection = useRef<AbortController | null>(null);
  const detailPane = useRef<HTMLElement>(null);
  const [catalogReady, setCatalogReady] = useState(false);
  const [loadingPlan, setLoadingPlan] = useState(false);
  useLayoutEffect(() => {
    if (detailPane.current) detailPane.current.scrollTop = 0;
  }, [plan?.id, creating, manageTypes]);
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
        loadTypes(),
      ]);
      if (alive.current) {
        setPlans(services);
        setSongs(library);
        setCatalogReady(true);
        const id = routeId("plans");
        if (id) {
          const service = await api<ServiceDetail>(`/services/${id}`);
          if (!alive.current) return;
          setShowArchived(Boolean(service.archivedAt));
          accept(service);
        }
      }
    });
    return () => {
      alive.current = false;
      selection.current?.abort();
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
  function cancelSelection() {
    selection.current?.abort();
    selection.current = null;
    setLoadingPlan(false);
  }

  function select(id: string) {
    if (plan?.id === id && !creating && !manageTypes) {
      cancelSelection();
      return;
    }
    selection.current?.abort();
    const request = new AbortController();
    selection.current = request;
    setLoadingPlan(true);
    setError("");
    void api<ServiceDetail>("/services/" + id, "GET", undefined, request.signal)
      .then((next) => {
        if (request.signal.aborted || !alive.current) return;
        // Commit the sidebar tab and detail together when the plan is ready.
        accept(next);
        setManageTypes(false);
        setCreating(false);
        setEditing(null);
        setAdding(null);
      })
      .catch((error: Error) => {
        if (!request.signal.aborted && alive.current) setError(error.message);
      })
      .finally(() => {
        if (selection.current === request && alive.current) {
          selection.current = null;
          setLoadingPlan(false);
        }
      });
  }
  async function change(path: string, method: string, body: unknown) {
    return run(async () =>
      accept(await api<ServiceDetail>(path, method, body)),
    );
  }
  function listsFor(templates: boolean) {
    const visible = plans.filter(
      (p) =>
        Boolean(p.archivedAt) === showArchived &&
        !!p.isTemplate === templates &&
        matchesServiceType(p, typeFilter.selection),
    );
    if (templates) {
      return {
        listed: visible.sort((a, b) =>
          a.title.localeCompare(b.title, getLanguage()),
        ),
        past: [],
      };
    }
    const groups = plannerServiceGroups(visible);
    return { listed: groups.upcoming, past: groups.past };
  }
  const { listed: listedPlans, past: pastPlans } = listsFor(viewTemplates);
  const firstPlan = listedPlans[0] ?? pastPlans[0];
  const activeTab = manageTypes
    ? "types"
    : viewTemplates
      ? "templates"
      : "services";

  function chooseTab(tab: string) {
    if (tab === activeTab && !creating && !error) {
      cancelSelection();
      return;
    }
    if (tab !== "types") {
      const { listed, past } = listsFor(tab === "templates");
      const first = listed[0] ?? past[0];
      if (first) {
        select(first.id);
        return;
      }
    }
    cancelSelection();
    setManageTypes(tab === "types");
    setViewTemplates(tab === "templates");
    setCreating(false);
    setPlan(null);
    setEditing(null);
    setAdding(null);
    setError("");
    writeRoute("/plans", { tab: tab === "services" ? undefined : tab });
  }
  const sidebarItem = (service: ServicePlan) => ({
    id: service.id,
    label: service.title,
    trailingIcon:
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
  const firstPlanId = firstPlan?.id;
  useEffect(() => {
    if (busy || loadingPlan || creating || manageTypes || plan || error) return;
    if (firstPlanId) select(firstPlanId);
  }, [firstPlanId, busy, loadingPlan, creating, manageTypes, plan, error]);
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
        value={activeTab}
        disabled={busy || typeBusy}
        choose={chooseTab}
      />
      {(busy || loadingPlan) && (
        <p className="planner-inline-status" role="status">
          {tr("Saving or loading service…")}
        </p>
      )}
      {readOnly && (
        <p className="device-banner">
          {tr(
            "Service plans · View only on this connection. Use the desktop connection to edit.",
          )}
        </p>
      )}
      <div className="people-layout">
        {manageTypes ? (
          typeCatalog ? (
            <ServiceTypeManager
              catalog={typeCatalog}
              changed={loadTypes}
              pending={loadingPlan}
              navigationError={error}
              readOnly={readOnly}
              onBusyChange={setTypeBusy}
            />
          ) : error ? (
            <section className="people-detail planner-content">
              <p className="error" role="alert">
                {error}
              </p>
            </section>
          ) : null
        ) : (
          <>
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
                        items: pastPlans.map(sidebarItem),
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
                      cancelSelection();
                      setError("");
                      setCreating(true);
                      setPlan(null);
                      writeRoute("/plans", {
                        tab: viewTemplates ? "templates" : undefined,
                      });
                      setEditing(null);
                      setAdding(null);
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
            <section
              ref={detailPane}
              className="people-detail planner-content"
              aria-busy={busy || loadingPlan}
              inert={loadingPlan}
            >
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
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
                    templates={plans.filter(
                      (p) => p.isTemplate && !p.archivedAt,
                    )}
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
                  <div
                    className="service-pane-heading"
                    key={"heading:" + plan.id}
                  >
                    <ServiceHeading
                      plan={plan}
                      editable={!readOnly && !plan.archivedAt}
                      busy={busy}
                      save={(fields) =>
                        change(root, "PUT", {
                          title: plan.title,
                          serviceDate: plan.serviceDate,
                          startTime: plan.startTime,
                          location: plan.location,
                          notes: plan.notes,
                          isTemplate: !!plan.isTemplate,
                          serviceTypeId: plan.serviceTypeId ?? null,
                          ...fields,
                          revision: plan.revision,
                        })
                      }
                    />
                    <ServiceTools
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
                  {plan.notes && <p className="plan-notes">{plan.notes}</p>}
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
                    reorder={(ids, revision) =>
                      void reorderItems(ids, revision)
                    }
                  >
                    {plan.items.map((item, index) => {
                      const elapsed = plan.items
                        .slice(0, index)
                        .reduce((sum, i) => sum + i.durationMinutes, 0);
                      const itemActions: PopoverAction[] = [];
                      const songId = item.songId;
                      if (songId) {
                        itemActions.push({
                          id: "arrangement",
                          icon: "music",
                          label: tr("Open arrangement"),
                          choose: () => openSong(songId, item.arrangementId),
                        });
                      }
                      if (!readOnly && !plan.archivedAt) {
                        itemActions.push(
                          {
                            id: "duplicate",
                            icon: "copy",
                            label: tr("Duplicate item"),
                            disabled: plan.items.length >= 200,
                            choose: () =>
                              void change(
                                root + "/items/" + item.id + "/duplicate",
                                "POST",
                                {
                                  revision: plan.revision,
                                },
                              ),
                          },
                          {
                            id: "remove",
                            icon: "trash",
                            label: tr("Remove item"),
                            choose: async () => {
                              if (
                                await confirmAction(
                                  tr("Remove “{v0}” from this service?", {
                                    v0: itemName(item),
                                  }),
                                )
                              ) {
                                void change(
                                  root + "/items/" + item.id,
                                  "DELETE",
                                  {
                                    revision: plan.revision,
                                  },
                                );
                              }
                            },
                          },
                        );
                      }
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
                              {item.kind === "song" &&
                              item.arrangementId &&
                              item.albumArtVersion ? (
                                <AlbumArtwork
                                  covers={[
                                    {
                                      arrangementId: item.arrangementId,
                                      version: item.albumArtVersion,
                                    },
                                  ]}
                                  fallback={<SlidesIcon name="song" />}
                                />
                              ) : (
                                <SlidesIcon name={item.kind} />
                              )}
                            </span>
                            <div className="service-item-description">
                              <h3 id={"plan-item-title-" + item.id}>
                                {itemName(item)}
                              </h3>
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
                                  {tr("· Key")}{" "}
                                  {musicalKeyLabel(item.musicalKey ?? "")}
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
                            {itemActions.length > 0 && (
                              <ActionPopover
                                label={tr("Actions for {v0}", {
                                  v0: itemName(item),
                                })}
                                icon="more"
                                className="plan-more"
                                disabled={busy}
                                actions={itemActions}
                              />
                            )}
                            {!readOnly && !plan.archivedAt && (
                              <button
                                type="button"
                                className="service-item-toggle"
                                data-service-item-toggle
                                data-no-press-feedback
                                aria-controls={"plan-item-editor-" + item.id}
                                aria-labelledby={"plan-item-title-" + item.id}
                                aria-expanded={editing === item.id}
                                disabled={busy}
                                onClick={() =>
                                  setEditing(
                                    editing === item.id ? null : item.id,
                                  )
                                }
                              />
                            )}
                          </div>
                          {!readOnly && !plan.archivedAt && (
                            <ServiceItemDisclosure
                              id={"plan-item-editor-" + item.id}
                              open={editing === item.id}
                            >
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
                            </ServiceItemDisclosure>
                          )}
                        </SortableServiceItem>
                      );
                    })}
                  </SortableServiceItems>
                  {!readOnly && !plan.archivedAt && (
                    <button
                      type="button"
                      className="planner-add-item"
                      aria-label={tr("Add item")}
                      title={tr("Add item")}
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
                      {tr("Item")}
                    </button>
                  )}
                </>
              ) : catalogReady &&
                !busy &&
                !loadingPlan &&
                (!firstPlan || error) ? (
                <p className="planner-empty">
                  {viewTemplates
                    ? tr("Select a template or add a new template.")
                    : tr("Select a service or add a new service.")}
                </p>
              ) : null}
            </section>
          </>
        )}
      </div>
      <ModalPresence>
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
      </ModalPresence>
    </main>
  );
}

function ServiceItemDisclosure({
  id,
  open,
  children,
}: {
  id: string;
  open: boolean;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [retained, setRetained] = useState(open);
  if (open && !retained) setRetained(true);

  useLayoutEffect(() => {
    if (open || !retained || !panel.current) return;
    const animations = panel.current.getAnimations();
    if (!animations.length) {
      setRetained(false);
      return;
    }
    let closing = true;
    void Promise.allSettled(
      animations.map((animation) => animation.finished),
    ).then(() => {
      if (closing) setRetained(false);
    });
    return () => {
      closing = false;
    };
  }, [open, retained]);

  return (
    <div
      ref={panel}
      id={id}
      className="service-item-editor"
      data-expanded={open}
      inert={!open}
    >
      <div>{(open || retained) && children}</div>
    </div>
  );
}

function MetadataForm({
  busy,
  save,
  types,
  templates,
  template = false,
}: {
  types: ServiceType[];
  templates: ServicePlan[];
  template?: boolean;
  busy: boolean;
  save: (data: ServiceInput & { templateId?: string }) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(""),
    [date, setDate] = useState(""),
    [time, setTime] = useState(""),
    [location, setLocation] = useState(""),
    [notes, setNotes] = useState("");
  const [serviceTypeId, setServiceTypeId] = useState(""),
    [templateId, setTemplateId] = useState("");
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
          ...(templateId ? { templateId } : {}),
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
                if (!template)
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
          {!template && serviceTypeId && (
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
          {template ? tr("Create template") : tr("Create service")}
        </button>
      </fieldset>
    </form>
  );
}

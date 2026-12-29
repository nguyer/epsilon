import { useEditing, EditingNow } from "./slides/CollaborationActivity";
import {
  projectedPlan,
  useChanges,
  savedChange,
} from "./slides/service-workspace";
import { useMemo } from "react";
import { rememberCatalog, readCatalog } from "./offline/catalog";
import { reportOffline } from "./offline/account";
import { useCurrentUser, useOfflineSession } from "./auth";
import {
  refreshPlan,
  plannerCatalog,
  planningSongs,
  planEvents,
  createPlan,
  prepareCreation,
  draftsForPlanner,
  isNewPlan,
  cachedPlan,
  cacheLibrary,
  planLibrary,
  editPlan,
  rememberPlan,
} from "./offline/plans";
import { TemplateScheduling } from "./TemplateScheduling";
import { AlbumArtwork } from "./AlbumArtwork";
import { useConfirmation } from "./Confirmation";
import { ModalPresence } from "./slides/Modal";
import { ServiceStaffing } from "./ServiceStaffing";
import { StaffingIndicator } from "./StaffingIndicator";
import {
  adjacentPlannerServices,
  plannerServiceGroups,
} from "./planner-service-groups";
import { t as tr, getLanguage } from "./i18n";
import {
  ServiceTypeFilterPopover,
  useServiceTypeFilter,
} from "./ServiceTypeFilter";
import { matchesServiceType } from "./service-type-filter";
import { SlidesIcon } from "./slides/SlidesIcon";
import {
  SortableServiceItems,
  SortableServiceItem,
} from "./SortableServiceItems";
import { AddServiceItem } from "./slides/AddServiceItem";
import { AppIcon } from "./AppIcon";
import { ActionPopover, type PopoverAction } from "./SidebarItemMenu";
import { WorkspaceSidebar } from "./WorkspaceNavigation";
import {
  matchesWorkspaceName,
  useWorkspaceSort,
  WorkspaceBack,
  WorkspaceList,
  WorkspaceRecordLink,
  WorkspaceTable,
} from "./WorkspaceTable";
import { AnimatedDetails } from "./AnimatedDetails";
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
import { openAppRoute, writeRoute } from "./routes";
import { CopyServiceDialog, ServiceTools } from "./ServiceTools";
import { ItemForm } from "./ServiceItemForm";
import { ServiceHeading } from "./ServiceHeading";
import { formatServiceDate } from "./service-date";

function timeAt(start: string, elapsed: number) {
  const [h, m] = start.split(":").map(Number),
    total = h * 60 + m + elapsed;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}${total >= 1440 ? " +" + Math.floor(total / 1440) + "d" : ""}`;
}
const itemName = (item: ServiceItem) =>
  item.title || item.songTitle || tr("Song");

const emptyTypeCatalog: ServiceTypeCatalog = { types: [], themes: [] };
const servicePath = (service: ServicePlan) =>
  "/plans/services/" +
  service.id +
  (service.isTemplate ? "?tab=templates" : "");

type ServiceSortKey = "name" | "date" | "time" | "type" | "location" | "status";

export function ServicePlanner({
  onCache,
  readOnlyConnection,
  canEdit,
  openSong,
  route,
}: {
  onCache?: (ready: boolean | undefined) => void;
  readOnlyConnection: boolean;
  canEdit: boolean;
  route: string;
  openSong?: (songId: string, arrangementId: string | null) => void;
}) {
  const user = useCurrentUser()!.id;
  const offline = useOfflineSession();
  const readOnly = readOnlyConnection || !canEdit;
  const confirmAction = useConfirmation();
  const url = new URL(route, location.origin);
  const tab = canEdit ? url.searchParams.get("tab") : null;
  const serviceId = /^\/plans\/services\/([0-9a-f-]{36})\/?$/.exec(
    url.pathname,
  )?.[1];
  const manageTypes = !serviceId && tab === "types";
  const creating =
    !serviceId &&
    !manageTypes &&
    url.searchParams.get("new") === "1" &&
    !readOnly;
  const [plans, setPlans] = useState<ServicePlan[]>([]),
    [songs, setSongs] = useState<Song[]>([]),
    [loadedPlan, setPlan] = useState<ServiceDetail | null>(null);
  const shared = useChanges();
  const plan = useMemo(
    () =>
      projectedPlan(
        loadedPlan?.id === serviceId ? loadedPlan : null,
        shared,
        songs,
      ),
    [loadedPlan, serviceId, shared, songs],
  );
  const localPlan = offline || !!(plan && isNewPlan(plan));
  const viewTemplates = plan ? !!plan.isTemplate : tab === "templates";
  const listRoute = viewTemplates ? "/plans?tab=templates" : "/plans";
  const [includeArchived, setIncludeArchived] = useState(false);
  const serviceNameFilter = useState("");
  const templateNameFilter = useState("");
  const nameFilter = viewTemplates ? templateNameFilter : serviceNameFilter;
  const upcomingSort = useWorkspaceSort<ServiceSortKey>("date");
  const pastSort = useWorkspaceSort<ServiceSortKey>("date", true);
  const [copyTemplate, setCopyTemplate] = useState<ServicePlan | null>(null);
  const [typeBusy, setTypeBusy] = useState(false);
  const [typeCatalog, setTypeCatalog] = useState<ServiceTypeCatalog | null>(
    null,
  );
  const types = (typeCatalog ?? emptyTypeCatalog).types;
  async function loadTypes() {
    const catalog = offline
      ? await readCatalog(user, "types")
      : await api<ServiceTypeCatalog>("/service-types");
    if (catalog) {
      setTypeCatalog(catalog);
      if (!offline)
        void rememberCatalog(user, "types", catalog).catch(() => {});
    }
  }
  const typeFilter = useServiceTypeFilter("plans", types);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [editing, setEditing] = useState<string | null>(null);
  useEditing(
    "plans",
    !!plan && !readOnly && !plan.isTemplate && !plan.archivedAt,
    editing ?? undefined,
    serviceId,
  );
  const [adding, setAdding] = useState<{
    id: string;
    revision: number;
    template: boolean;
  } | null>(null);
  const alive = useRef(true);
  const detailPane = useRef<HTMLElement>(null);
  const [catalogReady, setCatalogReady] = useState(false);
  const [loadingPlan, setLoadingPlan] = useState(Boolean(serviceId));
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
    let cancelled = false;
    const preparation = new AbortController();
    void run(async () => {
      if (offline) {
        const [data, cachedTypes] = await Promise.all([
          planLibrary(user),
          readCatalog(user, "types"),
        ]);
        if (cancelled) return;
        setPlans(canEdit ? [...data.plans, ...data.templates] : data.plans);
        setSongs(canEdit ? (data.songs ?? []) : []);
        setTypeCatalog(cachedTypes ?? { types: data.types ?? [], themes: [] });
        setCatalogReady(true);
        return;
      }
      const [services, library, catalog] = await Promise.all([
        plannerCatalog(user, preparation.signal),
        canEdit ? planningSongs(user, preparation.signal) : Promise.resolve([]),
        api<ServiceTypeCatalog>("/service-types"),
      ]).catch((error) => {
        if (error instanceof TypeError && !cancelled) reportOffline();
        throw error;
      });
      if (!cancelled && alive.current) {
        setTypeCatalog(catalog);
        if (canEdit)
          void rememberCatalog(user, "types", catalog).catch(() => {});
        void cacheLibrary(user, { songs: library, types: catalog.types }).catch(
          () => {},
        );
        if (canEdit)
          void prepareCreation(user, services, preparation.signal).catch(
            () => {},
          );
        const drafts = canEdit
          ? await draftsForPlanner(user).catch(() => [])
          : [];
        if (cancelled) return;
        setPlans([
          ...services.filter((s) => !drafts.some((d) => d.id === s.id)),
          ...drafts,
        ]);
        setSongs(library);
        setCatalogReady(true);
      }
    });
    return () => {
      cancelled = true;
      preparation.abort();
      alive.current = false;
    };
  }, [canEdit, offline, user]);
  useEffect(() => {
    const sync = (event: Event) => {
      const next = (event as CustomEvent<ServiceDetail>).detail;
      if (next.id === serviceId) accept(next);
      else setPlans((old) => [...old.filter((p) => p.id !== next.id), next]);
    };
    const discard = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      setPlans((old) => old.filter((p) => p.id !== id));
      if (serviceId === id) openAppRoute("/plans", "replace");
    };
    planEvents.addEventListener("discard", discard);
    planEvents.addEventListener("sync", sync);
    return () => {
      planEvents.removeEventListener("sync", sync);
      planEvents.removeEventListener("discard", discard);
    };
  }, [serviceId]);
  useEffect(() => {
    if (route === location.pathname + location.search) writeRoute(route);
  }, [route]);
  useEffect(() => {
    setEditing(null);
    setAdding(null);
    setCopyTemplate(null);
    setError("");
    if (!serviceId) {
      setLoadingPlan(false);
      setPlan(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setLoadingPlan(true);
    void (
      offline
        ? cachedPlan(user, serviceId)
        : (async () =>
            (canEdit
              ? (await draftsForPlanner(user).catch(() => [])).find(
                  (p) => p.id === serviceId && isNewPlan(p),
                )
              : undefined) ?? refreshPlan(user, serviceId, signal))()
    )
      .then((service) => {
        if (signal.aborted) return;
        if (!service)
          throw new Error(
            tr(
              "This service is not cached on this device. Connect to open it.",
            ),
          );
        if (service.archivedAt) setIncludeArchived(true);
        accept(service);
      })
      .catch((error: Error) => {
        if (!signal.aborted && !offline && error instanceof TypeError)
          reportOffline();
        if (!signal.aborted) setError(error.message);
      })
      .finally(() => {
        if (!signal.aborted) setLoadingPlan(false);
      });
    return () => controller.abort();
  }, [serviceId, tab, creating, offline, user, canEdit]);
  const cacheRequest = useRef(0);
  useEffect(() => {
    onCache?.(undefined);
    return () => {
      cacheRequest.current++;
    };
  }, [serviceId, onCache]);
  function accept(next: ServiceDetail) {
    if (!alive.current) return;
    const request = ++cacheRequest.current;
    if (next.isTemplate) onCache?.(undefined);
    else if (offline || isNewPlan(next)) onCache?.(true);
    else
      void rememberPlan(user, next)
        .then(() => {
          if (request === cacheRequest.current) onCache?.(true);
        })
        .catch(() => {
          if (request === cacheRequest.current) onCache?.(false);
        });
    setPlan(next);
    setPlans((current) => [...current.filter((p) => p.id !== next.id), next]);
  }
  async function change(path: string, method: string, body: unknown) {
    return run(async () =>
      accept(
        localPlan
          ? await editPlan(user, serviceId!, path, method, body)
          : await api<ServiceDetail>(path, method, body),
      ),
    );
  }
  const visible = plans.filter(
    (p) =>
      (includeArchived || !p.archivedAt) &&
      !!p.isTemplate === viewTemplates &&
      matchesServiceType(p, typeFilter.selection) &&
      matchesWorkspaceName(p.title, nameFilter[0]),
  );
  const { upcoming, past } = viewTemplates
    ? {
        upcoming: visible.sort((a, b) =>
          a.title.localeCompare(b.title, getLanguage()),
        ),
        past: [],
      }
    : plannerServiceGroups(visible);
  const adjacent =
    plan && !plan.isTemplate
      ? adjacentPlannerServices(plans, plan, includeArchived)
      : null;
  const activeTab = manageTypes
    ? "types"
    : viewTemplates
      ? "templates"
      : "services";
  const listLabel = tr(viewTemplates ? "Templates" : "Services");
  const templateActions = viewTemplates && !readOnly;
  const serviceHeadings = (sort: typeof upcomingSort) => [
    sort.heading("name", tr("Name")),
    sort.heading("date", tr("Date")),
    sort.heading("time", tr("Start time")),
    sort.heading("type", tr("Service type")),
    sort.heading("location", tr("Location")),
    sort.heading("status", tr("Status")),
  ];
  const headings = viewTemplates
    ? [
        tr("Name"),
        tr("Start time"),
        tr("Service type"),
        tr("Location"),
        ...(templateActions ? [tr("Actions")] : []),
      ]
    : serviceHeadings(upcomingSort);
  const serviceTypeName = (service: ServicePlan) =>
    types.find(({ id }) => id === service.serviceTypeId)?.name ?? null;
  const sortedServices = (rows: ServicePlan[], sort: typeof upcomingSort) =>
    viewTemplates
      ? rows
      : sort.rows(
          rows,
          (service, key) =>
            ({
              name: service.title,
              date: service.serviceDate
                ? service.serviceDate + "T" + (service.startTime || "00:00")
                : null,
              time: service.startTime || null,
              type: serviceTypeName(service),
              location: service.location || null,
              status:
                service.staffingStatus && service.staffingStatus !== "empty"
                  ? service.staffingStatus
                  : null,
            })[key],
        );
  const renderRows = (rows: ServicePlan[], sort = upcomingSort) =>
    sortedServices(rows, sort).map((service) => (
      <tr key={service.id}>
        <td>
          <WorkspaceRecordLink
            href={servicePath(service)}
            icon={service.isTemplate ? "copy" : "calendar"}
          >
            {service.title}
          </WorkspaceRecordLink>
          {service.archivedAt && (
            <small className="planner-archived-label">{tr("Archived")}</small>
          )}
        </td>
        {!viewTemplates && <td>{formatServiceDate(service.serviceDate)}</td>}
        <td>{service.startTime || "—"}</td>
        <td>{serviceTypeName(service) || "—"}</td>
        <td>{service.location || "—"}</td>
        {!viewTemplates && (
          <td className="workspace-status-cell">
            {service.staffingStatus && service.staffingStatus !== "empty" && (
              <StaffingIndicator status={service.staffingStatus} />
            )}
          </td>
        )}
        {templateActions && (
          <td className="planner-template-action-cell">
            <button
              type="button"
              className="secondary planner-template-copy"
              aria-label={tr("New service from template")}
              title={tr("New service from template")}
              disabled={busy || !!service.archivedAt}
              onClick={() => {
                setError("");
                setCopyTemplate(service);
              }}
            >
              <AppIcon name="calendarAdd" />
            </button>
          </td>
        )}
      </tr>
    ));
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
    if (ok)
      savedChange(
        user,
        before.id,
        { kind: "order", ids },
        { kind: "order", ids: before.items.map((i) => i.id) },
      );
    if (!ok)
      setPlan((current) =>
        current?.id === before.id && current.revision === before.revision
          ? before
          : current,
      );
  }
  return (
    <main className="planner-shell people-page planner-workspace">
      {(busy || loadingPlan) && (
        <p className="planner-inline-status" role="status">
          {tr("Saving or loading service…")}
        </p>
      )}
      {readOnly && (
        <p className="device-banner">
          {canEdit
            ? tr(
                "Service plans · View only on this connection. Use the desktop connection to edit.",
              )
            : tr("You can view services you’re scheduled for.")}
        </p>
      )}
      <div className="people-layout">
        <WorkspaceSidebar
          label={tr("Plans sections")}
          items={[
            {
              id: "services",
              label: tr("Services"),
              href: "/plans",
              icon: "calendar",
            },
            ...(canEdit
              ? [
                  {
                    id: "templates",
                    label: tr("Templates"),
                    href: "/plans?tab=templates",
                    icon: "copy",
                  },
                  {
                    id: "types",
                    label: tr("Service Types"),
                    href: "/plans?tab=types",
                    icon: "lyricsSheet",
                  },
                ]
              : []),
          ]}
          active={activeTab}
          disabled={(busy && Boolean(serviceId || creating)) || typeBusy}
        />
        {manageTypes ? (
          typeCatalog ? (
            <ServiceTypeManager
              catalog={typeCatalog}
              route={route}
              changed={loadTypes}
              navigationError={error}
              onBusyChange={setTypeBusy}
              readOnly={readOnly}
            />
          ) : error ? (
            <section className="people-detail planner-content">
              <p className="error" role="alert">
                {error}
              </p>
            </section>
          ) : null
        ) : !serviceId && !creating ? (
          <WorkspaceList
            label={listLabel}
            busy={busy || !catalogReady}
            add={
              readOnly
                ? undefined
                : {
                    label: tr(viewTemplates ? "Add template" : "Add service"),
                    href: listRoute + (viewTemplates ? "&new=1" : "?new=1"),
                  }
            }
            nameFilter={nameFilter}
            tools={
              <ServiceTypeFilterPopover
                filter={typeFilter}
                disabled={busy}
                includeArchived={includeArchived}
                onIncludeArchived={setIncludeArchived}
                archivedLabel={tr(
                  viewTemplates
                    ? "Include archived templates"
                    : "Include archived services",
                )}
              />
            }
          >
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div
              className="planner-service-tables"
              data-templates={viewTemplates}
            >
              <WorkspaceTable
                label={listLabel}
                headings={headings}
                empty={
                  catalogReady && !upcoming.length && !past.length
                    ? tr(
                        nameFilter[0].trim()
                          ? "No matching names."
                          : viewTemplates
                            ? "No templates."
                            : "No services.",
                      )
                    : undefined
                }
              >
                {renderRows(upcoming)}
              </WorkspaceTable>
              {!!past.length && (
                <AnimatedDetails
                  className="workspace-list-section"
                  heading={tr("Past services")}
                >
                  <WorkspaceTable
                    label={tr("Past services")}
                    headings={serviceHeadings(pastSort)}
                  >
                    {renderRows(past, pastSort)}
                  </WorkspaceTable>
                </AnimatedDetails>
              )}
            </div>
          </WorkspaceList>
        ) : (
          <section
            ref={detailPane}
            className="people-detail planner-content"
            aria-busy={busy || loadingPlan}
            inert={loadingPlan}
          >
            <div className="workspace-detail-navigation">
              <WorkspaceBack label={listLabel} href={listRoute} />
              {adjacent && (
                <div
                  className="service-pane-neighbors"
                  role="group"
                  aria-label={listLabel}
                >
                  {(
                    [
                      ["previous", "Previous service", "back"],
                      ["next", "Next service", "forward"],
                    ] as const
                  ).map(([direction, label, icon]) => {
                    const target = adjacent[direction];
                    return (
                      <button
                        key={direction}
                        className="secondary"
                        type="button"
                        aria-label={tr(label)}
                        title={tr(label)}
                        disabled={busy || !catalogReady || !target}
                        onClick={() =>
                          target && openAppRoute(servicePath(target))
                        }
                      >
                        <AppIcon name={icon} />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {creating ? (
              <>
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
                      const service = offline
                        ? await createPlan(user, data)
                        : await api<ServiceDetail>("/services", "POST", data);
                      accept(service);
                      openAppRoute(servicePath(service), "replace");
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
                    types={types}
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
                  {(!localPlan || (offline && plan.isTemplate)) && (
                    <ServiceTools
                      plan={plan}
                      readOnly={readOnly}
                      busy={busy}
                      act={run}
                      error={error}
                      createFromTemplate={() => {
                        setError("");
                        setCopyTemplate(plan);
                      }}
                      accept={(next) => {
                        accept(next);
                        if (next.archivedAt) setIncludeArchived(true);
                        setEditing(null);
                        if (next.id !== serviceId)
                          openAppRoute(servicePath(next));
                      }}
                    />
                  )}
                </div>
                {plan.archivedAt && (
                  <p className="device-banner plan-archived-notice">
                    {plan.isTemplate
                      ? tr("Archived template. Restore it to make changes.")
                      : tr("Archived service. Restore it to make changes.")}
                  </p>
                )}
                {plan.notes && <p className="plan-notes">{plan.notes}</p>}
                {plan.isTemplate && canEdit && !localPlan && (
                  <TemplateScheduling
                    key={`schedule:${plan.id}`}
                    templateId={plan.id}
                    readOnly={readOnly || !!plan.archivedAt}
                    changed={() =>
                      void run(async () => {
                        const list = await plannerCatalog(user);
                        if (alive.current) setPlans(list);
                      })
                    }
                  />
                )}
                {canEdit && (
                  <ServiceStaffing
                    account={user}
                    accept={accept}
                    key={`staffing:${plan.id}`}
                    plan={plan}
                    readOnly={readOnly || !!plan.archivedAt}
                    changed={async () =>
                      accept(await api<ServiceDetail>(`/services/${plan.id}`))
                    }
                  />
                )}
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
                <EditingNow area="plans" room={null} />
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
                    const itemActions: PopoverAction[] = [];
                    const songId = item.songId;
                    if (!offline && songId && openSong) {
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
                                setEditing(editing === item.id ? null : item.id)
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
                                if (
                                  ok &&
                                  item.songId &&
                                  data.arrangementId &&
                                  (data.arrangementId !== item.arrangementId ||
                                    data.scheduledKey !== item.scheduledKey) &&
                                  songs.some(
                                    (s) =>
                                      s.id === item.songId &&
                                      s.arrangements.some(
                                        (a) => a.id === data.arrangementId,
                                      ),
                                  )
                                )
                                  savedChange(
                                    user,
                                    plan.id,
                                    {
                                      kind: "song",
                                      item: item.id,
                                      song: item.songId,
                                      arrangement: data.arrangementId,
                                      key: data.scheduledKey ?? null,
                                    },
                                    item.arrangementId
                                      ? {
                                          kind: "song",
                                          item: item.id,
                                          song: item.songId,
                                          arrangement: item.arrangementId,
                                          key: item.scheduledKey ?? null,
                                        }
                                      : undefined,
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
            ) : null}
          </section>
        )}
      </div>
      <ModalPresence>
        {copyTemplate && (
          <CopyServiceDialog
            key={copyTemplate.id}
            source={copyTemplate}
            mode="create-service"
            busy={busy}
            error={error}
            act={run}
            close={() => setCopyTemplate(null)}
            accept={(service) => {
              accept(service);
              openAppRoute(servicePath(service));
            }}
          />
        )}
      </ModalPresence>
      <ModalPresence>
        {adding && (
          <AddServiceItem
            cachedSongs={localPlan ? songs : undefined}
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
                const next = localPlan
                  ? await editPlan(
                      user,
                      adding.id,
                      "/services/" + adding.id + "/items",
                      "POST",
                      { revision, item },
                    )
                  : await api<ServiceDetail>(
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

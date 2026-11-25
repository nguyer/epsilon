import { useEffect, useRef, useState } from "react";
import {
  staffingStatus,
  type ServiceDetail,
  type StaffingDetail,
} from "@church/planning-model";
import { api } from "./api";
import { t as tr } from "./i18n";
import { AppIcon } from "./AppIcon";
import { StaffingIndicator } from "./StaffingIndicator";
import "./staffing.css";
type Directory = {
  groups: { id: string; name: string }[];
  roles: { id: string; groupId: string; name: string }[];
  members: { userId: string; groupId: string; roleIds: string[] }[];
  users: { id: string; name: string; firstName: string; lastName: string }[];
};
export function ServiceStaffing({
  plan,
  changed,
  readOnly,
}: {
  plan: ServiceDetail;
  changed: () => Promise<void>;
  readOnly: boolean;
}) {
  const [directory, setDirectory] = useState<Directory | null>(null),
    [staffing, setStaffing] = useState<StaffingDetail | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [choices, setChoices] = useState<Record<string, { roleId: string }>>(
    {},
  );
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const groupPicker = useRef<HTMLDivElement>(null);
  const groupPickerButton = useRef<HTMLButtonElement>(null);
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  useEffect(() => {
    if (!groupPickerOpen) return;
    const outside = (event: PointerEvent) => {
      if (!groupPicker.current?.contains(event.target as Node)) {
        setGroupPickerOpen(false);
      }
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [groupPickerOpen]);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      api<Directory>(
        "/scheduling/directory",
        "GET",
        undefined,
        controller.signal,
      ),
      api<StaffingDetail>(
        `/services/${plan.id}/staffing`,
        "GET",
        undefined,
        controller.signal,
      ),
    ])
      .then(([people, current]) => {
        if (!controller.signal.aborted) {
          setDirectory(people);
          setStaffing(current);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [plan.id, plan.revision]);
  async function change(
    path: string,
    method: string,
    values: object,
    onSaved?: () => void,
  ) {
    if (!staffing) return;
    setBusy(true);
    setError("");
    try {
      setStaffing(
        await api<StaffingDetail>(
          `/services/${plan.id}/staffing` + path,
          method,
          { revision: staffing.revision, ...values },
        ),
      );
      onSaved?.();
      await changed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const disabled = readOnly || busy;
  const groupIds = staffing?.groups.map((group) => group.groupId) ?? [];
  const availableGroups =
    directory?.groups.filter((group) => !groupIds.includes(group.id)) ?? [];
  return (
    <details className="plan-settings service-staffing">
      <summary>
        <span className="staffing-summary-heading">
          <StaffingIndicator status={plan.staffingStatus} />
          {tr("People and roles")}
        </span>
      </summary>
      {error && (
        <p role="alert" className="error">
          {error}{" "}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void changed().catch((e) => setError(e.message));
            }}
          >
            {tr("Reload")}
          </button>
        </p>
      )}
      {directory && staffing && (
        <>
          {!readOnly && availableGroups.length > 0 && (
            <div className="staffing-toolbar">
              <div
                ref={groupPicker}
                className="staffing-group-picker"
                onKeyDown={(event) => {
                  if (event.key === "Escape" && groupPickerOpen) {
                    event.stopPropagation();
                    setGroupPickerOpen(false);
                    groupPickerButton.current?.focus();
                  }
                }}
              >
                <button
                  ref={groupPickerButton}
                  type="button"
                  className="staffing-action staffing-action-compact"
                  disabled={busy}
                  aria-expanded={groupPickerOpen}
                  onClick={() => setGroupPickerOpen((open) => !open)}
                >
                  <AppIcon name="add" />
                  {tr("Add group")}
                </button>
                {groupPickerOpen && (
                  <div className="staffing-menu-options">
                    {availableGroups.map((group) => (
                      <button
                        key={group.id}
                        className="secondary"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void change(
                            "/groups",
                            "PUT",
                            {
                              groupIds: [...groupIds, group.id],
                            },
                            () => {
                              setOpenGroups((current) => ({
                                ...current,
                                [group.id]: true,
                              }));
                              setGroupPickerOpen(false);
                            },
                          )
                        }
                      >
                        {group.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {!staffing.groups.length && (
            <p className="staffing-empty">
              {directory.groups.length
                ? tr("No groups added yet.")
                : tr("Create groups and roles in People to start scheduling.")}
            </p>
          )}
          {staffing.groups.map((group) => {
            const roles = directory.roles.filter(
              (r) => r.groupId === group.groupId,
            );
            const slots = staffing.slots.filter(
              (slot) => slot.serviceGroupId === group.id,
            );
            const openSlots = slots.filter(
              (slot) =>
                !directory.users.some((user) => user.id === slot.userId),
            ).length;
            const choice = choices[group.groupId] ?? {
              roleId: roles[0]?.id ?? "",
            };
            const setChoice = (values: Partial<typeof choice>) =>
              setChoices({
                ...choices,
                [group.groupId]: { ...choice, ...values },
              });
            return (
              <details
                key={group.id}
                className="staffing-group"
                open={openGroups[group.groupId] ?? false}
                onToggle={(event) => {
                  const open = event.currentTarget.open;
                  setOpenGroups((current) =>
                    current[group.groupId] === open
                      ? current
                      : { ...current, [group.groupId]: open },
                  );
                }}
              >
                <summary>
                  <span className="staffing-summary-heading">
                    {!plan.isTemplate && (
                      <span className="staffing-group-status">
                        <StaffingIndicator
                          status={staffingStatus(
                            staffing.slots
                              .filter((s) => s.serviceGroupId === group.id)
                              .map((slot) => ({
                                ...slot,
                                userId: directory.users.some(
                                  (u) => u.id === slot.userId,
                                )
                                  ? slot.userId
                                  : null,
                              })),
                          )}
                        />
                      </span>
                    )}
                    {group.name}
                    <small className="staffing-group-count">
                      {openSlots > 0 && !plan.isTemplate
                        ? tr("Open roles: {v0}", { v0: openSlots })
                        : tr("Required roles: {v0}", { v0: slots.length })}
                    </small>
                  </span>
                </summary>
                {slots.map((slot) => {
                  const eligible = directory.users.filter((u) =>
                    directory.members.some(
                      (m) =>
                        m.userId === u.id &&
                        m.groupId === group.groupId &&
                        m.roleIds.includes(slot.roleId) &&
                        !staffing.slots.some(
                          (s) =>
                            s.id !== slot.id &&
                            s.serviceGroupId === group.id &&
                            s.roleId === slot.roleId &&
                            s.userId === u.id,
                        ),
                    ),
                  );
                  const assigned = directory.users.find(
                    (u) => u.id === slot.userId,
                  );
                  return (
                    <div className="staffing-slot" key={slot.id}>
                      <div className="staffing-role-name">
                        {!plan.isTemplate && (
                          <StaffingIndicator
                            status={
                              !slot.userId || !assigned
                                ? "unassigned"
                                : slot.status === "Confirmed"
                                  ? "confirmed"
                                  : slot.status === "Declined"
                                    ? "declined"
                                    : "unconfirmed"
                            }
                          />
                        )}
                        <strong>
                          {roles.find((r) => r.id === slot.roleId)?.name}
                          {staffing.slots.filter(
                            (s) =>
                              s.serviceGroupId === group.id &&
                              s.roleId === slot.roleId,
                          ).length > 1
                            ? ` ${staffing.slots.filter((s) => s.serviceGroupId === group.id && s.roleId === slot.roleId).findIndex((s) => s.id === slot.id) + 1}`
                            : ""}
                        </strong>
                      </div>
                      <>
                        <label className="staffing-person">
                          <span className="sr-only">
                            {tr("Assigned person")}
                          </span>
                          <select
                            disabled={disabled}
                            value={slot.userId ?? ""}
                            onChange={(e) =>
                              void change(`/slots/${slot.id}`, "PUT", {
                                userId: e.target.value || null,
                              })
                            }
                          >
                            <option value="">{tr("Unassigned")}</option>
                            {slot.userId &&
                              !eligible.some((u) => u.id === slot.userId) && (
                                <option value={slot.userId}>
                                  {assigned
                                    ? [assigned.firstName, assigned.lastName]
                                        .filter(Boolean)
                                        .join(" ") || assigned.name
                                    : tr("Unavailable user")}
                                </option>
                              )}
                            {eligible.map((u) => (
                              <option key={u.id} value={u.id}>
                                {[u.firstName, u.lastName]
                                  .filter(Boolean)
                                  .join(" ") || u.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </>

                      {!readOnly && (
                        <button
                          type="button"
                          className="secondary staffing-remove"
                          disabled={busy}
                          title={tr("Remove requirement")}
                          aria-label={tr("Remove requirement")}
                          onClick={() => {
                            if (
                              !slot.userId ||
                              confirm(
                                tr(
                                  "Remove this role requirement and its assignment?",
                                ),
                              )
                            )
                              void change(`/slots/${slot.id}`, "DELETE", {});
                          }}
                        >
                          <AppIcon name="trash" />
                        </button>
                      )}
                    </div>
                  );
                })}
                {!readOnly && (
                  <div className="staffing-group-actions">
                    <form
                      className="staffing-add-role"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void change("/slots", "POST", {
                          groupId: group.groupId,
                          roleId: choice.roleId,
                        });
                      }}
                    >
                      <label>
                        <span className="sr-only">
                          {tr("Add required role")}
                        </span>
                        <select
                          required
                          disabled={busy || !roles.length}
                          value={choice.roleId}
                          onChange={(e) =>
                            setChoice({ roleId: e.target.value })
                          }
                        >
                          {!roles.length && (
                            <option value="">
                              {tr("No roles in this group")}
                            </option>
                          )}
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        className="staffing-action staffing-action-compact"
                        disabled={busy || !choice.roleId}
                        aria-label={tr("Add required role")}
                        title={tr("Add required role")}
                      >
                        <AppIcon name="add" />
                        {tr("Add role")}
                      </button>
                    </form>
                    <button
                      className="secondary staffing-action"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (
                          slots.length &&
                          !confirm(
                            tr(
                              "Remove this group and its role requirements from the service?",
                            ),
                          )
                        )
                          return;
                        void change("/groups", "PUT", {
                          groupIds: groupIds.filter(
                            (id) => id !== group.groupId,
                          ),
                        });
                      }}
                    >
                      {tr("Remove group")}
                    </button>
                  </div>
                )}
              </details>
            );
          })}
        </>
      )}
    </details>
  );
}

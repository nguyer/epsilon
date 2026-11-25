import { useEffect, useState } from "react";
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
  async function change(path: string, method: string, values: object) {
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
      await changed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const disabled = readOnly || busy;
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
          <fieldset disabled={disabled} className="staffing-group-choices">
            <legend>{tr("Groups required for this service")}</legend>
            {directory.groups.map((group) => (
              <label key={group.id}>
                <input
                  type="checkbox"
                  checked={staffing.groups.some((g) => g.groupId === group.id)}
                  onChange={(e) => {
                    const ids = staffing.groups.map((g) => g.groupId);
                    if (
                      !e.target.checked &&
                      staffing.slots.some(
                        (s) =>
                          staffing.groups.find((g) => g.id === s.serviceGroupId)
                            ?.groupId === group.id,
                      ) &&
                      !confirm(
                        tr(
                          "Remove this group and its role requirements from the service?",
                        ),
                      )
                    )
                      return;
                    void change("/groups", "PUT", {
                      groupIds: e.target.checked
                        ? [...ids, group.id]
                        : ids.filter((id) => id !== group.id),
                    });
                  }}
                />
                {group.name}
              </label>
            ))}
            {!directory.groups.length && (
              <p>
                {tr("Create groups and roles in People to start scheduling.")}
              </p>
            )}
          </fieldset>
          {staffing.groups.map((group) => {
            const roles = directory.roles.filter(
              (r) => r.groupId === group.groupId,
            );
            const choice = choices[group.groupId] ?? {
              roleId: roles[0]?.id ?? "",
            };
            const setChoice = (values: Partial<typeof choice>) =>
              setChoices({
                ...choices,
                [group.groupId]: { ...choice, ...values },
              });
            return (
              <details key={group.id} className="staffing-group">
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
                  </span>
                </summary>
                {staffing.slots
                  .filter((s) => s.serviceGroupId === group.id)
                  .map((slot) => {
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
                      {tr("Add required role")}
                      <select
                        required
                        disabled={busy || !roles.length}
                        value={choice.roleId}
                        onChange={(e) => setChoice({ roleId: e.target.value })}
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
                      className="staffing-add-role-button"
                      disabled={busy || !choice.roleId}
                      aria-label={tr("Add required role")}
                      title={tr("Add required role")}
                    >
                      <AppIcon name="add" />
                    </button>
                  </form>
                )}
              </details>
            );
          })}
        </>
      )}
    </details>
  );
}

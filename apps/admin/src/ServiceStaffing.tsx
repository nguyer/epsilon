import {
  projectedStaff,
  useChanges,
  savedChange,
} from "./slides/service-workspace";
import { useOfflineSession } from "./auth";
import { cachedStaff } from "./offline/plans";
import {
  rememberTemplate,
  changeStaffing,
  readDirectory,
  isNewPlan,
} from "./offline/plans";
import { useConfirmation } from "./Confirmation";
import { useEffect, useState } from "react";
import {
  staffingStatus,
  type ServiceDetail,
  type StaffingDetail,
} from "@church/planning-model";
import { api } from "./api";
import { getLanguage, t as tr } from "./i18n";
import { AppIcon } from "./AppIcon";
import { AnimatedDetails } from "./AnimatedDetails";
import { TaggedPicker } from "./TaggedPicker";
import { UserAvatar, useDirectoryPhotos, type AvatarUser } from "./UserAvatar";
import { StaffingIndicator } from "./StaffingIndicator";
import { ActionPopover } from "./SidebarItemMenu";
import "./staffing.css";
export type Directory = {
  groups: { id: string; name: string }[];
  roles: { id: string; groupId: string; name: string }[];
  members: { userId: string; groupId: string; roleIds: string[] }[];
  users: (AvatarUser & { name: string; firstName: string; lastName: string })[];
};

function personOption(
  id: string,
  user: Directory["users"][number] | undefined,
  thumbnail: string | null | undefined,
) {
  return {
    id,
    label: user
      ? [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name
      : tr("Unavailable user"),
    leading: (
      <UserAvatar user={user} thumbnail={thumbnail} directory="scheduling" />
    ),
  };
}
export function ServiceStaffing({
  plan,
  changed,
  account,
  accept,
  readOnly,
}: {
  plan: ServiceDetail;
  account: string;
  accept: (next: ServiceDetail) => void;
  changed: () => Promise<void>;
  readOnly: boolean;
}) {
  const offline = useOfflineSession();
  const confirmAction = useConfirmation();
  const [directory, setDirectory] = useState<Directory | null>(null),
    [baseStaffing, setStaffing] = useState<StaffingDetail | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const staffing = projectedStaff(baseStaffing, plan.id, useChanges());
  const photo = useDirectoryPhotos(
    account,
    directory?.users,
    "scheduling",
    offline,
  );
  const [notice, setNotice] = useState("");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const controller = new AbortController();
    if (offline || isNewPlan(plan)) {
      setStaffing(null);
      void Promise.all([
        readDirectory(account),
        isNewPlan(plan)
          ? plan.creation.staffing
          : cachedStaff(account, plan.id),
      ])
        .then(([people, staff]) => {
          if (!controller.signal.aborted) {
            setDirectory(people ?? null);
            setStaffing(staff ? { ...staff, notifications: undefined } : null);
          }
        })
        .catch((e) => setError(e.message));
      return () => controller.abort();
    }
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
          void rememberTemplate(account, people, plan, current).catch(() => {});
          setDirectory(people);
          setStaffing(current);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [plan, account, offline]);
  async function change(
    path: string,
    method: string,
    values: object,
    onSaved?: () => void,
  ) {
    if (!staffing) return;
    function publishSlot() {
      if (
        method === "PUT" &&
        path.startsWith("/slots/") &&
        "userId" in values &&
        (values.userId === null || typeof values.userId === "string")
      )
        savedChange(
          account,
          plan.id,
          {
            kind: "assignment",
            slot: path.split("/")[2],
            user: values.userId,
          },
          {
            kind: "assignment",
            slot: path.split("/")[2],
            user:
              staffing?.slots.find((s) => s.id === path.split("/")[2])
                ?.userId ?? null,
          },
        );
    }
    setBusy(true);
    setError("");
    try {
      if (offline || isNewPlan(plan)) {
        const next = await changeStaffing(account, plan, path, method, values);

        accept(next);
        publishSlot();
        onSaved?.();
        return;
      }
      setStaffing(
        await api<StaffingDetail>(
          `/services/${plan.id}/staffing` + path,
          method,
          { revision: staffing.revision, ...values },
        ),
      );
      publishSlot();
      onSaved?.();
      await changed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const notifications = staffing?.notifications;
  const invitations = notifications?.invitations ?? 0;
  const reminders = notifications?.reminders ?? 0;
  async function sendNotifications() {
    if (!staffing || (!invitations && !reminders)) return;
    const invitationCount =
      invitations === 1
        ? tr("1 invitation")
        : tr("{v0} invitations", { v0: invitations });
    const reminderCount =
      reminders === 1
        ? tr("1 reminder")
        : tr("{v0} reminders", { v0: reminders });
    const summary = new Intl.ListFormat(getLanguage()).format([
      ...(invitations ? [invitationCount] : []),
      ...(reminders ? [reminderCount] : []),
    ]);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!(await confirmAction(tr("Send {v0}?", { v0: summary })))) return;
      const result = await api<{ queued: number; staffing: StaffingDetail }>(
        `/services/${plan.id}/staffing/invitations`,
        "POST",
        { revision: staffing.revision },
      );
      setStaffing(result.staffing);
      setNotice(
        result.queued === 1
          ? tr("Notification queued for 1 person.")
          : tr("Notifications queued for {v0} people.", { v0: result.queued }),
      );
      await changed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const disabled = readOnly || busy;
  const { compare } = new Intl.Collator(getLanguage(), {
    sensitivity: "base",
    numeric: true,
  });
  const byName = (a: { name: string }, b: { name: string }) =>
    compare(a.name, b.name);
  const groupIds = staffing?.groups.map((group) => group.groupId) ?? [];
  const availableGroups =
    directory?.groups
      .filter((group) => !groupIds.includes(group.id))
      .sort(byName) ?? [];
  return (
    <AnimatedDetails
      className="plan-settings service-staffing"
      heading={
        <>
          <span className="staffing-summary-heading">
            {tr("People and roles")}
          </span>
          <StaffingIndicator status={plan.staffingStatus} />
        </>
      }
    >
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
      {(offline || isNewPlan(plan)) && (!directory || !staffing) && (
        <p>
          {tr("Open Plans online to save groups and roles on this device.")}
        </p>
      )}
      {directory && staffing && (
        <>
          {!staffing.groups.length && (
            <p className="staffing-empty">
              {directory.groups.length
                ? tr("No groups added yet.")
                : tr("Create groups and roles in People to start scheduling.")}
            </p>
          )}
          {[...staffing.groups].sort(byName).map((group) => {
            const roles = directory.roles
              .filter((r) => r.groupId === group.groupId)
              .sort(byName);
            const roleNames = new Map(
              roles.map((role) => [role.id, role.name]),
            );
            const slots = staffing.slots
              .filter((slot) => slot.serviceGroupId === group.id)
              .sort((a, b) =>
                compare(
                  roleNames.get(a.roleId) ?? "",
                  roleNames.get(b.roleId) ?? "",
                ),
              );
            const openSlots = slots.filter(
              (slot) =>
                !directory.users.some((user) => user.id === slot.userId),
            ).length;
            return (
              <AnimatedDetails
                key={group.id}
                className={
                  readOnly
                    ? "staffing-group"
                    : "staffing-group staffing-group-editable"
                }
                open={openGroups[group.groupId] ?? false}
                onOpenChange={(open) =>
                  setOpenGroups((current) => ({
                    ...current,
                    [group.groupId]: open,
                  }))
                }
                headingActions={
                  !readOnly && (
                    <div className="staffing-group-menu">
                      <ActionPopover
                        label={tr("Actions for {v0}", { v0: group.name })}
                        icon="more"
                        className="plan-more"
                        disabled={busy}
                        actions={[
                          {
                            id: "remove-group",
                            label: tr("Remove group"),
                            icon: "trash",
                            choose: async () => {
                              if (
                                slots.length &&
                                !(await confirmAction(
                                  tr(
                                    "Remove this group and its role requirements from the service?",
                                  ),
                                ))
                              )
                                return;
                              void change("/groups", "PUT", {
                                groupIds: groupIds.filter(
                                  (id) => id !== group.groupId,
                                ),
                              });
                            },
                          },
                        ]}
                      />
                    </div>
                  )
                }
                heading={
                  <>
                    <span className="staffing-summary-heading">
                      {group.name}
                      <small className="staffing-group-count">
                        {openSlots > 0 && !plan.isTemplate
                          ? tr("Open roles: {v0}", { v0: openSlots })
                          : tr("Required roles: {v0}", { v0: slots.length })}
                      </small>
                    </span>
                    {!plan.isTemplate && (
                      <StaffingIndicator
                        status={staffingStatus(
                          slots.map((slot) => ({
                            ...slot,
                            userId: directory.users.some(
                              (u) => u.id === slot.userId,
                            )
                              ? slot.userId
                              : null,
                          })),
                        )}
                      />
                    )}
                  </>
                }
              >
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
                  const statusId = plan.isTemplate
                    ? undefined
                    : "staffing-slot-status-" + slot.id;
                  return (
                    <div className="staffing-slot" key={slot.id}>
                      <div className="staffing-role-name">
                        <strong>
                          {roleNames.get(slot.roleId)}
                          {staffing.slots.filter(
                            (s) =>
                              s.serviceGroupId === group.id &&
                              s.roleId === slot.roleId,
                          ).length > 1
                            ? ` ${staffing.slots.filter((s) => s.serviceGroupId === group.id && s.roleId === slot.roleId).findIndex((s) => s.id === slot.id) + 1}`
                            : ""}
                        </strong>
                      </div>
                      <div className="staffing-person">
                        <TaggedPicker
                          label={tr("Assigned person")}
                          placeholder={tr("Unassigned")}
                          hideLabel
                          describedBy={statusId}
                          disabled={disabled}
                          value={slot.userId ?? ""}
                          onChoose={(userId) =>
                            void change("/slots/" + slot.id, "PUT", {
                              userId: userId || null,
                            })
                          }
                          options={[
                            { id: "", label: tr("Unassigned") },
                            ...(slot.userId &&
                            !eligible.some((u) => u.id === slot.userId)
                              ? [
                                  personOption(
                                    slot.userId,
                                    assigned,
                                    photo(assigned),
                                  ),
                                ]
                              : []),
                            ...eligible.map((user) =>
                              personOption(user.id, user, photo(user)),
                            ),
                          ]}
                        />
                        {statusId && (
                          <StaffingIndicator
                            id={statusId}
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
                      </div>

                      {!readOnly && (
                        <button
                          type="button"
                          className="secondary staffing-remove"
                          disabled={busy}
                          title={tr("Remove requirement")}
                          aria-label={tr("Remove requirement")}
                          onClick={async () => {
                            if (
                              !slot.userId ||
                              (await confirmAction(
                                tr(
                                  "Remove this role requirement and its assignment?",
                                ),
                              ))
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
                {(!readOnly || !slots.length) && (
                  <div className="staffing-group-actions">
                    {!slots.length && (
                      <p className="staffing-empty-roles">
                        {!readOnly && roles.length
                          ? tr(
                              "No roles currently required. Click the + button to add a role.",
                            )
                          : tr("No roles currently required.")}
                      </p>
                    )}
                    {!readOnly && (
                      <ActionPopover
                        label={
                          roles.length
                            ? tr("Add required role")
                            : tr("No roles in this group")
                        }
                        icon="add"
                        className="staffing-action staffing-role-add"
                        primary
                        disabled={busy || !roles.length}
                        actions={roles.map((role) => ({
                          id: role.id,
                          label: role.name,
                          icon: "user",
                          choose: () =>
                            void change("/slots", "POST", {
                              groupId: group.groupId,
                              roleId: role.id,
                            }),
                        }))}
                      />
                    )}
                  </div>
                )}
              </AnimatedDetails>
            );
          })}
          {!readOnly &&
            (availableGroups.length > 0 ||
              (!!notifications &&
                !!(invitations || reminders || notifications.unavailable))) && (
              <div className="staffing-toolbar">
                {availableGroups.length > 0 && (
                  <ActionPopover
                    label={tr("Add group")}
                    text={tr("Group")}
                    icon="add"
                    className="staffing-action"
                    primary
                    align="start"
                    disabled={busy}
                    actions={availableGroups.map((group) => ({
                      id: group.id,
                      label: group.name,
                      icon: "group",
                      choose: () =>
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
                          },
                        ),
                    }))}
                  />
                )}
                {notifications &&
                  !!(invitations || reminders || notifications.unavailable) && (
                    <button
                      type="button"
                      className="secondary staffing-action"
                      disabled={busy || (!invitations && !reminders)}
                      onClick={() => void sendNotifications()}
                    >
                      <AppIcon name="bell" />
                      {tr(
                        invitations && reminders
                          ? "Send invitations and reminders"
                          : reminders
                            ? "Send reminders"
                            : "Send invitations",
                      )}
                    </button>
                  )}
              </div>
            )}
          {!readOnly && !!notifications?.unavailable && (
            <p className="staffing-empty">
              {notifications.unavailable === 1
                ? tr("1 person has no device enabled for notifications.")
                : tr("{v0} people have no devices enabled for notifications.", {
                    v0: notifications.unavailable,
                  })}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </AnimatedDetails>
  );
}

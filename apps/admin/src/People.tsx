import { useOfflineSession } from "./auth";
import { peopleRequest, rememberCatalog } from "./offline/catalog";
import { AppSyncMenu } from "./DownloadMenu";
import { useConfirmation } from "./Confirmation";
import { t as tr } from "./i18n";
import { UserAvatar, useDirectoryPhotos } from "./UserAvatar";
import { WorkspaceSidebar } from "./WorkspaceNavigation";
import {
  matchesWorkspaceName,
  useWorkspaceSort,
  WorkspaceBack,
  WorkspaceList,
  WorkspaceRecordLink,
  WorkspaceTable,
} from "./WorkspaceTable";
import { AppBrand, AccountToolbar } from "./AppHeader";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useCurrentUser } from "./auth";
import { canAccess } from "./access";
import { apps, openAppRoute, writeRoute, type AppLeaveGuard } from "./routes";
import { AppIcon } from "./AppIcon";
import { ActionPopover } from "./SidebarItemMenu";
import "./people.css";
type User = {
  id: string;
  name: string;
  firstName: string;
  lastName: string;
  userType: "User" | "Admin";
  appAccess: string[];
  enabled: boolean;
  photoVersion?: string | null;
};
type Group = { id: string; name: string };
type Role = Group & { groupId: string };
type Membership = { groupId: string; userId: string; roleIds: string[] };
export type Data = {
  users: User[];
  groups: Group[];
  roles: Role[];
  members: Membership[];
};
async function onlineRequest(path: string, method = "GET", body?: unknown) {
  const res = await fetch("/api/people" + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await res.json();
  if (!res.ok) throw new Error(d.message ?? tr("Could not save changes."));
  return d;
}
const groupsRoute = "/people?tab=groups";
const displayName = (user: User) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name;
const userRoute = (id: string) => "/people?user=" + id;
const groupRoute = (id: string) => groupsRoute + "&group=" + id;

const newUser: User = {
  id: "",
  name: "",
  firstName: "",
  lastName: "",
  userType: "User",
  appAccess: [],
  enabled: true,
};

const sameChoices = (a: string[], b: string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

export function People({
  route,
  editor,
}: {
  route: string;
  editor?: RefObject<AppLeaveGuard | null>;
}) {
  const confirmAction = useConfirmation();
  const skipUnload = useRef(false);
  const params = new URL(route, location.origin).searchParams;
  const tab = params.get("tab") === "groups" ? "groups" : "users";
  const selected = params.get("user");
  const selectedGroup = params.get("group");
  const offline = useOfflineSession();
  const creating = params.get("new") === "1" && (!offline || tab === "groups");
  const current = useCurrentUser(),
    [data, setData] = useState<Data | null>(null),
    [draft, setDraft] = useState<User | null>(null),
    [pw, setPw] = useState(""),
    [forcePassword, setForcePassword] = useState(false),
    [members, setMembers] = useState<Membership[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [groupName, setGroupName] = useState("");
  const userNameFilter = useState("");
  const groupNameFilter = useState("");
  const nameFilter = tab === "users" ? userNameFilter : groupNameFilter;
  const userSort = useWorkspaceSort<"name" | "username" | "type" | "enabled">(
    "name",
  );
  const groupSort = useWorkspaceSort<"name" | "roles">("name");
  const roleCounts = new Map<string, number>();
  for (const { groupId } of data?.roles ?? []) {
    roleCounts.set(groupId, (roleCounts.get(groupId) ?? 0) + 1);
  }
  const users =
    tab === "users"
      ? userSort.rows(
          (data?.users ?? []).filter((user) =>
            matchesWorkspaceName(displayName(user), nameFilter[0]),
          ),
          (user, key) =>
            ({
              name: displayName(user),
              username: user.name,
              type: tr(user.userType),
              enabled: Number(!user.enabled),
            })[key],
        )
      : [];
  const groups =
    tab === "groups"
      ? groupSort.rows(
          (data?.groups ?? []).filter((group) =>
            matchesWorkspaceName(group.name, nameFilter[0]),
          ),
          (group, key) =>
            key === "name" ? group.name : (roleCounts.get(group.id) ?? 0),
        )
      : [];
  const showingDetail =
    creating || Boolean(tab === "users" ? selected : selectedGroup);
  const protectedAccount =
    offline || (current?.userType !== "Admin" && draft?.userType === "Admin");
  const canManagePeople = canAccess(current, "people");
  const actorId = current?.id;
  const photo = useDirectoryPhotos(
    actorId ?? "",
    data?.users,
    "people",
    offline,
  );
  const savedUser = data?.users.find(({ id }) => id === selected);
  const savedMembers =
    data?.members.filter(({ userId }) => userId === selected) ?? [];
  const editingUser = tab === "users" && showingDetail;
  const dirty =
    editingUser &&
    !!draft &&
    (() => {
      const saved = savedUser ?? newUser;
      return (
        draft.name !== saved.name ||
        draft.firstName !== saved.firstName ||
        draft.lastName !== saved.lastName ||
        draft.userType !== saved.userType ||
        !sameChoices(draft.appAccess, saved.appAccess) ||
        draft.enabled !== saved.enabled ||
        !!pw ||
        members.length !== savedMembers.length ||
        members.some(({ groupId, roleIds }) => {
          const existing = savedMembers.find(
            (entry) => entry.groupId === groupId,
          );
          return !existing || !sameChoices(roleIds, existing.roleIds);
        })
      );
    })();

  async function beforeLeave() {
    if (busy && editingUser) return false;
    return (
      !dirty ||
      confirmAction(tr("Discard unsaved changes and leave this page?"))
    );
  }
  useImperativeHandle(editor, () => ({
    hasChanges: () => dirty || (busy && editingUser),
    beforeLeave,
  }));
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => {
      if (skipUnload.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [dirty]);

  async function request(path: string, method = "GET", body?: unknown) {
    if (offline) return peopleRequest(current!.id, path, method, body);
    const result = await onlineRequest(path, method, body);
    if (!path && current)
      return rememberCatalog(current.id, "people", result).catch(() => result);
    return result;
  }
  async function load() {
    setData(await request(""));
  }
  useEffect(() => {
    if (canManagePeople) void load().catch((e) => setError(e.message));
  }, [canManagePeople, actorId, offline]);
  useEffect(() => {
    if (route === location.pathname + location.search) writeRoute(route);
  }, [route]);
  useEffect(() => {
    setError("");
    setGroupName("");
  }, [tab, selected, selectedGroup, creating]);
  useLayoutEffect(() => {
    if (tab !== "users") return;
    const user = data?.users.find((u) => u.id === selected);
    setDraft(
      user
        ? { ...user, appAccess: [...user.appAccess] }
        : creating
          ? newUser
          : null,
    );
    setPw("");
    setForcePassword(creating);
    setMembers(
      user && data
        ? data.members
            .filter((m) => m.userId === user.id)
            .map((m) => ({ ...m, roleIds: [...m.roleIds] }))
        : [],
    );
  }, [data, tab, selected, creating]);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function deleteUser(user: User) {
    if (!user.id || current?.userType !== "Admin" || user.id === current.id)
      return;
    if (
      !(await confirmAction(
        tr("Delete the account for {v0}?", { v0: displayName(user) }),
      ))
    )
      return;
    await run(async () => {
      await request("/users/" + user.id, "DELETE");
      setData(
        (previous) =>
          previous && {
            ...previous,
            users: previous.users.filter(({ id }) => id !== user.id),
            members: previous.members.filter(
              ({ userId }) => userId !== user.id,
            ),
          },
      );
      openAppRoute("/people", "replace");
    });
  }
  return (
    <div className="people-shell">
      <header>
        <AppBrand app="people" />
        <AccountToolbar beforeLeave={beforeLeave}>
          <AppSyncMenu />
        </AccountToolbar>
      </header>
      <main className="people-page">
        {!canManagePeople ? (
          <p>{tr("Ask an Admin to manage accounts and group assignments.")}</p>
        ) : (
          <>
            <div className="people-layout">
              <WorkspaceSidebar
                label={tr("People sections")}
                items={[
                  {
                    id: "users",
                    label: tr("Users"),
                    href: "/people",
                    icon: "user",
                  },
                  {
                    id: "groups",
                    label: tr("Groups"),
                    href: groupsRoute,
                    icon: "group",
                  },
                ]}
                active={tab}
                disabled={busy}
                beforeNavigate={beforeLeave}
              />
              <div className="workspace-panel">
                {error && (
                  <p role="alert" className="error">
                    {error}
                  </p>
                )}
                {!data ? (
                  !error && <p className="people-empty">{tr("Loading…")}</p>
                ) : !showingDetail ? (
                  <WorkspaceList
                    label={tr(tab === "users" ? "Users" : "Groups")}
                    nameFilter={nameFilter}
                    busy={busy}
                    add={
                      tab === "users"
                        ? offline
                          ? undefined
                          : { label: tr("Add user"), href: "/people?new=1" }
                        : {
                            label: tr("Add group"),
                            href: groupsRoute + "&new=1",
                          }
                    }
                  >
                    {tab === "users" ? (
                      <WorkspaceTable
                        className="people-users-table"
                        label={tr("Users")}
                        headings={[
                          userSort.heading("name", tr("Name")),
                          userSort.heading("username", tr("Username")),
                          userSort.heading("type", tr("User Type")),
                          userSort.heading("enabled", tr("Enabled")),
                        ]}
                        empty={
                          !users.length
                            ? tr(
                                nameFilter[0].trim()
                                  ? "No matching names."
                                  : "No users.",
                              )
                            : undefined
                        }
                      >
                        {users.map((user) => (
                          <tr key={user.id}>
                            <td>
                              <WorkspaceRecordLink href={userRoute(user.id)}>
                                <UserAvatar
                                  user={user}
                                  thumbnail={photo(user)}
                                />
                                {displayName(user)}
                              </WorkspaceRecordLink>
                            </td>
                            <td>{user.name}</td>
                            <td>{tr(user.userType)}</td>
                            <td>
                              <span
                                className="people-user-enabled"
                                data-enabled={user.enabled}
                                role="img"
                                aria-label={tr(
                                  user.enabled ? "Enabled" : "Disabled",
                                )}
                              />
                            </td>
                          </tr>
                        ))}
                      </WorkspaceTable>
                    ) : (
                      <WorkspaceTable
                        label={tr("Groups")}
                        headings={[
                          groupSort.heading("name", tr("Name")),
                          groupSort.heading("roles", tr("Roles")),
                        ]}
                        empty={
                          !groups.length
                            ? tr(
                                nameFilter[0].trim()
                                  ? "No matching names."
                                  : "No groups.",
                              )
                            : undefined
                        }
                      >
                        {groups.map((group) => (
                          <tr key={group.id}>
                            <td>
                              <WorkspaceRecordLink
                                href={groupRoute(group.id)}
                                icon="group"
                              >
                                {group.name}
                              </WorkspaceRecordLink>
                            </td>
                            <td>{roleCounts.get(group.id) ?? 0}</td>
                          </tr>
                        ))}
                      </WorkspaceTable>
                    )}
                  </WorkspaceList>
                ) : tab === "users" ? (
                  draft && draft.id === (creating ? "" : selected) ? (
                    <form
                      className="people-detail"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(async () => {
                          const { id, photoVersion, ...values } = draft;
                          if (protectedAccount) {
                            await request(
                              `/users/${id}/memberships`,
                              "PUT",
                              members.map(({ groupId, roleIds }) => ({
                                groupId,
                                roleIds,
                              })),
                            );
                            await load();
                            return;
                          }
                          const saved = await request(
                            id ? `/users/${id}` : "/users",
                            id ? "PUT" : "POST",
                            {
                              ...values,
                              ...(pw
                                ? {
                                    password: pw,
                                    mustChangePassword:
                                      forcePassword && id !== current?.id,
                                  }
                                : {}),
                              memberships: members.map(
                                ({ groupId, roleIds }) => ({
                                  groupId,
                                  roleIds,
                                }),
                              ),
                            },
                          );
                          if (saved.id === current?.id) {
                            writeRoute(userRoute(saved.id));
                            skipUnload.current = true;
                            location.reload();
                            return;
                          }
                          await load();
                          if (!id) openAppRoute(userRoute(saved.id), "replace");
                        });
                      }}
                    >
                      <WorkspaceBack
                        label={tr("Users")}
                        href="/people"
                        beforeNavigate={beforeLeave}
                      />
                      <div className="people-detail-heading">
                        <div className="people-user-heading">
                          <UserAvatar user={draft} thumbnail={photo(draft)} />
                          <h2>
                            {draft.id
                              ? [draft.firstName, draft.lastName]
                                  .filter(Boolean)
                                  .join(" ") || draft.name
                              : tr("New user")}
                          </h2>{" "}
                        </div>
                        <div className="people-user-actions">
                          <label className="people-enabled">
                            {tr("Enabled")}
                            <input
                              type="checkbox"
                              disabled={busy || protectedAccount}
                              checked={draft.enabled}
                              onChange={(event) =>
                                setDraft({
                                  ...draft,
                                  enabled: event.target.checked,
                                })
                              }
                            />
                          </label>
                          <button type="submit" disabled={busy}>
                            <AppIcon name="save" />
                            {tr("Save")}
                          </button>
                          {!offline &&
                            current?.userType === "Admin" &&
                            draft.id && (
                              <ActionPopover
                                icon="more"
                                label={tr("User options")}
                                className="people-user-more"
                                disabled={busy}
                                actions={[
                                  {
                                    id: "delete",
                                    label: tr("Delete"),
                                    icon: "trash",
                                    disabled: draft.id === current.id,
                                    choose: () => void deleteUser(draft),
                                  },
                                ]}
                              />
                            )}
                        </div>
                      </div>
                      <fieldset disabled={busy}>
                        <fieldset disabled={protectedAccount}>
                          <div className="people-name-fields">
                            <label>
                              {tr("First name")}
                              <input
                                autoComplete="given-name"
                                maxLength={100}
                                value={draft.firstName}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    firstName: e.target.value,
                                  })
                                }
                              />
                            </label>
                            <label>
                              {tr("Last name")}
                              <input
                                autoComplete="family-name"
                                maxLength={100}
                                value={draft.lastName}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    lastName: e.target.value,
                                  })
                                }
                              />
                            </label>
                          </div>
                          <label>
                            {tr("Username")}
                            <input
                              required
                              pattern="[a-z0-9_-]{3,40}"
                              value={draft.name}
                              onChange={(e) =>
                                setDraft({ ...draft, name: e.target.value })
                              }
                            />
                          </label>
                          <label>
                            {tr("User Type")}
                            <select
                              disabled={current?.userType !== "Admin"}
                              value={draft.userType}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  userType: e.target.value as User["userType"],
                                })
                              }
                            >
                              <option value="User">{tr("User")}</option>
                              <option value="Admin">{tr("Admin")}</option>
                            </select>
                          </label>
                          <label>
                            {draft.id
                              ? tr("New password (leave blank to keep)")
                              : tr("Password")}
                            <input
                              type="password"
                              autoComplete="new-password"
                              maxLength={200}
                              required={!draft.id}
                              value={pw}
                              onChange={(e) => setPw(e.target.value)}
                            />
                          </label>
                          <label>
                            <input
                              type="checkbox"
                              data-square-checkbox
                              checked={forcePassword}
                              disabled={!pw || draft.id === current?.id}
                              onChange={(event) =>
                                setForcePassword(event.target.checked)
                              }
                            />
                            {tr("Require a password change at next sign-in")}
                          </label>
                          <h3>{tr("App access")}</h3>
                          {draft.userType === "Admin" ? (
                            <p>
                              {tr(
                                "Admins have access to every app and System settings.",
                              )}
                            </p>
                          ) : (
                            <div className="people-access-panel">
                              <table
                                className="people-access-table people-app-access-table"
                                aria-label={tr("App access")}
                              >
                                <thead>
                                  <tr>
                                    <th scope="col">{tr("App")}</th>
                                    <th scope="col">{tr("Access")}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {apps.map((app) => {
                                    const key = app.path.slice(1);
                                    return (
                                      <PeopleSwitchRow
                                        key={key}
                                        heading={
                                          <>
                                            <AppIcon name={app.icon} />
                                            {app.name}
                                          </>
                                        }
                                        checked={draft.appAccess.includes(key)}
                                        change={(checked) =>
                                          setDraft({
                                            ...draft,
                                            appAccess: checked
                                              ? [...draft.appAccess, key]
                                              : draft.appAccess.filter(
                                                  (app) => app !== key,
                                                ),
                                          })
                                        }
                                      />
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </fieldset>
                        <h3>{tr("Groups and roles")}</h3>
                        {data.groups.length ? (
                          <div
                            className="people-access-panel people-memberships"
                            role="region"
                            aria-label={tr("Group assignments")}
                            tabIndex={0}
                          >
                            <table
                              className="people-access-table people-group-access-table"
                              aria-label={tr("Groups and roles")}
                            >
                              <thead>
                                <tr>
                                  <th scope="col">{tr("Group")}</th>
                                  <th scope="col">{tr("Role")}</th>
                                  <th scope="col" aria-label={tr("Assigned")} />
                                </tr>
                              </thead>
                              {data.groups.map((group) => {
                                const member = members.find(
                                  ({ groupId }) => groupId === group.id,
                                );
                                return (
                                  <PeopleGroupRows
                                    key={group.id}
                                    expanded={!!member}
                                    groupRow={
                                      <PeopleSwitchRow
                                        assignment="group"
                                        heading={group.name}
                                        checked={!!member}
                                        change={(checked) =>
                                          setMembers(
                                            checked
                                              ? [
                                                  ...members,
                                                  {
                                                    groupId: group.id,
                                                    userId: draft.id,
                                                    roleIds: [],
                                                  },
                                                ]
                                              : members.filter(
                                                  ({ groupId }) =>
                                                    groupId !== group.id,
                                                ),
                                          )
                                        }
                                      />
                                    }
                                    renderRoles={(expanded) =>
                                      data.roles
                                        .filter(
                                          ({ groupId }) => groupId === group.id,
                                        )
                                        .map((role) => (
                                          <PeopleSwitchRow
                                            key={role.id}
                                            assignment="role"
                                            expanded={expanded}
                                            heading={role.name}
                                            checked={
                                              member?.roleIds.includes(
                                                role.id,
                                              ) ?? false
                                            }
                                            change={(checked) =>
                                              setMembers(
                                                members.map((entry) =>
                                                  entry.groupId !== group.id
                                                    ? entry
                                                    : {
                                                        ...entry,
                                                        roleIds: checked
                                                          ? [
                                                              ...entry.roleIds,
                                                              role.id,
                                                            ]
                                                          : entry.roleIds.filter(
                                                              (id) =>
                                                                id !== role.id,
                                                            ),
                                                      },
                                                ),
                                              )
                                            }
                                          />
                                        ))
                                    }
                                  />
                                );
                              })}
                            </table>
                          </div>
                        ) : (
                          <p>
                            {tr("Create a group in Groups to assign people.")}
                          </p>
                        )}
                      </fieldset>
                    </form>
                  ) : selected &&
                    !data.users.some((user) => user.id === selected) ? (
                    <div className="people-detail">
                      <WorkspaceBack label={tr("Users")} href="/people" />
                      <p>{tr("No record found.")}</p>
                    </div>
                  ) : null
                ) : creating ? (
                  <form
                    className="people-detail"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        const g = await request("/groups", "POST", {
                          name: groupName,
                        });
                        await load();
                        openAppRoute(groupRoute(g.id), "replace");
                      });
                    }}
                  >
                    <WorkspaceBack label={tr("Groups")} href={groupsRoute} />
                    <h2>{tr("New group")}</h2>
                    <label>
                      {tr("Group name")}
                      <input
                        required
                        maxLength={100}
                        value={groupName}
                        onChange={(e) => setGroupName(e.target.value)}
                      />
                    </label>
                    <button disabled={busy}>{tr("Create group")}</button>
                  </form>
                ) : data.groups.some((g) => g.id === selectedGroup) ? (
                  <GroupEditor
                    request={request}
                    offline={offline}
                    key={selectedGroup}
                    group={data.groups.find((g) => g.id === selectedGroup)!}
                    roles={data.roles.filter(
                      (r) => r.groupId === selectedGroup,
                    )}
                    busy={busy}
                    save={(work) =>
                      void run(async () => {
                        await work();
                        await load();
                      })
                    }
                  />
                ) : (
                  <div className="people-detail">
                    <WorkspaceBack label={tr("Groups")} href={groupsRoute} />
                    <p>{tr("No record found.")}</p>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
function PeopleGroupRows({
  expanded,
  groupRow,
  renderRoles,
}: {
  expanded: boolean;
  groupRow: ReactNode;
  renderRoles: (expanded: boolean) => ReactNode;
}) {
  const section = useRef<HTMLTableSectionElement>(null);
  const [retained, setRetained] = useState(expanded);
  if (expanded && !retained) setRetained(true);

  useLayoutEffect(() => {
    if (expanded || !retained) return;
    const animations =
      section.current?.querySelector(".people-role-reveal")?.getAnimations() ??
      [];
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
  }, [expanded, retained]);

  return (
    <tbody ref={section}>
      {groupRow}
      {(expanded || retained) && renderRoles(expanded)}
    </tbody>
  );
}

function PeopleSwitchRow({
  heading,
  checked,
  change,
  assignment,
  expanded = true,
}: {
  heading: ReactNode;
  checked: boolean;
  change: (checked: boolean) => void;
  assignment?: "group" | "role";
  expanded?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const isRole = assignment === "role";
  const reveal = (content: ReactNode) =>
    isRole ? (
      <div className="people-role-reveal">
        <div>
          <div className="people-role-content">{content}</div>
        </div>
      </div>
    ) : (
      content
    );
  return (
    <tr
      className={isRole ? "people-role-row" : undefined}
      data-expanded={isRole ? expanded : undefined}
      inert={!expanded}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          !event.target.closest("label, input")
        )
          input.current?.click();
      }}
    >
      {isRole && <td />}
      <th scope="row">{reveal(<label htmlFor={id}>{heading}</label>)}</th>
      {assignment === "group" && <td />}
      <td>
        {reveal(
          <input
            id={id}
            ref={input}
            type="checkbox"
            disabled={!expanded}
            checked={checked}
            onChange={(event) => change(event.target.checked)}
          />,
        )}
      </td>
    </tr>
  );
}

function GroupEditor({
  request,
  offline,
  group,
  roles,
  busy,
  save,
}: {
  request: typeof onlineRequest;
  offline: boolean;
  group: Group;
  roles: Role[];
  busy: boolean;
  save: (work: () => Promise<void>) => void;
}) {
  const confirmAction = useConfirmation();
  const [name, setName] = useState(group.name),
    [role, setRole] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(
    null,
  );
  return (
    <section className="people-detail people-group">
      <WorkspaceBack label={tr("Groups")} href={groupsRoute} />
      <h2>{group.name}</h2>
      <form
        className="people-inline"
        onSubmit={(e) => {
          e.preventDefault();
          save(async () => {
            await request(`/groups/${group.id}`, "PUT", { name });
          });
        }}
      >
        <label>
          {tr("Group name")}
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button disabled={busy}>{tr("Rename")}</button>
      </form>
      <h3>{tr("Roles")}</h3>
      {roles.map((r) =>
        renaming?.id === r.id ? (
          <form
            className="people-inline people-role-row-actions"
            key={r.id}
            onSubmit={(event) => {
              event.preventDefault();
              save(async () => {
                await request(`/roles/${r.id}`, "PUT", { name: renaming.name });
                setRenaming(null);
              });
            }}
          >
            <input
              aria-label={tr("Role name")}
              required
              autoFocus
              maxLength={100}
              value={renaming.name}
              onChange={(event) =>
                setRenaming({ id: r.id, name: event.target.value })
              }
              onKeyDown={(event) => {
                if (event.key === "Escape" && !busy) {
                  event.preventDefault();
                  setRenaming(null);
                }
              }}
              disabled={busy}
            />
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setRenaming(null)}
            >
              {tr("Cancel")}
            </button>
            <button
              type="submit"
              disabled={
                busy || !renaming.name.trim() || renaming.name.trim() === r.name
              }
            >
              {tr("Save")}
            </button>
          </form>
        ) : (
          <div className="people-inline people-role-row-actions" key={r.id}>
            <span>{r.name}</span>
            <button
              type="button"
              className="secondary people-role-button"
              disabled={busy}
              aria-label={tr("Rename {v0}", { v0: r.name })}
              title={tr("Rename {v0}", { v0: r.name })}
              onClick={() => setRenaming({ id: r.id, name: r.name })}
            >
              <AppIcon name="edit" />
            </button>
            <button
              type="button"
              className="secondary people-role-button"
              disabled={busy || offline}
              title={tr("Remove {v0}", { v0: r.name })}
              aria-label={tr("Remove {v0}", { v0: r.name })}
              onClick={async () => {
                if (
                  await confirmAction(
                    tr("Remove {v0} from this group and its members?", {
                      v0: r.name,
                    }),
                  )
                )
                  save(async () => {
                    await request(`/roles/${r.id}`, "DELETE");
                  });
              }}
            >
              <AppIcon name="close" />
            </button>
          </div>
        ),
      )}
      <form
        className="people-inline"
        onSubmit={(e) => {
          e.preventDefault();
          save(async () => {
            await request(`/groups/${group.id}/roles`, "POST", { name: role });
            setRole("");
          });
        }}
      >
        <label>
          {tr("New role")}
          <input
            required
            maxLength={100}
            value={role}
            onChange={(e) => setRole(e.target.value)}
          />
        </label>
        <button disabled={busy}>{tr("Add role")}</button>
      </form>
      <button
        className="secondary"
        disabled={busy || offline}
        onClick={async () => {
          if (
            await confirmAction(
              tr("Delete {v0} and its group assignments?", { v0: group.name }),
            )
          )
            save(async () => {
              await request(`/groups/${group.id}`, "DELETE");
            });
        }}
      >
        {tr("Delete group")}
      </button>
    </section>
  );
}

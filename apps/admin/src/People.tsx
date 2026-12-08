import { useConfirmation } from "./Confirmation";
import { t as tr } from "./i18n";
import { UserAvatar } from "./UserAvatar";
import { WorkspaceSidebar } from "./WorkspaceNavigation";
import {
  WorkspaceBack,
  WorkspaceList,
  WorkspaceRecordLink,
  WorkspaceTable,
} from "./WorkspaceTable";
import { AppBrand, AccountToolbar } from "./AppHeader";
import { useEffect, useLayoutEffect, useState } from "react";
import { useCurrentUser } from "./auth";
import { canAccess } from "./access";
import { apps, openAppRoute, writeRoute } from "./routes";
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
type Data = {
  users: User[];
  groups: Group[];
  roles: Role[];
  members: Membership[];
};
async function request(path: string, method = "GET", body?: unknown) {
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

export function People({ route }: { route: string }) {
  const params = new URL(route, location.origin).searchParams;
  const tab = params.get("tab") === "groups" ? "groups" : "users";
  const selected = params.get("user");
  const selectedGroup = params.get("group");
  const creating = params.get("new") === "1";
  const current = useCurrentUser(),
    [data, setData] = useState<Data | null>(null),
    [draft, setDraft] = useState<User | null>(null),
    [pw, setPw] = useState(""),
    [forcePassword, setForcePassword] = useState(false),
    [members, setMembers] = useState<Membership[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [groupName, setGroupName] = useState("");
  const showingDetail =
    creating || Boolean(tab === "users" ? selected : selectedGroup);
  const protectedAccount =
    current?.userType !== "Admin" && draft?.userType === "Admin";
  async function load() {
    setData(await request(""));
  }
  useEffect(() => {
    if (canAccess(current, "people"))
      void load().catch((e) => setError(e.message));
  }, [current]);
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
          ? {
              id: "",
              name: "",
              firstName: "",
              lastName: "",
              userType: "User",
              appAccess: [],
              enabled: true,
            }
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
  return (
    <div className="people-shell">
      <header>
        <AppBrand app="people" />
        <AccountToolbar />
      </header>
      <main className="people-page">
        {!canAccess(current, "people") ? (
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
                    busy={busy}
                    add={
                      tab === "users"
                        ? { label: tr("Add user"), href: "/people?new=1" }
                        : {
                            label: tr("Add group"),
                            href: groupsRoute + "&new=1",
                          }
                    }
                  >
                    {tab === "users" ? (
                      <WorkspaceTable
                        label={tr("Users")}
                        headings={[tr("Name"), tr("Username"), tr("Status")]}
                        empty={!data.users.length ? tr("No users.") : undefined}
                      >
                        {data.users.map((user) => (
                          <tr key={user.id}>
                            <td>
                              <WorkspaceRecordLink href={userRoute(user.id)}>
                                <UserAvatar user={user} />
                                {displayName(user)}
                              </WorkspaceRecordLink>
                            </td>
                            <td>{user.name}</td>
                            <td>{tr(user.enabled ? "Enabled" : "Disabled")}</td>
                          </tr>
                        ))}
                      </WorkspaceTable>
                    ) : (
                      <WorkspaceTable
                        label={tr("Groups")}
                        headings={[tr("Name"), tr("Roles")]}
                        empty={
                          !data.groups.length ? tr("No groups.") : undefined
                        }
                      >
                        {data.groups.map((group) => (
                          <tr key={group.id}>
                            <td>
                              <WorkspaceRecordLink href={groupRoute(group.id)}>
                                {group.name}
                              </WorkspaceRecordLink>
                            </td>
                            <td>
                              {
                                data.roles.filter(
                                  (role) => role.groupId === group.id,
                                ).length
                              }
                            </td>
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
                            location.reload();
                            return;
                          }
                          await load();
                          if (!id) openAppRoute(userRoute(saved.id), "replace");
                        });
                      }}
                    >
                      <WorkspaceBack label={tr("Users")} href="/people" />
                      <div className="people-detail-heading">
                        <div className="people-user-heading">
                          <UserAvatar user={draft} />
                          <h2>
                            {draft.id
                              ? [draft.firstName, draft.lastName]
                                  .filter(Boolean)
                                  .join(" ") || draft.name
                              : tr("New user")}
                          </h2>{" "}
                        </div>
                        <label className="people-enabled">
                          <input
                            type="checkbox"
                            disabled={busy || protectedAccount}
                            checked={draft.enabled}
                            onChange={(e) =>
                              setDraft({ ...draft, enabled: e.target.checked })
                            }
                          />{" "}
                          {tr("Enabled")}
                        </label>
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
                              minLength={10}
                              required={!draft.id}
                              value={pw}
                              onChange={(e) => setPw(e.target.value)}
                            />
                          </label>
                          <label>
                            <input
                              type="checkbox"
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
                            <div className="people-checks">
                              {apps.map((a) => {
                                const key = a.path.slice(1);
                                return (
                                  <label key={key}>
                                    <input
                                      type="checkbox"
                                      checked={draft.appAccess.includes(key)}
                                      onChange={(e) =>
                                        setDraft({
                                          ...draft,
                                          appAccess: e.target.checked
                                            ? [...draft.appAccess, key]
                                            : draft.appAccess.filter(
                                                (k) => k !== key,
                                              ),
                                        })
                                      }
                                    />
                                    {a.name}
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </fieldset>
                        <h3>{tr("Groups and roles")}</h3>
                        {!data.groups.length && (
                          <p>
                            {tr("Create a group in Groups to assign people.")}
                          </p>
                        )}
                        <div
                          className="people-memberships"
                          aria-label={tr("Group assignments")}
                        >
                          {data.groups.map((g) => {
                            const m = members.find((m) => m.groupId === g.id);
                            return (
                              <div className="people-membership" key={g.id}>
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={!!m}
                                    onChange={(e) =>
                                      setMembers(
                                        e.target.checked
                                          ? [
                                              ...members,
                                              {
                                                groupId: g.id,
                                                userId: draft.id,
                                                roleIds: [],
                                              },
                                            ]
                                          : members.filter(
                                              (m) => m.groupId !== g.id,
                                            ),
                                      )
                                    }
                                  />
                                  {g.name}
                                </label>
                                {m && (
                                  <div className="people-role-checks">
                                    {data.roles
                                      .filter((r) => r.groupId === g.id)
                                      .map((r) => (
                                        <label key={r.id}>
                                          <input
                                            type="checkbox"
                                            checked={m.roleIds.includes(r.id)}
                                            onChange={(e) =>
                                              setMembers(
                                                members.map((v) =>
                                                  v.groupId !== g.id
                                                    ? v
                                                    : {
                                                        ...v,
                                                        roleIds: e.target
                                                          .checked
                                                          ? [...v.roleIds, r.id]
                                                          : v.roleIds.filter(
                                                              (id) =>
                                                                id !== r.id,
                                                            ),
                                                      },
                                                ),
                                              )
                                            }
                                          />
                                          {r.name}
                                        </label>
                                      ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        <button>{tr("Save user")}</button>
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
function GroupEditor({
  group,
  roles,
  busy,
  save,
}: {
  group: Group;
  roles: Role[];
  busy: boolean;
  save: (work: () => Promise<void>) => void;
}) {
  const confirmAction = useConfirmation();
  const [name, setName] = useState(group.name),
    [role, setRole] = useState("");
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
      {roles.map((r) => (
        <div className="people-inline" key={r.id}>
          <span>{r.name}</span>
          <button
            className="secondary"
            disabled={busy}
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
            ×
          </button>
        </div>
      ))}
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
        disabled={busy}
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

import { useConfirmation } from "./Confirmation";
import { t as tr } from "./i18n";
import { UserAvatar } from "./UserAvatar";
import { WorkspaceTabs, WorkspaceSidebar } from "./WorkspaceNavigation";
import { AppBrand, AccountToolbar } from "./AppHeader";
import { useEffect, useState } from "react";
import { useCurrentUser } from "./auth";
import { canAccess } from "./access";
import { apps } from "./routes";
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
export function People() {
  const current = useCurrentUser(),
    [data, setData] = useState<Data | null>(null),
    [selected, setSelected] = useState<string | null>(null),
    [draft, setDraft] = useState<User | null>(null),
    [pw, setPw] = useState(""),
    [forcePassword, setForcePassword] = useState(false),
    [members, setMembers] = useState<Membership[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [tab, setTab] = useState("users"),
    [groupName, setGroupName] = useState(""),
    [selectedGroup, setSelectedGroup] = useState<string | null>(null),
    [addingGroup, setAddingGroup] = useState(false);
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
    if (!data) return;
    if (tab === "users" && !draft && data.users.length) choose(data.users[0]);
    if (
      tab === "groups" &&
      !selectedGroup &&
      !addingGroup &&
      data.groups.length
    )
      setSelectedGroup(data.groups[0].id);
  }, [data, tab, draft, selectedGroup, addingGroup]);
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
  function choose(u: User) {
    setSelected(u.id);
    setDraft({ ...u, appAccess: [...u.appAccess] });
    setPw("");
    setForcePassword(false);
    setMembers(
      data!.members
        .filter((m) => m.userId === u.id)
        .map((m) => ({ ...m, roleIds: [...m.roleIds] })),
    );
    setError("");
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
            <WorkspaceTabs
              label={tr("People sections")}
              items={[
                { id: "users", label: tr("Users") },
                { id: "groups", label: tr("Groups") },
              ]}
              value={tab}
              choose={setTab}
              disabled={busy}
            />
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {!data ? (
              <p>{tr("Loading…")}</p>
            ) : tab === "users" ? (
              <div className="people-layout">
                <WorkspaceSidebar
                  label={tr("Users")}
                  items={data.users.map((u) => ({
                    id: u.id,
                    icon: <UserAvatar user={u} />,
                    label:
                      [u.firstName, u.lastName].filter(Boolean).join(" ") ||
                      u.name,
                    detail: !u.enabled ? tr("Disabled") : undefined,
                  }))}
                  selected={selected}
                  disabled={busy}
                  choose={(id) => choose(data.users.find((u) => u.id === id)!)}
                  addLabel="Add user"
                  add={() => {
                    setSelected(null);
                    setDraft({
                      id: "",
                      name: "",
                      firstName: "",
                      lastName: "",
                      userType: "User",
                      appAccess: [],
                      enabled: true,
                    });
                    setPw("");
                    setForcePassword(true);
                    setMembers([]);
                  }}
                />
                {draft ? (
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
                              ({ groupId, roleIds }) => ({ groupId, roleIds }),
                            ),
                          },
                        );
                        if (saved.id === current?.id) {
                          location.reload();
                          return;
                        }
                        await load();
                        setSelected(saved.id);
                        setDraft(saved);
                        setPw("");
                        setForcePassword(false);
                      });
                    }}
                  >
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
                                setDraft({ ...draft, lastName: e.target.value })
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
                          {tr(
                            "Create a group in the Groups tab to assign people.",
                          )}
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
                                                      roleIds: e.target.checked
                                                        ? [...v.roleIds, r.id]
                                                        : v.roleIds.filter(
                                                            (id) => id !== r.id,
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
                ) : (
                  <p className="people-empty">
                    {tr("Select a user or add a new account.")}
                  </p>
                )}
              </div>
            ) : (
              <div className="people-layout">
                <WorkspaceSidebar
                  label={tr("Groups")}
                  items={data.groups.map((g) => ({ id: g.id, label: g.name }))}
                  selected={selectedGroup}
                  disabled={busy}
                  choose={(id) => {
                    setAddingGroup(false);
                    setSelectedGroup(id);
                    setError("");
                  }}
                  addLabel="Add group"
                  add={() => {
                    setAddingGroup(true);
                    setSelectedGroup(null);
                    setGroupName("");
                  }}
                />
                {addingGroup ? (
                  <form
                    className="people-detail"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        const g = await request("/groups", "POST", {
                          name: groupName,
                        });
                        await load();
                        setSelectedGroup(g.id);
                        setAddingGroup(false);
                        setGroupName("");
                      });
                    }}
                  >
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
                  <p className="people-empty">
                    {tr("Select a group or add a new group.")}
                  </p>
                )}
              </div>
            )}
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

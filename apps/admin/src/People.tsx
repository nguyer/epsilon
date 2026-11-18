import { AppBrand, AccountToolbar } from "./AppHeader";
import { useEffect, useState } from "react";
import { useCurrentUser } from "./auth";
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
  if (!res.ok) throw new Error(d.message ?? "Could not save changes.");
  return d;
}
export function People() {
  const current = useCurrentUser(),
    [data, setData] = useState<Data | null>(null),
    [selected, setSelected] = useState<string | null>(null),
    [draft, setDraft] = useState<User | null>(null),
    [pw, setPw] = useState(""),
    [members, setMembers] = useState<Membership[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [tab, setTab] = useState("users"),
    [groupName, setGroupName] = useState(""),
    [selectedGroup, setSelectedGroup] = useState<string | null>(null),
    [addingGroup, setAddingGroup] = useState(false);
  async function load() {
    setData(await request(""));
  }
  useEffect(() => {
    if (current?.userType === "Admin")
      void load().catch((e) => setError(e.message));
  }, [current]);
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
        {current?.userType !== "Admin" ? (
          <p>Ask an Admin to manage accounts and group assignments.</p>
        ) : (
          <>
            <nav className="people-tabs" aria-label="People sections">
              <button
                aria-current={tab === "users" ? "page" : undefined}
                disabled={busy}
                className={tab === "users" ? "selected" : ""}
                onClick={() => setTab("users")}
              >
                Users
              </button>
              <button
                aria-current={tab === "groups" ? "page" : undefined}
                disabled={busy}
                className={tab === "groups" ? "selected" : ""}
                onClick={() => setTab("groups")}
              >
                Groups
              </button>
            </nav>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {!data ? (
              <p>Loading…</p>
            ) : tab === "users" ? (
              <div className="people-layout">
                <aside className="people-sidebar" aria-label="Users">
                  <div className="people-sidebar-actions">
                    <button
                      disabled={busy}
                      onClick={() => {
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
                        setMembers([]);
                      }}
                    >
                      <PlusIcon /> Add user
                    </button>
                  </div>
                  <div className="people-list">
                    {data.users.map((u) => (
                      <button
                        key={u.id}
                        disabled={busy}
                        className={selected === u.id ? "" : "secondary"}
                        onClick={() => choose(u)}
                      >
                        {[u.firstName, u.lastName].filter(Boolean).join(" ") ||
                          u.name}
                        <small>
                          {u.userType}
                          {!u.enabled ? " · Disabled" : ""}
                        </small>
                      </button>
                    ))}
                  </div>
                </aside>
                {draft ? (
                  <form
                    className="people-detail"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        const { id, ...values } = draft;
                        const saved = await request(
                          id ? `/users/${id}` : "/users",
                          id ? "PUT" : "POST",
                          {
                            ...values,
                            ...(pw ? { password: pw } : {}),
                            memberships: members.map(
                              ({ groupId, roleIds }) => ({ groupId, roleIds }),
                            ),
                          },
                        );
                        if (saved.id === current.id) {
                          location.reload();
                          return;
                        }
                        await load();
                        setSelected(saved.id);
                        setDraft(saved);
                        setPw("");
                      });
                    }}
                  >
                    <div className="people-detail-heading">
                      <h2>
                        {draft.id
                          ? [draft.firstName, draft.lastName]
                              .filter(Boolean)
                              .join(" ") || draft.name
                          : "New user"}
                      </h2>{" "}
                      <label className="people-enabled">
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={draft.enabled}
                          onChange={(e) =>
                            setDraft({ ...draft, enabled: e.target.checked })
                          }
                        />{" "}
                        Enabled
                      </label>
                    </div>
                    <fieldset disabled={busy}>
                      <div className="people-name-fields">
                        <label>
                          First name
                          <input
                            autoComplete="given-name"
                            maxLength={100}
                            value={draft.firstName}
                            onChange={(e) =>
                              setDraft({ ...draft, firstName: e.target.value })
                            }
                          />
                        </label>
                        <label>
                          Last name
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
                        Username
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
                        User Type
                        <select
                          value={draft.userType}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              userType: e.target.value as User["userType"],
                            })
                          }
                        >
                          <option>User</option>
                          <option>Admin</option>
                        </select>
                      </label>
                      <label>
                        {draft.id
                          ? "New password (leave blank to keep)"
                          : "Password"}
                        <input
                          type="password"
                          autoComplete="new-password"
                          minLength={10}
                          required={!draft.id}
                          value={pw}
                          onChange={(e) => setPw(e.target.value)}
                        />
                      </label>
                      <h3>App access</h3>
                      {draft.userType === "Admin" ? (
                        <p>
                          Admins have access to every app and System settings.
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
                      <h3>Groups and roles</h3>
                      {!data.groups.length && (
                        <p>
                          Create a group in the Groups tab to assign people.
                        </p>
                      )}
                      <div
                        className="people-memberships"
                        aria-label="Group assignments"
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
                      <button>Save user</button>
                    </fieldset>
                  </form>
                ) : (
                  <p className="people-empty">
                    Select a user or add a new account.
                  </p>
                )}
              </div>
            ) : (
              <div className="people-layout">
                <aside className="people-sidebar" aria-label="Groups">
                  <div className="people-sidebar-actions">
                    <button
                      disabled={busy}
                      onClick={() => {
                        setAddingGroup(true);
                        setSelectedGroup(null);
                        setGroupName("");
                      }}
                    >
                      <PlusIcon /> Add group
                    </button>
                  </div>
                  <div className="people-list">
                    {data.groups.map((g) => (
                      <button
                        key={g.id}
                        disabled={busy}
                        className={selectedGroup === g.id ? "" : "secondary"}
                        onClick={() => {
                          setAddingGroup(false);
                          setSelectedGroup(g.id);
                          setError("");
                        }}
                      >
                        {g.name}
                      </button>
                    ))}
                  </div>
                </aside>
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
                    <h2>New group</h2>
                    <label>
                      Group name
                      <input
                        required
                        maxLength={100}
                        value={groupName}
                        onChange={(e) => setGroupName(e.target.value)}
                      />
                    </label>
                    <button disabled={busy}>Create group</button>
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
                    Select a group or add a new group.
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
          Group name
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button disabled={busy}>Rename</button>
      </form>
      <h3>Roles</h3>
      {roles.map((r) => (
        <div className="people-inline" key={r.id}>
          <span>{r.name}</span>
          <button
            className="secondary"
            disabled={busy}
            aria-label={`Remove ${r.name}`}
            onClick={() => {
              if (confirm(`Remove ${r.name} from this group and its members?`))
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
          New role
          <input
            required
            maxLength={100}
            value={role}
            onChange={(e) => setRole(e.target.value)}
          />
        </label>
        <button disabled={busy}>Add role</button>
      </form>
      <button
        className="secondary"
        disabled={busy}
        onClick={() => {
          if (confirm(`Delete ${group.name} and its group assignments?`))
            save(async () => {
              await request(`/groups/${group.id}`, "DELETE");
            });
        }}
      >
        Delete group
      </button>
    </section>
  );
}

function PlusIcon() {
  return (
    <svg
      className="people-plus-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M12 5v14M5 12h14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

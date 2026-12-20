import { useEffect, useState } from "react";
import {
  mcpLabels,
  mcpSettingsInput,
  mcpPermission,
  type McpAccount,
  type McpSettings,
  type McpPermission,
  type McpClient,
} from "@church/planning-model";
import { api } from "./api";
import { AppIcon } from "./AppIcon";
import { getLanguage, t } from "./i18n";
import { useConfirmation } from "./Confirmation";
import "./mcp-settings.css";

const adminPath = "/settings/mcp",
  clientPath = adminPath + "/clients",
  accountPath = "/auth/mcp";
type Catalog = { settings: McpSettings; clients: McpClient[] };
function usePanel<T>(path: string) {
  const [data, setData] = useState<T>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api<T>(path, "GET", undefined, controller.signal)
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [path]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      setData(await api<T>(path));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return {
    data,
    busy,
    run,
    alert: error ? (
      <p role="alert" className="error">
        {error}
      </p>
    ) : null,
  };
}

function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState("");
  return (
    <div className="mcp-copy">
      <input
        aria-label={label}
        readOnly
        value={value}
        onFocus={(event) => event.target.select()}
      />
      <button
        type="button"
        className="secondary"
        title={t("Copy")}
        aria-label={t("Copy")}
        onClick={async (event) => {
          const field = event.currentTarget
            .previousElementSibling as HTMLInputElement;
          try {
            await navigator.clipboard.writeText(value);
            setCopied(value);
          } catch {
            field.select();
            setCopied("");
          }
        }}
      >
        <AppIcon name={copied === value ? "check" : "copy"} />
      </button>
    </div>
  );
}
function Permissions({
  selected,
  change,
  options = mcpPermission.options,
}: {
  selected: McpPermission[];
  change: (next: McpPermission[]) => void;
  options?: McpPermission[];
}) {
  return (
    <>
      <strong>{t("Permissions")}</strong>
      {options.map((p) => (
        <label key={p}>
          <input
            type="checkbox"
            data-square-checkbox
            disabled={p === "plansWrite" && !selected.includes("plans")}
            checked={selected.includes(p)}
            onChange={(e) =>
              change(
                e.target.checked
                  ? [...selected, p]
                  : selected.filter(
                      (q) => q !== p && !(p === "plans" && q === "plansWrite"),
                    ),
              )
            }
          />
          {t(mcpLabels[p])}
        </label>
      ))}
    </>
  );
}

export function McpAdmin() {
  const { data, busy, run, alert } = usePanel<Catalog>(adminPath);
  const [draft, edit] = useState<McpSettings>(),
    [mode, setMode] = useState("manual");
  const confirm = useConfirmation();
  if (!data) return alert;
  const config = draft ?? data.settings;
  const patch = (changes: Partial<McpSettings>) =>
    edit({ ...config, ...changes });
  const valid = mcpSettingsInput.safeParse(config);
  const endpoint = data.settings.origin + "/mcp";
  return (
    <>
      <form
        className="account-section mcp-panel"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid.success)
            void run(async () => {
              await api(adminPath, "PUT", valid.data);
              edit(undefined);
            });
        }}
      >
        <h3>{t("MCP integration")}</h3>
        <fieldset disabled={busy}>
          <label>
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) =>
                patch({
                  enabled: e.target.checked,
                  origin:
                    config.origin ||
                    (location.protocol === "https:" ? location.origin : ""),
                })
              }
            />
            {t("Enable MCP")}
          </label>
          <label>
            {t("Public server URL")}
            <input
              type="url"
              required={config.enabled}
              placeholder="https://epsilon.example.org"
              value={config.origin}
              onChange={(e) => patch({ origin: e.target.value })}
            />
          </label>
          {!valid.success && (
            <p role="alert" className="error">
              {t(
                "Use an HTTPS origin without a path, select at least one permission and check the lifetimes.",
              )}
            </p>
          )}
          {data.settings.enabled && (
            <>
              <strong>{t("MCP endpoint")}</strong>
              <CopyValue label={t("MCP endpoint")} value={endpoint} />
            </>
          )}
          <Permissions
            selected={config.permissions}
            change={(permissions) => patch({ permissions })}
          />
          <label>
            <input
              type="checkbox"
              checked={config.personalTokens}
              onChange={(e) => patch({ personalTokens: e.target.checked })}
            />
            {t("Allow personal access tokens")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={config.dynamicRegistration}
              onChange={(e) => patch({ dynamicRegistration: e.target.checked })}
            />
            {t("Allow dynamic client registration")}
          </label>
          <div className="mcp-columns">
            <label>
              {t("Access token lifetime (minutes)")}
              <input
                type="number"
                min={1}
                max={1440}
                required
                value={config.accessMinutes || ""}
                onChange={(e) =>
                  patch({ accessMinutes: Number(e.target.value) })
                }
              />
            </label>
            <label>
              {t("Refresh token lifetime (days)")}
              <input
                type="number"
                min={1}
                max={365}
                required
                value={config.refreshDays || ""}
                onChange={(e) => patch({ refreshDays: Number(e.target.value) })}
              />
            </label>
          </div>
          <button type="submit" disabled={!draft || !valid.success}>
            {t("Save")}
          </button>
        </fieldset>
        {alert}
      </form>
      <section className="account-section mcp-panel">
        <div className="mcp-line">
          <h3>{t("OAuth clients")}</h3>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void run(async () => {})}
          >
            {t("Refresh")}
          </button>
        </div>
        <p>
          {t(
            "Verify the application and its redirect addresses before approving access.",
          )}
        </p>
        {data.clients.map((client) => (
          <div key={client.id} className="mcp-entry">
            <div>
              <strong>{client.name}</strong> ·{" "}
              {client.approved
                ? t("Approved")
                : client.kind === "builtin"
                  ? t("Disabled")
                  : t("Pending approval")}
            </div>
            {client.kind !== "builtin" && (
              <CopyValue label={t("Client ID")} value={client.id} />
            )}
            {client.redirects.map((uri, i) => (
              <div key={i}>{uri}</div>
            ))}
            <div className="mcp-buttons">
              <button
                type="button"
                disabled={busy}
                className={client.approved ? "secondary" : ""}
                onClick={async () => {
                  if (
                    client.approved &&
                    !(await confirm(
                      t("Disable this client and revoke all its connections?"),
                    ))
                  )
                    return;
                  void run(async () => {
                    await api(clientPath, "PUT", {
                      id: client.id,
                      approved: !client.approved,
                    });
                  });
                }}
              >
                {client.approved ? t("Disable") : t("Approve")}
              </button>
              {client.kind !== "builtin" && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await confirm(
                        t("Remove this client and revoke all its connections?"),
                      )
                    )
                      void run(async () => {
                        await api(clientPath, "DELETE", { id: client.id });
                      });
                  }}
                >
                  {t("Remove")}
                </button>
              )}
            </div>
          </div>
        ))}
      </section>
      <form
        className="account-section mcp-panel"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget,
            fields = new FormData(form);
          void run(async () => {
            await api(
              clientPath,
              "POST",
              mode === "manual"
                ? {
                    client_name: fields.get("name"),
                    redirect_uris: [fields.get("uri")],
                  }
                : { metadataUrl: fields.get("uri") },
            );
            form.reset();
            setMode("manual");
          });
        }}
      >
        <h3>{t("Add OAuth client")}</h3>
        <fieldset disabled={busy}>
          <label>
            {t("Registration method")}
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="manual">{t("Manual")}</option>
              <option value="metadata">
                {t("Client metadata document (CIMD)")}
              </option>
            </select>
          </label>
          {mode === "manual" && (
            <label>
              {t("Application name")}
              <input required name="name" maxLength={100} />
            </label>
          )}
          <label key={mode}>
            {mode === "manual" ? t("Redirect URI") : t("Client metadata URL")}
            <input required type="url" name="uri" />
          </label>
          <button type="submit">
            {mode === "manual" ? t("Add and approve") : t("Import for review")}
          </button>
        </fieldset>
      </form>
    </>
  );
}

export function ConnectedApplications() {
  const { data, busy, run, alert } = usePanel<McpAccount>(accountPath);
  const [secret, setSecret] = useState(""),
    [permissions, setPermissions] = useState<McpPermission[]>([]);
  const confirm = useConfirmation();
  if (!data) return alert;
  const date = (s: string) =>
    new Date(s).toLocaleString(getLanguage(), {
      dateStyle: "medium",
      timeStyle: "short",
    });
  return (
    <>
      <section className="account-section mcp-panel">
        <h3>{t("MCP connections")}</h3>
        {data.endpoint ? (
          <CopyValue label={t("MCP endpoint")} value={data.endpoint} />
        ) : (
          <p>{t("MCP is disabled.")}</p>
        )}
        {!data.connections.length && <p>{t("No active connections.")}</p>}
        {data.connections.map((item) => (
          <div className="mcp-entry" key={item.id}>
            <div className="mcp-line">
              <strong>
                {item.name} ·{" "}
                {item.personal ? t("Personal access token") : "OAuth"}
              </strong>
              <button
                type="button"
                disabled={busy}
                className="secondary"
                onClick={async () => {
                  if (
                    await confirm(
                      t("Revoke access for {v0}?", { v0: item.name }),
                    )
                  )
                    void run(async () => {
                      await api(accountPath + "/" + item.id, "DELETE");
                      setSecret("");
                    });
                }}
              >
                {item.personal ? t("Revoke") : t("Disconnect")}
              </button>
            </div>
            <div>
              {item.permissions
                .map((p) => t(mcpLabels[p as McpPermission]))
                .join(", ")}
            </div>
            <small>
              {t("Connected")} {date(item.createdAt)} · {t("Last used")}{" "}
              {item.lastUsedAt ? date(item.lastUsedAt) : t("Never")} ·{" "}
              {t("Expires")} {date(item.expiresAt)}
            </small>
            {item.legacy && (
              <p>{t("Reconnect to keep access after signing out.")}</p>
            )}
          </div>
        ))}
        {alert}
      </section>
      {data.personalTokens && data.available.length > 0 && (
        <form
          className="account-section mcp-panel"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget,
              fields = new FormData(form);
            void run(async () => {
              const created = await api<{ token: string }>(
                accountPath,
                "POST",
                {
                  name: fields.get("name"),
                  days: Number(fields.get("days")),
                  permissions,
                },
              );
              setSecret(created.token);
              setPermissions([]);
              form.reset();
            });
          }}
        >
          <h3>{t("Personal access token")}</h3>
          {secret ? (
            <>
              <p>{t("Copy this token now. It will only be shown once.")}</p>
              <CopyValue label={t("Personal access token")} value={secret} />
              <button
                type="button"
                className="secondary"
                onClick={() => setSecret("")}
              >
                {t("Done")}
              </button>
            </>
          ) : (
            <fieldset disabled={busy}>
              <label>
                {t("Token name")}
                <input required name="name" maxLength={100} />
              </label>
              <label>
                {t("Expires in (days)")}
                <input
                  type="number"
                  required
                  min={1}
                  max={365}
                  defaultValue={30}
                  name="days"
                />
              </label>
              <Permissions
                selected={permissions}
                options={data.available}
                change={setPermissions}
              />
              <button type="submit" disabled={!permissions.length}>
                {t("Create token")}
              </button>
            </fieldset>
          )}
        </form>
      )}
    </>
  );
}

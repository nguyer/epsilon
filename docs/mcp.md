# Read-only MCP integration

εpsilon can serve Plans and Songs through Streamable HTTP at `/mcp`. The integration is off by default. It runs in the API process and requires no OpenAI API key. A user approves access to their own account in a browser. The connected client receives the data returned by the tools it calls. That can include service notes and copyrighted chart text. Review your church’s privacy and licensing requirements before enabling it.

## Enable on a test instance

1. Apply migrations through `0057_mcp_connections` before starting the new API. The Compose migration service runs before the app starts. For development, follow [local development](development.md) and run `pnpm db:migrate`.
2. As an administrator, open **System settings → Security → MCP integration**. Enable MCP, enter the HTTPS origin shared by the UI and API (for example `https://epsilon.example.org`), choose the maximum read permissions and save. Copy the MCP endpoint. The settings take effect across replicas without restarting them.
   Before the first settings save, `MCP_PUBLIC_ORIGIN` (Helm `mcpPublicOrigin`) bootstraps an enabled integration if set. Saved database settings take precedence afterward, including when disabled.
3. Route `/mcp`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, and `/oauth/*` to the same backend. Forward authorization headers and preserve redirects. With Vite, route these paths to the API directly. Do not cache OAuth or MCP responses. Use HTTPS for sign-in and enable secure session cookies on HTTPS deployments.
4. Verify reachability from outside your private network. ChatGPT needs to reach discovery, token exchange, and MCP endpoints. A private Tailscale name by itself is insufficient. Use an approved public HTTPS deployment or evaluate [OpenAI's private network options](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) for your workspace. Enabling the setting does not open a firewall or tunnel.

```sh
base=https://epsilon.example.org
curl -fsS "$base/.well-known/oauth-protected-resource/mcp"
curl -fsS "$base/.well-known/oauth-authorization-server"
curl -i -H 'Content-Type: application/json' -d '{}' "$base/mcp"
```

Expect the configured resource and issuer, then a 401 response with a Bearer challenge. A browser GET of `/mcp` returns 405 because the integration only uses POST.

## Connect from ChatGPT

On [ChatGPT web with custom MCP support](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt), add a custom MCP server using `https://epsilon.example.org/mcp`. Choose OAuth with Client ID Metadata Documents (CIMD) and public client authentication (`none`) if prompted. No shared secret is required. εpsilon comes with the [ChatGPT client identity](https://chatgpt.com/oauth/client.json) and its stable callback `https://chatgpt.com/connector_platform_oauth_redirect`. An administrator can disable this client.

When prompted, sign in to εpsilon in the same browser. If the authorization page opens without your session, sign in in the separate tab and click **Continue** on the authorization page. Check the displayed username, client and callback. Select the permissions to share and choose **Allow read access**.

Try asking ChatGPT to do the following.

- “List next Sunday’s services and summarize the order of service for the morning one.”
- “Find Alaba and tell me which arrangements have PDFs or stems in A.”
- “When did we last schedule that song, and which arrangement did we use?”

## Connect other clients

Use a public OAuth client with S256 PKCE and token endpoint authentication method `none`. Each redirect URI must match an approved address exactly. Use HTTPS or HTTP on loopback for local clients. The MCP endpoint is the resource and the scope is `epsilon.read`. See the [MCP authorization specification](https://modelcontextprotocol.io/specification/latest/basic/authorization).

Under **System settings → Security**, choose one registration method.

- **Manual** — enter the client name and redirect URI, then copy the assigned client ID into the client.
- **Client metadata document (CIMD)** — import the public HTTPS document URL. Verify the identity and every callback before approving. εpsilon uses the approved snapshot. To update it, remove and reimport the client, then reconnect.
- **Dynamic registration** — enable **Allow dynamic client registration** and save. Clients can then register at `/oauth/register`. Refresh the OAuth clients list, verify the pending entry and approve it. Retry authorization with the same client ID. Registration alone grants no access.

For tools that accept a bearer token, enable **Allow personal access tokens** and save. In **My Account → Connected applications**, give the token a name, choose an expiration (1–365 days) and select read permissions. Copy the secret immediately into the client's secret store. It is shown once. Send it in the `Authorization: Bearer <token>` header to the MCP endpoint. Keep it out of URLs, logs and source control. Both personal tokens and dynamic registration are off by default.

## Manage connections

**My Account → Connected applications** lists each connection, its permissions, creation time, last use and expiry. Disconnect an application or revoke a token here. New connections survive browser sign-out. Connections created before migration 0057 retain their original session lifetime and sign-out behavior. Reconnect to opt into independent access.

Disabling MCP pauses access. Disabling a client or removing it revokes its connections. Turning off personal tokens blocks their use until reenabled or expired. To permanently invalidate a token, revoke it.

## Tools and permissions

| Tool               | What it returns                                                                                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_services`    | Visible services by date, name and type. Defaults to today and later in the server time zone. Set `from` and `to` for inclusive date ranges, `templates` for templates or `includeArchived` for archived entries. |
| `get_service`      | One visible plan or template with ordered items, notes, keys, durations and overall staffing status.                                                                                                              |
| `search_songs`     | Active songs by title, author or CCLI number. Optional tag and literal ChordPro text filters.                                                                                                                     |
| `get_song`         | Arrangements, keys, tempo, durations, tags and resource metadata. No downloads or storage paths.                                                                                                                  |
| `get_chord_chart`  | ChordPro source by arrangement ID, 12,000 characters per page.                                                                                                                                                    |
| `get_song_history` | Visible scheduling history through today, including archived services, ten uses per page.                                                                                                                         |

List and search tools return up to 25 records per page. Page numbering starts at 1. Plans follows scheduled-service visibility. Plans editors and administrators can see all services and templates. The library tools follow the API’s song read access (Songs, Plans, Charts, Slides or Admin). Scheduling history additionally requires Songs or Admin and respects Plans visibility.

Each request is limited by the connection's grant, current server policy and current account access. The authorization code expires in one minute. Access tokens default to 15 minutes (1–1,440 minutes). Refresh tokens rotate on use. The connection lifetime defaults to 30 days (1–365 days) and is set at authorization. The database stores hashes of credential secrets.

## Local verification

Run against a dedicated PostgreSQL test server whose test user can create databases. The test creates and drops an isolated database, exercises consent and token rotation with simulated ChatGPT callback parameters, and runs the official TypeScript MCP client against Fastify on loopback. It does not send data to ChatGPT.

```sh
TEST_DATABASE_URL=postgres://user:password@localhost:5432/postgres NODE_ENV=test \
  pnpm --filter @church/api exec tsx --test test/mcp.test.ts
```

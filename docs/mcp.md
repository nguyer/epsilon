# MCP integration

Epsilon can serve Plans, Songs, Slides and Media through Streamable HTTP at `/mcp`. The integration is off by default. It runs in the API process and requires no OpenAI API key. A user approves access to their own account in a browser. The connected client receives the data returned by the tools it calls. That can include service notes and copyrighted chart text. Review your church’s privacy and licensing requirements before enabling it.

## Tool discovery and consent

OAuth clients can discover every tool enabled for the account by its app access and the server’s MCP settings. A read-only connection can therefore list editing tools. Each call still requires the corresponding grant. If permission is missing, Epsilon returns an `insufficient_scope` challenge before running the tool. Clients can use this to request consent. If the client caches its tool list, refresh it after changing the server settings. Personal tokens only list tools they already have permission to run.

## Enable on a test instance

1. Apply migrations through `0063_mcp_consent_preferences` before starting the new API. The Compose migration service runs before the app starts. For development, follow [local development](development.md) and run `pnpm db:migrate`.
2. As an administrator, open **System settings → Security → MCP integration**. Enable MCP, enter the HTTPS origin shared by the UI and API (for example `https://epsilon.example.org`), choose the maximum permissions and save. Copy the MCP endpoint. The settings take effect across replicas without restarting them.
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

On [ChatGPT web with custom MCP support](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt), add a custom MCP server using `https://epsilon.example.org/mcp`. Choose OAuth with Client ID Metadata Documents (CIMD) and public client authentication (`none`) if prompted. No shared secret is required. Epsilon comes with the [ChatGPT client identity](https://chatgpt.com/oauth/client.json) and its stable callback `https://chatgpt.com/connector_platform_oauth_redirect`. An administrator can disable this client.

When prompted, sign in to Epsilon in the same browser. If the authorization page opens without your session, sign in in the separate tab and click **Continue** on the authorization page. Check the displayed username, client and callback. Select the permissions to share and choose **Allow access**.

On first use, read permissions start checked and write permissions start unchecked. After approval, Epsilon remembers the choices separately for each user, client and MCP endpoint. Only permissions shown on an approved form update these defaults. New write permissions stay unchecked. Canceling or refreshing a token leaves the choices unchanged. Disconnecting revokes access, but the checkboxes are remembered for reconnection. You must still approve each new connection.

Try asking ChatGPT to do the following.

- “List next Sunday’s services and summarize the order of service for the morning one.”
- “Find Alaba and tell me which arrangements have PDFs or stems in A.”
- “When did we last schedule that song, and which arrangement did we use?”

## Connect other clients

Use a public OAuth client with S256 PKCE and token endpoint authentication method `none`. Each redirect URI must match an approved address exactly. Use HTTPS or HTTP on loopback for local clients. The MCP endpoint is the resource and the default scope is `epsilon.read`. See the [MCP authorization specification](https://modelcontextprotocol.io/specification/latest/basic/authorization).

Under **System settings → Security**, choose one registration method.

- **Manual** — enter the client name and redirect URI, then copy the assigned client ID into the client.
- **Client metadata document (CIMD)** — import the public HTTPS document URL. Verify the identity and every callback before approving. Epsilon uses the approved snapshot. To update it, remove and reimport the client, then reconnect.
- **Dynamic registration** — enable **Allow dynamic client registration** and save. Clients can then register at `/oauth/register`. Refresh the OAuth clients list, verify the pending entry and approve it. Retry authorization with the same client ID. Registration alone grants no access.

For tools that accept a bearer token, enable **Allow personal access tokens** and save. In **My Account → Connected applications**, give the token a name, choose an expiration (1–365 days) and select permissions. Copy the secret immediately into the client's secret store. It is shown once. Send it in the `Authorization: Bearer <token>` header to the MCP endpoint. Keep it out of URLs, logs and source control. Both personal tokens and dynamic registration are off by default.

## Manage connections

**My Account → Connected applications** lists each connection, its permissions, creation time, last use and expiry. Disconnect an application or revoke a token here. New connections survive browser sign-out. Connections created before migration 0057 retain their original session lifetime and sign-out behavior. Reconnect to opt into independent access.

Disabling MCP pauses access. Disabling a client or removing it revokes its connections. Turning off personal tokens blocks their use until reenabled or expired. To permanently invalidate a token, revoke it.

## Tools and permissions

| Tool                 | What it returns                                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_services`      | Visible services by date, name and type. Defaults to today and later in the server time zone. Set `from` and `to` for inclusive date ranges, `templates` for templates or `includeArchived` for archived entries. |
| `get_service`        | One visible plan or template with ordered items, notes, keys, durations and overall staffing status.                                                                                                              |
| `list_pads`          | Pad IDs, names, available keys and active part counts. Filter by name with `query`.                                                                                                                               |
| `list_song_folders`  | Library folder names and IDs, optionally filtered by name.                                                                                                                                                        |
| `search_songs`       | Active songs by title, author or CCLI number. Filter by tags, folder, key, tempo, available or missing resources, scheduling history and literal ChordPro text.                                                   |
| `get_song`           | Version, folder, arrangements, keys, tempo, durations, tags and resource metadata. No downloads or storage paths.                                                                                                 |
| `get_chord_chart`    | ChordPro source by arrangement ID, 12,000 characters per page.                                                                                                                                                    |
| `get_song_history`   | Visible scheduling history through today, including archived services, ten uses per page.                                                                                                                         |
| `get_presentation`   | Ordered items for a visible service or template, slide counts, themes, backgrounds, output configuration and warnings.                                                                                            |
| `get_item_slides`    | Slide text, references, media IDs, resolved styling, audio cues and timing for one presentation item.                                                                                                             |
| `list_slide_themes`  | Theme styles and revisions, searchable by name or theme ID.                                                                                                                                                       |
| `list_media_folders` | Active folders by name or parent.                                                                                                                                                                                 |
| `search_media`       | Active file metadata by name, kind, folder or asset ID. No file contents or download links.                                                                                                                       |

List and search tools return up to 25 records per page. Page numbering starts at 1. Plans follows scheduled-service visibility. Plans editors and administrators can see all services and templates. The library tools follow the API’s song read access (Songs, Plans, Charts, Slides or Admin). Scheduling history additionally requires Songs or Admin and respects Plans visibility.

Each request is limited by the connection's grant, current server policy and current account access. The authorization code expires in one minute. Access tokens default to 15 minutes (1–1,440 minutes). Refresh tokens rotate on use. The initial token uses the permissions selected at authorization. An explicit narrower scope on refresh limits only the resulting access token. A later refresh without a scope uses the original grant. The connection lifetime defaults to 30 days (1–365 days) and is set at authorization. The database stores hashes of credential secrets.

## Optional service editing

Write access is off by default. Enabling it leaves existing connections read-only. A user must have Plans edit access or be an administrator.

1. Under **System settings → Security → MCP integration**, enable **Services and templates** and **Create and edit services**. Save.
2. For OAuth, refresh client discovery and reconnect requesting both `epsilon.read` and `epsilon.plans.write`. Check **Create and edit services** on the consent screen. It starts unchecked on first use. Clients requesting only `epsilon.read` keep read-only access. For personal access tokens, create a new token with both permissions.
3. Refresh the client's tool list. Use `list_service_types`, `list_services` and `get_service` to find IDs and revisions. Use `get_song` with library access to find arrangement IDs.

Try asking “Preview a service for next Sunday using the morning template. Fill its first song slot with Alaba in D and show the complete order before saving.”

### Preview and apply

Call `preview_service_changes` for one service. A new service can start empty or inherit an active template. The example below creates a draft from scratch.

```json
{
  "target": { "action": "create_service" },
  "details": {
    "title": "Sunday worship",
    "serviceDate": "2031-02-16",
    "startTime": "10:30"
  },
  "changes": [
    {
      "action": "add_service_item",
      "item": {
        "kind": "prayer",
        "title": "Opening prayer",
        "durationMinutes": 3
      }
    }
  ]
}
```

- For a template, supply `templateId` and `templateRevision` in the creation target. For `duplicate_service` or `update_service`, supply `serviceId` and `revision`. Creation and duplication require a date. Templates and archived services cannot be edited.
- Supply only changed service fields in `details`. Use `{}` for item-only changes and `[]` for details-only updates.
- Changes run in order. Use `update_service_item` with an original `itemId` and a partial `item` to fill a placeholder or change the arrangement, key, notes or duration. Use `remove_service_item` with an `itemId` to remove it. Use `reorder_service_items` with every remaining original ID exactly once in `itemIds` before adding new items. An added item can specify `beforeItemId` on the action.

Show the user the returned before and after plans. Wait for explicit approval, then call `apply_service_changes` with only the returned `previewId` and `confirmed: true`. The client is responsible for collecting confirmation. The server verifies the connection and the exact stored proposal. There is no separate approval dialog in Epsilon.

Previews expire after ten minutes and are bound to one connection. Up to 50 pending previews per connection are allowed. Expired previews are cleaned up on subsequent previews. Changes to the source plan or copied content can invalidate a preview. Check the current plan and request fresh approval after a conflict. If a response is lost, check the service before submitting a new proposal.

PostgreSQL stores the preview across replicas. Applying consumes the preview, saves all edits and records the user ID, application, service ID, revision, time and operation names in `mcp_plan_activity` in one transaction. This permission does not authorize editing the song library, managing people or controlling live slides.

## Song library

With **Songs and resource details**, use `list_song_folders`, `search_songs` and `get_song`. For example, ask “Find songs in D with stems but no PDF, between 90 and 120 BPM, that we haven't scheduled since January 1.”

- Use `folderId: null` for the library root. Omit the filter to search all folders.
- Combine `key`, `minBpm`, `maxBpm`, `hasTempo`, `hasDuration`, `hasChart`, `hasTrack` (practice track), `hasStems` and `hasPdf` on one arrangement. Set a flag to false to find missing resources. The key matches a chart key or a resource key. With a key selected, file flags check only that key.
- `scheduledSince` and `notScheduledSince` take inclusive ISO dates and require **Song scheduling history**. They check all visible scheduled services on or after the date, including future and archived services. `chartText` requires **ChordPro charts**.

### Optional song editing

Only administrators and users with Songs app access can edit the library. Existing grants stay unchanged.

1. In **System settings → Security → MCP integration**, enable **Songs and resource details** and **Create and edit songs and arrangements**. To allow chart replacements, also enable **ChordPro charts** and **Edit ChordPro charts**.
2. Reconnect with `epsilon.read epsilon.songs.write` and select the intended permissions. Include `epsilon.plans.write` to keep service editing on the same connection. Alternatively, create a personal token with the selected permissions.
3. Call `preview_song_changes` for one song. Review the before and after data with the user, including any `chartChanges`. After explicit approval call `apply_song_changes` with the returned `previewId` and `confirmed: true`. The same ten-minute expiration, connection binding and single-use rules apply as for Plans.

```json
{
  "target": { "action": "create_song" },
  "details": {
    "title": "Morning Song",
    "newFolderName": "Morning worship",
    "addTags": ["Opening"]
  },
  "arrangements": [
    {
      "name": "Acoustic",
      "musicalKey": "D",
      "bpm": 105,
      "keyTags": [{ "musicalKey": "E", "addTags": ["Preferred"] }]
    }
  ]
}
```

Use `details.folderId` to move into an existing folder or set it to null to return to the root. Use `addTags` and `removeTags` on the song, arrangement or key. Creation with an empty arrangements array adds Default in G.

To edit, use `target.action` of `update_song` and provide `songId` and the current `version` from `get_song` in the target. Include `arrangementId` for each existing arrangement you want to change. Omit the ID to add an arrangement with a name and key. Omitted fields are preserved. Read every page of `get_chord_chart` before sending the complete replacement in `chart`. An empty string clears it. If the song changes, read it again and request fresh approval.

Successful edits record the user, application, song, operation names and timestamp in `mcp_song_activity`. The song preview and apply tools cannot delete songs or arrangements or rename shared tags across the library.

## Uploading library files and creating pads

In **System settings → Security → MCP integration**, enable **Songs and resource details** and **Upload song resources and create pads**. Refresh tool discovery and reconnect with `epsilon.read epsilon.songs.write`, then approve both permissions. Only administrators and users with Songs access can grant uploads. A connection with existing song editing permission needs separate approval for uploads. To change tags, also grant **Create and edit songs and arrangements**.

Try asking “Add the attached stems to the Band arrangement in D, check which instruments were recognized, and tell me if any files failed.”

1. Find the arrangement with `get_song`, or use `list_pads` to find a pad. To create an empty pad, call `create_pad` with `name` and `confirmed: true` after approval. This immediately adds a pad, so check for an existing one first.
2. Confirm the files, destination, key and resource kind with the user. Call `upload_library_resources` with a fresh UUID in `requestId`, `confirmed: true`, `musicalKey`, `kind`, `files` and exactly one of `arrangementId` or `padId`. Use one batch per destination, kind and key. For arrangements, choose `pdf`, `practice` (full tracks) or `stem`. For pads use `stem`. Only arrangement stems receive instrument classifications.
3. Pass 1–64 attachments in `files`. Each needs a real `file_id`, temporary `download_url` and original `file_name` including extension. Use HTTPS links for large audio. The MCP JSON request is limited to 1 MiB. The library accepts PDF up to 100 MiB and WAV, MP3, FLAC, OGG and M4A/MP4 audio up to 1 GiB per file, subject to storage quota and client limits.
4. Poll `get_upload_status` with `batchId` every few seconds until `done`. Check `failed` even when done. Each file reports its state, bytes received and, when saved, resource ID and detected part. A null part means unclassified or inapplicable. Refresh `get_song` before previewing further changes.

### Album art

Each arrangement has one cover shared across keys. With **Songs and resource details**, use `get_song` to find the arrangement ID and its `albumArtVersion` (null if absent). Call `get_album_art` with `arrangementId` to see the image or check `hasAlbumArt`.

For an image already attached to the conversation, use `set_album_art` directly. For example, “Use this attached image as the cover for the Band arrangement of Tu Fidelidad.” The device picker is a fallback if the client cannot provide the image as a file.

With **Upload song resources and create pads**, confirm the destination and any replacement before calling `set_album_art` with `arrangementId`, an attached or generated image in `file`, and `confirmed: true`. The server accepts PNG, JPEG and WebP up to 5 MiB and crops the center to a 512 × 512 JPEG, just like Songs. You can also include one cover alongside a ZIP in the file picker. Refresh `get_song` before previewing other edits.

### Pick files inside ChatGPT

Refresh the plugin tools after upgrading. Ask “Open the Epsilon file import widget for the Band arrangement of Tu Fidelidad in E.” The agent looks up the arrangement and calls `open_device_import`. It can also target an existing pad. Opening the picker does not create resources.

1. Check the title, arrangement and key. Select **Choose from device** for a large ZIP. If the client supports it, **ChatGPT files** also lets you select files already attached to ChatGPT.
2. Review the list. A ZIP contains stems, a PDF becomes a PDF resource, and loose audio can be assigned as a stem or practice track. The widget attaches PDFs as supplied. It does not convert them to ChordPro.
3. Select **Import** and keep the widget open until it reports the saved files. Device files stream directly from your browser to the configured Epsilon MCP origin. The widget requests a single-use upload ticket per file with the private `prepare_widget_upload` tool. Each ticket expires after five minutes if unused and is bound to the file name, destination, type, key and grant.

Only **ChatGPT files** requires the host’s [file APIs](https://developers.openai.com/plugins/reference). This path uses temporary links with `import_widget_files`. If your browser cannot reach the Epsilon origin or a proxy limits the upload size, check Songs before retrying.

### Import stems from temporary download links

If a file provider can generate temporary HTTPS links, an agent can call `import_stems_from_urls` with the same upload permission. Ask the provider for a direct download link for each stem or for a single flat ZIP. Confirm the filenames, arrangement and key before importing. The source provider controls expiration. Allow enough time for every download in the queue.

Send `requestId` (a new UUID), `arrangementId` from `get_song`, `musicalKey`, `confirmed: true` and a `sources` array. Each entry has `filename` (including extension) and `url`. Use the original filename even when the link contains only an opaque identifier. The server downloads the audio directly. No ChatGPT attachment or file ID is needed. Poll `get_upload_status` with the returned `batchId`. For expired links, generate fresh links and a new request ID for the failed files.

Use narrowly scoped links that grant read access to just the intended files. The provider must be reachable over public HTTPS without additional headers, cookies or a login page. Signed links pass through the MCP client and should be treated as sensitive. Epsilon keeps them in memory during transfer and excludes them from database receipts and status responses.

### Import a multitrack from one ZIP

Select the audio files themselves when creating the ZIP. For example, `Click.wav`, `Guide.wav` and `Bass.wav` should appear immediately when you open the archive. Use a standard unencrypted ZIP with stored or Deflate-compressed audio. Avoid folders, nested archives, duplicate filenames and non-audio files. The server ignores `.DS_Store`.

Send the ZIP as the only file in `upload_library_resources` with `kind` set to `stem`. You can also drop it into **Multitrack stems** or **Pad parts** in Songs. The server accepts up to 64 files, a configurable compressed size (2,047 MiB by default under **System settings → Data Management → Media**), 1 GiB per extracted file and 4 GiB combined. Client upload limits still apply. Storage quota counts the extracted files.

Progress initially shows one ZIP download. Once the directory is read, `get_upload_status` lists the individual stems and reports extracted bytes. The server checks audio and checksums, then saves all stems together in the selected key. If a file fails, correct the ZIP and submit it again with a new request ID. No partial set is added.

### Transfer and retry behavior

The API streams files sequentially within each batch, with a five-minute HTTPS timeout per file. For individually attached files, successful files stay saved if another fails. Reuse the request UUID for an identical retry after a lost response. For failed files, reattach just those files and start a new batch. New batches clean up receipts older than 24 hours. Only the original connection can poll its receipts, including through a different API replica. Download URLs stay in memory. If the worker stops unexpectedly, unfinished files report interruption after ten minutes without progress.

## Local verification

Run against a dedicated PostgreSQL test server whose test user can create databases. The test creates and drops an isolated database, exercises consent and token rotation with simulated ChatGPT callback parameters, and runs the official TypeScript MCP client against Fastify on loopback. It does not send data to ChatGPT.

```sh
TEST_DATABASE_URL=postgres://user:password@localhost:5432/postgres NODE_ENV=test \
  pnpm --filter @church/api exec tsx --test test/mcp.test.ts
```

## Reviewing presentations

Enable **Slide text, actions and themes** and/or **Media folders and file details** in the MCP settings. Both are opt-in read permissions under `epsilon.read`. Refresh the client's tool list and reconnect to approve the new permissions. For a personal token, issue a new token. Include **Services and templates** to look up service IDs by date or name.

Slides requires Slides access and respects the controller’s service visibility. It includes projected lyrics, without granting access to source ChordPro charts, collaborators’ drafts or live controls. Media requires Media or Slides access. Administrators qualify for both but still need to grant each permission. For folder searches omit the parent or folder ID to search everywhere, or supply `null` for the root.

Try asking “Review Sunday’s presentation for empty items and slide warnings, then find video backgrounds named ocean in Media.” These read permissions alone cannot change a presentation.

## Visual design previews in chat

Enable **Slide text, actions and themes** and refresh the connected client's tool list. Ask “Propose two designs for the first lyric slide on Sunday. Show both in chat before making any changes.” The client can call `render_slide_design` for each option. It returns a 1280 × 720 JPEG image and an inline MCP Apps view. Clients decide how to display images. No public file or URL is created. The image, including any lyrics and artwork, is shared with the connected AI client.

To include images and video thumbnails, enable **Media folders and file details** and **Include Media images and video stills in slide previews**, then reconnect to approve them. Without both grants, previews omit the media and include a warning.

- `source.kind` of `concept` accepts sample text, an optional theme ID and style overrides. Use `title` for the caption outside the image.
- `item` takes a visible service ID and item ID. Choose a one-based `slideNumber` and optionally try a different style on that slide. This keeps the current text breaks.
- `preview` takes an unexpired slide or theme change preview ID from the same connection. For a theme, set `sampleText` to try specific wording. Rendering neither consumes nor applies the preview.

These static previews approximate the browser layout. They use bundled CMG fonts and substitute unavailable fonts. Video uses an existing thumbnail. PDF pages, SVG artwork, live watermarks and animations are not rendered. Raster images are limited to 16 MiB and 20 megapixels. Review the warnings and check the final presentation in Slides.

## Uploading a new background

In **System settings → Security → MCP integration**, enable **Media folders and file details** and **Upload background images and videos**. The latter is off by default and requires Media or Slides access or an administrator account. Refresh discovery and reconnect with `epsilon.read epsilon.media.write`. For editing a theme, also request `epsilon.slides.write` and select the theme editing and Slides read permissions. Enable media previews to see the new background in chat.

Try attaching a file and asking “Upload this photo to the Sunday backgrounds folder, show it on the Welcome theme, and ask me before changing the theme.”

1. After the user approves the upload, call `upload_background` with `file`, `confirmed: true`, and optionally a display `name` and an existing Media `folderId`. Omit the folder for the library root. The upload immediately creates a shared Media asset. Repeating the upload creates another asset.
2. Use the returned `backgroundMedia` object as `style.backgroundMedia` in `preview_theme_changes` or `preview_slide_changes`. Show the proposal with `render_slide_design` before asking for approval.
3. Apply only the approved preview. Declining a change leaves the uploaded asset in Media for reuse.

The tool uses [ChatGPT file inputs](https://developers.openai.com/plugins/reference). ChatGPT must expose the attached or generated image or video as a file. Other clients can send a file object with `file_id`, `download_url`, and optional `file_name` and `mime_type`. Use a temporary public HTTPS download link that works without cookies or extra headers. The server checks each redirect, accepts up to three redirects, and times out the transfer after 60 seconds. The file ID and temporary URL are not stored with the asset. Small files can also use a base64 image or video data URL within the 1 MiB MCP request limit.

Uploads use the Media library’s file checks, SVG sanitization, upload size limit, storage quota and video thumbnails. Supported formats are PNG, JPEG, GIF, WebP, SVG, MP4 and WebM.

## Editing Slides

Enable **Slide text, actions and themes** in System settings, then choose **Edit slides and backgrounds**, **Create and edit shared slide themes**, or both. Enable **Media folders and file details** to select existing images and videos. These permissions require Slides access or Admin. Refresh client discovery and reconnect requesting `epsilon.read epsilon.slides.write` alongside any other scopes you need. Approve each desired write permission individually.

- Use `get_presentation` and `get_item_slides` for IDs and the item revision. Use `preview_slide_changes` for one item. You can add text or media slides, edit ordinary text, move or remove slides, select a theme and override its style. Positions start at 1 and are evaluated in order. Omit the position to append. Selecting a theme resets previous appearance overrides. Set `themeId` to null to follow the service default. Song formatting is shared by arrangement and service type. Lyrics and their order still come from ChordPro.
- Use `list_slide_themes` and `preview_theme_changes` to create a theme from the default or another theme, rename one, or change its appearance. Review the impact on other services and outputs before approving a shared edit.
- Search for assets with `search_media`. Pass an image or video as `style.backgroundMedia`. For a solid color, set it to null and set `style.background` to a hex color. Omitted style properties are preserved.
- Show the before and after values and ask for explicit approval. Call the matching `apply_slide_changes` or `apply_theme_changes` with `previewId` and `confirmed: true`. Each preview lasts ten minutes and can be used once by the same connection. If the underlying data changes, request a new preview and approval. Applied changes are logged in `mcp_slide_activity`.

Example input for `preview_slide_changes` on an announcement item

```json
{
  "target": {
    "action": "edit_item",
    "serviceId": "11111111-1111-4111-8111-111111111111",
    "itemId": "22222222-2222-4222-8222-222222222222",
    "revision": 0
  },
  "style": { "background": "#102438", "backgroundMedia": null, "fontSize": 72 },
  "changes": [{ "action": "add_text", "text": "Welcome to Sunday worship" }]
}
```

The tools leave live control, action editing, Scripture generation, media uploads and theme deletion in Epsilon. Clear any attached actions in Slides before removing their slide.

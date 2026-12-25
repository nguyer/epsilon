# Architecture

An Epsilon instance serves a single church. The backend is a Fastify modular monolith backed by PostgreSQL. The React/Vite frontend shares domain types and validation with the API.

| Path                                                                       | Responsibility                                                             |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `apps/admin`                                                               | Browser workspace, presentation outputs, audio engine, and offline caches  |
| `apps/api`                                                                 | Authentication, domain APIs, live presentation rooms, and media processing |
| `packages/database`                                                        | Drizzle schema, PostgreSQL connection, and versioned migrations            |
| `packages/music-model`, `packages/planning-model`, `packages/slides-model` | Shared domain contracts and validation                                     |
| `packages/i18n`                                                            | Translation catalogs                                                       |
| `charts/epsilon`, `scripts`                                                | Deployment manifests, packaging, and operational checks                    |

For installation and upgrades, see [Docker images](docker-images.md), the [Helm chart](../charts/epsilon/README.md), and [storage operations](storage-operations.md). For source setup and tests, see [local development](development.md).

## Plans and scheduling

Services contain ordered song and non-song items. A song item points to a library arrangement and a scheduled key. ChordPro belongs to the arrangement. PDFs, practice tracks, and multitrack stems can be attached for a specific key. Service templates can store the order, reusable slide setup, required groups and roles, and default people. Assignments copied from a template start unconfirmed in the new service.

Plan mutations check a service revision in a transaction. Reordering requires an exact permutation of the current items. The Slides controller reuses the planning operations for edits to the service order and requires Plans access for them. Staffing uses separate revision checks and lets assigned users confirm or decline from their dashboard. Service dates use the church calendar configured under **System Settings → Language and location**. The deployment’s `TZ` supplies the default until a time zone is saved.

Template schedules fill a rolling window when saved, at server startup, and at local midnight. PostgreSQL stores the rules and enforces one service per template occurrence across app replicas. All replicas read the saved time zone from PostgreSQL. Use the same deployment `TZ` on each replica when relying on the default. Services created from templates before occurrence tracking was added have no recorded template link. System Settings controls automatic archiving of past services. It defaults to one calendar month, and administrators can apply the saved rule immediately.

Service types provide default slide themes. Scheduling from a template copies its items and slide setup into the new service. Later template edits leave those copies intact. Required roles belong to the service and can be repeated. Dashboard responses stay visible until the service has passed. Plans uses aggregate staffing status to distinguish declined, unfilled, unconfirmed, and confirmed assignments.

## Accounts and permissions

Signed-in users share an identity across apps. Admins have all app grants and access to System settings. Regular users receive app grants individually. The API checks those grants and service visibility even for direct requests. Cross-app reads provide the data a granted app needs, such as the charts and audio for a service.

Account details, profile pictures, and passwords are managed through authenticated endpoints. Password changes rotate sessions and revoke older sessions. Profile and arrangement artwork are stored in PostgreSQL. An account with People access can manage regular accounts and memberships. Administrator creation, promotion, and other privileged account changes require an Admin. Audience and confidence displays use output routes separate from the editable controller. See [administrator initialization](storage-operations.md#administrator-initialization) before exposing a new hosted instance.

## Slides and media

Slides resolve song text from ChordPro and combine it with service items, slide breaks, and theme settings. Formatting and other edits use revision checks. Live cues go over WebSockets to other controllers and output windows. The server keeps live output state separate from drafts. Connected presentations use a single timing authority for automatic slides and cues. Local previews and cached presentations can run independently of network latency.

Song formatting can be reused for an arrangement within a service type. Structural chart changes can suspend saved custom breaks until an editor reviews them. Chord-only sections can leave the audience lyrics blank while keeping chord information on the confidence monitor. Themes set the typography, backgrounds, and content and background transitions. The editor supports slide loops, countdowns, live audio actions, and watermarks. PowerPoint export retains editable text and image layers and omits video.

The slide worker prioritizes assets for the live or first slide before preparing the rest of the selected deck. Cached presentation assets can be reused across services. Bundled CMG Sans faces are available locally. Optional Google Fonts are fetched on demand and can be cached for presentation use.

Media references use stable IDs and continue to work after a rename or move. The server generates video thumbnails with FFmpeg. Trash can retain deleted media, folders, songs, arrangements, and resources. Permanent deletion respects song and arrangement references from services and templates. Restoring a parent preserves earlier individual deletions. Cleanup handles file removal separately from the database transaction and can retry failed deletions. See [storage operations](storage-operations.md) for filesystem and S3 configuration, quotas, and backups.

## Charts and audio

The chart reader lays out ChordPro into pages, keeps chords aligned with lyrics, and supports fixed-page PDFs. Transpose and annotations are personal changes. The reader uses native horizontal scrolling with nearby pages prepared in advance.

The browser’s Web Audio clock drives synchronized stem playback. PCM WAV stems stream in bounded byte ranges, and boundary fades join adjacent chunks on the shared timeline. Compressed formats may require full decoding, so memory use and codec support depend on the source files and device. Stems should be exported from the same timeline, including leading silence.

The shared gain setting applies to a specific arrangement key’s multitrack. Personal volume, mute, solo, and output routing are stored separately for Charts and Slides. The engine uses the outputs advertised by the browser and interface, and falls back to an available route when a saved output is absent. The saved route is kept for future sessions. In Slides, a controller explicitly takes audio ownership and follows live slide cues.

## Offline behavior

The production service worker caches the app shell. Account-scoped IndexedDB stores hold service-specific charts, PDFs, preferences, presentations, and prepared presentation assets. The shell cache and private service data have separate lifecycles. Service copies expire after two weeks without use.

In Charts, audio downloads are managed separately from cached service data. Source byte blocks persist in IndexedDB and are partitioned by account and origin. Decoded startup buffers are temporary. Reconnection refreshes service data and reconciles personal offline chart changes. In Slides, local presentation cues can drive output windows in the same browser and storage context. Server-based collaboration and synchronization resume when connected. Prepare and verify the service in the browser or installed app that will be used. Browser storage can differ by origin, account, browser, and installation, and is subject to device limits and eviction. The shell stages updates in the background so open sessions can keep their current assets until the app is reopened.

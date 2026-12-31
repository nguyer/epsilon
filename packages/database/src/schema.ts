import {
  bigint,
  pgTable,
  primaryKey,
  customType,
  boolean,
  type AnyPgColumn,
  uuid,
  text,
  integer,
  real,
  timestamp,
  index,
  uniqueIndex,
  check,
  date,
  jsonb,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
const binary = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});
export const songFolders = pgTable(
  "song_folders",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
  },
  (t) => [uniqueIndex("song_folder_name").on(sql`lower(${t.name})`)],
);
export const songs = pgTable("songs", {
  folderId: uuid("folder_id").references(() => songFolders.id, {
    onDelete: "set null",
  }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  id: uuid().primaryKey().defaultRandom(),
  title: text().notNull(),
  author: text().notNull().default(""),
  lyrics: text().notNull().default(""),
  ccli: text().notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const arrangements = pgTable(
  "arrangements",
  {
    id: uuid().primaryKey().defaultRandom(),
    songId: uuid("song_id")
      .notNull()
      .references(() => songs.id, { onDelete: "cascade" }),
    name: text().notNull(),
    musicalKey: text("musical_key").notNull(),
    bpm: integer(),
    timeSignature: text("time_signature").notNull().default("4/4"),
    chart: text().notNull().default(""),
    playbackGainDb: real("playback_gain_db").notNull().default(0),
    stemGainDbByKey: jsonb("stem_gain_db_by_key")
      .$type<Partial<Record<string, number>>>()
      .notNull()
      .default({}),
    durationSeconds: integer("duration_seconds"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("arrangement_song_idx").on(t.songId),
    check(
      "arrangement_duration_range",
      sql`${t.durationSeconds} between 0 and 14400`,
    ),
    check(
      "arrangement_playback_gain",
      sql`${t.playbackGainDb} between -24 and 12`,
    ),
    check("bpm_range", sql`${t.bpm} between 20 and 300`),
  ],
);
export const slideTimings = pgTable(
  "slide_timings",
  {
    arrangementId: uuid("arrangement_id")
      .notNull()
      .references(() => arrangements.id, { onDelete: "cascade" }),
    musicalKey: text("musical_key").notNull(),
    trackId: text("track_id").notNull(),
    setId: uuid("set_id").defaultRandom().notNull(),
    revision: integer().notNull(),
    markers: jsonb()
      .$type<{ ms: number; line: number; text: string }[]>()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.arrangementId, t.musicalKey, t.trackId] })],
);

export const arrangementArtwork = pgTable("arrangement_artwork", {
  arrangementId: uuid("arrangement_id")
    .primaryKey()
    .references(() => arrangements.id, { onDelete: "cascade" }),
  version: text().notNull(),
  image: binary("image").notNull(),
});
export const pads = pgTable("pads", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
});
export const resources = pgTable(
  "resources",
  {
    id: uuid().primaryKey().defaultRandom(),
    musicalKey: text("musical_key").notNull(),
    arrangementId: uuid("arrangement_id").references(() => arrangements.id, {
      onDelete: "cascade",
    }),
    padId: uuid("pad_id").references(() => pads.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    part: text(),
    name: text().notNull(),
    storageKey: text("storage_key").notNull().unique(),
    mime: text().notNull(),
    bytes: integer().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    trashedWithArrangement: boolean("trashed_with_arrangement")
      .notNull()
      .default(false),
  },
  (t) => [
    index("resource_arrangement_idx").on(t.arrangementId),
    index("resource_pad_idx").on(t.padId),
    check(
      "resource_owner",
      sql`(${t.arrangementId} is not null and ${t.padId} is null) or (${t.arrangementId} is null and ${t.padId} is not null and ${t.kind} = 'stem')`,
    ),
    check(
      "resource_part",
      sql`${t.part} is null or (${t.kind} = 'stem' and ${t.part} in ('click','guide','reference','acoustic-guitar','electric-guitar','bass','drums','percussion','piano','keys','strings','brass','woodwinds','background-vocals','tenor','alto','fx'))`,
    ),
    check(
      "pad_resource_uncategorized",
      sql`${t.padId} is null or ${t.part} is null`,
    ),
    check("resource_kind", sql`${t.kind} in ('pdf','stem','practice')`),
  ],
);

// Each row is one use of a tag. The catalog is derived from these rows.
export const libraryTags = pgTable(
  "library_tags",
  {
    id: uuid().primaryKey().defaultRandom(),
    songId: uuid("song_id")
      .notNull()
      .references(() => songs.id, { onDelete: "cascade" }),
    arrangementId: uuid("arrangement_id").references(() => arrangements.id, {
      onDelete: "cascade",
    }),
    musicalKey: text("musical_key"),
    name: text().notNull(),
    normalizedName: text("normalized_name").notNull(),
    color: text(),
  },
  (t) => [
    index("library_tag_song_idx").on(t.songId),
    index("library_tag_name_idx").on(t.normalizedName),
    check("library_tag_color", sql`${t.color} ~ '^#[0-9a-f]{6}$'`),
    uniqueIndex("library_tag_song_unique")
      .on(t.songId, t.normalizedName)
      .where(sql` ${t.arrangementId} is null`),
    uniqueIndex("library_tag_arrangement_unique")
      .on(t.arrangementId, t.normalizedName)
      .where(sql` ${t.arrangementId} is not null and ${t.musicalKey} is null`),
    uniqueIndex("library_tag_key_unique")
      .on(t.arrangementId, t.musicalKey, t.normalizedName)
      .where(sql` ${t.musicalKey} is not null`),
    check(
      "library_tag_key_requires_arrangement",
      sql` ${t.musicalKey} is null or ${t.arrangementId} is not null`,
    ),
  ],
);

export const serviceTypes = pgTable(
  "service_types",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    defaultThemeId: uuid("default_theme_id")
      .notNull()
      .references(() => slideThemes.id, { onDelete: "restrict" }),
    slideOutputs: jsonb("slide_outputs"),
    revision: integer().notNull().default(1),
  },
  (t) => [uniqueIndex("service_type_name").on(sql`lower(${t.name})`)],
);
export const services = pgTable(
  "services",
  {
    id: uuid().primaryKey().defaultRandom(),
    title: text().notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    serviceDate: date("service_date", { mode: "string" }),
    sourceTemplateId: uuid("source_template_id").references(
      (): AnyPgColumn => services.id,
      { onDelete: "set null" },
    ),
    templateOccurrenceDate: date("template_occurrence_date", {
      mode: "string",
    }),
    restoredFromArchive: boolean("restored_from_archive")
      .notNull()
      .default(false),
    isTemplate: boolean("is_template").notNull().default(false),
    serviceTypeId: uuid("service_type_id").references(() => serviceTypes.id, {
      onDelete: "restrict",
    }),
    startTime: text("start_time"),
    location: text().notNull().default(""),
    notes: text().notNull().default(""),
    revision: integer().notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("service_date_idx").on(t.serviceDate),
    uniqueIndex("service_template_occurrence").on(
      t.sourceTemplateId,
      t.templateOccurrenceDate,
    ),
    check(
      "service_schedule",
      sql`(${t.isTemplate} and ${t.serviceDate} is null and ${t.serviceTypeId} is not null) or (not ${t.isTemplate} and ${t.serviceDate} is not null)`,
    ),
    check("service_revision_positive", sql`${t.revision}>0`),
    check(
      "service_time_format",
      sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
);
export const templateSchedules = pgTable("template_schedules", {
  templateId: uuid("template_id")
    .primaryKey()
    .references(() => services.id, { onDelete: "cascade" }),
  schedule: jsonb().notNull(),
});
export const serviceItems = pgTable(
  "service_items",
  {
    id: uuid().primaryKey().defaultRandom(),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    kind: text().notNull(),
    placeholder: boolean().notNull().default(false),
    title: text().notNull().default(""),
    arrangementId: uuid("arrangement_id").references(() => arrangements.id, {
      onDelete: "restrict",
    }),
    scheduledKey: text("scheduled_key"),
    notes: text().notNull().default(""),
    durationMinutes: integer("duration_minutes").notNull().default(0),
  },
  (t) => [
    index("service_item_order_idx").on(t.serviceId, t.position),
    check("service_item_position_nonnegative", sql`${t.position}>=0`),
    check(
      "service_item_duration_range",
      sql`${t.durationMinutes} between 0 and 240`,
    ),
    check(
      "service_item_kind",
      sql`${t.kind} in ('song','prayer','reading','announcement','message','other')`,
    ),
    check(
      "service_item_arrangement",
      sql`(${t.kind}='song' and ((${t.arrangementId} is not null and not ${t.placeholder}) or (${t.arrangementId} is null and ${t.placeholder}))) or (${t.kind}<>'song' and ${t.arrangementId} is null and not ${t.placeholder})`,
    ),
    check(
      "service_item_title",
      sql`${t.kind}='song' or length(trim(${t.title}))>0`,
    ),
  ],
);

// Projection settings are separate from the library's authoritative lyrics.
export const slideOperators = pgTable(
  "slide_operators",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    mustChangePassword: boolean("must_change_password")
      .notNull()
      .default(false),
    showAllServices: boolean("show_all_services").notNull().default(false),
    chartsShowAlbumArt: boolean("charts_show_album_art")
      .notNull()
      .default(true),
    appearanceTheme: text("appearance_theme")
      .$type<"light" | "dark" | "system">()
      .notNull()
      .default("system"),
    appearanceAccentColor: text("appearance_accent_color"),
    slidesAccentColor: text("slides_accent_color"),
    chartsAccentColor: text("charts_accent_color"),
    chartsChordsUseAccentColor: boolean("charts_chords_use_accent_color")
      .notNull()
      .default(true),
    photoData: binary("photo_data"),
    photoVersion: uuid("photo_version"),
    language: text("language").$type<"en" | "es">(),
    firstName: text("first_name").notNull().default(""),
    lastName: text("last_name").notNull().default(""),
    userType: text("user_type").notNull().default("User"),
    appAccess: jsonb("app_access").$type<string[]>().notNull().default([]),
    enabled: boolean().notNull().default(true),
  },
  (t) => [
    check(
      "user_photo_valid",
      sql`(${t.photoData} is null and ${t.photoVersion} is null) or (${t.photoData} is not null and ${t.photoVersion} is not null and octet_length(${t.photoData}) between 1 and 524288)`,
    ),
    check(
      "user_appearance_theme",
      sql`${t.appearanceTheme} in ('light', 'dark', 'system')`,
    ),
    check(
      "user_language_supported",
      sql`${t.language} is null or ${t.language} in ('en','es')`,
    ),
  ],
);
export const slideSessions = pgTable("slide_sessions", {
  rememberMe: boolean("remember_me").notNull().default(false),
  tokenHash: text("token_hash").primaryKey(),
  operatorId: uuid("operator_id")
    .notNull()
    .references(() => slideOperators.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
// Only hashes of the short-lived code and rotating OAuth credentials are persisted.
export const mcpClients = pgTable("mcp_clients", {
  id: text().primaryKey(),
  name: text().notNull(),
  redirects: text().array().notNull(),
  kind: text().notNull(),
  approved: boolean().notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
// Consent form defaults only. Access always requires a live grant.
export const mcpConsentPreferences = pgTable(
  "mcp_consent_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => slideOperators.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => mcpClients.id, { onDelete: "cascade" }),
    resource: text().notNull(),
    choices: jsonb().notNull().$type<Record<string, boolean>>(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId, t.resource] })],
);
export const mcpGrants = pgTable(
  "mcp_grants",
  {
    // Only legacy connections retain their original sign-out behavior.
    sessionHash: text("session_hash").references(
      () => slideSessions.tokenHash,
      { onDelete: "cascade" },
    ),
    id: uuid().defaultRandom().notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => slideOperators.id, { onDelete: "cascade" }),
    clientId: text("client_id").references(() => mcpClients.id, {
      onDelete: "cascade",
    }),
    name: text().notNull(),
    redirectUri: text("redirect_uri"),
    permissions: text().array().notNull(),
    // A narrower refresh applies to this access token only.
    accessPermissions: text("access_permissions").array(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    resource: text().notNull(),
    codeHash: text("code_hash").primaryKey(),
    challenge: text(),
    codeExpires: timestamp("code_expires", { withTimezone: true }).notNull(),
    accessHash: text("access_hash").unique(),
    accessExpires: timestamp("access_expires", { withTimezone: true }),
    refreshHash: text("refresh_hash").unique(),
  },
  (t) => [index("mcp_user_idx").on(t.userId)],
);
export const mcpPlanPreviews = pgTable(
  "mcp_plan_previews",
  {
    id: uuid().primaryKey().defaultRandom(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => mcpGrants.id, { onDelete: "cascade" }),
    changes: jsonb().notNull(),
    fingerprint: text().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("mcp_preview_expiry").on(t.expiresAt),
    index("mcp_preview_grant").on(t.grantId),
  ],
);
// Audit entries survive disconnection. Don't retain notes or credentials here.
export const mcpPlanActivity = pgTable("mcp_plan_activity", {
  previewId: uuid("preview_id").primaryKey(),
  userId: uuid("user_id").notNull(),
  clientId: text("client_id"),
  application: text().notNull(),
  serviceId: uuid("service_id").notNull(),
  revision: integer().notNull(),
  operations: text().array().notNull(),
  appliedAt: timestamp("applied_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const mcpUploads = pgTable(
  "mcp_uploads",
  {
    id: uuid().primaryKey().defaultRandom(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => mcpGrants.id, { onDelete: "cascade" }),
    requestId: uuid("request_id").notNull(),
    fingerprint: text().notNull(),
    target: jsonb().notNull(),
    files: jsonb().notNull().$type<
      Array<{
        name: string;
        state:
          | "queued"
          | "downloading"
          | "extracting"
          | "staged"
          | "saved"
          | "failed";
        bytes: number;
        resourceId?: string;
        part?: string | null;
        error?: string;
      }>
    >(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("mcp_uploads_grant_id_request_id_key").on(
      t.grantId,
      t.requestId,
    ),
  ],
);

export const mcpSongActivity = pgTable("mcp_song_activity", {
  previewId: uuid("preview_id").primaryKey(),
  userId: uuid("user_id").notNull(),
  clientId: text("client_id"),
  application: text().notNull(),
  songId: uuid("song_id").notNull(),

  operations: text().array().notNull(),
  appliedAt: timestamp("applied_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const mcpSlideActivity = pgTable("mcp_slide_activity", {
  previewId: uuid("preview_id").primaryKey(),
  userId: uuid("user_id").notNull(),
  clientId: text("client_id"),
  application: text().notNull(),
  target: text().notNull(),
  revision: integer().notNull(),

  operations: text().array().notNull(),
  appliedAt: timestamp("applied_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const slideRecords = pgTable("slide_records", {
  key: text().primaryKey(),
  revision: integer().notNull().default(1),
  data: jsonb().notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Shared catalog for projection media, independent of songs and services.
export const mediaFolders = pgTable(
  "media_folders",
  {
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    id: uuid().primaryKey().defaultRandom(),
    parentId: uuid("parent_id").references((): AnyPgColumn => mediaFolders.id, {
      onDelete: "restrict",
    }),
    name: text().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("media_folder_sibling_name").on(
      sql`COALESCE(${t.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`lower(${t.name})`,
    ),
    check("media_folder_name", sql`length(trim(${t.name})) between 1 and 100`),
  ],
);
export const mediaAssets = pgTable(
  "media_assets",
  {
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    id: uuid().primaryKey().defaultRandom(),
    folderId: uuid("folder_id").references(() => mediaFolders.id, {
      onDelete: "restrict",
    }),
    name: text().notNull(),
    kind: text().notNull(),
    mime: text().notNull(),
    bytes: bigint({ mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("media_folder_assets_idx").on(t.folderId),
    check(
      "media_asset_kind",
      sql`${t.kind} in ('image','video','pdf','audio')`,
    ),
    check("media_asset_bytes", sql`${t.bytes}>0`),
  ],
);

export const slideThemes = pgTable(
  "slide_themes",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    style: jsonb().notNull(),
    revision: integer().notNull().default(1),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("slide_theme_name_idx").on(sql`lower(${t.name})`),
    check("slide_theme_revision", sql`${t.revision}>0`),
  ],
);

// People: membership and ministry roles are independent of application permissions.
export const peopleGroups = pgTable("people_groups", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull().unique(),
});
export const groupRoles = pgTable(
  "group_roles",
  {
    id: uuid().primaryKey().defaultRandom(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => peopleGroups.id, { onDelete: "cascade" }),
    name: text().notNull(),
  },
  (t) => [uniqueIndex("group_role_name").on(t.groupId, sql`lower(${t.name})`)],
);
export const groupMembers = pgTable(
  "group_members",
  {
    id: uuid().primaryKey().defaultRandom(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => peopleGroups.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => slideOperators.id, { onDelete: "cascade" }),
    roleIds: jsonb("role_ids").$type<string[]>().notNull().default([]),
  },
  (t) => [uniqueIndex("group_member_unique").on(t.groupId, t.userId)],
);

export const slideThemeCatalog = pgTable("slide_theme_catalog", {
  id: text().primaryKey(),
  revision: integer().notNull().default(1),
});

export const audioUserDefaults = pgTable(
  "audio_user_defaults",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => slideOperators.id, { onDelete: "cascade" }),
    app: text("app", { enum: ["charts", "slides"] })
      .notNull()
      .default("charts"),
    routes: jsonb("routes").notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "audio_user_defaults_app_pk",
      columns: [t.userId, t.app],
    }),
    check("audio_user_defaults_app", sql`${t.app} in ('charts','slides')`),
  ],
);
export const audioArrangementPreferences = pgTable(
  "audio_arrangement_preferences",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => slideOperators.id, { onDelete: "cascade" }),
    arrangementId: uuid("arrangement_id")
      .notNull()
      .references(() => arrangements.id, { onDelete: "cascade" }),
    app: text("app", { enum: ["charts", "slides"] })
      .notNull()
      .default("charts"),
    data: jsonb("data").notNull().default({ master: 1, tracks: {} }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("audio_arrangement_user_app_unique").on(
      t.userId,
      t.arrangementId,
      t.app,
    ),
    check(
      "audio_arrangement_preferences_app",
      sql`${t.app} in ('charts','slides')`,
    ),
  ],
);

export const chartArrangementPreferences = pgTable(
  "chart_arrangement_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => slideOperators.id, { onDelete: "cascade" }),
    arrangementId: uuid("arrangement_id")
      .notNull()
      .references(() => arrangements.id, { onDelete: "cascade" }),
    document: text(),
    track: text(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.arrangementId] })],
);

export const chartItemPreferences = pgTable(
  "chart_item_preferences",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => slideOperators.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => serviceItems.id, { onDelete: "cascade" }),
    capo: integer().notNull().default(0),
  },
  (t) => [
    uniqueIndex("chart_item_user_unique").on(t.userId, t.itemId),
    check("chart_capo_range", sql`${t.capo} between 0 and 12`),
  ],
);

export const chartAnnotations = pgTable(
  "chart_annotations",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => slideOperators.id, { onDelete: "cascade" }),
    arrangementId: uuid("arrangement_id")
      .notNull()
      .references(() => arrangements.id, { onDelete: "cascade" }),
    document: text().notNull(),
    id: uuid().notNull(),
    data: jsonb().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.arrangementId, t.document, t.id] }),
  ],
);

export const systemSettings = pgTable(
  "system_settings",
  {
    id: text().primaryKey().default("church"),
    churchName: text("church_name"),
    defaultLanguage: text("default_language")
      .$type<"en" | "es">()
      .notNull()
      .default("en"),
    mcp: jsonb("mcp"),
    minimumPasswordLength: integer("minimum_password_length")
      .notNull()
      .default(8),
    stemZipUploadLimitMb: integer("stem_zip_upload_limit_mb")
      .notNull()
      .default(2047),
    mediaUploadLimitMb: integer("media_upload_limit_mb").notNull().default(100),
    allowAllServices: boolean("allow_all_services").notNull().default(false),
    autoArchiveServices: boolean("auto_archive_services")
      .notNull()
      .default(true),
    archiveAfter: integer("archive_after").notNull().default(1),
    archiveUnit: text("archive_unit")
      .$type<"days" | "weeks" | "months">()
      .notNull()
      .default("months"),
    timeZone: text("time_zone"),
    fixedUtcOffset: integer("fixed_utc_offset"),
    loginLogo: binary("login_logo"),
    loginLogoMime: text("login_logo_mime"),
    darkLoginLogo: binary("dark_login_logo"),
    darkLoginLogoMime: text("dark_login_logo_mime"),
  },
  (t) => [
    check(
      "system_password_length_range",
      sql`${t.minimumPasswordLength} between 1 and 200`,
    ),
    check(
      "system_stem_zip_upload_limit_range",
      sql`${t.stemZipUploadLimitMb} between 1 and 4096`,
    ),
    check("system_media_upload_limit_range", sql`${t.mediaUploadLimitMb} > 0`),
    check("system_archive_age_range", sql`${t.archiveAfter} between 1 and 365`),
    check(
      "system_archive_unit",
      sql`${t.archiveUnit} in ('days','weeks','months')`,
    ),
    check(
      "system_fixed_utc_offset_range",
      sql`${t.fixedUtcOffset} between -720 and 840`,
    ),
    check("system_settings_singleton", sql`${t.id} = 'church'`),
    check(
      "system_language_supported",
      sql`${t.defaultLanguage} in ('en','es')`,
    ),
  ],
);

// Durable cleanup queue: remove bytes after the metadata transaction commits.
// Retried when Trash is emptied; no idle polling or disk writes.
export const mediaFileDeletions = pgTable("media_file_deletions", {
  key: text().primaryKey(),
});

// Scheduling requirements belong to a service, optionally to one item in it.
export const serviceGroups = pgTable(
  "service_groups",
  {
    id: uuid().primaryKey().defaultRandom(),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    groupId: uuid("group_id")
      .notNull()
      .references(() => peopleGroups.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("service_group_unique").on(t.serviceId, t.groupId)],
);
export const serviceAssignments = pgTable(
  "service_assignments",
  {
    id: uuid().primaryKey().defaultRandom(),
    serviceGroupId: uuid("service_group_id")
      .notNull()
      .references(() => serviceGroups.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => groupRoles.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => slideOperators.id, {
      onDelete: "set null",
    }),
    status: text()
      .$type<"Unconfirmed" | "Confirmed" | "Declined">()
      .notNull()
      .default("Unconfirmed"),
    revision: integer().notNull().default(1),
    invitedAt: timestamp("invited_at", { withTimezone: true }),
  },
  (t) => [
    index("service_assignment_user_idx").on(t.userId),
    check(
      "service_assignment_status",
      sql`${t.status} in ('Unconfirmed','Confirmed','Declined')`,
    ),
    check("service_assignment_revision", sql`${t.revision} > 0`),
  ],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => slideOperators.id, { onDelete: "cascade" }),
    endpoint: text().notNull().unique(),
    p256dh: text().notNull(),
    authSecret: text("auth_secret").notNull(),
    sessionHash: text("session_hash").notNull(),
  },
  (t) => [
    index("push_subscription_user_idx").on(t.userId),
    index("push_subscription_session_idx").on(t.sessionHash),
  ],
);

export const assignmentPushJobs = pgTable(
  "assignment_push_jobs",
  {
    id: uuid().primaryKey().defaultRandom(),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => pushSubscriptions.id, { onDelete: "cascade" }),
    slots: jsonb()
      .$type<{ id: string; revision: number; reminder: boolean }[]>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    runAfter: timestamp("run_after", { withTimezone: true })
      .notNull()
      .defaultNow(),
    attempts: integer().notNull().default(0),
  },
  (t) => [index("assignment_push_due_idx").on(t.runAfter)],
);

export const scriptureTranslations = pgTable("scripture_translations", {
  id: text().primaryKey(),
  language: text().notNull(),
  title: text().notNull(),
  storageKey: uuid("storage_key").notNull().unique(),
  bytes: integer().notNull(),
});

export const fileTransfers = pgTable("file_transfers", {
  id: uuid().primaryKey(),
  owner: uuid().notNull(),
  spec: jsonb().notNull(),
  received: bigint({ mode: "number" }).notNull().default(0),
  parts: jsonb().$type<string[]>().notNull().default([]),
  done: boolean().notNull().default(false),
  cancelled: boolean().notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const collaborationSigners = pgTable("collaboration_signers", {
  id: text().primaryKey(),
  privateKey: text("private_key").notNull(),
});

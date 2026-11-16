import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
export const songs = pgTable("songs", {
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
  },
  (t) => [
    index("arrangement_song_idx").on(t.songId),
    check("bpm_range", sql`${t.bpm} between 20 and 300`),
  ],
);
export const resources = pgTable(
  "resources",
  {
    id: uuid().primaryKey().defaultRandom(),
    arrangementId: uuid("arrangement_id")
      .notNull()
      .references(() => arrangements.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    source: text(),
    name: text().notNull(),
    storageKey: text("storage_key").notNull().unique(),
    mime: text().notNull(),
    bytes: integer().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("resource_arrangement_idx").on(t.arrangementId),
    check("resource_kind", sql`${t.kind} in ('pdf','stem')`),
    check(
      "resource_source",
      sql`(${t.kind} = 'pdf' and ${t.source} is null) or (${t.kind} = 'stem' and ${t.source} in ('existing','self-recorded') and ${t.source} is not null)`,
    ),
  ],
);

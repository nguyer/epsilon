CREATE TABLE "arrangements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"song_id" uuid NOT NULL,
	"name" text NOT NULL,
	"musical_key" text NOT NULL,
	"bpm" integer,
	"time_signature" text DEFAULT '4/4' NOT NULL,
	"chart" text DEFAULT '' NOT NULL,
	CONSTRAINT "bpm_range" CHECK ("arrangements"."bpm" between 20 and 300)
);
--> statement-breakpoint
CREATE TABLE "resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"arrangement_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source" text,
	"name" text NOT NULL,
	"storage_key" text NOT NULL,
	"mime" text NOT NULL,
	"bytes" integer NOT NULL,
	CONSTRAINT "resources_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "resource_kind" CHECK ("resources"."kind" in ('pdf','stem')),
	CONSTRAINT "resource_source" CHECK (("resources"."kind" = 'pdf' and "resources"."source" is null) or ("resources"."kind" = 'stem' and "resources"."source" in ('existing','self-recorded') and "resources"."source" is not null))
);
--> statement-breakpoint
CREATE TABLE "songs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"author" text DEFAULT '' NOT NULL,
	"lyrics" text DEFAULT '' NOT NULL,
	"ccli" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "arrangements" ADD CONSTRAINT "arrangements_song_id_songs_id_fk" FOREIGN KEY ("song_id") REFERENCES "public"."songs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resources_arrangement_id_arrangements_id_fk" FOREIGN KEY ("arrangement_id") REFERENCES "public"."arrangements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "arrangement_song_idx" ON "arrangements" USING btree ("song_id");--> statement-breakpoint
CREATE INDEX "resource_arrangement_idx" ON "resources" USING btree ("arrangement_id");
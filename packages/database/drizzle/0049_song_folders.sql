CREATE TABLE "song_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "songs" ADD COLUMN "folder_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "song_folder_name" ON "song_folders" USING btree (lower("name"));--> statement-breakpoint
ALTER TABLE "songs" ADD CONSTRAINT "songs_folder_id_song_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."song_folders"("id") ON DELETE set null ON UPDATE no action;
CREATE TABLE "media_file_deletions" (
	"key" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "media_folders" ADD COLUMN "deleted_at" timestamp with time zone;
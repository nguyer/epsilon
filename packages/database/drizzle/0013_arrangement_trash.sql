ALTER TABLE "arrangements" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "resources" ADD COLUMN "trashed_with_arrangement" boolean DEFAULT false NOT NULL;
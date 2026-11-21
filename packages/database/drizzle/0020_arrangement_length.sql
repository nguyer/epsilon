ALTER TABLE "arrangements" ADD COLUMN "duration_seconds" integer;
--> statement-breakpoint
UPDATE "arrangements" AS a SET "duration_seconds" = s."duration_seconds" FROM "songs" AS s WHERE a."song_id" = s."id";
--> statement-breakpoint
ALTER TABLE "arrangements" ADD CONSTRAINT "arrangement_duration_range" CHECK ("duration_seconds" BETWEEN 0 AND 14400);
--> statement-breakpoint
ALTER TABLE "songs" DROP COLUMN "duration_seconds";

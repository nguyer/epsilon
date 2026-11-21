ALTER TABLE "songs" ADD COLUMN "duration_seconds" integer;
ALTER TABLE "songs" ADD CONSTRAINT "song_duration_range" CHECK ("duration_seconds" BETWEEN 0 AND 14400);

ALTER TABLE "media_assets" ALTER COLUMN "bytes" TYPE bigint;
--> statement-breakpoint
ALTER TABLE "system_settings" DROP CONSTRAINT "system_media_upload_limit_range",
  ADD CONSTRAINT "system_media_upload_limit_range" CHECK ("media_upload_limit_mb" > 0);

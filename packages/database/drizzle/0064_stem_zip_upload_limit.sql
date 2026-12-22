ALTER TABLE "system_settings"
  ADD COLUMN "stem_zip_upload_limit_mb" integer DEFAULT 2047 NOT NULL,
  ADD CONSTRAINT "system_stem_zip_upload_limit_range"
    CHECK ("stem_zip_upload_limit_mb" BETWEEN 1 AND 4096);

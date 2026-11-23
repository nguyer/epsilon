CREATE TABLE "system_settings" (
 "id" text PRIMARY KEY DEFAULT 'church' NOT NULL,
 "default_language" text DEFAULT 'en' NOT NULL,
 CONSTRAINT "system_settings_singleton" CHECK ("id" = 'church'),
 CONSTRAINT "system_language_supported" CHECK ("default_language" IN ('en','es'))
);
--> statement-breakpoint
ALTER TABLE "slide_operators" ADD COLUMN "language" text;
--> statement-breakpoint
ALTER TABLE "slide_operators" ADD CONSTRAINT "user_language_supported" CHECK ("language" IS NULL OR "language" IN ('en','es'));

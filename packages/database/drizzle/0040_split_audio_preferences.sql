ALTER TABLE "audio_arrangement_preferences" ADD COLUMN "app" text DEFAULT 'charts' NOT NULL;--> statement-breakpoint
ALTER TABLE "audio_user_defaults" ADD COLUMN "app" text DEFAULT 'charts' NOT NULL;--> statement-breakpoint
DROP INDEX "audio_arrangement_user_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "audio_arrangement_user_app_unique" ON "audio_arrangement_preferences" USING btree ("user_id","arrangement_id","app");--> statement-breakpoint
ALTER TABLE "audio_user_defaults" DROP CONSTRAINT "audio_user_defaults_pkey";--> statement-breakpoint
ALTER TABLE "audio_user_defaults" ADD CONSTRAINT "audio_user_defaults_app_pk" PRIMARY KEY("user_id","app");--> statement-breakpoint
ALTER TABLE "audio_arrangement_preferences" ADD CONSTRAINT "audio_arrangement_preferences_app" CHECK ("audio_arrangement_preferences"."app" in ('charts','slides'));--> statement-breakpoint
ALTER TABLE "audio_user_defaults" ADD CONSTRAINT "audio_user_defaults_app" CHECK ("audio_user_defaults"."app" in ('charts','slides'));--> statement-breakpoint
INSERT INTO "audio_user_defaults" ("user_id", "app", "routes", "updated_at")
SELECT "user_id", 'slides', "routes", "updated_at" FROM "audio_user_defaults" WHERE "app" = 'charts';--> statement-breakpoint
INSERT INTO "audio_arrangement_preferences" ("user_id", "arrangement_id", "app", "data", "updated_at")
SELECT "user_id", "arrangement_id", 'slides', "data", "updated_at" FROM "audio_arrangement_preferences" WHERE "app" = 'charts';

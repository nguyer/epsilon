CREATE TABLE "slide_theme_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"default_theme_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "slide_themes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"style" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slide_theme_revision" CHECK ("slide_themes"."revision">0)
);
--> statement-breakpoint
ALTER TABLE "slide_theme_settings" ADD CONSTRAINT "slide_theme_settings_default_theme_id_slide_themes_id_fk" FOREIGN KEY ("default_theme_id") REFERENCES "public"."slide_themes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "slide_theme_name_idx" ON "slide_themes" USING btree (lower("name"));
--> statement-breakpoint
INSERT INTO "slide_themes" ("id","name","style","updated_by") VALUES ('00000000-0000-4000-8000-000000000001','Church default','{}'::jsonb,'system');
--> statement-breakpoint
INSERT INTO "slide_theme_settings" ("id","default_theme_id") VALUES ('church','00000000-0000-4000-8000-000000000001');

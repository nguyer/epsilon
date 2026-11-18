CREATE TABLE "service_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"default_theme_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "service_items" DROP CONSTRAINT "service_item_arrangement";--> statement-breakpoint
ALTER TABLE "services" ALTER COLUMN "service_date" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "service_items" ADD COLUMN "placeholder" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "is_template" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "service_type_id" uuid;--> statement-breakpoint
ALTER TABLE "service_types" ADD CONSTRAINT "service_types_default_theme_id_slide_themes_id_fk" FOREIGN KEY ("default_theme_id") REFERENCES "public"."slide_themes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "service_type_name" ON "service_types" USING btree (lower("name"));--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_service_type_id_service_types_id_fk" FOREIGN KEY ("service_type_id") REFERENCES "public"."service_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_items" ADD CONSTRAINT "service_item_arrangement" CHECK (("service_items"."kind"='song' and (("service_items"."arrangement_id" is not null and not "service_items"."placeholder") or ("service_items"."arrangement_id" is null and "service_items"."placeholder"))) or ("service_items"."kind"<>'song' and "service_items"."arrangement_id" is null and not "service_items"."placeholder"));--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "service_schedule" CHECK (("services"."is_template" and "services"."service_date" is null and "services"."service_type_id" is not null) or (not "services"."is_template" and "services"."service_date" is not null));
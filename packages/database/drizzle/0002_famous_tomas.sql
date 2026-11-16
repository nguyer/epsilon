CREATE TABLE "service_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"arrangement_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"duration_minutes" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "service_item_position_nonnegative" CHECK ("service_items"."position">=0),
	CONSTRAINT "service_item_duration_range" CHECK ("service_items"."duration_minutes" between 0 and 240),
	CONSTRAINT "service_item_kind" CHECK ("service_items"."kind" in ('song','prayer','reading','announcement','message','other')),
	CONSTRAINT "service_item_arrangement" CHECK (("service_items"."kind"='song' and "service_items"."arrangement_id" is not null) or ("service_items"."kind"<>'song' and "service_items"."arrangement_id" is null)),
	CONSTRAINT "service_item_title" CHECK ("service_items"."kind"='song' or length(trim("service_items"."title"))>0)
);
--> statement-breakpoint
CREATE TABLE "services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"service_date" date NOT NULL,
	"start_time" text,
	"location" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_revision_positive" CHECK ("services"."revision">0),
	CONSTRAINT "service_time_format" CHECK ("services"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
ALTER TABLE "service_items" ADD CONSTRAINT "service_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_items" ADD CONSTRAINT "service_items_arrangement_id_arrangements_id_fk" FOREIGN KEY ("arrangement_id") REFERENCES "public"."arrangements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "service_item_order_idx" ON "service_items" USING btree ("service_id","position");--> statement-breakpoint
CREATE INDEX "service_date_idx" ON "services" USING btree ("service_date");
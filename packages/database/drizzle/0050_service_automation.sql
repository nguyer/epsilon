CREATE TABLE "template_schedules" (
	"template_id" uuid PRIMARY KEY NOT NULL,
	"schedule" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "source_template_id" uuid;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "template_occurrence_date" date;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "restored_from_archive" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "system_settings" ADD COLUMN "auto_archive_services" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "system_settings" ADD COLUMN "archive_after" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "system_settings" ADD COLUMN "archive_unit" text DEFAULT 'months' NOT NULL;--> statement-breakpoint
ALTER TABLE "template_schedules" ADD CONSTRAINT "template_schedules_template_id_services_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_source_template_id_services_id_fk" FOREIGN KEY ("source_template_id") REFERENCES "public"."services"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "service_template_occurrence" ON "services" USING btree ("source_template_id","template_occurrence_date");--> statement-breakpoint
ALTER TABLE "system_settings" ADD CONSTRAINT "system_archive_age_range" CHECK ("system_settings"."archive_after" between 1 and 365);--> statement-breakpoint
ALTER TABLE "system_settings" ADD CONSTRAINT "system_archive_unit" CHECK ("system_settings"."archive_unit" in ('days','weeks','months'));
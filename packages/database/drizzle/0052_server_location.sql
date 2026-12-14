ALTER TABLE "system_settings" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "system_settings" ADD COLUMN "fixed_utc_offset" integer;--> statement-breakpoint
ALTER TABLE "system_settings" ADD CONSTRAINT "system_fixed_utc_offset_range" CHECK ("system_settings"."fixed_utc_offset" between -720 and 840);
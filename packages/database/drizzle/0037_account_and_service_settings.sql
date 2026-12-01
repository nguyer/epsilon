ALTER TABLE "slide_operators" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "slide_operators" ADD COLUMN "show_all_services" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "system_settings" ADD COLUMN "allow_all_services" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "system_settings" ADD COLUMN "login_logo" "bytea";--> statement-breakpoint
ALTER TABLE "system_settings" ADD COLUMN "login_logo_mime" text;
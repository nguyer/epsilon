ALTER TABLE "slide_operators" ADD COLUMN "appearance_theme" text DEFAULT 'system' NOT NULL;--> statement-breakpoint
ALTER TABLE "slide_operators" ADD COLUMN "appearance_accent_color" text;--> statement-breakpoint
ALTER TABLE "slide_operators" ADD CONSTRAINT "user_appearance_theme" CHECK ("slide_operators"."appearance_theme" in ('light', 'dark', 'system'));
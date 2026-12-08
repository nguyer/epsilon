ALTER TABLE "slide_operators" ADD COLUMN "charts_accent_color" text;--> statement-breakpoint
ALTER TABLE "slide_operators" ADD COLUMN "charts_chords_use_accent_color" boolean DEFAULT true NOT NULL;
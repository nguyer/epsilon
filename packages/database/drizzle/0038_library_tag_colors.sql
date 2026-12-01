ALTER TABLE "library_tags" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "library_tags" ADD CONSTRAINT "library_tag_color" CHECK ("library_tags"."color" ~ '^#[0-9a-f]{6}$');
CREATE TABLE "library_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"song_id" uuid NOT NULL,
	"arrangement_id" uuid,
	"musical_key" text,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	CONSTRAINT "library_tag_key_requires_arrangement" CHECK ( "library_tags"."musical_key" is null or "library_tags"."arrangement_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "library_tags" ADD CONSTRAINT "library_tags_song_id_songs_id_fk" FOREIGN KEY ("song_id") REFERENCES "public"."songs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_tags" ADD CONSTRAINT "library_tags_arrangement_id_arrangements_id_fk" FOREIGN KEY ("arrangement_id") REFERENCES "public"."arrangements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "library_tag_song_idx" ON "library_tags" USING btree ("song_id");--> statement-breakpoint
CREATE INDEX "library_tag_name_idx" ON "library_tags" USING btree ("normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "library_tag_song_unique" ON "library_tags" USING btree ("song_id","normalized_name") WHERE  "library_tags"."arrangement_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "library_tag_arrangement_unique" ON "library_tags" USING btree ("arrangement_id","normalized_name") WHERE  "library_tags"."arrangement_id" is not null and "library_tags"."musical_key" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "library_tag_key_unique" ON "library_tags" USING btree ("arrangement_id","musical_key","normalized_name") WHERE  "library_tags"."musical_key" is not null;
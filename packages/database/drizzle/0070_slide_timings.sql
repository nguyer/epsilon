CREATE TABLE "slide_timings" (
	"arrangement_id" uuid NOT NULL,
	"musical_key" text NOT NULL,
	"track_id" text NOT NULL,
	"revision" integer NOT NULL,
	"markers" jsonb NOT NULL,
	CONSTRAINT "slide_timings_arrangement_id_musical_key_track_id_pk" PRIMARY KEY("arrangement_id","musical_key","track_id")
);
--> statement-breakpoint
ALTER TABLE "slide_timings" ADD CONSTRAINT "slide_timings_arrangement_id_arrangements_id_fk" FOREIGN KEY ("arrangement_id") REFERENCES "public"."arrangements"("id") ON DELETE cascade ON UPDATE no action;

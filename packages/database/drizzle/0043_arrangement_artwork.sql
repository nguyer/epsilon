CREATE TABLE "arrangement_artwork" (
	"arrangement_id" uuid PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"image" "bytea" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "arrangement_artwork" ADD CONSTRAINT "arrangement_artwork_arrangement_id_arrangements_id_fk" FOREIGN KEY ("arrangement_id") REFERENCES "public"."arrangements"("id") ON DELETE cascade ON UPDATE no action;

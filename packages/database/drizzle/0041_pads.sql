CREATE TABLE "pads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "resources" ALTER COLUMN "arrangement_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "resources" ADD COLUMN "pad_id" uuid;--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resources_pad_id_pads_id_fk" FOREIGN KEY ("pad_id") REFERENCES "public"."pads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "resource_pad_idx" ON "resources" USING btree ("pad_id");--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resource_owner" CHECK (("resources"."arrangement_id" is not null and "resources"."pad_id" is null) or ("resources"."arrangement_id" is null and "resources"."pad_id" is not null and "resources"."kind" = 'stem'));
ALTER TABLE "resources" ADD COLUMN "musical_key" text;
--> statement-breakpoint
UPDATE "resources"
SET "musical_key" = "arrangements"."musical_key"
FROM "arrangements"
WHERE "resources"."arrangement_id" = "arrangements"."id";
--> statement-breakpoint
ALTER TABLE "resources" ALTER COLUMN "musical_key" SET NOT NULL;

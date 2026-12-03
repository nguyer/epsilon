UPDATE "resources" SET "part" = NULL WHERE "pad_id" IS NOT NULL AND "part" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "pad_resource_uncategorized" CHECK ("resources"."pad_id" is null or "resources"."part" is null);
ALTER TABLE "resources" DROP CONSTRAINT "resource_kind";--> statement-breakpoint
ALTER TABLE "resources" DROP CONSTRAINT "resource_source";--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resource_kind" CHECK ("resources"."kind" in ('pdf','stem','practice'));--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resource_source" CHECK (("resources"."kind" in ('pdf','practice') and "resources"."source" is null) or ("resources"."kind" = 'stem' and "resources"."source" in ('existing','self-recorded') and "resources"."source" is not null));
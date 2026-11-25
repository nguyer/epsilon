ALTER TABLE "service_assignments" DROP CONSTRAINT "service_assignments_item_id_service_items_id_fk";
--> statement-breakpoint
DROP INDEX "service_assignment_requirement_unique";--> statement-breakpoint
ALTER TABLE "service_assignments" DROP COLUMN "item_id";
CREATE TABLE "service_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_group_id" uuid NOT NULL,
	"item_id" uuid,
	"role_id" uuid NOT NULL,
	"user_id" uuid,
	"status" text DEFAULT 'Unconfirmed' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "service_assignment_status" CHECK ("service_assignments"."status" in ('Unconfirmed','Confirmed','Declined')),
	CONSTRAINT "service_assignment_revision" CHECK ("service_assignments"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "service_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"group_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "service_assignments" ADD CONSTRAINT "service_assignments_service_group_id_service_groups_id_fk" FOREIGN KEY ("service_group_id") REFERENCES "public"."service_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_assignments" ADD CONSTRAINT "service_assignments_item_id_service_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."service_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_assignments" ADD CONSTRAINT "service_assignments_role_id_group_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."group_roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_assignments" ADD CONSTRAINT "service_assignments_user_id_slide_operators_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."slide_operators"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_groups" ADD CONSTRAINT "service_groups_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_groups" ADD CONSTRAINT "service_groups_group_id_people_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."people_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "service_assignment_user_idx" ON "service_assignments" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_assignment_requirement_unique" ON "service_assignments" USING btree ("service_group_id","role_id",coalesce("item_id", '00000000-0000-0000-0000-000000000000'::uuid));--> statement-breakpoint
CREATE UNIQUE INDEX "service_group_unique" ON "service_groups" USING btree ("service_id","group_id");
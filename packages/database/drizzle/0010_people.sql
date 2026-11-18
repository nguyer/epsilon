CREATE TABLE "group_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "people_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "people_groups_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "slide_operators" ADD COLUMN "user_type" text DEFAULT 'User' NOT NULL;--> statement-breakpoint
ALTER TABLE "slide_operators" ADD COLUMN "app_access" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "slide_operators" ADD COLUMN "enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_group_id_people_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."people_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_user_id_slide_operators_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."slide_operators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_roles" ADD CONSTRAINT "group_roles_group_id_people_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."people_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "group_member_unique" ON "group_members" USING btree ("group_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "group_role_name" ON "group_roles" USING btree ("group_id",lower("name"));
--> statement-breakpoint
-- Preserve access for the existing projection operators. New accounts default to User.
UPDATE slide_operators SET user_type = 'Admin';

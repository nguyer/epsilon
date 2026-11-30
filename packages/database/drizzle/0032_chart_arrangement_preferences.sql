CREATE TABLE "chart_arrangement_preferences" (
	"user_id" uuid NOT NULL,
	"arrangement_id" uuid NOT NULL,
	"document" text,
	"track" text,
	CONSTRAINT "chart_arrangement_preferences_user_id_arrangement_id_pk" PRIMARY KEY("user_id","arrangement_id")
);
--> statement-breakpoint
ALTER TABLE "chart_arrangement_preferences" ADD CONSTRAINT "chart_arrangement_preferences_user_id_slide_operators_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."slide_operators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chart_arrangement_preferences" ADD CONSTRAINT "chart_arrangement_preferences_arrangement_id_arrangements_id_fk" FOREIGN KEY ("arrangement_id") REFERENCES "public"."arrangements"("id") ON DELETE cascade ON UPDATE no action;
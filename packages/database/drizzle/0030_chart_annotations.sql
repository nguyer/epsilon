CREATE TABLE "chart_annotations" (
	"user_id" uuid NOT NULL,
	"arrangement_id" uuid NOT NULL,
	"document" text NOT NULL,
	"id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chart_annotations_user_id_arrangement_id_document_id_pk" PRIMARY KEY("user_id","arrangement_id","document","id")
);
--> statement-breakpoint
ALTER TABLE "chart_annotations" ADD CONSTRAINT "chart_annotations_user_id_slide_operators_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."slide_operators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chart_annotations" ADD CONSTRAINT "chart_annotations_arrangement_id_arrangements_id_fk" FOREIGN KEY ("arrangement_id") REFERENCES "public"."arrangements"("id") ON DELETE cascade ON UPDATE no action;
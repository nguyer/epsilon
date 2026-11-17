CREATE TABLE "slide_operators" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	CONSTRAINT "slide_operators_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "slide_records" (
	"key" text PRIMARY KEY NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"data" jsonb NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "slide_sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"operator_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "slide_sessions" ADD CONSTRAINT "slide_sessions_operator_id_slide_operators_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."slide_operators"("id") ON DELETE cascade ON UPDATE no action;
CREATE TABLE "mcp_plan_activity" (
	"preview_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" text,
	"application" text NOT NULL,
	"service_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"operations" text[] NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_plan_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grant_id" uuid NOT NULL,
	"changes" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_plan_previews" ADD CONSTRAINT "mcp_plan_previews_grant_id_mcp_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."mcp_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_preview_expiry" ON "mcp_plan_previews" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "mcp_preview_grant" ON "mcp_plan_previews" USING btree ("grant_id");
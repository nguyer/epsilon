CREATE TABLE "mcp_clients" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"redirects" text[] NOT NULL,
	"kind" text NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_grants" ALTER COLUMN "session_hash" DROP NOT NULL;
--> statement-breakpoint
DROP INDEX "mcp_session_idx";--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD COLUMN "id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD COLUMN "user_id" uuid;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD COLUMN "client_id" text;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD COLUMN "redirect_uri" text;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD COLUMN "permissions" text[];--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD COLUMN "last_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "system_settings" ADD COLUMN "mcp" jsonb;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_user_id_slide_operators_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."slide_operators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_client_id_mcp_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."mcp_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_user_idx" ON "mcp_grants" USING btree ("user_id");--> statement-breakpoint
INSERT INTO mcp_clients (id, name, redirects, kind, approved)
VALUES ('https://chatgpt.com/oauth/client.json', 'ChatGPT', ARRAY['https://chatgpt.com/connector_platform_oauth_redirect'], 'builtin', true);
--> statement-breakpoint
UPDATE mcp_grants g SET user_id = s.operator_id, client_id = c.id, name = c.name,
 redirect_uri = c.redirects[1], permissions = ARRAY['plans','songs','charts','history'], expires_at = s.expires_at
 FROM slide_sessions s, mcp_clients c WHERE s.token_hash = g.session_hash AND c.kind = 'builtin';
--> statement-breakpoint
ALTER TABLE mcp_grants ALTER COLUMN user_id SET NOT NULL, ALTER COLUMN name SET NOT NULL, ALTER COLUMN permissions SET NOT NULL, ALTER COLUMN expires_at SET NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_id_unique" UNIQUE("id");
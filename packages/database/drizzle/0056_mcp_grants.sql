CREATE TABLE "mcp_grants" (
	"session_hash" text NOT NULL,
	"resource" text NOT NULL,
	"code_hash" text PRIMARY KEY NOT NULL,
	"challenge" text,
	"code_expires" timestamp with time zone NOT NULL,
	"access_hash" text,
	"access_expires" timestamp with time zone,
	"refresh_hash" text,
	CONSTRAINT "mcp_grants_access_hash_unique" UNIQUE("access_hash"),
	CONSTRAINT "mcp_grants_refresh_hash_unique" UNIQUE("refresh_hash")
);
--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_session_hash_slide_sessions_token_hash_fk" FOREIGN KEY ("session_hash") REFERENCES "public"."slide_sessions"("token_hash") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_session_idx" ON "mcp_grants" USING btree ("session_hash");
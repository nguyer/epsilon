CREATE TABLE "mcp_consent_preferences" (
  "user_id" uuid NOT NULL REFERENCES "slide_operators" ("id") ON DELETE CASCADE,
  "client_id" text NOT NULL REFERENCES "mcp_clients" ("id") ON DELETE CASCADE,
  "resource" text NOT NULL,
  "choices" jsonb NOT NULL,
  PRIMARY KEY ("user_id", "client_id", "resource")
);
--> statement-breakpoint
-- Seed only from completed, unexpired OAuth connections. A narrowly refreshed
-- access token does not change the permissions the user originally approved.
INSERT INTO "mcp_consent_preferences" ("user_id", "client_id", "resource", "choices")
SELECT DISTINCT ON (user_id, client_id, resource) user_id, client_id, resource,
  (SELECT jsonb_object_agg(p, true) FROM unnest(permissions) AS p)
FROM mcp_grants
WHERE client_id IS NOT NULL AND access_hash IS NOT NULL
  AND expires_at > now() AND cardinality(permissions) > 0
ORDER BY user_id, client_id, resource, created_at DESC, id DESC;

CREATE TABLE "mcp_uploads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "grant_id" uuid NOT NULL REFERENCES "mcp_grants" ("id") ON DELETE CASCADE,
  "request_id" uuid NOT NULL,
  "fingerprint" text NOT NULL,
  "target" jsonb NOT NULL,
  "files" jsonb NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("grant_id", "request_id")
);

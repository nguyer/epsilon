CREATE TABLE "file_transfers" (
  "id" uuid PRIMARY KEY,
  "owner" uuid NOT NULL,
  "spec" jsonb NOT NULL,
  "received" bigint NOT NULL DEFAULT 0,
  "parts" jsonb NOT NULL DEFAULT '[]',
  "done" boolean NOT NULL DEFAULT false,
  "cancelled" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

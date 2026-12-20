CREATE TABLE "mcp_song_activity" (
	"preview_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" text,
	"application" text NOT NULL,
	"song_id" uuid NOT NULL,
	"operations" text[] NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);

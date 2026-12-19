CREATE TABLE "scripture_translations" (
	"id" text PRIMARY KEY NOT NULL,
	"language" text NOT NULL,
	"title" text NOT NULL,
	"storage_key" uuid NOT NULL,
	"bytes" integer NOT NULL,
	CONSTRAINT "scripture_translations_storage_key_unique" UNIQUE("storage_key")
);

CREATE TABLE "chart_item_preferences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "slide_operators"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "service_items"("id") ON DELETE CASCADE,
  "capo" integer NOT NULL DEFAULT 0,
  CONSTRAINT "chart_capo_range" CHECK ("capo" BETWEEN -12 AND 12)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "chart_item_user_unique" ON "chart_item_preferences" ("user_id", "item_id");

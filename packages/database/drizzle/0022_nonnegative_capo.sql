UPDATE "chart_item_preferences" SET "capo" = ("capo" + 12) % 12 WHERE "capo" < 0;
--> statement-breakpoint
ALTER TABLE "chart_item_preferences" DROP CONSTRAINT "chart_capo_range";
--> statement-breakpoint
ALTER TABLE "chart_item_preferences" ADD CONSTRAINT "chart_capo_range" CHECK ("capo" BETWEEN 0 AND 12);

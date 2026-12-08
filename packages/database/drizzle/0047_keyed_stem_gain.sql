ALTER TABLE "arrangements" ADD COLUMN "stem_gain_db_by_key" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
UPDATE arrangements AS arrangement
SET stem_gain_db_by_key = gains.by_key
FROM (
  SELECT a.id, jsonb_object_agg(r.musical_key, a.playback_gain_db) AS by_key
  FROM arrangements AS a
  JOIN resources AS r ON r.arrangement_id = a.id AND r.kind = 'stem'
  WHERE a.playback_gain_db <> 0
  GROUP BY a.id
) AS gains
WHERE arrangement.id = gains.id;

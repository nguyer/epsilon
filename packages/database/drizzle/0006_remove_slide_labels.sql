-- Remove obsolete custom-slide labels without changing content or order.
WITH cleaned AS (
  SELECT r.key,
    jsonb_agg(CASE WHEN jsonb_typeof(e.value) = 'object'
      THEN e.value - 'title' ELSE e.value END ORDER BY e.ordinality) AS slides,
    bool_or(e.value ? 'title') AS had_labels
  FROM slide_records r
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(r.data->'slides') = 'array'
      THEN r.data->'slides' ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS e(value, ordinality)
  WHERE r.key LIKE 'item:%'
  GROUP BY r.key
)
UPDATE slide_records r
SET data = jsonb_set(r.data, '{slides}', c.slides),
  revision = r.revision + 1, updated_at = now()
FROM cleaned c WHERE r.key = c.key AND c.had_labels;

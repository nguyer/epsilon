-- Preserve both old default-following items and explicit theme selections.
DO $$
DECLARE
 canonical uuid := '00000000-0000-4000-8000-000000000001';
 previous_default uuid;
 preserved uuid;
 preserved_name text;
 suffix integer;
 renamed record;
BEGIN
 SELECT default_theme_id INTO previous_default FROM slide_theme_settings WHERE id='church';
 IF previous_default IS NOT NULL AND previous_default <> canonical THEN
  IF (SELECT style FROM slide_themes WHERE id=canonical) IS DISTINCT FROM (SELECT style FROM slide_themes WHERE id=previous_default) AND EXISTS (SELECT 1 FROM slide_records WHERE (key LIKE 'song:%' OR key LIKE 'item:%') AND data #>> '{theme,themeId}' = canonical::text) THEN
   preserved := gen_random_uuid();
   preserved_name := 'Previous Church default'; suffix := 1;
   WHILE EXISTS(SELECT 1 FROM slide_themes WHERE lower(name)=lower(preserved_name)) LOOP suffix:=suffix+1;preserved_name:='Previous Church default (' || suffix || ')';END LOOP;
   INSERT INTO slide_themes(id,name,style,updated_by)
     SELECT preserved,preserved_name,style,'migration' FROM slide_themes WHERE id=canonical;
   UPDATE slide_records SET data=jsonb_set(data,'{theme,themeId}',to_jsonb(preserved::text)),revision=revision+1,updated_by='migration',updated_at=now()
     WHERE (key LIKE 'song:%' OR key LIKE 'item:%') AND data #>> '{theme,themeId}'=canonical::text;
  END IF;
  UPDATE slide_themes SET style=(SELECT style FROM slide_themes WHERE id=previous_default),revision=revision+1,updated_by='migration',updated_at=now() WHERE id=canonical;
 END IF;
 FOR renamed IN SELECT id FROM slide_themes WHERE lower(name)='church default' AND id<>canonical LOOP
  preserved_name:='Previous Church default';suffix:=1;
  WHILE EXISTS(SELECT 1 FROM slide_themes WHERE lower(name)=lower(preserved_name)) LOOP suffix:=suffix+1;preserved_name:='Previous Church default (' || suffix || ')';END LOOP;
  UPDATE slide_themes SET name=preserved_name,revision=revision+1,updated_by='migration',updated_at=now() WHERE id=renamed.id;
 END LOOP;
 UPDATE slide_themes SET name='Church default',revision=revision+1,updated_by='migration',updated_at=now() WHERE id=canonical AND name<>'Church default';
 UPDATE slide_records SET data=jsonb_set(data,'{theme,themeId}',to_jsonb(canonical::text)),revision=revision+1,updated_by='migration',updated_at=now()
   WHERE (key LIKE 'song:%' OR key LIKE 'item:%') AND jsonb_typeof(data->'theme')='object' AND data #>> '{theme,themeId}' IS NULL;
END $$;
--> statement-breakpoint
DROP TABLE "slide_theme_settings" CASCADE;
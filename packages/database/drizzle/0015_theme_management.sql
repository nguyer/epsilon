CREATE TABLE slide_theme_catalog (
  id text PRIMARY KEY,
  revision integer NOT NULL DEFAULT 1
);
INSERT INTO slide_theme_catalog(id,revision) VALUES ('church',1);
--> statement-breakpoint
UPDATE slide_themes SET name='Default (custom ' || id::text || ')'
WHERE lower(name)='default' AND id<>'00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
UPDATE slide_themes SET name='Default',revision=revision+1,updated_at=now()
WHERE id='00000000-0000-4000-8000-000000000001';

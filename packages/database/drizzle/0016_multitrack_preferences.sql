ALTER TABLE arrangements ADD COLUMN playback_gain_db real NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE arrangements ADD CONSTRAINT arrangement_playback_gain CHECK (playback_gain_db BETWEEN -24 AND 12);
--> statement-breakpoint
ALTER TABLE resources ADD COLUMN part text;
--> statement-breakpoint
UPDATE resources r SET part = classified.part FROM (
  SELECT id, CASE WHEN normalized ~ '\y(click|metronome|metronomo)\y' THEN 'click'
WHEN normalized ~ '\y(guide|guia|cues?|count ?in)\y' THEN 'guide'
WHEN normalized ~ '\y(reference|referencia|ref|demo|full ?mix|original)\y' THEN 'reference'
WHEN normalized ~ '\y(acoustic( guitar)?|ac ?gtr|a ?gtr|ag|guitarra acustica)\y' THEN 'acoustic-guitar'
WHEN normalized ~ '\y(electric guitar|elec(tric)? ?gtr|e ?gtr|eg|guitarra electrica)\y' THEN 'electric-guitar'
WHEN normalized ~ '\y(bass|bajo)\y' THEN 'bass'
WHEN normalized ~ '\y(percussion|percusion|precusion|perc|congas?|bongos?|shakers?|tambourine|tamborines?)\y' THEN 'percussion'
WHEN normalized ~ '\y(drums?|drumloop|bateria|kick|snare|toms?|cymbals?|hi ?hat|overheads?)\y' THEN 'drums'
WHEN normalized ~ '\y(piano|pno)\y' THEN 'piano'
WHEN normalized ~ '\y(keys?|keyboards?|organ|organo|teclados?|synth(s|esizer)?|pads?|hammond|rhodes)\y' THEN 'keys'
WHEN normalized ~ '\y(strings?|cuerdas|violins?|violas?|cellos?)\y' THEN 'strings'
WHEN normalized ~ '\y(brass|horns?|trumpets?|trombones?|tuba|metales)\y' THEN 'brass'
WHEN normalized ~ '\y(woodwinds?|sax(ophone)?|saxofon|flutes?|clarinets?|oboe|bassoon|flauta|vientos)\y' THEN 'woodwinds'
WHEN normalized ~ '\y(background vocals?|backing vocals?|bgv|bvs?|choirs?|chorus|coros?)\y' THEN 'background-vocals'
WHEN normalized ~ '\y(tenor)\y' THEN 'tenor'
WHEN normalized ~ '\y(alto)\y' THEN 'alto'
WHEN normalized ~ '\y(fx|sfx|effects?|risers?|sweeps?|ambience|ambient)\y' THEN 'fx' ELSE NULL END AS part
  FROM (SELECT id, regexp_replace(lower(regexp_replace(translate(regexp_replace(name, '\.[^.]+$', ''), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '([a-z])([A-Z])', '\1 \2', 'g')), '[^a-z]+', ' ', 'g') AS normalized FROM resources WHERE kind = 'stem') names
) classified WHERE r.id = classified.id;
--> statement-breakpoint
ALTER TABLE resources ADD CONSTRAINT resource_part CHECK (part IS NULL OR (kind = 'stem' AND part IN ('click','guide','reference','acoustic-guitar','electric-guitar','bass','drums','percussion','piano','keys','strings','brass','woodwinds','background-vocals','tenor','alto','fx')));
--> statement-breakpoint
CREATE TABLE audio_user_defaults (
 user_id uuid PRIMARY KEY REFERENCES slide_operators(id) ON DELETE CASCADE,
 routes jsonb NOT NULL DEFAULT '{}'::jsonb,
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE audio_arrangement_preferences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES slide_operators(id) ON DELETE CASCADE,
 arrangement_id uuid NOT NULL REFERENCES arrangements(id) ON DELETE CASCADE,
 data jsonb NOT NULL DEFAULT '{"master":0.5,"tracks":{}}'::jsonb,
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX audio_arrangement_user_unique ON audio_arrangement_preferences(user_id, arrangement_id);

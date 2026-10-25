-- Unify record labels with the shared registry. IDs remain JSON strings for API compatibility.
CREATE OR REPLACE FUNCTION record_tag_refs(j jsonb) RETURNS SETOF text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v jsonb;
BEGIN
 IF jsonb_typeof(j)='object' THEN
   IF j->>'type' IN ('add_label','remove_label') THEN RETURN NEXT j->>'label'; END IF;
   IF j->>'fieldKey'='__labels__' AND j->>'operator' NOT IN ('empty','notEmpty') THEN RETURN NEXT j->>'value'; END IF;
   FOR v IN SELECT value FROM jsonb_each(j) LOOP RETURN QUERY SELECT * FROM record_tag_refs(v); END LOOP;
 ELSIF jsonb_typeof(j)='array' THEN
   FOR v IN SELECT value FROM jsonb_array_elements(j) LOOP RETURN QUERY SELECT * FROM record_tag_refs(v); END LOOP;
 END IF;
END $$;
CREATE TEMP TABLE record_tag_migration_map(label text PRIMARY KEY, id integer) ON COMMIT DROP;
DO $$
DECLARE label_text text; tid integer;
BEGIN
 FOR label_text IN
   SELECT DISTINCT x FROM (
     SELECT jsonb_array_elements_text(labels) x FROM entity_records
     UNION SELECT record_tag_refs(actions_json) FROM entity_automations
     UNION SELECT record_tag_refs(conditions_json) FROM entity_automations
   ) q WHERE x IS NOT NULL
 LOOP
   tid=NULL;
   SELECT id INTO tid FROM tags WHERE id::text=label_text AND 'records'=ANY(applicable_to);
   IF tid IS NULL THEN
     SELECT id INTO tid FROM tags WHERE name_json->>'ru'=label_text AND 'records'=ANY(applicable_to) ORDER BY id LIMIT 1;
   END IF;
   IF tid IS NULL THEN
     INSERT INTO tags(name_json,color,applicable_to) VALUES(jsonb_build_object('ru',label_text,'en',label_text,'he',label_text),'#d97706',ARRAY['records']) RETURNING id INTO tid;
   END IF;
   INSERT INTO record_tag_migration_map VALUES(label_text,tid);
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.convert_record_tags(j jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb=j; k text; v jsonb; tid integer;
BEGIN
 IF jsonb_typeof(j)='object' THEN
   FOR k,v IN SELECT * FROM jsonb_each(j) LOOP result=jsonb_set(result,ARRAY[k],pg_temp.convert_record_tags(v)); END LOOP;
   IF j->>'type' IN ('add_label','remove_label') THEN
     SELECT id INTO tid FROM record_tag_migration_map WHERE label=j->>'label';
     IF tid IS NOT NULL THEN result=jsonb_set(result,'{label}',to_jsonb(tid::text)); END IF;
   END IF;
   IF j->>'fieldKey'='__labels__' THEN
     SELECT id INTO tid FROM record_tag_migration_map WHERE label=j->>'value';
     IF tid IS NOT NULL THEN result=jsonb_set(result,'{value}',to_jsonb(tid::text)); END IF;
   END IF;
 ELSIF jsonb_typeof(j)='array' THEN
   SELECT coalesce(jsonb_agg(pg_temp.convert_record_tags(value)),'[]') INTO result FROM jsonb_array_elements(j);
 END IF;
 RETURN result;
END $$;
UPDATE entity_records r SET labels=(SELECT coalesce(jsonb_agg(DISTINCT m.id::text),'[]') FROM jsonb_array_elements_text(r.labels) v JOIN record_tag_migration_map m ON m.label=v)
WHERE jsonb_array_length(labels)>0;
UPDATE entity_automations SET actions_json=pg_temp.convert_record_tags(actions_json),conditions_json=pg_temp.convert_record_tags(conditions_json)
WHERE EXISTS(SELECT 1 FROM record_tag_refs(actions_json)) OR EXISTS(SELECT 1 FROM record_tag_refs(conditions_json));

CREATE OR REPLACE FUNCTION guard_record_tag_refs() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ref text;
BEGIN
 IF TG_TABLE_NAME='entity_records' THEN
   IF NEW.labels='[]'::jsonb THEN RETURN NEW; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(8147203);
 IF TG_TABLE_NAME='entity_records' THEN
   FOR ref IN SELECT jsonb_array_elements_text(NEW.labels) LOOP
     IF NOT EXISTS(SELECT 1 FROM tags WHERE id::text=ref AND 'records'=ANY(applicable_to)) THEN RAISE EXCEPTION 'Unknown record tag %',ref USING ERRCODE='23514'; END IF;
   END LOOP;
 ELSE
   FOR ref IN SELECT record_tag_refs(NEW.actions_json) UNION SELECT record_tag_refs(NEW.conditions_json) LOOP
     IF NOT EXISTS(SELECT 1 FROM tags WHERE id::text=ref AND 'records'=ANY(applicable_to)) THEN RAISE EXCEPTION 'Unknown record tag %',ref USING ERRCODE='23514'; END IF;
   END LOOP;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS record_tags_reference_guard ON entity_records;
CREATE TRIGGER record_tags_reference_guard BEFORE INSERT OR UPDATE OF labels ON entity_records FOR EACH ROW EXECUTE FUNCTION guard_record_tag_refs();
DROP TRIGGER IF EXISTS automation_tags_reference_guard ON entity_automations;
CREATE TRIGGER automation_tags_reference_guard BEFORE INSERT OR UPDATE OF actions_json,conditions_json ON entity_automations FOR EACH ROW EXECUTE FUNCTION guard_record_tag_refs();

CREATE OR REPLACE FUNCTION guard_global_tag_usage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(8147203);
 IF TG_OP='DELETE' OR NOT ('records'=ANY(NEW.applicable_to)) THEN
   IF EXISTS(SELECT 1 FROM entity_records WHERE labels @> jsonb_build_array(OLD.id::text))
     OR EXISTS(SELECT 1 FROM entity_automations a WHERE OLD.id::text IN (SELECT record_tag_refs(a.actions_json) UNION SELECT record_tag_refs(a.conditions_json))) THEN
     RAISE EXCEPTION 'Tag is used by records or automations' USING ERRCODE='23503';
   END IF;
 END IF;
 IF TG_OP='UPDATE' AND NOT ('statuses'=ANY(NEW.applicable_to)) AND 'statuses'=ANY(OLD.applicable_to) THEN
   IF EXISTS(SELECT 1 FROM status_tags WHERE tag_id=OLD.id)
     OR EXISTS(SELECT 1 FROM roles WHERE jsonb_path_exists(permissions_json,'$.**.hiddenStatusTagIds[*] ? (@ == $id)',jsonb_build_object('id',OLD.id))
       OR jsonb_path_exists(permissions_json,'$.**.hiddenRowStatusTagIds[*] ? (@ == $id)',jsonb_build_object('id',OLD.id)))
     OR EXISTS(SELECT 1 FROM dashboard_widgets WHERE jsonb_path_exists(config_json,'$.**.statusTagIds[*] ? (@ == $id)',jsonb_build_object('id',OLD.id))) THEN
     RAISE EXCEPTION 'Tag is used by statuses, permissions or widgets' USING ERRCODE='23503';
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS global_tag_usage_guard ON tags;
CREATE TRIGGER global_tag_usage_guard BEFORE DELETE OR UPDATE OF applicable_to ON tags FOR EACH ROW EXECUTE FUNCTION guard_global_tag_usage();

INSERT INTO translations(translation_key,translations_json) VALUES
('tags.search','{"ru":"Поиск тегов","en":"Search tags","he":"חיפוש תגיות"}'),
('tags.type','{"ru":"Тип тега","en":"Tag type","he":"סוג תגית"}'),
('tags.allTypes','{"ru":"Все типы","en":"All types","he":"כל הסוגים"}'),
('tags.records','{"ru":"Записи","en":"Records","he":"רשומות"}'),
('tags.chooseTypes','{"ru":"Выберите, где можно использовать тег.","en":"Choose where this tag can be used.","he":"בחר היכן ניתן להשתמש בתגית."}'),
('tags.subtitleAll','{"ru":"Общий справочник тегов для статусов и записей","en":"Shared tags for statuses and records","he":"תגיות משותפות לסטטוסים ולרשומות"}')
ON CONFLICT(translation_key) DO UPDATE SET translations_json=EXCLUDED.translations_json;

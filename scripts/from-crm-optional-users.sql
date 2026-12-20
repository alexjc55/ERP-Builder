-- Для внешней ERP после обновления кода. Только новый черновик из опубликованной версии.
-- Если есть более новый черновик, включите обе галочки вручную, чтобы не затереть его настройки.
-- Проверьте JSON через «Тест» и опубликуйте в интерфейсе от имени администратора.
-- Не изменяет старые доставки и обязательность полей.
DO $$
DECLARE
  owner_row inbound_integrations%ROWTYPE;
  base inbound_mapping_versions%ROWTYPE;
  patched jsonb;
  n int;
BEGIN
  SELECT * INTO STRICT owner_row FROM inbound_integrations
   WHERE name='from CRM' AND deleted_at IS NULL FOR UPDATE;
  SELECT * INTO STRICT base FROM inbound_mapping_versions
   WHERE integration_id=owner_row.id AND id=owner_row.published_mapping_version_id AND state='published';
  SELECT count(DISTINCT s->>'key') FILTER (WHERE s->>'key' IN ('designer','manufacturer') AND s#>>'{target,kind}'='user' AND s->>'operation'='find' AND jsonb_array_length(s->'matches')>0),
         jsonb_agg(CASE WHEN s->>'key' IN ('designer','manufacturer') THEN s || '{"skipUserIfEmpty":true}'::jsonb ELSE s END ORDER BY pos)
    INTO n, patched FROM jsonb_array_elements(base.mapping_json->'steps') WITH ORDINALITY AS x(s,pos);
  IF n<>2 THEN RAISE EXCEPTION 'Не найдено два шага поиска designer и manufacturer'; END IF;
  IF patched=base.mapping_json->'steps' THEN RAISE NOTICE 'Уже настроено'; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM inbound_mapping_versions WHERE integration_id=owner_row.id AND version>base.version) THEN
    RAISE EXCEPTION 'Есть более новая версия. Настройте оба шага через интерфейс.';
  END IF;
  INSERT INTO inbound_mapping_versions(integration_id,version,state,created_by,mapping_json)
  VALUES(owner_row.id,base.version+1,'draft',owner_row.user_id,jsonb_set(base.mapping_json,'{steps}',patched));
  RAISE NOTICE 'Создан черновик версии %. Проверьте и опубликуйте в ERP.',base.version+1;
END $$;

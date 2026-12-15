-- Development snapshot only. Called inside a transaction by the rehearsal script.
-- The identifiers below describe this configuration, never application defaults.
SET LOCAL lock_timeout='6s';
SELECT pg_advisory_xact_lock(hashtext('dev.crm.order.split'));
LOCK TABLE entity_automations,transfer_policies,entity_records,record_links,record_transfers,relations,entity_fields,entity_statuses IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE oldrow entity_records; crm entity_records; k text;
BEGIN
 IF current_setting('erp.development_split',true) IS DISTINCT FROM 'yes'
 OR NOT EXISTS (SELECT FROM entities WHERE id=292 AND entity_key='offer_orders')
 OR NOT EXISTS (SELECT FROM record_transfers WHERE id=48 AND source_record_id=9476 AND target_record_id=15696 AND intermediate_record_id=15695)
 OR (SELECT count(*) FROM record_transfers)<>1
 OR (SELECT count(*) FROM transfer_allocations WHERE transfer_id=48 AND target_line_id IN(15697,15698))<>2
 OR (SELECT count(*) FROM entity_records WHERE entity_id=74 AND status_id IS NOT NULL)<>1
 OR (SELECT count(*) FROM record_links WHERE relation_id IN(155,162,164) AND target_record_id<>15696)>0
 OR EXISTS (SELECT FROM record_links WHERE (source_record_id=15696 AND relation_id<>23) OR (target_record_id=15696 AND relation_id NOT IN(155,162,164)))
 OR NOT EXISTS(SELECT FROM record_links a JOIN record_links b USING(target_record_id) WHERE a.relation_id=23 AND a.source_record_id=15696 AND b.relation_id=63 AND b.source_record_id=15695)
 OR EXISTS(SELECT FROM page_record_values WHERE record_id=15696)
 OR EXISTS(SELECT FROM project_documents WHERE owner_id=15696 OR project_id=15696)
 OR EXISTS(SELECT FROM entity_records WHERE entity_id=74 AND (values_json ? 'files' OR values_json ? 'shared_files'))
 THEN RAISE EXCEPTION 'Unexpected data. Review before merging.'; END IF;
 SELECT * INTO STRICT oldrow FROM entity_records WHERE id=15696 AND entity_id=74 AND status_id=767 AND archived_at IS NULL;
 SELECT * INTO STRICT crm FROM entity_records WHERE id=15695 AND entity_id=292 AND status_id IS NULL AND archived_at IS NULL;
 IF oldrow.labels<>'[]' OR NOT crm.values_json @> (oldrow.values_json - ARRAY['drawing','production_order','order_file']) THEN RAISE EXCEPTION 'Conflicting order data'; END IF;
 FOREACH k IN ARRAY ARRAY['drawing','production_order','order_file'] LOOP
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(crm.values_json->'files') f WHERE f->'file'=oldrow.values_json->k AND f->>'typeId'=CASE WHEN k='order_file' THEN 'order' ELSE k END) THEN RAISE EXCEPTION 'Missing document %',k; END IF;
 END LOOP;
END $$;

-- Preserve status IDs, and therefore all references in board, history and transitions.
UPDATE entity_statuses s SET entity_id=292,updated_at=now(),
 required_documents_json=coalesce((SELECT jsonb_agg(r || '{"fieldKeys":["files","shared_files"]}'::jsonb) FROM jsonb_array_elements(s.required_documents_json) r),'[]'),
 required_field_keys_json=CASE WHEN id=770 THEN '["manufacturer","production_date","painter","project_manager"]' ELSE required_field_keys_json END
 WHERE entity_id=74 AND id BETWEEN 767 AND 771;
UPDATE entity_records SET status_id=767,status_changed_at=(SELECT status_changed_at FROM entity_records WHERE id=15696),updated_at=now() WHERE id=15695;
UPDATE relations SET target_entity_id=292,updated_at=now() WHERE id IN(155,162,164) AND target_entity_id=74;
UPDATE record_links SET target_record_id=15695 WHERE target_record_id=15696 AND relation_id IN(155,162,164);
UPDATE entity_fields SET entity_id=292,updated_at=now() WHERE id IN(1719,1743) AND entity_id=74;
UPDATE entity_fields SET relation_config_json=relation_config_json||'{"writeThrough":true}' WHERE id=1101;
UPDATE entity_fields SET relation_config_json=relation_config_json||'{"allowCreate":false}' WHERE id IN(1096,1097);
UPDATE entity_fields SET is_active=false WHERE id=1660 AND entity_id=74;
-- Retain the separate external inbound draft's optional files destination, never copy CRM files there.
UPDATE entities SET name_json='{"ru":"Заказы CRM","en":"CRM orders","he":"הזמנות CRM"}' WHERE id=292;
UPDATE pages SET mirror_entity_id=292,disable_create=true WHERE id=373 AND path='/crm-design' AND mirror_entity_id=74;
UPDATE views SET entity_id=292 WHERE id=199 AND target_page_id=373;
UPDATE card_templates SET entity_id=292,revision=revision+1,updated_at=now(),layout=jsonb_set(layout,'{tabs,0,sections}',
 (SELECT jsonb_agg(section ORDER BY ord) FROM jsonb_array_elements(layout#>'{tabs,0,sections}') WITH ORDINALITY s(section,ord) WHERE section->>'id'<>'ord_items') ||
 '[{"id":"crm_work","title":{"ru":"Работа с клиентом","en":"Client activity","he":"פעילות לקוח"},"columns":1,"blocks":[{"id":"crm_activity","kind":"field","fieldKey":"activity","span":1}]}]'::jsonb)
 WHERE id=12 AND page_id=373;
UPDATE card_templates c SET layout=jsonb_insert(layout,'{tabs,0,sections,1}',
 (SELECT layout#>'{tabs,0,sections,1}' FROM card_templates WHERE id=12)),revision=revision+1,updated_at=now() WHERE id=9 AND entity_id=292;
UPDATE record_transfers SET target_record_id=15695,intermediate_record_id=NULL WHERE id=48;
UPDATE entity_automation_runs SET detail_json=jsonb_set(detail_json,'{targetRecordId}','15695') WHERE automation_id=370 AND detail_json->>'targetRecordId'='15696';
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['activity_tasks','record_activity','activity_notifications','audit_log','entity_automation_runs','system_events','document_generation_runs','deleted_files'] LOOP
   EXECUTE format('UPDATE %I SET entity_id=292,record_id=15695 WHERE record_id=15696 AND entity_id=74',tbl);
 END LOOP;
END $$;
UPDATE activity_rule_states SET record_id=15695 WHERE record_id=15696;
DELETE FROM record_links WHERE source_record_id=15696 AND relation_id=23;
DELETE FROM entity_records WHERE id=15696 AND entity_id=74 AND status_id=767;

-- Atomically re-key the existing rules and their projection. No change to the allocation ledger.
-- The standard trigger disallows moving rules across entities in ordinary editing.
ALTER TABLE entity_automations DISABLE TRIGGER project_interactive_transfer;
DO $$ DECLARE a jsonb; b jsonb; BEGIN
 SELECT actions_json#>'{0,transferConfig}' INTO STRICT a FROM entity_automations WHERE id=370 AND entity_id=289;
 SELECT actions_json#>'{0,transferConfig}' INTO STRICT b FROM entity_automations WHERE id=401 AND entity_id=74;
 b := (b-'targetIsSource') || jsonb_build_object(
   'headerMappings',(a->'headerMappings')||'{"order_number":"order_number"}'::jsonb,
   'headerToLineMappings','{"project_name":"project","client":"client"}'::jsonb,
   'lineMappings',(b->'lineMappings')-ARRAY['project_name','client'],
   'fileMappings',(SELECT jsonb_object_agg(key,value-'optional') FROM jsonb_each(a->'fileMappings')));
 a := (a-ARRAY['intermediateEntityId','intermediateNumberFieldKey','intermediateSourceFieldKey','targetNumberFieldKey','intermediateMappings','fileMappings']) ||
   jsonb_build_object('targetEntityId',292,'headerMappings',(a->'intermediateMappings')||'{"offer":"$source","supplementary":"supplementary"}'::jsonb);
 IF NOT EXISTS(SELECT FROM entity_fields WHERE entity_id=289 AND is_active AND field_key='supplementary') THEN a:=a#-'{headerMappings,supplementary}'; END IF;
 UPDATE entity_automations SET actions_json=jsonb_set(actions_json,'{0,transferConfig}',a),updated_at=now() WHERE id=370;
 UPDATE entity_automations SET entity_id=292,actions_json=jsonb_set(actions_json,'{0,transferConfig}',b),updated_at=now() WHERE id=401;
 UPDATE entity_automations SET entity_id=292,updated_at=now() WHERE id=406 AND entity_id=74;
 UPDATE transfer_policies p SET entity_id=e.entity_id,config=(e.actions_json#>'{0,transferConfig}')||jsonb_build_object('enabled',e.is_active,'managedByAutomation',true),revision=revision+1 FROM entity_automations e WHERE e.id=p.automation_id AND e.id IN(370,401);
END $$;
ALTER TABLE entity_automations ENABLE TRIGGER project_interactive_transfer;
UPDATE card_templates SET layout=jsonb_insert(jsonb_insert(layout,'{tabs,0,sections,0,blocks,1}',
 '{"id":"order_client","kind":"field","fieldKey":"client","span":1,"columns":[],"modes":["view","edit","create"]}'),'{tabs,0,sections,0,blocks,4}',
 '{"id":"order_offer","kind":"field","fieldKey":"offer","span":1,"columns":[],"modes":["view","edit"]}') WHERE id=12;
UPDATE card_templates SET layout=jsonb_set(layout,'{tabs,0,sections,5,blocks,0}',layout#>'{tabs,0,sections,5,blocks,0}'||'{"columns":[],"modes":["view","edit"]}') WHERE id=12;
UPDATE card_templates SET layout=jsonb_insert(layout,'{tabs,0,sections,2}',(SELECT layout#>'{tabs,0,sections,2}' FROM card_templates WHERE id=12)) WHERE id=9;
UPDATE entity_automations SET name_json='{"ru":"Передача в производство: заказ ERP и изделия","en":"Production: ERP order and items","he":"העברה לייצור: הזמנה ופריטים"}' WHERE id=401;
INSERT INTO entity_automations(entity_id,name_json,is_active,trigger_json,conditions_json,actions_json)
VALUES(289,'{"ru":"Архивировать проект, если все КП не реализованы и нет заказов","en":"Archive project without orders when all quotes are lost","he":"ארכוב פרויקט ללא הזמנות כאשר כל ההצעות נדחו"}',true,
'{"type":"status_changed","toStatusId":673}','[]','[{"type":"archive_related_if_all","relationId":62,"statusId":673,"blockingRelationIds":[63,23,37,24]}]');
INSERT INTO translations(translation_key,translations_json) VALUES
('auto.act.archiveParent','{"ru":"Архивировать родителя по статусу всех записей","en":"Archive parent by status of all records","he":"ארכוב רשומת אב לפי סטטוס כל הרשומות"}'),
('auto.archiveBlock','{"ru":"Не архивировать, если по отмеченным связям есть записи, включая архивные:","en":"Keep active if any of these links exist, including archived records:","he":"לא לארכב אם קיימים קישורים מסומנים, כולל רשומות בארכיון:"}'),
('auto.archiveRequired','{"ru":"Выберите родителя, статус и блокирующие связи","en":"Select a parent, status and blocking links","he":"יש לבחור רשומת אב, סטטוס וקישורים חוסמים"}'),
('auto.archiveAll','{"ru":"Архивировать, только если все записи по этой связи имеют статус:","en":"Archive only if all linked records have this status:","he":"לארכב רק אם לכל הרשומות המקושרות סטטוס זה:"}') ON CONFLICT (translation_key) DO NOTHING;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pages WHERE id=373 AND mirror_entity_id=292)
 OR NOT EXISTS(SELECT FROM views WHERE id=199 AND entity_id=292)
 OR (SELECT count(*) FROM record_links WHERE relation_id IN (155,162,164) AND target_record_id=15695)<>8
 OR (SELECT count(*) FROM entity_records WHERE entity_id=74)<>958
 OR (SELECT count(*) FROM entity_statuses WHERE entity_id=292)<>5
 OR EXISTS(SELECT FROM entity_records WHERE id=15696)
 THEN RAISE EXCEPTION 'Postconditions failed'; END IF;
END $$;

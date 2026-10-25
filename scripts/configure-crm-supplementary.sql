-- Reusable automation configuration for supplementary offers. Never changes ERP entities.
DO $$
DECLARE e integer; sid integer; new_order integer; t record; tab jsonb; sec jsonb; tabs jsonb; sections jsonb; blocks jsonb; removed text[]; label_ref text;
BEGIN
 SELECT id INTO e FROM entities WHERE entity_key='Offers';
 IF e IS NULL THEN RETURN; END IF;
 SELECT id::text INTO label_ref FROM tags WHERE name_json->>'ru'='Доп. заказ' AND 'records'=ANY(applicable_to) ORDER BY id LIMIT 1;
 label_ref=coalesce(label_ref,'Доп. заказ');
 SELECT sort_order INTO new_order FROM entity_statuses WHERE entity_id=e AND status_key='new';
 IF NOT EXISTS (SELECT 1 FROM entity_statuses WHERE entity_id=e AND status_key='supplementary') THEN
   UPDATE entity_statuses SET sort_order=sort_order+1 WHERE entity_id=e AND sort_order>coalesce(new_order,0);
   INSERT INTO entity_statuses(entity_id,status_key,name_json,sort_order,color)
   VALUES(e,'supplementary','{"ru":"Доп. заказ","en":"Additional order","he":"הזמנה נוספת"}',coalesce(new_order,0)+1,'#d97706');
 END IF;
 SELECT id INTO sid FROM entity_statuses WHERE entity_id=e AND status_key='supplementary';
 UPDATE pages SET status_scope_json=jsonb_set(status_scope_json,'{statusIds}',coalesce(status_scope_json->'statusIds','[]') || to_jsonb(sid))
 WHERE path='/crm-sales' AND mirror_entity_id=e AND NOT coalesce(status_scope_json->'statusIds','[]') @> to_jsonb(ARRAY[sid]);
 -- Keep stored historical values; hide obsolete switches instead of destroying data.
 UPDATE entity_fields SET is_active=false WHERE entity_id=e AND field_key IN ('supplementary','skip_measurement');
 -- Preserve the user's layout/style, removing only the two obsolete field blocks
 -- and their row references (both published and draft templates).
 FOR t IN SELECT id,layout FROM card_templates WHERE entity_id=e LOOP
   tabs='[]';
   FOR tab IN SELECT value FROM jsonb_array_elements(t.layout->'tabs') LOOP
     sections='[]';
     FOR sec IN SELECT value FROM jsonb_array_elements(tab->'sections') LOOP
       SELECT coalesce(array_agg(b->>'id'),'{}') INTO removed FROM jsonb_array_elements(sec->'blocks') b
       WHERE b->>'fieldKey' IN ('supplementary','skip_measurement');
       SELECT coalesce(jsonb_agg(b),'[]') INTO blocks FROM jsonb_array_elements(sec->'blocks') b WHERE NOT (b->>'id'=ANY(removed));
       sec=jsonb_set(sec,'{blocks}',blocks);
       IF sec ? 'rows' THEN
         sec=jsonb_set(sec,'{rows}',coalesce((SELECT jsonb_agg(jsonb_set(r,'{blockIds}',
           coalesce((SELECT jsonb_agg(v) FROM jsonb_array_elements(r->'blockIds') v WHERE NOT (v#>>'{}'=ANY(removed))),'[]')))
           FROM jsonb_array_elements(sec->'rows') r),'[]'));
       END IF;
       sections=sections || jsonb_build_array(sec);
     END LOOP;
     tabs=tabs || jsonb_build_array(jsonb_set(tab,'{sections}',sections));
   END LOOP;
   IF t.layout->'tabs' IS DISTINCT FROM tabs THEN
     UPDATE card_templates SET layout=jsonb_set(layout,'{tabs}',tabs),revision=revision+1,updated_at=now() WHERE id=t.id;
   END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM entity_automations WHERE entity_id=e AND name_json->>'en'='CRM: retain additional-order label') THEN
   INSERT INTO entity_automations(entity_id,name_json,is_active,trigger_json,conditions_json,actions_json)
   VALUES(e,'{"ru":"КП: ярлык «Доп. заказ»","en":"CRM: retain additional-order label","he":"הצעה: תווית הזמנה נוספת"}',true,
     '{"type":"record_created_or_status_changed"}',
     jsonb_build_array(jsonb_build_object('fieldKey','__status__','operator','eq','value',sid)),
     jsonb_build_array(jsonb_build_object('type','add_label','label',label_ref)));
 END IF;
 -- Preserve the meaning of previously checked switches without moving their status.
 UPDATE entity_records SET labels=labels || jsonb_build_array(label_ref)
 WHERE entity_id=e AND (values_json->>'supplementary'='true' OR status_id=sid) AND NOT labels @> jsonb_build_array(label_ref);
END $$;

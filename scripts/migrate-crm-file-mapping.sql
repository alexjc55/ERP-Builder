-- CRM file hub -> existing ERP file fields. Does not change ERP fields.
BEGIN;
ALTER TABLE record_transfers ADD COLUMN IF NOT EXISTS file_selections jsonb NOT NULL DEFAULT '{}';
CREATE OR REPLACE FUNCTION pg_temp.crm_clean_layout(v jsonb, p text DEFAULT '', removed text[] DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb; x record;
BEGIN
 IF removed IS NULL THEN
   SELECT coalesce(array_agg(b->>'id'),'{}') INTO removed FROM jsonb_path_query(v,'$.tabs[*].sections[*].blocks[*]') b
   WHERE b->>'fieldKey'=ANY(ARRAY['order_file','drawing','production_order','painting_order','eskiz','dwg_drawings']);
 END IF;
 IF jsonb_typeof(v)='array' THEN
   SELECT coalesce(jsonb_agg(pg_temp.crm_clean_layout(value,p||'/'||ordinality,removed) ORDER BY ordinality),'[]') INTO result
   FROM jsonb_array_elements(v) WITH ORDINALITY
   WHERE NOT coalesce((value->>'kind' IN ('field','relatedTable') AND value->>'fieldKey'=ANY(ARRAY['order_file','drawing','production_order','painting_order','eskiz','dwg_drawings'])),false)
     AND NOT (p LIKE '%/blockIds' AND (value #>> '{}')=ANY(removed));
   RETURN result;
 ELSIF jsonb_typeof(v)='object' THEN
   result='{}';
   FOR x IN SELECT * FROM jsonb_each(v) LOOP
     result=result||jsonb_build_object(x.key,CASE WHEN x.key='id' AND p ~ '^/tabs/[0-9]+$' AND x.value='"main"'::jsonb THEN to_jsonb('crm_tab_'||md5(p)) ELSE pg_temp.crm_clean_layout(x.value,p||'/'||x.key,removed) END);
   END LOOP;
   RETURN result;
 END IF;
 RETURN v;
END $$;
DO $$
DECLARE e integer; f record; mapping jsonb; types jsonb;
BEGIN
 types='[{"id":"quote","name":"КП"},{"id":"order","name":"Заказ"},{"id":"production_order","name":"Заказ на производство"},{"id":"painting_order","name":"Заказ на покраску"},{"id":"measurement","name":"Замер"},{"id":"drawing","name":"Чертёж"},{"id":"dwg","name":"DWG"},{"id":"source","name":"Документация клиента"},{"id":"contract","name":"Договор"}]';
 FOR e IN SELECT id FROM entities WHERE entity_key IN ('Offers','offer_orders') LOOP
   UPDATE entity_fields SET file_config_json=jsonb_set(file_config_json,'{documentTypes}',
     coalesce(file_config_json->'documentTypes','[]') ||
     (SELECT coalesce(jsonb_agg(t||'{"allowedSources":["server","link","gdrive"]}'::jsonb),'[]') FROM jsonb_array_elements(types)t
      WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(file_config_json->'documentTypes','[]')) old WHERE old->>'id'=t->>'id')))
     WHERE entity_id=e AND field_key='files' AND field_type='files';
   FOR f IN SELECT * FROM (VALUES ('order_file','order'),('drawing','drawing'),('production_order','production_order'),('painting_order','painting_order'),('eskiz','measurement'),('dwg_drawings','dwg')) x(k,t) LOOP
     UPDATE entity_records SET values_json=jsonb_set(values_json,'{files}',
       coalesce(values_json->'files','[]') || jsonb_build_array(jsonb_build_object('id','migrated_'||f.k,'typeId',f.t,'tags','[]'::jsonb,'file',values_json->f.k,'versions','[]'::jsonb))) - f.k,
       version=version+1,updated_at=now()
     WHERE entity_id=e AND jsonb_typeof(values_json->f.k)='object'
       AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(values_json->'files','[]')) a WHERE a->>'id'='migrated_'||f.k);
   END LOOP;
   UPDATE entity_fields SET is_active=false,show_in_table=false
    WHERE entity_id=e AND field_type='file' AND field_key=ANY(ARRAY['order_file','drawing','production_order','painting_order','eskiz','dwg_drawings']);
   UPDATE card_templates SET layout=pg_temp.crm_clean_layout(layout),revision=revision+1
    WHERE entity_id=e AND layout::text ~ '"(order_file|drawing|production_order|painting_order|eskiz|dwg_drawings)"';
 END LOOP;
 SELECT jsonb_object_agg(k,jsonb_build_object('fieldKey','files','additionalFieldKeys',jsonb_build_array('shared_files'),'typeId',t)) INTO mapping FROM
   (VALUES ('order_file','order'),('drawing','drawing'),('production_order','production_order'),('painting_order','painting_order'),('eskiz','measurement'),('dwg_drawings','dwg')) x(k,t);
 UPDATE transfer_policies SET config=jsonb_set(jsonb_set(jsonb_set(config,'{headerMappings}',
    coalesce(config->'headerMappings','{}')-ARRAY['order_file','drawing','production_order','painting_order','eskiz','dwg_drawings']),'{intermediateMappings}',
    coalesce(config->'intermediateMappings','{}')-ARRAY['order_file','drawing','production_order','painting_order','eskiz','dwg_drawings']),'{fileMappings}',mapping),
    revision=revision+1
 WHERE entity_id=(SELECT id FROM entities WHERE entity_key='Offers') AND config->'fileMappings' IS NULL;
END $$;
COMMIT;

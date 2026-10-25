-- Use the shared dependent-relation mechanism, including scoped candidates,
-- quick-create context and server-side selection integrity.
UPDATE entity_fields f
SET dependency_config_json=coalesce(f.dependency_config_json,'{}') ||
    '{"dependsOnFieldKey":"client","relatedFilterFieldKey":"client"}'::jsonb
FROM entities e
WHERE f.entity_id=e.id AND e.entity_key IN ('Offers','offer_orders')
  AND f.field_key='project' AND f.field_type='relation';

-- Place client before project without replacing any user's design settings.
CREATE OR REPLACE FUNCTION pg_temp.crm_client_first(j jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb=j; k text; v jsonb; ci bigint; pi bigint; cid text; pid text;
BEGIN
 IF jsonb_typeof(j)='array' THEN
   SELECT coalesce(jsonb_agg(pg_temp.crm_client_first(value) ORDER BY ord),'[]')
   INTO result FROM jsonb_array_elements(j) WITH ORDINALITY a(value,ord);
 ELSIF jsonb_typeof(j)='object' THEN
   FOR k,v IN SELECT * FROM jsonb_each(j) LOOP
     result=jsonb_set(result,ARRAY[k],pg_temp.crm_client_first(v));
   END LOOP;
   IF jsonb_typeof(j->'blocks')='array' THEN
     SELECT ord,value->>'id' INTO ci,cid FROM jsonb_array_elements(j->'blocks') WITH ORDINALITY a(value,ord) WHERE value->>'fieldKey'='client' LIMIT 1;
     SELECT ord,value->>'id' INTO pi,pid FROM jsonb_array_elements(j->'blocks') WITH ORDINALITY a(value,ord) WHERE value->>'fieldKey'='project' LIMIT 1;
     IF ci>pi THEN
       SELECT jsonb_agg(value ORDER BY CASE ord WHEN ci THEN pi WHEN pi THEN ci ELSE ord END) INTO v
       FROM jsonb_array_elements(result->'blocks') WITH ORDINALITY a(value,ord);
       result=jsonb_set(result,'{blocks}',v);
       IF jsonb_typeof(result->'rows')='array' THEN
         SELECT jsonb_agg(CASE WHEN jsonb_typeof(r->'blockIds')='array' THEN
           jsonb_set(r,'{blockIds}',(SELECT jsonb_agg(CASE b#>>'{}' WHEN cid THEN to_jsonb(pid) WHEN pid THEN to_jsonb(cid) ELSE b END ORDER BY n)
           FROM jsonb_array_elements(r->'blockIds') WITH ORDINALITY x(b,n))) ELSE r END ORDER BY rn)
         INTO v FROM jsonb_array_elements(result->'rows') WITH ORDINALITY x(r,rn);
         result=jsonb_set(result,'{rows}',v);
       END IF;
     END IF;
   END IF;
 END IF;
 RETURN result;
END $$;
UPDATE card_templates SET layout=pg_temp.crm_client_first(layout),revision=revision+1
WHERE entity_id IN(SELECT id FROM entities WHERE entity_key IN ('Offers','offer_orders'))
AND layout IS DISTINCT FROM pg_temp.crm_client_first(layout);

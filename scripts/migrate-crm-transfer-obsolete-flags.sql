-- Removed CRM toggles must no longer participate in transfer mappings.
-- Preserve all unrelated mappings and bump policy revision to invalidate old previews.
UPDATE transfer_policies p
SET config=jsonb_set(p.config,'{intermediateMappings}',
  (SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb)
   FROM jsonb_each(p.config->'intermediateMappings')
   WHERE value NOT IN ('"supplementary"'::jsonb,'"skip_measurement"'::jsonb))),
 revision=p.revision+1
WHERE p.entity_id IN(SELECT id FROM entities WHERE entity_key='Offers')
AND EXISTS(SELECT 1 FROM jsonb_each(p.config->'intermediateMappings')
           WHERE value IN ('"supplementary"'::jsonb,'"skip_measurement"'::jsonb));

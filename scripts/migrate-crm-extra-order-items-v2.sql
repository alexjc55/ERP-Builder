-- CRM (Replit only): доп. позиции → доп. КП on card save; transferred positions are locked and show their КП.
BEGIN;

-- Each additional position remembers the КП it was transferred into.
INSERT INTO relations (source_entity_id, target_entity_id, relation_key, relation_type, name_json, inverse_name_json)
SELECT x.id, 289, 'extra_offer', 'many_to_one', '{"ru":"КП","en":"Quote","he":"הצעת מחיר"}', '{"ru":"Доп. позиции заказа","en":"Order additional positions","he":"פריטים נוספים של ההזמנה"}'
FROM entities x WHERE x.entity_key = 'extra_order_items'
  AND NOT EXISTS (SELECT 1 FROM relations WHERE relation_key = 'extra_offer' AND source_entity_id = x.id);

INSERT INTO entity_fields (entity_id, field_key, name_json, field_type, is_required, sort_order, relation_config_json, options_json)
SELECT x.id, 'offer', '{"ru":"КП","en":"Quote","he":"הצעת מחיר"}', 'relation', false, 6,
  jsonb_build_object('relationId', (SELECT id FROM relations WHERE relation_key = 'extra_offer' AND source_entity_id = x.id),
    'selectionMode', 'single', 'relatedFieldKey', 'number'),
  '[]'::jsonb
FROM entities x WHERE x.entity_key = 'extra_order_items'
  AND NOT EXISTS (SELECT 1 FROM entity_fields f WHERE f.entity_id = x.id AND f.field_key = 'offer');

-- «Передана в доп. КП» is read-only for people.
UPDATE entity_statuses s SET locks_record = true, updated_at = now()
FROM entities x
WHERE x.entity_key = 'extra_order_items' AND s.entity_id = x.id AND s.status_key = 'in_offer' AND NOT s.locks_record;

-- The доп. КП automation runs on card save and links each position to its КП.
UPDATE entity_automations
SET trigger_json = trigger_json || '{"runOn":"card_save"}'::jsonb,
    actions_json = jsonb_set(actions_json, '{0,copyLines,sourceLinkFieldKey}', '"offer"'),
    updated_at = now()
WHERE id = 406 AND (trigger_json->>'runOn' IS DISTINCT FROM 'card_save' OR actions_json->0->'copyLines'->>'sourceLinkFieldKey' IS NULL);

-- Show the КП column in the order card's «Доп. позиции» table.
UPDATE card_templates
SET layout = replace(layout::text, '"columns": ["product", "location", "quantity", "unit", "comment", "__status__"], "fieldKey": "extra_items"',
  '"columns": ["product", "location", "quantity", "unit", "comment", "__status__", "offer"], "fieldKey": "extra_items"')::jsonb,
  revision = revision + 1, updated_at = now()
WHERE id = 12 AND layout::text LIKE '%"columns": ["product", "location", "quantity", "unit", "comment", "__status__"], "fieldKey": "extra_items"%';

COMMIT;

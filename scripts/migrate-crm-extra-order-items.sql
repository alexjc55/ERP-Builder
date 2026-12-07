-- CRM (Replit only): «Доп. позиции» in the order card + button «Сформировать доп. КП».
-- Idempotent: every object is looked up by its key before it is created.
BEGIN;

INSERT INTO entities (entity_key, name_json, icon, allow_no_status, folder_id)
SELECT 'extra_order_items', '{"ru":"Доп. позиции заказа","en":"Additional order positions","he":"פריטים נוספים להזמנה"}', 'list-plus', false,
       (SELECT folder_id FROM entities WHERE entity_key = 'order_positions')
WHERE NOT EXISTS (SELECT 1 FROM entities WHERE entity_key = 'extra_order_items');

INSERT INTO entity_statuses (entity_id, status_key, name_json, color, is_default, sort_order)
SELECT e.id, v.k, v.n::jsonb, v.c, v.d, v.o
FROM entities e, (VALUES
  ('new', '{"ru":"Новая","en":"New","he":"חדש"}', '#2563eb', true, 0),
  ('in_offer', '{"ru":"Передана в доп. КП","en":"Sent to additional quote","he":"הועבר להצעה נוספת"}', '#16a34a', false, 1)
) AS v(k, n, c, d, o)
WHERE e.entity_key = 'extra_order_items'
  AND NOT EXISTS (SELECT 1 FROM entity_statuses s WHERE s.entity_id = e.id AND s.status_key = v.k);

INSERT INTO relations (source_entity_id, target_entity_id, relation_key, relation_type, name_json, inverse_name_json)
SELECT x.id, 74, 'extra_order', 'many_to_one', '{"ru":"Заказ","en":"Order","he":"הזמנה"}', '{"ru":"Доп. позиции","en":"Additional positions","he":"פריטים נוספים"}'
FROM entities x WHERE x.entity_key = 'extra_order_items'
  AND NOT EXISTS (SELECT 1 FROM relations WHERE relation_key = 'extra_order' AND source_entity_id = x.id);
INSERT INTO relations (source_entity_id, target_entity_id, relation_key, relation_type, name_json, inverse_name_json)
SELECT x.id, 78, 'extra_product', 'many_to_one', '{"ru":"Товар каталога","en":"Catalog product","he":"מוצר קטלוג"}', '{}'
FROM entities x WHERE x.entity_key = 'extra_order_items'
  AND NOT EXISTS (SELECT 1 FROM relations WHERE relation_key = 'extra_product' AND source_entity_id = x.id);
INSERT INTO relations (source_entity_id, target_entity_id, relation_key, relation_type, name_json, inverse_name_json)
SELECT 289, 74, 'source_order', 'many_to_one', '{"ru":"Исходный заказ","en":"Source order","he":"הזמנת מקור"}', '{"ru":"Доп. КП","en":"Additional quotes","he":"הצעות נוספות"}'
WHERE NOT EXISTS (SELECT 1 FROM relations WHERE relation_key = 'source_order' AND source_entity_id = 289);

-- Fields of the new positions entity.
INSERT INTO entity_fields (entity_id, field_key, name_json, field_type, is_required, sort_order, relation_config_json, options_json)
SELECT x.id, v.k, v.n::jsonb, v.t, v.r, v.o,
  CASE v.k
    WHEN 'order' THEN jsonb_build_object('relationId', (SELECT id FROM relations WHERE relation_key='extra_order' AND source_entity_id=x.id), 'selectionMode','single','relatedFieldKey','order_number')
    WHEN 'product' THEN jsonb_build_object('relationId', (SELECT id FROM relations WHERE relation_key='extra_product' AND source_entity_id=x.id), 'selectionMode','single','relatedFieldKey','product_name','showStatus',false)
    ELSE '{}'::jsonb END,
  CASE v.k WHEN 'unit' THEN (SELECT options_json FROM entity_fields WHERE entity_id=433 AND field_key='unit') ELSE '[]'::jsonb END
FROM entities x, (VALUES
  ('order', '{"ru":"Заказ","en":"Order","he":"הזמנה"}', 'relation', false, 0),
  ('product', '{"ru":"Товар каталога","en":"Catalog product","he":"מוצר קטלוג"}', 'relation', true, 1),
  ('location', '{"ru":"Место расположения","en":"Location","he":"מיקום"}', 'text', false, 2),
  ('quantity', '{"ru":"Количество","en":"Quantity","he":"כמות"}', 'number', true, 3),
  ('unit', '{"ru":"Единица измерения","en":"Unit","he":"יחידה"}', 'select', false, 4),
  ('comment', '{"ru":"Комментарий","en":"Comment","he":"הערה"}', 'textarea', false, 5)
) AS v(k, n, t, r, o)
WHERE x.entity_key = 'extra_order_items'
  AND NOT EXISTS (SELECT 1 FROM entity_fields f WHERE f.entity_id = x.id AND f.field_key = v.k);

-- Order: list of additional positions + the project's client (read-only lookup, used for the new quote).
INSERT INTO entity_fields (entity_id, field_key, name_json, field_type, sort_order, relation_config_json)
SELECT 74, 'extra_items', '{"ru":"Доп. позиции","en":"Additional positions","he":"פריטים נוספים"}', 'relation', 200,
  jsonb_build_object('relationId', r.id, 'selectionMode', 'multiple', 'relatedFieldKey', 'location', 'allowCreate', true)
FROM relations r JOIN entities x ON x.id = r.source_entity_id AND x.entity_key = 'extra_order_items'
WHERE r.relation_key = 'extra_order' AND NOT EXISTS (SELECT 1 FROM entity_fields WHERE entity_id = 74 AND field_key = 'extra_items');
INSERT INTO entity_fields (entity_id, field_key, name_json, field_type, sort_order, relation_config_json)
SELECT 74, 'client', '{"ru":"Клиент","en":"Client","he":"לקוח"}', 'lookup', 201,
  jsonb_build_object('relationId', 23, 'relatedFieldKey', 'client')
WHERE NOT EXISTS (SELECT 1 FROM entity_fields WHERE entity_id = 74 AND field_key = 'client');

-- Quote: link to the order the additional quote came from.
INSERT INTO entity_fields (entity_id, field_key, name_json, field_type, sort_order, relation_config_json)
SELECT 289, 'source_order', '{"ru":"Исходный заказ","en":"Source order","he":"הזמנת מקור"}', 'relation', 200,
  jsonb_build_object('relationId', r.id, 'selectionMode', 'single', 'relatedFieldKey', 'order_number')
FROM relations r WHERE r.relation_key = 'source_order' AND r.source_entity_id = 289
  AND NOT EXISTS (SELECT 1 FROM entity_fields WHERE entity_id = 289 AND field_key = 'source_order');

-- Button automation on the order.
INSERT INTO entity_automations (entity_id, name_json, is_active, trigger_json, conditions_json, condition_conjunction, actions_json, sort_order)
SELECT 74, '{"ru":"Сформировать доп. КП","en":"Create additional quote","he":"יצירת הצעה נוספת"}', true,
  '{"type":"manual_button","buttonLabel":{"ru":"Сформировать доп. КП","en":"Create additional quote","he":"יצירת הצעה נוספת"}}',
  '[]', 'and',
  jsonb_build_array(jsonb_build_object(
    'type', 'create_record', 'targetEntityId', 289, 'statusId', 718,
    'linkBackFieldKey', 'source_order',
    'mapping', '[
      {"targetFieldKey":"project","sourceType":"field","sourceFieldKey":"project"},
      {"targetFieldKey":"client","sourceType":"field","sourceFieldKey":"client"},
      {"targetFieldKey":"project_manager","sourceType":"field","sourceFieldKey":"project_manager"},
      {"targetFieldKey":"designer","sourceType":"field","sourceFieldKey":"designer"},
      {"targetFieldKey":"manufacturer","sourceType":"field","sourceFieldKey":"manufacturer"}
    ]'::jsonb,
    'copyLines', jsonb_build_object(
      'sourceFieldKey', 'extra_items', 'targetFieldKey', 'products',
      'mapping', '{"product":"product","location":"location","quantity":"quantity","unit":"unit"}'::jsonb,
      'onlyStatusIds', jsonb_build_array(s_new.id), 'doneStatusId', s_done.id, 'requireLines', true)
  )), 1000
FROM entities x
JOIN entity_statuses s_new ON s_new.entity_id = x.id AND s_new.status_key = 'new'
JOIN entity_statuses s_done ON s_done.entity_id = x.id AND s_done.status_key = 'in_offer'
WHERE x.entity_key = 'extra_order_items'
  AND NOT EXISTS (SELECT 1 FROM entity_automations WHERE entity_id = 74 AND trigger_json->>'type' = 'manual_button');

COMMIT;

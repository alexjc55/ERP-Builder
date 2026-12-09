-- В заказе нельзя добавлять «Позиции заказа» вручную; добавляются только «Доп. позиции».
UPDATE entity_fields
   SET relation_config_json = relation_config_json || '{"allowCreate": false}'::jsonb
 WHERE entity_id = 74 AND field_key = 'positions';

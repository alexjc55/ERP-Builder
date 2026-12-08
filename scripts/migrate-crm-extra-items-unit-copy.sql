-- Доп. позиции замера: единица измерения подставляется из выбранного товара каталога.
UPDATE entity_fields
   SET copy_value_config_json = '{"relationFieldKey": "product", "sourceFieldKey": "product_units_of_measurement"}'::jsonb
 WHERE entity_id = 442 AND field_key = 'unit';

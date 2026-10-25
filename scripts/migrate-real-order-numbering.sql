-- Configure the existing ERP order field, without rewriting historical orders.
-- Match stable keys, never IDs from the development database.
BEGIN;
DO $$
DECLARE
  f entity_fields%ROWTYPE;
BEGIN
  SELECT ef.* INTO f FROM entity_fields ef
    JOIN entities e ON e.id=ef.entity_id
    WHERE e.entity_key='orders' AND ef.field_key='order_number'
    FOR UPDATE OF ef;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Existing orders.order_number field is required';
  END IF;
  IF f.field_type NOT IN ('text','auto_number') THEN
    RAISE EXCEPTION 'Unexpected type of orders.order_number: %', f.field_type;
  END IF;
  -- A rerun must not reset an advanced counter or overwrite later customisation.
  IF f.field_type='text' THEN
    UPDATE entity_fields SET field_type='auto_number',
      numbering_config_json='{"prefix":"","nextNumber":50000,"minDigits":0}'::jsonb,
      updated_at=now()
    WHERE id=f.id;
  END IF;
END $$;
COMMIT;

-- Development verification, always rolls back. Never run against production.
BEGIN;
DO $$
DECLARE e integer; n bigint; actual text; before_values jsonb;
BEGIN
  SELECT id INTO STRICT e FROM entities WHERE entity_key='orders';
  SELECT (numbering_config_json->>'nextNumber')::bigint INTO STRICT n
    FROM entity_fields WHERE entity_id=e AND field_key='order_number' AND field_type='auto_number' FOR UPDATE;
  IF n <> 50000 THEN RAISE EXCEPTION 'Expected initial counter 50000, got %',n; END IF;
  SELECT jsonb_object_agg(id,values_json) INTO before_values FROM entity_records WHERE entity_id=e;
  INSERT INTO entity_records(id,entity_id,values_json) VALUES(-50000,e,'{}')
    RETURNING values_json->>'order_number' INTO actual;
  IF actual <> '50000' THEN RAISE EXCEPTION 'First generated number: %',actual; END IF;
  INSERT INTO entity_records(id,entity_id,values_json) VALUES(-50001,e,'{"order_number":"untrusted-input"}')
    RETURNING values_json->>'order_number' INTO actual;
  IF actual <> '50001' THEN RAISE EXCEPTION 'Second generated number: %',actual; END IF;
  IF before_values IS DISTINCT FROM (
    SELECT jsonb_object_agg(id,values_json) FROM entity_records WHERE entity_id=e AND id NOT IN (-50000,-50001)
  ) THEN RAISE EXCEPTION 'Historical values changed'; END IF;
  BEGIN
    UPDATE entity_records SET values_json=jsonb_set(values_json,'{order_number}','"changed"') WHERE id=-50000;
    RAISE EXCEPTION 'Number mutation was not rejected';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
ROLLBACK;

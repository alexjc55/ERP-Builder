BEGIN;
CREATE TABLE IF NOT EXISTS transfer_policies (
 entity_id integer PRIMARY KEY REFERENCES entities(id) ON DELETE CASCADE,
 revision integer NOT NULL DEFAULT 1, config jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS record_transfers (
 id serial PRIMARY KEY, request_key text NOT NULL UNIQUE,
 source_record_id integer NOT NULL REFERENCES entity_records(id) ON DELETE RESTRICT,
 target_record_id integer NOT NULL REFERENCES entity_records(id) ON DELETE RESTRICT,
 actor_id integer REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS record_transfers_source_idx ON record_transfers(source_record_id);
CREATE TABLE IF NOT EXISTS transfer_allocations (
 id serial PRIMARY KEY,
 transfer_id integer NOT NULL REFERENCES record_transfers(id) ON DELETE RESTRICT,
 source_line_id integer NOT NULL REFERENCES entity_records(id) ON DELETE RESTRICT,
 target_line_id integer NOT NULL REFERENCES entity_records(id) ON DELETE RESTRICT,
 quantity_field_key text NOT NULL,
 quantity numeric(20,6) NOT NULL CHECK (quantity > 0),
 CONSTRAINT transfer_source_line_once UNIQUE(transfer_id,source_line_id)
);
CREATE INDEX IF NOT EXISTS transfer_allocations_source_idx ON transfer_allocations(source_line_id);
CREATE OR REPLACE FUNCTION guard_transferred_record() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  FOR a IN SELECT quantity_field_key, sum(quantity) quantity FROM transfer_allocations
           WHERE source_line_id = OLD.id GROUP BY quantity_field_key LOOP
    IF NEW.entity_id IS DISTINCT FROM OLD.entity_id
       OR jsonb_typeof(NEW.values_json->a.quantity_field_key) IS DISTINCT FROM 'number'
       OR (NEW.values_json->>a.quantity_field_key)::numeric < a.quantity THEN
      RAISE EXCEPTION 'Quantity cannot be below the already transferred amount' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF NEW.status_id IS DISTINCT FROM OLD.status_id AND
     current_setting('erp.transfer_write', true) IS DISTINCT FROM 'yes' AND
     EXISTS (SELECT 1 FROM transfer_policies WHERE entity_id = NEW.entity_id
       AND config->>'enabled' = 'true'
       AND (config->>'transferStatusId')::integer = NEW.status_id) THEN
    RAISE EXCEPTION 'Use the transfer operation to enter this status' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_transferred_record ON entity_records;
CREATE TRIGGER guard_transferred_record BEFORE UPDATE ON entity_records
 FOR EACH ROW EXECUTE FUNCTION guard_transferred_record();
CREATE OR REPLACE FUNCTION guard_allocated_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (
   SELECT 1 FROM transfer_allocations a JOIN record_transfers t ON t.id = a.transfer_id
   WHERE (a.source_line_id = OLD.target_record_id AND t.source_record_id = OLD.source_record_id)
      OR (a.source_line_id = OLD.source_record_id AND t.source_record_id = OLD.target_record_id)
 ) THEN
   RAISE EXCEPTION 'Cannot detach a position that has already been transferred' USING ERRCODE = '23514';
 END IF;
 RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS guard_allocated_link ON record_links;
CREATE TRIGGER guard_allocated_link BEFORE DELETE ON record_links FOR EACH ROW EXECUTE FUNCTION guard_allocated_link();
COMMIT;

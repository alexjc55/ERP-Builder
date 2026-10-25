BEGIN;
ALTER TABLE record_transfers ADD COLUMN IF NOT EXISTS intermediate_record_id integer REFERENCES entity_records(id) ON DELETE RESTRICT;
COMMIT;

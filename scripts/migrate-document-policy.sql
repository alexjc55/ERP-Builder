BEGIN;
CREATE TABLE IF NOT EXISTS document_policies (
  entity_id integer PRIMARY KEY REFERENCES entities(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 1,
  number_field_id integer REFERENCES entity_fields(id) ON DELETE RESTRICT,
  vat_field_id integer REFERENCES entity_fields(id) ON DELETE RESTRICT,
  prefix text NOT NULL DEFAULT '',
  next_number integer NOT NULL DEFAULT 1 CHECK (next_number > 0),
  default_vat_rate numeric(5,2) NOT NULL DEFAULT 18 CHECK (default_vat_rate BETWEEN 0 AND 100),
  CHECK (number_field_id IS NULL OR vat_field_id IS NULL OR number_field_id <> vat_field_id)
);

-- The guard covers EVERY write surface, including automation/import/bulk.
CREATE OR REPLACE FUNCTION apply_document_policy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  p document_policies%ROWTYPE;
  number_key text;
  vat_key text;
  candidate text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO p FROM document_policies WHERE entity_id = NEW.entity_id FOR UPDATE;
  ELSE
    SELECT * INTO p FROM document_policies WHERE entity_id = NEW.entity_id;
  END IF;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF p.number_field_id IS NOT NULL THEN
    SELECT field_key INTO number_key FROM entity_fields WHERE id = p.number_field_id;
    IF TG_OP = 'INSERT' THEN
      SELECT * INTO p FROM document_policies WHERE entity_id = NEW.entity_id FOR UPDATE;
      LOOP
        candidate := p.prefix || p.next_number::text;
        EXIT WHEN NOT EXISTS (
          SELECT 1 FROM entity_records WHERE entity_id = NEW.entity_id
            AND lower(btrim(values_json->>number_key)) = lower(btrim(candidate))
        );
        p.next_number := p.next_number + 1;
      END LOOP;
      NEW.values_json := jsonb_set(NEW.values_json, ARRAY[number_key], to_jsonb(candidate), true);
      UPDATE document_policies SET next_number = p.next_number + 1 WHERE entity_id = NEW.entity_id;
    ELSIF NEW.values_json->number_key IS DISTINCT FROM OLD.values_json->number_key THEN
      RAISE EXCEPTION 'Automatic document number cannot be changed' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF p.vat_field_id IS NOT NULL THEN
    SELECT field_key INTO vat_key FROM entity_fields WHERE id = p.vat_field_id;
    IF TG_OP = 'INSERT' AND (NOT NEW.values_json ? vat_key OR NEW.values_json->vat_key = 'null'::jsonb) THEN
      NEW.values_json := jsonb_set(NEW.values_json, ARRAY[vat_key], to_jsonb(p.default_vat_rate), true);
    END IF;
    IF NEW.values_json ? vat_key AND NEW.values_json->vat_key <> 'null'::jsonb THEN
      IF jsonb_typeof(NEW.values_json->vat_key) <> 'number' THEN
        RAISE EXCEPTION 'VAT must be a number' USING ERRCODE = '23514';
      END IF;
      IF (NEW.values_json->>vat_key)::numeric NOT BETWEEN 0 AND 100 THEN
        RAISE EXCEPTION 'VAT must be between 0 and 100' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.values_json ? vat_key
       AND OLD.values_json->vat_key <> 'null'::jsonb
       AND (NOT NEW.values_json ? vat_key OR NEW.values_json->vat_key = 'null'::jsonb) THEN
      RAISE EXCEPTION 'Stored VAT cannot be removed' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS record_document_policy ON entity_records;
CREATE TRIGGER record_document_policy BEFORE INSERT OR UPDATE OF values_json ON entity_records
  FOR EACH ROW EXECUTE FUNCTION apply_document_policy();

CREATE OR REPLACE FUNCTION protect_document_policy_field() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.field_key IS DISTINCT FROM OLD.field_key OR NEW.field_type IS DISTINCT FROM OLD.field_type
      OR NEW.entity_id IS DISTINCT FROM OLD.entity_id OR NEW.is_active IS DISTINCT FROM OLD.is_active)
     AND EXISTS (SELECT 1 FROM document_policies WHERE number_field_id = OLD.id OR vat_field_id = OLD.id) THEN
    RAISE EXCEPTION 'Disable the document policy before changing this field' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS document_policy_field_guard ON entity_fields;
CREATE TRIGGER document_policy_field_guard BEFORE UPDATE ON entity_fields
  FOR EACH ROW EXECUTE FUNCTION protect_document_policy_field();
COMMIT;

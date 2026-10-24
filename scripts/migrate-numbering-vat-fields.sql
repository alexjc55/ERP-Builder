BEGIN;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS default_vat_rate numeric(5,2) NOT NULL DEFAULT 18 CHECK (default_vat_rate BETWEEN 0 AND 100);
ALTER TABLE entity_fields ADD COLUMN IF NOT EXISTS default_value_source text;
ALTER TABLE entity_fields ADD COLUMN IF NOT EXISTS numbering_config_json jsonb NOT NULL DEFAULT '{"prefix":"","nextNumber":1,"minDigits":0}';

-- Old tables remain as a migration record. No record value is rewritten.
DROP TRIGGER IF EXISTS record_document_policy ON entity_records;
DROP TRIGGER IF EXISTS document_policy_field_guard ON entity_fields;
DO $$
DECLARE rate numeric;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='document_policies') THEN
    ALTER TABLE document_policies ADD COLUMN IF NOT EXISTS migrated_to_fields boolean NOT NULL DEFAULT false;
    IF (SELECT count(DISTINCT p.default_vat_rate) FROM document_policies p JOIN entity_fields f ON f.id=p.vat_field_id WHERE NOT p.migrated_to_fields) > 1 THEN
      RAISE EXCEPTION 'Existing entities have different default VAT rates. Choose one common rate in document_policies before migration; saved record VAT is not affected.';
    END IF;
    SELECT min(p.default_vat_rate) INTO rate FROM document_policies p JOIN entity_fields f ON f.id=p.vat_field_id WHERE NOT p.migrated_to_fields;
    IF rate IS NOT NULL THEN
      INSERT INTO app_settings(id,default_vat_rate) VALUES(1,rate)
        ON CONFLICT(id) DO UPDATE SET default_vat_rate=excluded.default_vat_rate;
    END IF;
    UPDATE entity_fields f SET field_type='auto_number', default_value=NULL, is_key=false, is_required=false, lock_after_create=false,
      numbering_config_json=jsonb_build_object('prefix',p.prefix,'nextNumber',p.next_number,'minDigits',0)
      FROM document_policies p WHERE p.number_field_id=f.id AND NOT p.migrated_to_fields;
    UPDATE entity_fields f SET default_value_source='erp_vat',default_value=NULL
      FROM document_policies p WHERE p.vat_field_id=f.id AND NOT p.migrated_to_fields;
    UPDATE document_policies SET migrated_to_fields=true WHERE NOT migrated_to_fields;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION apply_universal_field_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE f entity_fields%ROWTYPE; n bigint; digits integer; prefix text; candidate text; rate numeric;
BEGIN
  IF TG_OP='INSERT' THEN
    FOR f IN SELECT * FROM entity_fields WHERE entity_id=NEW.entity_id AND field_type='auto_number' AND is_active ORDER BY id FOR UPDATE LOOP
      n := (f.numbering_config_json->>'nextNumber')::bigint;
      digits := (f.numbering_config_json->>'minDigits')::integer;
      prefix := f.numbering_config_json->>'prefix';
      LOOP
        IF n > 2147483646 THEN RAISE EXCEPTION 'Automatic number sequence exhausted' USING ERRCODE='23514'; END IF;
        candidate := prefix || lpad(n::text,greatest(digits,length(n::text)),'0');
        EXIT WHEN NOT EXISTS(SELECT 1 FROM entity_records WHERE entity_id=NEW.entity_id AND lower(btrim(values_json->>f.field_key))=lower(btrim(candidate)));
        n := n+1;
      END LOOP;
      NEW.values_json := jsonb_set(NEW.values_json,ARRAY[f.field_key],to_jsonb(candidate),true);
      UPDATE entity_fields SET numbering_config_json=jsonb_set(numbering_config_json,'{nextNumber}',to_jsonb(n+1)) WHERE id=f.id;
    END LOOP;
  ELSE
    FOR f IN SELECT * FROM entity_fields WHERE entity_id=NEW.entity_id AND field_type='auto_number' LOOP
      IF NEW.values_json->f.field_key IS DISTINCT FROM OLD.values_json->f.field_key THEN
        RAISE EXCEPTION 'Automatic number cannot be changed' USING ERRCODE='23514';
      END IF;
    END LOOP;
  END IF;
  FOR f IN SELECT * FROM entity_fields WHERE entity_id=NEW.entity_id AND default_value_source='erp_vat' LOOP
    IF TG_OP='INSERT' AND f.is_active AND (NOT NEW.values_json ? f.field_key OR NEW.values_json->f.field_key='null'::jsonb) THEN
      SELECT default_vat_rate INTO rate FROM app_settings WHERE id=1;
      NEW.values_json := jsonb_set(NEW.values_json,ARRAY[f.field_key],to_jsonb(coalesce(rate,18)),true);
    END IF;
    IF NEW.values_json ? f.field_key AND NEW.values_json->f.field_key <> 'null'::jsonb THEN
      IF jsonb_typeof(NEW.values_json->f.field_key) <> 'number' THEN
        RAISE EXCEPTION 'VAT must be numeric' USING ERRCODE='23514';
      END IF;
      rate := (NEW.values_json->>f.field_key)::numeric;
      IF rate NOT BETWEEN 0 AND 100 OR rate <> round(rate,2) THEN
        RAISE EXCEPTION 'VAT must be between 0 and 100 with at most two decimals' USING ERRCODE='23514';
      END IF;
    ELSIF TG_OP='UPDATE' AND OLD.values_json ? f.field_key AND OLD.values_json->f.field_key <> 'null'::jsonb THEN
      RAISE EXCEPTION 'Stored VAT cannot be removed' USING ERRCODE='23514';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS record_universal_field_defaults ON entity_records;
CREATE TRIGGER record_universal_field_defaults BEFORE INSERT OR UPDATE OF values_json ON entity_records FOR EACH ROW EXECUTE FUNCTION apply_universal_field_defaults();

CREATE OR REPLACE FUNCTION protect_universal_field_config() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cfg jsonb;
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.field_type='auto_number' THEN
    IF TG_OP='DELETE' THEN
      IF EXISTS(SELECT 1 FROM entity_records WHERE entity_id=OLD.entity_id AND values_json ? OLD.field_key) THEN
        RAISE EXCEPTION 'A numbering field with issued numbers cannot be deleted' USING ERRCODE='23514';
      END IF;
      RETURN OLD;
    END IF;
    IF (NEW.field_type,NEW.field_key,NEW.entity_id) IS DISTINCT FROM (OLD.field_type,OLD.field_key,OLD.entity_id) THEN
      RAISE EXCEPTION 'Numbering field type, key and entity cannot change' USING ERRCODE='23514';
    END IF;
    IF (NEW.numbering_config_json->>'nextNumber')::bigint < (OLD.numbering_config_json->>'nextNumber')::bigint THEN
      RAISE EXCEPTION 'Next number cannot move backwards; refresh field settings' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.default_value_source IS NOT NULL AND (NEW.default_value_source <> 'erp_vat' OR NEW.field_type NOT IN ('number','percent')) THEN
    RAISE EXCEPTION 'ERP VAT default requires a numeric field' USING ERRCODE='23514';
  END IF;
  IF NEW.default_value_source IS NOT NULL THEN NEW.default_value := NULL; END IF;
  IF NEW.field_type='auto_number' THEN
    cfg := NEW.numbering_config_json;
    IF cfg->>'prefix' IS NULL OR length(cfg->>'prefix')>80 OR jsonb_typeof(cfg->'prefix')<>'string'
       OR cfg->>'nextNumber' IS NULL OR (cfg->>'nextNumber') !~ '^[0-9]+$'
       OR (cfg->>'nextNumber')::numeric NOT BETWEEN 1 AND 2147483647
       OR cfg->>'minDigits' IS NULL OR (cfg->>'minDigits') !~ '^[0-9]+$'
       OR (cfg->>'minDigits')::numeric NOT BETWEEN 0 AND 12 THEN
      RAISE EXCEPTION 'Invalid numbering settings' USING ERRCODE='23514';
    END IF;
    NEW.default_value := NULL;
    NEW.is_required := false;
    NEW.is_key := false;
    NEW.lock_after_create := false;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS universal_field_config_guard ON entity_fields;
CREATE TRIGGER universal_field_config_guard BEFORE INSERT OR UPDATE OR DELETE ON entity_fields FOR EACH ROW EXECUTE FUNCTION protect_universal_field_config();
COMMIT;

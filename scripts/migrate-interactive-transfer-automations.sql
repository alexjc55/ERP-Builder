BEGIN;
ALTER TABLE transfer_policies ADD COLUMN IF NOT EXISTS automation_id integer
 REFERENCES entity_automations(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_interactive_transfer_per_entity
 ON entity_automations(entity_id) WHERE trigger_json->>'type'='status_transition_requested';

-- Policies remain a transactional execution projection, not a second editable configuration.
CREATE OR REPLACE FUNCTION project_interactive_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cfg jsonb; oldcfg jsonb; owner integer; k text; eid integer;
BEGIN
 eid := CASE WHEN TG_OP='DELETE' THEN OLD.entity_id ELSE NEW.entity_id END;
 IF TG_OP<>'INSERT' AND OLD.trigger_json->>'type'='status_transition_requested'
    AND (TG_OP='DELETE' OR NEW.trigger_json->>'type' IS DISTINCT FROM 'status_transition_requested') THEN
   UPDATE transfer_policies SET config=jsonb_set(config,'{enabled}','false'),revision=revision+1,
     automation_id=NULL WHERE entity_id=eid AND (automation_id=OLD.id OR automation_id IS NULL);
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND OLD.entity_id IS DISTINCT FROM NEW.entity_id THEN
   RAISE EXCEPTION 'Moving automations between entities is not supported' USING ERRCODE='23514';
 END IF;
 IF NEW.trigger_json->>'type' IS DISTINCT FROM 'status_transition_requested' THEN
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.actions_json) a WHERE a->>'type'='transfer_records') THEN
     RAISE EXCEPTION 'Transfer requires an interactive trigger' USING ERRCODE='23514';
   END IF;
   RETURN NEW;
 END IF;
 IF jsonb_array_length(NEW.actions_json)<>1 OR NEW.actions_json->0->>'type'<>'transfer_records'
    OR jsonb_typeof(NEW.actions_json->0->'transferConfig') IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'Interactive automation requires exactly one transfer action' USING ERRCODE='23514';
 END IF;
 cfg := (NEW.actions_json->0->'transferConfig') || jsonb_build_object('enabled',NEW.is_active,'managedByAutomation',true);
 SELECT config,automation_id INTO oldcfg,owner FROM transfer_policies WHERE entity_id=eid FOR UPDATE;
 IF owner IS NOT NULL AND owner<>NEW.id THEN
   RAISE EXCEPTION 'Only one interactive transfer automation is allowed per entity' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM record_transfers t JOIN entity_records r ON r.id=t.source_record_id WHERE r.entity_id=eid) THEN
   FOREACH k IN ARRAY ARRAY['lineRelationFieldKey','quantityFieldKey','targetEntityId','targetLineEntityId',
     'targetParentFieldKey','targetQuantityFieldKey','intermediateEntityId','intermediateSourceFieldKey',
     'intermediateNumberFieldKey','targetNumberFieldKey'] LOOP
     IF oldcfg->k IS DISTINCT FROM cfg->k THEN
       RAISE EXCEPTION 'Cannot change quantity accounting after transfers exist: %',k USING ERRCODE='23514';
     END IF;
   END LOOP;
 END IF;
 INSERT INTO transfer_policies(entity_id,config,revision,automation_id) VALUES(eid,cfg,1,NEW.id)
 ON CONFLICT(entity_id) DO UPDATE SET config=excluded.config,
   revision=transfer_policies.revision+1,automation_id=excluded.automation_id;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS project_interactive_transfer ON entity_automations;
CREATE TRIGGER project_interactive_transfer AFTER INSERT OR UPDATE OR DELETE ON entity_automations
 FOR EACH ROW EXECUTE FUNCTION project_interactive_transfer();

INSERT INTO entity_automations(entity_id,name_json,is_active,trigger_json,conditions_json,actions_json)
SELECT entity_id,'{"ru":"Передача позиций","en":"Transfer positions","he":"העברת פריטים"}',
 coalesce((config->>'enabled')::boolean,false),'{"type":"status_transition_requested"}','[]',
 jsonb_build_array(jsonb_build_object('type','transfer_records','transferConfig',config))
FROM transfer_policies p WHERE automation_id IS NULL AND config->>'managedByAutomation' IS DISTINCT FROM 'true'
 AND NOT EXISTS(SELECT 1 FROM entity_automations a WHERE a.entity_id=p.entity_id
   AND a.trigger_json->>'type'='status_transition_requested');
-- Reapplying the cumulative bundle must restore the automation as source of truth.
UPDATE entity_automations SET actions_json=actions_json WHERE trigger_json->>'type'='status_transition_requested';
COMMIT;

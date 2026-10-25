-- Development cleanup only. NOT part of the production migration bundle.
-- Run after a private database/files backup. Fail closed on mixed demo/real data.
BEGIN;
SET LOCAL lock_timeout = '15s';
SELECT pg_advisory_xact_lock(hashtext('erp.crm.demo.cleanup'));
CREATE TEMP TABLE demo_entities ON COMMIT DROP AS
SELECT id, page_id FROM entities WHERE entity_key IN (
  'crm_demo_clients','crm_demo_projects','crm_demo_contacts','crm_demo_catalog',
  'crm_demo_offers','crm_demo_lines','crm_demo_orders','crm_demo_items'
);
CREATE TEMP TABLE demo_records ON COMMIT DROP AS
SELECT id FROM entity_records WHERE entity_id IN (SELECT id FROM demo_entities);
CREATE TEMP TABLE demo_pages ON COMMIT DROP AS
SELECT id FROM pages WHERE path IN (
  '/crm-demo-clients','/crm-demo-projects','/crm-demo-contacts','/crm-demo-catalog',
  '/crm-demo-offers','/crm-demo-lines','/crm-demo-orders','/crm-demo-items',
  '/crm-demo-sales','/crm-demo-contracts','/crm-demo-design'
) OR (path IS NULL AND name_json->>'ru'='CRM — демонстрация');
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM record_links WHERE
    (source_record_id IN (SELECT id FROM demo_records)) <>
    (target_record_id IN (SELECT id FROM demo_records))
  ) OR EXISTS (
    SELECT 1 FROM relations WHERE
    (source_entity_id IN (SELECT id FROM demo_entities)) <>
    (target_entity_id IN (SELECT id FROM demo_entities))
  ) OR EXISTS (
    SELECT 1 FROM record_transfers WHERE
    (source_record_id IN (SELECT id FROM demo_records)) <>
    (target_record_id IN (SELECT id FROM demo_records))
  ) OR EXISTS (
    SELECT 1 FROM transfer_allocations WHERE
    (source_line_id IN (SELECT id FROM demo_records)) <>
    (target_line_id IN (SELECT id FROM demo_records))
  ) OR EXISTS (
    SELECT 1 FROM project_documents WHERE
    (owner_id IN (SELECT id FROM demo_records)) <>
    (project_id IN (SELECT id FROM demo_records))
  ) OR EXISTS (
    SELECT 1 FROM entities WHERE page_id IN (SELECT id FROM demo_pages)
    AND id NOT IN (SELECT id FROM demo_entities)
  ) OR EXISTS (
    SELECT 1 FROM pages WHERE parent_page_id IN (SELECT id FROM demo_pages)
    AND id NOT IN (SELECT id FROM demo_pages)
  ) THEN
    RAISE EXCEPTION 'Demo is linked to real configuration/data; manual review required';
  END IF;
END $$;
-- Check the complete imported ERP record/configuration rows are unchanged.
CREATE TEMP TABLE preserved_rows ON COMMIT DROP AS
SELECT 'record' AS kind,id,to_jsonb(r) AS value FROM entity_records r WHERE entity_id NOT IN (SELECT id FROM demo_entities)
UNION ALL SELECT 'entity',id,to_jsonb(e) FROM entities e WHERE id NOT IN (SELECT id FROM demo_entities)
UNION ALL SELECT 'field',id,to_jsonb(f) FROM entity_fields f WHERE entity_id NOT IN (SELECT id FROM demo_entities)
UNION ALL SELECT 'page',id,to_jsonb(p) FROM pages p WHERE id NOT IN (SELECT id FROM demo_pages)
UNION ALL SELECT 'relation',id,to_jsonb(r) FROM relations r WHERE source_entity_id NOT IN (SELECT id FROM demo_entities) AND target_entity_id NOT IN (SELECT id FROM demo_entities)
UNION ALL SELECT 'link',id,to_jsonb(l) FROM record_links l WHERE source_record_id NOT IN (SELECT id FROM demo_records) AND target_record_id NOT IN (SELECT id FROM demo_records);
DELETE FROM transfer_allocations WHERE transfer_id IN (
  SELECT id FROM record_transfers WHERE source_record_id IN (SELECT id FROM demo_records)
) OR source_line_id IN (SELECT id FROM demo_records) OR target_line_id IN (SELECT id FROM demo_records);
DELETE FROM record_transfers WHERE source_record_id IN (SELECT id FROM demo_records);
DELETE FROM project_documents WHERE project_id IN (SELECT id FROM demo_records);
DELETE FROM project_document_policies WHERE entity_id IN (SELECT id FROM demo_entities);
-- Business audit rows for removed fixtures only; security audit is retained.
DELETE FROM audit_log WHERE entity_id IN (SELECT id FROM demo_entities);
-- Number-generator metadata cannot be removed while issued records exist.
-- Delete only the identified demo records first; leave the guard enabled.
DELETE FROM entity_records WHERE id IN (SELECT id FROM demo_records);
DELETE FROM entities WHERE id IN (SELECT id FROM demo_entities);
DELETE FROM pages WHERE id IN (SELECT id FROM demo_pages);
DELETE FROM entity_folders f WHERE name_json->>'ru'='CRM — демонстрация'
  AND NOT EXISTS (SELECT 1 FROM entities e WHERE e.folder_id=f.id);
DO $$
BEGIN
  IF EXISTS (
    SELECT * FROM preserved_rows
    EXCEPT
    (SELECT 'record',id,to_jsonb(r) FROM entity_records r
     UNION ALL SELECT 'entity',id,to_jsonb(e) FROM entities e
     UNION ALL SELECT 'field',id,to_jsonb(f) FROM entity_fields f
     UNION ALL SELECT 'page',id,to_jsonb(p) FROM pages p
     UNION ALL SELECT 'relation',id,to_jsonb(r) FROM relations r
     UNION ALL SELECT 'link',id,to_jsonb(l) FROM record_links l)
  ) THEN
    RAISE EXCEPTION 'Existing ERP data/configuration changed; rolling back';
  END IF;
END $$;
COMMIT;

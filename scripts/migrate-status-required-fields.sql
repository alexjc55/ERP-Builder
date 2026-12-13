BEGIN;
-- Fields that must be filled before a record enters a status (enforced on every manual status write).
ALTER TABLE entity_statuses ADD COLUMN IF NOT EXISTS required_field_keys_json jsonb NOT NULL DEFAULT '[]'::jsonb;

-- CRM: an order enters «Проектирование» only with a designer assigned.
UPDATE entity_statuses s
SET required_field_keys_json = (
  SELECT to_jsonb(array_agg(DISTINCT k)) FROM (
    SELECT jsonb_array_elements_text(s.required_field_keys_json) AS k
    UNION SELECT 'designer'
  ) keys
)
FROM entities e
WHERE e.id = s.entity_id AND e.entity_key = 'orders' AND s.status_key = 'crm_design'
  AND EXISTS (SELECT 1 FROM entity_fields f WHERE f.entity_id = e.id AND f.field_key = 'designer' AND f.is_active);
COMMIT;

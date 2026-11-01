-- External PostgreSQL: text field validation metadata only. No business values change.
BEGIN;
ALTER TABLE entity_fields ADD COLUMN IF NOT EXISTS text_format_json jsonb NOT NULL DEFAULT '{}'::jsonb;
-- Keep existing administrator choices. Legacy values are not rewritten;
-- unchanged legacy values do not block unrelated edits.
UPDATE entity_fields f SET text_format_json = '{"mode":"code","example":"ORD-004525"}'::jsonb
FROM entities e
WHERE f.entity_id = e.id AND e.entity_key = 'orders'
  AND f.field_key = 'order_number' AND f.field_type = 'text'
  AND f.text_format_json = '{}'::jsonb;
COMMIT;

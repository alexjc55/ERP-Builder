-- JSON-only field and card capabilities need no enum migration.
-- Additive metadata introduced alongside the CRM funnel.
ALTER TABLE pages ADD COLUMN IF NOT EXISTS status_scope_json jsonb;
ALTER TABLE entity_fields ADD COLUMN IF NOT EXISTS file_config_json jsonb NOT NULL DEFAULT '{}';
ALTER TABLE page_fields ADD COLUMN IF NOT EXISTS file_config_json jsonb NOT NULL DEFAULT '{}';

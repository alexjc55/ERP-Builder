ALTER TABLE inbound_delivery_step_logs ADD COLUMN IF NOT EXISTS attempt_number integer;

INSERT INTO translations (translation_key, translations_json) VALUES
('inbound.log.optional', '{"ru": "Пропустить без предупреждения", "en": "Skip without warning", "he": "דלג ללא אזהרה"}'::jsonb),
('inbound.log.attempt', '{"ru": "Попытка", "en": "Attempt", "he": "ניסיון"}'::jsonb),
('inbound.log.old', '{"ru": "Ранее", "en": "Earlier", "he": "קודם"}'::jsonb),
('inbound.log.failed', '{"ru": "Ошибка", "en": "Failed", "he": "נכשל"}'::jsonb),
('inbound.log.success', '{"ru": "Успешно", "en": "Successful", "he": "הצליח"}'::jsonb),
('inbound.log.warning', '{"ru": "С предупреждениями", "en": "With warnings", "he": "עם אזהרות"}'::jsonb),
('inbound.log.running', '{"ru": "Обрабатывается", "en": "Processing", "he": "בעיבוד"}'::jsonb)
ON CONFLICT (translation_key) DO NOTHING;

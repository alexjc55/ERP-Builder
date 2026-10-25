-- Persistent record labels, separate from status tags. Existing ERP values unchanged.
ALTER TABLE entity_records ADD COLUMN IF NOT EXISTS labels jsonb NOT NULL DEFAULT '[]'::jsonb;
INSERT INTO translations(translation_key,translations_json) VALUES
 ('auto.act.add_label','{"ru":"Добавить ярлык записи","en":"Add record label","he":"הוסף תווית לרשומה"}'),
 ('auto.act.remove_label','{"ru":"Удалить ярлык записи","en":"Remove record label","he":"הסר תווית מרשומה"}'),
 ('auto.recordLabel','{"ru":"Ярлык записи","en":"Record label","he":"תווית רשומה"}'),
 ('auto.recordLabels','{"ru":"Ярлыки записи","en":"Record labels","he":"תוויות רשומה"}'),
 ('auto.recordLabelExample','{"ru":"Например: Доп. заказ","en":"For example: Additional order","he":"לדוגמה: הזמנה נוספת"}'),
 ('auto.labelRequired','{"ru":"Укажите ярлык: от 1 до 80 символов","en":"Enter a label: 1–80 characters","he":"הזן תווית: 1–80 תווים"}')
ON CONFLICT(translation_key) DO NOTHING;

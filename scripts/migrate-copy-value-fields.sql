-- Optional stored-value defaults from an explicitly selected related record.
-- Existing live lookups and stored values are unchanged.
BEGIN;
ALTER TABLE entity_fields ADD COLUMN IF NOT EXISTS copy_value_config_json jsonb;
-- UI translations for copy-on-select (ru/en/he). Idempotent: existing (possibly admin-edited) keys are kept.
INSERT INTO translations (translation_key, translations_json) VALUES
  ('records.copyFetchFailed', '{"ru": "Не удалось получить данные для подстановки", "en": "Could not load values to copy", "he": "לא ניתן לטעון את הערכים להעתקה"}'::jsonb),
  ('records.copySourceDenied', '{"ru": "Запись-источник недоступна. Выбор не изменён.", "en": "The source record is unavailable. The selection was not changed.", "he": "רשומת המקור אינה זמינה. הבחירה לא שונתה."}'::jsonb),
  ('records.copySelectionKept', '{"ru": "Выбор и значения не изменены. Повторите попытку.", "en": "The selection and values were not changed. Please try again.", "he": "הבחירה והערכים לא שונו. נסו שוב."}'::jsonb),
  ('records.copySourceHidden', '{"ru": "Поле-источник недоступно", "en": "Source field is unavailable", "he": "שדה המקור אינו זמין"}'::jsonb),
  ('records.copySourceIncompatible', '{"ru": "Значение источника несовместимо", "en": "Source value is incompatible", "he": "ערך המקור אינו תואם"}'::jsonb),
  ('records.copyOverwriteTitle', '{"ru": "Заменить заполненные значения?", "en": "Replace filled values?", "he": "להחליף ערכים קיימים?"}'::jsonb),
  ('records.copyOverwriteDesc', '{"ru": "Новая связанная запись подставит другие значения в поля:", "en": "The new linked record will put different values into these fields:", "he": "הרשומה המקושרת החדשה תציב ערכים אחרים בשדות הבאים:"}'::jsonb),
  ('records.copyKeepPrevious', '{"ru": "Оставить как было", "en": "Keep as is", "he": "להשאיר כמו שהיה"}'::jsonb),
  ('records.copyReplace', '{"ru": "Заменить", "en": "Replace", "he": "להחליף"}'::jsonb),
  ('records.copyingValues', '{"ru": "Подстановка значений…", "en": "Copying values…", "he": "מעתיק ערכים…"}'::jsonb),
  ('records.relinkConfirm', '{"ru": "При смене родительской записи выбор зависимых записей будет очищен. Продолжить?", "en": "Changing the parent record will clear dependent selections. Continue?", "he": "שינוי רשומת האב ינקה את הבחירות התלויות. להמשיך?"}'::jsonb),
  ('fields.copyValue', '{"ru": "Подстановка с сохранением", "en": "Copy value on selection", "he": "העתקת ערך בבחירה"}'::jsonb),
  ('fields.copyValueNoRelations', '{"ru": "Нет подходящих связанных полей с одиночным выбором в этой сущности.", "en": "This entity has no suitable single-select relation fields.", "he": "אין בישות זו שדות קשר מתאימים עם בחירה יחידה."}'::jsonb),
  ('fields.copyValueHint', '{"ru": "При выборе записи в связанном поле значение копируется один раз и далее хранится и редактируется независимо. В сохранённой записи выбор и скопированные значения сохраняются сразу, как и обычное изменение связи.", "en": "When a record is selected in the relation field, the value is copied once and then stored and edited independently. On a saved record the selection and copied values are saved immediately, like any relation change.", "he": "בבחירת רשומה בשדה הקשר, הערך מועתק פעם אחת ולאחר מכן נשמר ונערך באופן עצמאי. ברשומה שמורה הבחירה והערכים המועתקים נשמרים מיד, כמו כל שינוי קשר."}'::jsonb),
  ('fields.copyValueRelation', '{"ru": "Связанное поле", "en": "Relation field", "he": "שדה קשר"}'::jsonb),
  ('fields.copyValueSource', '{"ru": "Поле-источник", "en": "Source field", "he": "שדה מקור"}'::jsonb),
  ('fields.copyValuePickSource', '{"ru": "Выберите поле", "en": "Choose a field", "he": "בחרו שדה"}'::jsonb),
  ('fields.copyValueNoSource', '{"ru": "В связанной сущности нет совместимых полей для этого типа.", "en": "The related entity has no compatible fields for this type.", "he": "בישות המקושרת אין שדות תואמים לסוג זה."}'::jsonb),
  ('fields.copyValueChooseSource', '{"ru": "Выберите совместимое поле-источник.", "en": "Choose a compatible source field.", "he": "בחרו שדה מקור תואם."}'::jsonb)
ON CONFLICT (translation_key) DO NOTHING;
COMMIT;

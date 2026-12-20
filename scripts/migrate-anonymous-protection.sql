CREATE TABLE IF NOT EXISTS security_anonymous_policy (
 id integer PRIMARY KEY DEFAULT 1, revision integer NOT NULL DEFAULT 1,
 threshold integer NOT NULL DEFAULT 20, window_seconds integer NOT NULL DEFAULT 10,
 block_minutes integer NOT NULL DEFAULT 15, repeat_minutes integer NOT NULL DEFAULT 60
);
CREATE TABLE IF NOT EXISTS security_anonymous_limits (
 source text PRIMARY KEY, recent jsonb NOT NULL, episode integer NOT NULL,
 limited_until timestamptz, last_limit timestamptz, expires timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS security_anonymous_expiry_idx ON security_anonymous_limits(expires);
INSERT INTO translations (translation_key, translations_json) VALUES
('anon.threshold', '{"ru": "Отказов с одного IP", "en": "Denials per IP", "he": "סירובים לכתובת IP"}'::jsonb),
('anon.window', '{"ru": "Интервал, сек.", "en": "Window, seconds", "he": "חלון זמן בשניות"}'::jsonb),
('anon.block', '{"ru": "Ограничение, мин.", "en": "Restriction, minutes", "he": "הגבלה בדקות"}'::jsonb),
('anon.repeat', '{"ru": "Повтор за сутки, мин.", "en": "Repeat within 24h, minutes", "he": "חזרה תוך יממה, בדקות"}'::jsonb),
('anon.title', '{"ru": "Защита от массовых анонимных запросов", "en": "Anonymous request protection", "he": "הגנה מפני ריבוי בקשות אנונימיות"}'::jsonb),
('anon.hint', '{"ru": "Считаются отказы без авторизации и неизвестные адреса API. После порога следующие такие запросы получают HTTP 429. Вход и действующие сеансы не блокируются. Изменения не сокращают текущие ограничения.", "en": "Counts missing credentials and unknown API paths. Further requests of this kind receive HTTP 429. Login and active sessions remain available. Existing restrictions are not shortened.", "he": "נספרות בקשות ללא הזדהות ולנתיבים לא מוכרים. מעבר לסף מוחזר HTTP 429. הכניסה והחיבורים הפעילים לא נחסמים. הגבלות קיימות לא יתקצרו."}'::jsonb),
('anon.save', '{"ru": "Сохранить ограничения", "en": "Save limits", "he": "שמירת הגבלות"}'::jsonb),
('anon.saved', '{"ru": "Настройки сохранены", "en": "Settings saved", "he": "ההגדרות נשמרו"}'::jsonb),
('anon.error', '{"ru": "Не удалось загрузить или сохранить настройки. Обновите значения и повторите.", "en": "Could not load or save settings. Reload and try again.", "he": "לא ניתן לטעון או לשמור הגדרות. יש לטעון מחדש ולנסות שוב."}'::jsonb),
('anon.reload', '{"ru": "Загрузить сохранённые значения", "en": "Reload saved values", "he": "טעינת ערכים שמורים"}'::jsonb),
('anon.sameIP', '{"ru": "Вход с недавно ограниченного IP. Совпадение сети не подтверждает личность.", "en": "Login from a recently restricted IP. A shared network does not prove identity.", "he": "כניסה מכתובת שהוגבלה לאחרונה. רשת משותפת אינה הוכחת זהות."}'::jsonb),
('anon.session', '{"ru": "Критическое действие в сеансе входа №", "en": "Critical action in session from login #", "he": "פעולה קריטית בחיבור מכניסה מספר"}'::jsonb),
('anon.high', '{"ru": "Высокая важность: повторное ограничение", "en": "High: repeated restriction", "he": "חומרה גבוהה: הגבלה חוזרת"}'::jsonb),
('anon.warn', '{"ru": "Массовые анонимные запросы", "en": "Anonymous request burst", "he": "ריבוי בקשות אנונימיות"}'::jsonb),
('anon.info', '{"ru": "Анонимные обращения", "en": "Anonymous requests", "he": "בקשות אנונימיות"}'::jsonb),
('anon.until', '{"ru": "Ограничение до (UTC)", "en": "Restricted until (UTC)", "he": "הגבלה עד (UTC)"}'::jsonb),
('anon.sample', '{"ru": "Ниже показан первый запрос. В подробностях — до 100 групп по маршруту, ответу, браузеру и цели с первым ID каждой группы. Неизвестные пути скрыты.", "en": "First request below. Details include up to 100 groups by route, response, browser and target, with the first ID per group. Unknown paths are hidden.", "he": "להלן הבקשה הראשונה. הפרטים כוללים עד 100 קבוצות לפי נתיב, תשובה, דפדפן ויעד ומזהה ראשון לכל קבוצה. נתיבים לא מוכרים מוסתרים."}'::jsonb),
('anon.other', '{"ru": "Запросов сверх лимита детализации", "en": "Requests beyond the detail limit", "he": "בקשות מעבר למגבלת הפירוט"}'::jsonb)
ON CONFLICT (translation_key) DO NOTHING;

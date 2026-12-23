BEGIN;
CREATE TABLE IF NOT EXISTS field_change_requests (
 id serial PRIMARY KEY, record_id integer NOT NULL, field_id integer NOT NULL,
 requester_id integer NOT NULL, decisions jsonb NOT NULL, snapshot jsonb NOT NULL,
 reason text NOT NULL DEFAULT '', state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(), reviewer_id integer, reviewed_at timestamptz, review_note text
);
CREATE UNIQUE INDEX IF NOT EXISTS field_requests_pending ON field_change_requests(record_id,field_id) WHERE state='pending';
INSERT INTO pages(name_json,icon,path,parent_page_id,sort_order,is_system)
SELECT '{"ru":"Заявки на изменение","en":"Change requests","he":"בקשות שינוי"}', 'clipboard-check','/admin/field-requests',
 (SELECT parent_page_id FROM pages WHERE path='/admin/roles' LIMIT 1), 115,true
WHERE NOT EXISTS(SELECT 1 FROM pages WHERE path='/admin/field-requests');
INSERT INTO translations(translation_key,translations_json) VALUES
('fr.title','{"ru": "Запросить изменение поля", "en": "Request a field change", "he": "בקשת שינוי שדה"}'),
('fr.hint','{"ru": "Для каждого поля оставьте текущее значение или выберите новое. Изменения вступят в силу после согласования.", "en": "For every field, keep the current value or choose a new one. Changes take effect only after approval.", "he": "לכל שדה יש לבחור שמירה על הערך הקיים או ערך חדש. השינויים יחולו רק לאחר אישור."}'),
('fr.bad','{"ru": "Проверьте зависимости полей", "en": "Check field dependencies", "he": "יש לבדוק את התלויות בין השדות"}'),
('fr.sent','{"ru": "Заявка отправлена на согласование", "en": "Request submitted for approval", "he": "הבקשה נשלחה לאישור"}'),
('fr.keep','{"ru": "Оставить", "en": "Keep current", "he": "ללא שינוי"}'),
('fr.replace','{"ru": "Изменить", "en": "Change", "he": "שינוי"}'),
('fr.choose','{"ru": "Выберите значение", "en": "Choose a value", "he": "בחירת ערך"}'),
('fr.move','{"ru": "Сохранённая связанная запись перейдёт к новому родителю вместе с зависимыми записями. Согласующий увидит изменения до подтверждения.", "en": "The retained record and its dependent records will move to the new parent. The reviewer will see all changes before approval.", "he": "הרשומה שנשמרה והרשומות התלויות בה יעברו לרשומת האב החדשה. כל השינויים יוצגו לפני האישור."}'),
('fr.reason','{"ru": "Причина изменения (необязательно)", "en": "Reason for change (optional)", "he": "סיבת השינוי (לא חובה)"}'),
('fr.send','{"ru": "Отправить заявку", "en": "Submit request", "he": "שליחת בקשה"}'),
('fr.search','{"ru": "Поиск по названию", "en": "Search by name", "he": "חיפוש לפי שם"}'),
('fr.empty','{"ru": "Нет подходящих записей", "en": "No matching records", "he": "לא נמצאו רשומות מתאימות"}'),
('fr.pending','{"ru": "Ожидают согласования", "en": "Awaiting approval", "he": "ממתינות לאישור"}'),
('fr.list','{"ru": "Заявки на изменение", "en": "Change requests", "he": "בקשות שינוי"}'),
('fr.history','{"ru": "Последние решения", "en": "Recent decisions", "he": "החלטות אחרונות"}'),
('fr.none','{"ru": "Заявок нет", "en": "No requests", "he": "אין בקשות"}'),
('fr.record','{"ru": "Запись", "en": "Record", "he": "רשומה"}'),
('fr.approved','{"ru": "Одобрено", "en": "Approved", "he": "אושר"}'),
('fr.rejected','{"ru": "Отклонено", "en": "Rejected", "he": "נדחה"}'),
('fr.open','{"ru": "Рассмотреть", "en": "Review", "he": "בדיקה"}'),
('fr.impact','{"ru": "Затронуто записей", "en": "Affected records", "he": "רשומות מושפעות"}'),
('fr.field','{"ru": "Поле", "en": "Field", "he": "שדה"}'),
('fr.before','{"ru": "Было", "en": "Before", "he": "לפני"}'),
('fr.after','{"ru": "Станет", "en": "After", "he": "אחרי"}'),
('fr.confirm','{"ru": "Я проверил изменения во всех затронутых записях", "en": "I reviewed all affected records", "he": "בדקתי את השינויים בכל הרשומות המושפעות"}'),
('fr.note','{"ru": "Комментарий к решению", "en": "Decision comment", "he": "הערה להחלטה"}'),
('fr.reject','{"ru": "Отклонить", "en": "Reject", "he": "דחייה"}'),
('fr.approve','{"ru": "Одобрить и применить", "en": "Approve and apply", "he": "אישור והחלה"}'),
('roles.submitFieldRequests','{"ru": "Отправка заявок на изменение защищённых полей", "en": "Submit protected field change requests", "he": "שליחת בקשות לשינוי שדות מוגנים"}'),
('roles.cap.fieldRequests','{"ru": "Согласование изменений защищённых полей", "en": "Approve protected field changes", "he": "אישור שינויים בשדות מוגנים"}'),
('roles.capShort.fieldRequests','{"ru": "Заявки на изменение", "en": "Change requests", "he": "בקשות שינוי"}')
ON CONFLICT(translation_key) DO NOTHING;
COMMIT;

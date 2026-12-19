-- External FastPanel PostgreSQL only. Run before switching the API.
ALTER TABLE google_drive_connection ADD COLUMN IF NOT EXISTS health_monitor jsonb NOT NULL DEFAULT '{}'::jsonb;

INSERT INTO translations (translation_key, translations_json) VALUES
('gdrive.monitor.invalid_grant', '{"ru": "Google отклонил разрешение: оно могло истечь или быть отозвано. Переподключите прежний аккаунт.", "en": "Google rejected the grant. It may have expired or been revoked. Reconnect the same account.", "he": "Google דחתה את ההרשאה. ייתכן שפגה או בוטלה. יש לחבר שוב את אותו חשבון."}'::jsonb),
('gdrive.monitor.invalid_client', '{"ru": "Google не принял данные OAuth-клиента. Проверьте Client ID и Client Secret.", "en": "Google rejected the OAuth client. Check the Client ID and Client Secret.", "he": "Google דחתה את פרטי הלקוח. בדקו את Client ID ואת Client Secret."}'::jsonb),
('gdrive.monitor.unauthorized_client', '{"ru": "Этому OAuth-клиенту не разрешена операция. Проверьте тип клиента.", "en": "This OAuth client is not authorized. Check its type.", "he": "הפעולה אינה מותרת ללקוח OAuth זה. בדקו את סוג הלקוח."}'::jsonb),
('gdrive.monitor.admin_policy_enforced', '{"ru": "Доступ запрещён политикой Google Workspace. Обратитесь к администратору.", "en": "Google Workspace policy blocked access. Contact your administrator.", "he": "מדיניות Google Workspace חוסמת גישה. פנו למנהל המערכת."}'::jsonb),
('gdrive.monitor.decryption_failed', '{"ru": "Не удалось расшифровать данные подключения. Проверьте, не менялся ли SESSION_SECRET на сервере.", "en": "Cannot decrypt connection data. Check whether SESSION_SECRET changed on the server.", "he": "לא ניתן לפענח את נתוני החיבור. בדקו אם SESSION_SECRET השתנה בשרת."}'::jsonb),
('gdrive.monitor.invalid_scope', '{"ru": "Google не принял запрошенные права доступа. Проверьте настройки приложения.", "en": "Google rejected the requested permissions. Check app settings.", "he": "Google דחתה את ההרשאות המבוקשות. בדקו את הגדרות האפליקציה."}'::jsonb),
('gdrive.monitor.history', '{"ru": "Журнал подключения", "en": "Connection history", "he": "יומן חיבור"}'::jsonb),
('gdrive.monitor.manual', '{"ru": "Ручная проверка", "en": "Manual check", "he": "בדיקה ידנית"}'::jsonb),
('gdrive.monitor.automatic', '{"ru": "Автопроверка", "en": "Automatic check", "he": "בדיקה אוטומטית"}'::jsonb),
('gdrive.monitor.refresh', '{"ru": "Обновление доступа", "en": "Access renewal", "he": "חידוש גישה"}'::jsonb),
('gdrive.monitor.upload', '{"ru": "Загрузка файла", "en": "File upload", "he": "העלאת קובץ"}'::jsonb),
('gdrive.monitor.connect', '{"ru": "Авторизация", "en": "Authorization", "he": "הרשאה"}'::jsonb),
('gdrive.monitor.firstFailure', '{"ru": "Начало текущего сбоя", "en": "Current failure since", "he": "תחילת התקלה הנוכחית"}'::jsonb),
('gdrive.monitor.connectedAt', '{"ru": "Последняя авторизация", "en": "Last authorization", "he": "הרשאה אחרונה"}'::jsonb),
('gdrive.monitor.next', '{"ru": "Следующая автопроверка", "en": "Next automatic check", "he": "הבדיקה האוטומטית הבאה"}'::jsonb),
('gdrive.monitor.paused', '{"ru": "Нужно действие администратора", "en": "Administrator action required", "he": "נדרשת פעולת מנהל"}'::jsonb),
('gdrive.monitor.keep', '{"ru": "Для восстановления выберите прежний аккаунт. ERP проверит доступ к папкам и сохранит привязки. Отключать Диск не нужно.", "en": "Reconnect the same account. ERP will check folders and keep their assignments. No need to disconnect.", "he": "חברו מחדש את אותו חשבון. המערכת תבדוק גישה לתיקיות ותשמור את השיוכים. אין צורך להתנתק."}'::jsonb),
('gdrive.monitor.empty', '{"ru": "Пока нет событий. Нажмите «Проверить соединение».", "en": "No events yet. Select Check connection.", "he": "אין עדיין אירועים. בחרו בבדיקת חיבור."}'::jsonb)
ON CONFLICT (translation_key) DO NOTHING;

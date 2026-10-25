/**
 * All new ru/en/he strings of the `files` field type, React-free so the server
 * translation seeder can import them. A server translation for a key still wins
 * at runtime; these are the defaults/fallbacks.
 */
export type TriText = { ru: string; en: string; he: string };

export const MULTI_FILES_RECORD_PREFIX = "records.files.";
export const MULTI_FILES_FIELD_PREFIX = "fields.files.";

/** Record-form / display strings, keyed under "records.files.<key>". */
export const MULTI_FILES_RECORD_TEXT = {
  empty: { ru: "Файлов пока нет", en: "No files yet", he: "אין קבצים עדיין" },
  noTypes: {
    ru: "В настройках поля не задано ни одного типа документа.",
    en: "No document types are configured for this field.",
    he: "לא הוגדרו סוגי מסמכים לשדה זה.",
  },
  add: { ru: "Добавить файл", en: "Add file", he: "הוסף קובץ" },
  chooseType: { ru: "Выберите тип документа", en: "Choose document type", he: "בחר סוג מסמך" },
  confirmAdd: { ru: "Добавить", en: "Add", he: "הוסף" },
  cancel: { ru: "Отмена", en: "Cancel", he: "ביטול" },
  revision: { ru: "Новая версия", en: "New revision", he: "גרסה חדשה" },
  saveRevision: { ru: "Сохранить версию", en: "Save revision", he: "שמור גרסה" },
  versions: { ru: "Версии", en: "Versions", he: "גרסאות" },
  version: { ru: "Версия", en: "Version", he: "גרסה" },
  current: { ru: "текущая", en: "current", he: "נוכחית" },
  remove: { ru: "Удалить", en: "Remove", he: "הסר" },
  removeTitle: { ru: "Удалить файл из списка?", en: "Remove file from the list?", he: "להסיר את הקובץ מהרשימה?" },
  removeDesc: {
    ru: "Запись и её история версий будут убраны из поля после сохранения. Сами файлы в хранилище не перемещаются.",
    en: "The entry and its version history will be removed from the field after saving. Stored files are not moved.",
    he: "הרשומה והיסטוריית הגרסאות שלה יוסרו מהשדה לאחר השמירה. הקבצים עצמם אינם מועברים.",
  },
  tagPlaceholder: { ru: "Тег и Enter", en: "Tag, then Enter", he: "תגית ואז Enter" },
  unknownType: { ru: "Тип удалён", en: "Deleted type", he: "סוג שנמחק" },
  typeNote: {
    ru: "Смена типа и тегов не перемещает и не переименовывает уже загруженные файлы.",
    en: "Changing type or tags never moves or renames uploaded files.",
    he: "שינוי סוג או תגיות אינו מעביר או משנה שם של קבצים שהועלו.",
  },
  files: { ru: "файлов", en: "files", he: "קבצים" },
  promote: { ru: "Сделать текущей", en: "Make current", he: "הפוך לנוכחית" },
  unknownTypeHint: {
    ru: "Тип этого файла удалён из настроек. Чтобы изменить запись, выберите настроенный тип.",
    en: "This file's type was removed from settings. Choose a configured type to edit the entry.",
    he: "סוג הקובץ הוסר מההגדרות. בחר סוג מוגדר כדי לערוך את הרשומה.",
  },
  readOnly: { ru: "Только чтение", en: "Read only", he: "קריאה בלבד" },
  changeType: { ru: "Тип документа", en: "Document type", he: "סוג מסמך" },
  editTags: { ru: "Теги", en: "Tags", he: "תגיות" },
  more: { ru: "Ещё", en: "More", he: "עוד" },
  required: { ru: "Обязательное поле: добавьте хотя бы один файл.", en: "Required: add at least one file.", he: "שדה חובה: הוסף לפחות קובץ אחד." },
  unresolvedName: {
    ru: "Некоторые поля шаблона имени сейчас пусты. Файл получит имя по текущим значениям и не будет переименован после сохранения. Заполните эти поля до загрузки.",
    en: "Some name-template fields are empty. The file is named from the current values and will not be renamed after saving. Fill those fields before uploading.",
    he: "חלק משדות תבנית השם ריקים. הקובץ יקבל שם לפי הערכים הנוכחיים ולא ישונה שמו לאחר השמירה. מלא שדות אלה לפני ההעלאה.",
  },
} satisfies Record<string, TriText>;

/** Field-settings strings, keyed under "fields.files.<key>". */
export const MULTI_FILES_FIELD_TEXT = {
  title: { ru: "Типы документов", en: "Document types", he: "סוגי מסמכים" },
  hint: {
    ru: "Пользователь выбирает тип перед добавлением файла. У каждого типа свои источники, папки и шаблон имени — как у поля «Файл». Изменение настроек не перемещает уже загруженные файлы.",
    en: "Users pick a type before adding a file. Each type has its own sources, folders and name template, exactly like a File field. Changing settings never moves files already uploaded.",
    he: "המשתמש בוחר סוג לפני הוספת קובץ. לכל סוג מקורות, תיקיות ותבנית שם משלו, בדיוק כמו בשדה קובץ. שינוי ההגדרות אינו מעביר קבצים שכבר הועלו.",
  },
  add: { ru: "Добавить тип", en: "Add type", he: "הוסף סוג" },
  name: { ru: "Название типа", en: "Type name", he: "שם הסוג" },
  required: { ru: "Нужен хотя бы один тип с названием.", en: "At least one named type is required.", he: "נדרש לפחות סוג אחד עם שם." },
  remove: { ru: "Удалить тип", en: "Remove type", he: "הסר סוג" },
  removeNote: {
    ru: "Уже прикреплённые файлы этого типа сохранятся и будут показаны как «Тип удалён».",
    en: "Files already attached with this type are kept and shown as a deleted type.",
    he: "קבצים שכבר צורפו עם סוג זה יישמרו ויוצגו כסוג שנמחק.",
  },
} satisfies Record<string, TriText>;

/** Field-type option label, key "fields.type.files". */
export const MULTI_FILES_TYPE_LABEL: TriText = { ru: "Множественные файлы", en: "Multiple files", he: "קבצים מרובים" };

/** Flat list of every new translation key, ready for seeding. */
export const MULTI_FILES_TRANSLATIONS: { key: string; ru: string; en: string; he: string }[] = [
  ...Object.entries(MULTI_FILES_RECORD_TEXT).map(([k, v]) => ({ key: MULTI_FILES_RECORD_PREFIX + k, ...v })),
  ...Object.entries(MULTI_FILES_FIELD_TEXT).map(([k, v]) => ({ key: MULTI_FILES_FIELD_PREFIX + k, ...v })),
  { key: "fields.type.files", ...MULTI_FILES_TYPE_LABEL },
];

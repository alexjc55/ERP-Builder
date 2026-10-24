import type { ProjectDocument, ProjectDocumentRevision } from "@workspace/api-client-react";

type Lang = string;

const STR = {
  ru: {
    title: "Документы проекта", shared: "Общий", own: "Только эта запись", all: "Все", archived: "Архив",
    add: "Новый документ", docTitle: "Название", type: "Тип", tags: "Теги", tagsHint: "Через запятую",
    scope: "Видимость", sharedHint: "Виден во всех предложениях и заказах проекта", ownHint: "Виден только в этой записи и обзоре проекта",
    create: "Создать", save: "Сохранить", cancel: "Отмена", edit: "Изменить", archive: "В архив", unarchive: "Вернуть из архива",
    upload: "Загрузить файл", addUrl: "Добавить ссылку", url: "URL (включая Google Drive)", urlHint: "Ссылка Google Drive сохраняется как внешняя ссылка; файл не переносится в управляемое хранилище.",
    revisions: "Ревизии", current: "Текущая", makeCurrent: "Сделать текущей", noRevisions: "Нет ревизий — загрузите файл или добавьте ссылку.",
    empty: "Документов пока нет", emptyHint: "Шаблон не нужен: создайте пустой документ, затем загрузите файл или добавьте ссылку. Пустой черновик можно отправить в архив.",
    noProject: "Запись не привязана к проекту.", loadError: "Не удалось загрузить документы", retry: "Повторить",
    conflict: "Документ изменён другим пользователем. Данные обновлены — повторите действие.", error: "Ошибка",
    saved: "Сохранено", readOnly: "Только просмотр", open: "Открыть", invalidUrl: "Введите корректный http(s) URL",
    titleRequired: "Укажите название", typeRequired: "Укажите тип документа", showArchived: "Показать архив", uploading: "Загрузка…",
    policyMenu: "Документы проекта", policyTitle: "Документы проекта", policyDesc: "Укажите сущность проекта и поле связи, через которое записи этой сущности относятся к проекту.",
    projectEntity: "Сущность проекта", disabled: "Отключено", relationField: "Поле связи с проектом", sameEntity: "Эта сущность сама является проектом — поле связи не требуется.",
    noRelation: "Нет полей связи, ведущих к выбранной сущности.", relationRequired: "Выберите поле связи", policyLoadError: "Не удалось загрузить настройки",
    transferDocs: "Документы в новую запись", transferDocsHint: "Необязательно. Выберите документ для файлового поля целевой записи; передаётся текущая ревизия.",
    notSelected: "Не выбрано", noFileFields: "В целевой сущности нет файловых полей.", noDocs: "Нет документов с текущей ревизией.",
  },
  en: {
    title: "Project documents", shared: "Shared", own: "This record only", all: "All", archived: "Archived",
    add: "New document", docTitle: "Title", type: "Type", tags: "Tags", tagsHint: "Comma separated",
    scope: "Visibility", sharedHint: "Visible in all offers and orders of the project", ownHint: "Visible only in this record and the project overview",
    create: "Create", save: "Save", cancel: "Cancel", edit: "Edit", archive: "Archive", unarchive: "Restore",
    upload: "Upload file", addUrl: "Add link", url: "URL (including Google Drive)", urlHint: "A Google Drive URL is saved as an external link; the file is not copied into managed storage.",
    revisions: "Revisions", current: "Current", makeCurrent: "Make current", noRevisions: "No revisions yet — upload a file or add a link.",
    empty: "No documents yet", emptyHint: "No template needed: create a blank document, then upload a file or add a link. An empty draft can be archived.",
    noProject: "This record is not linked to a project.", loadError: "Could not load documents", retry: "Retry",
    conflict: "The document was changed by someone else. Data refreshed — please retry.", error: "Error",
    saved: "Saved", readOnly: "Read only", open: "Open", invalidUrl: "Enter a valid http(s) URL",
    titleRequired: "Title is required", typeRequired: "Document type is required", showArchived: "Show archived", uploading: "Uploading…",
    policyMenu: "Project documents", policyTitle: "Project documents", policyDesc: "Choose the project entity and the relation field linking this entity's records to a project.",
    projectEntity: "Project entity", disabled: "Disabled", relationField: "Project relation field", sameEntity: "This entity is the project itself — no relation field needed.",
    noRelation: "No relation fields point to the selected entity.", relationRequired: "Choose a relation field", policyLoadError: "Could not load settings",
    transferDocs: "Documents for the new record", transferDocsHint: "Optional. Pick a document for a target file field; the current revision shown here is copied. If it changes meanwhile, the transfer is rejected.",
    notSelected: "Not selected", noFileFields: "The target entity has no file fields.", noDocs: "No documents with a current revision.",
  },
  he: {
    title: "מסמכי פרויקט", shared: "משותף", own: "רשומה זו בלבד", all: "הכול", archived: "בארכיון",
    add: "מסמך חדש", docTitle: "כותרת", type: "סוג", tags: "תגיות", tagsHint: "מופרדות בפסיק",
    scope: "נראות", sharedHint: "גלוי בכל ההצעות וההזמנות של הפרויקט", ownHint: "גלוי רק ברשומה זו ובסקירת הפרויקט",
    create: "יצירה", save: "שמירה", cancel: "ביטול", edit: "עריכה", archive: "העבר לארכיון", unarchive: "שחזור",
    upload: "העלאת קובץ", addUrl: "הוספת קישור", url: "כתובת URL (כולל Google Drive)", urlHint: "קישור Google Drive נשמר כקישור חיצוני; הקובץ אינו מועתק לאחסון מנוהל.",
    revisions: "גרסאות", current: "נוכחית", makeCurrent: "הגדר כנוכחית", noRevisions: "אין גרסאות — העלו קובץ או הוסיפו קישור.",
    empty: "אין מסמכים עדיין", emptyHint: "אין צורך בתבנית: צרו מסמך ריק ואז העלו קובץ או הוסיפו קישור. טיוטה ריקה ניתן להעביר לארכיון.",
    noProject: "הרשומה אינה מקושרת לפרויקט.", loadError: "טעינת המסמכים נכשלה", retry: "נסה שוב",
    conflict: "המסמך שונה על ידי משתמש אחר. הנתונים רועננו — נסו שוב.", error: "שגיאה",
    saved: "נשמר", readOnly: "צפייה בלבד", open: "פתיחה", invalidUrl: "הזינו כתובת http(s) תקינה",
    titleRequired: "נדרשת כותרת", typeRequired: "נדרש סוג מסמך", showArchived: "הצג ארכיון", uploading: "מעלה…",
    policyMenu: "מסמכי פרויקט", policyTitle: "מסמכי פרויקט", policyDesc: "בחרו את ישות הפרויקט ואת שדה הקשר שמשייך רשומות לפרויקט.",
    projectEntity: "ישות פרויקט", disabled: "כבוי", relationField: "שדה קשר לפרויקט", sameEntity: "ישות זו היא הפרויקט עצמו — אין צורך בשדה קשר.",
    noRelation: "אין שדות קשר שמובילים לישות שנבחרה.", relationRequired: "בחרו שדה קשר", policyLoadError: "טעינת ההגדרות נכשלה",
    transferDocs: "מסמכים לרשומה החדשה", transferDocsHint: "אופציונלי. בחרו מסמך לשדה קובץ ביעד; הגרסה הנוכחית תועתק.",
    notSelected: "לא נבחר", noFileFields: "אין שדות קובץ בישות היעד.", noDocs: "אין מסמכים עם גרסה נוכחית.",
  },
};

export type ProjectDocStrings = typeof STR.ru;
export const projectDocStrings = (lang: Lang): ProjectDocStrings => (STR as Record<string, ProjectDocStrings>)[lang] ?? STR.ru;

export const parseTags = (raw: string): string[] =>
  Array.from(new Set(raw.split(",").map(s => s.trim()).filter(Boolean))).slice(0, 20);

export const isValidUrl = (raw: string) => {
  try { const u = new URL(raw.trim()); return u.protocol === "http:" || u.protocol === "https:"; } catch { return false; }
};

export const isDriveUrl = (raw: string) => /\b(drive|docs)\.google\.com/i.test(raw);

export type RevisionFile = { kind?: string; path?: string; fileId?: string; url?: string; name?: string; size?: number; webViewLink?: string };
export const revisionFile = (r: ProjectDocumentRevision) => (r.file ?? {}) as RevisionFile;
export const revisionName = (r: ProjectDocumentRevision) => {
  const f = revisionFile(r);
  return f.name || f.url || f.path || `#${r.id}`;
};
export const currentRevision = (d: ProjectDocument) => d.revisions.find(r => r.id === d.currentRevisionId) ?? null;

export const errStatus = (err: unknown): number | undefined => (err as { status?: number } | null)?.status;
export function errText(err: unknown): string | undefined {
  if (err && typeof err === "object") {
    const data = (err as { data?: { error?: unknown } }).data;
    if (data && typeof data.error === "string" && data.error.trim()) return data.error;
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg;
  }
  return undefined;
}

/**
 * Raw binary upload. The generated `uploadProjectDocument` JSON-encodes the Blob,
 * so we send the bytes directly with the same bearer token the shared fetch uses.
 */
export async function uploadProjectDocumentFile(id: number, expectedVersion: number, file: File): Promise<ProjectDocument> {
  const token = localStorage.getItem("erp_token");
  const headers: Record<string, string> = {
    "Content-Type": "application/octet-stream",
    "X-File-Name": encodeURIComponent(file.name),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(`/api/project-documents/${id}/upload?expectedVersion=${encodeURIComponent(String(expectedVersion))}`, {
    method: "POST", headers, body: file, credentials: "include",
  });
  const text = await resp.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!resp.ok) {
    const e = new Error((data as { error?: string } | null)?.error || `HTTP ${resp.status}`) as Error & { status: number; data: unknown };
    e.status = resp.status; e.data = data;
    throw e;
  }
  return data as ProjectDocument;
}

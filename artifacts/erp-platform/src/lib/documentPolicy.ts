// Pure helpers for the per-entity document numbering / default VAT policy.
// Kept framework-free so they can be tested with node --test.

export type PolicyLang = "ru" | "en" | "he";

export type PolicyFieldLike = {
  id: number;
  fieldType: string;
  isRequired: boolean;
  isActive: boolean;
};

/** Only active, non-required TEXT fields may carry the automatic number. */
export function numberFieldCandidates<F extends PolicyFieldLike>(fields: readonly F[]): F[] {
  return fields.filter(f => f.isActive && !f.isRequired && f.fieldType === "text");
}

/** Only active, non-required NUMBER fields may carry the default VAT rate. */
export function vatFieldCandidates<F extends PolicyFieldLike>(fields: readonly F[]): F[] {
  return fields.filter(f => f.isActive && !f.isRequired && f.fieldType === "number");
}

export type PolicyDraft = {
  numberFieldId: string; // "none" or id
  vatFieldId: string;
  prefix: string;
  nextNumber: string;
  defaultVatRate: string;
};

export type PolicyErrors = Partial<Record<"prefix" | "nextNumber" | "defaultVatRate", string>>;

export function validatePolicyDraft(d: PolicyDraft, s: PolicyStrings): PolicyErrors {
  const errors: PolicyErrors = {};
  if (d.prefix.length > 24) errors.prefix = s.errPrefix;
  const n = d.nextNumber.trim();
  if (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > 2147483647) errors.nextNumber = s.errNext;
  const v = d.defaultVatRate.trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v) || Number(v) > 100) errors.defaultVatRate = s.errVat;
  return errors;
}

export function draftToPayload(d: PolicyDraft, revision: number) {
  return {
    revision,
    numberFieldId: d.numberFieldId === "none" ? null : Number(d.numberFieldId),
    vatFieldId: d.vatFieldId === "none" ? null : Number(d.vatFieldId),
    prefix: d.prefix,
    nextNumber: Number(d.nextNumber.trim()),
    defaultVatRate: Number(d.defaultVatRate.trim().replace(",", ".")),
  };
}

export function formatNumberPreview(prefix: string, nextNumber: number | string): string {
  return `${prefix}${nextNumber}`;
}

export type PolicyStrings = Record<keyof typeof POLICY_STRINGS.en, string>;

export const POLICY_STRINGS = {
  ru: {
    menu: "Нумерация и НДС",
    title: "Нумерация документов и НДС",
    desc: "Изменения применяются только к новым записям. Существующие данные не пересчитываются.",
    numberField: "Поле автоматического номера",
    numberHint: "Только активное необязательное текстовое поле. Номер присваивает сервер при создании записи.",
    vatField: "Поле ставки НДС",
    vatHint: "Только активное необязательное числовое поле. Пустое значение в новой записи заменяется ставкой по умолчанию.",
    disabled: "— Отключено —",
    noCandidates: "Подходящих полей нет. Сначала создайте поле в разделе «Поля» — здесь поля не создаются.",
    openFields: "Открыть поля",
    prefix: "Префикс",
    nextNumber: "Следующий номер",
    defaultVat: "Ставка НДС по умолчанию, %",
    preview: "Следующий номер будет",
    save: "Сохранить",
    cancel: "Отмена",
    saved: "Настройки нумерации сохранены",
    saveError: "Не удалось сохранить настройки",
    loadError: "Не удалось загрузить настройки.",
    retry: "Повторить",
    conflict: "Настройки изменены другим пользователем. Загрузите актуальную версию и повторите.",
    reload: "Загрузить заново",
    errPrefix: "Не более 24 символов",
    errNext: "Целое число от 1 до 2147483647",
    errVat: "Число от 0 до 100, не более 2 знаков после запятой",
    autoPlaceholder: "Будет присвоен автоматически",
    autoHint: "Номер присваивается сервером при сохранении.",
    vatBlankHint: "Оставьте пустым, чтобы применить ставку по умолчанию",
    assigned: "Присвоен номер",
  },
  en: {
    menu: "Numbering & VAT",
    title: "Document numbering and VAT",
    desc: "Changes apply to new records only. Existing data is not backfilled.",
    numberField: "Automatic number field",
    numberHint: "Active, non-required text fields only. The server assigns the number when a record is created.",
    vatField: "VAT rate field",
    vatHint: "Active, non-required number fields only. A blank value on a new record receives the default rate.",
    disabled: "— Disabled —",
    noCandidates: "No eligible fields. Create one under Fields first — fields are never created here.",
    openFields: "Open fields",
    prefix: "Prefix",
    nextNumber: "Next number",
    defaultVat: "Default VAT rate, %",
    preview: "Next number will be",
    save: "Save",
    cancel: "Cancel",
    saved: "Numbering settings saved",
    saveError: "Could not save settings",
    loadError: "Could not load settings.",
    retry: "Retry",
    conflict: "Someone else changed these settings. Reload the current version and try again.",
    reload: "Reload",
    errPrefix: "At most 24 characters",
    errNext: "Whole number from 1 to 2147483647",
    errVat: "Number from 0 to 100, up to 2 decimals",
    autoPlaceholder: "Assigned automatically",
    autoHint: "The server assigns the number on save.",
    vatBlankHint: "Leave blank to use the default rate",
    assigned: "Assigned number",
  },
  he: {
    menu: "מספור ומע\"מ",
    title: "מספור מסמכים ומע\"מ",
    desc: "השינויים חלים על רשומות חדשות בלבד. נתונים קיימים אינם מעודכנים לאחור.",
    numberField: "שדה מספר אוטומטי",
    numberHint: "רק שדה טקסט פעיל שאינו חובה. השרת מקצה את המספר בעת יצירת הרשומה.",
    vatField: "שדה שיעור מע\"מ",
    vatHint: "רק שדה מספרי פעיל שאינו חובה. ערך ריק ברשומה חדשה יקבל את שיעור ברירת המחדל.",
    disabled: "— מושבת —",
    noCandidates: "אין שדות מתאימים. צרו תחילה שדה במסך השדות — כאן לא נוצרים שדות.",
    openFields: "פתיחת שדות",
    prefix: "קידומת",
    nextNumber: "המספר הבא",
    defaultVat: "שיעור מע\"מ ברירת מחדל, %",
    preview: "המספר הבא יהיה",
    save: "שמירה",
    cancel: "ביטול",
    saved: "הגדרות המספור נשמרו",
    saveError: "שמירת ההגדרות נכשלה",
    loadError: "טעינת ההגדרות נכשלה.",
    retry: "ניסיון חוזר",
    conflict: "משתמש אחר שינה את ההגדרות. טענו את הגרסה העדכנית ונסו שוב.",
    reload: "טעינה מחדש",
    errPrefix: "עד 24 תווים",
    errNext: "מספר שלם בין 1 ל-2147483647",
    errVat: "מספר בין 0 ל-100, עד 2 ספרות אחרי הנקודה",
    autoPlaceholder: "יוקצה אוטומטית",
    autoHint: "השרת מקצה את המספר בעת השמירה.",
    vatBlankHint: "השאירו ריק כדי להשתמש בשיעור ברירת המחדל",
    assigned: "הוקצה מספר",
  },
} as const;

export function policyStrings(lang: string): PolicyStrings {
  return (POLICY_STRINGS as unknown as Record<string, PolicyStrings>)[lang] ?? POLICY_STRINGS.ru;
}

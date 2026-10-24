// Pure helpers for stage 2 universal numbering (auto_number field type) and
// the ERP-wide default VAT source on number/percent fields.
// Framework-free so it can be tested with node --test and imported by seed scripts.

export const AUTO_NUMBER_TYPE = "auto_number" as const;
export const ERP_VAT_SOURCE = "erp_vat" as const;

export type NumberingConfig = { prefix: string; nextNumber: number; minDigits: number };
export type DefaultValueSource = typeof ERP_VAT_SOURCE | null;

export type NumberingFieldLike = {
  fieldKey: string;
  fieldType: string;
  numberingConfigJson?: Partial<NumberingConfig> | null;
  defaultValueSource?: string | null;
};

export const DEFAULT_NUMBERING: NumberingConfig = { prefix: "", nextNumber: 1, minDigits: 0 };

export function isAutoNumberField(f: { fieldType: string } | null | undefined): boolean {
  return f?.fieldType === AUTO_NUMBER_TYPE;
}

export function supportsVatSource(fieldType: string): boolean {
  return fieldType === "number" || fieldType === "percent";
}

export function usesErpVat(f: NumberingFieldLike | null | undefined): boolean {
  return !!f && supportsVatSource(f.fieldType) && f.defaultValueSource === ERP_VAT_SOURCE;
}

export function readNumberingConfig(f: NumberingFieldLike | null | undefined): NumberingConfig {
  const c = f?.numberingConfigJson ?? {};
  return {
    prefix: typeof c.prefix === "string" ? c.prefix : "",
    nextNumber: Number.isInteger(c.nextNumber) && (c.nextNumber as number) >= 1 ? (c.nextNumber as number) : 1,
    minDigits: Number.isInteger(c.minDigits) ? Math.min(12, Math.max(0, c.minDigits as number)) : 0,
  };
}

/** Illustrative formatting only; the server allocates the real number at save. */
export function formatAutoNumber(cfg: NumberingConfig): string {
  return `${cfg.prefix}${String(cfg.nextNumber).padStart(cfg.minDigits, "0")}`;
}

export type NumberingDraft = { prefix: string; nextNumber: string; minDigits: string };
export type NumberingErrors = Partial<Record<keyof NumberingDraft, string>>;

export function validateNumberingDraft(d: NumberingDraft, s: NumberingStrings): NumberingErrors {
  const e: NumberingErrors = {};
  if (d.prefix.length > 24) e.prefix = s.errPrefix;
  const n = d.nextNumber.trim();
  if (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > 2147483647) e.nextNumber = s.errNext;
  const m = d.minDigits.trim();
  if (!/^\d+$/.test(m) || Number(m) > 12) e.minDigits = s.errDigits;
  return e;
}

export function draftToNumberingConfig(d: NumberingDraft): NumberingConfig {
  return { prefix: d.prefix, nextNumber: Number(d.nextNumber.trim()), minDigits: Number(d.minDigits.trim()) };
}

/**
 * Remove every auto_number key from a create/edit payload. The counter is
 * allocated and frozen by the DB; the client must never send a value (stale or not).
 */
export function stripAutoNumberValues<T extends Record<string, unknown>>(
  values: T,
  fields: readonly NumberingFieldLike[],
): T {
  const out = { ...values } as Record<string, unknown>;
  for (const f of fields) if (isAutoNumberField(f)) delete out[f.fieldKey];
  return out as T;
}

/**
 * VAT-sourced fields on create: an unset value is OMITTED (never snapshotted on the
 * client) so the DB copies the current ERP rate at INSERT. An explicit number stays.
 */
export function omitUnsetVatValues<T extends Record<string, unknown>>(
  values: T,
  fields: readonly NumberingFieldLike[],
): T {
  const out = { ...values } as Record<string, unknown>;
  for (const f of fields) {
    if (!usesErpVat(f)) continue;
    const v = out[f.fieldKey];
    if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) delete out[f.fieldKey];
  }
  return out as T;
}

export function parseVatRate(raw: string): number | null {
  const v = raw.trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  return n >= 0 && n <= 100 ? n : null;
}

export const NUMBERING_VAT_STRINGS = {
  ru: {
    typeLabel: "Генератор номера",
    sectionTitle: "Нумерация",
    prefix: "Префикс",
    nextNumber: "Следующий номер",
    minDigits: "Минимум цифр (дополнение нулями)",
    preview: "Пример номера",
    previewHint: "Пример иллюстративный и ничего не резервирует. Номер присваивается базой данных при сохранении, уникален и не меняется.",
    assignedOnSave: "Будет присвоен при сохранении",
    readOnlyHint: "Номер присваивается автоматически и не редактируется.",
    assigned: "Присвоен номер",
    errPrefix: "Не более 24 символов",
    errNext: "Целое число от 1 до 2147483647",
    errDigits: "Целое число от 0 до 12",
    defaultSource: "Источник значения по умолчанию",
    defaultSourceNone: "Без источника",
    defaultSourceVat: "НДС из настроек ERP",
    defaultSourceHint: "Если значение не указано, при создании записи база данных подставит текущую ставку НДС ERP. Явно указанное значение сохраняется.",
    vatHint: "Оставьте пустым — будет подставлена ставка НДС ERP",
    settingsVatTitle: "Ставка НДС по умолчанию, %",
    settingsVatHint: "Используется полями с источником «НДС из настроек ERP» при создании новых записей. Существующие записи не пересчитываются.",
    errVat: "Число от 0 до 100, не более 2 знаков после запятой",
  },
  en: {
    typeLabel: "Number generator",
    sectionTitle: "Numbering",
    prefix: "Prefix",
    nextNumber: "Next number",
    minDigits: "Minimum digits (zero padding)",
    preview: "Example number",
    previewHint: "Illustrative only, nothing is reserved. The database assigns the number on save; it is unique and immutable.",
    assignedOnSave: "Assigned on save",
    readOnlyHint: "The number is assigned automatically and cannot be edited.",
    assigned: "Assigned number",
    errPrefix: "At most 24 characters",
    errNext: "Whole number from 1 to 2147483647",
    errDigits: "Whole number from 0 to 12",
    defaultSource: "Default value source",
    defaultSourceNone: "No source",
    defaultSourceVat: "VAT from ERP settings",
    defaultSourceHint: "When left empty, the database fills the current ERP VAT rate when the record is created. An explicit value is kept.",
    vatHint: "Leave empty to use the ERP VAT rate",
    settingsVatTitle: "Default VAT rate, %",
    settingsVatHint: "Used by fields with the \"VAT from ERP settings\" source when new records are created. Existing records are not recalculated.",
    errVat: "Number from 0 to 100, up to 2 decimals",
  },
  he: {
    typeLabel: "מחולל מספרים",
    sectionTitle: "מספור",
    prefix: "קידומת",
    nextNumber: "המספר הבא",
    minDigits: "מינימום ספרות (ריפוד באפסים)",
    preview: "דוגמת מספר",
    previewHint: "הדוגמה להמחשה בלבד ואינה שומרת מספר. מסד הנתונים מקצה את המספר בעת השמירה; הוא ייחודי ואינו משתנה.",
    assignedOnSave: "יוקצה בעת השמירה",
    readOnlyHint: "המספר מוקצה אוטומטית ואינו ניתן לעריכה.",
    assigned: "הוקצה מספר",
    errPrefix: "עד 24 תווים",
    errNext: "מספר שלם בין 1 ל-2147483647",
    errDigits: "מספר שלם בין 0 ל-12",
    defaultSource: "מקור ערך ברירת מחדל",
    defaultSourceNone: "ללא מקור",
    defaultSourceVat: "מע\"מ מהגדרות ה-ERP",
    defaultSourceHint: "אם השדה ריק, מסד הנתונים ימלא את שיעור המע\"מ הנוכחי של ה-ERP בעת יצירת הרשומה. ערך מפורש נשמר.",
    vatHint: "השאירו ריק כדי להשתמש בשיעור המע\"מ של ה-ERP",
    settingsVatTitle: "שיעור מע\"מ ברירת מחדל, %",
    settingsVatHint: "משמש שדות עם המקור \"מע\"מ מהגדרות ה-ERP\" ביצירת רשומות חדשות. רשומות קיימות אינן מחושבות מחדש.",
    errVat: "מספר בין 0 ל-100, עד 2 ספרות אחרי הנקודה",
  },
} as const;

export type NumberingStrings = Record<keyof typeof NUMBERING_VAT_STRINGS.en, string>;

export function numberingStrings(lang: string): NumberingStrings {
  return (NUMBERING_VAT_STRINGS as unknown as Record<string, NumberingStrings>)[lang] ?? NUMBERING_VAT_STRINGS.ru;
}

/** Flat translation rows (`numbering.<key>`) for the translations seed script. */
export function numberingTranslationSeed(): { key: string; ru: string; en: string; he: string }[] {
  return (Object.keys(NUMBERING_VAT_STRINGS.en) as (keyof NumberingStrings)[]).map(k => ({
    key: `numbering.${k}`,
    ru: NUMBERING_VAT_STRINGS.ru[k],
    en: NUMBERING_VAT_STRINGS.en[k],
    he: NUMBERING_VAT_STRINGS.he[k],
  }));
}

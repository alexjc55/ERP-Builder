/**
 * "Подстановка с сохранением" (copy-on-select): an ordinary scalar field whose
 * value is COPIED once from a field of the record chosen in a local single-link
 * relation field. Unlike a lookup the copy is a stored snapshot: it is editable,
 * it survives clearing the relation and later edits of the catalogue record.
 *
 * Pure helpers only — no React, no network — so they are unit-testable.
 */

export type CopyValueConfig = { relationFieldKey: string; sourceFieldKey: string };

type FieldLike = {
  fieldKey: string;
  fieldType: string;
  isActive?: boolean;
  copyValueConfigJson?: CopyValueConfig | null;
  relationConfigJson?: { selectionMode?: string | null; relatedPageId?: number | null; relationId?: number | null } | null;
};

export const COPY_TEXT_TYPES = new Set(["text", "textarea", "email", "url", "phone"]);
export const COPY_NUMBER_TYPES = new Set(["number", "percent"]);
export const COPY_DEST_TYPES = new Set([
  ...COPY_TEXT_TYPES, ...COPY_NUMBER_TYPES, "date", "datetime", "boolean", "select",
]);

export function readCopyConfig(field: FieldLike): CopyValueConfig | null {
  const c = (field as { copyValueConfigJson?: unknown }).copyValueConfigJson as Partial<CopyValueConfig> | null | undefined;
  if (!c || typeof c !== "object") return null;
  if (typeof c.relationFieldKey !== "string" || !c.relationFieldKey) return null;
  if (typeof c.sourceFieldKey !== "string" || !c.sourceFieldKey) return null;
  if (!COPY_DEST_TYPES.has(field.fieldType)) return null;
  return { relationFieldKey: c.relationFieldKey, sourceFieldKey: c.sourceFieldKey };
}

/** Same type, or both text family, or number <-> percent. */
export function copySourceCompatible(sourceType: string, destType: string): boolean {
  if (!COPY_DEST_TYPES.has(destType)) return false;
  if (sourceType === destType) return true;
  if (COPY_TEXT_TYPES.has(sourceType) && COPY_TEXT_TYPES.has(destType)) return true;
  if (COPY_NUMBER_TYPES.has(sourceType) && COPY_NUMBER_TYPES.has(destType)) return true;
  return false;
}

/** A relation field that can drive a copy: local, single-link, entity-sourced. */
export function isCopyRelationField(f: FieldLike): boolean {
  return f.fieldType === "relation" && f.isActive !== false
    && f.relationConfigJson?.selectionMode !== "multiple" && !f.relationConfigJson?.relatedPageId;
}

/** Destination fields driven by the given relation field. */
export function copyTargetsFor<F extends FieldLike>(fields: F[], relationFieldKey: string): F[] {
  return fields.filter(f => f.isActive !== false && readCopyConfig(f)?.relationFieldKey === relationFieldKey);
}

export type CopiedFormValue = string | number | boolean;
type Coerced = { ok: true; value: CopiedFormValue } | { ok: false };

/**
 * Converts a raw stored source value into the destination's FORM representation
 * (number -> number, percent -> string, boolean -> boolean, others -> string).
 * Never guesses: an unconvertible value is an explicit failure.
 */
export function coerceCopiedValue(destType: string, raw: unknown): Coerced {
  if (raw == null || raw === "") return { ok: true, value: destType === "boolean" ? false : "" };
  if (destType === "boolean") {
    if (typeof raw === "boolean") return { ok: true, value: raw };
    if (raw === "true" || raw === "false") return { ok: true, value: raw === "true" };
    return { ok: false };
  }
  if (COPY_NUMBER_TYPES.has(destType)) {
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim().replace(",", ".")) : NaN;
    if (!Number.isFinite(n)) return { ok: false };
    return { ok: true, value: destType === "percent" ? String(n) : n };
  }
  if (destType === "date") {
    if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(raw)) return { ok: false };
    return { ok: true, value: raw.slice(0, 10) };
  }
  if (destType === "datetime") {
    if (typeof raw !== "string" || Number.isNaN(Date.parse(raw))) return { ok: false };
    return { ok: true, value: raw };
  }
  if (typeof raw === "string") return { ok: true, value: raw };
  if (typeof raw === "number" || typeof raw === "boolean") return { ok: true, value: String(raw) };
  return { ok: false };
}

/** Form value -> stored valuesJson value (for direct record updates). */
export function copiedToStored(destType: string, v: CopiedFormValue): string | number | boolean | null {
  if (destType === "boolean") return v === true;
  if (v === "" ) return null;
  if (COPY_NUMBER_TYPES.has(destType)) { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return String(v);
}

export function isFilledValue(v: unknown): boolean {
  return v != null && v !== "" && v !== false;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (!isFilledValue(a) && !isFilledValue(b)) return true;
  return String(a) === String(b);
}

export type CopyPlan =
  | { kind: "ok"; updates: Record<string, CopiedFormValue>; overwrites: string[] }
  | { kind: "error"; reason: "missing" | "incompatible"; fieldKeys: string[] };

/**
 * Builds the copy for a newly selected source record. Only writable targets are
 * considered (read-only / hidden / locked destinations are never touched). A
 * source key absent from the permission-scoped record (hidden or deleted) is an
 * explicit error — never a silent empty value.
 */
export function planRelationCopy<F extends FieldLike>(args: {
  targets: F[];
  sourceValues: Record<string, unknown> | null | undefined;
  current: Record<string, unknown>;
  /** Current source-field type for this viewer, or null when the field is
   * hidden/inactive/missing. Only a visible field may mean "absent = empty". */
  sourceType: (sourceFieldKey: string) => string | null;
}): CopyPlan {
  const src = args.sourceValues ?? {};
  const missing: string[] = [];
  const bad: string[] = [];
  const updates: Record<string, CopiedFormValue> = {};
  const overwrites: string[] = [];
  for (const f of args.targets) {
    const cfg = readCopyConfig(f);
    if (!cfg) continue;
    const st = args.sourceType(cfg.sourceFieldKey);
    if (st == null) { missing.push(f.fieldKey); continue; }
    // The source type may have changed since configuration: re-validate.
    if (!copySourceCompatible(st, f.fieldType)) { bad.push(f.fieldKey); continue; }
    // Visible optional field the record simply has no value for: copy empty.
    const raw = Object.prototype.hasOwnProperty.call(src, cfg.sourceFieldKey) ? src[cfg.sourceFieldKey] : null;
    const c = coerceCopiedValue(f.fieldType, raw);
    if (!c.ok) { bad.push(f.fieldKey); continue; }
    updates[f.fieldKey] = c.value;
    const cur = args.current[f.fieldKey];
    if (isFilledValue(cur) && !sameValue(cur, c.value)) overwrites.push(f.fieldKey);
  }
  if (missing.length) return { kind: "error", reason: "missing", fieldKeys: missing };
  if (bad.length) return { kind: "error", reason: "incompatible", fieldKeys: bad };
  return { kind: "ok", updates, overwrites };
}

/** Copied form values -> valuesJson patch, typed by the destination fields. */
export function copiedValuesToStored(
  fields: { fieldKey: string; fieldType: string }[],
  updates: Record<string, CopiedFormValue>,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(updates)) {
    const f = fields.find(x => x.fieldKey === k);
    if (f) out[k] = copiedToStored(f.fieldType, v);
  }
  return out;
}

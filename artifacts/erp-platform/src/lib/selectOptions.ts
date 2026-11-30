// Shared client helpers for select-field options.
//
// An option is a stable `value` (stored on records, never recomputed from the
// label) plus a multilingual `labelJson`. Helpers stay tolerant of legacy
// plain-string options by normalizing them to `{ value, labelJson: { ru } }`.

import type { MultilingualText, SelectOption } from "@workspace/api-client-react";

export type { SelectOption };

/** Normalize raw optionsJson (new or legacy shape) to SelectOption[]. */
export function normalizeSelectOptions(raw: unknown): SelectOption[] {
  if (!Array.isArray(raw)) return [];
  const out: SelectOption[] = [];
  for (const el of raw) {
    if (typeof el === "string") {
      const v = el.trim();
      if (v) out.push({ value: v, labelJson: { ru: v } });
    } else if (el && typeof el === "object" && typeof (el as { value?: unknown }).value === "string") {
      const o = el as { value: string; labelJson?: MultilingualText; statusId?: number; archived?: boolean };
      const value = o.value.trim();
      if (value) {
        out.push({
          value,
          labelJson: o.labelJson ?? {},
          ...(Number.isInteger(o.statusId) && (o.statusId ?? 0) > 0 ? { statusId: o.statusId } : {}),
          ...(o.archived === true ? { archived: true } : {}),
        });
      }
    }
  }
  return out;
}

/** Display label for a stored value (ru→en→he via ml), fallback to the value. */
export function getOptionLabel(
  raw: unknown,
  value: string,
  ml: (v: MultilingualText | string | undefined | null) => string,
): string {
  const found = normalizeSelectOptions(raw).find((o) => o.value === value);
  if (!found) return value;
  return ml(found.labelJson) || value;
}

/**
 * Options offered when CHOOSING a value: active options, plus the currently
 * stored value when it is archived or no longer listed (so the editor still
 * shows it and the record keeps saving). Filters/reports use the full list.
 */
export function choosableSelectOptions(raw: unknown, current: unknown): (SelectOption & { unavailable?: boolean })[] {
  const all = normalizeSelectOptions(raw);
  const currentValue = typeof current === "string" ? current : current == null ? "" : String(current);
  const out: (SelectOption & { unavailable?: boolean })[] = all.filter((o) => !o.archived || o.value === currentValue)
    .map((o) => (o.archived ? { ...o, unavailable: true } : o));
  if (currentValue !== "" && !all.some((o) => o.value === currentValue)) {
    out.push({ value: currentValue, labelJson: {}, unavailable: true });
  }
  return out;
}

import { normalizeOptions } from './selectOptions';

type InboundField = {
  fieldKey: string;
  fieldType: string;
  optionsJson: unknown;
  nameJson: unknown;
};

/** Only resolve mapped input, never relabel an untouched historical value. */
export function inboundSelectValue(field: InboundField | undefined, raw: unknown): unknown {
  if (field?.fieldType !== 'select' || typeof raw !== 'string') return raw;
  const input = raw.trim();
  if (!input) return input; // Required/optional handling belongs to the existing validators.
  const options = normalizeOptions(field.optionsJson);
  const name = (field.nameJson as { ru?: string } | null)?.ru || field.fieldKey;
  // Keep untrusted input short and on a single line in delivery diagnostics.
  const sample = input.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, ' ').slice(0, 120);
  const prefix = `Поле «${name}»: значение «${sample}${input.length > 120 ? '…' : ''}»`;
  // Stable keys have priority, including archived keys: never reinterpret one
  // as the translated label of a different option.
  const exact = options.find(o => o.value === input);
  if (exact && !exact.archived) return exact.value;
  const folded = input.toLowerCase();
  const matches = options.filter(o => [o.value, o.labelJson.ru, o.labelJson.en, o.labelJson.he]
    .some(text => text?.toLowerCase() === folded));
  const active = new Set(matches.filter(o => !o.archived).map(o => o.value));
  if (exact?.archived || (matches.length && !active.size)) throw new Error(`${prefix} в архиве. Выберите активный вариант.`);
  if (active.size > 1) throw new Error(`${prefix} соответствует нескольким вариантам. Передайте внутреннее значение варианта.`);
  if (!active.size) throw new Error(`${prefix} не найдено в списке.`);
  return [...active][0];
}

export function normalizeInboundSelects(fields: readonly InboundField[], values: Record<string, unknown>) {
  for (const field of fields) {
    if (field.fieldType === 'select' && Object.hasOwn(values, field.fieldKey)) {
      values[field.fieldKey] = inboundSelectValue(field, values[field.fieldKey]);
    }
  }
}

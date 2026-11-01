export type TextFormatConfig = {
  mode?: "any" | "digits" | "code" | "mask";
  maxLength?: number;
  mask?: string;
  example?: string;
};

/** A bounded, literal mask avoids user-authored regular-expression execution.
 * # = ASCII digit, A = Unicode letter, * = Unicode letter/digit. */
export function textFormatError(value: string, config: TextFormatConfig | null | undefined): string | null {
  if (!config) return null;
  const chars = Array.from(value);
  const example = config.example?.trim();
  const suffix = example ? ` Пример: ${example}.` : "";
  if (config.maxLength && chars.length > config.maxLength)
    return `Сократите значение до ${config.maxLength} символов.${suffix}`;
  switch (config.mode) {
    case "digits":
      return /^[0-9]+$/.test(value) ? null : `Введите только цифры без пробелов и ссылок. Например: 004525.${suffix}`;
    case "code":
      return /^(?!.*(?:https?|ftp|www)[/:.])[\p{L}\p{N}]+(?:[-/_][\p{L}\p{N}]+)*$/iu.test(value)
        ? null : `Введите номер или код: буквы, цифры и разделители «-», «/», «_». Удалите ссылку, пробелы и лишние символы. Например: 4525 или ORD-4525.${suffix}`;
    case "mask": {
      const mask = Array.from(config.mask ?? "");
      const ok = mask.length > 0 && mask.length <= 200 && mask.length === chars.length && mask.every((c, i) =>
        c === "#" ? /^[0-9]$/.test(chars[i]!) : c === "A" ? /^\p{L}$/u.test(chars[i]!) :
          c === "*" ? /^[\p{L}\p{N}]$/u.test(chars[i]!) : c === chars[i]);
      return ok ? null : `Введите значение по шаблону «${config.mask ?? ""}»: # — цифра, A — буква, * — буква или цифра.${suffix}`;
    }
    default: return null;
  }
}

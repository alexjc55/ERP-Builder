import { format, parseISO } from 'date-fns';
import type { FileSource } from './storage';

// Match the table's local interpretation of ISO instants without changing the
// stored value (including its zone/precision) when another field is saved.
export function dateEditorValue(kind: 'date' | 'datetime', value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  const parsed = parseISO(value.trim());
  if (Number.isNaN(parsed.getTime())) return '';
  if (kind === 'date') return format(parsed, 'yyyy-MM-dd');
  const pattern = parsed.getMilliseconds() ? "yyyy-MM-dd'T'HH:mm:ss.SSS"
    : parsed.getSeconds() ? "yyyy-MM-dd'T'HH:mm:ss" : "yyyy-MM-dd'T'HH:mm";
  return format(parsed, pattern);
}

export function fileEditorSource(
  saved: FileSource | null, allowed: FileSource[], fileKey: string | null,
  choice: { key: string | null; source: FileSource } | null,
): FileSource {
  if (choice && choice.key === fileKey && allowed.includes(choice.source)) return choice.source;
  return saved ?? allowed[0] ?? 'server';
}

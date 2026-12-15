export type FileDateFormat = 'auto' | 'iso' | 'seconds' | 'milliseconds';

// Compare whole seconds plus fractional digits without JS Date's millisecond truncation.
// Offset-free values share a UTC baseline regardless of the worker's timezone.
export function fileTimestamp(value: unknown, format: FileDateFormat = 'auto'): bigint | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (format !== 'iso' && /^-?\d{1,15}$/.test(text)) {
    const digits = text.replace(/^-/, '').length;
    if (format === 'auto' && digits !== 10 && digits !== 13) return null;
    return BigInt(text) * (format === 'milliseconds' || (format === 'auto' && digits === 13) ? 1000000n : 1000000000n);
  }
  if (format !== 'auto' && format !== 'iso') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(text);
  if (!match) return null;
  const [, day, h='00', m='00', s='00', fraction='', zone='Z'] = match;
  const midnight = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0,10) !== day || +h > 23) return null;
  const ms = Date.parse(`${day}T${h}:${m}:${s}${zone}`);
  return Number.isFinite(ms) ? BigInt(ms) * 1000000n + BigInt(fraction.padEnd(9,'0')) : null;
}

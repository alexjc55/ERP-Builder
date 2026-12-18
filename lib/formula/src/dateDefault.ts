// Only page-local date defaults use this token. Entity fields have a dedicated flag.
export const PAGE_CURRENT_DATE = '@today';
export function isDateType(kind: string): kind is 'date' | 'datetime' {
  return kind === 'date' || kind === 'datetime';
}

export function dateInputNow(kind: 'date' | 'datetime', timeZone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  return kind === 'date' ? day : `${day}T${p.hour}:${p.minute}`;
}

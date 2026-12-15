export type Sample = { path: string; body: Record<string, unknown> };

// Only inspect transport wrappers in pasted examples, never in live deliveries.
export function sampleChoices(text: string): Sample[] {
  const candidates: Sample[] = [];
  const fallback: Sample[] = [];
  let visited = 0;
  function visit(value: unknown, path: string, depth: number, boundary: boolean) {
    if (++visited > 100000 || depth > 64 || candidates.length + fallback.length > 500) throw new RangeError();
    if (boundary && typeof value === 'string' && /^[\s]*[\[{]/.test(value)) {
      value = JSON.parse(value);
    }
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((item, i) => visit(item, `${path}[${i}]`, depth + 1, boundary));
      return;
    }
    const body = value as Record<string, unknown>;
    const start = candidates.length + fallback.length;
    const hasEvent = boundary && typeof body.event === 'string' && !!body.event.trim();
    if (hasEvent) candidates.push({ path, body });
    for (const [key, item] of Object.entries(body)) {
      if (/^(headers|authorization|proxy-authorization|cookie|set-cookie|x-api-key)$/i.test(key)) continue;
      const isBody = /^body$/i.test(key);
      if (isBody || (item && typeof item === 'object')) {
        visit(item, `${path}.${key}`, depth + 1, isBody);
      }
    }
    if (boundary && start === candidates.length + fallback.length) fallback.push({ path, body });
  }
  visit(JSON.parse(text.trim()), '$', 0, true);
  return (candidates.length ? candidates : fallback).map(({ path, body }) => ({
    path, body: JSON.parse(JSON.stringify(body, (key, val) =>
      /^(headers|authorization|proxy-authorization|cookie|set-cookie|x-api-key)$/i.test(key) ? undefined : val)),
  }));
}

export function sampleStatus(body: Sample['body'], allowed: string[]) {
  if (typeof body.event !== 'string' || !body.event.trim()) return 'missing';
  return allowed.includes(body.event) ? 'allowed' : 'blocked';
}

import type { EntityRecord, PageRelatedValue, PageRelatedValues } from '@workspace/api-client-react';

type Reader = (ids: number[]) => Promise<EntityRecord[]>;
type Projector = (ids: number[]) => Promise<PageRelatedValues>;
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// A valid batch omits inaccessible ids. A malformed response is NOT an access
// decision: preserve valid rows and retry only unresolved ids, at most twice.
export async function loadCardRecords(entityId: number, ids: number[], read: Reader,
  project?: Projector, signal?: AbortSignal, pause = wait) {
  const order = [...new Set(ids)];
  const rows = new Map<number, EntityRecord>();
  const projections = new Map<string, PageRelatedValue>();
  const projectedTypes = new Map<string, { type: string; options: unknown }>();
  const projectionFailures = new Set<number>();
  let denied = 0;
  for (let offset = 0; offset < order.length; offset += 100) {
    const batch = order.slice(offset, offset + 100);
    let pending = batch;
    for (let attempt = 0; pending.length && attempt < 3; attempt++) {
      if (attempt) await pause(200 * attempt);
      signal?.throwIfAborted();
      try {
        const result = await read(pending);
        if (!Array.isArray(result)) continue;
        let malformed = false;
        for (const row of result) {
          if (!row || row.entityId !== entityId || !pending.includes(row.id) || !row.valuesJson ||
              typeof row.valuesJson !== 'object' || Array.isArray(row.valuesJson) || !Number.isInteger(row.version)) {
            malformed = true;
            continue;
          }
          rows.set(row.id, row);
        }
        pending = pending.filter(id => !rows.has(id));
        if (!malformed) { denied += pending.length; break; }
      } catch (error) {
        signal?.throwIfAborted();
        const status = (error as { status?: number })?.status;
        if (status === 403 || status === 404) { denied += pending.length; break; }
        if (status && status < 500 && status !== 408) throw error;
      }
    }
    const visible = batch.filter(id => rows.has(id));
    if (!project || !visible.length) continue;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      try {
        const res = await project(visible);
        if (!Array.isArray(res?.columns) || !Array.isArray(res?.values) ||
            res.columns.some(c => !c?.fieldKey) || res.values.some(v => !v?.fieldKey || !visible.includes(v.recordId))) {
          throw new Error('Incomplete related values');
        }
        for (const c of res.columns) projectedTypes.set(c.fieldKey, { type: c.relatedFieldType ?? 'text', options: c.optionsJson ?? [] });
        for (const v of res.values) projections.set(`${v.recordId}:${v.fieldKey}`, v);
        break;
      } catch (error) {
        signal?.throwIfAborted();
        const status = (error as { status?: number })?.status;
        if (status === 401) throw error;
        if (attempt === 2 || (status && status < 500 && status !== 408)) {
          visible.forEach(id => projectionFailures.add(id));
          break;
        }
        await pause(200 * (attempt + 1));
      }
    }
  }
  const records = order.flatMap(id => rows.get(id) ?? []);
  const failed = order.length - records.length - denied;
  return { records, denied, projections, projectedTypes, projectionFailures, failed,
    complete: !denied && !failed && !projectionFailures.size };
}

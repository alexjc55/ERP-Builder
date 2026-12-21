import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCardRecords } from './cardRecordLoader.ts';

const row = (id: number) => ({ id, entityId: 2, valuesJson: { amount: 30 }, version: 1 });
const noWait = async () => {};

test('batches only selected rows and preserves the original link order', async () => {
  const calls: number[][] = [];
  const ids = Array.from({ length: 101 }, (_, i) => 101 - i);
  const data = await loadCardRecords(2, [...ids, 1], async batch => {
    calls.push([...batch]); return [...batch].reverse().map(row);
  });
  assert.deepEqual(calls.map(c => c.length), [100, 1]);
  assert.deepEqual(data.records.map(r => r.id), ids);
  assert.ok(data.complete);
});

test('empty response followed by a null row retries only the remaining id', async () => {
  const calls: number[][] = [];
  const responses = [null, [row(1), null], [row(2)]];
  const data = await loadCardRecords(2, [2, 1], async ids => {
    calls.push(ids); return responses.shift();
  }, async ids => { assert.deepEqual(ids, [2, 1]); return { columns: [], values: [] }; }, undefined, noWait);
  assert.deepEqual(calls, [[2, 1], [2, 1], [2]]);
  assert.equal(data.complete, true);
});

test('partial load preserves valid rows, blocks live totals and recovers on manual retry', async () => {
  let attempts = 0;
  const data = await loadCardRecords(2, [1, 2], async () => ++attempts === 1 ? [row(1), null] : null,
    async ids => { assert.deepEqual(ids, [1]); return { columns: [], values: [] }; }, undefined, noWait);
  assert.equal(attempts, 3);
  assert.deepEqual(data.records, [row(1)]);
  assert.equal(data.failed, 1);
  assert.equal(data.complete, false);
  const retry = await loadCardRecords(2, [1, 2], async ids => ids.map(row));
  assert.ok(retry.complete);
});

test('access denials and omitted rows never trigger retries or partial totals', async () => {
  for (const status of [403, 404, 200]) {
    let calls = 0;
    const data = await loadCardRecords(2, [1, 2], async () => {
      calls++;
      if (status !== 200) throw { status };
      return [row(1)];
    });
    assert.equal(calls, 1);
    assert.equal(data.denied, status === 200 ? 1 : 2);
    assert.equal(data.complete, false);
  }
});

test('missing labels preserve rows but disable live totals', async () => {
  const data = await loadCardRecords(2, [1], async () => [row(1)], async () => null, undefined, noWait);
  assert.deepEqual(data.records, [row(1)]);
  assert.ok(data.projectionFailures.has(1));
  assert.equal(data.complete, false);
});

test('closing the card cancels retries', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(loadCardRecords(2, [1], async () => { calls++; return null; }, undefined,
    controller.signal, async () => controller.abort()), { name: 'AbortError' });
  assert.equal(calls, 1);
});

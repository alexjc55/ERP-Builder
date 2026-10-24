import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateQuantities, quantityUnits } from "./transfer-quantities";
test("partial allocation keeps the remaining quantities exact", () => {
  const result = allocateQuantities([{ id: 1, total: 0.3, allocated: 0.1 }], [{ id: 1, quantity: 0.1 }]);
  assert.equal(result.partial, true);
  assert.equal(result.rows[0].quantity, "0.100000");
});
test("full allocation handles decimal remainder", () => {
  assert.equal(allocateQuantities([{ id: 1, total: 0.3, allocated: 0.1 }], [{ id: 1, quantity: 0.2 }]).partial, false);
});
test("rejects duplicate, foreign, excessive, negative and overprecise quantities", () => {
  const available = [{ id: 1, total: 5, allocated: 2 }];
  for (const rows of [[{ id: 1, quantity: 4 }], [{ id: 2, quantity: 1 }], [{ id: 1, quantity: -1 }],
    [{ id: 1, quantity: 1.0000001 }], [{ id: 1, quantity: 1 }, { id: 1, quantity: 1 }]]) {
    assert.throws(() => allocateQuantities(available, rows));
  }
  assert.throws(() => quantityUnits(Infinity));
});

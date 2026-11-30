import assert from "node:assert/strict";
import test from "node:test";
import type { Request } from "express";
import { runRecordQueryProjections } from "./record-query-projections";

test("projections reuse the standalone handlers with the same request and report per-item status", async () => {
  const req = { user: { userId: 7 } } as unknown as Request;
  const calls: unknown[] = [];
  const result = await runRecordQueryProjections(req, 72, [3, 4], {
    pageValuesPageId: 65,
    pageRelatedPageId: 65,
    entityRelated: { pageId: 65 },
  }, {
    async sendPageRecordValues(r, res, ids, params) {
      assert.equal(r, req);
      calls.push(["values", ids, params]);
      res.json([{ recordId: 3 }]);
    },
    async sendPageRelatedValues(r, res, params, body) {
      assert.equal(r, req);
      calls.push(["pageRelated", params, body]);
      res.status(403).json({ error: "Forbidden" });
    },
    async sendEntityRelatedValues(r, _res, params, body) {
      assert.equal(r, req);
      calls.push(["entityRelated", params, body]);
      throw new Error("boom");
    },
  });
  assert.deepEqual(calls, [
    ["values", [3, 4], { pageId: 65 }],
    ["pageRelated", { pageId: 65 }, { recordIds: [3, 4] }],
    ["entityRelated", { entityId: 72 }, { recordIds: [3, 4], pageId: 65 }],
  ]);
  assert.deepEqual(result.pageValues, { status: 200, body: [{ recordId: 3 }] });
  assert.deepEqual(result.pageRelated, { status: 403, body: { error: "Forbidden" } });
  assert.equal(result.entityRelated?.status, 500);
});

test("unrequested projections are not run", async () => {
  const fail = async () => { throw new Error("must not run"); };
  const result = await runRecordQueryProjections({} as Request, 1, [1], {}, {
    sendPageRecordValues: fail,
    sendPageRelatedValues: fail,
    sendEntityRelatedValues: fail,
  });
  assert.deepEqual(result, {});
});

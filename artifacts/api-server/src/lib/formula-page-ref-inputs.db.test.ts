import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, pool, entitiesTable, entityFieldsTable, pageFieldsTable, pagesTable,
  entityRecordsTable, pageRecordValuesTable } from "@workspace/db";
import { mergeLinkedFormulaInputs, materializeVisiblePageFormulas } from "./formula-runtime";
import { linkedFormulaResourceKey, type LinkedFormulaPermissionContext } from "./linked-formula-resolver";

test("page-ref inputs resolve without local storage and enforce alias/source/row access", {
  skip: process.env.RUN_PAGE_REF_FORMULA_DB_TESTS !== "1",
}, async () => {
  let entityId = 0;
  const pageIds: number[] = [];
  try {
    const [entity] = await db.insert(entitiesTable).values({ entityKey: `page-ref-formula-${randomUUID()}` }).returning();
    entityId = entity.id;
    const pages = await db.insert(pagesTable).values([
      { mirrorEntityId: entityId, nameJson: { en: "Source fixture" } },
      { mirrorEntityId: entityId, nameJson: { en: "Accounting fixture" } },
    ]).returning();
    pageIds.push(...pages.map(p => p.id));
    const [source, target] = pageIds;
    const ef = await db.insert(entityFieldsTable).values({
      entityId, fieldKey: "cost", fieldType: "function", formulaConfigJson: { expression: "999" },
    }).returning();
    await db.insert(pageFieldsTable).values({ pageId: source, fieldKey: "cost", fieldType: "number" });
    const pf = await db.insert(pageFieldsTable).values([
      { pageId: target, fieldKey: "cost", fieldType: "page_ref",
        pageRefConfigJson: { sourcePageId: source, sourceFieldKey: "cost" } },
      { pageId: target, fieldKey: "paid", fieldType: "number" },
      { pageId: target, fieldKey: "due", fieldType: "function", formulaConfigJson: { expression: "{cost}-{paid}" } },
    ]).returning();
    const rows = await db.insert(entityRecordsTable).values(Array.from({ length: 3 }, () => ({ entityId, valuesJson: {} }))).returning();
    await db.insert(pageRecordValuesTable).values(rows.map((r, i) => ({
      pageId: source, recordId: r.id, valuesJson: { cost: [300, 465.5, 414.4][i] },
    })));
    const rowInputs = rows.map((r, i) => ({ id: r.id, entityValues: {}, pageValues: i ? { paid: [0, 465, 414.4][i] } : {} }));
    const allow: LinkedFormulaPermissionContext = {
      authorizeResources: async resources => new Set(resources.map(linkedFormulaResourceKey)),
      filterRows: async scope => new Set(scope.recordIds),
    };
    const compute = async (permissions: LinkedFormulaPermissionContext) => {
      const inputs = await mergeLinkedFormulaInputs({
        entityId, pageId: target, rows: rows.map(r => ({ id: r.id, values: {} })), fields: [...ef, ...pf], permissions,
      });
      return materializeVisiblePageFormulas({
        entityId, pageId: target, rows: rowInputs, entityFields: ef, pageFields: pf,
        hiddenEntity: new Set(), hiddenPage: new Set(), linkedInputs: inputs,
      });
    };
    const result = await compute(allow);
    assert.deepEqual(rows.map(r => result.get(r.id)?.due), [300, 0.5, 0]);
    assert.equal(rows.reduce((sum, r) => sum + Number(result.get(r.id)?.due), 0), 300.5);
    for (const deniedPage of [source, target]) {
      const blocked = await compute({
        ...allow,
        authorizeResources: async resources => new Set(resources
          .filter(r => !(r.kind === "field" && r.scope === "page" && r.pageId === deniedPage && r.fieldKey === "cost"))
          .map(linkedFormulaResourceKey)),
      });
      assert.equal(blocked.get(rows[0].id)?.due, null);
    }
    const deniedRows = await compute({ ...allow, filterRows: async scope =>
      new Set(scope.pageId === source ? [] : scope.recordIds) });
    assert.equal(deniedRows.get(rows[0].id)?.due, null);
    // No alias values are persisted to the accounting page by read-time resolution.
    assert.equal((await db.select().from(pageRecordValuesTable).where(eq(pageRecordValuesTable.pageId, target))).length, 0);
  } finally {
    if (pageIds.length) await db.delete(pagesTable).where(inArray(pagesTable.id, pageIds));
    if (entityId) await db.delete(entitiesTable).where(eq(entitiesTable.id, entityId));
    await pool.end();
  }
});

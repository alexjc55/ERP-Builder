import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  db, pool, entitiesTable, entityFieldsTable, entityStatusesTable, entityRecordsTable, relationsTable,
  recordLinksTable, entityAutomationsTable, auditLogTable, systemEventsTable,
} from "@workspace/db";
import { runManualAutomation } from "./automations-engine";
import { lockedRecordStatuses } from "./record-lock";

test("button create_record copies references and positions atomically and claims positions once", async () => {
  const entityIds: number[] = [];
  try {
    const mk = async (key: string) => {
      const [e] = await db.insert(entitiesTable).values({ entityKey: `${key}-${randomUUID()}` }).returning();
      entityIds.push(e!.id);
      return e!.id;
    };
    const [O, I, C, Q, L] = [await mk("ord"), await mk("item"), await mk("cat"), await mk("offer"), await mk("line")];
    const rel = async (s: number, t: number) => (await db.insert(relationsTable).values({ sourceEntityId: s, targetEntityId: t, relationKey: randomUUID(), relationType: "many_to_one" }).returning())[0]!;
    const rOC = await rel(O, C), rIO = await rel(I, O), rIC = await rel(I, C), rQC = await rel(Q, C), rQO = await rel(Q, O), rLQ = await rel(L, Q), rLC = await rel(L, C), rIQ = await rel(I, Q);
    const f = (entityId: number, fieldKey: string, fieldType: string, extra: Record<string, unknown> = {}) => ({ entityId, fieldKey, fieldType, nameJson: { en: fieldKey }, ...extra });
    await db.insert(entityFieldsTable).values([
      f(O, "name", "text"), f(O, "cat", "relation", { relationConfigJson: { relationId: rOC.id } }),
      f(O, "items", "relation", { relationConfigJson: { relationId: rIO.id, selectionMode: "multiple" } }),
      f(I, "order", "relation", { relationConfigJson: { relationId: rIO.id } }),
      f(I, "product", "relation", { relationConfigJson: { relationId: rIC.id } }), f(I, "qty", "number"),
      f(I, "offer", "relation", { relationConfigJson: { relationId: rIQ.id } }),
      f(Q, "name", "text"), f(Q, "cat", "relation", { relationConfigJson: { relationId: rQC.id } }),
      f(Q, "source", "relation", { relationConfigJson: { relationId: rQO.id } }),
      f(Q, "lines", "relation", { relationConfigJson: { relationId: rLQ.id, selectionMode: "multiple" } }),
      f(L, "offer", "relation", { relationConfigJson: { relationId: rLQ.id } }),
      f(L, "product", "relation", { relationConfigJson: { relationId: rLC.id } }), f(L, "qty", "number", { isRequired: true }),
    ]);
    const [newSt, doneSt] = await db.insert(entityStatusesTable).values([{ entityId: I, statusKey: "new", isDefault: true }, { entityId: I, statusKey: "done", nameJson: { ru: "Передана" }, locksRecord: true }]).returning();
    const [cat] = await db.insert(entityRecordsTable).values({ entityId: C }).returning();
    const [order] = await db.insert(entityRecordsTable).values({ entityId: O, valuesJson: { name: "Order A" } }).returning();
    const items = await db.insert(entityRecordsTable).values([
      { entityId: I, statusId: newSt!.id, valuesJson: { qty: 2 } }, { entityId: I, statusId: newSt!.id, valuesJson: {} },
    ]).returning();
    const link = (relationId: number, s: number, t: number) => ({ relationId, relationType: "many_to_one", sourceRecordId: s, targetRecordId: t });
    await db.insert(recordLinksTable).values([
      link(rOC.id, order!.id, cat!.id), ...items.flatMap(i => [link(rIO.id, i.id, order!.id), link(rIC.id, i.id, cat!.id)]),
    ]);
    const [automation] = await db.insert(entityAutomationsTable).values({
      entityId: O, triggerJson: { type: "manual_button" },
      actionsJson: [{ type: "create_record", targetEntityId: Q, linkBackFieldKey: "source",
        mapping: [{ targetFieldKey: "name", sourceType: "field", sourceFieldKey: "name" }, { targetFieldKey: "cat", sourceType: "field", sourceFieldKey: "cat" }],
        copyLines: { sourceFieldKey: "items", targetFieldKey: "lines", mapping: { product: "product", qty: "qty" }, onlyStatusIds: [newSt!.id], doneStatusId: doneSt!.id, requireLines: true, sourceLinkFieldKey: "offer" } }],
    }).returning();
    const offers = () => db.select().from(entityRecordsTable).where(eq(entityRecordsTable.entityId, Q));

    // The second position has no required quantity: nothing is created and nothing is claimed.
    const failed = await runManualAutomation(automation!, order!.id, 1);
    assert.equal(failed.status, "error");
    assert.equal((await offers()).length, 0);
    assert.ok((await db.select().from(entityRecordsTable).where(inArray(entityRecordsTable.id, items.map(i => i.id)))).every(i => i.statusId === newSt!.id));

    await db.update(entityRecordsTable).set({ valuesJson: { qty: 5 } }).where(eq(entityRecordsTable.id, items[1]!.id));
    const ok = await runManualAutomation(automation!, order!.id, 1);
    assert.equal(ok.status, "success");
    const [offer] = await offers();
    assert.equal((offer!.valuesJson as Record<string, unknown>).name, "Order A");
    const links = await db.select().from(recordLinksTable).where(eq(recordLinksTable.sourceRecordId, offer!.id));
    assert.deepEqual(new Set(links.map(l => `${l.relationId}:${l.targetRecordId}`)), new Set([`${rQC.id}:${cat!.id}`, `${rQO.id}:${order!.id}`]));
    const lineLinks = await db.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId, rLQ.id), eq(recordLinksTable.targetRecordId, offer!.id)));
    const lines = await db.select().from(entityRecordsTable).where(inArray(entityRecordsTable.id, lineLinks.map(l => l.sourceRecordId)));
    assert.deepEqual(lines.map(l => (l.valuesJson as Record<string, unknown>).qty).sort(), [2, 5]);
    assert.equal((await db.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId, rLC.id), inArray(recordLinksTable.sourceRecordId, lines.map(l => l.id))))).length, 2);
    assert.ok((await db.select().from(entityRecordsTable).where(inArray(entityRecordsTable.id, items.map(i => i.id)))).every(i => i.statusId === doneSt!.id));
    // Transferred positions are locked for people (the automation itself was not blocked).
    assert.deepEqual([...(await lockedRecordStatuses([...items.map(i => i.id), order!.id])).entries()].sort(), items.map(i => [i.id, "Передана"]).sort());
    // Each source position is linked to the КП it went into.
    const srcLinks = await db.select().from(recordLinksTable).where(eq(recordLinksTable.relationId, rIQ.id));
    assert.deepEqual(srcLinks.map(l => [l.sourceRecordId, l.targetRecordId]).sort(), items.map(i => [i.id, offer!.id]).sort());

    // Copies are values, not links: changing a copy leaves the source untouched.
    await db.update(entityRecordsTable).set({ valuesJson: { qty: 99 } }).where(eq(entityRecordsTable.id, lines[0]!.id));
    assert.deepEqual((await db.select().from(entityRecordsTable).where(inArray(entityRecordsTable.id, items.map(i => i.id)))).map(i => (i.valuesJson as Record<string, unknown>).qty).sort(), [2, 5]);

    // Already copied positions are not copied again.
    const again = await runManualAutomation(automation!, order!.id, 1);
    // Nothing left to copy is a quiet no-op, not a failure.
    assert.equal(again.status, "skipped");
    assert.equal(again.actions[0]?.nothingToCopy, true);
    assert.equal((await offers()).length, 1);
  } finally {
    if (entityIds.length) {
      await db.delete(auditLogTable).where(inArray(auditLogTable.entityId, entityIds));
      await db.delete(systemEventsTable).where(inArray(systemEventsTable.entityId, entityIds));
      await db.delete(entityAutomationsTable).where(inArray(entityAutomationsTable.entityId, entityIds));
      await db.delete(entityRecordsTable).where(inArray(entityRecordsTable.entityId, entityIds));
      await db.delete(relationsTable).where(inArray(relationsTable.sourceEntityId, entityIds));
      await db.delete(entitiesTable).where(inArray(entitiesTable.id, entityIds));
    }
    await pool.end();
  }
});

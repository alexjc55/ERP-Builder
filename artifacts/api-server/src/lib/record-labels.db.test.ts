import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import { db, pool, entitiesTable, entityRecordsTable, entityStatusesTable, entityAutomationsTable, auditLogTable, systemEventsTable } from "@workspace/db";
import { runOne, systemUpdateRecord } from "./automations-engine";

test("record labels: combined automation, persistent membership, concurrent merge, no-op and removal", {
  skip: process.env.RUN_RECORD_LABELS_DB_TESTS !== "1",
}, async () => {
  let entityId: number | undefined;
  const log = { error() {} };
  try {
    const [entity] = await db.insert(entitiesTable).values({ entityKey: `labels-${randomUUID()}` }).returning();
    entityId = entity!.id;
    const [additional, next] = await db.insert(entityStatusesTable).values([
      { entityId, statusKey: "additional" }, { entityId, statusKey: "next" },
    ]).returning();
    const [automation] = await db.insert(entityAutomationsTable).values({
      entityId, triggerJson: { type: "record_created_or_status_changed" },
      conditionsJson: [{ fieldKey: "__status__", operator: "eq", value: additional!.id }],
      actionsJson: [{ type: "add_label", label: "Доп. заказ" }],
    }).returning();
    const [record] = await db.insert(entityRecordsTable).values({ entityId, statusId: additional!.id }).returning();
    const read = async () => (await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, record!.id)))[0]!;
    const fire = (kind: string) => runOne(automation!, { type: "record_created_or_status_changed" }, entityId!, record!.id, null, kind, null);
    await fire("record.created");
    assert.deepEqual((await read()).labels, ["Доп. заказ"]);
    const version = (await read()).version;
    await fire("status.changed");
    assert.equal((await read()).version, version, "Repeated assignment must not create a write/event");
    await systemUpdateRecord(record!.id, undefined, next!.id, null, log);
    await fire("status.changed");
    assert.deepEqual((await read()).labels, ["Доп. заказ"], "Moving away retains label");
    await Promise.all(["A", "B"].map(label => systemUpdateRecord(record!.id, undefined, undefined, null, log, { labelChange: { type: "add_label", label } })));
    assert.deepEqual(new Set((await read()).labels), new Set(["Доп. заказ", "A", "B"]));
    const conditional = { ...automation!, conditionsJson: [{ fieldKey: "__labels__", operator: "contains", value: "Доп. заказ" }],
      actionsJson: [{ type: "remove_label", label: "A" }] };
    await runOne(conditional, { type: "record_created_or_status_changed" }, entityId, record!.id, null, "status.changed", null);
    assert.deepEqual(new Set((await read()).labels), new Set(["Доп. заказ", "B"]));
    const failClosed = { ...conditional, conditionsJson: [{ fieldKey: "__labels__", operator: "contains", value: "Доп." }],
      actionsJson: [{ type: "remove_label", label: "B" }] };
    await runOne(failClosed, { type: "record_created_or_status_changed" }, entityId, record!.id, null, "status.changed", null);
    assert.ok((await read()).labels.includes("B"), "Labels use exact membership, not substrings");
    const [entered] = await db.insert(entityRecordsTable).values({ entityId, statusId: next!.id }).returning();
    await systemUpdateRecord(entered!.id, undefined, additional!.id, null, log);
    await runOne(automation!, { type: "record_created_or_status_changed" }, entityId, entered!.id, null, "status.changed", null);
    assert.deepEqual((await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, entered!.id)))[0]!.labels, ["Доп. заказ"]);
  } finally {
    if (entityId) {
      await db.delete(auditLogTable).where(eq(auditLogTable.entityId, entityId));
      await db.delete(systemEventsTable).where(eq(systemEventsTable.entityId, entityId));
      await db.delete(entitiesTable).where(eq(entitiesTable.id, entityId));
    }
    await pool.end();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, entitiesTable, entityFieldsTable, entityRecordsTable, entityStatusesTable,
  rolesTable, usersTable, relationsTable, recordLinksTable, recordTransfersTable,
  entityAutomationsTable, NO_ACCESS_PERMS } from "@workspace/db";
import { performTransfer, transferContext } from "./record-transfers";

test("transfer can attach created items to the source record without creating a target record", async () => {
  assert.equal(process.env.NODE_ENV, "test");
  const schema = `transfer_src_test_${randomBytes(6).toString("hex")}`;
  const bootstrap = await pool.connect();
  try {
    await bootstrap.query(`CREATE SCHEMA "${schema}"`);
    const tables = await bootstrap.query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
    for (const { tablename } of tables.rows) {
      const name = tablename.replaceAll('"', '""');
      await bootstrap.query(`CREATE TABLE "${schema}"."${name}" (LIKE public."${name}" INCLUDING ALL)`);
    }
    await bootstrap.query(`CREATE TRIGGER bump_test_version BEFORE UPDATE ON "${schema}".entity_records
      FOR EACH ROW EXECUTE FUNCTION public.bump_collaboration_version()`);
    await bootstrap.query(`CREATE TRIGGER project_interactive_transfer AFTER INSERT OR UPDATE OR DELETE ON "${schema}".entity_automations
      FOR EACH ROW EXECUTE FUNCTION public.project_interactive_transfer()`);
    await bootstrap.query(`CREATE TRIGGER guard_transfer BEFORE UPDATE ON "${schema}".entity_records
      FOR EACH ROW EXECUTE FUNCTION public.guard_transferred_record()`);
    pool.options.options = `-c search_path=${schema}`;
    const [role] = await db.insert(rolesTable).values({ nameJson: {}, permissionsJson: { ...NO_ACCESS_PERMS, superAdmin: true } }).returning();
    const [user] = await db.insert(usersTable).values({ email: "src@example.test", firstName: "T", lastName: "", roleId: role.id }).returning();
    const req = { user: { userId: user.id, roleId: role.id } } as any;
    const [order, position, item, other] = await db.insert(entitiesTable).values(["orders", "positions", "items", "other"].map(entityKey => ({ entityKey, nameJson: {} }))).returning();
    const [posRel, itemRel] = await db.insert(relationsTable).values([
      { sourceEntityId: position.id, targetEntityId: order.id, relationKey: "order", relationType: "many_to_one" },
      { sourceEntityId: item.id, targetEntityId: order.id, relationKey: "order", relationType: "many_to_one" },
    ]).returning();
    await db.insert(entityFieldsTable).values([
      { entityId: order.id, fieldKey: "title", nameJson: {}, fieldType: "text" },
      { entityId: order.id, fieldKey: "positions", nameJson: {}, fieldType: "relation", relationConfigJson: { relationId: posRel.id, relatedFieldKey: "name" } },
      { entityId: position.id, fieldKey: "name", nameJson: {}, fieldType: "text" },
      { entityId: position.id, fieldKey: "qty", nameJson: {}, fieldType: "number" },
      { entityId: position.id, fieldKey: "price", nameJson: {}, fieldType: "number" },
      { entityId: item.id, fieldKey: "name", nameJson: {}, fieldType: "text" },
      { entityId: item.id, fieldKey: "qty", nameJson: {}, fieldType: "number" },
      { entityId: item.id, fieldKey: "price", nameJson: {}, fieldType: "number" },
      { entityId: item.id, fieldKey: "order", nameJson: {}, fieldType: "relation", relationConfigJson: { relationId: itemRel.id, relatedFieldKey: "title" } },
    ]);
    const [measure, partial, production] = await db.insert(entityStatusesTable).values(["measure", "partial", "production"].map((statusKey, sortOrder) =>
      ({ entityId: order.id, statusKey, nameJson: {}, sortOrder }))).returning();
    const [source, line] = await db.insert(entityRecordsTable).values([
      { entityId: order.id, valuesJson: { title: "Order" }, statusId: measure.id },
      { entityId: position.id, valuesJson: { name: "Railing", qty: 6, price: 100 } },
    ]).returning();
    await db.insert(recordLinksTable).values({ relationId: posRel.id, relationType: "many_to_one", sourceRecordId: line.id, targetRecordId: source.id });
    const base = {
      enabled: true, lineRelationFieldKey: "positions", labelFieldKey: "name", quantityFieldKey: "qty",
      targetEntityId: order.id, targetLineEntityId: item.id, targetQuantityFieldKey: "qty", targetParentFieldKey: "order",
      transferStatusId: production.id, partialStatusId: partial.id, headerMappings: {}, lineMappings: { name: "name", price: "price" },
      targetIsSource: true,
    };
    await db.insert(entityAutomationsTable).values({ entityId: order.id, nameJson: {}, isActive: true,
      triggerJson: { type: "status_transition_requested" }, conditionsJson: [], actionsJson: [{ type: "transfer_records", transferConfig: base }] });
    const ctx = await transferContext(req, source.id);
    const first = await performTransfer(req, source.id, { requestKey: "to-source-1", expectedVersion: ctx.record.version, policyRevision: ctx.policy.revision,
      lines: [{ id: line.id, quantity: 2 }] });
    assert.equal(first.partial, true);
    assert.equal(first.targetRecordId, source.id, "No new target record: the source record is the parent");
    assert.equal(first.created.length, 1);
    assert.equal(first.created[0].entityId, item.id);
    assert.deepEqual(first.created[0].valuesJson, { name: "Railing", price: 100, qty: 2 });
    assert.equal((await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.entityId, order.id))).length, 1);
    const links = await db.select().from(recordLinksTable).where(eq(recordLinksTable.relationId, itemRel.id));
    assert.deepEqual(links.map(l => [l.sourceRecordId, l.targetRecordId]), [[first.created[0].id, source.id]]);
    const next = await transferContext(req, source.id);
    assert.equal(next.lines[0].remaining, 4);
    const last = await performTransfer(req, source.id, { requestKey: "to-source-2", expectedVersion: next.record.version, policyRevision: next.policy.revision,
      lines: [{ id: line.id, quantity: 4 }] });
    assert.equal(last.partial, false);
    assert.equal(last.source.statusId, production.id);
    assert.equal((await db.select().from(recordTransfersTable)).length, 2);
    // Whole-only mode: no partial status, every position must go completely.
    const { partialStatusId: _p, ...wholeCfg } = base;
    await db.update(entityAutomationsTable).set({ actionsJson: [{ type: "transfer_records", transferConfig: { ...wholeCfg, wholeTransfer: true } }] });
    const [o3, l3] = await db.insert(entityRecordsTable).values([
      { entityId: order.id, valuesJson: { title: "O3" }, statusId: measure.id },
      { entityId: position.id, valuesJson: { name: "Gate", qty: 3, price: 5 } },
    ]).returning();
    await db.insert(recordLinksTable).values({ relationId: posRel.id, relationType: "many_to_one", sourceRecordId: l3.id, targetRecordId: o3.id });
    const w = await transferContext(req, o3.id);
    await assert.rejects(performTransfer(req, o3.id, { requestKey: "whole-partial-0001", expectedVersion: w.record.version, policyRevision: w.policy.revision,
      lines: [{ id: l3.id, quantity: 1 }] }), /completely/);
    const done = await performTransfer(req, o3.id, { requestKey: "whole-full-00001", expectedVersion: w.record.version, policyRevision: w.policy.revision,
      lines: [{ id: l3.id, quantity: 3 }] });
    assert.equal(done.partial, false);
    assert.equal(done.source.statusId, production.id);
        // Settings that only make sense for a created target record are rejected.
    await db.delete(entityAutomationsTable);
    const [o2] = await db.insert(entityRecordsTable).values({ entityId: order.id, valuesJson: { title: "O2" }, statusId: measure.id }).returning();
    await db.insert(entityAutomationsTable).values({ entityId: order.id, nameJson: {}, isActive: true,
      triggerJson: { type: "status_transition_requested" }, conditionsJson: [],
      actionsJson: [{ type: "transfer_records", transferConfig: { ...base, headerMappings: { title: "title" } } }] });
    await assert.rejects(transferContext(req, o2.id), /No target record is created/);
    void other;
  } finally {
    await bootstrap.query(`DROP SCHEMA "${schema}" CASCADE`);
    bootstrap.release();
    await pool.end();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, entitiesTable, entityFieldsTable, entityRecordsTable, entityStatusesTable,
  rolesTable, usersTable, relationsTable, recordLinksTable, transferPoliciesTable, recordTransfersTable,
  entityAutomationsTable, entityAutomationRunsTable, NO_ACCESS_PERMS } from "@workspace/db";
import { performTransfer, transferContext } from "./record-transfers";

test("transfer creates linked order/items atomically, preserves original quantity, rejects stale and excessive transfers", async () => {
  assert.equal(process.env.REPLIT_ENVIRONMENT, "development");
  assert.equal(process.env.NODE_ENV, "test");
  const schema = `transfer_test_${randomBytes(6).toString("hex")}`;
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
    await bootstrap.query(`ALTER TABLE "${schema}".transfer_policies ADD FOREIGN KEY(automation_id)
      REFERENCES "${schema}".entity_automations(id) ON DELETE SET NULL`);
    await bootstrap.query(`CREATE TRIGGER guard_transfer BEFORE UPDATE ON "${schema}".entity_records
      FOR EACH ROW EXECUTE FUNCTION public.guard_transferred_record()`);
    pool.options.options = `-c search_path=${schema}`;
    const [role] = await db.insert(rolesTable).values({ nameJson: {}, permissionsJson: { ...NO_ACCESS_PERMS, superAdmin: true } }).returning();
    const [user] = await db.insert(usersTable).values({ email: "transfer@example.test", firstName: "Test", lastName: "", roleId: role.id }).returning();
    const req = { user: { userId: user.id, roleId: role.id } } as any;
    const entities = await db.insert(entitiesTable).values(["offers", "lines", "orders", "items"].map(entityKey => ({ entityKey, nameJson: {} }))).returning();
    const [offer, line, order, item] = entities;
    const [lineRelation, orderRelation] = await db.insert(relationsTable).values([
      { sourceEntityId: offer.id, targetEntityId: line.id, relationKey: "lines", relationType: "one_to_many" },
      { sourceEntityId: item.id, targetEntityId: order.id, relationKey: "order", relationType: "many_to_one" },
    ]).returning();
    await db.insert(entityFieldsTable).values([
      ...entities.map(e => ({ entityId: e.id, fieldKey: "title", nameJson: {}, fieldType: "text" })),
      ...[line, item].map(e => ({ entityId: e.id, fieldKey: "qty", nameJson: {}, fieldType: "number" })),
      { entityId: offer.id, fieldKey: "lines", nameJson: {}, fieldType: "relation", relationConfigJson: { relationId: lineRelation.id, relatedFieldKey: "title" } },
      { entityId: item.id, fieldKey: "order", nameJson: {}, fieldType: "relation", relationConfigJson: { relationId: orderRelation.id, relatedFieldKey: "title" } },
    ]);
    const [initial, partial, done] = await db.insert(entityStatusesTable).values(["initial", "partial", "done"].map((statusKey, sortOrder) =>
      ({ entityId: offer.id, statusKey, nameJson: {}, sortOrder }))).returning();
    const [orderMeasurement] = await db.insert(entityStatusesTable).values({ entityId: order.id, statusKey: "measurement", nameJson: {} }).returning();
    const [source, sourceLine] = await db.insert(entityRecordsTable).values([
      { entityId: offer.id, valuesJson: { title: "Offer", supplementary: true }, statusId: initial.id },
      { entityId: line.id, valuesJson: { title: "Railing", qty: 10, removed_field: "historical" } },
    ]).returning();
    await db.insert(recordLinksTable).values({ relationId: lineRelation.id, relationType: "one_to_many", sourceRecordId: source.id, targetRecordId: sourceLine.id });
    const config = {
      enabled: true, lineRelationFieldKey: "lines", labelFieldKey: "title", quantityFieldKey: "qty",
      targetEntityId: order.id, targetLineEntityId: item.id, targetQuantityFieldKey: "qty", targetParentFieldKey: "order",
      transferStatusId: done.id, partialStatusId: partial.id, headerMappings: { title: "title" }, lineMappings: { title: "title" },
      targetStatusId: orderMeasurement.id,
    };
    const [automation] = await db.insert(entityAutomationsTable).values({
      entityId: offer.id, nameJson: { en: "Interactive transfer" }, isActive: true,
      triggerJson: { type: "status_transition_requested" }, conditionsJson: [],
      actionsJson: [{ type: "transfer_records", transferConfig: config }],
    }).returning();
    await assert.rejects(db.update(entityRecordsTable).set({ statusId: done.id }).where(eq(entityRecordsTable.id, source.id)));
    const input = { requestKey: "first-transfer-fixture", expectedVersion: source.version, policyRevision: 1, lines: [{ id: sourceLine.id, quantity: 4 }] };
    const first = await performTransfer(req, source.id, input);
    assert.equal(first.partial, true);
    assert.equal(first.created.length, 2);
    assert.equal(first.created.find(r => r.entityId === order.id)?.statusId, orderMeasurement.id);
    const repeat = await performTransfer(req, source.id, input);
    assert.equal(repeat.transferId, first.transferId);
    assert.equal(repeat.replay, true);
    const remaining = await transferContext(req, source.id);
    assert.equal(remaining.lines[0].quantity, 10);
    assert.equal(remaining.lines[0].remaining, 6);
    await assert.rejects(performTransfer(req,source.id,{...input,requestKey:"restore-partial-fixture",expectedVersion:remaining.record.version,restoreStatusOnly:true,lines:[]}),/fully transferred/);
    await assert.rejects(performTransfer(req, source.id, { ...input, requestKey: "stale-transfer-fixture" }), /changed/);
    await assert.rejects(performTransfer(req, source.id, { ...input, requestKey: "excess-transfer-fixture", expectedVersion: remaining.record.version,
      lines: [{ id: sourceLine.id, quantity: 7 }] }), /exceeds/);
    const contenders = await Promise.allSettled(["parallel-a-fixture", "parallel-b-fixture"].map(requestKey =>
      performTransfer(req, source.id, { ...input, requestKey, expectedVersion: remaining.record.version,
        lines: [{ id: sourceLine.id, quantity: 4 }] })));
    assert.equal(contenders.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(contenders.filter(r => r.status === "rejected").length, 1);
    const afterConcurrent = await transferContext(req, source.id);
    assert.equal(afterConcurrent.lines[0].remaining, 2);
    const last = await performTransfer(req, source.id, { ...input, requestKey: "final-transfer-fixture", expectedVersion: afterConcurrent.record.version,
      lines: [{ id: sourceLine.id, quantity: 2 }] });
    assert.equal(last.partial, false);
    assert.equal((await transferContext(req, source.id)).lines[0].remaining, 0);
    assert.equal((await db.select().from(recordTransfersTable)).length, 3);
    await db.update(entityRecordsTable).set({statusId:initial.id}).where(eq(entityRecordsTable.id,source.id));
    const movedBack=await transferContext(req,source.id);
    const beforeRestore=(await db.select().from(entityRecordsTable)).length;
    const restored=await performTransfer(req,source.id,{...input,requestKey:"restore-complete-fixture",expectedVersion:movedBack.record.version,restoreStatusOnly:true,lines:[]});
    assert.equal(restored.source.statusId,done.id);
    assert.equal((restored.source.valuesJson as Record<string,unknown>).supplementary,true,
      "Restoring status must tolerate and preserve stored values of deleted fields");
    assert.equal(restored.created.length,0);
    assert.equal((await db.select().from(recordTransfersTable)).length,3);
    assert.equal((await db.select().from(entityRecordsTable)).length,beforeRestore);
    assert.equal((await transferContext(req,source.id)).lines[0].remaining,0);
    await assert.rejects(performTransfer(req,source.id,{...input,requestKey:"restore-stale-fixture",expectedVersion:movedBack.record.version,restoreStatusOnly:true,lines:[]}),/changed/);
    const [limited] = await db.insert(rolesTable).values({ nameJson: {}, permissionsJson: NO_ACCESS_PERMS }).returning();
    const [outsider] = await db.insert(usersTable).values({ email: "outsider@example.test", firstName: "Test", lastName: "", roleId: limited.id }).returning();
    await assert.rejects(transferContext({ user: { userId: outsider.id, roleId: limited.id } } as any, source.id), /permission/);
    assert.equal((await db.select().from(entityAutomationRunsTable)).length,3,"Retries and status restoration must not duplicate transfer runs");
    await db.update(entityAutomationsTable).set({conditionsJson:[{fieldKey:"title",operator:"eq",value:"unmatched"}]}).where(eq(entityAutomationsTable.id,automation.id));
    await assert.rejects(transferContext(req,source.id),/Условия автоматизации/);
    await db.update(entityAutomationsTable).set({conditionsJson:[]}).where(eq(entityAutomationsTable.id,automation.id));
    const fresh=await transferContext(req,source.id);
    assert.ok(fresh.policy.revision>input.policyRevision);
    await assert.rejects(performTransfer(req,source.id,{...input,requestKey:"outdated-rule",expectedVersion:fresh.record.version,restoreStatusOnly:true,lines:[]}),/changed/);
    await assert.rejects(db.update(entityAutomationsTable).set({actionsJson:[{type:"transfer_records",transferConfig:{...config,quantityFieldKey:"other"}}]}).where(eq(entityAutomationsTable.id,automation.id)));
    await assert.rejects(db.insert(entityAutomationsTable).values({entityId:offer.id,nameJson:{},triggerJson:{type:"status_transition_requested"},actionsJson:[{type:"transfer_records",transferConfig:config}]}));
    await db.update(entityAutomationsTable).set({isActive:false}).where(eq(entityAutomationsTable.id,automation.id));
    await assert.rejects(transferContext(req,source.id),/not configured/);
    await db.update(entityAutomationsTable).set({isActive:true}).where(eq(entityAutomationsTable.id,automation.id));
    assert.equal((await transferContext(req,source.id)).lines[0].remaining,0);
    await db.delete(entityAutomationsTable).where(eq(entityAutomationsTable.id,automation.id));
    await assert.rejects(transferContext(req,source.id),/not configured/);
  } finally {
    await bootstrap.query(`DROP SCHEMA "${schema}" CASCADE`);
    bootstrap.release();
    await pool.end();
  }
});

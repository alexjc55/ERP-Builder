import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Request } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, entitiesTable, entityFieldsTable, entityRecordsTable, entityStatusesTable, relationsTable, recordLinksTable } from "@workspace/db";
import { replaceSingleRelationLink } from "./record-links";
import { RelationSelectionError, guardedRelationRequiresFieldSurface } from "./relation-selection-integrity";
import { authorizeDependentReparent, createRecordRelationSelections, lockRecordRelationSelections, validateVisibleSelection } from "./record-relation-selections";
import { validateRecordDependencies } from "./relation-reparent";
import { loadCandidateRows } from "../routes/page-fields";
import recordsRouter from "../routes/records";

test("dependent selection persists >50 members; invalid/unauthorized/stale writes roll back; parent switch clears snapshot", {
  skip: process.env.RUN_RELATION_SELECTION_DB_TESTS !== "1",
}, async () => {
  const key = `selection-test-${randomUUID()}`;
  const entityIds: number[] = [];
  try {
    const entities = await db.insert(entitiesTable).values(["parent", "member", "base"].map(s => ({ entityKey: `${key}-${s}` }))).returning();
    const [parent, member, base] = entities;
    entityIds.push(...entities.map(e => e.id));
    const relations = await db.insert(relationsTable).values([
      { relationKey: `${key}-base-parent`, sourceEntityId: base!.id, targetEntityId: parent!.id, relationType: "many_to_one" },
      { relationKey: `${key}-member-parent`, sourceEntityId: member!.id, targetEntityId: parent!.id, relationType: "many_to_one" },
      { relationKey: `${key}-selection`, sourceEntityId: base!.id, targetEntityId: member!.id, relationType: "many_to_many" },
    ]).returning();
    const [baseParent, memberParent, selection] = relations;
    await db.insert(entityFieldsTable).values([
      { entityId: parent!.id, fieldKey: "name" }, { entityId: member!.id, fieldKey: "name" },
      { entityId: base!.id, fieldKey: "parent", fieldType: "relation", relationConfigJson: { relationId: baseParent!.id, relatedFieldKey: "name" } },
      { entityId: member!.id, fieldKey: "parent", fieldType: "relation", relationConfigJson: { relationId: memberParent!.id, relatedFieldKey: "name" } },
      { entityId: base!.id, fieldKey: "members", fieldType: "relation", relationConfigJson: { relationId: selection!.id, relatedFieldKey: "name", selectionMode: "multiple" }, dependencyConfigJson: { dependsOnFieldKey: "parent", relatedFilterFieldKey: "parent" } },
    ]);
    // Deliberately identical labels: identity is exclusively the normalized ID.
    const parents = await db.insert(entityRecordsTable).values([1, 2].map(() => ({ entityId: parent!.id, valuesJson: { name: "same label" } }))).returning();
    const [record] = await db.insert(entityRecordsTable).values({ entityId: base!.id }).returning();
    const members = await db.insert(entityRecordsTable).values(Array.from({ length: 62 }, (_, i) => ({
      entityId: member!.id, valuesJson: { name: `Product ${String(i).padStart(3, "0")}` },
    }))).returning();
    assert.equal((await loadCandidateRows(member!.id, "name", null, [eq(entityRecordsTable.entityId, member!.id)], undefined)).length, 50);
    assert.equal((await loadCandidateRows(member!.id, "name", null, [eq(entityRecordsTable.entityId, member!.id)], undefined, true)).length, 62);
    await db.update(entitiesTable).set({ defaultSortJson: [{ field: "name", direction: "asc" }] }).where(eq(entitiesTable.id, member!.id));
    const ordered = await loadCandidateRows(member!.id, "name", null, [eq(entityRecordsTable.entityId, member!.id)], undefined);
    assert.equal(ordered[0]!.label, "Product 000");
    assert.equal(ordered[49]!.label, "Product 049", "Sorting must happen before limiting to 50");
    const hiddenSort = await loadCandidateRows(member!.id, "name", null, [eq(entityRecordsTable.entityId, member!.id)], undefined, false, () => false);
    assert.equal(hiddenSort[0]!.id, members[61]!.id, "Hidden fields must not influence candidate ordering");
    await db.update(entitiesTable).set({ defaultSortJson: [{ field: "name", direction: "desc" }] }).where(eq(entitiesTable.id, member!.id));
    const searched = await loadCandidateRows(member!.id, "name", null, [eq(entityRecordsTable.entityId, member!.id)], "Product 00");
    assert.equal(searched[0]!.label, "Product 009");
    assert.equal(searched.at(-1)!.label, "Product 000");
    await db.insert(recordLinksTable).values(members.map((m, i) => ({ relationId: memberParent!.id, relationType: memberParent!.relationType, sourceRecordId: m.id, targetRecordId: parents[i === 61 ? 1 : 0]!.id })));
    const parentWrite = await replaceSingleRelationLink({ entityId: base!.id, baseRecordId: record!.id, relationId: baseParent!.id, direction: "source", linkedRecordId: parents[0]!.id });
    assert.equal(parentWrite.ok, true);
    const ids = members.slice(0, 61).map(m => m.id);
    const options = { entityId: base!.id, baseRecordId: record!.id, relationId: selection!.id, direction: "source" as const, linkedRecordId: null, linkedRecordIds: ids };
    const saved = await replaceSingleRelationLink(options);
    assert.equal(saved.ok, true);
    const noop = await replaceSingleRelationLink({ ...options, expectedVersion: saved.version });
    assert.equal(noop.ok, true);
    if (noop.ok) { assert.equal(noop.changed, false); assert.equal(noop.version, saved.version); }
    const read = () => db.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId, selection!.id), eq(recordLinksTable.sourceRecordId, record!.id)));
    assert.equal((await read()).length, 61);
    const unrelated = await replaceSingleRelationLink({ ...options, linkedRecordIds: [members[61]!.id] });
    assert.equal(unrelated.ok, false);
    assert.equal((await read()).length, 61);
    const unauthorized = await replaceSingleRelationLink({ ...options, linkedRecordIds: [], validate: async () => { throw new RelationSelectionError("Forbidden", 403); } });
    assert.equal(unauthorized.ok, false);
    if (!unauthorized.ok) assert.equal(unauthorized.status, 403);
    assert.equal((await read()).length, 61);
    const stale = await replaceSingleRelationLink({ ...options, linkedRecordIds: [], expectedVersion: 0 });
    assert.equal(stale.ok, false);
    const memberReparent = await replaceSingleRelationLink({ entityId: member!.id, baseRecordId: members[0]!.id,
      relationId: memberParent!.id, direction: "source", linkedRecordId: parents[1]!.id });
    assert.equal(memberReparent.ok, false);
    const switchParent = await replaceSingleRelationLink({ entityId: base!.id, baseRecordId: record!.id, relationId: baseParent!.id, direction: "source", linkedRecordId: parents[1]!.id });
    assert.equal(switchParent.ok, true);
    if (switchParent.ok) assert.equal(switchParent.version, saved.version + 1);
    assert.equal((await read()).length, 0);
    await db.transaction(async tx => {
      assert.equal(await guardedRelationRequiresFieldSurface(tx, baseParent!.id), true);
      assert.equal(await guardedRelationRequiresFieldSurface(tx, selection!.id), true);
    });
    const req = { permissions: { superAdmin: true }, _roleIds: [], user: { userId: 0 } } as unknown as Request;
    const staged = await db.transaction(async tx => {
      const [created] = await tx.insert(entityRecordsTable).values({ entityId: base!.id }).returning();
      // Deliberately child first: server resolves topological dependency order.
      await createRecordRelationSelections(tx, req, base!.id, created!.id, [
        { fieldKey: "members", linkedRecordIds: ids },
        { fieldKey: "parent", linkedRecordIds: [parents[0]!.id] },
      ]);
      return created!;
    });
    assert.equal((await db.select().from(recordLinksTable).where(and(eq(recordLinksTable.sourceRecordId, staged.id), eq(recordLinksTable.relationId, selection!.id)))).length, 61);
    const beforeCount = (await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.entityId, base!.id))).length;
    await assert.rejects(db.transaction(async tx => {
      const [created] = await tx.insert(entityRecordsTable).values({ entityId: base!.id }).returning();
      await createRecordRelationSelections(tx, req, base!.id, created!.id, [
        { fieldKey: "parent", linkedRecordIds: [parents[0]!.id] },
        { fieldKey: "members", linkedRecordIds: [members[61]!.id] },
      ]);
    }), /не соответствует/);
    assert.equal((await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.entityId, base!.id))).length, beforeCount);
    const deniedReq = { permissions: { superAdmin: false, records: {} }, _roleIds: [], user: { userId: 0 } } as unknown as Request;
    await assert.rejects(db.transaction(tx => validateVisibleSelection(tx, deniedReq, member!.id, ids)), /Forbidden/);
    const [hiddenStatus] = await db.insert(entityStatusesTable).values({ entityId: member!.id, statusKey: `${key}-hidden` }).returning();
    await db.update(entityRecordsTable).set({ statusId: hiddenStatus!.id }).where(eq(entityRecordsTable.id, members[0]!.id));
    const hiddenReq = { permissions: { superAdmin: false, records: { [member!.id]: { view: true, hiddenRowStatusIds: [hiddenStatus!.id] } } }, _roleIds: [], user: { userId: 0 } } as unknown as Request;
    await assert.rejects(db.transaction(tx => validateVisibleSelection(tx, hiddenReq, member!.id, [members[0]!.id])), /not available/);

    // ERP shape: item.project + item.order (single) depends on order.project.
    await db.update(entityFieldsTable).set({ isActive: false }).where(and(eq(entityFieldsTable.entityId, base!.id), eq(entityFieldsTable.fieldKey, "members")));
    const [orderLink] = await db.insert(relationsTable).values({
      relationKey: `${key}-single-order`, sourceEntityId: base!.id, targetEntityId: member!.id, relationType: "many_to_one",
    }).returning();
    await db.insert(entityFieldsTable).values({
      entityId: base!.id, fieldKey: "order", fieldType: "relation",
      relationConfigJson: { relationId: orderLink!.id, relatedFieldKey: "name" },
      dependencyConfigJson: { dependsOnFieldKey: "parent", relatedFilterFieldKey: "parent" },
    });
    await db.update(entityRecordsTable).set({ statusId: null }).where(eq(entityRecordsTable.id, members[0]!.id));
    const items = await db.insert(entityRecordsTable).values([{ entityId: base!.id }, { entityId: base!.id }]).returning();
    await db.insert(recordLinksTable).values(items.flatMap(item => [
      { relationId: baseParent!.id, relationType: "many_to_one", sourceRecordId: item.id, targetRecordId: parents[0]!.id },
      { relationId: orderLink!.id, relationType: "many_to_one", sourceRecordId: item.id, targetRecordId: members[0]!.id },
    ]));
    const moveOrder = {
      entityId: member!.id, baseRecordId: members[0]!.id, relationId: memberParent!.id,
      direction: "source" as const, linkedRecordId: parents[1]!.id,
      authorizeReparent: (tx: Parameters<typeof authorizeDependentReparent>[0], change: Parameters<typeof authorizeDependentReparent>[2]) => authorizeDependentReparent(tx, req, change),
    };
    const itemParents = () => db.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId, baseParent!.id), inArray(recordLinksTable.sourceRecordId, items.map(i => i.id))));
    const deniedMove = await replaceSingleRelationLink({ ...moveOrder, authorizeReparent: (tx, c) => authorizeDependentReparent(tx, deniedReq, c) });
    assert.equal(deniedMove.ok, false);
    assert.ok((await itemParents()).every(l => l.targetRecordId === parents[0]!.id));
    const moved = await replaceSingleRelationLink(moveOrder);
    assert.equal(moved.ok, true, JSON.stringify(moved));
    assert.ok((await itemParents()).every(l => l.targetRecordId === parents[1]!.id));
    assert.equal((await db.select().from(recordLinksTable).where(eq(recordLinksTable.relationId, orderLink!.id))).length, 2, "Keep every item linked to the order");
    if (moved.ok) for (const item of items) assert.ok(moved.versions[item.id]! > item.version, "Notify every moved item");
    assert.equal((await replaceSingleRelationLink({ ...moveOrder, linkedRecordId: null })).ok, false, "Clearing must not orphan dependent items");
    const noChange = await replaceSingleRelationLink(moveOrder);
    assert.ok(noChange.ok && !noChange.changed);
    await db.transaction(async tx => {
      const selections = [{ fieldKey: "parent", linkedRecordIds: [parents[0]!.id] }];
      await lockRecordRelationSelections(tx, member!.id, members[0]!.id, selections);
      await createRecordRelationSelections(tx, req, member!.id, members[0]!.id, selections, true);
    });
    assert.ok((await itemParents()).every(l => l.targetRecordId === parents[0]!.id), "Full record edit uses the same cascade");
    await db.update(entityFieldsTable).set({ lockAfterCreate: true }).where(and(eq(entityFieldsTable.entityId, base!.id), eq(entityFieldsTable.fieldKey, "parent")));
    assert.equal((await replaceSingleRelationLink(moveOrder)).ok, false);
    assert.ok((await itemParents()).every(l => l.targetRecordId === parents[0]!.id), "Locked field aborts the whole move");
    await db.transaction(async tx => {
      // Project merge rewrites BOTH order->project and item->project before validation.
      await tx.update(recordLinksTable).set({ targetRecordId: parents[1]!.id })
        .where(and(inArray(recordLinksTable.relationId, [baseParent!.id, memberParent!.id]), eq(recordLinksTable.targetRecordId, parents[0]!.id)));
      await validateRecordDependencies(tx, items.map(i => ({ id: i.id, entityId: base!.id })));
    });
    assert.ok((await itemParents()).every(l => l.targetRecordId === parents[1]!.id));
    // Exercise the actual merge handler using isolated fixture IDs only.
    const mergeRoute = (recordsRouter as unknown as { stack: { route?: { path: string; stack: { handle: Function }[] } }[] }).stack
      .find(layer => layer.route?.path === "/records/merge")!.route!;
    let response: unknown;
    let status = 200;
    const mergeReq = {
      ...req, body: { entityId: parent!.id, targetRecordId: parents[0]!.id, sourceRecordIds: [parents[1]!.id] },
      log: { error() {}, warn() {}, info() {} },
    };
    const mergeRes = { status(code: number) { status = code; return this; }, json(value: unknown) { response = value; } };
    await db.insert(entityFieldsTable).values([
      { entityId: base!.id, fieldKey: "client" }, { entityId: parent!.id, fieldKey: "client" },
    ]);
    await db.update(entityFieldsTable).set({ dependencyConfigJson: { dependsOnFieldKey: "client", relatedFilterFieldKey: "client" } })
      .where(and(eq(entityFieldsTable.entityId, base!.id), eq(entityFieldsTable.fieldKey, "parent")));
    // All fixture base records point to the second project after the simulated merge.
    await db.update(entityRecordsTable).set({ valuesJson: { client: "A" } }).where(eq(entityRecordsTable.entityId, base!.id));
    await db.update(entityRecordsTable).set({ valuesJson: { client: "B" } }).where(eq(entityRecordsTable.id, parents[0]!.id));
    await db.update(entityRecordsTable).set({ valuesJson: { client: "A" } }).where(eq(entityRecordsTable.id, parents[1]!.id));
    await mergeRoute.stack.at(-1)!.handle(mergeReq, mergeRes);
    assert.equal(status, 400, "Conflicting customer dependency must roll back the merge");
    assert.equal((await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, parents[1]!.id))).length, 1);
    assert.ok((await itemParents()).every(l => l.targetRecordId === parents[1]!.id));
    await db.update(entityRecordsTable).set({ valuesJson: { client: "A" } }).where(eq(entityRecordsTable.id, parents[0]!.id));
    status = 200;
    await mergeRoute.stack.at(-1)!.handle(mergeReq, mergeRes);
    assert.equal(status, 200, JSON.stringify(response));
    assert.equal((await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, parents[1]!.id))).length, 0);
    assert.ok((await itemParents()).every(l => l.targetRecordId === parents[0]!.id), "Merge moves items with their order");
    assert.equal((await db.select().from(recordLinksTable).where(eq(recordLinksTable.relationId, orderLink!.id))).length, 2);
  } finally {
    if (entityIds.length) await db.delete(entitiesTable).where(inArray(entitiesTable.id, entityIds));
    await pool.end();
  }
});
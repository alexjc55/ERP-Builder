import { entityFieldsTable, recordLinksTable, relationsTable } from "@workspace/db";
import { and, asc, eq, inArray } from "drizzle-orm";
import { selectionDirection } from "./relation-selection-policy";
import { assertSelectionDependencies, RelationSelectionError, type SelectionTx } from "./relation-selection-integrity";
import { relationLinkLockViolation } from "./relation-lock";

export type ReparentChange = {
  entityId: number;
  recordId: number;
  relationId: number;
  direction: "source" | "target";
  selectedIds: number[];
  previousIds: number[];
};

/** Lock the dependency-connected relation set BEFORE any record lock. This
 * includes the third edge of project/order/item triangles, not just the
 * relations incident to the edited entity. Unrelated entities stay unlocked. */
export async function lockSelectionRelations(tx: SelectionTx, entityId: number) {
  const relations = await tx.select().from(relationsTable);
  const fields = await tx.select().from(entityFieldsTable).where(eq(entityFieldsTable.isActive, true));
  const ids = new Set(relations.filter(r => r.sourceEntityId === entityId || r.targetEntityId === entityId).map(r => r.id));
  const groups: number[][] = [];
  for (const child of fields) {
    const dep = child.dependencyConfigJson;
    const cr = relations.find(r => r.id === child.relationConfigJson?.relationId);
    const cd = cr && selectionDirection(cr, child.entityId, child.relationConfigJson);
    if (child.fieldType !== "relation" || !dep?.dependsOnFieldKey || !cr || !cd) continue;
    const parent = fields.find(f => f.entityId === child.entityId && f.fieldKey === dep.dependsOnFieldKey);
    const filter = fields.find(f => f.entityId === (cd === "source" ? cr.targetEntityId : cr.sourceEntityId) && f.fieldKey === dep.relatedFilterFieldKey);
    groups.push([cr.id, parent?.relationConfigJson?.relationId, filter?.relationConfigJson?.relationId].filter((id): id is number => id != null));
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const group of groups) if (group.some(id => ids.has(id))) {
      for (const id of group) if (!ids.has(id)) { ids.add(id); grew = true; }
    }
  }
  if (!ids.size) return [];
  return tx.select().from(relationsTable).where(inArray(relationsTable.id, [...ids])).orderBy(asc(relationsTable.id)).for("update");
}

async function selected(tx: SelectionTx, relationId: number, direction: "source" | "target", recordId: number) {
  const rows = await tx.select({ id: direction === "source" ? recordLinksTable.targetRecordId : recordLinksTable.sourceRecordId })
    .from(recordLinksTable).where(and(eq(recordLinksTable.relationId, relationId),
      eq(direction === "source" ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId, recordId)));
  return rows.map(r => r.id);
}

/** A single selected order owns its items' project. Propagate that parent
 * replacement, retaining the order links. A multiple selection is NOT an
 * ownership relation: do not move unrelated members or silently discard them. */
export async function planDependentReparent(tx: SelectionTx, root: Omit<ReparentChange, "previousIds">): Promise<ReparentChange[]> {
  const fields = await tx.select().from(entityFieldsTable).where(eq(entityFieldsTable.isActive, true));
  const relations = await tx.select().from(relationsTable);
  const queue: ReparentChange[] = [{ ...root, previousIds: await selected(tx, root.relationId, root.direction, root.recordId) }];
  const plans = new Map<string, ReparentChange>();
  const key = (c: ReparentChange) => `${c.recordId}:${c.relationId}`;
  plans.set(key(queue[0]!), queue[0]!);
  for (let index = 0; index < queue.length; index++) {
    const change = queue[index]!;
    if (change.previousIds.length === change.selectedIds.length && change.previousIds.every(id => change.selectedIds.includes(id))) continue;
    const changedKeys = new Set(fields.filter(f => f.entityId === change.entityId && f.fieldType === "relation" && f.relationConfigJson?.relationId === change.relationId).map(f => f.fieldKey));
    for (const child of fields.filter(f => f.fieldType === "relation" && changedKeys.has(f.dependencyConfigJson?.relatedFilterFieldKey ?? ""))) {
      const relation = relations.find(r => r.id === child.relationConfigJson?.relationId);
      const direction = relation && selectionDirection(relation, child.entityId, child.relationConfigJson);
      if (!relation || !direction || (direction === "source" ? relation.targetEntityId : relation.sourceEntityId) !== change.entityId) continue;
      const parent = fields.find(f => f.entityId === child.entityId && f.fieldKey === child.dependencyConfigJson?.dependsOnFieldKey && f.fieldType === "relation");
      const pr = relations.find(r => r.id === parent?.relationConfigJson?.relationId);
      const pd = pr && selectionDirection(pr, child.entityId, parent?.relationConfigJson);
      if (!parent || !pr || !pd) continue;
      const bases = await tx.select({ id: direction === "source" ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId })
        .from(recordLinksTable).where(and(eq(recordLinksTable.relationId, relation.id),
          eq(direction === "source" ? recordLinksTable.targetRecordId : recordLinksTable.sourceRecordId, change.recordId)));
      for (const base of bases) {
        const previousIds = await selected(tx, pr.id, pd, base.id);
        if (previousIds.length === change.selectedIds.length && previousIds.every(id => change.selectedIds.includes(id))) continue;
        if (change.selectedIds.length !== 1) throw new RelationSelectionError("Нельзя очистить родительское поле: с записью связаны зависимые записи. Выберите новое значение вместо очистки.");
        if (child.relationConfigJson?.selectionMode === "multiple") {
          throw new RelationSelectionError("Перенос затрагивает сохранённый список зависимых записей. Сначала измените состав этого списка.");
        }
        const next: ReparentChange = { entityId: child.entityId, recordId: base.id, relationId: pr.id, direction: pd, previousIds, selectedIds: [...change.selectedIds] };
        const existing = plans.get(key(next));
        if (existing) {
          if (existing.selectedIds.length !== next.selectedIds.length || existing.selectedIds.some(id => !next.selectedIds.includes(id))) {
            throw new RelationSelectionError("Зависимые связи требуют разных родительских значений. Перенос отменён.");
          }
          continue;
        }
        plans.set(key(next), next);
        queue.push(next);
      }
    }
  }
  return queue.slice(1);
}

export const reparentRecordIds = (changes: ReparentChange[]) =>
  [...new Set(changes.flatMap(c => [c.recordId, ...c.previousIds, ...c.selectedIds]))];

export async function applyDependentReparent(
  tx: SelectionTx, changes: ReparentChange[],
  authorize?: (tx: SelectionTx, change: ReparentChange) => Promise<void>,
) {
  for (const change of changes) {
    // No implicit privilege escalation for callers that have not provided a
    // record/field authorization boundary.
    if (!authorize) throw new RelationSelectionError("Недостаточно прав для переноса зависимых записей.", 403);
    await authorize(tx, change);
    const violation = await relationLinkLockViolation(tx, change.entityId, change.relationId, change.recordId, change.direction, change.selectedIds);
    if (violation) throw new RelationSelectionError(violation);
  }
  for (const change of changes) {
    const [relation] = await tx.select().from(relationsTable).where(eq(relationsTable.id, change.relationId));
    if (!relation) throw new RelationSelectionError("Связь больше не существует");
    await tx.delete(recordLinksTable).where(and(eq(recordLinksTable.relationId, change.relationId),
      eq(change.direction === "source" ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId, change.recordId)));
    await tx.insert(recordLinksTable).values(change.selectedIds.map(id => ({
      relationId: change.relationId, relationType: relation.relationType,
      sourceRecordId: change.direction === "source" ? change.recordId : id,
      targetRecordId: change.direction === "source" ? id : change.recordId,
    })));
  }
  await validateRecordDependencies(tx, changes.map(c => ({ id: c.recordId, entityId: c.entityId })));
}

/** Validate the FINAL graph, not intermediate merge/reparent states. */
export async function validateRecordDependencies(tx: SelectionTx, records: { id: number; entityId: number }[]) {
  if (!records.length) return;
  const fields = await tx.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.isActive, true), inArray(entityFieldsTable.entityId, [...new Set(records.map(r => r.entityId))])));
  const relations = await tx.select().from(relationsTable);
  const seen = new Set<string>();
  for (const record of records) {
    for (const field of fields.filter(f => f.entityId === record.entityId && f.fieldType === "relation" && f.dependencyConfigJson?.dependsOnFieldKey)) {
      const relation = relations.find(r => r.id === field.relationConfigJson?.relationId);
      const direction = relation && selectionDirection(relation, record.entityId, field.relationConfigJson);
      if (!relation || !direction || seen.has(`${record.id}:${relation.id}`)) continue;
      seen.add(`${record.id}:${relation.id}`);
      try {
        await assertSelectionDependencies(tx, record.entityId, record.id, relation.id, await selected(tx, relation.id, direction, record.id));
      } catch (err) {
        if (!(err instanceof RelationSelectionError)) throw err;
        throw new RelationSelectionError(`Перенос отменён: зависимое поле «${(field.nameJson as { ru?: string } | null)?.ru || field.fieldKey}» не соответствует новому родителю. Проверьте клиента и связанные записи.`);
      }
    }
  }
}

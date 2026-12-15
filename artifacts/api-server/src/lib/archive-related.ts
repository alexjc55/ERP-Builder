import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, auditLogTable, entityRecordsTable as records, entityStatusesTable, recordLinksTable as links, relationsTable, type AutomationAction } from '@workspace/db';

type Rule = Extract<AutomationAction, {type:'archive_related_if_all'}>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Require explicit blockers and a single parent. A deleted blocker must never
// silently broaden an existing archive rule.
export async function archiveRuleTarget(tx: Tx, entityId:number, rule:Rule) {
  const ids = [rule.relationId, ...rule.blockingRelationIds];
  const relations = await tx.select().from(relationsTable).where(inArray(relationsTable.id,ids))
    .orderBy(asc(relationsTable.id)).for('update');
  const parent = relations.find(r=>r.id===rule.relationId);
  if (!parent || parent.sourceEntityId!==entityId || parent.targetEntityId===entityId || parent.relationType!=='many_to_one')
    throw Error('Выберите связь с одной родительской записью');
  if (ids.length < 2 || ids.length!==relations.length || relations.some(r=>r.sourceEntityId!==parent.targetEntityId && r.targetEntityId!==parent.targetEntityId))
    throw Error('Проверьте связи, запрещающие архивирование');
  const [status] = await tx.select().from(entityStatusesTable).where(and(eq(entityStatusesTable.entityId,entityId),eq(entityStatusesTable.id,rule.statusId),eq(entityStatusesTable.isActive,true))).for('share');
  if(!status) throw Error('Выберите действующий статус исходных записей');
  return parent.targetEntityId;
}

export async function archiveParentIfAll(tx:Tx,entityId:number,recordId:number,rule:Rule,userId:number|null) {
  const target = await archiveRuleTarget(tx,entityId,rule);
  const [link] = await tx.select().from(links).where(and(eq(links.relationId,rule.relationId),eq(links.sourceRecordId,recordId)));
  if(!link) return;
  const parentId=link.targetRecordId;
  const [parent] = await tx.select().from(records).where(and(eq(records.id,parentId),eq(records.entityId,target))).for('update');
  if(!parent || parent.archivedAt || parent.archiveExempt) return;
  // Recheck every sibling (including null statuses) after locking, rather than
  // trusting the triggering event, which can arrive later than another edit.
  const siblings = await tx.select({id:records.id,status:records.statusId,entity:records.entityId}).from(links)
    .innerJoin(records,eq(records.id,links.sourceRecordId))
    .where(and(eq(links.relationId,rule.relationId),eq(links.targetRecordId,parentId)))
    .orderBy(records.id).for('update');
  if(!siblings.some(s=>s.id===recordId) || siblings.some(s=>s.status!==rule.statusId || s.entity!==entityId)) return;
  for(const side of [links.sourceRecordId,links.targetRecordId]) {
    const [blocker]=await tx.select({id:links.id}).from(links).where(and(inArray(links.relationId,rule.blockingRelationIds),eq(side,parentId))).limit(1);
    if(blocker) return;
  }
  const [updated]=await tx.update(records).set({archivedAt:new Date(),updatedAt:new Date()}).where(eq(records.id,parentId)).returning();
  await tx.insert(auditLogTable).values({recordId:parentId,entityId:target,fieldKey:'__archived__',oldValue:'false',newValue:'true',userId});
  return updated;
}

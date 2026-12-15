import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, transferPoliciesTable as policies, recordTransfersTable, entityRecordsTable, entitiesTable, recordLinksTable, transferAllocationsTable } from "@workspace/db";
import { inArray, isNull } from "drizzle-orm";
import { quantityUnits, quantityString } from "../lib/transfer-quantities";
import { CreateRecordTransferBody, UpdateTransferPolicyBody } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { requireAdmin, effectiveRecordPerm, getUserRoleIds, resolveFieldAccess } from "../middlewares/permissions";
import { transferContext, transferDefinition, performTransfer, TransferError } from "../lib/record-transfers";
import { activityAccess, ActivityError } from "../lib/activity-access";
import { emitEvent, EVENT_RECORD_CREATED, EVENT_RECORD_UPDATED, EVENT_STATUS_CHANGED } from "../lib/events";
import { invalidateEntityTables } from "../lib/collaboration";
import { applyPageFieldDefaults } from "../lib/page-field-defaults";
import { MappedStatusTransitionError } from "./records";
import { RelationSelectionError } from "../lib/relation-selection-integrity";
import { transferFiles } from "../lib/transfer-files";

const router = Router();
function numericId(raw: unknown) {
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) throw new TransferError(400, "Invalid identifier");
  return value;
}
router.get("/entities/:entityId/transfer-policy", requireAuth, async (req, res) => {
  const entityId = numericId(req.params.entityId);
  const [row] = await db.select().from(policies).where(eq(policies.entityId, entityId));
  res.json(row ? { revision: row.revision, config: row.config } : { revision: 0, config: null });
});
router.put("/entities/:entityId/transfer-policy", requireAuth, requireAdmin("automations"), (_req, res) => {
  res.status(409).json({ error: "Настройте передачу через конструктор автоматизаций" });
});
router.get("/records/:id/transfer-preview", requireAuth, async (req, res) => {
  const recordId = numericId(req.params.id);
  const context = await transferContext(req, recordId, req.query.pageId == null ? undefined : numericId(req.query.pageId));
  const receipts = await db.select().from(recordTransfersTable).where(eq(recordTransfersTable.sourceRecordId, recordId));
  // Use actual business-number fields, never substitute internal record IDs.
  const roles = await getUserRoleIds(req);
  async function visibleNumber(access: NonNullable<Awaited<ReturnType<typeof activityAccess>>>, key?: string) {
    const field = key ? access.fields.find(f => f.fieldKey === key)
      : access.fields.find(f => f.fieldType === "auto_number");
    if (!field) return null;
    const rp = await effectiveRecordPerm(req, access.perms, access.entity.id, access.pageId ?? undefined);
    if (resolveFieldAccess(field, access.perms, roles, access.entity.id, rp, access.pageId ?? undefined) === "hidden") return null;
    const value = (access.record.valuesJson as Record<string, unknown>)[field.fieldKey];
    return typeof value === "string" || typeof value === "number" ? String(value) : null;
  }
  // When positions stay on the source record, its business number is the label
  // the created positions show for their parent link.
  const parentKey = context.definition.itemFields
    .find(f => f.fieldKey === context.config.targetParentFieldKey)?.relationConfigJson?.relatedFieldKey;
  const ownKey = context.config.targetIsSource ? parentKey : undefined;
  const numberMapping = Object.entries(context.config.headerMappings).find(([,src]) =>
    context.definition.sourceFields.some(f => f.fieldKey===src && f.fieldType==="auto_number"));
  const sourceNumber = await visibleNumber(context.access, ownKey ?? undefined);
  const transfers = [];
  for (const receipt of receipts) {
    const target = await activityAccess(req, context.config.targetEntityId, receipt.targetRecordId);
    if (target) transfers.push({ id: receipt.id, targetRecordId: target.record.id,
      targetNumber: await visibleNumber(target, context.config.targetNumberFieldKey ?? ownKey ?? numberMapping?.[0]),
      targetEntityId: target.entity.id, createdAt: receipt.createdAt.toISOString() });
  }
  const fileChoices=(await transferFiles(req,recordId,context.config,db,false,context.access.pageId??undefined)).map(g=>({...g,choices:g.choices.map(({key,name})=>({key,name}))}));
  res.json({ recordId, sourceNumber, version: context.record.version, policyRevision: context.policy.revision, lines: context.lines, transfers, fileChoices });
});
// Read-only progress for the record card: how much of each position was already
// transferred and what remains. Needs only read access; every position and
// quantity is re-checked against the record and field boundary of the reader.
router.get("/records/:id/transfer-progress", requireAuth, async (req, res) => {
  const recordId = numericId(req.params.id);
  const empty = { lineRelationFieldKey: null, quantityFieldKey: null, lines: [], transfers: [] };
  const [record] = await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId));
  if (!record) { res.status(404).json({ error: "Record not found" }); return; }
  const access = await activityAccess(req, record.entityId, recordId);
  if (!access) { res.status(404).json({ error: "Record not found" }); return; }
  const [policy] = await db.select().from(policies).where(eq(policies.entityId, record.entityId));
  const config = policy?.config as Parameters<typeof transferDefinition>[1] | undefined;
  // Whole-only transfers have no transferred/remaining split to show.
  if (!config?.enabled || config.wholeTransfer) { res.json(empty); return; }
  let definition: Awaited<ReturnType<typeof transferDefinition>>;
  try { definition = await transferDefinition(record.entityId, config); }
  catch (error) { if (error instanceof TransferError) { res.json(empty); return; } throw error; }
  const roles = await getUserRoleIds(req);
  const visible = async (a: NonNullable<Awaited<ReturnType<typeof activityAccess>>>, key: string) => {
    const field = a.fields.find(f => f.fieldKey === key);
    if (!field) return false;
    const rp = await effectiveRecordPerm(req, a.perms, a.entity.id, a.pageId ?? undefined);
    return resolveFieldAccess(field, a.perms, roles, a.entity.id, rp, a.pageId ?? undefined) !== "hidden";
  };
  if (!await visible(access, config.lineRelationFieldKey)) { res.json(empty); return; }
  const links = await db.select().from(recordLinksTable).where(and(
    eq(recordLinksTable.relationId, definition.relation.id),
    eq(definition.sourceSide ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId, recordId)));
  const ids = links.map(l => definition.sourceSide ? l.targetRecordId : l.sourceRecordId).slice(0, 500);
  const rows = ids.length ? await db.select().from(entityRecordsTable).where(and(
    eq(entityRecordsTable.entityId, definition.lineEntityId), inArray(entityRecordsTable.id, ids), isNull(entityRecordsTable.archivedAt))) : [];
  const sums = ids.length ? await db.select({ id: transferAllocationsTable.sourceLineId, quantity: sql<string>`sum(${transferAllocationsTable.quantity})` })
    .from(transferAllocationsTable).where(inArray(transferAllocationsTable.sourceLineId, ids)).groupBy(transferAllocationsTable.sourceLineId) : [];
  const allocated = new Map(sums.map(r => [r.id, r.quantity]));
  const lines = [];
  for (const row of rows) {
    const lineAccess = await activityAccess(req, row.entityId, row.id);
    if (!lineAccess || !await visible(lineAccess, config.quantityFieldKey)) continue;
    let total: bigint, used: bigint;
    try {
      total = quantityUnits((row.valuesJson as Record<string, unknown>)[config.quantityFieldKey] ?? 0);
      used = quantityUnits(allocated.get(row.id) ?? "0");
    } catch { continue; }
    const remaining = total > used ? total - used : 0n;
    lines.push({ id: row.id, quantity: Number(quantityString(total)), allocated: Number(quantityString(used)), remaining: Number(quantityString(remaining)) });
  }
  const receipts = await db.select().from(recordTransfersTable).where(eq(recordTransfersTable.sourceRecordId, recordId));
  const transfers = [];
  for (const receipt of receipts) {
    const target = await activityAccess(req, config.targetEntityId, receipt.targetRecordId);
    if (!target) continue;
    const key = config.targetNumberFieldKey ?? target.fields.find(f => f.fieldType === "auto_number")?.fieldKey;
    const value = key && await visible(target, key) ? (target.record.valuesJson as Record<string, unknown>)[key] : null;
    transfers.push({ id: receipt.id, targetRecordId: target.record.id, targetEntityId: target.entity.id,
      targetNumber: typeof value === "string" || typeof value === "number" ? String(value) : null, createdAt: receipt.createdAt.toISOString() });
  }
  res.json({ lineRelationFieldKey: config.lineRelationFieldKey, quantityFieldKey: config.quantityFieldKey, lines, transfers });
});
router.post("/records/:id/transfers", requireAuth, async (req, res) => {
  const body = CreateRecordTransferBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const result = await performTransfer(req, numericId(req.params.id), body.data);
  if (!result.replay) {
    for (const line of result.changedLines ?? []) {
      await emitEvent({ eventName: EVENT_STATUS_CHANGED, entityId: line.entityId, recordId: line.id,
        payload: { actorUserId: req.user!.userId, from: line.from, to: line.to, transferId: result.transferId } }, req.log);
      await invalidateEntityTables(line.entityId);
    }
    // Link-complete records are committed before automation/document generation.
    for (const record of result.created) {
      await applyPageFieldDefaults(record.entityId, record.id, req.log);
      await emitEvent({ eventName: EVENT_RECORD_CREATED, entityId: record.entityId, recordId: record.id,
        payload: { actorUserId: req.user!.userId, statusId: record.statusId, transferId: result.transferId } }, req.log);
    }
    await emitEvent({ eventName: result.previousStatusId === result.source.statusId ? EVENT_RECORD_UPDATED : EVENT_STATUS_CHANGED,
      entityId: result.source.entityId, recordId: result.source.id,
      payload: { actorUserId: req.user!.userId, from: result.previousStatusId, to: result.source.statusId, transferId: result.transferId, restoreStatusOnly: body.data.restoreStatusOnly === true } }, req.log);
    for (const entityId of new Set([result.source.entityId, ...result.created.map(r => r.entityId)])) await invalidateEntityTables(entityId);
  }
  res.json({ transferId: result.transferId, targetRecordId: result.targetRecordId, targetEntityId: result.targetEntityId, partial: result.partial });
});
router.use((error: unknown, _req: any, res: any, next: any) => {
  if (error instanceof TransferError || error instanceof MappedStatusTransitionError || error instanceof RelationSelectionError || error instanceof ActivityError) {
    res.status(error.status).json({ error: error.message }); return;
  }
  next(error);
});
export default router;

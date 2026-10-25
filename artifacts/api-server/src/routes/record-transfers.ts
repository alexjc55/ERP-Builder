import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, transferPoliciesTable as policies, recordTransfersTable, entityRecordsTable, entitiesTable } from "@workspace/db";
import { CreateRecordTransferBody, UpdateTransferPolicyBody } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { requireAdmin } from "../middlewares/permissions";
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
router.put("/entities/:entityId/transfer-policy", requireAuth, requireAdmin("entities"), async (req, res) => {
  const entityId = numericId(req.params.entityId);
  const body = UpdateTransferPolicyBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const saved = await db.transaction(async tx => {
    const [entity] = await tx.select().from(entitiesTable).where(eq(entitiesTable.id, entityId)).for("update");
    if (!entity) throw new TransferError(404, "Entity not found");
    const [old] = await tx.select().from(policies).where(eq(policies.entityId, entityId)).for("update");
    if ((old?.revision ?? 0) !== body.data.revision) throw new TransferError(409, "Settings changed; reload");
    const config = body.data.config;
    if (!config) {
      if (old) {
        await tx.update(policies).set({ revision: old.revision + 1, config: { ...(old.config as object), enabled: false } }).where(eq(policies.entityId, entityId));
        return { revision: old.revision + 1, config: { ...(old.config as object), enabled: false } };
      }
      return { revision: 0, config: null };
    }
    await transferDefinition(entityId, config, tx);
    if (old) {
      const [used] = await tx.select({ id: recordTransfersTable.id }).from(recordTransfersTable)
        .innerJoin(entityRecordsTable, eq(entityRecordsTable.id, recordTransfersTable.sourceRecordId))
        .where(eq(entityRecordsTable.entityId, entityId)).limit(1);
      const previous = old.config as Record<string, unknown>;
      if (used && ["lineRelationFieldKey", "quantityFieldKey", "targetEntityId", "targetLineEntityId", "targetParentFieldKey", "targetQuantityFieldKey",
        "intermediateEntityId", "intermediateSourceFieldKey", "intermediateNumberFieldKey", "targetNumberFieldKey"]
        .some(k => previous[k] !== (config as unknown as Record<string, unknown>)[k])) {
        throw new TransferError(409, "Cannot change quantity accounting or target entities after transfers exist");
      }
    }
    const value = { entityId, revision: body.data.revision + 1, config };
    const [row] = await tx.insert(policies).values(value).onConflictDoUpdate({ target: policies.entityId, set: value }).returning();
    return row;
  });
  res.json({ revision: saved.revision, config: saved.config });
});
router.get("/records/:id/transfer-preview", requireAuth, async (req, res) => {
  const recordId = numericId(req.params.id);
  const context = await transferContext(req, recordId, req.query.pageId == null ? undefined : numericId(req.query.pageId));
  const receipts = await db.select().from(recordTransfersTable).where(eq(recordTransfersTable.sourceRecordId, recordId));
  const transfers = [];
  for (const receipt of receipts) {
    const target = await activityAccess(req, context.config.targetEntityId, receipt.targetRecordId);
    if (target) transfers.push({ id: receipt.id, targetRecordId: target.record.id,
      targetEntityId: target.entity.id, createdAt: receipt.createdAt.toISOString() });
  }
  const fileChoices=(await transferFiles(req,recordId,context.config,db,false,context.access.pageId??undefined)).map(g=>({...g,choices:g.choices.map(({key,name})=>({key,name}))}));
  res.json({ recordId, version: context.record.version, policyRevision: context.policy.revision, lines: context.lines, transfers, fileChoices });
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

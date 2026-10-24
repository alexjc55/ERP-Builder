import { selectedProjectFiles } from "./project-documents";
import type { Request } from "express";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db, entitiesTable, entityFieldsTable, entityRecordsTable, entityStatusesTable, entityTransitionsTable,
  recordLinksTable, relationsTable, transferPoliciesTable, recordTransfersTable, transferAllocationsTable,
  auditLogTable, type EntityField,
} from "@workspace/db";
import type { ApiTypes } from "@workspace/api-zod";
type TransferConfig = ApiTypes.TransferConfig;
import { activityAccess } from "./activity-access";
import { canRecord, effectiveRecordPerm, effectiveStatusVisibility, getUserRoleIds, resolveFieldAccess } from "../middlewares/permissions";
import {
  loadActiveFields, validateValues, validateUserRefs, checkDependentValues, checkValidationRules,
  checkUniqueKeys, UNIQUE_KEY_LOCK_NS, defaultStatusId, applyMappedStatusTransition,
} from "../routes/records";
import { createRecordRelationSelections } from "./record-relation-selections";
import { isGoogleDriveModuleEnabled } from "./googleDrive";
import { lockAndValidateGdriveFileReferences } from "./gdrive-file-reference-lock";
import { isManualStatusEditDisabled } from "./status-manual-edit";
import { pageStatusChangeAllowed } from "./page-status-scope";
import { quantityUnits, quantityString, allocateQuantities } from "./transfer-quantities";
import { mappedStatusForChangedValues } from "./selectOptions";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;
export class TransferError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function fail(status: number, message: string): never { throw new TransferError(status, message); }

export async function transferDefinition(entityId: number, config: TransferConfig, reader: Reader = db) {
  const ids = [entityId, config.targetEntityId, config.targetLineEntityId];
  if (new Set(ids).size !== 3) fail(422, "Source, order and target positions must be different entities");
  const entities = await reader.select().from(entitiesTable).where(inArray(entitiesTable.id, ids));
  if (entities.length !== 3 || entities.some(e => !e.isActive)) fail(422, "Choose active entities");
  const sourceFields = await loadActiveFields(entityId, reader);
  const relationField = sourceFields.find(f => f.fieldKey === config.lineRelationFieldKey && f.fieldType === "relation");
  if (!relationField?.relationConfigJson?.relationId) fail(422, "Select a relation field for source positions");
  const [relation] = await reader.select().from(relationsTable).where(eq(relationsTable.id, relationField!.relationConfigJson!.relationId!));
  if (!relation || ![relation.sourceEntityId, relation.targetEntityId].includes(entityId)) fail(422, "Invalid positions relation");
  const sourceSide = relation.sourceEntityId === entityId;
  const lineEntityId = sourceSide ? relation.targetEntityId : relation.sourceEntityId;
  if ([entityId, config.targetEntityId, config.targetLineEntityId].includes(lineEntityId)) fail(422, "Source positions must use a separate entity");
  const lineFields = await loadActiveFields(lineEntityId, reader);
  const headerFields = await loadActiveFields(config.targetEntityId, reader);
  const itemFields = await loadActiveFields(config.targetLineEntityId, reader);
  const quantityField = lineFields.find(f => f.fieldKey === config.quantityFieldKey && f.fieldType === "number");
  const labelField = lineFields.find(f => f.fieldKey === config.labelFieldKey && ["text", "textarea"].includes(f.fieldType));
  if (!quantityField || !labelField) fail(422, "Source label must be text and quantity must be numeric");
  if (!itemFields.some(f => f.fieldKey === config.targetQuantityFieldKey && f.fieldType === "number")) fail(422, "Target quantity must be numeric");
  const parentField = itemFields.find(f => f.fieldKey === config.targetParentFieldKey && f.fieldType === "relation");
  if (!parentField?.relationConfigJson?.relationId) fail(422, "Choose the item-to-order relation");
  const [parentRelation] = await reader.select().from(relationsTable).where(eq(relationsTable.id, parentField!.relationConfigJson!.relationId!));
  if (!parentRelation || ![parentRelation.sourceEntityId, parentRelation.targetEntityId].includes(config.targetEntityId)
      || ![parentRelation.sourceEntityId, parentRelation.targetEntityId].includes(config.targetLineEntityId)) fail(422, "Target item relation must point to the order entity");
  for (const [mapping, fromFields, toFields] of [
    [config.headerMappings, sourceFields, headerFields],
    [config.lineMappings, lineFields, itemFields],
  ] as const) {
    if (Object.keys(mapping).length > 100) fail(422, "Too many mappings");
    for (const [toKey, fromKey] of Object.entries(mapping)) {
      const from = fromFields.find(f => f.fieldKey === fromKey);
      const to = toFields.find(f => f.fieldKey === toKey);
      if (to?.fieldType === "auto_number") continue;
      if (!from || !to || (from.fieldType !== to.fieldType && !(from.fieldType === "auto_number" && ["text", "textarea"].includes(to.fieldType))) ||
          ["formula", "function", "lookup", "created_at", "latest_activity"].includes(from.fieldType)) {
        fail(422, `Incompatible mapping: ${fromKey} → ${toKey}`);
      }
    }
  }
  if (config.targetQuantityFieldKey in config.lineMappings || config.targetParentFieldKey in config.lineMappings)
    fail(422, "Quantity and parent relation are assigned by the transfer operation");
  if (config.transferStatusId === config.partialStatusId) fail(422, "Partial and full statuses must differ");
  const statuses = await reader.select().from(entityStatusesTable).where(and(
    eq(entityStatusesTable.entityId, entityId),
    inArray(entityStatusesTable.id, [config.transferStatusId, config.partialStatusId]),
  ));
  if (statuses.length !== 2 || statuses.some(s => s.isArchiveTrigger)) fail(422, "Choose two non-archiving source statuses");
  return { sourceFields, lineFields, headerFields, itemFields, relationField: relationField!, relation, sourceSide, lineEntityId };
}

async function checkFieldAccess(req: Request, context: NonNullable<Awaited<ReturnType<typeof activityAccess>>>,
  fields: EntityField[], keys: string[]) {
  const roles = await getUserRoleIds(req);
  const rp = await effectiveRecordPerm(req, context.perms, context.entity.id, context.pageId ?? undefined);
  for (const key of keys) {
    const field = fields.find(f => f.fieldKey === key);
    if (!field || resolveFieldAccess(field, context.perms, roles, context.entity.id, rp, context.pageId ?? undefined) === "hidden")
      fail(403, "A field required for this operation is unavailable");
  }
}

export async function transferContext(req: Request, recordId: number, pageId?: number, tx?: Tx) {
  const reader = tx ?? db;
  let [record] = await reader.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId));
  if (!record) fail(404, "Record not found");
  const policyQuery = reader.select().from(transferPoliciesTable).where(eq(transferPoliciesTable.entityId, record.entityId));
  const [policy] = tx ? await policyQuery.for("share") : await policyQuery;
  const config = policy?.config as TransferConfig | undefined;
  if (!policy || !config?.enabled) fail(422, "Transfer is not configured");
  const definition = await transferDefinition(record.entityId, config, reader);
  // Link mutations lock relation first. Keep the same order.
  if (tx) {
    await tx.select().from(relationsTable).where(eq(relationsTable.id, definition.relation.id)).for("update");
    [record] = await tx.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId)).for("update");
  }
  const access = await activityAccess(req, record.entityId, recordId, pageId, reader);
  if (!access || !access.canWrite) fail(403, "No permission to transfer this record");
  await checkFieldAccess(req, access!, definition.sourceFields, [config.lineRelationFieldKey, ...Object.values(config.headerMappings)]);
  const links = await reader.select().from(recordLinksTable).where(and(
    eq(recordLinksTable.relationId, definition.relation.id),
    eq(definition.sourceSide ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId, recordId),
  ));
  const ids = links.map(l => definition.sourceSide ? l.targetRecordId : l.sourceRecordId);
  if (ids.length > 200) fail(422, "This operation supports up to 200 positions");
  const query = reader.select().from(entityRecordsTable).where(and(
    eq(entityRecordsTable.entityId, definition.lineEntityId), inArray(entityRecordsTable.id, ids.length ? ids : [-1]),
    isNull(entityRecordsTable.archivedAt),
  )).orderBy(asc(entityRecordsTable.id));
  const records = tx ? await query.for("update") : await query;
  for (const line of records) {
    const lineAccess = await activityAccess(req, line.entityId, line.id, undefined, reader);
    if (!lineAccess) fail(403, "Some positions are unavailable");
    await checkFieldAccess(req, lineAccess!, definition.lineFields, [config.labelFieldKey, config.quantityFieldKey, ...Object.values(config.lineMappings)]);
  }
  const allocations = ids.length ? await reader.select({
    id: transferAllocationsTable.sourceLineId, quantity: sql<string>`sum(${transferAllocationsTable.quantity})`,
  }).from(transferAllocationsTable).where(inArray(transferAllocationsTable.sourceLineId, ids))
    .groupBy(transferAllocationsTable.sourceLineId) : [];
  const allocated = new Map(allocations.map(a => [a.id, a.quantity]));
  const lines = records.map(row => {
    const values = row.valuesJson as Record<string, unknown>;
    const total = quantityUnits(values[config.quantityFieldKey] ?? 0);
    const used = quantityUnits(allocated.get(row.id) ?? "0");
    if (used > total) fail(409, "Position quantity is smaller than the allocated quantity");
    return { id: row.id, label: String(values[config.labelFieldKey] ?? `#${row.id}`),
      quantity: Number(quantityString(total)), allocated: Number(quantityString(used)), remaining: Number(quantityString(total - used)) };
  });
  return { record, policy: policy!, config, definition, access: access!, records, lines };
}

async function mappedInput(tx: Tx, req: Request, source: typeof entityRecordsTable.$inferSelect,
  sourceFields: EntityField[], mapping: Record<string, string>) {
  const values: Record<string, unknown> = {};
  const selections: { fieldKey: string; linkedRecordIds: number[] }[] = [];
  for (const [to, from] of Object.entries(mapping)) {
    const field = sourceFields.find(f => f.fieldKey === from)!;
    if (field.fieldType !== "relation") {
      const value = (source.valuesJson as Record<string, unknown>)[from];
      if (value !== undefined) values[to] = value;
      continue;
    }
    const [relation] = await tx.select().from(relationsTable).where(eq(relationsTable.id, field.relationConfigJson!.relationId!));
    if (!relation) fail(422, "Mapped relation no longer exists");
    const sourceSide = relation.sourceEntityId === source.entityId;
    const links = await tx.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId, relation.id),
      eq(sourceSide ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId, source.id)));
    selections.push({ fieldKey: to, linkedRecordIds: links.map(l => sourceSide ? l.targetRecordId : l.sourceRecordId) });
  }
  return { values, selections };
}

async function createTarget(tx: Tx, req: Request, entityId: number, fields: EntityField[],
  input: Awaited<ReturnType<typeof mappedInput>>, perms: Awaited<ReturnType<typeof transferContext>>["access"]["perms"], drive: boolean) {
  if (!canRecord(perms, entityId, "create")) fail(403, "No permission to create the target record");
  const roles = await getUserRoleIds(req);
  const rp = await effectiveRecordPerm(req, perms, entityId);
  for (const key of [...Object.keys(input.values), ...input.selections.map(s => s.fieldKey)]) {
    const field = fields.find(f => f.fieldKey === key);
    if (!field || resolveFieldAccess(field, perms, roles, entityId, rp) !== "edit")
      fail(403, `Target field is not editable: ${key}`);
  }
  const validated = validateValues(fields, input.values, drive);
  if ("error" in validated) fail(422, validated.error);
  const values = (validated as { values: Record<string, unknown> }).values;
  const userError = await validateUserRefs(fields, values, tx);
  const depError = await checkDependentValues(entityId, fields, values, undefined, tx);
  const rulesError = checkValidationRules(fields, values);
  if (userError || depError || rulesError) fail(422, userError || depError || rulesError!);
  await lockAndValidateGdriveFileReferences(tx, {}, values);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${UNIQUE_KEY_LOCK_NS}, ${entityId})`);
  const duplicate = await checkUniqueKeys(tx, entityId, fields.filter(f => f.isKey), values);
  if (duplicate) fail(409, duplicate);
  const mapped = mappedStatusForChangedValues(fields, undefined, values);
  if ("error" in mapped) fail(422, mapped.error);
  const statusId = ("statusId" in mapped ? mapped.statusId : undefined) ?? await defaultStatusId(entityId);
  if (statusId != null) {
    const [valid] = await tx.select().from(entityStatusesTable).where(and(eq(entityStatusesTable.id, statusId), eq(entityStatusesTable.entityId, entityId)));
    if (!valid) fail(422, "Invalid target status");
    if (effectiveStatusVisibility(perms, entityId).hiddenRowStatusIds.includes(statusId)) fail(403, "Target default status is inaccessible");
  }
  const [created] = await tx.insert(entityRecordsTable).values({ entityId, valuesJson: values, statusId, statusChangedAt: new Date() }).returning();
  await createRecordRelationSelections(tx, req, entityId, created.id, input.selections);
  const readable = await activityAccess(req, entityId, created.id, undefined, tx);
  if (!readable) fail(403, "Created record would be outside your record scope");
  await tx.insert(auditLogTable).values({ entityId, recordId: created.id, fieldKey: "__created__", oldValue: null, newValue: "transfer", userId: req.user!.userId });
  return created;
}

export async function performTransfer(req: Request, recordId: number, body: {
  requestKey: string; expectedVersion: number; policyRevision: number; pageId?: number;
  documentSelections?: Record<string, number>;
  lines: { id: number; quantity: number }[];
}) {
  const drive = await isGoogleDriveModuleEnabled();
  return db.transaction(async tx => {
    // Retries with the same key are serialized before looking up the receipt.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${body.requestKey}, 0))`);
    const [prior] = await tx.select().from(recordTransfersTable).where(eq(recordTransfersTable.requestKey, body.requestKey));
    if (prior && JSON.stringify(Object.entries(prior.documentSelections).sort()) !== JSON.stringify(Object.entries(body.documentSelections ?? {}).sort()))
      fail(409, "Request key was already used with different document selections");
    const context = await transferContext(req, recordId, body.pageId, tx);
    const { record, policy, config, definition, access } = context;
    if (prior) {
      if (prior.sourceRecordId !== recordId || prior.actorId !== req.user!.userId) fail(409, "Request key belongs to another operation");
      const target = await activityAccess(req, config.targetEntityId, prior.targetRecordId, undefined, tx);
      if (!target) fail(403, "Target record is unavailable");
      const previous = await tx.select().from(transferAllocationsTable).where(eq(transferAllocationsTable.transferId, prior.id));
      if (previous.length !== body.lines.length || previous.some(p => !body.lines.some(l => l.id === p.sourceLineId && quantityUnits(l.quantity) === quantityUnits(p.quantity))))
        fail(409, "Request key was already used with different quantities");
      return { transferId: prior.id, targetRecordId: prior.targetRecordId, targetEntityId: config.targetEntityId,
        partial: context.lines.some(l => l.remaining > 0), created: [], previousStatusId: record.statusId, source: record, replay: true };
    }
    if (record.version !== body.expectedVersion || policy.revision !== body.policyRevision) fail(409, "Record or settings changed; reload before transferring");
    if (isManualStatusEditDisabled(access.entity.statusManualEditPolicy, access.entity.statusManualEditUserIds, req.user!.userId))
      fail(403, "Manual status changes are disabled");
    let allocation: ReturnType<typeof allocateQuantities>;
    try { allocation = allocateQuantities(context.lines.map(l => ({ id: l.id, total: l.quantity, allocated: l.allocated })), body.lines); }
    catch (e) { fail(422, (e as Error).message); }
    const targetStatusId = allocation!.partial ? config.partialStatusId : config.transferStatusId;
    if (effectiveStatusVisibility(access.perms, record.entityId).hiddenStatusIds.includes(targetStatusId)
      || !await pageStatusChangeAllowed(record.entityId, body.pageId, targetStatusId)) fail(403, "Target status is unavailable");
    // Authorize the requested production transition even when outcome is partial.
    const roles = await getUserRoleIds(req);
    const transitions = await tx.select().from(entityTransitionsTable).where(eq(entityTransitionsTable.entityId, record.entityId));
    if (!access.perms.superAdmin && transitions.length && record.statusId != null) {
      for (const status of new Set([config.transferStatusId, targetStatusId])) {
        const edge = transitions.find(t => t.fromStatusId === record.statusId && t.toStatusId === status)
          ?? transitions.find(t => t.fromStatusId === null && t.toStatusId === status);
        const allowedRoles = (edge?.allowedRoleIds ?? []) as number[];
        if (!edge || (allowedRoles.length > 0 && !allowedRoles.some(role => roles.includes(role))))
          fail(403, "This workflow transition is not permitted");
        const sourceValues = record.valuesJson as Record<string, unknown>;
        for (const key of (edge.requiredFieldKeys ?? []) as string[]) {
          const value = sourceValues[key];
          if (value == null || value === "" || (Array.isArray(value) && !value.length))
            fail(422, `Required before transfer: ${key}`);
        }
      }
    }
    const orderInput = await mappedInput(tx, req, record, definition.sourceFields,
      Object.fromEntries(Object.entries(config.headerMappings).filter(([key]) => definition.headerFields.find(f => f.fieldKey === key)?.fieldType !== "auto_number")));
    const selectedFiles = await selectedProjectFiles(req, record.id, body.documentSelections, tx);
    for (const [key, file] of Object.entries(selectedFiles)) {
      if (!definition.headerFields.some(f => f.fieldKey === key && f.fieldType === "file"))
        fail(422, "Document destination must be an active file field");
      orderInput.values[key] = file;
    }
    const order = await createTarget(tx, req, config.targetEntityId, definition.headerFields, orderInput, access.perms, drive);
    const [receipt] = await tx.insert(recordTransfersTable).values({
      requestKey: body.requestKey, documentSelections: body.documentSelections ?? {}, sourceRecordId: recordId, targetRecordId: order.id, actorId: req.user!.userId,
    }).returning();
    const created = [order];
    for (const line of allocation!.rows) {
      const sourceLine = context.records.find(r => r.id === line.id)!;
      const input = await mappedInput(tx, req, sourceLine, definition.lineFields,
        Object.fromEntries(Object.entries(config.lineMappings).filter(([key]) => definition.itemFields.find(f => f.fieldKey === key)?.fieldType !== "auto_number")));
      input.values[config.targetQuantityFieldKey] = Number(line.quantity);
      input.selections.push({ fieldKey: config.targetParentFieldKey, linkedRecordIds: [order.id] });
      const item = await createTarget(tx, req, config.targetLineEntityId, definition.itemFields, input, access.perms, drive);
      created.push(item);
      await tx.insert(transferAllocationsTable).values({
        transferId: receipt.id, sourceLineId: line.id, targetLineId: item.id,
        quantityFieldKey: config.quantityFieldKey, quantity: line.quantity,
      });
    }
    await tx.execute(sql`SELECT set_config('erp.transfer_write', 'yes', true)`);
    // Never let this flag authorize subsequent writes on a reused connection.
    await applyMappedStatusTransition({ tx, record, targetStatusId, fields: definition.sourceFields,
      permissions: access.perms, gdriveModuleEnabled: drive });
    if (record.statusId === targetStatusId) await tx.update(entityRecordsTable)
      .set({ version: record.version + 1, updatedAt: new Date() }).where(eq(entityRecordsTable.id, recordId));
    await tx.execute(sql`SELECT set_config('erp.transfer_write', '', true)`);
    await tx.insert(auditLogTable).values({ entityId: record.entityId, recordId, fieldKey: "__status__",
      oldValue: record.statusId == null ? null : String(record.statusId), newValue: String(targetStatusId), userId: req.user!.userId });
    const [source] = await tx.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId));
    return { transferId: receipt.id, targetRecordId: order.id, targetEntityId: config.targetEntityId,
      partial: allocation!.partial, created, previousStatusId: record.statusId, source, replay: false };
  });
}

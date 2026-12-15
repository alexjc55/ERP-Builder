import { entityAutomationsTable, entityAutomationRunsTable } from "@workspace/db";
import { assertStatusDocuments, StatusDocumentsError } from "./status-documents";
import { interactiveConditionsMatch } from "./automations-engine";
import { selectedProjectFiles } from "./project-documents";
import { transferFiles, selectTransferFiles } from "./transfer-files";
import type { Request } from "express";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db, entitiesTable, entityFieldsTable, entityRecordsTable, entityStatusesTable, entityTransitionsTable,
  recordLinksTable, relationsTable, transferPoliciesTable, recordTransfersTable, transferAllocationsTable,
  auditLogTable, type EntityField,
} from "@workspace/db";
import type { ApiTypes } from "@workspace/api-zod";
type TransferConfig = ApiTypes.TransferConfig;
// Not a field key. The value comes exclusively from the authorized source row.
const SOURCE_RECORD = "$source";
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
  const toSource = config.targetIsSource === true;
  if (toSource && config.targetEntityId !== entityId) fail(422, "Positions attached to the source record require the source entity as target");
  const ids = [entityId, config.targetEntityId, config.targetLineEntityId];
  const distinct = toSource ? 2 : 3;
  if (new Set(ids).size !== distinct) fail(422, "Source, order and target positions must be different entities");
  const entities = await reader.select().from(entitiesTable).where(inArray(entitiesTable.id, [...new Set(ids)]));
  if (entities.length !== distinct || entities.some(e => !e.isActive)) fail(422, "Choose active entities");
  if (toSource && (Object.keys(config.headerMappings ?? {}).length || Object.keys(config.fileMappings ?? {}).length
    || config.intermediateEntityId || config.targetStatusId != null))
    fail(422, "No target record is created: remove header, file and intermediate settings and the target status");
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
  if(Object.keys(config.fileMappings??{}).length>30)fail(422,"Too many file mappings");
  for (const [key,mapping] of Object.entries(config.fileMappings ?? {})) {
    if(["__proto__","constructor","prototype"].includes(key) || !headerFields.some(f=>f.fieldKey===key && f.fieldType==="file")
      || [mapping.fieldKey,...(mapping.additionalFieldKeys??[])].some(key=>!sourceFields.some(f=>f.fieldKey===key && ["files","lookup"].includes(f.fieldType)))
      || !mapping.typeId.trim() || key in config.headerMappings)
      fail(422,"File mappings need a files source, document type and a distinct target file field");
  }
  const quantityField = lineFields.find(f => f.fieldKey === config.quantityFieldKey && f.fieldType === "number");
  const labelField = lineFields.find(f => f.fieldKey === config.labelFieldKey && ["text", "textarea", "relation"].includes(f.fieldType));
  if (!quantityField || !labelField) fail(422, "Source label must be text and quantity must be numeric");
  if (!itemFields.some(f => f.fieldKey === config.targetQuantityFieldKey && f.fieldType === "number")) fail(422, "Target quantity must be numeric");
  const parentField = itemFields.find(f => f.fieldKey === config.targetParentFieldKey && f.fieldType === "relation");
  if (!parentField?.relationConfigJson?.relationId) fail(422, "Choose the item-to-order relation");
  const [parentRelation] = await reader.select().from(relationsTable).where(eq(relationsTable.id, parentField!.relationConfigJson!.relationId!));
  if (!parentRelation || ![parentRelation.sourceEntityId, parentRelation.targetEntityId].includes(config.targetEntityId)
      || ![parentRelation.sourceEntityId, parentRelation.targetEntityId].includes(config.targetLineEntityId)) fail(422, "Target item relation must point to the order entity");
  let intermediateFields: EntityField[] = [];
  if (config.intermediateEntityId) {
    if ([...ids, lineEntityId].includes(config.intermediateEntityId)) fail(422, "Intermediate document must be a separate entity");
    const [intermediate] = await reader.select().from(entitiesTable).where(eq(entitiesTable.id, config.intermediateEntityId));
    if (!intermediate?.isActive) fail(422, "Intermediate entity is unavailable");
    intermediateFields = await loadActiveFields(config.intermediateEntityId, reader);
    if (!intermediateFields.some(f => f.fieldKey === config.intermediateNumberFieldKey && f.fieldType === "auto_number")
      || !headerFields.some(f => f.fieldKey === config.targetNumberFieldKey && f.fieldType === "text"))
      fail(422, "Choose an intermediate number generator and a target text number");
    const sourceLink = intermediateFields.find(f => f.fieldKey === config.intermediateSourceFieldKey && f.fieldType === "relation");
    const [sourceRelation] = await reader.select().from(relationsTable).where(eq(relationsTable.id, sourceLink?.relationConfigJson?.relationId ?? -1));
    if (!sourceRelation || ![sourceRelation.sourceEntityId, sourceRelation.targetEntityId].includes(entityId)
      || ![sourceRelation.sourceEntityId, sourceRelation.targetEntityId].includes(config.intermediateEntityId))
      fail(422, "Intermediate source relation must point to the source document");
  } else if (config.intermediateSourceFieldKey || config.intermediateNumberFieldKey || config.targetNumberFieldKey || Object.keys(config.intermediateMappings ?? {}).length) {
    fail(422, "Choose an intermediate entity");
  }
  if (Boolean(config.linePartialStatusId) !== Boolean(config.lineFullStatusId)) fail(422, "Choose both position statuses");
  if (config.linePartialStatusId && config.lineFullStatusId) {
    const statuses = await reader.select().from(entityStatusesTable).where(and(
      eq(entityStatusesTable.entityId, lineEntityId), inArray(entityStatusesTable.id, [config.linePartialStatusId, config.lineFullStatusId])));
    if (statuses.length !== 2 || statuses.some(s => s.isArchiveTrigger)) fail(422, "Choose distinct non-archiving position statuses");
  }
  for (const [mapping, fromFields, toFields] of [
    [config.headerMappings, sourceFields, headerFields],
    [config.lineMappings, lineFields, itemFields],
    [config.headerToLineMappings ?? {}, sourceFields, itemFields],
    [config.intermediateMappings ?? {}, sourceFields, intermediateFields],
  ] as const) {
    if (Object.keys(mapping).length > 100) fail(422, "Too many mappings");
    for (const [toKey, fromKey] of Object.entries(mapping)) {
      const from = fromFields.find(f => f.fieldKey === fromKey);
      const to = toFields.find(f => f.fieldKey === toKey);
      if (fromKey === SOURCE_RECORD) {
        if (mapping !== config.headerMappings || to?.fieldType !== "relation" || !to.relationConfigJson?.relationId)
          fail(422, "Исходную запись можно передать только в поле связи нового документа");
        const [link] = await reader.select().from(relationsTable).where(eq(relationsTable.id, to.relationConfigJson.relationId));
        if (!link || ![link.sourceEntityId, link.targetEntityId].includes(entityId)
          || ![link.sourceEntityId, link.targetEntityId].includes(config.targetEntityId))
          fail(422, "Выбранная связь не ведёт к исходной записи");
        continue;
      }
      if (to?.fieldType === "auto_number") continue;
      if (!from || !to || (from.fieldType !== to.fieldType && !(['auto_number', 'relation'].includes(from.fieldType) && ["text", "textarea"].includes(to.fieldType))) ||
          ["formula", "function", "lookup", "created_at", "latest_activity"].includes(from.fieldType)) {
        fail(422, `Incompatible mapping: ${fromKey} → ${toKey}`);
      }
    }
  }
  if (config.targetQuantityFieldKey in config.lineMappings || config.targetParentFieldKey in config.lineMappings)
    fail(422, "Quantity and parent relation are assigned by the transfer operation");
  for (const key of Object.keys(config.headerToLineMappings ?? {}))
    if (key in config.lineMappings || [config.targetQuantityFieldKey, config.targetParentFieldKey].includes(key))
      fail(422, "Position mappings overlap");
  if (config.intermediateSourceFieldKey && config.intermediateSourceFieldKey in (config.intermediateMappings ?? {}))
    fail(422, "Intermediate source is assigned by the transfer operation");
  if (config.targetNumberFieldKey && config.targetNumberFieldKey in config.headerMappings)
    fail(422, "Target number is assigned from the intermediate document");
  const whole = config.wholeTransfer === true;
  if (!whole && config.partialStatusId == null) fail(422, "Choose the partial transfer status");
  if (config.transferStatusId === config.partialStatusId) fail(422, "Partial and full statuses must differ");
  if (config.targetStatusId != null) {
    const [ts] = await reader.select().from(entityStatusesTable).where(and(eq(entityStatusesTable.id, config.targetStatusId), eq(entityStatusesTable.entityId, config.targetEntityId)));
    if (!ts || ts.isArchiveTrigger) fail(422, "Choose a non-archiving status of the target entity");
  }
  const statuses = await reader.select().from(entityStatusesTable).where(and(
    eq(entityStatusesTable.entityId, entityId),
    inArray(entityStatusesTable.id, whole ? [config.transferStatusId] : [config.transferStatusId, config.partialStatusId!]),
  ));
  if (statuses.length !== (whole ? 1 : 2) || statuses.some(s => s.isArchiveTrigger)) fail(422, "Choose non-archiving source statuses");
  return { sourceFields, lineFields, headerFields, itemFields, intermediateFields, relationField: relationField!, relation, sourceSide, lineEntityId };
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
  if (policy.automationId != null) {
    const [automation] = await reader.select().from(entityAutomationsTable).where(eq(entityAutomationsTable.id, policy.automationId));
    if (!automation?.isActive || (automation.triggerJson as { type?: string }).type !== "status_transition_requested")
      fail(409, "Interactive automation is no longer active; reload");
    if (!await interactiveConditionsMatch(automation, record, definition.sourceFields, reader))
      fail(422, "Условия автоматизации передачи не выполнены для этой записи");
  }
  await checkFieldAccess(req, access!, definition.sourceFields, [config.lineRelationFieldKey, ...Object.values(config.headerMappings).filter(k => k !== SOURCE_RECORD),
    ...Object.values(config.headerToLineMappings ?? {}), ...Object.values(config.intermediateMappings ?? {})]);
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
  const lines = await Promise.all(records.map(async row => {
    const values = row.valuesJson as Record<string, unknown>;
    const total = quantityUnits(values[config.quantityFieldKey] ?? 0);
    const used = quantityUnits(allocated.get(row.id) ?? "0");
    if (used > total) fail(409, "Position quantity is smaller than the allocated quantity");
    const field = definition.lineFields.find(f => f.fieldKey === config.labelFieldKey)!;
    const label = field.fieldType === "relation" ? await relationLabel(reader, req, row, field) : values[config.labelFieldKey];
    return { id: row.id, label: String(label ?? `#${row.id}`),
      quantity: Number(quantityString(total)), allocated: Number(quantityString(used)), remaining: Number(quantityString(total - used)) };
  }));
  return { record, policy: policy!, config, definition, access: access!, records, lines };
}

async function relationLabel(reader: Reader, req: Request, source: typeof entityRecordsTable.$inferSelect, field: EntityField) {
  const [relation] = await reader.select().from(relationsTable).where(eq(relationsTable.id, field.relationConfigJson?.relationId ?? -1));
  if (!relation || field.relationConfigJson?.relatedPageId) fail(422, "Choose a direct entity relation for the label");
  const sourceSide = relation!.sourceEntityId === source.entityId;
  const links = await reader.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId, relation!.id),
    eq(sourceSide ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId, source.id)));
  if (links.length !== 1) fail(422, "Select exactly one related record");
  const linkedId = sourceSide ? links[0].targetRecordId : links[0].sourceRecordId;
  const entityId = sourceSide ? relation!.targetEntityId : relation!.sourceEntityId;
  const access = await activityAccess(req, entityId, linkedId, undefined, reader);
  if (!access) fail(403, "Related record is unavailable");
  const fields = await loadActiveFields(entityId, reader);
  const key = field.relationConfigJson!.relatedFieldKey!;
  await checkFieldAccess(req, access!, fields, [key]);
  if (!fields.some(f => f.fieldKey === key && ["text","textarea","auto_number"].includes(f.fieldType)))
    fail(422, "Related label must be a stored text field");
  return (access!.record.valuesJson as Record<string, unknown>)[key];
}

async function mappedInput(tx: Tx, req: Request, source: typeof entityRecordsTable.$inferSelect,
  sourceFields: EntityField[], mapping: Record<string, string>, targetFields?: EntityField[]) {
  const values: Record<string, unknown> = {};
  const selections: { fieldKey: string; linkedRecordIds: number[] }[] = [];
  for (const [to, from] of Object.entries(mapping)) {
    if (from === SOURCE_RECORD) {
      selections.push({ fieldKey: to, linkedRecordIds: [source.id] });
      continue;
    }
    const field = sourceFields.find(f => f.fieldKey === from)!;
    if (field.fieldType === "relation" && targetFields?.some(f => f.fieldKey === to && ["text","textarea"].includes(f.fieldType))) {
      values[to] = await relationLabel(tx, req, source, field);
      continue;
    }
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
  input: Awaited<ReturnType<typeof mappedInput>>, perms: Awaited<ReturnType<typeof transferContext>>["access"]["perms"], drive: boolean,
  authorizedFileCopies: Set<string> = new Set(), initialStatusId?: number) {
  if (!canRecord(perms, entityId, "create")) fail(403, "No permission to create the target record");
  const roles = await getUserRoleIds(req);
  const rp = await effectiveRecordPerm(req, perms, entityId);
  for (const key of [...Object.keys(input.values), ...input.selections.map(s => s.fieldKey)]) {
    const field = fields.find(f => f.fieldKey === key);
    if (!field || resolveFieldAccess(field, perms, roles, entityId, rp) !== "edit")
      fail(403, `Target field is not editable: ${key}`);
  }
  // A document selection copies an already permission-checked stored reference;
  // it is not an upload to the target's preferred storage. Keep the original
  // storage kind without changing target field configuration or accepting paths
  // from the request. All normal scalar mappings retain their upload restrictions.
  const validationFields = fields.map(f => {
    if (f.fieldType !== "file" || !authorizedFileCopies.has(f.fieldKey)) return f;
    const file = input.values[f.fieldKey] as {kind?: string;path?: string} | undefined;
    const source = file?.kind === "link" ? "link" : file?.kind === "gdrive" ? "gdrive" : file?.path ? "server" : null;
    if (!source) return f;
    return { ...f, fileConfigJson: { ...f.fileConfigJson, allowedSources: [source] } } as EntityField;
  });
  const validated = validateValues(validationFields, input.values, drive);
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
  const statusId = ("statusId" in mapped ? mapped.statusId : undefined) ?? initialStatusId ?? await defaultStatusId(entityId);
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
  restoreStatusOnly?: boolean;
  documentSelections?: Record<string, number>;
  fileSelections?: Record<string,string>;
  lines: { id: number; quantity: number }[];
}, executor: Pick<typeof db,"transaction"> = db) {
  const drive = await isGoogleDriveModuleEnabled();
  return executor.transaction(async tx => {
    // Retries with the same key are serialized before looking up the receipt.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${body.requestKey}, 0))`);
    const [prior] = await tx.select().from(recordTransfersTable).where(eq(recordTransfersTable.requestKey, body.requestKey));
    if(prior && body.restoreStatusOnly) fail(409,"Request key belongs to a transfer");
    if(prior && JSON.stringify(Object.entries(prior.fileSelections).sort())!==JSON.stringify(Object.entries(body.fileSelections??{}).sort()))
      fail(409,"Request key was already used with different file selections");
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
    if(body.restoreStatusOnly && (body.lines.length || !context.lines.length || context.lines.some(l=>l.remaining!==0) ||
      Object.keys(body.fileSelections??{}).length || Object.keys(body.documentSelections??{}).length))
      fail(422,"Status restoration requires fully transferred positions and no new selections");
    let allocation: ReturnType<typeof allocateQuantities>;
    try { allocation = body.restoreStatusOnly ? {partial:false,rows:[]} : allocateQuantities(context.lines.map(l => ({ id: l.id, total: l.quantity, allocated: l.allocated })), body.lines); }
    catch (e) { fail(422, (e as Error).message); }
    if (config.wholeTransfer && allocation!.partial) fail(422, "All positions must be transferred completely at once");
    if (config.wholeTransfer && !body.restoreStatusOnly) {
      const [sent] = await tx.select({id: recordTransfersTable.id}).from(recordTransfersTable)
        .where(eq(recordTransfersTable.sourceRecordId, record.id)).limit(1);
      if (sent) fail(409, "Документ уже передан целиком");
    }
    const targetStatusId = allocation!.partial ? config.partialStatusId! : config.transferStatusId;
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
    if(record.statusId!==targetStatusId){
      try{await assertStatusDocuments(record.entityId,recordId,targetStatusId,record.valuesJson as Record<string,unknown>,[],tx);}
      catch(e){if(e instanceof StatusDocumentsError)fail(422,e.message);throw e;}
    }
    if(body.restoreStatusOnly){
      const receipts=await tx.select().from(recordTransfersTable).where(eq(recordTransfersTable.sourceRecordId,recordId));
      const receipt=receipts.at(-1);
      if(!receipt)fail(422,"No previous transfer exists");
      if(!await activityAccess(req,config.targetEntityId,receipt.targetRecordId,undefined,tx))fail(403,"Target record is unavailable");
      if(record.statusId!==targetStatusId){
        await tx.execute(sql`SELECT set_config('erp.transfer_write', 'yes', true)`);
        await applyMappedStatusTransition({tx,record,targetStatusId,fields:definition.sourceFields,permissions:access.perms,gdriveModuleEnabled:drive});
        await tx.execute(sql`SELECT set_config('erp.transfer_write', '', true)`);
        await tx.insert(auditLogTable).values({entityId:record.entityId,recordId,fieldKey:"__status__",oldValue:record.statusId==null?null:String(record.statusId),newValue:String(targetStatusId),userId:req.user!.userId});
      }
      const [source]=await tx.select().from(entityRecordsTable).where(eq(entityRecordsTable.id,recordId));
      return {transferId:receipt.id,targetRecordId:receipt.targetRecordId,targetEntityId:config.targetEntityId,partial:false,
        created:[],changedLines:[],previousStatusId:record.statusId,source,replay:record.statusId===targetStatusId};
    }
    const toSource = config.targetIsSource === true;
    const orderInput = toSource ? { values: {}, selections: [] } : await mappedInput(tx, req, record, definition.sourceFields,
      Object.fromEntries(Object.entries(config.headerMappings).filter(([key]) => definition.headerFields.find(f => f.fieldKey === key)?.fieldType !== "auto_number")), definition.headerFields);
    let intermediate: typeof entityRecordsTable.$inferSelect | undefined;
    if (config.intermediateEntityId) {
      const input = await mappedInput(tx, req, record, definition.sourceFields, config.intermediateMappings ?? {}, definition.intermediateFields);
      input.selections.push({ fieldKey: config.intermediateSourceFieldKey!, linkedRecordIds: [record.id] });
      intermediate = await createTarget(tx, req, config.intermediateEntityId, definition.intermediateFields, input, access.perms, drive);
      orderInput.values[config.targetNumberFieldKey!] = (intermediate.valuesJson as Record<string, unknown>)[config.intermediateNumberFieldKey!];
    }
    if (toSource && (Object.keys(body.documentSelections ?? {}).length || Object.keys(body.fileSelections ?? {}).length))
      fail(422, "This transfer does not create a document-carrying record");
    const selectedFiles = toSource ? {} : await selectedProjectFiles(req, record.id, body.documentSelections, tx);
    for(const key of Object.keys(config.fileMappings??{})) if(key in selectedFiles)fail(422,"Document mappings overlap");
    if (!toSource) Object.assign(orderInput.values,selectTransferFiles(await transferFiles(req,record.id,config,tx,true,body.pageId),body.fileSelections));
    for (const [key, file] of Object.entries(selectedFiles)) {
      if (!definition.headerFields.some(f => f.fieldKey === key && f.fieldType === "file"))
        fail(422, "Document destination must be an active file field");
      orderInput.values[key] = file;
    }
    const order = toSource ? record : await createTarget(tx, req, config.targetEntityId, definition.headerFields, orderInput, access.perms, drive,
      new Set([...Object.keys(config.fileMappings??{}),...Object.keys(selectedFiles)]), config.targetStatusId);
    const [receipt] = await tx.insert(recordTransfersTable).values({
      requestKey: body.requestKey, documentSelections: body.documentSelections ?? {}, fileSelections: body.fileSelections??{}, sourceRecordId: recordId, targetRecordId: order.id, intermediateRecordId: intermediate?.id, actorId: req.user!.userId,
    }).returning();
    const created = toSource ? [] : intermediate ? [intermediate, order] : [order];
    const changedLines: { id: number; entityId: number; from: number | null; to: number }[] = [];
    for (const line of allocation!.rows) {
      const sourceLine = context.records.find(r => r.id === line.id)!;
      const input = await mappedInput(tx, req, sourceLine, definition.lineFields,
        Object.fromEntries(Object.entries(config.lineMappings).filter(([key]) => definition.itemFields.find(f => f.fieldKey === key)?.fieldType !== "auto_number")), definition.itemFields);
      const headerInput = await mappedInput(tx, req, record, definition.sourceFields, config.headerToLineMappings ?? {}, definition.itemFields);
      Object.assign(input.values, headerInput.values);
      input.selections.push(...headerInput.selections);
      input.values[config.targetQuantityFieldKey] = Number(line.quantity);
      input.selections.push({ fieldKey: config.targetParentFieldKey, linkedRecordIds: [order.id] });
      const item = await createTarget(tx, req, config.targetLineEntityId, definition.itemFields, input, access.perms, drive);
      created.push(item);
      await tx.insert(transferAllocationsTable).values({
        transferId: receipt.id, sourceLineId: line.id, targetLineId: item.id,
        quantityFieldKey: config.quantityFieldKey, quantity: line.quantity,
      });
      if (config.linePartialStatusId && config.lineFullStatusId) {
        const previous = context.lines.find(l => l.id === line.id)!;
        const full = quantityUnits(previous.allocated) + quantityUnits(line.quantity) === quantityUnits(previous.quantity);
        const next = full ? config.lineFullStatusId : config.linePartialStatusId;
        const lineAccess = await activityAccess(req, sourceLine.entityId, sourceLine.id, undefined, tx);
        if (!lineAccess?.canWrite || effectiveStatusVisibility(access.perms, sourceLine.entityId).hiddenStatusIds.includes(next))
          fail(403, "Position status is not editable");
        if (isManualStatusEditDisabled(lineAccess!.entity.statusManualEditPolicy, lineAccess!.entity.statusManualEditUserIds, req.user!.userId))
          fail(403, "Position status changes are disabled");
        const edges = await tx.select().from(entityTransitionsTable).where(eq(entityTransitionsTable.entityId, sourceLine.entityId));
        const edge = edges.find(e => e.fromStatusId === sourceLine.statusId && e.toStatusId === next)
          ?? edges.find(e => e.fromStatusId === null && e.toStatusId === next);
        if (!access.perms.superAdmin && edges.length && sourceLine.statusId !== next &&
          (!edge || ((edge.allowedRoleIds as number[]).length && !(edge.allowedRoleIds as number[]).some(id => roles.includes(id)))))
          fail(403, "Position workflow transition is not permitted");
        await applyMappedStatusTransition({ tx, record: sourceLine, targetStatusId: next, fields: definition.lineFields,
          permissions: access.perms, gdriveModuleEnabled: drive });
        if (sourceLine.statusId !== next) {
          await tx.insert(auditLogTable).values({ entityId: sourceLine.entityId, recordId: sourceLine.id, fieldKey: "__status__",
            oldValue: sourceLine.statusId == null ? null : String(sourceLine.statusId), newValue: String(next), userId: req.user!.userId });
          changedLines.push({ id: sourceLine.id, entityId: sourceLine.entityId, from: sourceLine.statusId, to: next });
        }
      }
    }
    await tx.execute(sql`SELECT set_config('erp.transfer_write', 'yes', true)`);
    // Never let this flag authorize subsequent writes on a reused connection.
    // Creating an intermediate source link touches the source version in this
    // transaction. The original version was already checked under FOR UPDATE.
    const [currentSource] = await tx.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId));
    await applyMappedStatusTransition({ tx, record: currentSource, targetStatusId, fields: definition.sourceFields,
      permissions: access.perms, gdriveModuleEnabled: drive });
    if (record.statusId === targetStatusId) await tx.update(entityRecordsTable)
      .set({ version: record.version + 1, updatedAt: new Date() }).where(eq(entityRecordsTable.id, recordId));
    await tx.execute(sql`SELECT set_config('erp.transfer_write', '', true)`);
    await tx.insert(auditLogTable).values({ entityId: record.entityId, recordId, fieldKey: "__status__",
      oldValue: record.statusId == null ? null : String(record.statusId), newValue: String(targetStatusId), userId: req.user!.userId });
    const [source] = await tx.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId));
    if (context.policy.automationId != null) {
      await tx.insert(entityAutomationRunsTable).values({
        automationId: context.policy.automationId, entityId: record.entityId, recordId,
        status: "success", triggerName: "status_transition_requested",
        dedupeKey: `transfer:${receipt.id}`,
        detailJson: { transferId: receipt.id, targetRecordId: order.id, actorUserId: req.user!.userId, partial: allocation!.partial },
      });
    }
    return { transferId: receipt.id, targetRecordId: order.id, targetEntityId: config.targetEntityId,
      partial: allocation!.partial, created, changedLines, previousStatusId: record.statusId, source, replay: false };
  });
}

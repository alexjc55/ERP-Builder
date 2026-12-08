import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  db, entityRecordsTable, entityStatusesTable, recordLinksTable, relationsTable,
  type AutomationAction, type AutomationMapping, type EntityField, type InsertAuditLog,
} from "@workspace/db";
import {
  loadActiveFields, validateValues, validateUserRefs, checkDependentValues, checkValidationRules,
  checkUniqueKeys, defaultStatusId, UNIQUE_KEY_LOCK_NS, UniqueKeyError,
} from "../routes/records";
import { writeAudit, auditStr, AUDIT_STATUS, AUDIT_CREATED } from "../routes/audit-log";
import { emitEvent, EVENT_RECORD_CREATED } from "./events";
import { applyPageFieldDefaults } from "./page-field-defaults";
import { isGoogleDriveModuleEnabled } from "./googleDrive";
import { lockAndValidateGdriveFileReferences } from "./gdrive-file-reference-lock";
import { logger } from "./logger";
import { touchLockedRecords } from "./record-links";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Tx | typeof db;
type CreateAction = Extract<AutomationAction, { type: "create_record" }>;
type Relation = typeof relationsTable.$inferSelect;
type Log = typeof logger;

/** A configuration or data problem that must be reported to the person who pressed the button. */
export class CreateRecordActionError extends Error {}
const fail = (message: string): never => { throw new CreateRecordActionError(message); };
/** Nothing is eligible for copying: the run is skipped, not failed. */
export class NothingToCopyError extends CreateRecordActionError {}

/** Whether a create_record action needs the linked/copying path (relations, back-link, positions). */
export function needsLinkedCreate(action: CreateAction): boolean {
  return !!action.linkBackFieldKey || !!action.copyLines;
}

async function relationOf(reader: Reader, field: EntityField | undefined, entityId: number) {
  const relationId = field?.fieldType === "relation" || field?.fieldType === "lookup" ? field.relationConfigJson?.relationId : undefined;
  if (!relationId) return null;
  const [relation] = await reader.select().from(relationsTable).where(eq(relationsTable.id, relationId));
  if (!relation || ![relation.sourceEntityId, relation.targetEntityId].includes(entityId)) return null;
  const isSource = relation.sourceEntityId === entityId;
  return { relation, isSource, otherEntityId: isSource ? relation.targetEntityId : relation.sourceEntityId };
}

async function linkedIds(reader: Reader, relation: Relation, isSource: boolean, recordId: number): Promise<number[]> {
  const base = isSource ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId;
  const other = isSource ? recordLinksTable.targetRecordId : recordLinksTable.sourceRecordId;
  const rows = await reader.select({ id: other }).from(recordLinksTable)
    .where(and(eq(recordLinksTable.relationId, relation.id), eq(base, recordId))).orderBy(asc(recordLinksTable.id));
  return rows.map(r => r.id);
}

async function insertLinks(tx: Tx, relation: Relation, isSource: boolean, recordId: number, ids: number[]) {
  if (!ids.length) return;
  await tx.insert(recordLinksTable).values(ids.map(id => ({
    relationId: relation.id, relationType: relation.relationType,
    sourceRecordId: isSource ? recordId : id, targetRecordId: isSource ? id : recordId,
  })));
}

/**
 * Field-to-field copies whose meaning is a REFERENCE rather than a scalar:
 * relation → relation copies the linked record ids (both must point to the same
 * entity); lookup → scalar copies the linked record's raw stored value (e.g. a
 * user id), never its display label.
 */
async function copyReference(
  reader: Reader, fromEntityId: number, fromRecordId: number, fromField: EntityField, toField: EntityField,
  toEntityId: number,
): Promise<{ links?: { relation: Relation; isSource: boolean; ids: number[] }; value?: unknown } | null> {
  if (toField.fieldType === "relation") {
    if (fromField.fieldType !== "relation") fail(`«${toField.fieldKey}»: копировать в связь можно только из поля-связи`);
    const from = await relationOf(reader, fromField, fromEntityId);
    const to = await relationOf(reader, toField, toEntityId);
    if (!from || !to || from.otherEntityId !== to.otherEntityId)
      fail(`«${fromField.fieldKey}» → «${toField.fieldKey}»: связи указывают на разные сущности`);
    return { links: { relation: to!.relation, isSource: to!.isSource, ids: await linkedIds(reader, from!.relation, from!.isSource, fromRecordId) } };
  }
  if (fromField.fieldType === "lookup") {
    const from = await relationOf(reader, fromField, fromEntityId);
    const key = fromField.relationConfigJson?.relatedFieldKey;
    if (!from || !key) return { value: null };
    const ids = await linkedIds(reader, from.relation, from.isSource, fromRecordId);
    if (!ids.length) return { value: null };
    const [row] = await reader.select({ v: entityRecordsTable.valuesJson }).from(entityRecordsTable).where(eq(entityRecordsTable.id, ids[0]));
    return { value: (row?.v as Record<string, unknown> | undefined)?.[key] ?? null };
  }
  if (fromField.fieldType === "relation") fail(`«${toField.fieldKey}»: связь можно копировать только в поле-связь`);
  return null;
}

const NUMERIC_COPY = new Set(["number", "percent"]);
/**
 * "Подстановка с сохранением" for records created by an automation: a field
 * configured to copy from the record chosen in a single-link relation field is
 * filled from the record that the automation linked there, exactly as when a
 * person picks it in the form. Values the automation set explicitly win.
 */
async function fillCopiedValues(reader: Reader, fields: EntityField[], values: Record<string, unknown>, linkedByField: Map<string, number[]>) {
  const cache = new Map<number, Record<string, unknown>>();
  for (const f of fields) {
    const cfg = f.copyValueConfigJson as { relationFieldKey?: string; sourceFieldKey?: string } | null;
    if (!cfg?.relationFieldKey || !cfg.sourceFieldKey) continue;
    const cur = values[f.fieldKey];
    if (cur != null && cur !== "") continue;
    const ids = linkedByField.get(cfg.relationFieldKey);
    if (!ids || ids.length !== 1) continue;
    if (!cache.has(ids[0])) {
      const [row] = await reader.select({ v: entityRecordsTable.valuesJson }).from(entityRecordsTable).where(eq(entityRecordsTable.id, ids[0]));
      cache.set(ids[0], (row?.v as Record<string, unknown> | undefined) ?? {});
    }
    let raw = cache.get(ids[0])![cfg.sourceFieldKey];
    if (raw == null || raw === "") continue;
    if (NUMERIC_COPY.has(f.fieldType) && typeof raw === "string") {
      const n = Number(raw.trim().replace(",", "."));
      if (Number.isFinite(n)) raw = n;
    }
    values[f.fieldKey] = raw;
  }
}

/** Mapping entries resolved here instead of by the generic scalar mapping. */
export function referenceMappingKeys(mapping: AutomationMapping[], sourceFields: EntityField[], targetFields: EntityField[]): Set<string> {
  const out = new Set<string>();
  for (const m of mapping) {
    if (m.sourceType !== "field" || m.sourceFieldSource === "page" || !m.sourceFieldKey) continue;
    const from = sourceFields.find(f => f.fieldKey === m.sourceFieldKey);
    const to = targetFields.find(f => f.fieldKey === m.targetFieldKey);
    if (to?.fieldType === "relation" || from?.fieldType === "lookup" || from?.fieldType === "relation") out.add(m.targetFieldKey);
  }
  return out;
}

type Created = { id: number; entityId: number; values: Record<string, unknown>; statusId: number | null; fields: EntityField[] };

async function insertValidated(tx: Tx, entityId: number, fields: EntityField[], input: Record<string, unknown>, statusId: number | null, gdrive: boolean): Promise<Created> {
  const active = new Set(fields.map(f => f.fieldKey));
  const incoming = Object.fromEntries(Object.entries(input).filter(([k]) => active.has(k)));
  const result = validateValues(fields, incoming, gdrive);
  if ("error" in result) fail(result.error);
  const values = (result as { values: Record<string, unknown> }).values;
  const err = await validateUserRefs(fields, values, tx) ?? await checkDependentValues(entityId, fields, values, undefined, tx) ?? checkValidationRules(fields, values);
  if (err) fail(err);
  await lockAndValidateGdriveFileReferences(tx, {}, values);
  const keyFields = fields.filter(f => f.isKey);
  if (keyFields.length) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${UNIQUE_KEY_LOCK_NS}, ${entityId})`);
    const dup = await checkUniqueKeys(tx, entityId, keyFields, values);
    if (dup) throw new UniqueKeyError(dup);
  }
  const [rec] = await tx.insert(entityRecordsTable).values({ entityId, valuesJson: values, statusId, statusChangedAt: new Date() }).returning();
  return { id: rec!.id, entityId, values: rec!.valuesJson as Record<string, unknown>, statusId: rec!.statusId, fields };
}

/**
 * create_record with back-link and/or copied positions, in ONE transaction:
 * the new record, its reference copies, its link to the triggering record, the
 * copied positions and the "done" status of each copied source position either
 * all commit or none do. Copies are values, not links to the source positions.
 */
export async function runLinkedCreateRecord(
  action: CreateAction,
  ctx: { entityId: number; recordId: number; actorUserId: number | null },
  scalarValues: Record<string, unknown>,
  updateLineStatus: (tx: Tx, lineId: number, statusId: number, afterCommit: (() => Promise<void>)[]) => Promise<boolean>,
  log: Log,
): Promise<number[]> {
  const gdrive = await isGoogleDriveModuleEnabled();
  const afterCommit: (() => Promise<void>)[] = [];
  const created = await db.transaction(async tx => {
    // Serialize concurrent presses on the same source record: positions are claimed once.
    await tx.select({ id: entityRecordsTable.id }).from(entityRecordsTable).where(eq(entityRecordsTable.id, ctx.recordId)).for("update");
    const sourceFields = await loadActiveFields(ctx.entityId, tx);
    const targetFields = await loadActiveFields(action.targetEntityId, tx);
    const refKeys = referenceMappingKeys(action.mapping ?? [], sourceFields, targetFields);
    const values: Record<string, unknown> = { ...scalarValues };
    const links: { relation: Relation; isSource: boolean; ids: number[] }[] = [];
    const headerLinked = new Map<string, number[]>();
    for (const m of action.mapping ?? []) {
      if (!refKeys.has(m.targetFieldKey)) continue;
      const from = sourceFields.find(f => f.fieldKey === m.sourceFieldKey);
      const to = targetFields.find(f => f.fieldKey === m.targetFieldKey);
      if (!from || !to) fail(`Поле «${m.sourceFieldKey ?? m.targetFieldKey}» недоступно`);
      const copy = await copyReference(tx, ctx.entityId, ctx.recordId, from!, to!, action.targetEntityId);
      if (copy?.links) { links.push(copy.links); headerLinked.set(to!.fieldKey, copy.links.ids); }
      else if (copy) values[to!.fieldKey] = copy.value;
    }
    await fillCopiedValues(tx, targetFields, values, headerLinked);
    if (action.linkBackFieldKey) {
      const back = await relationOf(tx, targetFields.find(f => f.fieldKey === action.linkBackFieldKey && f.fieldType === "relation"), action.targetEntityId);
      if (!back || back.otherEntityId !== ctx.entityId) fail("Поле обратной связи должно указывать на сущность исходной записи");
      links.push({ relation: back!.relation, isSource: back!.isSource, ids: [ctx.recordId] });
    }

    // Positions to copy, decided before anything is written.
    type LinePlan = { source: typeof entityRecordsTable.$inferSelect };
    let lines: LinePlan[] = [];
    let lineCfg: { srcRel: NonNullable<Awaited<ReturnType<typeof relationOf>>>; dstRel: NonNullable<Awaited<ReturnType<typeof relationOf>>>; srcFields: EntityField[]; dstFields: EntityField[]; srcLink: Awaited<ReturnType<typeof relationOf>> } | null = null;
    const cl = action.copyLines;
    if (cl) {
      const srcRel = await relationOf(tx, sourceFields.find(f => f.fieldKey === cl.sourceFieldKey && f.fieldType === "relation"), ctx.entityId);
      const dstRel = await relationOf(tx, targetFields.find(f => f.fieldKey === cl.targetFieldKey && f.fieldType === "relation"), action.targetEntityId);
      if (!srcRel || !dstRel) fail("Выберите поля-связи с позициями в обеих записях");
      if ([ctx.entityId, action.targetEntityId].includes(srcRel!.otherEntityId) || [ctx.entityId, action.targetEntityId].includes(dstRel!.otherEntityId))
        fail("Позиции должны быть отдельными сущностями");
      const srcFields = await loadActiveFields(srcRel!.otherEntityId, tx);
      const dstFields = await loadActiveFields(dstRel!.otherEntityId, tx);
      let srcLink: Awaited<ReturnType<typeof relationOf>> = null;
      if (cl.sourceLinkFieldKey) {
        srcLink = await relationOf(tx, srcFields.find(f => f.fieldKey === cl.sourceLinkFieldKey && f.fieldType === "relation"), srcRel!.otherEntityId);
        if (!srcLink || srcLink.otherEntityId !== action.targetEntityId) fail("Поле связи исходной позиции должно указывать на сущность новой записи");
      }
      lineCfg = { srcRel: srcRel!, dstRel: dstRel!, srcFields, dstFields, srcLink };
      const ids = await linkedIds(tx, srcRel!.relation, srcRel!.isSource, ctx.recordId);
      const rows = ids.length ? await tx.select().from(entityRecordsTable)
        .where(and(eq(entityRecordsTable.entityId, srcRel!.otherEntityId), inArray(entityRecordsTable.id, ids)))
        .orderBy(asc(entityRecordsTable.id)).for("update") : [];
      lines = rows.filter(r => !cl.onlyStatusIds?.length || (r.statusId != null && cl.onlyStatusIds.includes(r.statusId))).map(source => ({ source }));
      if (cl.requireLines && !lines.length) throw new NothingToCopyError("Нет новых позиций для переноса");
      if (cl.doneStatusId != null) {
        const [st] = await tx.select().from(entityStatusesTable).where(and(eq(entityStatusesTable.id, cl.doneStatusId), eq(entityStatusesTable.entityId, srcRel!.otherEntityId)));
        if (!st) fail("Статус перенесённой позиции не принадлежит сущности позиций");
      }
    }

    let statusId: number | null;
    if (action.statusId === undefined) statusId = await defaultStatusId(action.targetEntityId);
    else if (action.statusId === null) statusId = null;
    else {
      const [st] = await tx.select().from(entityStatusesTable).where(and(eq(entityStatusesTable.id, action.statusId), eq(entityStatusesTable.entityId, action.targetEntityId)));
      if (!st) fail("Статус новой записи не принадлежит целевой сущности");
      statusId = action.statusId;
    }
    const header = await insertValidated(tx, action.targetEntityId, targetFields, values, statusId, gdrive);
    for (const l of links) await insertLinks(tx, l.relation, l.isSource, header.id, l.ids);
    const all: Created[] = [header];
    const lineLinked: number[] = [];

    if (cl && lineCfg) {
      const lineStatus = await defaultStatusId(lineCfg.dstRel.otherEntityId);
      for (const { source } of lines) {
        const sv = (source.valuesJson as Record<string, unknown>) ?? {};
        const lv: Record<string, unknown> = {};
        const lineLinks: typeof links = [];
        const lineRefs = new Map<string, number[]>();
        for (const [toKey, fromKey] of Object.entries(cl.mapping ?? {})) {
          const from = lineCfg.srcFields.find(f => f.fieldKey === fromKey);
          const to = lineCfg.dstFields.find(f => f.fieldKey === toKey);
          if (!from || !to) fail(`Поле позиции «${fromKey} → ${toKey}» недоступно`);
          if (["formula", "function", "created_at", "latest_activity", "auto_number"].includes(to!.fieldType)) continue;
          const copy = await copyReference(tx, lineCfg.srcRel.otherEntityId, source.id, from!, to!, lineCfg.dstRel.otherEntityId);
          if (copy?.links) { lineLinks.push(copy.links); lineRefs.set(toKey, copy.links.ids); }
          else lv[toKey] = copy ? copy.value : sv[fromKey];
        }
        await fillCopiedValues(tx, lineCfg.dstFields, lv, lineRefs);
        const line = await insertValidated(tx, lineCfg.dstRel.otherEntityId, lineCfg.dstFields, lv, lineStatus, gdrive);
        // The created position belongs to the new record (dstRel is seen from the header).
        await insertLinks(tx, lineCfg.dstRel.relation, lineCfg.dstRel.isSource, header.id, [line.id]);
        for (const l of lineLinks) { await insertLinks(tx, l.relation, l.isSource, line.id, l.ids); lineLinked.push(...l.ids); }
        all.push(line);
        // The source position remembers which record it went into.
        if (lineCfg.srcLink) {
          const s = lineCfg.srcLink;
          const col = s.isSource ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId;
          await tx.delete(recordLinksTable).where(and(eq(recordLinksTable.relationId, s.relation.id), eq(col, source.id)));
          await insertLinks(tx, s.relation, s.isSource, source.id, [header.id]);
          lineLinked.push(source.id);
        }
        if (cl.doneStatusId != null && source.statusId !== cl.doneStatusId) {
          if (!await updateLineStatus(tx, source.id, cl.doneStatusId, afterCommit)) fail("Не удалось отметить исходную позицию как перенесённую");
        }
      }
    }
    // Existing records that gained a link (project, catalog items, the source
    // order, ...) get a new version, like any other link change.
    const createdIds = new Set(all.map(r => r.id));
    const linked = new Set<number>();
    for (const l of links) l.ids.forEach(id => linked.add(id));
    lineLinked.forEach(id => linked.add(id));
    linked.add(ctx.recordId);
    await touchLockedRecords(tx, [...linked].filter(id => !createdIds.has(id)));
    return all;
  });

  for (const rec of created) {
    const entries: InsertAuditLog[] = [];
    for (const f of rec.fields) {
      const v = auditStr(rec.values[f.fieldKey]);
      if (v !== null) entries.push({ entityId: rec.entityId, recordId: rec.id, fieldKey: f.fieldKey, oldValue: null, newValue: v, userId: ctx.actorUserId });
    }
    if (rec.statusId != null) entries.push({ entityId: rec.entityId, recordId: rec.id, fieldKey: AUDIT_STATUS, oldValue: null, newValue: String(rec.statusId), userId: ctx.actorUserId });
    if (!entries.length) entries.push({ entityId: rec.entityId, recordId: rec.id, fieldKey: AUDIT_CREATED, oldValue: null, newValue: null, userId: ctx.actorUserId });
    await writeAudit(entries, log);
    await applyPageFieldDefaults(rec.entityId, rec.id, log);
    await emitEvent({ eventName: EVENT_RECORD_CREATED, entityId: rec.entityId, recordId: rec.id, payload: { actorUserId: ctx.actorUserId, statusId: rec.statusId } }, log);
  }
  for (const fn of afterCommit) await fn();
  return created.map(r => r.id);
}

import { attachGeneratedFile } from "./document-attachment";
import { archiveParentIfAll } from "./archive-related";
import { AsyncLocalStorage } from "node:async_hooks";
import { deliverWebhook } from "./webhook-delivery";
import { preparationDiagnostic, type WebhookDiagnostic } from "./webhook-diagnostics";
import { lockStatusTagReferences } from "./status-tag-lock";
import { createHash } from "node:crypto";
import { runActivityAction, runActivityRule, runActivityReminders, claimActivitySchedule, recordStatusActivity } from "./activity-automation";
import { lockAndValidateUserReferences, referencedUserIds } from "./user-reference-barrier";
import {
  db,
  tagsTable,
  entityAutomationsTable,
  entityAutomationRunsTable,
  entityRecordsTable,
  entityStatusesTable,
  relationsTable,
  recordLinksTable,
  usersTable,
  pagesTable,
  pageFieldsTable,
  pageRecordValuesTable,
  appSettingsTable,
  type EntityAutomation,
  type EntityField,
  type PageField,
  type AutomationTrigger,
  type AutomationCondition,
  type AutomationAction,
  type AutomationMapping,
  type InsertAuditLog,
  auditLogTable,
  automationTriggerSchema,
  automationConditionSchema,
  automationActionSchema,
  CONDITION_STATUS_KEY,
  CONDITION_RECORD_ID_KEY,
} from "@workspace/db";
import { eq, and, asc, sql, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  loadActiveFields,
  validateValues,
  validateUserRefs,
  checkDependentValues,
  checkValidationRules,
  checkImmutableFields,
  statusBelongsToEntity,
  checkUniqueKeys,
  defaultStatusId,
  isEmpty,
  UNIQUE_KEY_LOCK_NS,
  UniqueKeyError,
  trashRemovedPageServerFiles,
} from "../routes/records";
import {
  writeAudit,
  auditStr,
  diffValues,
  AUDIT_STATUS,
  AUDIT_CREATED,
} from "../routes/audit-log";
import {
  emitEvent,
  subscribe,
  EVENT_RECORD_CREATED,
  EVENT_RECORD_UPDATED,
  EVENT_STATUS_CHANGED,
  EVENT_PAGE_FIELD_SAVED,
  type EventInput,
} from "./events";
import {
  DEFAULT_FORMULA_TIME_ZONE,
  DEFAULT_WORKING_DAYS,
  type FormulaEvaluationOptions,
  type FormulaFieldDef,
} from "@workspace/formula";
import { buildQualifiedFormulaScope, mergeLinkedFormulaInputs, systemFormulaPermissions } from "./formula-runtime";
import { validatePageValues } from "../routes/page-fields";
import { applyPageFieldDefaults } from "./page-field-defaults";
import { isGoogleDriveModuleEnabled } from "./googleDrive";
import { logger } from "./logger";
import { lockAndValidateGdriveFileReferences } from "./gdrive-file-reference-lock";
import { buildAutomationWebhookPayload } from "./automation-webhook-payload";
import { relatedStatusTarget } from "./automation-related-status";
import { CreateRecordActionError, NothingToCopyError, needsLinkedCreate, referenceMappingKeys, runLinkedCreateRecord } from "./automation-create-record";

/**
 * Stage 16 — Automations Engine (runtime).
 *
 * Subscribes to the in-process event bus and, for each entity event, runs the
 * entity's active automations whose trigger matches and whose conditions hold.
 * Actions run AS THE SYSTEM (admin-authoritative): they bypass the initiating
 * user's RBAC and may move a record into any status, overriding the «Процессы»
 * transition graph. A periodic scheduler additionally evaluates date triggers.
 *
 * Cascade safety: automations write records, which emit events, which can fire
 * more automations. An {@link AsyncLocalStorage} context carries a depth counter
 * (hard max) and a per-chain visited set so the same automation never re-fires
 * on the same record within one cascade, and runaway loops are capped.
 *
 * Everything here is best-effort: an automation failure is logged to the run log
 * and never rolls back or breaks the user mutation that triggered it.
 */

const MAX_CASCADE_DEPTH = 8;

interface CascadeContext {
  depth: number;
  /** `${automationId}:${recordId}` keys already run in this cascade. */
  chain: Set<string>;
}

const cascade = new AsyncLocalStorage<CascadeContext>();

type Log = { error: (obj: unknown, msg?: string) => void };

// ---------------------------------------------------------------------------
// Run log (best-effort)
// ---------------------------------------------------------------------------

interface RunLogInput {
  automationId: number;
  entityId: number;
  recordId: number | null;
  status: "success" | "error" | "skipped";
  triggerName?: string | null;
  detail?: Record<string, unknown>;
  dedupeKey?: string | null;
}

async function writeRun(input: RunLogInput, log: Log): Promise<void> {
  try {
    const values = {
      automationId: input.automationId,
      entityId: input.entityId,
      recordId: input.recordId,
      status: input.status,
      triggerName: input.triggerName ?? null,
      detailJson: input.detail ?? {},
      dedupeKey: input.dedupeKey ?? null,
    };
    if (input.dedupeKey != null) {
      // Deduped runs (date scheduler): the claim row already exists — record the
      // final outcome ON that row so there is exactly one durable row per
      // (automation, record, due instant).
      await db
        .insert(entityAutomationRunsTable)
        .values(values)
        .onConflictDoUpdate({
          target: [
            entityAutomationRunsTable.automationId,
            entityAutomationRunsTable.recordId,
            entityAutomationRunsTable.dedupeKey,
          ],
          targetWhere: sql`${entityAutomationRunsTable.dedupeKey} is not null`,
          set: {
            status: input.status,
            triggerName: input.triggerName ?? null,
            detailJson: input.detail ?? {},
          },
        });
    } else {
      await db.insert(entityAutomationRunsTable).values(values);
    }
  } catch (err) {
    log.error({ err, automationId: input.automationId }, "Failed to write automation run log");
  }
}

// ---------------------------------------------------------------------------
// Condition evaluation (type-aware, in-memory)
// ---------------------------------------------------------------------------

function toNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
  return null;
}

function toTime(v: unknown): number | null {
  if (v == null || v === "") return null;
  const t = new Date(String(v)).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Resolve relation/lookup fields' linked values for a set of base records.
 *
 * Relation/lookup fields store no value in `values_json`; their displayed value
 * is the projected `relatedFieldKey` of the linked record(s), reached through
 * `record_links`. This loads, per base record, the array of those projected
 * values (one entry per link, empty entries dropped) so `evalCondition` can
 * evaluate relation conditions with EXISTS-any semantics — exactly matching the
 * records-query relation filter. Only entity-source relations are resolved here;
 * page-source projections (`relatedPageId`) are read from a different store the
 * engine does not evaluate, so they yield an empty array (condition won't match).
 */
async function loadRelationValues(
  entityId: number,
  recordIds: number[],
  fields: EntityField[],
  onlyFieldKeys?: ReadonlySet<string>,
  reader: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] = db,
): Promise<Map<number, Record<string, string[]>>> {
  const out = new Map<number, Record<string, string[]>>();
  if (recordIds.length === 0) return out;
  const relFields = fields.filter(
    (f) =>
      (f.fieldType === "relation" || f.fieldType === "lookup") &&
      (!onlyFieldKeys || onlyFieldKeys.has(f.fieldKey)) &&
      f.relationConfigJson?.relationId != null &&
      !!f.relationConfigJson?.relatedFieldKey &&
      f.relationConfigJson?.relatedPageId == null,
  );
  if (relFields.length === 0) return out;

  const relationIds = [...new Set(relFields.map((f) => f.relationConfigJson!.relationId as number))];
  const relations = await reader.select().from(relationsTable).where(inArray(relationsTable.id, relationIds));
  const relById = new Map(relations.map((r) => [r.id, r]));

  for (const f of relFields) {
    const cfg = f.relationConfigJson!;
    const relation = relById.get(cfg.relationId as number);
    if (!relation) continue;
    const relatedFieldKey = cfg.relatedFieldKey as string;
    // Which link column points at the base record vs. the linked one. Mirrors
    // record-query's direction logic by the base entity's side of the relation.
    const baseIsSource = relation.sourceEntityId === entityId;
    const baseCol = baseIsSource ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId;
    const linkedCol = baseIsSource ? recordLinksTable.targetRecordId : recordLinksTable.sourceRecordId;
    const lt = alias(entityRecordsTable, "lt");

    let linkRows: { base: number; v: string | null }[];
    try {
      linkRows = await reader
        .select({ base: baseCol, v: sql<string | null>`(${lt.valuesJson} ->> ${relatedFieldKey})` })
        .from(recordLinksTable)
        .innerJoin(lt, eq(lt.id, linkedCol))
        .where(and(eq(recordLinksTable.relationId, relation.id), inArray(baseCol, recordIds)));
    } catch (err) {
      if (reader !== db) throw err;
      logger.error({ err, relationId: relation.id, fieldKey: f.fieldKey }, "Failed to resolve relation values for automation conditions");
      linkRows = [];
    }

    // Seed an empty array for every record so an unlinked record reads as empty.
    for (const rid of recordIds) {
      const rec = out.get(rid) ?? {};
      if (!(f.fieldKey in rec)) rec[f.fieldKey] = [];
      out.set(rid, rec);
    }
    for (const row of linkRows) {
      if (row.v == null || row.v === "") continue;
      const rec = out.get(row.base) ?? {};
      (rec[f.fieldKey] ??= []).push(String(row.v));
      out.set(row.base, rec);
    }
  }
  return out;
}

/**
 * Resolved page-local context for one automation run, keyed by pageId. A page
 * field's stored value lives in `page_record_values` keyed by (pageId,
 * recordId) — never in the record's own `values_json` — so any page operand must
 * be read through here, not through the record's values map.
 */
type PageContext = {
  values: Record<string, unknown>;
  fieldByKey: Map<string, PageField>;
};

/**
 * Load the page-local values + active field defs for a record on the given
 * pages. Only pages actually referenced by the automation are loaded. Missing
 * values → empty map, so a page operand fails closed (empty) rather than
 * throwing.
 */
async function loadPageContexts(
  pageIds: number[],
  recordId: number,
  reader: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] = db,
): Promise<Map<number, PageContext>> {
  const out = new Map<number, PageContext>();
  const unique = [...new Set(pageIds)].filter((id) => Number.isInteger(id));
  if (unique.length === 0) return out;
  const fields = await reader
    .select()
    .from(pageFieldsTable)
    .where(and(inArray(pageFieldsTable.pageId, unique), eq(pageFieldsTable.isActive, true)));
  const rows = await reader
    .select()
    .from(pageRecordValuesTable)
    .where(and(inArray(pageRecordValuesTable.pageId, unique), eq(pageRecordValuesTable.recordId, recordId)));
  const valuesByPage = new Map<number, Record<string, unknown>>();
  for (const r of rows) valuesByPage.set(r.pageId, (r.valuesJson as Record<string, unknown>) ?? {});
  // page_ref fields store nothing on their own page: they show the same
  // record's value of a field on another page. Resolve them here (as system)
  // so conditions and mappings see what the user sees in the table.
  const refFields = fields.filter((f) => f.fieldType === "page_ref");
  const refSourcePages = [...new Set(refFields
    .map((f) => (f.pageRefConfigJson as { sourcePageId?: number } | null)?.sourcePageId)
    .filter((id): id is number => Number.isInteger(id) && !unique.includes(id as number)))];
  if (refSourcePages.length) {
    const extra = await reader
      .select()
      .from(pageRecordValuesTable)
      .where(and(inArray(pageRecordValuesTable.pageId, refSourcePages), eq(pageRecordValuesTable.recordId, recordId)));
    for (const r of extra) valuesByPage.set(r.pageId, (r.valuesJson as Record<string, unknown>) ?? {});
  }
  for (const pid of unique) {
    const pageFields = fields.filter((f) => f.pageId === pid);
    const values = { ...(valuesByPage.get(pid) ?? {}) };
    for (const f of pageFields) {
      if (f.fieldType !== "page_ref") continue;
      const cfg = f.pageRefConfigJson as { sourcePageId?: number; sourceFieldKey?: string } | null;
      if (!cfg?.sourcePageId || !cfg.sourceFieldKey || cfg.sourcePageId === pid) continue;
      const src = valuesByPage.get(cfg.sourcePageId);
      if (src && cfg.sourceFieldKey in src) values[f.fieldKey] = src[cfg.sourceFieldKey];
    }
    out.set(pid, {
      values,
      fieldByKey: new Map(pageFields.map((f) => [f.fieldKey, f])),
    });
  }
  return out;
}

/** True when `record` satisfies a single condition. */
function evalCondition(
  cond: AutomationCondition,
  values: Record<string, unknown>,
  statusId: number | null,
  fieldByKey: Map<string, EntityField>,
  triggerValues: Record<string, unknown>,
  pageContexts: Map<number, PageContext>,
): boolean {
  const isStatus = cond.fieldKey === CONDITION_STATUS_KEY;
  if (cond.fieldKey === "__labels__" && cond.fieldSource !== "page") {
    const labels = Array.isArray(values.__labels__) ? values.__labels__ as string[] : [];
    const wanted = String(cond.value ?? "").trim();
    if (cond.operator === "empty") return labels.length === 0;
    if (cond.operator === "notEmpty") return labels.length > 0;
    if (cond.operator === "eq" || cond.operator === "contains") return labels.includes(wanted);
    if (cond.operator === "neq") return !labels.includes(wanted);
    return false;
  }
  // A page-sourced condition reads its operand from a page-local field
  // (pageId + fieldKey), resolved via the pre-loaded page context. Its type
  // comes from the page field def. Relation/lookup page fields are unstored, so
  // they fail closed (empty). Only top-level conditions carry `fieldSource:
  // "page"`; `update_records_where` matches reject it server-side.
  if (cond.fieldSource === "page") {
    const ctx = cond.pageId != null ? pageContexts.get(cond.pageId) : undefined;
    const pf = ctx?.fieldByKey.get(cond.fieldKey);
    const pType = pf?.fieldType ?? "text";
    const pActual =
      pType === "relation" || pType === "lookup" || pType === "function"
        ? undefined
        : ctx?.values[cond.fieldKey];
    return evalScalarCondition(cond, pActual, pType, triggerValues);
  }
  const actual = isStatus ? statusId : values[cond.fieldKey];
  const field = fieldByKey.get(cond.fieldKey);
  const type = isStatus ? "status" : field?.fieldType ?? "text";
  return evalScalarCondition(cond, actual, type, triggerValues, isStatus);
}

/**
 * Compare a single already-resolved operand (`actual`) against the condition,
 * for a field of `type`. Shared by entity-field conditions and page-field
 * conditions so both use identical operator/coercion semantics.
 */
function evalScalarCondition(
  cond: AutomationCondition,
  actual: unknown,
  type: string,
  triggerValues: Record<string, unknown>,
  isStatus = false,
): boolean {
  // The comparison value is either a fixed literal or pulled from the TRIGGERING
  // record's field (`valueSource: "field"`), resolved here at run time. The
  // resolved raw value is then compared exactly like a literal would be. A
  // relation/lookup projection in `triggerValues` is a string[]; collapse it to
  // its first entry so a scalar comparison still works.
  let condValue = cond.value;
  if (cond.valueSource === "field") {
    const tv = cond.valueFieldKey ? triggerValues[cond.valueFieldKey] : undefined;
    condValue = Array.isArray(tv) ? tv[0] : tv;
  }

  // Relation / lookup fields have no value in `values_json`: their value is the
  // projected `relatedFieldKey` of the linked record(s), pre-resolved by
  // `loadRelationValues` into `values[fieldKey]` as a string[] (one entry per
  // link). Matching uses EXISTS-any semantics, identical to the records query's
  // relation filter, so a condition holds when ANY linked value matches.
  if (type === "relation" || type === "lookup") {
    const arr = Array.isArray(actual) ? (actual as unknown[]).map((x) => String(x)).filter((s) => s !== "") : [];
    switch (cond.operator) {
      case "empty":
        return arr.length === 0;
      case "notEmpty":
        return arr.length > 0;
      case "eq":
        return arr.includes(String(condValue ?? ""));
      case "neq":
        return !arr.includes(String(condValue ?? ""));
      case "contains": {
        const needle = String(condValue ?? "").toLowerCase();
        return arr.some((v) => v.toLowerCase().includes(needle));
      }
      default:
        return false; // ordering operators are not meaningful for relations
    }
  }

  switch (cond.operator) {
    case "empty":
      return isEmpty(actual);
    case "notEmpty":
      return !isEmpty(actual);
    case "eq":
    case "neq": {
      let equal: boolean;
      if (isStatus || type === "number") {
        equal = toNumber(actual) === toNumber(condValue);
      } else {
        equal = String(actual ?? "") === String(condValue ?? "");
      }
      return cond.operator === "eq" ? equal : !equal;
    }
    case "contains":
      return String(actual ?? "").toLowerCase().includes(String(condValue ?? "").toLowerCase());
    case "gt":
    case "lt":
    case "gte":
    case "lte": {
      const useTime = type === "date" || type === "datetime";
      const a = useTime ? toTime(actual) : toNumber(actual);
      const b = useTime ? toTime(condValue) : toNumber(condValue);
      if (a == null || b == null) return false;
      if (cond.operator === "gt") return a > b;
      if (cond.operator === "lt") return a < b;
      if (cond.operator === "gte") return a >= b;
      return a <= b;
    }
    default:
      return false;
  }
}

export async function interactiveConditionsMatch(
  automation: EntityAutomation,
  record: typeof entityRecordsTable.$inferSelect,
  fields: EntityField[],
  reader: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] = db,
) {
  // Unlike background dispatch, malformed conditions must never become an empty rule.
  const conditions = automationConditionSchema.array().parse(automation.conditionsJson);
  const relationValues = await loadRelationValues(record.entityId, [record.id], fields, undefined, reader);
  const values = { ...(record.valuesJson as Record<string, unknown>), ...(relationValues.get(record.id) ?? {}),
    __labels__: record.labels ?? [] };
  const pages = await loadPageContexts(conditions.flatMap(c => c.fieldSource === "page" && c.pageId ? [c.pageId] : []), record.id, reader);
  return evalConditions(conditions, values, record.statusId, new Map(fields.map(f => [f.fieldKey, f])),
    automation.conditionConjunction === "or" ? "or" : "and", values, pages);
}

export function evalConditions(
  conditions: AutomationCondition[],
  values: Record<string, unknown>,
  statusId: number | null,
  fieldByKey: Map<string, EntityField>,
  conjunction: "and" | "or" = "and",
  /**
   * Values of the record that fired the automation. For top-level conditions
   * this is the same record being tested; for an `update_records_where` match it
   * is the triggering record (distinct from each candidate target row). Used to
   * resolve conditions whose `valueSource` is "field".
   */
  triggerValues: Record<string, unknown> = values,
  /**
   * Page-local contexts for any `fieldSource: "page"` conditions. Empty for
   * `update_records_where` matches — those reject page conditions server-side,
   * so a page operand there fails closed.
   */
  pageContexts: Map<number, PageContext> = new Map(),
): boolean {
  if (conditions.length === 0) return true;
  const test = (c: AutomationCondition) => evalCondition(c, values, statusId, fieldByKey, triggerValues, pageContexts);
  return conjunction === "or" ? conditions.some(test) : conditions.every(test);
}

// ---------------------------------------------------------------------------
// System record writes (bypass RBAC + workflow; still type-validated)
// ---------------------------------------------------------------------------

/**
 * Create a record as the system. Returns the new record id, or null on failure
 * (logged). Emits EVENT_RECORD_CREATED so downstream automations can cascade.
 */
export async function systemCreateRecord(
  entityId: number,
  partialValues: Record<string, unknown>,
  statusIdInput: number | null | undefined,
  actorUserId: number | null,
  log: Log,
): Promise<number | null> {
  try {
    const fields = await loadActiveFields(entityId);
    const activeKeys = new Set(fields.map((f) => f.fieldKey));
    const incoming: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(partialValues)) {
      if (activeKeys.has(k)) incoming[k] = v;
    }
    const gdrive = await isGoogleDriveModuleEnabled();
    const result = validateValues(fields, incoming, gdrive);
    if ("error" in result) {
      log.error({ entityId, error: result.error }, "Automation create_record validation failed");
      return null;
    }
    const userRefErr = await validateUserRefs(fields, result.values);
    if (userRefErr) {
      log.error({ entityId, error: userRefErr }, "Automation create_record user-ref invalid");
      return null;
    }
    const depErr = await checkDependentValues(entityId, fields, result.values);
    if (depErr) {
      log.error({ entityId, error: depErr }, "Automation create_record dependent-value invalid");
      return null;
    }
    const validationErr = checkValidationRules(fields, result.values);
    if (validationErr) {
      log.error({ entityId, error: validationErr }, "Automation create_record validation-rule violation");
      return null;
    }

    let statusId: number | null;
    if (statusIdInput === undefined) {
      statusId = await defaultStatusId(entityId);
    } else if (statusIdInput === null) {
      statusId = null;
    } else if (await statusBelongsToEntity(statusIdInput, entityId)) {
      statusId = statusIdInput;
    } else {
      log.error({ entityId, statusIdInput }, "Automation create_record status not in entity");
      return null;
    }

    const keyFields = fields.filter((f) => f.isKey);
    const record = await db.transaction(async (tx) => {
      const lockedUserRefErr = await validateUserRefs(fields, result.values, tx);
      if (lockedUserRefErr) throw new Error(lockedUserRefErr);
      await lockAndValidateGdriveFileReferences(tx, {}, result.values);
      if (keyFields.length > 0) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(${UNIQUE_KEY_LOCK_NS}, ${entityId})`);
        const dup = await checkUniqueKeys(tx, entityId, keyFields, result.values);
        if (dup) throw new UniqueKeyError(dup);
      }
      const [rec] = await tx
        .insert(entityRecordsTable)
        .values({ entityId, valuesJson: result.values, statusId, statusChangedAt: new Date() })
        .returning();
      if (!rec) throw new Error("Failed to create record");
      return rec;
    });

    const entries: InsertAuditLog[] = [];
    for (const f of fields) {
      const v = auditStr(result.values[f.fieldKey]);
      if (v !== null) entries.push({ entityId, recordId: record.id, fieldKey: f.fieldKey, oldValue: null, newValue: v, userId: actorUserId });
    }
    if (statusId != null) entries.push({ entityId, recordId: record.id, fieldKey: AUDIT_STATUS, oldValue: null, newValue: String(statusId), userId: actorUserId });
    if (entries.length === 0) entries.push({ entityId, recordId: record.id, fieldKey: AUDIT_CREATED, oldValue: null, newValue: null, userId: actorUserId });
    await writeAudit(entries, logger);

    // Same create-time page-field defaults as the user-facing create route.
    await applyPageFieldDefaults(entityId, record.id, logger);

    await emitEvent(
      { eventName: EVENT_RECORD_CREATED, entityId, recordId: record.id, payload: { actorUserId, statusId: record.statusId } },
      logger,
    );
    return record.id;
  } catch (err) {
    if (err instanceof UniqueKeyError) {
      log.error({ entityId, error: err.message }, "Automation create_record duplicate key");
      return null;
    }
    log.error({ err, entityId }, "Automation create_record failed");
    return null;
  }
}

/**
 * Update a record as the system. `partialValues` are merged over the stored
 * values; `statusId` (when provided) is set DIRECTLY, overriding «Процессы».
 * Emits EVENT_RECORD_UPDATED / EVENT_STATUS_CHANGED so cascades flow.
 */
export async function systemUpdateRecord(
  recordId: number,
  partialValues: Record<string, unknown> | undefined,
  statusIdInput: number | null | undefined,
  actorUserId: number | null,
  log: Log,
  options?: {
    transaction?: Parameters<Parameters<typeof db.transaction>[0]>[0];
    afterCommit?: (() => Promise<void>)[];
    requireEmptyFieldKey?: string;
    documentSlot?: {key:string;typeId:string;id:string;overwrite:"replace"|"error"};
    onLockedPreviousValues?: (values: Readonly<Record<string, unknown>>) => void;
    labelChange?: { type: "add_label" | "remove_label"; label: string };
  },
): Promise<boolean> {
  try {
    // A caller-owned transaction already holds a pool connection. Every read,
    // including metadata preflight, must use it: a second pooled query can
    // starve forever when concurrent actions occupy all pool connections.
    const exec = options?.transaction ?? db;
    let [existing] = await exec
      .select()
      .from(entityRecordsTable)
      .where(eq(entityRecordsTable.id, recordId))
      .limit(1);
    if (!existing) return false;
    const entityId = existing.entityId;
    const fields = await loadActiveFields(entityId, exec);
    let existingValues = (existing.valuesJson as Record<string, unknown>) ?? {};

    const update: { valuesJson?: Record<string, unknown>; statusId?: number | null; statusChangedAt?: Date; archiveExempt?: boolean; labels?: string[] } = {};

    const hasValues = partialValues !== undefined && Object.keys(partialValues).length > 0;
    const slot=options?.documentSlot;
    if (slot && (!fields.some(f=>f.fieldKey===slot.key && f.fieldType==='files') || !partialValues?.[slot.key])) return false;
    const mergedField = (key:string, current:Record<string,unknown>) => {
      if (slot && key===slot.key) return attachGeneratedFile(current[key], partialValues![key],slot.typeId,slot.id,slot.overwrite);
      return key in partialValues! ? partialValues![key] : current[key];
    };
    if (hasValues) {
      const candidate: Record<string, unknown> = {};
      for (const f of fields) {
        candidate[f.fieldKey] = mergedField(f.fieldKey, existingValues);
      }
      const gdrive = await isGoogleDriveModuleEnabled(exec);
      // System writes enforce required-ness only for the fields the automation
      // itself sets: a pre-existing empty required field (e.g. legacy imported
      // records) must not silently block an unrelated automation update.
      const result = validateValues(fields, candidate, gdrive, existingValues, new Set(Object.keys(partialValues!)));
      if ("error" in result) {
        log.error({ recordId, error: result.error }, "Automation set_field validation failed");
        return false;
      }
      const userRefErr = await validateUserRefs(fields, result.values, options?.transaction);
      if (userRefErr) {
        log.error({ recordId, error: userRefErr }, "Automation set_field user-ref invalid");
        return false;
      }
      const depErr = await checkDependentValues(entityId, fields, result.values, recordId, options?.transaction);
      if (depErr) {
        log.error({ recordId, error: depErr }, "Automation set_field dependent-value invalid");
        return false;
      }
      const validationErr = checkValidationRules(fields, result.values);
      if (validationErr) {
        log.error({ recordId, error: validationErr }, "Automation set_field validation-rule violation");
        return false;
      }
      const immErr = checkImmutableFields(fields, result.values, existingValues);
      if (immErr) {
        log.error({ recordId, error: immErr }, "Automation set_field immutable-field violation");
        return false;
      }
      update.valuesJson = result.values;
    }

    let statusChanging = statusIdInput !== undefined && (statusIdInput ?? null) !== (existing.statusId ?? null);
    if (statusIdInput !== undefined) {
      if (statusIdInput === null) {
        update.statusId = null;
      } else if (await statusBelongsToEntity(statusIdInput, entityId, exec)) {
        update.statusId = statusIdInput;
      } else {
        log.error({ recordId, statusIdInput }, "Automation change_status not in entity");
        return false;
      }
    }
    if (statusChanging) {
      update.statusChangedAt = new Date();
      update.archiveExempt = false;
    }

    if (Object.keys(update).length === 0 && !options?.labelChange) return false;
    let labelNoop = false;
    let valueNoop = false;

    const keyFields = fields.filter((f) => f.isKey);
    const write = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => {
      if(options?.labelChange){
        await lockStatusTagReferences(tx);
        const id=Number(options.labelChange.label);
        if(!Number.isSafeInteger(id)||id<=0)throw new Error("Choose a global record tag");
        const [tag]=await tx.select().from(tagsTable).where(eq(tagsTable.id,id)).limit(1);
        if(!tag?.applicableTo.includes("records"))throw new Error("Tag does not apply to records");
      }
      // The automation must merge over the row it is about to write, not a
      // snapshot read while an interactive editor was saving. Lock first, then
      // repeat the value-dependent checks against that locked state. This is a
      // rebase (unrelated user cells survive), not a CAS rejection/retry.
      const [locked] = await tx
        .select()
        .from(entityRecordsTable)
        .where(eq(entityRecordsTable.id, recordId))
        .for("update");
      if (!locked) return undefined;
      existing = locked;
      if (options?.labelChange) {
        const { type, label: rawLabel } = options.labelChange;
        const label = rawLabel.trim();
        if (!label || label.length > 80) throw new Error("Invalid record label");
        const before = locked.labels ?? [];
        const after = type === "add_label" ? [...new Set([...before, label])] : before.filter(v => v !== label);
        if (after.length > 50) throw new Error("A record may have at most 50 labels");
        if (JSON.stringify(before) === JSON.stringify(after)) { labelNoop = true; return locked; }
        update.labels = after;
      }
      const lockedValues = (locked.valuesJson as Record<string, unknown>) ?? {};
      if (options?.requireEmptyFieldKey && lockedValues[options.requireEmptyFieldKey] != null && lockedValues[options.requireEmptyFieldKey] !== "") {
        return undefined;
      }
      options?.onLockedPreviousValues?.(lockedValues);
      existingValues = lockedValues;
      if (hasValues) {
        const candidate: Record<string, unknown> = {};
        for (const f of fields) {
          candidate[f.fieldKey] = mergedField(f.fieldKey, lockedValues);
        }
        const result = validateValues(fields, candidate, await isGoogleDriveModuleEnabled(tx), lockedValues, new Set(Object.keys(partialValues!)));
        if ("error" in result) throw new Error(`Automation set_field validation failed: ${result.error}`);
        const userRefErr = await validateUserRefs(fields, result.values, tx);
        if (userRefErr) throw new Error(`Automation set_field user-ref invalid: ${userRefErr}`);
        const depErr = await checkDependentValues(entityId, fields, result.values, recordId, tx);
        if (depErr) throw new Error(`Automation set_field dependent-value invalid: ${depErr}`);
        const validationErr = checkValidationRules(fields, result.values);
        if (validationErr) throw new Error(`Automation set_field validation-rule violation: ${validationErr}`);
        const immErr = checkImmutableFields(fields, result.values, lockedValues);
        if (immErr) throw new Error(`Automation set_field immutable-field violation: ${immErr}`);
        update.valuesJson = result.values;
        await lockAndValidateGdriveFileReferences(tx, lockedValues, update.valuesJson);
      }
      statusChanging = statusIdInput !== undefined && (statusIdInput ?? null) !== (locked.statusId ?? null);
      if (statusChanging) {
        update.statusChangedAt = new Date();
        update.archiveExempt = false;
      } else {
        delete update.statusChangedAt;
        delete update.archiveExempt;
      }
      // A system write that changes nothing (same values, same status, no tag
      // change) must not touch the row: the version trigger would otherwise
      // advance the version and turn every open editor of this row stale.
      if (!update.labels && !statusChanging) {
        const nextValues = update.valuesJson;
        const valuesSame = nextValues === undefined || [...new Set([...Object.keys(lockedValues), ...Object.keys(nextValues)])]
          .every((key) => JSON.stringify(lockedValues[key] ?? null) === JSON.stringify(nextValues[key] ?? null));
        if (valuesSame) { valueNoop = true; return locked; }
      }
      if (keyFields.length > 0 && update.valuesJson !== undefined) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(${UNIQUE_KEY_LOCK_NS}, ${entityId})`);
        const dup = await checkUniqueKeys(tx, entityId, keyFields, update.valuesJson, recordId);
        if (dup) throw new UniqueKeyError(dup);
      }
      const [rec] = await tx.update(entityRecordsTable).set(update)
        .where(eq(entityRecordsTable.id, recordId)).returning();
      return rec;
    };
    const record = options?.transaction ? await write(options.transaction) : await db.transaction(write);
    if (!record) return false;
    if (labelNoop || valueNoop) return true;

    const entries: InsertAuditLog[] = [];
    let changedFields: string[] = [];
    if (update.labels) {
      changedFields.push("__labels__");
      entries.push({ entityId, recordId, fieldKey: "__labels__", oldValue: JSON.stringify(existing.labels), newValue: JSON.stringify(record.labels), userId: actorUserId });
    }
    if (update.valuesJson !== undefined) {
      const after = record.valuesJson as Record<string, unknown>;
      for (const c of diffValues(existingValues, after, fields.map((f) => f.fieldKey))) {
        entries.push({ entityId, recordId: record.id, ...c, userId: actorUserId });
        changedFields.push(c.fieldKey);
      }
    }
    if (statusChanging) {
      entries.push({
        entityId,
        recordId: record.id,
        fieldKey: AUDIT_STATUS,
        oldValue: existing.statusId != null ? String(existing.statusId) : null,
        newValue: record.statusId != null ? String(record.statusId) : null,
        userId: actorUserId,
      });
    }
    if (options?.transaction) {
      if (entries.length) await options.transaction.insert(auditLogTable).values(entries);
    } else {
      await writeAudit(entries, logger);
    }

    const events: EventInput[] = [
      { eventName: EVENT_RECORD_UPDATED, entityId, recordId: record.id, payload: { actorUserId, changedFields, version: record.version } },
    ];
    if (statusChanging) {
      events.push({
        eventName: EVENT_STATUS_CHANGED,
        entityId,
        recordId: record.id,
        payload: { actorUserId, from: existing.statusId ?? null, to: record.statusId ?? null, version: record.version },
      });
    }
    if (options?.afterCommit) options.afterCommit.push(() => emitEvent(events, logger));
    else await emitEvent(events, logger);
    return true;
  } catch (err) {
    if (options?.transaction) throw err;
    if (err instanceof UniqueKeyError) {
      log.error({ recordId, error: err.message }, "Automation update duplicate key");
      return false;
    }
    log.error({ err, recordId }, "Automation update failed");
    return false;
  }
}

/** Snapshot direct links once, lock targets in ID order, and commit all or none. */
export async function systemSetRelatedStatus(
  entityId: number,
  recordId: number,
  action: Extract<AutomationAction, { type: "set_related_status" }>,
  actorUserId: number | null,
  log: Log,
): Promise<{ ok: boolean; matched: number; error?: string }> {
  let matched = 0;
  const afterCommit: (() => Promise<void>)[] = [];
  try {
    await db.transaction(async (tx) => {
      // Nonblocking metadata locks fail closed instead of inverting writer lock order.
      const [relation] = await tx.select().from(relationsTable).where(eq(relationsTable.id, action.relationId)).for("share", { noWait: true });
      if (!relation) throw new Error("Related status relation no longer exists");
      const target = relatedStatusTarget(relation, entityId, action.relationDirection);
      const [status] = await tx.select().from(entityStatusesTable).where(and(eq(entityStatusesTable.id, action.statusId), eq(entityStatusesTable.entityId, target.entityId))).for("share", { noWait: true });
      if (!status) throw new Error("Status does not belong to related entity");
      const links = await tx.select().from(recordLinksTable).where(and(
        eq(recordLinksTable.relationId, action.relationId),
        eq(target.forward ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId, recordId),
      ));
      const ids = [...new Set(links.map((link) => target.forward ? link.targetRecordId : link.sourceRecordId))].sort((a, b) => a - b);
      matched = ids.length;
      const lockIds = [...new Set([recordId, ...ids])].sort((a, b) => a - b);
      const rows = await tx.select().from(entityRecordsTable).where(inArray(entityRecordsTable.id, lockIds)).orderBy(asc(entityRecordsTable.id)).for("update", { noWait: true });
      const byId = new Map(rows.map((row) => [row.id, row]));
      if (byId.get(recordId)?.entityId !== entityId) throw new Error("Trigger record entity changed or record deleted");
      for (const id of ids) {
        const row = byId.get(id);
        if (!row || row.entityId !== target.entityId) throw new Error("Linked record does not belong to related entity");
        if (row.statusId === action.statusId) continue;
        if (!await systemUpdateRecord(id, undefined, action.statusId, actorUserId, log, { transaction: tx, afterCommit })) {
          throw new Error(`Related status validation failed for record ${id}`);
        }
      }
    });
    for (const publish of afterCommit) await publish();
    return { ok: true, matched };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error({ error: message, relationId: action.relationId }, "Related status action failed");
    return { ok: false, matched, error: message };
  }
}

// ---------------------------------------------------------------------------
// Webhook (SSRF-guarded)
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Action execution
// ---------------------------------------------------------------------------

/** First non-empty language of a multilingual JSONB value (ru → en → he). */
function pickML(raw: unknown): string {
  const m = (raw ?? {}) as { ru?: string; en?: string; he?: string };
  return m.ru || m.en || m.he || "";
}

/** Render one source field's raw value as human-readable display text. */
function formatDisplayValue(
  field: EntityField,
  value: unknown,
  userNames: Map<number, string>,
): string {
  if (value == null || value === "") return "";
  if (field.fieldType === "user") {
    if (Array.isArray(value)) return value.map((v) => (typeof v === "number" ? userNames.get(v) ?? "" : String(v))).filter(Boolean).join(", ");
    return typeof value === "number" ? userNames.get(value) ?? "" : String(value);
  }
  if (Array.isArray(value)) return value.map((v) => String(v)).filter((s) => s !== "").join(", ");
  if (typeof value === "boolean") return value ? "Да" : "Нет";
  return String(value);
}

/**
 * Build a `{key → display text}` map for the triggering record, used to
 * interpolate `combined` mapping templates. Resolves the record's status name
 * (`__status__`), user references to names, and joins multi-value fields.
 */
async function buildDisplayValues(ctx: {
  entityId: number;
  values: Record<string, unknown>;
  statusId: number | null;
}): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const fields = await loadActiveFields(ctx.entityId);

  if (ctx.statusId != null) {
    const [st] = await db.select().from(entityStatusesTable).where(eq(entityStatusesTable.id, ctx.statusId)).limit(1);
    if (st) out[CONDITION_STATUS_KEY] = pickML(st.nameJson);
  }

  const userIds = new Set<number>();
  for (const f of fields) {
    if (f.fieldType !== "user") continue;
    const v = ctx.values[f.fieldKey];
    if (typeof v === "number") userIds.add(v);
    else if (Array.isArray(v)) for (const x of v) if (typeof x === "number") userIds.add(x);
  }
  const userNames = new Map<number, string>();
  if (userIds.size > 0) {
    const us = await db.select().from(usersTable).where(inArray(usersTable.id, [...userIds]));
    for (const u of us) userNames.set(u.id, [u.firstName, u.lastName].filter(Boolean).join(" ").trim() || u.email);
  }

  for (const f of fields) {
    out[f.fieldKey] = formatDisplayValue(f, ctx.values[f.fieldKey], userNames);
  }
  return out;
}

/** Replace `{key}` placeholders in a template with resolved display values. */
function interpolateTemplate(template: string, display: Record<string, string>): string {
  return template.replace(/\{([^{}]+)\}/g, (_m, key: string) => display[key.trim()] ?? "");
}

type MappingCtx = {
  entityId: number;
  recordId: number;
  values: Record<string, unknown>;
  statusId: number | null;
  /** App-configured context shared by all formula mappings in this run. */
  formulaOptions: FormulaEvaluationOptions;
  /** Page contexts of the TRIGGERING record, for `sourceFieldSource: "page"`. */
  pageContexts?: Map<number, PageContext>;
};

/** Resolve all structured formula sources for the triggering row AS SYSTEM. */
async function withSystemFormulaInputs(ctx: MappingCtx): Promise<MappingCtx> {
  const entityFields = await loadActiveFields(ctx.entityId);
  const pageFields = [...(ctx.pageContexts?.values() ?? [])].flatMap((page) => [...page.fieldByKey.values()]);
  const merged = await mergeLinkedFormulaInputs({
    entityId: ctx.entityId,
    rows: [{ id: ctx.recordId, values: ctx.values }],
    fields: [...entityFields, ...pageFields],
    permissions: systemFormulaPermissions,
  });
  return { ...ctx, values: merged.get(ctx.recordId) ?? ctx.values };
}

/** Formula defs of the `function`-type fields in a field list (entity or page). */
function formulaDefsOf(
  fields: Array<{ fieldKey: string; fieldType: string; formulaConfigJson?: unknown }>,
): FormulaFieldDef[] {
  return fields
    .filter((f) => f.fieldType === "function")
    .map((f) => ({
      key: f.fieldKey,
      expression: String((f.formulaConfigJson as { expression?: unknown } | null)?.expression ?? ""),
    }));
}

/**
 * Resolve one mapping to the value it would write. `has: false` means "nothing to
 * write" (a fail-closed source: a missing entity field, or an unstored/absent page
 * field). `displayRef` lazily caches the display-value map for `combined` templates.
 */
async function resolveMappingValue(
  m: AutomationMapping,
  ctx: MappingCtx,
  displayRef: { display: Record<string, string> | null },
): Promise<{ has: boolean; value: unknown }> {
  if (m.sourceType === "field") {
    // A page-sourced mapping reads the value from a page-local field of the
    // triggering record (sourcePageId + sourceFieldKey). Only meaningful for
    // sourceType "field"; validated server-side. Relation/lookup page fields
    // are unstored → nothing is mapped (fail closed). FUNCTION (formula)
    // fields — entity or page-local — are computed on the fly below.
    if (m.sourceFieldSource === "page") {
      const ctxPage = m.sourcePageId != null ? ctx.pageContexts?.get(m.sourcePageId) : undefined;
      const pf = m.sourceFieldKey ? ctxPage?.fieldByKey.get(m.sourceFieldKey) : undefined;
      const pType = pf?.fieldType ?? "text";
      if (m.sourceFieldKey && ctxPage && pType === "function") {
        // A page-local formula may reference both entity fields and other
        // page-local fields (and other formulas on either side). Scope: page
        // values shadow entity values on key collision; formula defs from both.
        const entityFields = await loadActiveFields(ctx.entityId);
        const defs = [
          ...formulaDefsOf(entityFields),
          ...formulaDefsOf([...ctxPage.fieldByKey.values()]),
        ];
        const scope = buildQualifiedFormulaScope({
          entityId: ctx.entityId,
          entityValues: ctx.values,
          entityFormulas: formulaDefsOf(entityFields),
          pageId: m.sourcePageId,
          pageValues: ctxPage.values,
          pageFormulas: formulaDefsOf([...ctxPage.fieldByKey.values()]),
          formulaOptions: ctx.formulaOptions,
        });
        return { has: true, value: scope[m.sourceFieldKey] ?? null };
      }
      if (
        m.sourceFieldKey &&
        ctxPage &&
        pType !== "relation" &&
        pType !== "lookup" &&
        pType !== "function" &&
        m.sourceFieldKey in ctxPage.values
      ) {
        return { has: true, value: ctxPage.values[m.sourceFieldKey] };
      }
      return { has: false, value: undefined };
    }
    if (m.sourceFieldKey && m.sourceFieldKey in ctx.values) {
      return { has: true, value: ctx.values[m.sourceFieldKey] };
    }
    if (m.sourceFieldKey) {
      // Not stored: compute a function (formula) entity field on the fly so a
      // formula like "Стоимость производства" can be copied by an automation.
      const entityFields = await loadActiveFields(ctx.entityId);
      const def = entityFields.find((f) => f.fieldKey === m.sourceFieldKey);
      if (def?.fieldType === "function") {
        const scope = buildQualifiedFormulaScope({
          entityId: ctx.entityId,
          entityValues: ctx.values,
          entityFormulas: formulaDefsOf(entityFields),
          formulaOptions: ctx.formulaOptions,
        });
        return { has: true, value: scope[m.sourceFieldKey] ?? null };
      }
    }
    return { has: false, value: undefined };
  }
  if (m.sourceType === "combined") {
    if (!displayRef.display) displayRef.display = await buildDisplayValues(ctx);
    return { has: true, value: interpolateTemplate(typeof m.value === "string" ? m.value : "", displayRef.display) };
  }
  return { has: true, value: m.value };
}

/**
 * Build the `{entityFieldKey → value}` patch from mappings that target an ENTITY
 * field (targetFieldSource !== "page"). Page-target mappings are ignored here
 * (they are applied per matched record via {@link buildPageTargetWrites}).
 */
async function buildMappedValues(
  mapping: AutomationMapping[],
  ctx: MappingCtx,
): Promise<Record<string, unknown>> {
  ctx = await withSystemFormulaInputs(ctx);
  const out: Record<string, unknown> = {};
  const displayRef: { display: Record<string, string> | null } = { display: null };
  for (const m of mapping) {
    if (m.targetFieldSource === "page") continue;
    const r = await resolveMappingValue(m, ctx, displayRef);
    if (r.has) out[m.targetFieldKey] = r.value;
  }
  return out;
}

type PageTargetWrite = { targetPageId: number; targetFieldKey: string; value: unknown };

/**
 * Resolve mappings that target a PAGE field (targetFieldSource "page") into a list
 * of page writes. Applied per matched record by `update_records_where` via
 * `systemSetPageValue`, which re-verifies the page is a mirror of the target entity.
 */
async function buildPageTargetWrites(
  mapping: AutomationMapping[],
  ctx: MappingCtx,
): Promise<PageTargetWrite[]> {
  ctx = await withSystemFormulaInputs(ctx);
  const out: PageTargetWrite[] = [];
  const displayRef: { display: Record<string, string> | null } = { display: null };
  for (const m of mapping) {
    if (m.targetFieldSource !== "page" || m.targetPageId == null) continue;
    const r = await resolveMappingValue(m, ctx, displayRef);
    if (r.has) out.push({ targetPageId: m.targetPageId, targetFieldKey: m.targetFieldKey, value: r.value });
  }
  return out;
}

/**
 * Set a single page-local field value AS THE SYSTEM (bypasses RBAC), for the
 * triggering record on `pageId`. Validates the value against the page's active
 * field defs, merges it onto the stored map, writes `page_record_values`, and
 * emits EVENT_PAGE_FIELD_SAVED so a `page_field_changed` automation can cascade.
 * Returns false (logged) if the page/field is invalid or the value is rejected.
 */
async function systemSetPageValue(
  pageId: number,
  recordId: number,
  fieldKey: string,
  value: unknown,
  entityId: number,
  actorUserId: number | null,
  log: Log,
): Promise<boolean> {
  try {
    // Runtime hard boundary (fail closed): the target page MUST still be a
    // mirror page of THIS automation's entity. Metadata can drift after the
    // automation was saved (page retyped, mirror re-pointed, page deleted), so
    // re-verify here rather than trusting the stored targetPageId — otherwise an
    // AS SYSTEM write could land in a foreign page.
    const [page] = await db
      .select({ id: pagesTable.id, mirrorEntityId: pagesTable.mirrorEntityId })
      .from(pagesTable)
      .where(eq(pagesTable.id, pageId));
    if (!page || page.mirrorEntityId !== entityId) {
      log.error({ pageId, entityId }, "systemSetPageValue: page is not a mirror page of the automation entity");
      return false;
    }
    const pageFields = await db
      .select()
      .from(pageFieldsTable)
      .where(and(eq(pageFieldsTable.pageId, pageId), eq(pageFieldsTable.isActive, true)));
    if (!pageFields.some((f) => f.fieldKey === fieldKey)) {
      log.error({ pageId, fieldKey }, "systemSetPageValue: unknown or inactive page field");
      return false;
    }
    // Restrict the stored map to CURRENTLY-active page fields before merging and
    // re-validating. Metadata is mutable: a page field can be deleted or renamed
    // after values were stored, leaving orphan keys behind. validatePageValues
    // rejects unknown keys, so without this an AS-SYSTEM cascade write would fail
    // closed on any sibling record that still carries a stale key it isn't even
    // touching. Orphans self-heal — they are dropped on the next system write.
    const activeKeys = new Set(pageFields.map((f) => f.fieldKey));
    // The merge happens only after locking the current row.  Reading before this
    // transaction would let an automation replace a user's unrelated cell edit.
    const write = await db.transaction(async (tx) => {
      // A missing (pageId, recordId) row cannot be protected by FOR UPDATE.
      // Serialize that case with the same pair lock used by the interactive
      // page-value writer so two writers cannot both merge an empty map.
      await tx.execute(sql`SELECT pg_advisory_xact_lock((${pageId}::bigint << 32) | ${recordId}::bigint)`);
      const [existing] = await tx.select({ id: pageRecordValuesTable.id, valuesJson: pageRecordValuesTable.valuesJson, version: pageRecordValuesTable.version })
        .from(pageRecordValuesTable)
        .where(and(eq(pageRecordValuesTable.pageId, pageId), eq(pageRecordValuesTable.recordId, recordId))).for("update");
      const stored = (existing?.valuesJson as Record<string, unknown> | undefined) ?? {};
      const current: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(stored)) if (activeKeys.has(k)) current[k] = v;
      const result = validatePageValues(pageFields, { ...current, [fieldKey]: value }, await isGoogleDriveModuleEnabled(), current);
      if ("error" in result) throw new Error(result.error);
      const userRefError = await lockAndValidateUserReferences(
        tx,
        referencedUserIds(pageFields, result.values),
      );
      if (userRefError) throw new Error(userRefError);
      await lockAndValidateGdriveFileReferences(tx, current, result.values);
      // Same-value system write: leave the row (and its version) untouched so
      // open editors of this page row do not become stale for nothing.
      if (existing && [...new Set([...Object.keys(stored), ...Object.keys(result.values)])]
        .every((key) => JSON.stringify(stored[key] ?? null) === JSON.stringify(result.values[key] ?? null))) {
        return { current, values: result.values, version: existing.version };
      }
      const [row] = existing
        ? await tx.update(pageRecordValuesTable).set({ valuesJson: result.values }).where(eq(pageRecordValuesTable.id, existing.id)).returning()
        : await tx.insert(pageRecordValuesTable).values({ pageId, recordId, valuesJson: result.values }).returning();
      return { current, values: result.values, version: row!.version };
    });
    // Same recovery guarantee as the user PUT path: a page-local server file
    // replaced/cleared by an automation lands in the file trash (best-effort).
    await trashRemovedPageServerFiles(
      { user: actorUserId != null ? { userId: actorUserId } : null, log },
      entityId,
      pageId,
      recordId,
      write.current,
      write.values,
    );
    const changed =
      JSON.stringify(write.current[fieldKey] ?? null) !== JSON.stringify(write.values[fieldKey] ?? null);
    if (changed) {
      await emitEvent(
        {
          eventName: EVENT_PAGE_FIELD_SAVED,
          entityId,
          recordId,
          payload: { pageId, changedPageFieldKeys: [fieldKey], actorUserId, version: write.version },
        },
        log,
      );
    }
    return true;
  } catch (err) {
    log.error({ err, pageId, recordId, fieldKey }, "systemSetPageValue failed");
    return false;
  }
}

/** Execute one automation's actions in order. Returns a per-action summary. */
type ActionSummary = { type: string; ok: boolean; matched?: number; error?: string; diagnostic?: WebhookDiagnostic; recordIds?: number[]; nothingToCopy?: boolean };

async function runActions(
  actions: AutomationAction[],
  ctx: {
    entityId: number;
    recordId: number;
    values: Record<string, unknown>;
    statusId: number | null;
    actorUserId: number | null;
    /** App-configured context shared by all formula mappings in this run. */
    formulaOptions: FormulaEvaluationOptions;
    /** Page contexts of the triggering record, for page source/target refs. */
    pageContexts: Map<number, PageContext>;
    automationId: number;
    activityTaskId?: number;
    notificationKey: string;
  },
  log: Log,
): Promise<ActionSummary[]> {
  const summary: ActionSummary[] = [];
  for (const [actionIndex, action] of actions.entries()) {
    let ok = false;
    let matched: number | undefined;
    let error: string | undefined;
    let diagnostic: WebhookDiagnostic | undefined;
    let recordIds: number[] | undefined;
    let nothingToCopy = false;
    switch (action.type) {
      case "notify":
      case "create_task": {
        try {
          matched = await runActivityAction(action, { ...ctx, actionIndex });
          ok = true;
        } catch (err) {
          error = String(err);
          log.error({ err, automationId: ctx.automationId, recordId: ctx.recordId }, "Activity action failed");
        }
        break;
      }
      case "set_field":
        // A set_field can target a page-local field of the triggering record
        // (targetFieldSource "page" + targetPageId), written AS SYSTEM.
        if (action.targetFieldSource === "page") {
          ok =
            action.targetPageId != null
              ? await systemSetPageValue(action.targetPageId, ctx.recordId, action.fieldKey, action.value, ctx.entityId, ctx.actorUserId, log)
              : false;
        } else {
          ok = await systemUpdateRecord(ctx.recordId, { [action.fieldKey]: action.value }, undefined, ctx.actorUserId, log);
        }
        break;
      case "change_status":
        ok = await systemUpdateRecord(ctx.recordId, undefined, action.statusId, ctx.actorUserId, log);
        break;
      case "add_label":
      case "remove_label":
        ok = await systemUpdateRecord(ctx.recordId, undefined, undefined, ctx.actorUserId, log, { labelChange: action });
        break;
      case "archive_related_if_all": {
        try {
          const row = await db.transaction(tx => archiveParentIfAll(tx, ctx.entityId, ctx.recordId, action, ctx.actorUserId));
          matched = row ? 1 : 0;
          if (row) await emitEvent({eventName:EVENT_RECORD_UPDATED,entityId:row.entityId,recordId:row.id,
            payload:{actorUserId:ctx.actorUserId,changedFields:["__archived__"],version:row.version}},logger);
          ok = true;
        } catch (err) {
          ok = false;
          error = err instanceof Error ? err.message : String(err);
        }
        break;
      }
      case "set_related_status": {
        const result = await systemSetRelatedStatus(ctx.entityId, ctx.recordId, action, ctx.actorUserId, log);
        ok = result.ok;
        matched = result.matched;
        error = result.error;
        break;
      }
      case "create_record": {
        if (needsLinkedCreate(action)) {
          try {
            const refKeys = referenceMappingKeys(action.mapping ?? [], await loadActiveFields(ctx.entityId), await loadActiveFields(action.targetEntityId));
            const scalar = await buildMappedValues((action.mapping ?? []).filter((m) => !refKeys.has(m.targetFieldKey)), {
              entityId: ctx.entityId, recordId: ctx.recordId, values: ctx.values, statusId: ctx.statusId,
              formulaOptions: ctx.formulaOptions, pageContexts: ctx.pageContexts,
            });
            recordIds = await runLinkedCreateRecord(action, ctx, scalar,
              (tx, lineId, statusId, afterCommit) => systemUpdateRecord(lineId, undefined, statusId, ctx.actorUserId, log, { transaction: tx, afterCommit }), logger);
            ok = true;
          } catch (err) {
            error = err instanceof CreateRecordActionError || err instanceof UniqueKeyError ? err.message : String(err);
            if (err instanceof NothingToCopyError) nothingToCopy = true;
            if (!(err instanceof CreateRecordActionError)) log.error({ err, automationId: ctx.automationId, recordId: ctx.recordId }, "Linked create_record failed");
          }
          break;
        }
        const values = await buildMappedValues(action.mapping ?? [], {
          entityId: ctx.entityId,
          recordId: ctx.recordId,
          values: ctx.values,
          statusId: ctx.statusId,
          formulaOptions: ctx.formulaOptions,
          pageContexts: ctx.pageContexts,
        });
        const id = await systemCreateRecord(action.targetEntityId, values, action.statusId, ctx.actorUserId, log);
        ok = id != null;
        break;
      }
      case "update_records_where": {
        const targetFields = await loadActiveFields(action.targetEntityId);
        const fieldByKey = new Map(targetFields.map((f) => [f.fieldKey, f]));
        const rows = await db
          .select()
          .from(entityRecordsTable)
          // Archived records are INCLUDED on purpose: an automation must keep
          // downstream data consistent even for rows already swept to archive.
          .where(eq(entityRecordsTable.entityId, action.targetEntityId));
        const mapCtx = {
          entityId: ctx.entityId,
          recordId: ctx.recordId,
          values: ctx.values,
          statusId: ctx.statusId,
          formulaOptions: ctx.formulaOptions,
          pageContexts: ctx.pageContexts,
        };
        const mappedValues = await buildMappedValues(action.mapping ?? [], mapCtx);
        // Page-target mappings write a page-local field on a mirror page of the
        // TARGET entity, per matched record, AS SYSTEM. systemSetPageValue
        // re-verifies the page is a mirror of targetEntityId and only emits its
        // change event when the value actually changed, so sibling propagation
        // converges (no infinite cascade).
        const pageWrites = await buildPageTargetWrites(action.mapping ?? [], mapCtx);
        const hasEntityValues = Object.keys(mappedValues).length > 0;
        const relValues = await loadRelationValues(action.targetEntityId, rows.map((r) => r.id), targetFields);
        // Special match key: `__record_id__` compares the candidate row's id to
        // the TRIGGERING record's id ("this record"). eq/neq only; any other
        // operator fails closed (matches nothing). Split out before the normal
        // field-condition evaluation (it is not an entity field).
        const recordIdConds = (action.match ?? []).filter((c) => c.fieldKey === CONDITION_RECORD_ID_KEY);
        const fieldConds = (action.match ?? []).filter((c) => c.fieldKey !== CONDITION_RECORD_ID_KEY);
        let allOk = true;
        matched = 0;
        for (const row of rows) {
          const selfOk = recordIdConds.every((c) =>
            c.operator === "eq" ? row.id === ctx.recordId : c.operator === "neq" ? row.id !== ctx.recordId : false,
          );
          if (!selfOk) continue;
          const rv = { ...((row.valuesJson as Record<string, unknown>) ?? {}), ...(relValues.get(row.id) ?? {}), __labels__: row.labels ?? [] };
          // Match conditions run against each CANDIDATE target row and get NO
          // page context — page operands are rejected there server-side and fail
          // closed here.
          if (!evalConditions(fieldConds, rv, row.statusId ?? null, fieldByKey, "and", ctx.values)) continue;
          matched += 1;
          if (hasEntityValues) {
            const updated = await systemUpdateRecord(row.id, mappedValues, undefined, ctx.actorUserId, log);
            if (!updated) allOk = false;
          }
          for (const pw of pageWrites) {
            const ok2 = await systemSetPageValue(pw.targetPageId, row.id, pw.targetFieldKey, pw.value, action.targetEntityId, ctx.actorUserId, log);
            if (!ok2) allOk = false;
          }
        }
        ok = allOk;
        break;
      }
      case "webhook": {
        let payload: unknown;
        try {
          payload = await buildAutomationWebhookPayload(ctx.entityId, ctx.recordId, action);
        } catch (err) {
          diagnostic = preparationDiagnostic(err);
          // Preserve fail-fast semantics for preparation failures.
          summary.push({ type: action.type, ok: false, diagnostic });
          return summary;
        }
        const delivery = await deliverWebhook(action.url, payload);
        ok = delivery.ok;
        if (!ok) diagnostic = { stage: "delivery", code: delivery.error ?? "network_error",
          ...(delivery.statusCode ? { statusCode: delivery.statusCode } : {}) };
        break;
      }
      case "generate_document": {
        let revisionId: number | undefined;
        try {
          const { automationTemplateRevision } = await import("./automation-template");
          revisionId = await automationTemplateRevision(ctx.entityId, action.revisionId);
          const { generateDocument } = await import("./document-generation");
          await generateDocument({
            revisionId,
            recordId: ctx.recordId,
            actorUserId: ctx.actorUserId,
            output: action.output,
            idempotencyKey: action.idempotencyKey ?? `automation:${ctx.automationId}:${createHash("sha256")
              .update(JSON.stringify({ revisionId, values: ctx.values, statusId: ctx.statusId }))
              .digest("hex")}`,
          });
          ok = true;
        } catch (err) {
          log.error({ err, revisionId, savedRevisionId: action.revisionId, recordId: ctx.recordId }, "generate_document action failed");
          ok = false;
        }
        break;
      }
    }
    summary.push({ type: action.type, ok, ...(matched != null ? { matched } : {}), ...(error ? { error } : {}), ...(diagnostic ? { diagnostic } : {}), ...(recordIds ? { recordIds } : {}), ...(nothingToCopy ? { nothingToCopy } : {}) });
    // A failed linked create stops the run: later actions may depend on the new record.
    if (!ok && recordIds === undefined && action.type === "create_record" && needsLinkedCreate(action)) return summary;
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Trigger matching + dispatch
// ---------------------------------------------------------------------------

function safeTrigger(raw: unknown): AutomationTrigger | null {
  const parsed = automationTriggerSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function safeConditions(raw: unknown): AutomationCondition[] {
  const parsed = automationConditionSchema.array().safeParse(raw);
  return parsed.success ? parsed.data : [];
}

function safeActions(raw: unknown): AutomationAction[] {
  const parsed = automationActionSchema.array().safeParse(raw);
  return parsed.success ? parsed.data : [];
}

/**
 * Relation/lookup projections from the triggering entity that this automation
 * needs to read. Create-form relation links are written just after the base
 * record, so record_created waits briefly for only these referenced values.
 */
function createRelationReadKeys(
  conditions: AutomationCondition[],
  actions: AutomationAction[],
  fieldByKey: Map<string, EntityField>,
): string[] {
  const keys = new Set<string>();
  const addIfRelation = (key: string | undefined) => {
    if (!key) return;
    const type = fieldByKey.get(key)?.fieldType;
    if (type === "relation" || type === "lookup") keys.add(key);
  };

  for (const condition of conditions) {
    if (condition.fieldSource !== "page") addIfRelation(condition.fieldKey);
    if (condition.valueSource === "field") addIfRelation(condition.valueFieldKey);
  }

  for (const action of actions) {
    if (action.type === "update_records_where") {
      for (const condition of action.match ?? []) {
        // The left operand belongs to the candidate target row. Only a dynamic
        // right operand reads from the newly created triggering record.
        if (condition.valueSource === "field") addIfRelation(condition.valueFieldKey);
      }
    }
    if (action.type === "create_record" || action.type === "update_records_where") {
      for (const mapping of action.mapping ?? []) {
        if (mapping.sourceType === "field" && mapping.sourceFieldSource !== "page") {
          addIfRelation(mapping.sourceFieldKey);
        }
        if (mapping.sourceType === "combined" && typeof mapping.value === "string") {
          for (const match of mapping.value.matchAll(/\{([^{}]+)\}/g)) {
            addIfRelation(match[1]?.trim());
          }
        }
      }
    }
    // Keep the create-form link readiness barrier even though webhooks reload
    // their graph at the action boundary.
    if (action.type === "webhook" && action.includeRecord) {
      for (const field of fieldByKey.values()) addIfRelation(field.fieldKey);
    }
  }

  return [...keys];
}

type EventKind = "record.created" | "record.updated" | "status.changed" | "page_field.saved";

function triggerMatchesEvent(
  trigger: AutomationTrigger,
  kind: EventKind,
  payload: Record<string, unknown>,
): boolean {
  switch (trigger.type) {
    case "status_transition_requested":
    case "manual_button":
      return false; // The synchronous transfer endpoint owns confirmation and execution.
    case "record_created":
      return kind === "record.created";
    case "record_created_or_status_changed":
      return kind === "record.created" || kind === "status.changed";
    case "record_updated":
      return kind === "record.updated";
    case "field_changed": {
      if (kind !== "record.updated") return false;
      const changed = Array.isArray(payload.changedFields) ? (payload.changedFields as string[]) : [];
      return changed.includes(trigger.fieldKey);
    }
    case "status_changed": {
      if (kind !== "status.changed") return false;
      const from = (payload.from ?? null) as number | null;
      const to = (payload.to ?? null) as number | null;
      if (trigger.fromStatusId != null && trigger.fromStatusId !== from) return false;
      if (trigger.toStatusId != null && trigger.toStatusId !== to) return false;
      return true;
    }
    case "page_field_changed": {
      // Fires when the given page-local field is saved (value actually changed)
      // on the given page. The emitting route reports the specific page +
      // changed keys; both must match.
      if (kind !== "page_field.saved") return false;
      if ((payload.pageId ?? null) !== trigger.pageId) return false;
      const changed = Array.isArray(payload.changedPageFieldKeys) ? (payload.changedPageFieldKeys as string[]) : [];
      return changed.includes(trigger.fieldKey);
    }
    case "date_reached":
    case "inactivity":
    case "status_age":
    case "task_due":
    case "activity_logged":
    case "task_completed":
      return false; // scheduler-only
  }
}

/**
 * Collect every pageId referenced by an automation (its page trigger, any
 * page-sourced condition, page-source mapping, or page-target set_field) so the
 * run can pre-load exactly those page contexts for the triggering record.
 */
function collectReferencedPageIds(
  trigger: AutomationTrigger,
  conditions: AutomationCondition[],
  actions: AutomationAction[],
): number[] {
  const ids = new Set<number>();
  if (trigger.type === "page_field_changed" && trigger.pageId != null) ids.add(trigger.pageId);
  for (const c of conditions) {
    if (c.fieldSource === "page" && c.pageId != null) ids.add(c.pageId);
  }
  for (const a of actions) {
    if (a.type === "set_field" && a.targetFieldSource === "page" && a.targetPageId != null) ids.add(a.targetPageId);
    if (a.type === "create_record" || a.type === "update_records_where") {
      for (const m of a.mapping ?? []) {
        if (m.sourceFieldSource === "page" && m.sourcePageId != null) ids.add(m.sourcePageId);
      }
    }
  }
  return [...ids];
}

async function dispatchEvent(kind: EventKind, ev: { entityId: number | null; recordId: number | null; payloadJson: unknown }): Promise<void> {
  const log = logger;
  if (ev.entityId == null || ev.recordId == null) return;
  const entityId = ev.entityId;
  const recordId = ev.recordId;
  const payload = (ev.payloadJson as Record<string, unknown>) ?? {};
  const actorUserId = typeof payload.actorUserId === "number" ? payload.actorUserId : null;

  let automations: EntityAutomation[];
  try {
    automations = await db
      .select()
      .from(entityAutomationsTable)
      .where(and(eq(entityAutomationsTable.entityId, entityId), eq(entityAutomationsTable.isActive, true)))
      .orderBy(asc(entityAutomationsTable.sortOrder), asc(entityAutomationsTable.id));
  } catch (err) {
    log.error({ err, entityId }, "Failed to load automations");
    return;
  }
  if (automations.length === 0) return;

  for (const automation of automations) {
    const trigger = safeTrigger(automation.triggerJson);
    if (!trigger || !triggerMatchesEvent(trigger, kind, payload)) continue;
    await runOne(automation, trigger, entityId, recordId, actorUserId, kind, null);
  }
}

/**
 * Run a single automation against a record, applying cascade guards. Loads the
 * record fresh, evaluates conditions, then executes actions inside a depth-
 * incremented context.
 */
export async function runOne(
  automation: EntityAutomation,
  trigger: AutomationTrigger,
  entityId: number,
  recordId: number,
  actorUserId: number | null,
  triggerName: string,
  dedupeKey: string | null,
  monitor?: { taskId?: number; claim?: () => Promise<string | null>; conditionsFalse?: () => Promise<void> },
): Promise<RunOutcome | void> {
  const log = logger;
  if ((automation.triggerJson as AutomationTrigger).type === "status_transition_requested") {
    throw new Error("Interactive transfers require a user confirmation through the transfer endpoint");
  }
  const parent = cascade.getStore();
  const depth = parent ? parent.depth : 0;
  const chain = parent ? parent.chain : new Set<string>();
  const key = `${automation.id}:${recordId}`;

  if (chain.has(key)) return; // already fired on this record in this cascade
  if (depth >= MAX_CASCADE_DEPTH) {
    await writeRun({ automationId: automation.id, entityId, recordId, status: "skipped", triggerName, detail: { reason: "max cascade depth" }, dedupeKey }, log);
    return;
  }

  try {
    const [record] = await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId)).limit(1);
    if (!record) return;
    // One calendar-settings lookup per automation run keeps every formula
    // mapping in this execution on the same application boundary.
    const [appSettings] = await db
      .select({
        timeZone: appSettingsTable.timeZone,
        workingDays: appSettingsTable.workingDays,
      })
      .from(appSettingsTable)
      .where(eq(appSettingsTable.id, 1))
      .limit(1);
    const formulaOptions: FormulaEvaluationOptions = {
      timeZone: appSettings?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE,
      workingDays: appSettings?.workingDays ?? DEFAULT_WORKING_DAYS,
    };
    const fields = await loadActiveFields(entityId);
    const fieldByKey = new Map(fields.map((f) => [f.fieldKey, f]));
    const conditions = safeConditions(automation.conditionsJson);
    const actions = safeActions(automation.actionsJson);
    const conjunction = automation.conditionConjunction === "or" ? "or" : "and";
    const baseValues = (record.valuesJson as Record<string, unknown>) ?? {};
    const relValues = await loadRelationValues(entityId, [recordId], fields);
    let values: Record<string, unknown> = { ...baseValues, ...(relValues.get(recordId) ?? {}), __labels__: record.labels ?? [] };

    // Relation selections from the create form arrive in a follow-up link
    // request. Wait only inside a creation-event run that consumes one of those
    // projections, then continue the same create event exactly once. The combined
    // trigger's status-change branch must not wait for create-form links. Later
    // edits (date, driver, etc.) remain record.updated and cannot enter here.
    const pendingRelationKeys =
      trigger.type === "record_created" ||
      (trigger.type === "record_created_or_status_changed" && triggerName === "record.created")
        ? createRelationReadKeys(conditions, actions, fieldByKey)
        : [];
    const pendingRelationKeySet = new Set(pendingRelationKeys);
    for (
      let attempt = 0;
      attempt < 50 &&
      pendingRelationKeys.some(
        (key) => !Array.isArray(values[key]) || (values[key] as unknown[]).length === 0,
      );
      attempt++
    ) {
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
      const refreshed = await loadRelationValues(
        entityId,
        [recordId],
        fields,
        pendingRelationKeySet,
      );
      values = { ...values, ...(refreshed.get(recordId) ?? {}) };
    }
    const missingRelationKeys = pendingRelationKeys.filter(
      (key) => !Array.isArray(values[key]) || (values[key] as unknown[]).length === 0,
    );
    const readinessDetail =
      missingRelationKeys.length > 0
        ? {
            relationReadiness: {
              timedOut: true,
              fieldKeys: missingRelationKeys,
            },
          }
        : {};

    // Pre-load the page-local contexts of the TRIGGERING record for every page
    // this automation references (trigger/condition/mapping/target), so page
    // operands read consistent values throughout the run.
    const pageContexts = await loadPageContexts(
      collectReferencedPageIds(trigger, conditions, actions),
      recordId,
    );

    if (!evalConditions(conditions, values, record.statusId ?? null, fieldByKey, conjunction, values, pageContexts)) {
      if (monitor?.claim) { await monitor.conditionsFalse?.(); return; }
      await writeRun({
        automationId: automation.id,
        entityId,
        recordId,
        status: "skipped",
        triggerName,
        detail: { reason: "conditions not met", ...readinessDetail },
        dedupeKey,
      }, log);
      return { status: "skipped", actions: [] };
    }

    const nextChain = new Set(chain);
    if (monitor?.claim) {
      const claimedKey = await monitor.claim();
      if (!claimedKey) return;
      dedupeKey = claimedKey;
    }
    nextChain.add(key);
    const summary = await cascade.run({ depth: depth + 1, chain: nextChain }, () =>
      runActions(
        actions,
        { entityId, recordId, values, statusId: record.statusId ?? null, actorUserId, formulaOptions, pageContexts, automationId: automation.id,
          activityTaskId: monitor?.taskId, notificationKey: dedupeKey ?? `event:${automation.id}:${recordId}:${crypto.randomUUID()}` },
        log,
      ),
    );
    const allOk = summary.every((s) => s.ok);
    // Nothing eligible to copy is a normal "no-op" run, not a failure.
    const runStatus = allOk ? "success" : summary.every((s) => s.ok || s.nothingToCopy) ? "skipped" : "error";
    await writeRun({
      automationId: automation.id,
      entityId,
      recordId,
      status: runStatus,
      triggerName,
      detail: { actions: summary, ...readinessDetail },
      dedupeKey,
    }, log);
    return { status: runStatus, actions: summary };
  } catch (err) {
    log.error({ err, automationId: automation.id, recordId }, "Automation run failed");
    await writeRun({ automationId: automation.id, entityId, recordId, status: "error", triggerName, detail: { error: String(err) }, dedupeKey }, log);
    return { status: "error", actions: [] };
  }
}

export type RunOutcome = { status: "success" | "skipped" | "error"; actions: ActionSummary[] };

/**
 * Run a button-triggered automation for one record on behalf of the user who
 * pressed it. The caller has already verified that the user may edit the record;
 * the actions themselves run as the system, like every other automation.
 */
export async function runManualAutomation(automation: EntityAutomation, recordId: number, actorUserId: number): Promise<RunOutcome> {
  const trigger = safeTrigger(automation.triggerJson);
  if (!trigger || trigger.type !== "manual_button") return { status: "error", actions: [] };
  const outcome = await runOne(automation, trigger, automation.entityId, recordId, actorUserId, "manual_button", null);
  return outcome ?? { status: "skipped", actions: [] };
}

// ---------------------------------------------------------------------------
// Date scheduler
// ---------------------------------------------------------------------------

const SCHEDULER_INTERVAL_MS = 60_000;
let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerBusy = false;

/** One scheduler sweep: fire due date_reached automations exactly once each. */
export async function runDateSweep(now: Date = new Date()): Promise<void> {
  const log = logger;
  let automations: EntityAutomation[];
  try {
    automations = await db
      .select()
      .from(entityAutomationsTable)
      .where(eq(entityAutomationsTable.isActive, true))
      .orderBy(asc(entityAutomationsTable.sortOrder), asc(entityAutomationsTable.id));
  } catch (err) {
    log.error({ err }, "Date sweep: failed to load automations");
    return;
  }

  for (const automation of automations) {
    const trigger = safeTrigger(automation.triggerJson);
    if (trigger && ["inactivity", "status_age", "task_due"].includes(trigger.type)) {
      try { await runActivityRule(automation, trigger as Extract<AutomationTrigger, { type: "inactivity" | "status_age" | "task_due" }>, now); }
      catch (err) { log.error({ err, automationId: automation.id }, "Activity monitoring sweep failed"); }
      continue;
    }
    if (!trigger || trigger.type !== "date_reached") continue;
    if (!await claimActivitySchedule(automation, trigger, now)) continue;
    const offsetDays = trigger.offsetDays ?? 0;

    let rows: (typeof entityRecordsTable.$inferSelect)[];
    try {
      rows = await db
        .select()
        .from(entityRecordsTable)
        // Archived records are INCLUDED on purpose: date-reached automations
        // must still fire for rows already swept to archive.
        .where(eq(entityRecordsTable.entityId, automation.entityId));
    } catch (err) {
      log.error({ err, automationId: automation.id }, "Date sweep: failed to load records");
      continue;
    }

    for (const row of rows) {
      const values = (row.valuesJson as Record<string, unknown>) ?? {};
      const raw = values[trigger.fieldKey];
      const baseTime = toTime(raw);
      if (baseTime == null) continue;
      const dueTime = baseTime + offsetDays * 86_400_000;
      if (dueTime > now.getTime()) continue;

      // Idempotency: claim a run row keyed by the due instant. If the row already
      // exists (conflict → no row returned), this (automation, record, due) has
      // already fired and we skip it.
      const dedupeKey = `date:${trigger.fieldKey}:${new Date(baseTime).toISOString()}:${offsetDays}`;
      let claimed = false;
      try {
        const inserted = await db
          .insert(entityAutomationRunsTable)
          .values({
            automationId: automation.id,
            entityId: automation.entityId,
            recordId: row.id,
            status: "skipped",
            triggerName: "date_reached",
            detailJson: { claimed: true },
            dedupeKey,
          })
          .onConflictDoNothing()
          .returning({ id: entityAutomationRunsTable.id });
        claimed = inserted.length > 0;
      } catch (err) {
        log.error({ err, automationId: automation.id, recordId: row.id }, "Date sweep: claim failed");
        continue;
      }
      if (!claimed) continue;

      // Re-evaluate conditions and run actions. The claim row is the idempotency
      // marker; passing dedupeKey makes writeRun upsert the final outcome onto it.
      await runOne(automation, trigger, automation.entityId, row.id, null, "date_reached", dedupeKey);
    }
  }
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

let initialized = false;

/**
 * Schedule an automation dispatch OFF the user mutation path. The event-bus
 * subscriber must return synchronously (void, not a promise) so `emitEvent` does
 * not await action execution — automations are best-effort and must never add
 * latency to (or fail) the request that triggered them. `setImmediate` runs the
 * work on the next tick; Node's AsyncLocalStorage propagates the cascade context
 * across it, so depth/chain guards still apply when a cascade re-emits events.
 */
function scheduleDispatch(kind: EventKind, ev: { entityId: number | null; recordId: number | null; payloadJson: unknown }): void {
  setImmediate(() => {
    dispatchEvent(kind, ev).catch((err) => logger.error({ err, kind }, "Automation dispatch failed"));
  });
}

/** Subscribe to the event bus and start the date scheduler. Idempotent. */
export function initAutomations(): void {
  if (initialized) return;
  initialized = true;

  subscribe(EVENT_RECORD_CREATED, (ev) => scheduleDispatch("record.created", ev));
  subscribe(EVENT_RECORD_UPDATED, (ev) => scheduleDispatch("record.updated", ev));
  subscribe(EVENT_STATUS_CHANGED, async (ev) => {
    // Restoring a completed transfer is not a second business transition.
    // Keep history, but do not repeat documents or other external actions.
    if((ev.payloadJson as {restoreStatusOnly?:boolean}|null)?.restoreStatusOnly !== true) scheduleDispatch("status.changed", ev);
    await recordStatusActivity(ev);
  });
  subscribe(EVENT_PAGE_FIELD_SAVED, (ev) => scheduleDispatch("page_field.saved", ev));

  schedulerTimer = setInterval(() => {
    if (schedulerBusy) return;
    schedulerBusy = true;
    Promise.all([runDateSweep(), runActivityReminders()])
      .catch((err) => logger.error({ err }, "Scheduled automation sweep crashed"))
      .finally(() => { schedulerBusy = false; });
  }, SCHEDULER_INTERVAL_MS);
  // Don't keep the process alive solely for the sweep.
  schedulerTimer.unref?.();
}

export function stopAutomations(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  initialized = false;
}

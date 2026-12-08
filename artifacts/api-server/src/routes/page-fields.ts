import { assertRecordsUnlocked } from "../lib/record-lock";
import { validateMultipleFiles, multipleFilesConfigError } from "../lib/multiple-files";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  db,
  pageFieldsTable,
  pageRecordValuesTable,
  pagesTable,
  entitiesTable,
  entityFieldsTable,
  entityRecordsTable,
  entityStatusesTable,
  relationsTable,
  recordLinksTable,
  usersTable,
  userRolesTable,
  type PageField,
  type Relation,
  type RelationFieldConfig,
  type DependencyFieldConfig,
  type FieldPermissions,
  type EntityField,
  type FileFieldConfig,
  type PageRefFieldConfig,
  type FormatInheritSource,
  mirrorPermKey,
} from "@workspace/db";
import { eq, asc, desc, and, ne, inArray, or, sql, type SQL } from "drizzle-orm";
import { replaceSingleRelationLink, emitLinkChangedEvents } from "../lib/record-links";
import { selectionDirection, normalizeSelection, canShowRelationStatus } from "../lib/relation-selection-policy";
import { enrichStatusTags } from "../lib/status-display";
import { authorizeDependentReparent, validateVisibleSelection } from "../lib/record-relation-selections";
import { sanitizeOptionsInput, normalizeOptions, optionValues, optionNumbers, mappedStatusForChangedValues, isAllowedSelectValue, type SelectOption } from "../lib/selectOptions";
import { removedOptions, pageOptionUsage, usedOptionsError } from "../lib/select-option-usage";
import { validateSelectStatusMappings } from "../lib/select-status-mappings";
import { requireAuth } from "../middlewares/auth";
import {
  requireAdmin,
  assertRecord,
  canRecord,
  getPermissions,
  getUserRoleIds,
  effectiveRecordPerm,
  effectiveScope,
  effectiveScopeFor,
  effectiveStatusVisibility,
  resolveFieldAccess,
  mostPermissiveFieldPerm,
  type JsonSink,
} from "../middlewares/permissions";
import { ownScopeWhere, isRecordOwned } from "./own-scope";
import { pageStatusChangeAllowed } from "../lib/page-status-scope";
import { PAGE_REF_SOURCE_TYPES, loadPageRefSource, buildRecordQuery } from "./record-query";
import {
  applyMappedStatusTransition,
  validateFileValue,
  trashRemovedPageServerFiles,
  type DbExecutor,
  type MappedStatusTransitionResult,
  MappedStatusTransitionError,
  ARCHIVED_CHANGED_FIELD,
  trashRemovedServerFiles,
} from "./records";
import { isGoogleDriveModuleEnabled } from "../lib/googleDrive";
import {
  DriveFileTombstonedError,
  lockGdriveFileIds,
  newlyIntroducedGdriveFileIds,
  validateGdriveFileReferencesUnderLock,
} from "../lib/gdrive-file-reference-lock";
import { normalizeFormulaFieldConfig, validateFormulaFieldConfig } from "../lib/formula-field-config";
import { relationOptionFields } from "../lib/relation-option-fields";
import { validateFormulaGroupResultReferences } from "../lib/formula-group-result-config";
import { validateFormulaSources } from "../lib/formula-source-validator";
import {
  interactiveFormulaPermissions,
  loadFormulaOptions,
  materializeVisibleEntityFormulas,
  materializeVisiblePageFormulas,
  mergeLinkedFormulaInputs,
  projectViewerFormulaValues,
} from "../lib/formula-runtime";
import { idArrayAny } from "../lib/sql-id-array";
import { emitEvent, EVENT_PAGE_FIELD_SAVED, EVENT_RECORD_UPDATED, EVENT_STATUS_CHANGED } from "../lib/events";
import { validateFormatInherit, withInheritedFormatRules } from "../lib/format-inherit";
import { writeAudit, diffValues, AUDIT_STATUS, AUDIT_ARCHIVED } from "./audit-log";
import {
  lockAndValidateUserReferences,
  referencedUserIds,
  UserReferenceBusyError,
} from "../lib/user-reference-barrier";
import {
  ListPageFieldsParams,
  CreatePageFieldParams,
  CreatePageFieldBody,
  UpdatePageFieldParams,
  GetPageFieldOptionUsageParams,
  UpdatePageFieldBody,
  DeletePageFieldParams,
  ReorderPageFieldsBody,
  ListPageRecordValuesParams,
  QueryPageRecordValuesBody,
  SetPageRecordValuesParams,
  SetPageRecordValuesBody,
  BulkSetPageRecordFieldValuesParams,
  BulkSetPageRecordFieldValuesBody,
  GetPageRelatedValuesParams,
  GetPageRelatedValuesBody,
  GetPageRelatedCandidatesParams,
  GetPageRelatedCandidatesBody,
  SetPageRelatedLinkParams,
  SetPageRelatedLinkBody,
  GetPageRelationOptionsParams,
  GetEntityRelationOptionsParams,
  GetEntityRelatedValuesParams,
  GetEntityRelatedValuesBody,
  GetEntityRelatedCandidatesParams,
  GetEntityRelatedCandidatesBody,
  SetEntityRelatedLinkParams,
  SetEntityRelatedLinkBody,
} from "@workspace/api-zod";

const router: IRouter = Router();
const MISSING_PAGE_VALUE_VERSION = 0;

const FIELD_KEY_RE = /^[a-z][a-z0-9_]*$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Coerce a formula config's `decimals` into a bounded integer (0–10) or null.
 * The generated Zod only enforces min/max (not integer-ness), so this is the
 * server-side guard that keeps direct API callers from persisting fractions.
 */
function clampFormulaDecimals<T>(cfg: T): T {
  if (cfg && typeof cfg === "object" && "decimals" in cfg) {
    const raw = (cfg as { decimals?: unknown }).decimals;
    if (raw == null) return cfg;
    const n = Number(raw);
    const d = Number.isFinite(n) ? Math.min(10, Math.max(0, Math.round(n))) : null;
    return { ...(cfg as object), decimals: d } as T;
  }
  return cfg;
}

// A percent-field option value must be a plain number (stored record value is
// numeric so it can be averaged and used in formulas).
const PERCENT_NUM_RE = /^-?[0-9]+(\.[0-9]+)?$/;

/** Never expose the deprecated per-role export list through active APIs. */
function publicPageField<T extends { formulaExportRoleIds?: unknown }>(
  field: T,
): Omit<T, "formulaExportRoleIds"> {
  const { formulaExportRoleIds: _deprecated, ...publicField } = field;
  return publicField;
}

// Drizzle wraps the pg driver error, so the SQLSTATE code (23505 for a unique
// violation) can live on err.cause rather than the top-level error. Walk the
// cause chain — checking only the top level silently misclassifies wrapped
// unique violations as generic 500s (e.g. a record_links cardinality conflict).
function isUniqueViolation(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; i < 5 && e && typeof e === "object"; i++) {
    if ((e as { code?: string }).code === "23505") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

async function pageExists(pageId: number): Promise<boolean> {
  const [p] = await db.select({ id: pagesTable.id }).from(pagesTable).where(eq(pagesTable.id, pageId));
  return Boolean(p);
}

/**
 * Resolve a page's *effective* entity: the entity whose records this page shows.
 * For a mirror page that is the mirrored entity; for a regular page it is the
 * entity bound to the page (`entities.page_id`). `entityId === null` means the
 * page shows no records (neither mirror nor bound), so page-record values and
 * relation columns do not apply.
 */
export async function effectiveEntityForPage(
  pageId: number,
): Promise<{ found: boolean; entityId: number | null; isMirror: boolean }> {
  const [p] = await db
    .select({ id: pagesTable.id, mirrorEntityId: pagesTable.mirrorEntityId })
    .from(pagesTable)
    .where(eq(pagesTable.id, pageId));
  if (!p) return { found: false, entityId: null, isMirror: false };
  if (p.mirrorEntityId != null) return { found: true, entityId: p.mirrorEntityId, isMirror: true };
  const [e] = await db
    .select({ id: entitiesTable.id })
    .from(entitiesTable)
    .where(eq(entitiesTable.pageId, pageId));
  return { found: true, entityId: e ? e.id : null, isMirror: false };
}

/**
 * Direction of a qualifying *single-link* relation relative to a page's entity.
 * "source" means the page record is the relation's source and the single linked
 * record is its target (cardinality 1:1 or N:1). "target" is the inverse side
 * (1:1 or 1:N). Any other shape (N:N, or the many side) is not single-link and
 * returns null — those cannot back a single derived column value.
 */
type LinkDirection = "source" | "target";
function relationDirection(relation: Relation, entityId: number): LinkDirection | null {
  const t = relation.relationType;
  if (relation.sourceEntityId === entityId && (t === "one_to_one" || t === "many_to_one")) return "source";
  if (relation.targetEntityId === entityId && (t === "one_to_one" || t === "one_to_many")) return "target";
  return null;
}
function relatedEntityIdFor(relation: Relation, direction: LinkDirection): number {
  return direction === "source" ? relation.targetEntityId : relation.sourceEntityId;
}

/**
 * Validate a relation page-field's config against the page's effective entity:
 * the relation must exist, qualify as single-link for this entity, and the
 * related field must exist and be active on the other side.
 */
async function validateRelationFieldConfig(
  pageId: number,
  cfg: RelationFieldConfig | undefined | null,
): Promise<{ ok: true; cleaned: RelationFieldConfig } | { error: string }> {
  const eff = await effectiveEntityForPage(pageId);
  if (!eff.found) return { error: "Page not found" };
  if (eff.entityId == null) return { error: "Relation fields require the page to be bound to an entity" };
  const relationId = cfg?.relationId ?? null;
  const relatedFieldKey = cfg?.relatedFieldKey ?? null;
  if (relationId == null || !relatedFieldKey) return { error: "Relation field requires relationId and relatedFieldKey" };
  const [relation] = await db.select().from(relationsTable).where(eq(relationsTable.id, relationId));
  if (!relation) return { error: "Relation not found" };
  const direction = selectionDirection(relation, eff.entityId, cfg);
  if (!direction) return { error: "Relation does not yield a single linked record for this page's entity" };
  const relatedEntityId = relatedEntityIdFor(relation, direction);

  // Page-source: project a page-local field of the related entity's page. Both
  // relation and lookup page fields may use it; the cleaned config never carries
  // writeThrough (page fields have no per-page nav affordance anyway).
  const relatedPageId = cfg?.relatedPageId ?? null;
  if (relatedPageId != null) {
    const pageCheck = await validateRelatedPageSource(relatedPageId, relatedEntityId, relatedFieldKey);
    if ("error" in pageCheck) return pageCheck;
    return { ok: true, cleaned: { relationId, relatedFieldKey, relatedPageId, selectionMode: cfg?.selectionMode, showStatus: cfg?.showStatus, allowCreate: cfg?.allowCreate, countSuffixJson: cfg?.countSuffixJson } };
  }

  const [rf] = await db
    .select({
      id: entityFieldsTable.id,
      fieldType: entityFieldsTable.fieldType,
      formulaConfigJson: entityFieldsTable.formulaConfigJson,
    })
    .from(entityFieldsTable)
    .where(
      and(
        eq(entityFieldsTable.entityId, relatedEntityId),
        eq(entityFieldsTable.fieldKey, relatedFieldKey),
        eq(entityFieldsTable.isActive, true),
      ),
    );
  if (!rf) return { error: "Related field not found on the related entity" };
  if (
    rf.fieldType === "function" &&
    (rf.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null)?.groupResult?.enabled === true
  ) {
    return { error: "A groupResult formula cannot be used as a lookup projection target" };
  }
  // Entity-source: strip any stray relatedPageId/writeThrough. Page fields never
  // offer write-through (no per-page nav affordance), so it is always dropped.
  return { ok: true, cleaned: { relationId, relatedFieldKey, selectionMode: cfg?.selectionMode, showStatus: cfg?.showStatus, allowCreate: cfg?.allowCreate, countSuffixJson: cfg?.countSuffixJson } };
}

/**
 * Validate that a lookup's `relatedPageId` page belongs to the relation's
 * related entity and that `relatedFieldKey` is an active value-backed page field
 * of that page (function/relation/lookup page fields cannot be projected).
 */
async function validateRelatedPageSource(
  relatedPageId: number,
  relatedEntityId: number,
  relatedFieldKey: string,
): Promise<{ ok: true } | { error: string }> {
  const pageEff = await effectiveEntityForPage(relatedPageId);
  if (!pageEff.found || pageEff.entityId == null) return { error: "Lookup page not found" };
  if (pageEff.entityId !== relatedEntityId) {
    return { error: "Lookup page does not belong to the related entity" };
  }
  const [pf] = await db
    .select({ fieldType: pageFieldsTable.fieldType, formulaConfigJson: pageFieldsTable.formulaConfigJson })
    .from(pageFieldsTable)
    .where(
      and(
        eq(pageFieldsTable.pageId, relatedPageId),
        eq(pageFieldsTable.fieldKey, relatedFieldKey),
        eq(pageFieldsTable.isActive, true),
      ),
    );
  if (!pf) return { error: "Lookup page field not found" };
  if (
    pf.fieldType === "function" &&
    (pf.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null)?.groupResult?.enabled === true
  ) {
    return { error: "A groupResult formula cannot be used as a lookup projection target" };
  }
  if (pf.fieldType === "relation" || pf.fieldType === "lookup" || pf.fieldType === "page_ref") {
    return { error: "This page field cannot be used as a lookup source" };
  }
  return { ok: true };
}

/**
 * Validate a `page_ref` field config: the source must be ANOTHER page with the
 * SAME effective entity (so "this record" is well-defined on both pages), and
 * the source field must be an active, value-backed page field there.
 */
async function validatePageRefConfig(
  pageId: number,
  cfg: PageRefFieldConfig | null | undefined,
): Promise<{ cleaned: PageRefFieldConfig } | { error: string }> {
  const sourcePageId = cfg?.sourcePageId;
  const sourceFieldKey = cfg?.sourceFieldKey?.trim();
  if (sourcePageId == null || !sourceFieldKey) {
    return { error: "Укажите страницу-источник и её поле" };
  }
  if (sourcePageId === pageId) {
    return { error: "Страница-источник должна быть другой страницей" };
  }
  const [own, src] = await Promise.all([
    effectiveEntityForPage(pageId),
    effectiveEntityForPage(sourcePageId),
  ]);
  if (!own.found || own.entityId == null) return { error: "Page not found" };
  if (!src.found || src.entityId == null) return { error: "Страница-источник не найдена" };
  if (own.entityId !== src.entityId) {
    return { error: "Страница-источник должна показывать те же записи (та же сущность)" };
  }
  const [srcField] = await db
    .select({ fieldType: pageFieldsTable.fieldType, formulaConfigJson: pageFieldsTable.formulaConfigJson })
    .from(pageFieldsTable)
    .where(
      and(
        eq(pageFieldsTable.pageId, sourcePageId),
        eq(pageFieldsTable.fieldKey, sourceFieldKey),
        eq(pageFieldsTable.isActive, true),
      ),
    );
  if (!srcField) return { error: "Поле на странице-источнике не найдено" };
  if (
    srcField.fieldType === "function" &&
    (srcField.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null)?.groupResult?.enabled === true
  ) {
    return { error: "Формулу с групповым результатом нельзя отображать через «Поле другой страницы»" };
  }
  if (!PAGE_REF_SOURCE_TYPES.has(srcField.fieldType)) {
    return { error: "Этот тип поля нельзя отображать через «Поле другой страницы»" };
  }
  // Store ONLY the reference; resolved metadata is response-time enrichment.
  return { cleaned: { sourcePageId, sourceFieldKey } };
}

/**
 * Delete every `page_ref` field (on any page) that points at the given source
 * page — optionally narrowed to one source field key. Called when the source
 * field or the whole source page is deleted, so no dangling references remain.
 */
export async function cascadeDeletePageRefFields(sourcePageId: number, sourceFieldKey?: string): Promise<void> {
  const conds: SQL[] = [
    eq(pageFieldsTable.fieldType, "page_ref"),
    sql`(${pageFieldsTable.pageRefConfigJson} ->> 'sourcePageId')::int = ${sourcePageId}`,
  ];
  if (sourceFieldKey != null) {
    conds.push(sql`${pageFieldsTable.pageRefConfigJson} ->> 'sourceFieldKey' = ${sourceFieldKey}`);
  }
  await db.delete(pageFieldsTable).where(and(...conds));
}

/**
 * Load an entity's active fields. Needed to classify a role's `scopeFieldKeys`
 * (own-row owner fields) as native vs relation/lookup so the shared relation-
 * aware {@link ownScopeWhere}/{@link isRecordOwned} helpers can resolve ownership
 * designated through a one-hop projected user field, not only native `user`
 * fields. Cached per request would be ideal but these paths are low-traffic.
 */
async function loadActiveEntityFields(entityId: number): Promise<EntityField[]> {
  return db
    .select()
    .from(entityFieldsTable)
    .where(and(eq(entityFieldsTable.entityId, entityId), eq(entityFieldsTable.isActive, true)));
}

/**
 * WHERE fragment excluding entity_records rows whose status is hidden-for-rows
 * for this role (mirrors the records list/query boundary). Null-status rows are
 * always kept. Returns undefined when nothing is hidden (no-op). The hard row
 * boundary must hold across page record/related read paths too, not just the
 * records endpoints, or hidden-status rows leak through pages.
 */
function hiddenRowStatusWhere(hiddenRowStatusIds: number[]): SQL | undefined {
  if (hiddenRowStatusIds.length === 0) return undefined;
  return sql`(${entityRecordsTable.statusId} IS NULL OR ${entityRecordsTable.statusId} NOT IN (${sql.join(
    hiddenRowStatusIds.map((id) => sql`${id}`),
    sql`, `,
  )}))`;
}

async function pageFieldKeyTaken(pageId: number, fieldKey: string, excludeId: number | null): Promise<boolean> {
  const where =
    excludeId != null
      ? and(eq(pageFieldsTable.pageId, pageId), eq(pageFieldsTable.fieldKey, fieldKey), ne(pageFieldsTable.id, excludeId))
      : and(eq(pageFieldsTable.pageId, pageId), eq(pageFieldsTable.fieldKey, fieldKey));
  const [taken] = await db.select({ id: pageFieldsTable.id }).from(pageFieldsTable).where(where);
  return Boolean(taken);
}

function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === "";
}

/**
 * Return the set of keys whose value differs between two page-value maps
 * (including keys added or removed). Values are compared by JSON identity — the
 * stored values are JSONB scalars/arrays, so this is a stable equality check.
 */
function diffChangedKeys(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed: string[] = [];
  for (const k of keys) {
    if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) changed.push(k);
  }
  return changed;
}

/**
 * Validate a page-local values object against the page's active page-fields.
 * `function`-type fields are computed at read time and are never stored, so any
 * incoming value for them is ignored. Unknown keys are rejected.
 */
export function validatePageValues(
  fields: PageField[],
  values: Record<string, unknown>,
  /**
   * Needed only when a `file`-type page field is present: whether the Google
   * Drive module is enabled (blocks NEW gdrive values when off) and the
   * previously stored page-value map (an unchanged gdrive value stays valid).
   */
  gdriveModuleEnabled = false,
  prevValues: Record<string, unknown> = {},
): { values: Record<string, unknown> } | { error: string } {
  const byKey = new Map(fields.map((f) => [f.fieldKey, f]));
  for (const key of Object.keys(values)) {
    if (!byKey.has(key)) return { error: `Unknown page field: ${key}` };
  }
  const cleaned: Record<string, unknown> = {};
  for (const field of fields) {
    // `function` (computed), `relation` (derived from a linked record and
    // written back to that record), and `lookup` (read-only projection of a
    // linked record's field) are never stored as page-local values.
    if (
      field.fieldType === "function" ||
      field.fieldType === "relation" ||
      field.fieldType === "lookup" ||
      // page_ref displays ANOTHER page's value — never stored on this page.
      field.fieldType === "page_ref"
    )
      continue;
    const raw = values[field.fieldKey];
    if (isEmpty(raw)) {
      // Page-local values are filled INCREMENTALLY (inline, one cell at a time)
      // and a mirror-page row is created as a two-step, non-atomic write (entity
      // record first, page values after) — so there is no single moment where the
      // whole page-value map is submitted. Enforcing `isRequired` here would make
      // required page fields unfillable inline: the first single-cell save would
      // fail because the OTHER still-empty required fields look "missing". So
      // requiredness on page fields is a client-side hint only; the server
      // type-validates whatever is provided and skips empties.
      continue;
    }
    switch (field.fieldType) {
      case "number": {
        if (typeof raw !== "number" || !Number.isFinite(raw)) return { error: `Field "${field.fieldKey}" must be a number` };
        cleaned[field.fieldKey] = raw;
        break;
      }
      case "boolean": {
        if (typeof raw !== "boolean") return { error: `Field "${field.fieldKey}" must be a boolean` };
        cleaned[field.fieldKey] = raw;
        break;
      }
      case "email": {
        if (typeof raw !== "string" || !EMAIL_RE.test(raw)) return { error: `Field "${field.fieldKey}" must be a valid email` };
        cleaned[field.fieldKey] = raw;
        break;
      }
      case "url": {
        if (typeof raw !== "string") return { error: `Field "${field.fieldKey}" must be a valid URL` };
        let parsed: URL;
        try {
          parsed = new URL(raw);
        } catch {
          return { error: `Field "${field.fieldKey}" must be a valid URL` };
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return { error: `Field "${field.fieldKey}" must be an http or https URL` };
        }
        cleaned[field.fieldKey] = raw;
        break;
      }
      case "select": {
        if (typeof raw !== "string") return { error: `Field "${field.fieldKey}" must be a string` };
        if (!isAllowedSelectValue(field.optionsJson, raw, prevValues[field.fieldKey])) return { error: `Поле «${(field.nameJson as { ru?: string } | null)?.ru || field.fieldKey}»: вариант недоступен для выбора (удалён или в архиве)` };
        cleaned[field.fieldKey] = raw;
        break;
      }
      case "percent": {
        // Stored as a NUMBER (30 = 30%) so it works in formulas and averages.
        const num = typeof raw === "number" ? raw : Number(raw);
        if (typeof raw === "boolean" || (typeof raw === "string" && raw.trim() === "") || !Number.isFinite(num)) {
          return { error: `Field "${field.fieldKey}" must be a number` };
        }
        if ((field.percentConfigJson?.mode ?? "value") === "list" && !optionNumbers(field.optionsJson).has(num)) {
          return { error: `Field "${field.fieldKey}" must be one of the allowed options` };
        }
        cleaned[field.fieldKey] = num;
        break;
      }
      case "user": {
        const num = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isInteger(num) || num <= 0) {
          return { error: `Field "${field.fieldKey}" must be a valid user id` };
        }
        cleaned[field.fieldKey] = num;
        break;
      }
      case "date":
      case "datetime": {
        if (typeof raw !== "string" || Number.isNaN(Date.parse(raw))) return { error: `Field "${field.fieldKey}" must be a valid date` };
        cleaned[field.fieldKey] = raw;
        break;
      }
      case "file": {
        // Same polymorphic server/gdrive/link union + source boundary as entity
        // file fields — one validator for both storages.
        const cleanedFile = validateFileValue(field, raw, gdriveModuleEnabled, prevValues[field.fieldKey]);
        if (typeof cleanedFile === "string") return { error: cleanedFile };
        cleaned[field.fieldKey] = cleanedFile;
        break;
      }
      case "files": {
        const value = validateMultipleFiles(field, raw, gdriveModuleEnabled, prevValues[field.fieldKey], validateFileValue);
        if (typeof value === "string") return { error: value };
        cleaned[field.fieldKey] = value;
        break;
      }
      default: {
        // text/textarea/phone and any other: store the string as-is.
        cleaned[field.fieldKey] = typeof raw === "string" ? raw : String(raw);
      }
    }
  }
  return { values: cleaned };
}

/** Verify that every page-local `user` value references an existing user. */
async function validatePageUserRefs(
  fields: PageField[],
  values: Record<string, unknown>,
  tx?: DbExecutor,
): Promise<string | null> {
  const uniqueIds = referencedUserIds(fields, values);
  if (uniqueIds.length === 0) return null;
  if (tx) return lockAndValidateUserReferences(tx, uniqueIds);
  const rows = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(inArray(usersTable.id, uniqueIds));
  const found = new Set(rows.map((row) => row.id));
  const missing = uniqueIds.find((id) => !found.has(id));
  return missing == null ? null : `Referenced user ${missing} does not exist`;
}

router.get("/pages/:pageId/fields", requireAuth, async (req, res): Promise<void> => {
  const params = ListPageFieldsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const eff = await effectiveEntityForPage(params.data.pageId);
  if (!eff.found) {
    res.status(404).json({ error: "Page not found" });
    return;
  }
  const perms = await getPermissions(req);
  if (!(perms.superAdmin || perms.admin.pages || perms.pageIds.includes(params.data.pageId))) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  // Page-field metadata mirrors record visibility: only callers who can view the
  // page's effective entity (mirrored or bound) may read its column definitions
  // (honoring a mirror-page view override for the page being read).
  if (eff.entityId != null && !(await assertRecord(req, res, eff.entityId, "view", params.data.pageId))) return;
  const fields = await db
    .select()
    .from(pageFieldsTable)
    .where(eq(pageFieldsTable.pageId, params.data.pageId))
    .orderBy(asc(pageFieldsTable.sortOrder));
  // Per-page role visibility is a hard server boundary: a page-field whose
  // permissionsJson marks the viewer's role "hidden" must not be returned at all
  // (not even its metadata/label/config). Admins who can edit pages still receive
  // every field so the column setup mode can configure hidden columns.
  const viewerRoleIds = perms.superAdmin ? [] : await getUserRoleIds(req);
  // page_ref fields carry response-only resolved metadata (the source field's
  // current type/options) so clients can render values without extra requests.
  // The source field's OWN per-role permissions are collected too — they are a
  // boundary for non-admin viewers below.
  const srcPermsByFieldId = new Map<number, FieldPermissions | null>();
  const enriched = await Promise.all(
    fields.map(async (f) => {
      if (f.fieldType !== "page_ref") return f;
      const cfg = (f.pageRefConfigJson ?? {}) as PageRefFieldConfig;
      if (cfg.sourcePageId == null || !cfg.sourceFieldKey) return f;
      const [src, srcEff] = await Promise.all([
        loadPageRefSource(cfg),
        effectiveEntityForPage(cfg.sourcePageId),
      ]);
      if (!src || !srcEff.found || srcEff.entityId == null || srcEff.entityId !== eff.entityId) return f;
      srcPermsByFieldId.set(f.id, src.permissionsJson as FieldPermissions | null);
      const pageAccessAllowed =
        perms.superAdmin ||
        (perms.pageIds.includes(params.data.pageId) && perms.pageIds.includes(cfg.sourcePageId));
      const targetFieldEditable =
        perms.superAdmin ||
        mostPermissiveFieldPerm(
          f.permissionsJson as FieldPermissions | null,
          viewerRoleIds,
          "edit",
          perms,
          eff.entityId ?? undefined,
          params.data.pageId,
        ) === "edit";
      const sourceFieldEditable =
        perms.superAdmin ||
        mostPermissiveFieldPerm(
          src.permissionsJson as FieldPermissions | null,
          viewerRoleIds,
          "edit",
          perms,
          srcEff.entityId,
          cfg.sourcePageId,
        ) === "edit";
      const sourceRecordPerm = await effectiveRecordPerm(req, perms, srcEff.entityId, cfg.sourcePageId);
      return {
        ...f,
        pageRefConfigJson: {
          ...cfg,
          resolvedFieldType: src.fieldType,
          resolvedOptionsJson: normalizeOptions(src.optionsJson),
          resolvedPercentConfigJson: src.percentConfigJson ?? {},
          resolvedEditable:
            src.fieldType !== "function" &&
            pageAccessAllowed &&
            targetFieldEditable &&
            sourceFieldEditable &&
            (perms.superAdmin || sourceRecordPerm?.update === true),
        },
      };
    }),
  );
  if (perms.superAdmin || perms.admin.pages) {
    res.json((await withInheritedFormatRules(enriched)).map(publicPageField));
    return;
  }
  const visible = enriched.filter(
    (f) =>
      mostPermissiveFieldPerm(f.permissionsJson as FieldPermissions | null, viewerRoleIds, "view", perms, eff.entityId ?? undefined, params.data.pageId) !==
      "hidden",
  );
  // The SOURCE side is a boundary too: without access to the source page — or
  // when the source FIELD itself is hidden for the viewer's roles — its data
  // must not be re-surfaced here; drop the whole column (admins keep it for
  // setup). A stale/ineligible source (no resolved metadata) is dropped too.
  const visibleWithInheritedRules = await withInheritedFormatRules(visible.filter((f) => {
    if (f.fieldType !== "page_ref") return true;
    const cfg = (f.pageRefConfigJson ?? {}) as PageRefFieldConfig;
    if (cfg.sourcePageId == null || !perms.pageIds.includes(cfg.sourcePageId)) return false;
    if (cfg.resolvedFieldType == null) return false;
    return (
      mostPermissiveFieldPerm(srcPermsByFieldId.get(f.id) ?? null, viewerRoleIds, "view", perms, eff.entityId ?? undefined, cfg.sourcePageId) !==
      "hidden"
    );
  }));
  res.json(visibleWithInheritedRules.map(publicPageField));
});

router.post("/pages/:pageId/fields", requireAuth, requireAdmin("pages"), async (req, res): Promise<void> => {
  const params = CreatePageFieldParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = CreatePageFieldBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!(await pageExists(params.data.pageId))) {
    res.status(404).json({ error: "Page not found" });
    return;
  }
  const key = parsed.data.fieldKey.trim();
  const filesError = multipleFilesConfigError(parsed.data.fieldType, parsed.data.fileConfigJson);
  if (filesError) { res.status(400).json({ error: filesError }); return; }
  if (!FIELD_KEY_RE.test(key)) {
    res.status(400).json({ error: "Field key must be lowercase letters, digits and underscores, starting with a letter" });
    return;
  }
  // created_at mirrors the record's SYSTEM creation timestamp — a page-local
  // "created_at" field would store an unrelated user value under a system type.
  if (parsed.data.fieldType === "created_at" || parsed.data.fieldType === "activity" || parsed.data.fieldType === "auto_number") {
    res.status(400).json({ error: "Поле «Системная дата» недоступно для страничных полей" });
    return;
  }
  const createOptions = sanitizeOptionsInput(parsed.data.optionsJson);
  const inheritErr = validateFormatInherit(parsed.data.formatInheritJson ?? []);
  if (inheritErr) {
    res.status(400).json({ error: inheritErr });
    return;
  }
  if (parsed.data.fieldType === "select" && createOptions.length === 0) {
    res.status(400).json({ error: "Select fields require at least one option" });
    return;
  }
  if (parsed.data.fieldType === "select") {
    const effective = await effectiveEntityForPage(params.data.pageId);
    const mappingError = await validateSelectStatusMappings(effective.entityId, createOptions);
    if (mappingError) {
      res.status(400).json({ error: mappingError });
      return;
    }
  }
  if (parsed.data.fieldType === "percent" && (parsed.data.percentConfigJson?.mode ?? "value") === "list") {
    if (createOptions.length === 0) {
      res.status(400).json({ error: "Поле «Проценты» в режиме списка требует хотя бы один вариант" });
      return;
    }
    if (createOptions.some((o) => !PERCENT_NUM_RE.test(o.value))) {
      res.status(400).json({ error: "Значения вариантов процентного поля должны быть числами" });
      return;
    }
  }
  const createPageName = parsed.data.nameJson as Record<string, unknown> | null | undefined;
  if (!createPageName || !Object.values(createPageName).some((v) => typeof v === "string" && v.trim() !== "")) {
    res.status(400).json({ error: "Укажите название хотя бы на одном языке" });
    return;
  }
  let relationConfigToInsert: RelationFieldConfig | null | undefined = parsed.data.relationConfigJson;
  if (parsed.data.fieldType === "relation" || parsed.data.fieldType === "lookup") {
    const check = await validateRelationFieldConfig(
      params.data.pageId,
      parsed.data.relationConfigJson,
    );
    if ("error" in check) {
      res.status(400).json({ error: check.error });
      return;
    }
    relationConfigToInsert = check.cleaned;
  }
  let pageRefConfigToInsert: PageRefFieldConfig = {};
  if (parsed.data.fieldType === "page_ref") {
    const check = await validatePageRefConfig(params.data.pageId, parsed.data.pageRefConfigJson);
    if ("error" in check) {
      res.status(400).json({ error: check.error });
      return;
    }
    pageRefConfigToInsert = check.cleaned;
  }
  if (await pageFieldKeyTaken(params.data.pageId, key, null)) {
    res.status(409).json({ error: "A page field with this key already exists on this page" });
    return;
  }
  const formulaErrors = validateFormulaFieldConfig(parsed.data.formulaConfigJson ?? {});
  if (formulaErrors.length) {
    res.status(400).json({ error: formulaErrors.join("; ") });
    return;
  }
  if (parsed.data.formulaConfigJson?.sources != null && parsed.data.fieldType !== "function") {
    res.status(400).json({ error: "Structured formula sources are only supported by function fields" });
    return;
  }
  if (parsed.data.formulaConfigJson?.groupResult != null && parsed.data.fieldType !== "function") {
    res.status(400).json({ error: "Grouped formula results are only supported by function fields" });
    return;
  }
  const formulaGroupErrors = await validateFormulaGroupResultReferences(
    { kind: "page", pageId: params.data.pageId },
    parsed.data.formulaConfigJson,
  );
  if (formulaGroupErrors.length) {
    res.status(400).json({ error: formulaGroupErrors.join("; ") });
    return;
  }
  const createFormulaEntity = await effectiveEntityForPage(params.data.pageId);
  if (parsed.data.formulaConfigJson?.sources != null) {
    if (createFormulaEntity.entityId == null) {
      res.status(400).json({ error: "Structured formula sources require the page to be bound to an entity" });
      return;
    }
    const formulaSourceErrors = await validateFormulaSources(
      { kind: "page", pageId: params.data.pageId, entityId: createFormulaEntity.entityId },
      parsed.data.formulaConfigJson,
    );
    if (formulaSourceErrors.length) {
      res.status(400).json({ error: formulaSourceErrors.join("; ") });
      return;
    }
  }
  try {
    const [field] = await db
      .insert(pageFieldsTable)
      .values({
        ...parsed.data,
        optionsJson: createOptions,
        formulaConfigJson: normalizeFormulaFieldConfig(
          parsed.data.formulaConfigJson,
          parsed.data.fieldType,
        ),
        percentConfigJson: clampFormulaDecimals(parsed.data.percentConfigJson),
        relationConfigJson: relationConfigToInsert ?? {},
        fileConfigJson: (parsed.data.fileConfigJson ?? {}) as FileFieldConfig,
        pageRefConfigJson: pageRefConfigToInsert,
        formatInheritJson: (parsed.data.formatInheritJson ?? []) as FormatInheritSource[],
        fieldKey: key,
        pageId: params.data.pageId,
      })
      .returning();
    const [resolved] = await withInheritedFormatRules([field]);
    res.status(201).json(publicPageField(resolved));
  } catch (err) {
    if (isUniqueViolation(err)) {
      res.status(409).json({ error: "A page field with this key already exists on this page" });
      return;
    }
    throw err;
  }
});

router.post("/page-fields/reorder", requireAuth, requireAdmin("pages"), async (req, res): Promise<void> => {
  const parsed = ReorderPageFieldsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { pageId, items } = parsed.data;
  if (!(await pageExists(pageId))) {
    res.status(404).json({ error: "Page not found" });
    return;
  }
  if (items.length === 0) {
    res.json({ success: true, message: "Reordered" });
    return;
  }
  const ids = items.map((i) => i.id);
  if (new Set(ids).size !== ids.length) {
    res.status(400).json({ error: "Duplicate field ids in reorder payload" });
    return;
  }
  const owned = await db
    .select({ id: pageFieldsTable.id })
    .from(pageFieldsTable)
    .where(and(eq(pageFieldsTable.pageId, pageId), inArray(pageFieldsTable.id, ids)));
  const ownedIds = new Set(owned.map((f) => f.id));
  const foreign = ids.filter((id) => !ownedIds.has(id));
  if (foreign.length > 0) {
    res.status(400).json({ error: `Some fields do not belong to this page: ${foreign.join(", ")}` });
    return;
  }
  await db.transaction(async (tx) => {
    for (const item of items) {
      await tx
        .update(pageFieldsTable)
        .set({ sortOrder: item.sortOrder })
        .where(and(eq(pageFieldsTable.id, item.id), eq(pageFieldsTable.pageId, pageId)));
    }
  });
  res.json({ success: true, message: "Reordered" });
});

// Per-option record counts for the options editor (see /fields/:id/option-usage).
router.get("/page-fields/:id/option-usage", requireAuth, requireAdmin("pages"), async (req, res): Promise<void> => {
  const params = GetPageFieldOptionUsageParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [field] = await db.select().from(pageFieldsTable).where(eq(pageFieldsTable.id, params.data.id));
  if (!field) {
    res.status(404).json({ error: "Page field not found" });
    return;
  }
  const values = normalizeOptions(field.optionsJson).map((o) => o.value);
  const usage = await pageOptionUsage(field.pageId, field.fieldKey, values);
  res.json({ usage: [...usage].map(([value, count]) => ({ value, count })) });
});

router.put("/page-fields/:id", requireAuth, requireAdmin("pages"), async (req, res): Promise<void> => {
  const params = UpdatePageFieldParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = UpdatePageFieldBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [current] = await db.select().from(pageFieldsTable).where(eq(pageFieldsTable.id, params.data.id));
  if (!current) {
    res.status(404).json({ error: "Page field not found" });
    return;
  }
  const body = parsed.data;
  const filesError = multipleFilesConfigError(body.fieldType ?? current.fieldType, body.fileConfigJson ?? current.fileConfigJson);
  if (filesError) { res.status(400).json({ error: filesError }); return; }
  const updateData: Record<string, unknown> = {};
  if (body.fieldKey != null) {
    const key = body.fieldKey.trim();
    if (!FIELD_KEY_RE.test(key)) {
      res.status(400).json({ error: "Field key must be lowercase letters, digits and underscores, starting with a letter" });
      return;
    }
    if (await pageFieldKeyTaken(current.pageId, key, current.id)) {
      res.status(409).json({ error: "A page field with this key already exists on this page" });
      return;
    }
    updateData.fieldKey = key;
  }
  const nextType = body.fieldType ?? current.fieldType;
  if (nextType === "created_at" || nextType === "activity" || nextType === "auto_number") {
    res.status(400).json({ error: "Поле «Системная дата» недоступно для страничных полей" });
    return;
  }
  const sanitizedOptions = body.optionsJson != null ? sanitizeOptionsInput(body.optionsJson) : null;
  const nextOptions = sanitizedOptions ?? normalizeOptions(current.optionsJson);
  if ("optionsJson" in body || body.fieldType != null) {
    if (nextType === "select" && nextOptions.length === 0) {
      res.status(400).json({ error: "Select fields require at least one option" });
      return;
    }
  }
  if (sanitizedOptions && nextType === "select" && current.fieldType === "select") {
    const removed = removedOptions(current.optionsJson, sanitizedOptions);
    const usageError = usedOptionsError(
      removed,
      await pageOptionUsage(current.pageId, current.fieldKey, removed.map((o) => o.value)),
    );
    if (usageError) {
      res.status(409).json({ error: usageError });
      return;
    }
  }
  if (nextType === "select") {
    const effective = await effectiveEntityForPage(current.pageId);
    const mappingError = await validateSelectStatusMappings(effective.entityId, nextOptions);
    if (mappingError) {
      res.status(400).json({ error: mappingError });
      return;
    }
  }
  {
    const nextPercentMode = body.percentConfigJson?.mode ?? current.percentConfigJson?.mode ?? "value";
    if (nextType === "percent" && nextPercentMode === "list") {
      const nextOpts = sanitizedOptions ?? normalizeOptions(current.optionsJson);
      if (nextOpts.length === 0) {
        res.status(400).json({ error: "Поле «Проценты» в режиме списка требует хотя бы один вариант" });
        return;
      }
      if (nextOpts.some((o) => !PERCENT_NUM_RE.test(o.value))) {
        res.status(400).json({ error: "Значения вариантов процентного поля должны быть числами" });
        return;
      }
    }
  }
  let relationConfigToPersist: RelationFieldConfig | null | undefined;
  if (nextType === "relation" || nextType === "lookup") {
    const nextCfg =
      "relationConfigJson" in body
        ? body.relationConfigJson
        : (current.relationConfigJson as RelationFieldConfig | null);
    const check = await validateRelationFieldConfig(current.pageId, nextCfg);
    if ("error" in check) {
      res.status(400).json({ error: check.error });
      return;
    }
    relationConfigToPersist = check.cleaned;
  } else if (body.fieldType != null) {
    // Switching away from relation/lookup: clear any stored relation config.
    relationConfigToPersist = null;
  }
  let pageRefConfigToPersist: PageRefFieldConfig | undefined;
  if (nextType === "page_ref") {
    const nextCfg =
      "pageRefConfigJson" in body
        ? (body.pageRefConfigJson as PageRefFieldConfig | null)
        : (current.pageRefConfigJson as PageRefFieldConfig | null);
    const check = await validatePageRefConfig(current.pageId, nextCfg);
    if ("error" in check) {
      res.status(400).json({ error: check.error });
      return;
    }
    pageRefConfigToPersist = check.cleaned;
  } else if (body.fieldType != null || "pageRefConfigJson" in body) {
    // Switching away from page_ref (or explicitly clearing): drop the config.
    pageRefConfigToPersist = {};
  }
  if (body.nameJson != null) {
    if (!Object.values(body.nameJson).some((v) => typeof v === "string" && v.trim() !== "")) {
      res.status(400).json({ error: "Укажите название хотя бы на одном языке" });
      return;
    }
    updateData.nameJson = body.nameJson;
  }
  if (body.descriptionJson != null) updateData.descriptionJson = body.descriptionJson;
  if (body.fieldType != null) updateData.fieldType = body.fieldType;
  if (body.isRequired != null) updateData.isRequired = body.isRequired;
  if (body.isFilterable != null) updateData.isFilterable = body.isFilterable;
  if (body.pivotEnabled != null) updateData.pivotEnabled = body.pivotEnabled;
  if ("defaultValue" in body) updateData.defaultValue = body.defaultValue ?? null;
  if (sanitizedOptions != null) updateData.optionsJson = sanitizedOptions;
  if (body.formatRulesJson != null) updateData.formatRulesJson = body.formatRulesJson;
  if ("textDirection" in body) updateData.textDirection = body.textDirection;
  if (body.formatInheritJson != null) {
    const inheritErr = validateFormatInherit(body.formatInheritJson);
    if (inheritErr) {
      res.status(400).json({ error: inheritErr });
      return;
    }
    updateData.formatInheritJson = body.formatInheritJson as FormatInheritSource[];
  }
  if (body.formulaConfigJson != null) {
    const formulaErrors = validateFormulaFieldConfig(body.formulaConfigJson);
    if (formulaErrors.length) {
      res.status(400).json({ error: formulaErrors.join("; ") });
      return;
    }
    if (body.formulaConfigJson.sources != null && nextType !== "function") {
      res.status(400).json({ error: "Structured formula sources are only supported by function fields" });
      return;
    }
    if (body.formulaConfigJson.groupResult != null && nextType !== "function") {
      res.status(400).json({ error: "Grouped formula results are only supported by function fields" });
      return;
    }
    const formulaGroupErrors = await validateFormulaGroupResultReferences(
      { kind: "page", pageId: current.pageId },
      body.formulaConfigJson,
    );
    if (formulaGroupErrors.length) {
      res.status(400).json({ error: formulaGroupErrors.join("; ") });
      return;
    }
    if (body.formulaConfigJson.sources != null) {
      const formulaEntity = await effectiveEntityForPage(current.pageId);
      if (formulaEntity.entityId == null) {
        res.status(400).json({ error: "Structured formula sources require the page to be bound to an entity" });
        return;
      }
      const formulaSourceErrors = await validateFormulaSources(
        { kind: "page", pageId: current.pageId, entityId: formulaEntity.entityId },
        body.formulaConfigJson,
      );
      if (formulaSourceErrors.length) {
        res.status(400).json({ error: formulaSourceErrors.join("; ") });
        return;
      }
    }
    updateData.formulaConfigJson = normalizeFormulaFieldConfig(body.formulaConfigJson, nextType);
  } else if (body.fieldType != null && nextType !== "function") {
    // Clean stale affixes on a type transition even when formulaConfigJson was
    // omitted, without dropping expression/decimals or unknown legacy config.
    updateData.formulaConfigJson = normalizeFormulaFieldConfig(
      current.formulaConfigJson,
      nextType,
    );
  }
  if (body.percentConfigJson != null)
    updateData.percentConfigJson = clampFormulaDecimals(body.percentConfigJson);
  if (relationConfigToPersist !== undefined) {
    updateData.relationConfigJson = relationConfigToPersist ?? {};
  } else if ("relationConfigJson" in body) {
    updateData.relationConfigJson = body.relationConfigJson ?? {};
  }
  if ("permissionsJson" in body) updateData.permissionsJson = body.permissionsJson ?? {};
  if ("allowFormulaExport" in body) updateData.allowFormulaExport = body.allowFormulaExport ?? false;
  if (body.sortOrder != null) updateData.sortOrder = body.sortOrder;
  if (body.isActive != null) updateData.isActive = body.isActive;
  if (body.showInTable != null) updateData.showInTable = body.showInTable;
  if (body.isPinned != null) updateData.isPinned = body.isPinned;
  if (body.showColumnTotal != null) updateData.showColumnTotal = body.showColumnTotal;
  if (body.wrapText != null) updateData.wrapText = body.wrapText;
  if ("totalFillColor" in body) updateData.totalFillColor = body.totalFillColor ?? null;
  if ("totalTextColor" in body) updateData.totalTextColor = body.totalTextColor ?? null;
  if ("columnGroupId" in body) updateData.columnGroupId = body.columnGroupId ?? null;
  if (body.fileConfigJson != null) updateData.fileConfigJson = body.fileConfigJson as FileFieldConfig;
  if (pageRefConfigToPersist !== undefined) updateData.pageRefConfigJson = pageRefConfigToPersist;
  // See entity-field update: an omitted config must not allow a stored
  // structured schema to skip semantic validation at this write boundary.
  if (nextType === "function" && body.formulaConfigJson == null) {
    const storedSources = (current.formulaConfigJson as { sources?: unknown } | null)?.sources;
    if (Array.isArray(storedSources)) {
      const formulaEntity = await effectiveEntityForPage(current.pageId);
      if (formulaEntity.entityId == null) {
        res.status(400).json({ error: "Structured formula sources require the page to be bound to an entity" });
        return;
      }
      const currentSourceErrors = await validateFormulaSources(
        { kind: "page", pageId: current.pageId, entityId: formulaEntity.entityId },
        current.formulaConfigJson,
      );
      if (currentSourceErrors.length) {
        res.status(400).json({ error: currentSourceErrors.join("; ") });
        return;
      }
    }
  }
  if (Object.keys(updateData).length === 0) {
    res.status(400).json({ error: "No fields to update" });
    return;
  }
  try {
    const [field] = await db
      .update(pageFieldsTable)
      .set(updateData)
      .where(eq(pageFieldsTable.id, params.data.id))
      .returning();
    // Keep page_ref references consistent with SOURCE-side edits:
    //  - key rename → rewrite referencing configs to the new key;
    //  - type change to an ineligible kind → cascade-delete the references
    //    (same rule the user approved for source deletion).
    const keyRenamed = typeof updateData.fieldKey === "string" && updateData.fieldKey !== current.fieldKey;
    const becameIneligible = current.fieldType !== nextType && !PAGE_REF_SOURCE_TYPES.has(nextType);
    if (becameIneligible) {
      await cascadeDeletePageRefFields(current.pageId, current.fieldKey);
    } else if (keyRenamed) {
      await db
        .update(pageFieldsTable)
        .set({
          pageRefConfigJson: sql`jsonb_set(${pageFieldsTable.pageRefConfigJson}, '{sourceFieldKey}', to_jsonb(${updateData.fieldKey as string}::text))`,
        })
        .where(
          and(
            eq(pageFieldsTable.fieldType, "page_ref"),
            sql`(${pageFieldsTable.pageRefConfigJson} ->> 'sourcePageId')::int = ${current.pageId}`,
            sql`${pageFieldsTable.pageRefConfigJson} ->> 'sourceFieldKey' = ${current.fieldKey}`,
          ),
        );
    }
    const [resolved] = await withInheritedFormatRules([field]);
    res.json(publicPageField(resolved));
  } catch (err) {
    if (isUniqueViolation(err)) {
      res.status(409).json({ error: "A page field with this key already exists on this page" });
      return;
    }
    throw err;
  }
});

router.delete("/page-fields/:id", requireAuth, requireAdmin("pages"), async (req, res): Promise<void> => {
  const params = DeletePageFieldParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [deleted] = await db
    .delete(pageFieldsTable)
    .where(eq(pageFieldsTable.id, params.data.id))
    .returning({ id: pageFieldsTable.id, pageId: pageFieldsTable.pageId, fieldKey: pageFieldsTable.fieldKey });
  if (!deleted) {
    res.status(404).json({ error: "Page field not found" });
    return;
  }
  // A deleted field may be the SOURCE of page_ref fields on other pages —
  // remove those too so no dangling references remain (user-approved cascade).
  await cascadeDeletePageRefFields(deleted.pageId, deleted.fieldKey);
  res.json({ success: true, message: "Page field deleted" });
});

export async function sendPageRecordValues(
  req: Request,
  res: JsonSink,
  requestedRecordIds?: readonly number[],
  rawParams: unknown = req.params,
): Promise<void> {
  const params = ListPageRecordValuesParams.safeParse(rawParams);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const eff = await effectiveEntityForPage(params.data.pageId);
  if (!eff.found) {
    res.status(404).json({ error: "Page not found" });
    return;
  }
  if (eff.entityId == null) {
    res.status(400).json({ error: "Page has no entity" });
    return;
  }
  const entityId = eff.entityId;
  const perms = await getPermissions(req);
  if (!(perms.superAdmin || perms.admin.pages || perms.pageIds.includes(params.data.pageId))) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  // Record-level view permission on the page's effective entity is required
  // (honoring a mirror-page override when this page mirrors that entity).
  if (!(await assertRecord(req, res, entityId, "view", params.data.pageId))) return;
  const requested = requestedRecordIds == null
    ? null
    : [...new Set(requestedRecordIds)];
  if (requested?.length === 0) {
    res.json([]);
    return;
  }
  // Restrict the returned values to records the caller is actually allowed to
  // see: only rows of that entity, and only own rows under "own" scope.
  const { scope, scopeFieldKeys } = await effectiveScopeFor(req, perms, entityId, params.data.pageId);
  const where: SQL[] = [
    eq(pageRecordValuesTable.pageId, params.data.pageId),
    eq(entityRecordsTable.entityId, entityId),
  ];
  if (requested) where.push(idArrayAny(entityRecordsTable.id, requested));
  if (scope === "own") {
    const entityFields = await loadActiveEntityFields(entityId);
    where.push(await ownScopeWhere(entityId, scopeFieldKeys, req.user!.userId, entityFields));
  }
  const rvHiddenRowWhere = hiddenRowStatusWhere(effectiveStatusVisibility(perms, entityId).hiddenRowStatusIds);
  if (rvHiddenRowWhere) where.push(rvHiddenRowWhere);
  const rows = await db
    .select({
      recordId: pageRecordValuesTable.recordId,
      valuesJson: pageRecordValuesTable.valuesJson,
      version: pageRecordValuesTable.version,
      entityValuesJson: entityRecordsTable.valuesJson,
      entityArchivedAt: entityRecordsTable.archivedAt,
    })
    .from(pageRecordValuesTable)
    .innerJoin(entityRecordsTable, eq(entityRecordsTable.id, pageRecordValuesTable.recordId))
    .where(and(...where));

  // page_ref fields: merge the SOURCE page's values (same records) under this
  // page's field keys, gated by the viewer's access to the source page AND the
  // source field's own per-role visibility (this endpoint stays authoritative
  // even if the client never fetched the column metadata).
  const pageFieldCandidates = await db
    .select()
    .from(pageFieldsTable)
    .where(
      and(
        eq(pageFieldsTable.pageId, params.data.pageId),
        eq(pageFieldsTable.isActive, true),
      ),
    );
  const refCandidates = pageFieldCandidates.filter((field) => field.fieldType === "page_ref");
  const isSetupAdmin = perms.superAdmin || perms.admin.pages;
  const viewerRoleIds = isSetupAdmin ? [] : await getUserRoleIds(req);
  const refFields: PageField[] = [];
  for (const f of refCandidates) {
    const cfg = (f.pageRefConfigJson ?? {}) as PageRefFieldConfig;
    if (cfg.sourcePageId == null || !cfg.sourceFieldKey) continue;
    // Stale/ineligible source (deleted, deactivated, retyped) never resolves.
    const src = await loadPageRefSource(cfg);
    if (!src) continue;
    if (!isSetupAdmin) {
      // Source-page access boundary.
      if (!perms.pageIds.includes(cfg.sourcePageId)) continue;
      // The page_ref column's own per-role visibility.
      if (
        mostPermissiveFieldPerm(f.permissionsJson as FieldPermissions | null, viewerRoleIds, "view", perms, entityId, params.data.pageId) ===
        "hidden"
      )
        continue;
      // The SOURCE field's per-role visibility — a field hidden on page A must
      // not leak through a page_ref on page B.
      if (
        mostPermissiveFieldPerm(src.permissionsJson as FieldPermissions | null, viewerRoleIds, "view", perms, entityId, cfg.sourcePageId) ===
        "hidden"
      )
        continue;
    }
    refFields.push(f);
  }
  // A page_ref is an alias over the same entity record and must not depend on a
  // target page_record_values row already existing. Build the authorized base
  // record universe independently, then use absence token 0 for synthesized empty
  // target/source page maps. This also lets entity-only source formulas resolve
  // without creating page-local storage as a side effect.
  if (refFields.length > 0 || requested != null) {
    const baseRecordWhere: SQL[] = [eq(entityRecordsTable.entityId, entityId)];
    if (requested) baseRecordWhere.push(idArrayAny(entityRecordsTable.id, requested));
    if (scope === "own") {
      const activeFields = await loadActiveEntityFields(entityId);
      baseRecordWhere.push(await ownScopeWhere(entityId, scopeFieldKeys, req.user!.userId, activeFields));
    }
    if (rvHiddenRowWhere) baseRecordWhere.push(rvHiddenRowWhere);
    const authorizedBaseRows = await db
      .select({
        id: entityRecordsTable.id,
        valuesJson: entityRecordsTable.valuesJson,
        archivedAt: entityRecordsTable.archivedAt,
      })
      .from(entityRecordsTable)
      .where(and(...baseRecordWhere));
    const storedTargetById = new Map(rows.map((row) => [row.recordId, row]));
    for (const record of authorizedBaseRows) {
      if (!storedTargetById.has(record.id)) {
        rows.push({
          recordId: record.id,
          valuesJson: {},
          version: MISSING_PAGE_VALUE_VERSION,
          entityValuesJson: record.valuesJson,
          entityArchivedAt: record.archivedAt,
        });
      }
    }
  }
  // Keep active and archived formula base rows in separate cohorts. A mixed
  // "all" response must not broaden the dependency universe of its active rows
  // merely because an unrelated archived row was requested alongside them.
  const archivedRecordIds = new Set(
    rows.filter((row) => row.entityArchivedAt != null).map((row) => row.recordId),
  );
  const activeRecordIds = new Set(
    rows.filter((row) => row.entityArchivedAt == null).map((row) => row.recordId),
  );
  const archiveCohorts = [
    { ids: activeRecordIds, includeArchivedBaseRows: false },
    { ids: archivedRecordIds, includeArchivedBaseRows: true },
  ] as const;
  const visibleLocalFieldKeys = pageFieldCandidates
    .filter(
      (field) =>
        field.fieldType !== "page_ref" &&
        field.fieldType !== "function" &&
        field.fieldType !== "relation" &&
        field.fieldType !== "lookup" &&
        field.fieldType !== "created_at",
    )
    .filter(
      (field) =>
        isSetupAdmin ||
        mostPermissiveFieldPerm(
          field.permissionsJson as FieldPermissions | null,
          viewerRoleIds,
          "view",
          perms,
          entityId,
          params.data.pageId,
        ) !== "hidden",
    )
    .map((field) => field.fieldKey);
  const enrichedByRecord = new Map<
    number,
    {
      valuesJson: Record<string, unknown>;
      version: number;
      fieldVersions: Record<string, number>;
    }
  >();
  for (const row of rows) {
    enrichedByRecord.set(row.recordId, {
      valuesJson: { ...((row.valuesJson as Record<string, unknown>) ?? {}) },
      version: row.version,
      fieldVersions: Object.fromEntries(visibleLocalFieldKeys.map((fieldKey) => [fieldKey, row.version])),
    });
  }
  const sourcePageIds = [...new Set(refFields.map((f) => (f.pageRefConfigJson as PageRefFieldConfig).sourcePageId!))];
  const entityRows = new Map(rows.map((row) => [
    row.recordId,
    (row.entityValuesJson as Record<string, unknown>) ?? {},
  ]));
  const entityFields = await loadActiveEntityFields(entityId);
  const entityPerm = await effectiveRecordPerm(req, perms, entityId, params.data.pageId);
  const entityHidden = new Set(
    entityFields
      .filter((field) => resolveFieldAccess(field, perms, viewerRoleIds, entityId, entityPerm, params.data.pageId) === "hidden")
      .map((field) => field.fieldKey),
  );
  const sourceRowsByPage = new Map<
    number,
    Map<number, { valuesJson: Record<string, unknown>; version: number }>
  >();
  for (const spid of sourcePageIds) {
    const sourceAllowedIds = new Set<number>();
    for (const cohort of archiveCohorts) {
      if (cohort.ids.size === 0) continue;
      const sourcePermissions = await interactiveFormulaPermissions(
        req,
        entityId,
        spid,
        cohort.includeArchivedBaseRows,
      );
      const allowed = await sourcePermissions.filterRows({
        entityId,
        pageId: spid,
        recordIds: [...cohort.ids],
      });
      for (const id of allowed) sourceAllowedIds.add(id);
    }
    if (sourceAllowedIds.size === 0) {
      sourceRowsByPage.set(spid, new Map());
      continue;
    }
    // Same viewer boundary as the base query (entity rows + own scope +
    // hidden-row statuses), only the pageId differs.
    const srcWhere: SQL[] = [
      eq(pageRecordValuesTable.pageId, spid),
      eq(entityRecordsTable.entityId, entityId),
      idArrayAny(entityRecordsTable.id, [...sourceAllowedIds]),
    ];
    if (scope === "own") {
      const entityFields = await loadActiveEntityFields(entityId);
      srcWhere.push(await ownScopeWhere(entityId, scopeFieldKeys, req.user!.userId, entityFields));
    }
    if (rvHiddenRowWhere) srcWhere.push(rvHiddenRowWhere);
    const srcRows = await db
      .select({
        recordId: pageRecordValuesTable.recordId,
        valuesJson: pageRecordValuesTable.valuesJson,
        version: pageRecordValuesTable.version,
      })
      .from(pageRecordValuesTable)
      .innerJoin(entityRecordsTable, eq(entityRecordsTable.id, pageRecordValuesTable.recordId))
      .where(and(...srcWhere));
    for (const sr of srcRows) {
      const pageRows = sourceRowsByPage.get(spid) ?? new Map();
      pageRows.set(sr.recordId, {
        valuesJson: (sr.valuesJson as Record<string, unknown>) ?? {},
        version: sr.version,
      });
      sourceRowsByPage.set(spid, pageRows);
      // A source row can make a page_ref visible even when this page has no
      // base value row. Version 0 is the absence token; persisted rows start at 1.
      if (!enrichedByRecord.has(sr.recordId)) {
        enrichedByRecord.set(sr.recordId, {
          valuesJson: {},
          version: MISSING_PAGE_VALUE_VERSION,
          fieldVersions: Object.fromEntries(
            visibleLocalFieldKeys.map((fieldKey) => [fieldKey, MISSING_PAGE_VALUE_VERSION]),
          ),
        });
      }
    }
    // A formula is never persisted in page_record_values. Keep an authorized
    // empty input row so it can still be evaluated for this record.
    for (const recordId of sourceAllowedIds) {
      const pageRows = sourceRowsByPage.get(spid) ?? new Map();
      if (!pageRows.has(recordId)) {
        pageRows.set(recordId, { valuesJson: {}, version: MISSING_PAGE_VALUE_VERSION });
      }
      sourceRowsByPage.set(spid, pageRows);
    }
  }
  // Page-ref sources may themselves be formulas. Resolve those values through
  // the same lazy, permission-aware materializer used by ordinary page reads;
  // the result is kept only in this response map.
  for (const spid of sourcePageIds) {
    const sourceFields = await db.select().from(pageFieldsTable).where(and(
      eq(pageFieldsTable.pageId, spid), eq(pageFieldsTable.isActive, true),
    ));
    const sourceHidden = new Set(sourceFields
      .filter((field) =>
        (
          !isSetupAdmin &&
          mostPermissiveFieldPerm(
            field.permissionsJson as FieldPermissions | null, viewerRoleIds, "view", perms, entityId, spid,
          ) === "hidden"
        ) ||
        (
          field.fieldType === "function" &&
          (field.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null)?.groupResult?.enabled === true
        ))
      .map((field) => field.fieldKey));
    const sourceRows = sourceRowsByPage.get(spid);
    if (!sourceRows) continue;
    const sourceIds = [...sourceRows.keys()];
    const sourceInputs = new Map<number, Record<string, unknown>>();
    for (const cohort of archiveCohorts) {
      const cohortSourceIds = sourceIds.filter((id) => cohort.ids.has(id));
      if (cohortSourceIds.length === 0) continue;
      const cohortInputs = await mergeLinkedFormulaInputs({
        entityId,
        pageId: spid,
        rows: cohortSourceIds.map((id) => ({ id, values: entityRows.get(id) ?? {} })),
        fields: [...entityFields.filter((field) => !entityHidden.has(field.fieldKey)), ...sourceFields.filter((field) => !sourceHidden.has(field.fieldKey))],
        permissions: await interactiveFormulaPermissions(
          req,
          entityId,
          spid,
          cohort.includeArchivedBaseRows,
        ),
      });
      for (const [id, values] of cohortInputs) sourceInputs.set(id, values);
    }
    const computed = materializeVisiblePageFormulas({
      entityId,
      pageId: spid,
      rows: sourceIds.map((id) => ({
        id,
        entityValues: entityRows.get(id) ?? {},
        pageValues: sourceRows.get(id)!.valuesJson,
      })),
      entityFields,
      pageFields: sourceFields,
      hiddenEntity: entityHidden,
      hiddenPage: sourceHidden,
      linkedInputs: sourceInputs,
      formulaOptions: await loadFormulaOptions(),
    });
    for (const [id, values] of computed) {
      const source = sourceRows.get(id);
      if (source) source.valuesJson = values;
    }
  }
  for (const [recordId, target] of enrichedByRecord) {
    for (const field of refFields) {
      const cfg = field.pageRefConfigJson as PageRefFieldConfig;
      const source = sourceRowsByPage.get(cfg.sourcePageId!)?.get(recordId);
      // A missing source row has the same absence token as a missing base row.
      // Crucially, this version is keyed by the visible alias field so a
      // client never confuses it with another page_ref's independent source row.
      target.fieldVersions[field.fieldKey] = source?.version ?? MISSING_PAGE_VALUE_VERSION;
      const value = source?.valuesJson[cfg.sourceFieldKey!];
      if (value !== undefined && value !== null) target.valuesJson[field.fieldKey] = value;
    }
  }
  // Page formulas are derived response data just like entity formulas. Resolve
  // their structured inputs on the server, then emit only visible scalar field
  // results under the page field's ordinary key.
  // entityRows is initialized above so source page formulas can use it.
  const pageHidden = new Set(
    pageFieldCandidates
      .filter((field) => !isSetupAdmin && mostPermissiveFieldPerm(
        field.permissionsJson as FieldPermissions | null,
        viewerRoleIds, "view", perms, entityId, params.data.pageId,
      ) === "hidden")
      .map((field) => field.fieldKey),
  );
  const formulaRows = [...enrichedByRecord.entries()].map(([id, value]) => ({
    id,
    values: projectViewerFormulaValues(
      entityRows.get(id) ?? {},
      entityFields.filter((field) => !entityHidden.has(field.fieldKey)),
    ),
  }));
  const linkedInputs = new Map<number, Record<string, unknown>>();
  for (const cohort of archiveCohorts) {
    const cohortFormulaRows = formulaRows.filter((row) => cohort.ids.has(row.id));
    if (cohortFormulaRows.length === 0) continue;
    const cohortInputs = await mergeLinkedFormulaInputs({
      entityId,
      pageId: params.data.pageId,
      rows: cohortFormulaRows,
      fields: [
        ...entityFields.filter((field) => !entityHidden.has(field.fieldKey)),
        ...pageFieldCandidates.filter((field) => !pageHidden.has(field.fieldKey)),
      ],
      permissions: await interactiveFormulaPermissions(
        req,
        entityId,
        params.data.pageId,
        cohort.includeArchivedBaseRows,
      ),
    });
    for (const [id, values] of cohortInputs) linkedInputs.set(id, values);
  }
  const pageFormulaValues = materializeVisiblePageFormulas({
    entityId,
    pageId: params.data.pageId,
    rows: [...enrichedByRecord.entries()].map(([id, value]) => ({
      id,
      entityValues: entityRows.get(id) ?? {},
      pageValues: value.valuesJson,
    })),
    entityFields,
    pageFields: pageFieldCandidates,
    hiddenEntity: entityHidden,
    hiddenPage: pageHidden,
    linkedInputs,
  });
  for (const [id, values] of pageFormulaValues) {
    const target = enrichedByRecord.get(id);
    if (target) target.valuesJson = values;
  }
  res.json(
    [...enrichedByRecord.entries()].map(([recordId, value]) => ({
      recordId,
      ...value,
    })),
  );
}

router.get("/pages/:pageId/record-values", requireAuth, async (req, res): Promise<void> => {
  await sendPageRecordValues(req, res);
});

router.post("/pages/:pageId/record-values/query", requireAuth, async (req, res): Promise<void> => {
  const parsed = QueryPageRecordValuesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  await sendPageRecordValues(req, res, parsed.data.recordIds);
});

router.put("/pages/:pageId/records/:recordId/values", requireAuth, async (req, res): Promise<void> => {
  const params = SetPageRecordValuesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = SetPageRecordValuesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { pageId, recordId } = params.data;
  const eff = await effectiveEntityForPage(pageId);
  if (!eff.found) {
    res.status(404).json({ error: "Page not found" });
    return;
  }
  if (eff.entityId == null) {
    res.status(400).json({ error: "Page has no entity" });
    return;
  }
  const entityId = eff.entityId;
  const [record] = await db
    .select({
      id: entityRecordsTable.id,
      entityId: entityRecordsTable.entityId,
      statusId: entityRecordsTable.statusId,
      valuesJson: entityRecordsTable.valuesJson,
    })
    .from(entityRecordsTable)
    .where(eq(entityRecordsTable.id, recordId));
  if (!record) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  // The record must belong to this page's effective entity (no cross-entity writes).
  if (record.entityId !== entityId) {
    res.status(400).json({ error: "Record does not belong to this page" });
    return;
  }
  // Record-level update permission on the effective entity is required
  // (honoring a mirror-page override when this page mirrors that entity).
  if (!(await assertRecord(req, res, entityId, "update", pageId))) return;
  if (!(await assertRecordsUnlocked(req, res, [recordId]))) return;
  // Under "own" scope, the caller may only write to records they own.
  const perms = await getPermissions(req);
  const { scope, scopeFieldKeys } = await effectiveScopeFor(req, perms, entityId, pageId);
  if (
    scope === "own" &&
    !(await isRecordOwned(
      entityId,
      { id: record.id, valuesJson: record.valuesJson },
      scopeFieldKeys,
      req.user!.userId,
      await loadActiveEntityFields(entityId),
    ))
  ) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  const fields = await db
    .select()
    .from(pageFieldsTable)
    .where(and(eq(pageFieldsTable.pageId, pageId), eq(pageFieldsTable.isActive, true)));
  const entityFields = await loadActiveEntityFields(entityId);
  const incoming = { ...((parsed.data.valuesJson ?? {}) as Record<string, unknown>) };
  const [existing] = await db
    .select({ id: pageRecordValuesTable.id, valuesJson: pageRecordValuesTable.valuesJson, version: pageRecordValuesTable.version })
    .from(pageRecordValuesTable)
    .where(and(eq(pageRecordValuesTable.pageId, pageId), eq(pageRecordValuesTable.recordId, recordId)));
  const prevValues = (existing?.valuesJson as Record<string, unknown> | undefined) ?? {};
  const roleIds = perms.superAdmin ? [] : await getUserRoleIds(req);
  const pageRefKeys = new Set(fields.filter((f) => f.fieldType === "page_ref").map((f) => f.fieldKey));
  const hasIncomingRefAlias = Object.keys(incoming).some((key) => pageRefKeys.has(key));
  const hasIncomingTargetField = Object.keys(incoming).some((key) =>
    fields.some((f) => f.fieldType !== "page_ref" && f.fieldKey === key),
  );
  // Per-field permission boundary (hard, server-side): the PUT replaces the
  // WHOLE map, so for fields the caller may not edit we (a) preserve the stored
  // value when it is missing/unchanged — a viewer resaving the row must not
  // wipe values it cannot touch (hidden ones it never even received) — and
  // (b) reject an actual change to a view-only/hidden field.
  if (!perms.superAdmin) {
    for (const f of fields) {
      // page_ref aliases are compared against and authorized on their SOURCE
      // value below; they never have a stored value in this page's own map.
      if (f.fieldType === "page_ref") continue;
      const p = mostPermissiveFieldPerm(f.permissionsJson as FieldPermissions | null, roleIds, "edit", perms, entityId, pageId);
      if (p === "edit") continue;
      const prev = prevValues[f.fieldKey];
      const changed =
        f.fieldKey in incoming
          ? JSON.stringify(incoming[f.fieldKey] ?? null) !== JSON.stringify(prev ?? null)
          : false;
      if (p === "hidden" || !changed) {
        // Preserve the stored value (hidden values were never sent to this caller).
        if (prev !== undefined) incoming[f.fieldKey] = prev;
        else delete incoming[f.fieldKey];
        continue;
      }
      res.status(403).json({ error: `Field "${f.fieldKey}" is read-only for your role` });
      return;
    }
  }

  type SourceWriteState = {
    pageId: number;
    fields: PageField[];
    prevValues: Record<string, unknown>;
    changedKeys: Set<string>;
    requestedValues: Map<string, unknown>;
    aliasFieldKeys: Set<string>;
    writtenPrevValues?: Record<string, unknown>;
    validatedValues?: Record<string, unknown>;
    writtenVersion?: number;
    scope?: Awaited<ReturnType<typeof effectiveScopeFor>>;
    rowBoundaryChecked: boolean;
  };
  const sourceStates = new Map<number, SourceWriteState>();
  const pendingSourceValues = new Map<string, unknown>();
  const getSourceState = async (sourcePageId: number): Promise<SourceWriteState> => {
    const cached = sourceStates.get(sourcePageId);
    if (cached) return cached;
    const [sourceFields, sourceExistingRows] = await Promise.all([
      db
        .select()
        .from(pageFieldsTable)
        .where(and(eq(pageFieldsTable.pageId, sourcePageId), eq(pageFieldsTable.isActive, true))),
      db
        .select({ id: pageRecordValuesTable.id, valuesJson: pageRecordValuesTable.valuesJson })
        .from(pageRecordValuesTable)
        .where(and(eq(pageRecordValuesTable.pageId, sourcePageId), eq(pageRecordValuesTable.recordId, recordId))),
    ]);
    const sourceExisting = sourceExistingRows[0];
    const sourcePrev = (sourceExisting?.valuesJson as Record<string, unknown> | undefined) ?? {};
    const state: SourceWriteState = {
      pageId: sourcePageId,
      fields: sourceFields,
      prevValues: sourcePrev,
      changedKeys: new Set(),
      requestedValues: new Map(),
      aliasFieldKeys: new Set(),
      rowBoundaryChecked: false,
    };
    sourceStates.set(sourcePageId, state);
    return state;
  };

  for (const refField of fields.filter((f) => f.fieldType === "page_ref")) {
    const hasIncomingAlias = Object.prototype.hasOwnProperty.call(incoming, refField.fieldKey);
    const requestedRaw = hasIncomingAlias ? incoming[refField.fieldKey] : undefined;
    // The alias is response-only. Remove it before validating/storing this
    // page's own values, regardless of whether it represents a real change.
    delete incoming[refField.fieldKey];
    // page_ref aliases are PATCH-like even though this endpoint historically
    // replaces the target page's full map: omission always means "leave the
    // source unchanged". An explicit empty/null value is the clear operation.
    if (!hasIncomingAlias) continue;

    // Authorize the public alias before inspecting any private source metadata.
    // Otherwise a hidden/read-only alias with stale config could distinguish a
    // missing source from a valid one through the response status or message.
    if (
      !perms.superAdmin &&
      mostPermissiveFieldPerm(
        refField.permissionsJson as FieldPermissions | null,
        roleIds,
        "edit",
        perms,
        entityId,
        pageId,
      ) !== "edit"
    ) {
      res.status(403).json({ error: `Field "${refField.fieldKey}" is not editable for your role` });
      return;
    }

    const cfg = (refField.pageRefConfigJson ?? {}) as PageRefFieldConfig;
    if (cfg.sourcePageId == null || !cfg.sourceFieldKey) {
      if (hasIncomingAlias) {
        res.status(400).json({ error: `Field "${refField.fieldKey}" has no valid source` });
        return;
      }
      continue;
    }
    const [sourceField, sourceEff] = await Promise.all([
      loadPageRefSource(cfg),
      effectiveEntityForPage(cfg.sourcePageId),
    ]);
    if (!sourceField || !sourceEff.found || sourceEff.entityId == null || sourceEff.entityId !== entityId) {
      if (hasIncomingAlias) {
        res.status(400).json({ error: `Source for field "${refField.fieldKey}" is unavailable` });
        return;
      }
      continue;
    }

    const sourceState = await getSourceState(cfg.sourcePageId);
    sourceState.aliasFieldKeys.add(refField.fieldKey);
    const sourcePrev = sourceState.prevValues[cfg.sourceFieldKey];
    const sourceFieldPerm = perms.superAdmin
      ? "edit"
      : mostPermissiveFieldPerm(
          sourceField.permissionsJson as FieldPermissions | null,
          roleIds,
          "edit",
          perms,
          entityId,
          cfg.sourcePageId,
        );
    const sourceRecordPerm = await effectiveRecordPerm(req, perms, entityId, cfg.sourcePageId);
    const pageAccessAllowed =
      perms.superAdmin || (perms.pageIds.includes(pageId) && perms.pageIds.includes(cfg.sourcePageId));
    const refWritable =
      sourceField.fieldType !== "function" && (perms.superAdmin ||
      (pageAccessAllowed &&
        sourceFieldPerm === "edit" &&
        sourceRecordPerm?.update === true));
    const requested = isEmpty(requestedRaw) ? undefined : requestedRaw;
    const changed = JSON.stringify(sourcePrev ?? null) !== JSON.stringify(requested ?? null);

    if (!refWritable) {
      // A page_ref denial must not disclose which private source boundary
      // failed. In particular, same-value requests still cross every boundary:
      // otherwise their allow/deny result becomes an oracle for source values.
      res.status(403).json({ error: `Field "${refField.fieldKey}" is not editable for your role` });
      return;
    }
    if (!perms.superAdmin) {
      if (!sourceState.rowBoundaryChecked) {
        const sourceScope = await effectiveScopeFor(req, perms, entityId, cfg.sourcePageId);
        sourceState.scope = sourceScope;
        if (
          sourceScope.scope === "own" &&
          !(await isRecordOwned(
            entityId,
            { id: record.id, valuesJson: record.valuesJson },
            sourceScope.scopeFieldKeys,
            req.user!.userId,
            await loadActiveEntityFields(entityId),
          ))
        ) {
          res.status(404).json({ error: "Record not found" });
          return;
        }
        if (
          record.statusId != null &&
          effectiveStatusVisibility(perms, entityId).hiddenRowStatusIds.includes(record.statusId)
        ) {
          res.status(404).json({ error: "Record not found" });
          return;
        }
        sourceState.rowBoundaryChecked = true;
      }
    }
    if (!changed) continue;

    const sourceIdentity = `${cfg.sourcePageId}\u0000${cfg.sourceFieldKey}`;
    if (pendingSourceValues.has(sourceIdentity)) {
      const alreadyRequested = pendingSourceValues.get(sourceIdentity);
      if (JSON.stringify(alreadyRequested ?? null) !== JSON.stringify(requested ?? null)) {
        res.status(400).json({ error: `Conflicting values for source field "${cfg.sourceFieldKey}"` });
        return;
      }
    } else {
      pendingSourceValues.set(sourceIdentity, requested);
    }
    sourceState.changedKeys.add(cfg.sourceFieldKey);
    sourceState.requestedValues.set(cfg.sourceFieldKey, requested);
  }

  const gdriveEnabled = await isGoogleDriveModuleEnabled();
  // The endpoint's historical contract is full-map replacement for this
  // page's own fields. A request containing only page_ref aliases is different:
  // those aliases belong to source pages, so page B's map must be preserved.
  const aliasOnlyWrite = hasIncomingRefAlias && !hasIncomingTargetField;
  const targetInput = aliasOnlyWrite ? prevValues : incoming;
  const result = validatePageValues(fields, targetInput, gdriveEnabled, prevValues);
  if ("error" in result) {
    res.status(400).json({ error: result.error });
    return;
  }
  const targetUserRefError = await validatePageUserRefs(fields, result.values);
  if (targetUserRefError) {
    res.status(400).json({ error: targetUserRefError });
    return;
  }
  for (const sourceState of sourceStates.values()) {
    if (sourceState.changedKeys.size === 0) continue;
    const sourcePatch = Object.fromEntries(
      [...sourceState.requestedValues].filter(([, value]) => value !== undefined),
    );
    const sourcePrevPatch = Object.fromEntries(
      [...sourceState.requestedValues.keys()]
        .filter((fieldKey) => Object.prototype.hasOwnProperty.call(sourceState.prevValues, fieldKey))
        .map((fieldKey) => [fieldKey, sourceState.prevValues[fieldKey]]),
    );
    const sourceResult = validatePageValues(
      sourceState.fields,
      sourcePatch,
      gdriveEnabled,
      sourcePrevPatch,
    );
    if ("error" in sourceResult) {
      res.status(400).json({ error: sourceResult.error });
      return;
    }
    const sourceUserRefError = await validatePageUserRefs(sourceState.fields, sourceResult.values);
    if (sourceUserRefError) {
      res.status(400).json({ error: sourceUserRefError });
      return;
    }
  }
  const preliminaryTargetChangedKeys = diffChangedKeys(prevValues, result.values);
  const shouldWriteTarget = !aliasOnlyWrite && preliminaryTargetChangedKeys.length > 0;
  let writtenTargetPrevValues = prevValues;
  let writtenTargetValues = result.values;
  let writtenTargetVersion = existing?.version ?? MISSING_PAGE_VALUE_VERSION;
  const mappedTransitionState: { value: MappedStatusTransitionResult | null } = { value: null };

  class LockedPageValidationError extends Error {}
  class LockedPageNotFoundError extends Error {}
  class LockedPageConflictError extends Error {
    constructor(message: string, readonly pageId: number, readonly currentVersion: number) {
      super(message);
    }
  }
  try {
    await db.transaction(async (tx) => {
      const [lockedEntityRecord] = await tx
        .select()
        .from(entityRecordsTable)
        .where(and(eq(entityRecordsTable.id, recordId), eq(entityRecordsTable.entityId, entityId)))
        .for("update");
      if (!lockedEntityRecord) throw new LockedPageValidationError("Record not found");
      const lockedTargetScope = await effectiveScopeFor(req, perms, entityId, pageId, tx);
      if (
        lockedTargetScope.scope === "own" &&
        !(await isRecordOwned(entityId, lockedEntityRecord, lockedTargetScope.scopeFieldKeys, req.user!.userId, entityFields, tx))
      ) {
        throw new LockedPageNotFoundError("Record not found");
      }
      if (
        lockedEntityRecord.statusId != null &&
        effectiveStatusVisibility(perms, entityId).hiddenRowStatusIds.includes(lockedEntityRecord.statusId)
      ) {
        throw new LockedPageValidationError("Record not found");
      }
      // The initial source own-scope check is only a fast preflight. Re-check
      // every supplied alias's source page against the entity row locked above,
      // including no-op aliases, so ownership cannot change between preflight
      // and the source write/status effects.
      if (!perms.superAdmin) {
        for (const sourceState of sourceStates.values()) {
          const sourceScope = await effectiveScopeFor(req, perms, entityId, sourceState.pageId, tx);
          if (
            sourceScope?.scope === "own" &&
            !(await isRecordOwned(
              entityId,
              lockedEntityRecord,
              sourceScope.scopeFieldKeys,
              req.user!.userId,
              entityFields,
              tx,
            ))
          ) {
            throw new LockedPageNotFoundError("Record not found");
          }
        }
      }
      const touchedSourceStates = [...sourceStates.values()]
        .filter((state) => state.changedKeys.size > 0)
        .sort((a, b) => a.pageId - b.pageId);
      const lockPageIds = [
        ...new Set([
          ...(shouldWriteTarget ? [pageId] : []),
          ...touchedSourceStates.map((state) => state.pageId),
        ]),
      ].sort((a, b) => a - b);
      if (parsed.data.expectedVersion != null && lockPageIds.length !== 1) {
        throw new LockedPageValidationError(
          "expectedVersion is ambiguous when one request touches multiple page value rows; use expectedVersions",
        );
      }
      const expectedVersions = parsed.data.expectedVersions ?? {};
      for (const key of Object.keys(expectedVersions)) {
        const expectedPageId = Number(key);
        if (!Number.isInteger(expectedPageId) || !lockPageIds.includes(expectedPageId)) {
          throw new LockedPageValidationError(`expectedVersions contains untouched pageId "${key}"`);
        }
      }
      // Every writer through this endpoint takes the same per-(page,record)
      // advisory lock. Sorting prevents deadlocks when one request touches page
      // B plus several source pages. This also serializes missing-row inserts.
      for (const lockPageId of lockPageIds) {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock((${lockPageId}::bigint << 32) | ${recordId}::bigint)`,
        );
      }
      const lockedRowsByPage = new Map<number, { valuesJson: unknown; version: number } | undefined>();
      for (const lockPageId of lockPageIds) {
        const [lockedRow] = await tx
          .select({ valuesJson: pageRecordValuesTable.valuesJson, version: pageRecordValuesTable.version })
          .from(pageRecordValuesTable)
          .where(and(eq(pageRecordValuesTable.pageId, lockPageId), eq(pageRecordValuesTable.recordId, recordId)))
          .for("update");
        lockedRowsByPage.set(lockPageId, lockedRow);
      }
      // Validate every row CAS before any INSERT/UPDATE. Missing rows use the
      // distinct absence token 0 and are serialized by the advisory lock above.
      for (const lockPageId of lockPageIds) {
        const lockedVersion =
          lockedRowsByPage.get(lockPageId)?.version ?? MISSING_PAGE_VALUE_VERSION;
        const expected =
          expectedVersions[String(lockPageId)] ??
          (parsed.data.expectedVersion != null && lockPageIds.length === 1 ? parsed.data.expectedVersion : undefined);
        if (expected != null && lockedVersion !== expected) {
          throw new LockedPageConflictError(
            `Stale page values for page ${lockPageId} (current version ${lockedVersion})`,
            lockPageId,
            lockedVersion,
          );
        }
      }

      const prepared: {
        pageId: number;
        before: Record<string, unknown>;
        after: Record<string, unknown>;
        sourceState?: (typeof touchedSourceStates)[number];
      }[] = [];
      if (shouldWriteTarget) {
        const lockedTarget = lockedRowsByPage.get(pageId);
        writtenTargetPrevValues =
          (lockedTarget?.valuesJson as Record<string, unknown> | undefined) ?? {};
        for (const fieldKey of preliminaryTargetChangedKeys) {
          const beforeLock = prevValues[fieldKey];
          const afterLock = writtenTargetPrevValues[fieldKey];
          if (JSON.stringify(beforeLock ?? null) !== JSON.stringify(afterLock ?? null)) {
            throw new LockedPageConflictError(
              `Page field "${fieldKey}" changed while this value was being saved`,
              pageId,
              lockedTarget?.version ?? MISSING_PAGE_VALUE_VERSION,
            );
          }
        }
        const rebasedTargetValues = { ...writtenTargetPrevValues };
        for (const fieldKey of preliminaryTargetChangedKeys) {
          if (Object.prototype.hasOwnProperty.call(result.values, fieldKey)) {
            rebasedTargetValues[fieldKey] = result.values[fieldKey];
          } else {
            delete rebasedTargetValues[fieldKey];
          }
        }
        const lockedTargetResult = validatePageValues(
          fields,
          rebasedTargetValues,
          gdriveEnabled,
          writtenTargetPrevValues,
        );
        if ("error" in lockedTargetResult) {
          throw new LockedPageValidationError(lockedTargetResult.error);
        }
        const lockedTargetUserRefError = await validatePageUserRefs(fields, lockedTargetResult.values, tx);
        if (lockedTargetUserRefError) {
          throw new LockedPageValidationError(lockedTargetUserRefError);
        }
        writtenTargetValues = lockedTargetResult.values;
        prepared.push({ pageId, before: writtenTargetPrevValues, after: writtenTargetValues });
      }

      for (const sourceState of touchedSourceStates) {
        const lockedSource = lockedRowsByPage.get(sourceState.pageId);
        const lockedPrev =
          (lockedSource?.valuesJson as Record<string, unknown> | undefined) ?? {};
        for (const fieldKey of sourceState.requestedValues.keys()) {
          const beforeLock = sourceState.prevValues[fieldKey];
          const afterLock = lockedPrev[fieldKey];
          if (JSON.stringify(beforeLock ?? null) !== JSON.stringify(afterLock ?? null)) {
            throw new LockedPageConflictError(
              `Source field "${fieldKey}" changed while this value was being saved`,
              sourceState.pageId,
              lockedSource?.version ?? MISSING_PAGE_VALUE_VERSION,
            );
          }
        }
        const sourcePatch: Record<string, unknown> = {};
        const sourcePrevPatch: Record<string, unknown> = {};
        for (const [fieldKey, requested] of sourceState.requestedValues) {
          if (requested !== undefined) sourcePatch[fieldKey] = requested;
          if (Object.prototype.hasOwnProperty.call(lockedPrev, fieldKey)) {
            sourcePrevPatch[fieldKey] = lockedPrev[fieldKey];
          }
        }
        const lockedResult = validatePageValues(
          sourceState.fields,
          sourcePatch,
          gdriveEnabled,
          sourcePrevPatch,
        );
        if ("error" in lockedResult) {
          throw new LockedPageValidationError(lockedResult.error);
        }
        const lockedSourceUserRefError = await validatePageUserRefs(
          sourceState.fields,
          lockedResult.values,
          tx,
        );
        if (lockedSourceUserRefError) {
          throw new LockedPageValidationError(lockedSourceUserRefError);
        }
        // Validation normalizes the changed scalar values but intentionally
        // returns only active known fields. A page_ref write is a key-level
        // patch, so preserve every unrelated stored key (including values of
        // currently inactive fields) instead of rebuilding the whole source map.
        const finalSourceValues = { ...lockedPrev };
        for (const fieldKey of sourceState.requestedValues.keys()) {
          if (Object.prototype.hasOwnProperty.call(lockedResult.values, fieldKey)) {
            finalSourceValues[fieldKey] = lockedResult.values[fieldKey];
          } else {
            delete finalSourceValues[fieldKey];
          }
        }
        sourceState.writtenPrevValues = lockedPrev;
        sourceState.validatedValues = finalSourceValues;
        if (diffChangedKeys(lockedPrev, finalSourceValues).length === 0) continue;
        prepared.push({
          pageId: sourceState.pageId,
          before: lockedPrev,
          after: finalSourceValues,
          sourceState,
        });
      }

      // Every row/pair lock is held before candidates are computed. Acquire the
      // complete introduced-ID union once in canonical order, then validate and
      // write; no later step can add another Drive lock in a reversed order.
      await lockGdriveFileIds(
        tx,
        prepared.flatMap(({ before, after }) => newlyIntroducedGdriveFileIds(before, after)),
      );
      for (const item of prepared) {
        await validateGdriveFileReferencesUnderLock(tx, item.before, item.after);
      }
      const mappedTargets = new Set<number>();
      for (const item of prepared) {
        const itemFields = item.sourceState?.fields ?? fields;
        const mapped = mappedStatusForChangedValues(itemFields, item.before, item.after);
        if ("error" in mapped) throw new LockedPageValidationError(mapped.error);
        if (mapped.statusId != null) mappedTargets.add(mapped.statusId);
      }
      if (mappedTargets.size > 1) {
        throw new LockedPageValidationError("Changed page select fields require different system statuses");
      }
      const [mappedStatusId] = mappedTargets;
      if (mappedStatusId != null) {
        if (mappedStatusId !== lockedEntityRecord.statusId &&
            !await pageStatusChangeAllowed(entityId, pageId, mappedStatusId)) {
          throw new LockedPageValidationError("This status is not available on this page");
        }
        mappedTransitionState.value = await applyMappedStatusTransition({
          tx,
          record: lockedEntityRecord,
          targetStatusId: mappedStatusId,
          fields: entityFields,
          permissions: perms,
          gdriveModuleEnabled: gdriveEnabled,
        });
      }
      for (const item of prepared) {
        const [written] = await tx
          .insert(pageRecordValuesTable)
          .values({
            pageId: item.pageId,
            recordId,
            valuesJson: item.after,
          })
          .onConflictDoUpdate({
            target: [pageRecordValuesTable.pageId, pageRecordValuesTable.recordId],
            set: { valuesJson: item.after },
          })
          .returning({ version: pageRecordValuesTable.version });
        if (item.sourceState) item.sourceState.writtenVersion = written!.version;
        else writtenTargetVersion = written!.version;
      }
    });
  } catch (err) {
    if (err instanceof UserReferenceBusyError) {
      res.status(409).json({ error: err.message });
      return;
    }
    if (err instanceof DriveFileTombstonedError) {
      res.status(409).json({ error: err.message });
      return;
    }
    if (err instanceof MappedStatusTransitionError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof LockedPageConflictError) {
      res.status(409).json({
        error: err.message,
        recordId,
        pageId: err.pageId,
        currentVersion: err.currentVersion,
      });
      return;
    }
    if (err instanceof LockedPageNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof LockedPageValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    throw err;
  }
  if (mappedTransitionState.value) {
    const transition = mappedTransitionState.value;
    const auditEntries = diffValues(
      transition.beforeValues,
      transition.afterValues,
      entityFields.map((field) => field.fieldKey),
    ).map((change) => ({ entityId, recordId, ...change, userId: req.user!.userId }));
    auditEntries.push({
      entityId,
      recordId,
      fieldKey: AUDIT_STATUS,
      oldValue: transition.beforeStatusId == null ? null : String(transition.beforeStatusId),
      newValue: String(transition.afterStatusId),
      userId: req.user!.userId,
    });
    if (transition.beforeArchivedAt == null && transition.afterArchivedAt != null) {
      auditEntries.push({
        entityId,
        recordId,
        fieldKey: AUDIT_ARCHIVED,
        oldValue: "false",
        newValue: "true",
        userId: req.user!.userId,
      });
    }
    await writeAudit(auditEntries, req.log);
    const changedFields = diffValues(
      transition.beforeValues,
      transition.afterValues,
      entityFields.map((field) => field.fieldKey),
    ).map((change) => change.fieldKey);
    if (transition.beforeArchivedAt == null && transition.afterArchivedAt != null) {
      changedFields.push(ARCHIVED_CHANGED_FIELD);
    }
    await trashRemovedServerFiles(
      req,
      entityId,
      recordId,
      transition.beforeValues,
      transition.afterValues,
    );
    await emitEvent([
      {
        eventName: EVENT_RECORD_UPDATED,
        entityId,
        recordId,
        payload: { actorUserId: req.user!.userId, changedFields, version: transition.version },
      },
      {
        eventName: EVENT_STATUS_CHANGED,
        entityId,
        recordId,
        payload: {
          actorUserId: req.user!.userId,
          from: transition.beforeStatusId,
          to: transition.afterStatusId,
          version: transition.version,
        },
      },
    ], req.log);
  }
  // Local files removed from page-local file fields go to the file trash
  // (best-effort, never blocks the write) — same recovery path as entity fields.
  if (shouldWriteTarget) {
    await trashRemovedPageServerFiles(
      req,
      entityId,
      pageId,
      recordId,
      writtenTargetPrevValues,
      writtenTargetValues,
    );
  }
  // Emit a best-effort event for any page-field whose value actually changed,
  // so automations with a `page_field_changed` trigger can react. The event
  // carries the page's effective entity so the engine can find that entity's
  // automations. Never let a failed emit break the write.
  const changedPageFieldKeys = shouldWriteTarget
    ? diffChangedKeys(writtenTargetPrevValues, writtenTargetValues)
    : [];
  if (shouldWriteTarget && changedPageFieldKeys.length > 0) {
    await emitEvent(
      {
        eventName: EVENT_PAGE_FIELD_SAVED,
        entityId,
        recordId,
        payload: {
          pageId,
          changedPageFieldKeys,
          actorUserId: req.user!.userId,
          version: writtenTargetVersion,
        },
      },
      req.log,
    );
  }
  for (const sourceState of sourceStates.values()) {
    if (!sourceState.writtenPrevValues || !sourceState.validatedValues) continue;
    const sourceChangedKeys = diffChangedKeys(
      sourceState.writtenPrevValues,
      sourceState.validatedValues,
    );
    if (sourceChangedKeys.length === 0) continue;
    await emitEvent(
      {
        eventName: EVENT_PAGE_FIELD_SAVED,
        entityId,
        recordId,
        payload: {
          pageId: sourceState.pageId,
          changedPageFieldKeys: sourceChangedKeys,
          actorUserId: req.user!.userId,
          version: sourceState.writtenVersion,
        },
      },
      req.log,
    );
  }
  const fieldVersions: Record<string, number> = {};
  for (const field of fields) {
    if (
      field.fieldType !== "page_ref" &&
      field.fieldType !== "function" &&
      field.fieldType !== "relation" &&
      field.fieldType !== "lookup" &&
      field.fieldType !== "created_at" &&
      (perms.superAdmin ||
        mostPermissiveFieldPerm(
          field.permissionsJson as FieldPermissions | null,
          roleIds,
          "view",
          perms,
          entityId,
          pageId,
        ) !== "hidden")
    ) {
      fieldVersions[field.fieldKey] = writtenTargetVersion;
    }
  }
  for (const sourceState of sourceStates.values()) {
    const version = sourceState.writtenVersion;
    if (version == null) continue;
    for (const aliasFieldKey of sourceState.aliasFieldKeys) fieldVersions[aliasFieldKey] = version;
  }
  res.json({
    recordId,
    valuesJson: writtenTargetValues,
    version: writtenTargetVersion,
    fieldVersions,
  });
});

class BulkPageFieldUpdateError extends Error {
  constructor(
    readonly status: number,
    readonly recordId: number | null,
    message: string,
  ) {
    super(recordId == null ? message : `Запись ${recordId}: ${message}`);
  }
}

/**
 * Atomically set ONE page-local field to ONE value across selected records.
 * Direct fields patch this page's value map; page_ref aliases patch only their
 * source page/key. Every record is locked and re-checked, and a same-key change
 * observed between the initial snapshot and lock acquisition returns 409 rather
 * than silently overwriting it.
 */
router.post("/pages/:pageId/records/bulk-field-values", requireAuth, async (req, res): Promise<void> => {
  const params = BulkSetPageRecordFieldValuesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = BulkSetPageRecordFieldValuesBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const { pageId } = params.data;
  const { fieldKey, value, expectedVersions } = body.data;
  const recordIds = [...new Set(body.data.recordIds)].sort((a, b) => a - b);
  const eff = await effectiveEntityForPage(pageId);
  if (!eff.found) {
    res.status(404).json({ error: "Page not found" });
    return;
  }
  if (eff.entityId == null) {
    res.status(400).json({ error: "Page has no entity" });
    return;
  }
  const entityId = eff.entityId;
  if (!(await assertRecord(req, res, entityId, "update", pageId))) return;
  if (!(await assertRecordsUnlocked(req, res, recordIds))) return;

  const [perms, roleIds, fields, entityFields] = await Promise.all([
    getPermissions(req),
    getUserRoleIds(req),
    db
      .select()
      .from(pageFieldsTable)
      .where(and(eq(pageFieldsTable.pageId, pageId), eq(pageFieldsTable.isActive, true))),
    loadActiveEntityFields(entityId),
  ]);
  const field = fields.find((candidate) => candidate.fieldKey === fieldKey);
  if (!field) {
    res.status(400).json({ error: `Unknown page field: ${fieldKey}` });
    return;
  }
  if (
    field.fieldType === "function" ||
    field.fieldType === "relation" ||
    field.fieldType === "lookup" ||
    field.fieldType === "created_at" ||
    field.fieldType === "file" || field.fieldType === "files"
  ) {
    res.status(400).json({ error: `Page field "${fieldKey}" cannot be changed in bulk` });
    return;
  }
  const targetFieldPerm = perms.superAdmin
    ? "edit"
    : mostPermissiveFieldPerm(
        field.permissionsJson as FieldPermissions | null,
        roleIds,
        "edit",
        perms,
        entityId,
        pageId,
      );
  if (targetFieldPerm !== "edit") {
    res.status(403).json({ error: `Field "${fieldKey}" is read-only for your role` });
    return;
  }
  // Bulk edits deliberately exclude file objects: each file reference needs the
  // per-file tombstone guard and bulk scalar semantics are not meaningful for it.
  if (field.fieldType === "file" || field.fieldType === "files") {
    res.status(400).json({ error: "Bulk updates do not support file fields" });
    return;
  }

  const requested = isEmpty(value) ? undefined : value;
  let writePageId = pageId;
  let writeField = field;
  let writeFields = fields;
  let sourceScope: Awaited<ReturnType<typeof effectiveScopeFor>> | null = null;

  if (field.fieldType === "page_ref") {
    const cfg = (field.pageRefConfigJson ?? {}) as PageRefFieldConfig;
    if (cfg.sourcePageId == null || !cfg.sourceFieldKey) {
      res.status(400).json({ error: `Field "${fieldKey}" has no valid source` });
      return;
    }
    const [sourceField, sourceEff, sourceFields, sourceRecordPerm] = await Promise.all([
      loadPageRefSource(cfg),
      effectiveEntityForPage(cfg.sourcePageId),
      db
        .select()
        .from(pageFieldsTable)
        .where(and(eq(pageFieldsTable.pageId, cfg.sourcePageId), eq(pageFieldsTable.isActive, true))),
      effectiveRecordPerm(req, perms, entityId, cfg.sourcePageId),
    ]);
    if (!sourceField || !sourceEff.found || sourceEff.entityId !== entityId) {
      res.status(400).json({ error: `Source for field "${fieldKey}" is unavailable` });
      return;
    }
    const pageAccessAllowed =
      perms.superAdmin || (perms.pageIds.includes(pageId) && perms.pageIds.includes(cfg.sourcePageId));
    if (!pageAccessAllowed) {
      res.status(403).json({ error: `Field "${fieldKey}" is not editable for your role` });
      return;
    }
    const sourceFieldPerm = perms.superAdmin
      ? "edit"
      : mostPermissiveFieldPerm(
          sourceField.permissionsJson as FieldPermissions | null,
          roleIds,
          "edit",
          perms,
          entityId,
          cfg.sourcePageId,
        );
    if (sourceFieldPerm !== "edit") {
      res.status(403).json({ error: `Field "${fieldKey}" is not editable for your role` });
      return;
    }
    if (!perms.superAdmin && sourceRecordPerm?.update !== true) {
      res.status(403).json({ error: `Field "${fieldKey}" is not editable for your role` });
      return;
    }
    writePageId = cfg.sourcePageId;
    writeField = sourceField;
    writeFields = sourceFields;
    sourceScope = await effectiveScopeFor(req, perms, entityId, cfg.sourcePageId);
  }
  if (writeField.fieldType === "file" || writeField.fieldType === "files") {
    res.status(400).json({ error: "Bulk updates do not support file fields" });
    return;
  }

  // Unlike the historical incremental full-map endpoint, a deliberate bulk
  // clear is rejected for required page fields. For page_ref, enforce both the
  // alias metadata and the authoritative source field.
  if (requested === undefined && (field.isRequired || writeField.isRequired)) {
    res.status(422).json({ error: `Field "${fieldKey}" is required and cannot be cleared` });
    return;
  }

  const gdriveEnabled = await isGoogleDriveModuleEnabled();
  const hiddenSourceStatuses =
    !perms.superAdmin
      ? new Set(effectiveStatusVisibility(perms, entityId).hiddenRowStatusIds)
      : new Set<number>();
  type ChangedPageRow = {
    recordId: number;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    version: number;
    mappedTransition?: MappedStatusTransitionResult;
  };
  let changedRows: ChangedPageRow[] = [];

  try {
    changedRows = await db.transaction(async (tx) => {
      const records = await tx
        .select()
        .from(entityRecordsTable)
        .where(and(eq(entityRecordsTable.entityId, entityId), idArrayAny(entityRecordsTable.id, recordIds)))
        .orderBy(asc(entityRecordsTable.id))
        .for("update");
      const recordsById = new Map(records.map((record) => [record.id, record]));
      const lockedTargetScope = await effectiveScopeFor(req, perms, entityId, pageId, tx);
      if (sourceScope) {
        sourceScope = await effectiveScopeFor(req, perms, entityId, writePageId, tx);
      }
      for (const recordId of recordIds) {
        const record = recordsById.get(recordId);
        if (!record) throw new BulkPageFieldUpdateError(404, recordId, "запись не найдена");
        if (
          lockedTargetScope.scope === "own" &&
          !(await isRecordOwned(
            entityId,
            record,
            lockedTargetScope.scopeFieldKeys,
            req.user!.userId,
            entityFields,
            tx,
          ))
        ) {
          throw new BulkPageFieldUpdateError(404, recordId, "запись недоступна");
        }
        if (
          sourceScope?.scope === "own" &&
          !(await isRecordOwned(
            entityId,
            record,
            sourceScope.scopeFieldKeys,
            req.user!.userId,
            entityFields,
          ))
        ) {
          throw new BulkPageFieldUpdateError(404, recordId, "запись недоступна");
        }
        if (record.statusId != null && hiddenSourceStatuses.has(record.statusId)) {
          throw new BulkPageFieldUpdateError(404, recordId, "запись недоступна");
        }
      }

      // One write page is touched by this single-field contract. Record IDs are
      // sorted, so all concurrent bulk writers acquire pair locks identically.
      for (const recordId of recordIds) {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock((${writePageId}::bigint << 32) | ${recordId}::bigint)`,
        );
      }
      const lockedValueRows = await tx
        .select({ recordId: pageRecordValuesTable.recordId, valuesJson: pageRecordValuesTable.valuesJson, version: pageRecordValuesTable.version })
        .from(pageRecordValuesTable)
        .where(
          and(
            eq(pageRecordValuesTable.pageId, writePageId),
            idArrayAny(pageRecordValuesTable.recordId, recordIds),
          ),
        )
        .orderBy(asc(pageRecordValuesTable.recordId))
        .for("update");
      const lockedByRecord = new Map(
        lockedValueRows.map((row) => [
          row.recordId,
          { values: (row.valuesJson as Record<string, unknown> | undefined) ?? {}, version: row.version },
        ]),
      );
      // Validate the complete supplied CAS set before the first write. For a
      // page_ref `writePageId` is its source page, so these versions are
      // explicitly versions of the source page_record_values rows.
      for (const recordId of recordIds) {
        const expectedVersion = expectedVersions?.[String(recordId)];
        const currentVersion =
          lockedByRecord.get(recordId)?.version ?? MISSING_PAGE_VALUE_VERSION;
        if (expectedVersion != null && currentVersion !== expectedVersion) {
          throw new BulkPageFieldUpdateError(
            409,
            recordId,
            `устаревшая версия source page (текущая ${currentVersion})`,
          );
        }
      }

      const changed: ChangedPageRow[] = [];
      for (const recordId of recordIds) {
        const lockedRow = lockedByRecord.get(recordId);
        const locked = lockedRow?.values ?? {};
        const scalarInput =
          requested === undefined ? {} : { [writeField.fieldKey]: requested };
        const scalarPrev = Object.prototype.hasOwnProperty.call(locked, writeField.fieldKey)
          ? { [writeField.fieldKey]: locked[writeField.fieldKey] }
          : {};
        const validated = validatePageValues(
          [writeField],
          scalarInput,
          gdriveEnabled,
          scalarPrev,
        );
        if ("error" in validated) {
          throw new BulkPageFieldUpdateError(400, recordId, validated.error);
        }
        const userRefError = await validatePageUserRefs([writeField], validated.values, tx);
        if (userRefError) {
          throw new BulkPageFieldUpdateError(400, recordId, userRefError);
        }
        const finalValues = { ...locked };
        if (Object.prototype.hasOwnProperty.call(validated.values, writeField.fieldKey)) {
          finalValues[writeField.fieldKey] = validated.values[writeField.fieldKey];
        } else {
          delete finalValues[writeField.fieldKey];
        }
        if (diffChangedKeys(locked, finalValues).length === 0) continue;
        const mapped = mappedStatusForChangedValues([writeField], locked, finalValues);
        if ("error" in mapped) {
          throw new BulkPageFieldUpdateError(422, recordId, mapped.error);
        }
        if (mapped.statusId != null && mapped.statusId !== recordsById.get(recordId)!.statusId &&
            !await pageStatusChangeAllowed(entityId, pageId, mapped.statusId)) {
          throw new BulkPageFieldUpdateError(403, recordId, "This status is not available on this page");
        }
        const mappedTransition = mapped.statusId == null
          ? null
          : await applyMappedStatusTransition({
              tx,
              record: recordsById.get(recordId)!,
              targetStatusId: mapped.statusId,
              fields: entityFields,
              permissions: perms,
              gdriveModuleEnabled: gdriveEnabled,
            });
        const [written] = await tx
          .insert(pageRecordValuesTable)
          .values({ pageId: writePageId, recordId, valuesJson: finalValues })
          .onConflictDoUpdate({
            target: [pageRecordValuesTable.pageId, pageRecordValuesTable.recordId],
            set: { valuesJson: finalValues },
          }).returning({ version: pageRecordValuesTable.version });
        changed.push({
          recordId,
          before: locked,
          after: finalValues,
          version: written!.version,
          ...(mappedTransition ? { mappedTransition } : {}),
        });
      }
      return changed;
    });
  } catch (err) {
    if (err instanceof UserReferenceBusyError) {
      res.status(409).json({ error: err.message });
      return;
    }
    if (err instanceof DriveFileTombstonedError) {
      res.status(409).json({ error: err.message });
      return;
    }
    if (err instanceof MappedStatusTransitionError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof BulkPageFieldUpdateError) {
      const current =
        err.status === 409 && err.recordId != null
          ? await db.select({ version: pageRecordValuesTable.version }).from(pageRecordValuesTable)
            .where(and(eq(pageRecordValuesTable.pageId, writePageId), eq(pageRecordValuesTable.recordId, err.recordId))).limit(1)
          : [];
      res.status(err.status).json({
        error: err.message,
        recordId: err.recordId,
        ...(err.status === 409
          ? { currentVersion: current[0]?.version ?? MISSING_PAGE_VALUE_VERSION }
          : {}),
      });
      return;
    }
    throw err;
  }

  for (const row of changedRows) {
    if (row.mappedTransition) {
      const transition = row.mappedTransition;
      const entityChanges = diffValues(
        transition.beforeValues,
        transition.afterValues,
        entityFields.map((entityField) => entityField.fieldKey),
      );
      const audits = entityChanges.map((change) => ({
        entityId,
        recordId: row.recordId,
        ...change,
        userId: req.user!.userId,
      }));
      audits.push({
        entityId,
        recordId: row.recordId,
        fieldKey: AUDIT_STATUS,
        oldValue: transition.beforeStatusId == null ? null : String(transition.beforeStatusId),
        newValue: String(transition.afterStatusId),
        userId: req.user!.userId,
      });
      if (transition.beforeArchivedAt == null && transition.afterArchivedAt != null) {
        audits.push({
          entityId,
          recordId: row.recordId,
          fieldKey: AUDIT_ARCHIVED,
          oldValue: "false",
          newValue: "true",
          userId: req.user!.userId,
        });
      }
      await writeAudit(audits, req.log);
      if (transition.beforeArchivedAt == null && transition.afterArchivedAt != null) {
        entityChanges.push({
          fieldKey: ARCHIVED_CHANGED_FIELD,
          oldValue: "false",
          newValue: "true",
        });
      }
      await trashRemovedServerFiles(
        req,
        entityId,
        row.recordId,
        transition.beforeValues,
        transition.afterValues,
      );
      await emitEvent([
        {
          eventName: EVENT_RECORD_UPDATED,
          entityId,
          recordId: row.recordId,
          payload: {
            actorUserId: req.user!.userId,
            changedFields: entityChanges.map((change) => change.fieldKey),
            version: transition.version,
          },
        },
        {
          eventName: EVENT_STATUS_CHANGED,
          entityId,
          recordId: row.recordId,
          payload: {
            actorUserId: req.user!.userId,
            from: transition.beforeStatusId,
            to: transition.afterStatusId,
            version: transition.version,
          },
        },
      ], req.log);
    }
    await emitEvent(
      {
        eventName: EVENT_PAGE_FIELD_SAVED,
        entityId,
        recordId: row.recordId,
        payload: {
          pageId: writePageId,
          changedPageFieldKeys: diffChangedKeys(row.before, row.after),
          actorUserId: req.user!.userId, version: row.version,
        },
      },
      req.log,
    );
  }
  res.json({ updatedIds: recordIds, versions: Object.fromEntries(changedRows.map((row) => [row.recordId, row.version])) });
});

/**
 * Resolve relation-type page-field values for a set of the page's records.
 *
 * Each relation page-field surfaces one field of a single linked record (via a
 * qualifying single-link relation). Values are RBAC-filtered for the viewer on
 * BOTH sides:
 *  - the page's effective entity (record-level view + own-row scope on the rows
 *    we read links from), and
 *  - the *related* entity (the linked field's hidden/edit access and the related
 *    entity's own-row scope), plus the per-page-field role visibility.
 * Editing is reported per-cell but the actual write goes through the normal
 * records update path on the linked record, which re-enforces every boundary.
 */

/** Bounded depth for chained ("double-hop") lookups; also a cycle guard. */
const MAX_LOOKUP_HOPS = 8;

interface LookupResolveCtx {
  perms: Awaited<ReturnType<typeof getPermissions>>;
  roleIds: number[];
  userId: number;
  req: Parameters<typeof interactiveFormulaPermissions>[0];
}

export interface ChainResolution {
  /** First-hop access after the full-chain gate: "hidden" if ANY hop is view-blocked. */
  access: "hidden" | "view" | "edit";
  /** The TERMINAL (deepest) field's type, used by the client to render the value. */
  relatedFieldType: string | null;
  /** The terminal field's select options (empty for non-select terminals). */
  optionsJson: SelectOption[];
  /** host recordId -> projected value, present only for viewable records (value may be null). */
  valueByRecordId: Map<number, unknown>;
  /** host recordId -> visible first-hop linked record identity. */
  linkedIdByRecordId: Map<number, number>;
}

/**
 * Resolve a lookup/relation projection, following the target record's OWN
 * relation/lookup field when the projected field is itself a relation/lookup
 * ("double-hop"). Recursion re-applies the FULL RBAC boundary at every hop —
 * related-entity record view, projected-field hidden access, related own-row
 * scope, and row-hidden-status exclusion — so a deeper hop can never surface a
 * value the viewer could not read directly. This is the single source of truth
 * used by both related-values endpoints for chained columns; keep it in lockstep
 * with the inline first-hop logic (audit-field-security invariant).
 */
export async function resolveChainValues(
  hostEntityId: number,
  recordIds: number[],
  relationId: number,
  relatedFieldKey: string,
  relatedPageId: number | null,
  ctx: LookupResolveCtx,
  depth: number,
): Promise<ChainResolution> {
  const empty: ChainResolution = {
    access: "hidden",
    relatedFieldType: null,
    optionsJson: [],
    valueByRecordId: new Map(),
    linkedIdByRecordId: new Map(),
  };
  const [relation] = await db.select().from(relationsTable).where(eq(relationsTable.id, relationId));
  if (!relation) return empty;
  const direction = relationDirection(relation, hostEntityId);
  if (!direction) return empty;
  const relatedEntityId = relatedEntityIdFor(relation, direction);

  const { perms, roleIds, userId } = ctx;
  const canViewRelated = canRecord(perms, relatedEntityId, "view");
  const relScope = effectiveScope(perms, relatedEntityId);

  // Resolve the projected field's metadata + visibility (page-source or own field).
  let access: "hidden" | "view" | "edit";
  let relatedFieldType: string | null;
  let optionsJson: SelectOption[];
  let projectedField: EntityField | null = null;
  if (relatedPageId != null) {
    const [rpf] = await db
      .select({
        fieldType: pageFieldsTable.fieldType,
        optionsJson: pageFieldsTable.optionsJson,
        permissionsJson: pageFieldsTable.permissionsJson,
        formulaConfigJson: pageFieldsTable.formulaConfigJson,
      })
      .from(pageFieldsTable)
      .where(
        and(
          eq(pageFieldsTable.pageId, relatedPageId),
          eq(pageFieldsTable.fieldKey, relatedFieldKey),
          eq(pageFieldsTable.isActive, true),
        ),
      );
    if (!rpf) return empty;
    if (
      rpf.fieldType === "function" &&
      (rpf.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null)?.groupResult?.enabled === true
    ) {
      return empty;
    }
    const pagePerm = mostPermissiveFieldPerm(rpf.permissionsJson as FieldPermissions | null, roleIds, "view", perms, relatedEntityId, relatedPageId);
    const relatedPageRecordPerm = perms.records[mirrorPermKey(relatedPageId)] ?? perms.records[String(relatedEntityId)];
    access =
      (perms.superAdmin || (perms.pageIds.includes(relatedPageId) && relatedPageRecordPerm?.view === true))
      && canViewRelated && pagePerm !== "hidden"
        ? "view"
        : "hidden";
    relatedFieldType = access === "hidden" ? null : rpf.fieldType;
    optionsJson = access === "hidden" ? [] : normalizeOptions(rpf.optionsJson);
  } else {
    const [rf] = await db
      .select()
      .from(entityFieldsTable)
      .where(
        and(
          eq(entityFieldsTable.entityId, relatedEntityId),
          eq(entityFieldsTable.fieldKey, relatedFieldKey),
          eq(entityFieldsTable.isActive, true),
        ),
      );
    if (!rf) return empty;
    if (
      rf.fieldType === "function" &&
      (rf.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null)?.groupResult?.enabled === true
    ) {
      return empty;
    }
    projectedField = rf;
    access = canViewRelated ? resolveFieldAccess(rf, perms, roleIds, relatedEntityId) : "hidden";
    relatedFieldType = access === "hidden" ? null : rf.fieldType;
    optionsJson = access === "hidden" ? [] : normalizeOptions(rf.optionsJson);
  }
  if (access === "hidden") return empty;

  // host record -> single linked record id.
  const linkRows =
    direction === "source"
      ? await db
          .select({ from: recordLinksTable.sourceRecordId, to: recordLinksTable.targetRecordId })
          .from(recordLinksTable)
          .where(and(eq(recordLinksTable.relationId, relationId), idArrayAny(recordLinksTable.sourceRecordId, recordIds)))
      : await db
          .select({ from: recordLinksTable.targetRecordId, to: recordLinksTable.sourceRecordId })
          .from(recordLinksTable)
          .where(and(eq(recordLinksTable.relationId, relationId), idArrayAny(recordLinksTable.targetRecordId, recordIds)));
  const linkMap = new Map<number, number>();
  for (const l of linkRows) linkMap.set(l.from, l.to);
  const linkedIds = Array.from(new Set(linkRows.map((l) => l.to)));
  if (linkedIds.length === 0) {
    return { access, relatedFieldType, optionsJson, valueByRecordId: new Map(), linkedIdByRecordId: new Map() };
  }

  // Load only the VIEWABLE linked records (row-hidden status + related own-scope).
  const relHiddenRowWhere = hiddenRowStatusWhere(effectiveStatusVisibility(perms, relatedEntityId).hiddenRowStatusIds);
  const linkedConds: SQL[] = [
    eq(entityRecordsTable.entityId, relatedEntityId),
    idArrayAny(entityRecordsTable.id, linkedIds),
  ];
  if (relHiddenRowWhere) linkedConds.push(relHiddenRowWhere);
  if (relScope.scope === "own") {
    const relatedFields = await loadActiveEntityFields(relatedEntityId);
    linkedConds.push(await ownScopeWhere(relatedEntityId, relScope.scopeFieldKeys, userId, relatedFields));
  }
  const linkedRecords = await db
    .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
    .from(entityRecordsTable)
    .where(and(...linkedConds));
  const linkedMap = new Map<number, Record<string, unknown>>();
  for (const lr of linkedRecords) linkedMap.set(lr.id, (lr.valuesJson as Record<string, unknown>) ?? {});
  if (relatedPageId != null && linkedMap.size > 0) {
    const relatedPagePermissions = await interactiveFormulaPermissions(ctx.req, relatedEntityId, relatedPageId);
    const allowedForRelatedPage = await relatedPagePermissions.filterRows({
      entityId: relatedEntityId,
      pageId: relatedPageId,
      recordIds: [...linkedMap.keys()],
    });
    for (const id of linkedMap.keys()) {
      if (!allowedForRelatedPage.has(id)) linkedMap.delete(id);
    }
    if (linkedMap.size === 0) {
      return { access, relatedFieldType, optionsJson, valueByRecordId: new Map(), linkedIdByRecordId: new Map() };
    }
  }
  // Computed lookup targets use the same read-time materializer as record
  // responses; never treat a formula result as stored record data.
  const relatedFields = await loadActiveEntityFields(relatedEntityId);
  const relatedHidden = new Set(relatedFields
    .filter((field) =>
      resolveFieldAccess(field, ctx.perms, ctx.roleIds, relatedEntityId) === "hidden" ||
      (
        field.fieldType === "function" &&
        (field.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null)?.groupResult?.enabled === true
      ))
    .map((field) => field.fieldKey));
  const relatedComputed = materializeVisibleEntityFormulas({
    entityId: relatedEntityId,
    rows: [...linkedMap].map(([id, values]) => ({ id, values })),
    fields: relatedFields,
    hidden: relatedHidden,
    linkedInputs: await mergeLinkedFormulaInputs({
      entityId: relatedEntityId,
      rows: [...linkedMap].map(([id, values]) => ({ id, values })),
      fields: relatedFields.filter((field) => !relatedHidden.has(field.fieldKey)),
      permissions: await interactiveFormulaPermissions(ctx.req, relatedEntityId),
    }),
    formulaOptions: await loadFormulaOptions(),
  });
  for (const [id, values] of relatedComputed) linkedMap.set(id, values);

  // Recurse when the projected field is itself an entity-source relation/lookup.
  const projectedIsChain =
    relatedPageId == null &&
    projectedField != null &&
    (projectedField.fieldType === "relation" || projectedField.fieldType === "lookup") &&
    depth < MAX_LOOKUP_HOPS;

  let terminalType = relatedFieldType;
  let terminalOptions = optionsJson;
  const linkedValueMap = new Map<number, unknown>(); // linkedId -> projected value

  if (projectedIsChain) {
    const pcfg = projectedField!.relationConfigJson as RelationFieldConfig | null;
    const pRelId = pcfg?.relationId ?? null;
    const pKey = pcfg?.relatedFieldKey ?? null;
    if (pRelId == null || !pKey) {
      return { access, relatedFieldType: null, optionsJson: [], valueByRecordId: new Map(), linkedIdByRecordId: new Map() };
    }
    const inner = await resolveChainValues(
      relatedEntityId,
      Array.from(linkedMap.keys()),
      pRelId,
      pKey,
      pcfg?.relatedPageId ?? null,
      ctx,
      depth + 1,
    );
    if (inner.access === "hidden") {
      return { access: "hidden", relatedFieldType: null, optionsJson: [], valueByRecordId: new Map(), linkedIdByRecordId: new Map() };
    }
    terminalType = inner.relatedFieldType;
    terminalOptions = inner.optionsJson;
    for (const [id, v] of inner.valueByRecordId) linkedValueMap.set(id, v);
  } else if (relatedPageId != null) {
    const allowedLinkedIds = Array.from(linkedMap.keys());
    const pageValuesMap = new Map<number, Record<string, unknown>>();
    if (allowedLinkedIds.length > 0) {
      const prv = await db
        .select({ recordId: pageRecordValuesTable.recordId, valuesJson: pageRecordValuesTable.valuesJson })
        .from(pageRecordValuesTable)
        .where(and(
          eq(pageRecordValuesTable.pageId, relatedPageId),
          idArrayAny(pageRecordValuesTable.recordId, allowedLinkedIds),
        ));
      for (const r of prv) pageValuesMap.set(r.recordId, (r.valuesJson as Record<string, unknown>) ?? {});
    }
    const pageFields = await db.select().from(pageFieldsTable).where(and(
      eq(pageFieldsTable.pageId, relatedPageId), eq(pageFieldsTable.isActive, true),
    ));
    const pageHidden = new Set(pageFields
      .filter((field) =>
        mostPermissiveFieldPerm(
          field.permissionsJson as FieldPermissions | null,
          ctx.roleIds,
          "view",
          ctx.perms,
          relatedEntityId,
          relatedPageId,
        ) === "hidden" ||
        (
          field.fieldType === "function" &&
          (field.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null)?.groupResult?.enabled === true
        ))
      .map((field) => field.fieldKey));
    const pageComputed = materializeVisiblePageFormulas({
      entityId: relatedEntityId,
      pageId: relatedPageId,
      rows: [...linkedMap].map(([id, entityValues]) => ({
        id,
        entityValues,
        pageValues: pageValuesMap.get(id) ?? {},
      })),
      entityFields: relatedFields,
      pageFields,
      hiddenEntity: relatedHidden,
      hiddenPage: pageHidden,
      linkedInputs: await mergeLinkedFormulaInputs({
        entityId: relatedEntityId,
        pageId: relatedPageId,
        rows: [...linkedMap].map(([id, values]) => ({ id, values })),
        fields: [
          ...relatedFields.filter((field) => !relatedHidden.has(field.fieldKey)),
          ...pageFields.filter((field) => !pageHidden.has(field.fieldKey)),
        ],
        permissions: await interactiveFormulaPermissions(ctx.req, relatedEntityId, relatedPageId),
      }),
      formulaOptions: await loadFormulaOptions(),
    });
    for (const [id, values] of pageComputed) pageValuesMap.set(id, values);
    for (const id of linkedMap.keys()) linkedValueMap.set(id, pageValuesMap.get(id)?.[relatedFieldKey] ?? null);
  } else {
    for (const [id, vals] of linkedMap) linkedValueMap.set(id, vals[relatedFieldKey] ?? null);
  }

  const valueByRecordId = new Map<number, unknown>();
  const linkedIdByRecordId = new Map<number, number>();
  for (const rid of recordIds) {
    const linkedId = linkMap.get(rid);
    if (linkedId == null || !linkedMap.has(linkedId)) continue; // no link, or linked record not viewable
    valueByRecordId.set(rid, linkedValueMap.get(linkedId) ?? null);
    linkedIdByRecordId.set(rid, linkedId);
  }
  return { access, relatedFieldType: terminalType, optionsJson: terminalOptions, valueByRecordId, linkedIdByRecordId };
}

router.post("/pages/:pageId/related-values", requireAuth, async (req, res): Promise<void> => {
  await sendPageRelatedValues(req, res, req.params, req.body);
});

/** Page relation/lookup projections; also run in-process by records/query. */
export async function sendPageRelatedValues(
  req: Request,
  res: JsonSink,
  rawParams: unknown,
  rawBody: unknown,
): Promise<void> {
  const params = GetPageRelatedValuesParams.safeParse(rawParams);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = GetPageRelatedValuesBody.safeParse(rawBody);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const eff = await effectiveEntityForPage(params.data.pageId);
  if (!eff.found) {
    res.status(404).json({ error: "Page not found" });
    return;
  }
  if (eff.entityId == null) {
    res.status(400).json({ error: "Page has no entity" });
    return;
  }
  const entityId = eff.entityId;
  if (!(await assertRecord(req, res, entityId, "view", params.data.pageId))) return;

  const perms = await getPermissions(req);
  const roleIds = await getUserRoleIds(req);
  const userId = req.user!.userId;

  const relationFields = (
    await db
      .select()
      .from(pageFieldsTable)
      .where(
        and(
          eq(pageFieldsTable.pageId, params.data.pageId),
          eq(pageFieldsTable.isActive, true),
          inArray(pageFieldsTable.fieldType, ["relation", "lookup"]),
        ),
      )
      .orderBy(asc(pageFieldsTable.sortOrder))
  ).filter((pf) => {
    // Per-page role visibility: a "hidden" page-field is dropped entirely.
    const pagePerm = mostPermissiveFieldPerm(pf.permissionsJson as FieldPermissions | null, roleIds, "view", perms, entityId, params.data.pageId);
    return pagePerm !== "hidden";
  });

  if (relationFields.length === 0 || parsed.data.recordIds.length === 0) {
    res.json({ columns: [], values: [] });
    return;
  }

  // Restrict to records of THIS entity the viewer is allowed to see (own scope),
  // honoring a mirror-page override when this page mirrors that entity.
  const { scope, scopeFieldKeys } = await effectiveScopeFor(req, perms, entityId, params.data.pageId);
  const requested = Array.from(new Set(parsed.data.recordIds));
  // Hard boundary: base records sitting in a row-hidden status (for the page's
  // entity) must not be returned even when their ids are passed in explicitly.
  const baseConds: SQL[] = [
    eq(entityRecordsTable.entityId, entityId),
    idArrayAny(entityRecordsTable.id, requested),
  ];
  const baseHiddenRowWhere = hiddenRowStatusWhere(effectiveStatusVisibility(perms, entityId).hiddenRowStatusIds);
  if (baseHiddenRowWhere) baseConds.push(baseHiddenRowWhere);
  // Own-scope (relation-aware): a row is owned when an owner field — native
  // `user` or a one-hop relation/lookup projecting a `user` field — designates
  // the viewer. Filtering in SQL keeps this correct for relation owner fields
  // (whose ownership is not in values_json) without an in-memory under-include.
  if (scope === "own") {
    const entityFields = await loadActiveEntityFields(entityId);
    baseConds.push(await ownScopeWhere(entityId, scopeFieldKeys, userId, entityFields));
  }
  const pageRecords = await db
    .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
    .from(entityRecordsTable)
    .where(and(...baseConds));
  const allowedIds = pageRecords.map((r) => r.id);

  if (allowedIds.length === 0) {
    res.json({ columns: [], values: [] });
    return;
  }

  const columns: {
    fieldKey: string;
    relatedFieldKey: string;
    relatedFieldType: string | null;
    optionsJson: SelectOption[];
    editableColumn: boolean;
  }[] = [];
  const values: {
    recordId: number;
    fieldKey: string;
    value: unknown;
    linkedRecordId: number | null;
    editable: boolean;
  }[] = [];

  for (const pf of relationFields) {
    const cfg = pf.relationConfigJson as RelationFieldConfig | null;
    const relationId = cfg?.relationId ?? null;
    const relatedFieldKey = cfg?.relatedFieldKey ?? null;
    if (relationId == null || !relatedFieldKey) continue;
    // Page-source: project a PAGE-LOCAL field of the linked record from
    // page_record_values, not one of the linked entity record's own fields.
    // Applies to both relation and lookup page fields.
    const relatedPageId = cfg?.relatedPageId ?? null;

    const [relation] = await db.select().from(relationsTable).where(eq(relationsTable.id, relationId));
    if (!relation) continue;
    const direction = selectionDirection(relation, entityId, cfg);
    if (!direction) continue;
    const relatedEntityId = relatedEntityIdFor(relation, direction);

    // Re-apply the related entity's RECORD-VIEW boundary first: a viewer with no
    // view permission on the related entity must get nothing from it.
    const canViewRelated = canRecord(perms, relatedEntityId, "view");
    const relScope = effectiveScope(perms, relatedEntityId);

    // Resolve the projected field's metadata + visibility from the right source:
    // a page field (page-source lookup) or the linked entity's own field.
    let access: "hidden" | "view" | "edit";
    let relatedFieldType: string | null;
    let optionsJson: SelectOption[];
    let projectedChain = false;
    if (relatedPageId != null) {
      const [relatedPageField] = await db
        .select({
          fieldType: pageFieldsTable.fieldType,
          optionsJson: pageFieldsTable.optionsJson,
          permissionsJson: pageFieldsTable.permissionsJson,
        })
        .from(pageFieldsTable)
        .where(
          and(
            eq(pageFieldsTable.pageId, relatedPageId),
            eq(pageFieldsTable.fieldKey, relatedFieldKey),
            eq(pageFieldsTable.isActive, true),
          ),
        );
      if (!relatedPageField) continue;
      const projPerm = mostPermissiveFieldPerm(
        relatedPageField.permissionsJson as FieldPermissions | null,
        roleIds,
        "view",
        perms,
        relatedEntityId,
        relatedPageId,
      );
      access = canViewRelated && projPerm !== "hidden" ? "view" : "hidden";
      relatedFieldType = access === "hidden" ? null : relatedPageField.fieldType;
      optionsJson = access === "hidden" ? [] : normalizeOptions(relatedPageField.optionsJson);
      if (relatedPageField.fieldType === "function") projectedChain = true;
    } else {
      const [relatedField] = await db
        .select()
        .from(entityFieldsTable)
        .where(
          and(
            eq(entityFieldsTable.entityId, relatedEntityId),
            eq(entityFieldsTable.fieldKey, relatedFieldKey),
            eq(entityFieldsTable.isActive, true),
          ),
        );
      if (!relatedField) continue;
      // resolveFieldAccess defaults to "view" when no explicit field perm exists,
      // so treat lack of related-entity view as hidden (no type, value, or id).
      access = canViewRelated ? resolveFieldAccess(relatedField, perms, roleIds, relatedEntityId) : "hidden";
      relatedFieldType = access === "hidden" ? null : relatedField.fieldType;
      optionsJson = access === "hidden" ? [] : normalizeOptions(relatedField.optionsJson);
      // Double-hop: when the projected field is itself an entity-source
      // relation/lookup, follow it one more hop (recursively) instead of reading
      // values_json (which has no scalar for it). resolveChainValues re-applies
      // the full RBAC boundary at every hop.
      if (
        relatedField.fieldType === "relation" ||
        relatedField.fieldType === "lookup" ||
        relatedField.fieldType === "function"
      ) {
        projectedChain = true;
      }
    }

    // Resolve the chained value/metadata once per column (entity-source only).
    let chain: ChainResolution | null = null;
    if (projectedChain && access !== "hidden") {
      chain = await resolveChainValues(entityId, allowedIds, relationId, relatedFieldKey, relatedPageId, { perms, roleIds, userId, req }, 0);
      relatedFieldType = chain.access === "hidden" ? null : chain.relatedFieldType;
      optionsJson = chain.optionsJson;
      if (chain.access === "hidden") access = "hidden";
    }

    const pagePerm = mostPermissiveFieldPerm(pf.permissionsJson as FieldPermissions | null, roleIds, "edit", perms, entityId, params.data.pageId);
    // The column ASSIGNS the link (not edits the related value): a cell is
    // assignable when the viewer may edit this page-field column, can update the
    // base entity's records (links belong to the base record), and the related
    // field is not hidden. Column-wide, so EMPTY cells are assignable too.
    // A lookup page field is read-only: it projects a field of the linked record
    // and never assigns the link, so its column is never editable.
    const columnEditable =
      pf.fieldType !== "lookup" &&
      pagePerm === "edit" && access !== "hidden" && canRecord(perms, entityId, "update");

    columns.push({
      fieldKey: pf.fieldKey,
      relatedFieldKey,
      relatedFieldType,
      optionsJson,
      editableColumn: columnEditable,
    });

    // Map each allowed page record to its single linked record id.
    const linkRows =
      direction === "source"
        ? await db
            .select({ from: recordLinksTable.sourceRecordId, to: recordLinksTable.targetRecordId })
            .from(recordLinksTable)
            .where(and(eq(recordLinksTable.relationId, relationId), idArrayAny(recordLinksTable.sourceRecordId, allowedIds)))
        : await db
            .select({ from: recordLinksTable.targetRecordId, to: recordLinksTable.sourceRecordId })
            .from(recordLinksTable)
            .where(and(eq(recordLinksTable.relationId, relationId), idArrayAny(recordLinksTable.targetRecordId, allowedIds)));
    const linkMap = new Map<number, number>();
    for (const l of linkRows) linkMap.set(l.from, l.to);

    // Load the linked records once for related own-scope + row-hidden gating.
    // For page-source lookups linkedMap carries only membership; the projected
    // value comes from pageValuesMap.
    const linkedIds = Array.from(new Set(linkRows.map((l) => l.to)));
    const linkedMap = new Map<number, Record<string, unknown>>();
    const pageValuesMap = new Map<number, Record<string, unknown>>();
    if (linkedIds.length > 0 && access !== "hidden") {
      // Hard boundary: a linked record sitting in a row-hidden status (for the
      // related entity) must not surface its value here either.
      const relHiddenRowWhere = hiddenRowStatusWhere(
        effectiveStatusVisibility(perms, relatedEntityId).hiddenRowStatusIds,
      );
      const linkedConds: SQL[] = [
        eq(entityRecordsTable.entityId, relatedEntityId),
        idArrayAny(entityRecordsTable.id, linkedIds),
      ];
      if (relHiddenRowWhere) linkedConds.push(relHiddenRowWhere);
      // Related own-scope (relation-aware): restrict the loaded linked records to
      // those the viewer owns under the related entity's scope. Doing it in SQL
      // covers relation/lookup owner fields too; non-owned linked records simply
      // never enter linkedMap, so their value/id stay hidden below.
      if (relScope.scope === "own") {
        const relatedFields = await loadActiveEntityFields(relatedEntityId);
        linkedConds.push(await ownScopeWhere(relatedEntityId, relScope.scopeFieldKeys, userId, relatedFields));
      }
      const linkedRecords = await db
        .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
        .from(entityRecordsTable)
        .where(and(...linkedConds));
      for (const lr of linkedRecords) linkedMap.set(lr.id, (lr.valuesJson as Record<string, unknown>) ?? {});
      if (relatedPageId != null) {
        const allowedLinkedIds = Array.from(linkedMap.keys());
        if (allowedLinkedIds.length > 0) {
          const prv = await db
            .select({ recordId: pageRecordValuesTable.recordId, valuesJson: pageRecordValuesTable.valuesJson })
            .from(pageRecordValuesTable)
            .where(
              and(
                eq(pageRecordValuesTable.pageId, relatedPageId),
                idArrayAny(pageRecordValuesTable.recordId, allowedLinkedIds),
              ),
            );
          for (const r of prv) pageValuesMap.set(r.recordId, (r.valuesJson as Record<string, unknown>) ?? {});
        }
      }
    }

    const memberStatuses = await relationMemberStatuses([...linkedMap.keys()], relatedEntityId, cfg, perms);
    for (const recordId of allowedIds) {
      const rawLinkedId = linkMap.get(recordId) ?? null;
      if (cfg?.selectionMode === "multiple") {
        const members = linkRows.filter(link => link.from === recordId && linkedMap.has(link.to)).map(link => ({
          ...(memberStatuses.has(link.to) ? { status: memberStatuses.get(link.to)! } : {}),
          id: link.to, label: candidateLabel(relatedPageId != null ? pageValuesMap.get(link.to)?.[relatedFieldKey] : linkedMap.get(link.to)?.[relatedFieldKey]),
        }));
        values.push({ recordId, fieldKey: pf.fieldKey, value: members.length, linkedRecordId: null,
          linkedRecordIds: members.map(member => member.id), members, editable: columnEditable } as typeof values[number]);
        continue;
      }
      let value: unknown = null;
      // Assignability is column-wide and applies even when no link exists yet, so
      // empty cells are clickable to assign a link.
      const editable = columnEditable;
      let visible = false;
      if (rawLinkedId != null && access !== "hidden") {
        // linkedMap already excludes non-owned linked records (own-scope applied
        // in the query above), so presence here means the value is viewable.
        const linkedValues = linkedMap.get(rawLinkedId);
        if (linkedValues != null) {
          visible = true;
          value = chain
            ? chain.valueByRecordId.get(recordId) ?? null
            : relatedPageId != null
              ? pageValuesMap.get(rawLinkedId)?.[relatedFieldKey] ?? null
              : linkedValues[relatedFieldKey] ?? null;
        }
      }
      // Do not leak the linked record's identifier when its content is not
      // visible (hidden field access or related own-scope): the id is only
      // exposed for cells the viewer can actually read. Existence of restricted
      // related rows stays hidden.
      values.push({ recordId, fieldKey: pf.fieldKey, value, linkedRecordId: visible ? rawLinkedId : null, editable });
    }
  }

  res.json({ columns, values });
}

/**
 * Shape shared by both relation-field resolvers describing the projected
 * (related) field. For entity-source the value/label comes from one of the
 * related entity record's own fields; for page-source (`relatedPageId` set) it
 * comes from a PAGE-LOCAL field of the related entity (page_record_values).
 */
type ResolvedRelatedField = {
  relatedEntityId: number;
  relatedField: typeof entityFieldsTable.$inferSelect | null;
  relatedPageId: number | null;
  relatedPagePerms: FieldPermissions | null;
};

/**
 * Compute the viewer's access to the projected related field, uniformly across
 * entity-source and page-source. Page-source uses the related PAGE field's own
 * per-role permissions; entity-source uses the entity field's. Either way a
 * viewer who cannot view the related entity's records gets "hidden".
 */
function resolveRelatedAccess(
  resolved: ResolvedRelatedField,
  perms: Awaited<ReturnType<typeof getPermissions>>,
  roleIds: number[],
): "hidden" | "view" | "edit" {
  if (!canRecord(perms, resolved.relatedEntityId, "view")) return "hidden";
  if (resolved.relatedPageId != null) {
    return mostPermissiveFieldPerm(resolved.relatedPagePerms, roleIds, "view", perms, resolved.relatedEntityId, resolved.relatedPageId ?? undefined) === "hidden"
      ? "hidden"
      : "view";
  }
  return resolveFieldAccess(resolved.relatedField!, perms, roleIds, resolved.relatedEntityId);
}

/**
 * List up to 50 candidate related-entity records (newest first), each labelled
 * by the projected related field, applying the caller-built RBAC/scope `conds`
 * and an optional case-insensitive search over the label. For page-source the
 * label + search read the related PAGE field from page_record_values; otherwise
 * they read the related entity record's own field.
 */
/**
 * Render a candidate's projected value as a label. Only scalar (string / number
 * / boolean) projections yield a label; object-valued projections (e.g. a lookup
 * pointing at a `file` or relation field whose JSONB value is an object) render
 * empty so the picker drops them instead of showing "[object Object]".
 */
function candidateLabel(v: unknown): string {
  if (v == null) return "";
  const t = typeof v;
  return t === "string" || t === "number" || t === "boolean" ? String(v) : "";
}

/** Only accepts IDs that have already passed the related row/field boundary.
 * Rechecks status row hiding so metadata cannot escape through this enrichment.
 */
async function relationMemberStatuses(
  ids: number[], entityId: number, config: RelationFieldConfig | null | undefined,
  perms: Awaited<ReturnType<typeof getPermissions>>,
) {
  type DisplayStatus = Awaited<ReturnType<typeof enrichStatusTags<typeof entityStatusesTable.$inferSelect>>>[number];
  const result = new Map<number, DisplayStatus>();
  if (config?.showStatus !== true || ids.length === 0) return result;
  const visibility = effectiveStatusVisibility(perms, entityId);
  const rows = await db.select({ recordId: entityRecordsTable.id, status: entityStatusesTable })
    .from(entityRecordsTable)
    .innerJoin(entityStatusesTable, and(
      eq(entityRecordsTable.statusId, entityStatusesTable.id),
      eq(entityStatusesTable.entityId, entityId),
    ))
    .where(and(eq(entityRecordsTable.entityId, entityId), idArrayAny(entityRecordsTable.id, ids)));
  const visible = rows.filter(row => canShowRelationStatus(config, row.status.id, visibility));
  const statuses = await enrichStatusTags([...new Map(visible.map(row => [row.status.id, row.status])).values()]);
  const byId = new Map(statuses.map(status => [status.id, status]));
  for (const row of visible) result.set(row.recordId, byId.get(row.status.id)!);
  return result;
}

async function withRelationMemberStatuses<T extends { id: number }>(
  members: T[], entityId: number, config: RelationFieldConfig | null | undefined,
  perms: Awaited<ReturnType<typeof getPermissions>>,
) {
  const statuses = await relationMemberStatuses(members.map(member => member.id), entityId, config, perms);
  return members.map(member => statuses.has(member.id) ? { ...member, status: statuses.get(member.id)! } : member);
}

export async function loadCandidateRows(
  relatedEntityId: number,
  relatedFieldKey: string,
  relatedPageId: number | null,
  conds: SQL[],
  q: string | undefined,
  all = false,
  canSortField: (field: EntityField) => boolean = () => true,
): Promise<{ id: number; label: string }[]> {
  const [entity] = await db.select({ sorts: entitiesTable.defaultSortJson }).from(entitiesTable)
    .where(eq(entitiesTable.id, relatedEntityId));
  const fields = (await loadActiveEntityFields(relatedEntityId)).filter(canSortField);
  const known = new Set(fields.map(f => f.fieldKey));
  const sorts = (Array.isArray(entity?.sorts) ? entity.sorts : []).filter(
    (s): s is { field: string; direction: "asc" | "desc" } => !!s && typeof s === "object" &&
      typeof s.field === "string" && (known.has(s.field) || s.field === "__record_id__" || s.field === "__created_at__") &&
      (s.direction === "asc" || s.direction === "desc"),
  );
  // Apply the same type-aware ordering as record tables BEFORE the picker limit.
  // Filtering/row visibility stays in the original caller-provided conditions.
  const order = sorts.length ? buildRecordQuery(fields, { sorts }) : null;
  const ordering = order && !("error" in order) ? order.orderBy : [desc(entityRecordsTable.id)];
  if (relatedPageId != null) {
    const searchConds = q
      ? [
          ...conds,
          inArray(
            entityRecordsTable.id,
            db
              .select({ id: pageRecordValuesTable.recordId })
              .from(pageRecordValuesTable)
              .where(
                and(
                  eq(pageRecordValuesTable.pageId, relatedPageId),
                  sql`(${pageRecordValuesTable.valuesJson} ->> ${relatedFieldKey}) ILIKE ${`%${q}%`}`,
                ),
              ),
          ),
        ]
      : conds;
    const rows = await db
      .select({ id: entityRecordsTable.id })
      .from(entityRecordsTable)
      .where(and(...searchConds))
      .orderBy(...ordering)
      .limit(all ? 2147483647 : 50);
    const ids = rows.map((r) => r.id);
    const pvMap = new Map<number, Record<string, unknown>>();
    if (ids.length > 0) {
      const prv = await db
        .select({ recordId: pageRecordValuesTable.recordId, valuesJson: pageRecordValuesTable.valuesJson })
        .from(pageRecordValuesTable)
        .where(and(eq(pageRecordValuesTable.pageId, relatedPageId), idArrayAny(pageRecordValuesTable.recordId, ids)));
      for (const r of prv) pvMap.set(r.recordId, (r.valuesJson as Record<string, unknown>) ?? {});
    }
    return rows.map((r) => {
      const v = pvMap.get(r.id)?.[relatedFieldKey];
      return { id: r.id, label: candidateLabel(v) };
    });
  }
  const searchConds = q
    ? [...conds, sql`(${entityRecordsTable.valuesJson} ->> ${relatedFieldKey}) ILIKE ${`%${q}%`}`]
    : conds;
  const rows = await db
    .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
    .from(entityRecordsTable)
    .where(and(...searchConds))
    .orderBy(...ordering)
    .limit(all ? 2147483647 : 50);
  return rows.map((r) => {
    const v = ((r.valuesJson as Record<string, unknown>) ?? {})[relatedFieldKey];
    return { id: r.id, label: candidateLabel(v) };
  });
}

async function selectedMembers(
  ids: number[], relatedPageId: number | null, fieldKey: string,
  selectedValues: Map<number, Record<string, unknown>>,
) {
  if (relatedPageId != null && ids.length) {
    const rows = await db.select().from(pageRecordValuesTable).where(and(eq(pageRecordValuesTable.pageId, relatedPageId), idArrayAny(pageRecordValuesTable.recordId, ids)));
    const byId = new Map(rows.map(row => [row.recordId, row.valuesJson as Record<string, unknown>]));
    return ids.map(id => ({ id, label: candidateLabel(byId.get(id)?.[fieldKey]) }));
  }
  return ids.map(id => ({ id, label: candidateLabel(selectedValues.get(id)?.[fieldKey]) }));
}

/**
 * Resolve the projected value to report after a link change. For page-source it
 * reads the related PAGE field from page_record_values keyed by the linked
 * record; otherwise it reads the already-loaded linked entity record values.
 */
async function loadLinkedValue(
  relatedPageId: number | null,
  relatedFieldKey: string,
  linkedRecordId: number | null,
  linkedValues: Record<string, unknown> | null,
): Promise<unknown> {
  if (linkedRecordId == null) return null;
  if (relatedPageId != null) {
    const [prv] = await db
      .select({ valuesJson: pageRecordValuesTable.valuesJson })
      .from(pageRecordValuesTable)
      .where(and(eq(pageRecordValuesTable.pageId, relatedPageId), eq(pageRecordValuesTable.recordId, linkedRecordId)));
    return ((prv?.valuesJson as Record<string, unknown>) ?? {})[relatedFieldKey] ?? null;
  }
  return linkedValues != null ? linkedValues[relatedFieldKey] ?? null : null;
}

/**
 * Resolve a relation page-field for assignment endpoints: the page's effective
 * entity, the named active relation page-field, its (qualifying single-link)
 * relation, direction, related entity, and related field key. Centralises the
 * lookups shared by the candidates and link-set endpoints. Returns an http
 * status + error on any failure so callers can respond uniformly.
 */
async function resolveRelationPageField(
  pageId: number,
  fieldKey: string,
): Promise<
  | { ok: false; status: number; error: string }
  | {
      ok: true;
      entityId: number;
      pageField: PageField;
      relation: Relation;
      direction: LinkDirection;
      relatedEntityId: number;
      relatedFieldKey: string;
      relatedField: typeof entityFieldsTable.$inferSelect | null;
      relatedPageId: number | null;
      relatedPagePerms: FieldPermissions | null;
    }
> {
  const eff = await effectiveEntityForPage(pageId);
  if (!eff.found) return { ok: false, status: 404, error: "Page not found" };
  if (eff.entityId == null) return { ok: false, status: 400, error: "Page has no entity" };
  const [pageField] = await db
    .select()
    .from(pageFieldsTable)
    .where(
      and(
        eq(pageFieldsTable.pageId, pageId),
        eq(pageFieldsTable.fieldKey, fieldKey),
        eq(pageFieldsTable.isActive, true),
        eq(pageFieldsTable.fieldType, "relation"),
      ),
    );
  if (!pageField) return { ok: false, status: 404, error: "Relation field not found" };
  const cfg = pageField.relationConfigJson as RelationFieldConfig | null;
  const relationId = cfg?.relationId ?? null;
  const relatedFieldKey = cfg?.relatedFieldKey ?? null;
  const relatedPageId = cfg?.relatedPageId ?? null;
  if (relationId == null || !relatedFieldKey) return { ok: false, status: 400, error: "Relation field is not configured" };
  const [relation] = await db.select().from(relationsTable).where(eq(relationsTable.id, relationId));
  if (!relation) return { ok: false, status: 400, error: "Relation not found" };
  const direction = selectionDirection(relation, eff.entityId, cfg);
  if (!direction) return { ok: false, status: 400, error: "Relation does not yield a single linked record" };
  const relatedEntityId = relatedEntityIdFor(relation, direction);
  // Page-source: the projected field is a PAGE-LOCAL field of the related
  // entity's page; resolve its own per-role permissions rather than an entity
  // field. Entity-source resolves the related entity field as before.
  if (relatedPageId != null) {
    const [relatedPageField] = await db
      .select({ permissionsJson: pageFieldsTable.permissionsJson })
      .from(pageFieldsTable)
      .where(
        and(
          eq(pageFieldsTable.pageId, relatedPageId),
          eq(pageFieldsTable.fieldKey, relatedFieldKey),
          eq(pageFieldsTable.isActive, true),
        ),
      );
    if (!relatedPageField) return { ok: false, status: 400, error: "Related page field not found" };
    return {
      ok: true,
      entityId: eff.entityId,
      pageField,
      relation,
      direction,
      relatedEntityId,
      relatedFieldKey,
      relatedField: null,
      relatedPageId,
      relatedPagePerms: (relatedPageField.permissionsJson as FieldPermissions | null) ?? null,
    };
  }
  const [relatedField] = await db
    .select()
    .from(entityFieldsTable)
    .where(
      and(
        eq(entityFieldsTable.entityId, relatedEntityId),
        eq(entityFieldsTable.fieldKey, relatedFieldKey),
        eq(entityFieldsTable.isActive, true),
      ),
    );
  if (!relatedField) return { ok: false, status: 400, error: "Related field not found" };
  return {
    ok: true,
    entityId: eff.entityId,
    pageField,
    relation,
    direction,
    relatedEntityId,
    relatedFieldKey,
    relatedField,
    relatedPageId: null,
    relatedPagePerms: null,
  };
}

/**
 * List candidate related-entity records the viewer may link to a relation
 * page-field cell, each labelled by the related field value. RBAC: the viewer
 * must be able to view the page's entity and the related entity (record-level),
 * the page-field column must not be hidden for their role, and the related
 * entity's own-row scope is applied. Supports optional case-insensitive search
 * over the label. Backs the searchable link picker.
 */
router.post("/pages/:pageId/related-candidates", requireAuth, async (req, res): Promise<void> => {
  const params = GetPageRelatedCandidatesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = GetPageRelatedCandidatesBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const resolved = await resolveRelationPageField(params.data.pageId, body.data.fieldKey);
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error });
    return;
  }
  const { entityId, pageField, relatedEntityId, relatedFieldKey, relatedPageId } = resolved;
  if (!(await assertRecord(req, res, entityId, "view", params.data.pageId))) return;

  const perms = await getPermissions(req);
  const roleIds = await getUserRoleIds(req);
  const userId = req.user!.userId;
  const pagePerm = mostPermissiveFieldPerm(pageField.permissionsJson as FieldPermissions | null, roleIds, "edit", perms, entityId, params.data.pageId);
  // Mirror the related-values column boundary: the viewer must be able to view
  // the related entity AND the specific related field must not be hidden for
  // their role. The label/search expose that field's value, so a hidden related
  // field must not be enumerable or searchable through this endpoint. For
  // page-source the related field's PAGE-field perm governs (resolveRelatedAccess).
  if (pagePerm === "hidden" || resolveRelatedAccess(resolved, perms, roleIds) === "hidden") {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const relScope = effectiveScope(perms, relatedEntityId);
  const conds: SQL[] = [eq(entityRecordsTable.entityId, relatedEntityId)];
  if (relScope.scope === "own") {
    const relatedFields = await loadActiveEntityFields(relatedEntityId);
    conds.push(await ownScopeWhere(relatedEntityId, relScope.scopeFieldKeys, userId, relatedFields));
  }
  // Hard boundary: row-hidden-status records of the related entity must not be
  // offered as link candidates (mirrors the records list/query exclusion).
  const candHiddenRowWhere = hiddenRowStatusWhere(
    effectiveStatusVisibility(perms, relatedEntityId).hiddenRowStatusIds,
  );
  if (candHiddenRowWhere) conds.push(candHiddenRowWhere);
  const q = body.data.q?.trim();
  const candidates = await loadCandidateRows(relatedEntityId, relatedFieldKey, relatedPageId, conds, q, body.data.all,
    f => resolveFieldAccess(f, perms, roleIds, relatedEntityId) !== "hidden");
  res.json({
    candidates: await withRelationMemberStatuses(candidates, relatedEntityId, pageField.relationConfigJson, perms),
    relatedEntityId, relatedFieldKey,
    canCreate: pageField.relationConfigJson?.allowCreate !== false && canRecord(perms, relatedEntityId, "create"),
  });
});

/**
 * Assign, change, or clear the single link backing a relation page-field cell.
 * The link belongs to the BASE (page) record, so RBAC requires: the page-field
 * column editable for the viewer's role, update on the base entity + base
 * own-row scope, and (when linking) view on the related entity + related
 * own-row scope. The change is a transactional delete-then-insert of the single
 * link for (relation, base record, direction); a cardinality conflict on the
 * other side maps to 409.
 */
router.put("/pages/:pageId/related-link", requireAuth, async (req, res): Promise<void> => {
  const params = SetPageRelatedLinkParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = SetPageRelatedLinkBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const resolved = await resolveRelationPageField(params.data.pageId, body.data.fieldKey);
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error });
    return;
  }
  const { entityId, pageField, relation, direction, relatedEntityId, relatedFieldKey, relatedPageId } = resolved;
  const baseRecordId = body.data.recordId;
  let linkedRecordIds: number[];
  try {
    linkedRecordIds = normalizeSelection(body.data, pageField.relationConfigJson?.selectionMode === "multiple");
  } catch (error) {
    res.status(400).json({ error: (error as Error).message }); return;
  }
  const linkedRecordId = linkedRecordIds[0] ?? null;

  const perms = await getPermissions(req);
  const roleIds = await getUserRoleIds(req);
  const userId = req.user!.userId;
  const pagePerm = mostPermissiveFieldPerm(pageField.permissionsJson as FieldPermissions | null, roleIds, "edit", perms, entityId, params.data.pageId);
  // Mirror the related-values assignability boundary: the column is only
  // assignable when the page-field column is editable for the role, the viewer
  // can update the base entity, AND the related field is not hidden for them.
  // Enforced here too so a direct API call cannot bypass the hidden boundary.
  // For page-source the related PAGE-field perm governs (resolveRelatedAccess).
  const relatedAccess = resolveRelatedAccess(resolved, perms, roleIds);
  if (pagePerm !== "edit" || !canRecord(perms, entityId, "update") || relatedAccess === "hidden") {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  // Base record must belong to this entity and pass the viewer's own-row scope
  // (honoring a mirror-page override when this page mirrors that entity).
  const [baseRecord] = await db
    .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
    .from(entityRecordsTable)
    .where(and(eq(entityRecordsTable.id, baseRecordId), eq(entityRecordsTable.entityId, entityId)));
  if (!baseRecord) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  const baseScope = await effectiveScopeFor(req, perms, entityId, params.data.pageId);
  if (
    baseScope.scope === "own" &&
    !(await isRecordOwned(
      entityId,
      { id: baseRecord.id, valuesJson: baseRecord.valuesJson },
      baseScope.scopeFieldKeys,
      userId,
      await loadActiveEntityFields(entityId),
    ))
  ) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  // When linking (not clearing), the related record must exist, belong to the
  // related entity, and be viewable by the viewer (record perm + own-row scope).
  let linkedValues: Record<string, unknown> | null = null;
  const selectedValues = new Map<number, Record<string, unknown>>();
  for (const linkedRecordId of linkedRecordIds) {
    if (!canRecord(perms, relatedEntityId, "view")) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    // Hard boundary: the linked record must pass the viewer's row-hidden-status
    // filter for the related entity too — mirrors the related-candidates
    // exclusion so a direct PUT with a known id cannot link to (and read the
    // value of) a status-hidden record.
    const linkConds: SQL[] = [
      eq(entityRecordsTable.id, linkedRecordId),
      eq(entityRecordsTable.entityId, relatedEntityId),
    ];
    const linkHiddenRowWhere = hiddenRowStatusWhere(
      effectiveStatusVisibility(perms, relatedEntityId).hiddenRowStatusIds,
    );
    if (linkHiddenRowWhere) linkConds.push(linkHiddenRowWhere);
    const [linked] = await db
      .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
      .from(entityRecordsTable)
      .where(and(...linkConds));
    if (!linked) {
      res.status(400).json({ error: "Linked record not found" });
      return;
    }
    const relScope = effectiveScope(perms, relatedEntityId);
    const lv = (linked.valuesJson as Record<string, unknown>) ?? {};
    if (
      relScope.scope === "own" &&
      !(await isRecordOwned(
        relatedEntityId,
        { id: linked.id, valuesJson: linked.valuesJson },
        relScope.scopeFieldKeys,
        userId,
        await loadActiveEntityFields(relatedEntityId),
      ))
    ) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    linkedValues = lv;
    selectedValues.set(linkedRecordId, lv);
  }

  const replaced = await replaceSingleRelationLink({
    relationId: relation.id,
    entityId,
    baseRecordId,
    direction,
    linkedRecordId,
    linkedRecordIds,
    authorizeReparent: (tx, change) => authorizeDependentReparent(tx, req, change),
    validate: async tx => {
      await validateVisibleSelection(tx, req, relatedEntityId, linkedRecordIds);
      await validateVisibleSelection(tx, req, entityId, [baseRecordId]);
    },
    expectedVersion: body.data.expectedVersion,
    enforceStatusLock: true,
  });
  if (!replaced.ok) {
    res.status(replaced.status).json({
      error: replaced.error,
      ...(replaced.currentVersion != null ? { recordId: baseRecordId, currentVersion: replaced.currentVersion } : {}),
    });
    return;
  }
  if (replaced.changed) {
    await emitLinkChangedEvents({
      entityId,
      baseRecordId,
      relatedEntityId,
      affectedLinkedIds: [...replaced.previousLinkedIds, ...linkedRecordIds],
      actorUserId: userId,
      changedFields: [body.data.fieldKey],
      version: replaced.version,
      versions: replaced.versions,
      log: req.log,
    });
  }

  // Report the resulting value. The related field's hidden boundary was already
  // enforced above (relatedAccess !== "hidden" is required to reach this point).
  // For page-source the value is read from the linked record's page_record_values.
  const value = await loadLinkedValue(relatedPageId, relatedFieldKey, linkedRecordId, linkedValues);
  const members = await withRelationMemberStatuses(
    await selectedMembers(linkedRecordIds, relatedPageId, relatedFieldKey, selectedValues),
    relatedEntityId, pageField.relationConfigJson, perms,
  );
  res.json({ linkedRecordId, linkedRecordIds, members, value: pageField.relationConfigJson?.selectionMode === "multiple" ? members.length : value, version: replaced.version });
});

/**
 * List the relations whose cardinality yields a single linked record for this
 * page's effective entity (source side 1:1/N:1, or target side 1:1/1:N), along
 * with the candidate related-entity fields a relation page-field can surface.
 * Admin-only (it backs the page-field config dialog). Both directions are
 * considered, so relations where the page entity is the relation *target* are
 * included too (these are not returned by the source-only entity-relations list).
 */
router.get("/pages/:pageId/relation-options", requireAuth, requireAdmin("pages"), async (req, res): Promise<void> => {
  const params = GetPageRelationOptionsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const eff = await effectiveEntityForPage(params.data.pageId);
  if (!eff.found) {
    res.status(404).json({ error: "Page not found" });
    return;
  }
  if (eff.entityId == null) {
    res.json({ options: [] });
    return;
  }
  res.json({ options: await buildRelationOptions(eff.entityId) });
});

/**
 * Build the qualifying single-link relation options for an entity (both
 * directions), each with its related entity's active fields. Shared by the
 * page- and entity-keyed relation-options endpoints.
 */
type RelationOptionPage = {
  pageId: number;
  pageLabel: unknown;
  fields: { key: string; label: unknown; fieldType: string }[];
};
type RelationOption = {
  relationId: number;
  relationType: Relation["relationType"];
  label: unknown;
  direction: LinkDirection;
  relatedEntityId: number;
  relatedEntityLabel: unknown;
  fields: { key: string; label: unknown; fieldType: string }[];
  pages: RelationOptionPage[];
};

/**
 * Pages (bound + mirror) of an entity whose page-local, value-backed fields a
 * relation/lookup field can project (via relatedPageId). Excludes computed/
 * relation/lookup page fields, which have no stored value to project. Pages
 * with no eligible field are omitted.
 */
async function pageSourcesForEntity(entityId: number): Promise<RelationOptionPage[]> {
  const bound = await db
    .select({ id: pagesTable.id, nameJson: pagesTable.nameJson })
    .from(pagesTable)
    .innerJoin(entitiesTable, eq(entitiesTable.pageId, pagesTable.id))
    .where(eq(entitiesTable.id, entityId));
  const mirrors = await db
    .select({ id: pagesTable.id, nameJson: pagesTable.nameJson })
    .from(pagesTable)
    .where(eq(pagesTable.mirrorEntityId, entityId));
  const byId = new Map<number, { id: number; nameJson: unknown }>();
  for (const p of [...bound, ...mirrors]) byId.set(p.id, p);
  const result: RelationOptionPage[] = [];
  for (const page of byId.values()) {
    const fields = await db
      .select({
        fieldKey: pageFieldsTable.fieldKey,
        nameJson: pageFieldsTable.nameJson,
        fieldType: pageFieldsTable.fieldType,
        formulaConfigJson: pageFieldsTable.formulaConfigJson,
      })
      .from(pageFieldsTable)
      .where(and(eq(pageFieldsTable.pageId, page.id), eq(pageFieldsTable.isActive, true)))
      .orderBy(asc(pageFieldsTable.sortOrder));
    const valueBacked = fields.filter(
      (f) =>
        f.fieldKey.trim() !== "" &&
        f.fieldType !== "relation" &&
        f.fieldType !== "lookup" &&
        f.fieldType !== "page_ref" &&
        !(
          f.fieldType === "function" &&
          (f.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null)?.groupResult?.enabled === true
        ),
    );
    if (valueBacked.length === 0) continue;
    result.push({
      pageId: page.id,
      pageLabel: page.nameJson,
      fields: valueBacked.map((f) => ({ key: f.fieldKey, label: f.nameJson, fieldType: f.fieldType })),
    });
  }
  return result;
}

async function buildRelationOptions(entityId: number, forAggregation = false): Promise<RelationOption[]> {
  const relations = await db
    .select()
    .from(relationsTable)
    .where(or(eq(relationsTable.sourceEntityId, entityId), eq(relationsTable.targetEntityId, entityId)));

  const options: RelationOption[] = [];

  for (const relation of relations) {
    const direction = relationDirection(relation, entityId) ?? selectionDirection(relation, entityId, { selectionMode: "multiple" });
    if (!direction) continue;
    const relatedEntityId = relatedEntityIdFor(relation, direction);
    const [relatedEntity] = await db
      .select({ id: entitiesTable.id, nameJson: entitiesTable.nameJson })
      .from(entitiesTable)
      .where(eq(entitiesTable.id, relatedEntityId));
    if (!relatedEntity) continue;
    const fields = await db
      .select({
        fieldKey: entityFieldsTable.fieldKey,
        nameJson: entityFieldsTable.nameJson,
        fieldType: entityFieldsTable.fieldType,
        formulaConfigJson: entityFieldsTable.formulaConfigJson,
      })
      .from(entityFieldsTable)
      .where(and(eq(entityFieldsTable.entityId, relatedEntityId), eq(entityFieldsTable.isActive, true)))
      .orderBy(asc(entityFieldsTable.sortOrder));
    options.push({
      relationId: relation.id,
      relationType: relation.relationType,
      // For the target side show the inverse name so the label reads from the
      // referencing entity's perspective.
      label: direction === "target" ? relation.inverseNameJson : relation.nameJson,
      direction,
      relatedEntityId,
      relatedEntityLabel: relatedEntity.nameJson,
      // Legacy databases can contain malformed empty field keys. They cannot be
      // selected or projected and Radix Select rejects value="", so omit them
      // at the API boundary instead of letting one bad row crash the editor.
      fields: relationOptionFields(fields, forAggregation),
      pages: await pageSourcesForEntity(relatedEntityId),
    });
  }
  return options;
}

/**
 * Entity-keyed variant of relation-options: used both by the dashboard widget
 * editors (metric related fields, table related columns), gated by the `pages`
 * cap, and by the entity Fields Builder (configuring a `relation` field), gated
 * by the `entities` cap. Either capability suffices, so a role that has one but
 * not the other can still use its own surface.
 */
router.get("/entities/:entityId/relation-options", requireAuth, async (req, res): Promise<void> => {
  const optPerms = await getPermissions(req);
  if (!optPerms.superAdmin && !optPerms.admin.entities && !optPerms.admin.pages) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const params = GetEntityRelationOptionsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [entity] = await db
    .select({ id: entitiesTable.id })
    .from(entitiesTable)
    .where(eq(entitiesTable.id, params.data.entityId))
    .limit(1);
  if (!entity) {
    res.status(404).json({ error: "Entity not found" });
    return;
  }
  const aggregationParam = req.query.forAggregation;
  if (aggregationParam != null && aggregationParam !== "true" && aggregationParam !== "false") {
    res.status(400).json({ error: "forAggregation must be true or false" });
    return;
  }
  res.json({ options: await buildRelationOptions(params.data.entityId, aggregationParam === "true") });
});

/**
 * Resolve a relation ENTITY-field for the assignment endpoints: the entity, the
 * named active relation field, its (qualifying single-link) relation, direction,
 * related entity, and related field. Entity analogue of `resolveRelationPageField`,
 * but the relation field's OWN per-role access (`resolveFieldAccess`) governs the
 * column — there is no page-field role-visibility layer here.
 */
async function resolveRelationEntityField(
  entityId: number,
  fieldKey: string,
  allowLookup = false,
): Promise<
  | { ok: false; status: number; error: string }
  | {
      ok: true;
      field: typeof entityFieldsTable.$inferSelect;
      relation: Relation;
      direction: LinkDirection;
      relatedEntityId: number;
      relatedFieldKey: string;
      relatedField: typeof entityFieldsTable.$inferSelect | null;
      relatedPageId: number | null;
      relatedPagePerms: FieldPermissions | null;
    }
> {
  const [entity] = await db
    .select({ id: entitiesTable.id })
    .from(entitiesTable)
    .where(eq(entitiesTable.id, entityId))
    .limit(1);
  if (!entity) return { ok: false, status: 404, error: "Entity not found" };
  const [field] = await db
    .select()
    .from(entityFieldsTable)
    .where(
      and(
        eq(entityFieldsTable.entityId, entityId),
        eq(entityFieldsTable.fieldKey, fieldKey),
        eq(entityFieldsTable.isActive, true),
        inArray(entityFieldsTable.fieldType, allowLookup ? ["relation", "lookup"] : ["relation"]),
      ),
    );
  if (!field) return { ok: false, status: 404, error: "Relation field not found" };
  const cfg = field.relationConfigJson as RelationFieldConfig | null;
  const relationId = cfg?.relationId ?? null;
  const relatedFieldKey = cfg?.relatedFieldKey ?? null;
  const relatedPageId = cfg?.relatedPageId ?? null;
  if (relationId == null || !relatedFieldKey) return { ok: false, status: 400, error: "Relation field is not configured" };
  const [relation] = await db.select().from(relationsTable).where(eq(relationsTable.id, relationId));
  if (!relation) return { ok: false, status: 400, error: "Relation not found" };
  const direction = selectionDirection(relation, entityId, cfg);
  if (!direction) return { ok: false, status: 400, error: "Relation does not yield a single linked record" };
  const relatedEntityId = relatedEntityIdFor(relation, direction);
  // Page-source: the projected field is a PAGE-LOCAL field of the related
  // entity's page; resolve its own per-role permissions rather than an entity
  // field. Entity-source resolves the related entity field as before.
  if (relatedPageId != null) {
    const [relatedPageField] = await db
      .select({ permissionsJson: pageFieldsTable.permissionsJson })
      .from(pageFieldsTable)
      .where(
        and(
          eq(pageFieldsTable.pageId, relatedPageId),
          eq(pageFieldsTable.fieldKey, relatedFieldKey),
          eq(pageFieldsTable.isActive, true),
        ),
      );
    if (!relatedPageField) return { ok: false, status: 400, error: "Related page field not found" };
    return {
      ok: true,
      field,
      relation,
      direction,
      relatedEntityId,
      relatedFieldKey,
      relatedField: null,
      relatedPageId,
      relatedPagePerms: (relatedPageField.permissionsJson as FieldPermissions | null) ?? null,
    };
  }
  const [relatedField] = await db
    .select()
    .from(entityFieldsTable)
    .where(
      and(
        eq(entityFieldsTable.entityId, relatedEntityId),
        eq(entityFieldsTable.fieldKey, relatedFieldKey),
        eq(entityFieldsTable.isActive, true),
      ),
    );
  if (!relatedField) return { ok: false, status: 400, error: "Related field not found" };
  return {
    ok: true,
    field,
    relation,
    direction,
    relatedEntityId,
    relatedFieldKey,
    relatedField,
    relatedPageId: null,
    relatedPagePerms: null,
  };
}

/**
 * Hard server boundary for a dependent (cascading) relation field: a link may
 * only be SET when the linked record actually matches the base record's current
 * parent value under `relatedFilterFieldKey`. Mirrors the candidate-list filter
 * so the dependency is enforced on the write path, not merely cosmetic in the UI
 * (a direct PUT with a known id must not bypass it). Clearing a link is handled
 * by the caller and always allowed. Returns `{ ok: true }` when the field is not
 * dependent or the link satisfies the dependency.
 */
async function checkDependentRelationLink(args: {
  field: typeof entityFieldsTable.$inferSelect;
  baseEntityId: number;
  baseRecordId: number;
  baseValues: Record<string, unknown>;
  relatedEntityId: number;
  linkedRecordId: number;
  linkedValues: Record<string, unknown>;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const dep = args.field.dependencyConfigJson as DependencyFieldConfig | null;
  const dependsOnFieldKey = dep?.dependsOnFieldKey?.trim();
  const relatedFilterFieldKey = dep?.relatedFilterFieldKey?.trim();
  if (!dependsOnFieldKey || !relatedFilterFieldKey) return { ok: true };

  // Resolve the base record's parent value (relation parent -> linked record id;
  // scalar parent -> stored JSONB value).
  const [parentField] = await db
    .select()
    .from(entityFieldsTable)
    .where(
      and(
        eq(entityFieldsTable.entityId, args.baseEntityId),
        eq(entityFieldsTable.fieldKey, dependsOnFieldKey),
        eq(entityFieldsTable.isActive, true),
      ),
    );
  let parentValue = "";
  if (parentField?.fieldType === "relation") {
    const pr = await resolveRelationEntityField(args.baseEntityId, dependsOnFieldKey);
    if (pr.ok) {
      const baseCol =
        pr.direction === "source" ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId;
      const otherCol =
        pr.direction === "source" ? recordLinksTable.targetRecordId : recordLinksTable.sourceRecordId;
      const [pl] = await db
        .select({ id: otherCol })
        .from(recordLinksTable)
        .where(and(eq(recordLinksTable.relationId, pr.relation.id), eq(baseCol, args.baseRecordId)))
        .limit(1);
      parentValue = pl?.id == null ? "" : String(pl.id);
    }
  } else {
    const raw = args.baseValues[dependsOnFieldKey];
    parentValue = raw == null || raw === "" ? "" : String(raw);
  }
  if (!parentValue) return { ok: false, error: "Сначала заполните родительское поле" };

  // Resolve the filter field on the related entity and verify the linked record
  // matches the parent value (relation filter -> match via record_links; scalar
  // filter -> compare the stored value).
  const [filterField] = await db
    .select()
    .from(entityFieldsTable)
    .where(
      and(
        eq(entityFieldsTable.entityId, args.relatedEntityId),
        eq(entityFieldsTable.fieldKey, relatedFilterFieldKey),
        eq(entityFieldsTable.isActive, true),
      ),
    );
  if (!filterField) return { ok: false, error: "Связанная запись не соответствует родителю" };

  if (filterField.fieldType === "relation") {
    const fr = await resolveRelationEntityField(args.relatedEntityId, relatedFilterFieldKey);
    const parentId = Number(parentValue);
    if (!fr.ok || !Number.isFinite(parentId)) {
      return { ok: false, error: "Связанная запись не соответствует родителю" };
    }
    const baseCol =
      fr.direction === "source" ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId;
    const otherCol =
      fr.direction === "source" ? recordLinksTable.targetRecordId : recordLinksTable.sourceRecordId;
    const [m] = await db
      .select({ id: baseCol })
      .from(recordLinksTable)
      .where(
        and(
          eq(recordLinksTable.relationId, fr.relation.id),
          eq(baseCol, args.linkedRecordId),
          eq(otherCol, parentId),
        ),
      )
      .limit(1);
    if (!m) return { ok: false, error: "Связанная запись не соответствует родителю" };
  } else {
    const lv = args.linkedValues[relatedFilterFieldKey];
    if ((lv == null ? "" : String(lv)) !== parentValue) {
      return { ok: false, error: "Связанная запись не соответствует родителю" };
    }
  }
  return { ok: true };
}

/**
 * Resolve relation-type ENTITY-field column values for a set of the entity's
 * records. Mirror of the page `related-values` endpoint, but the relation field's
 * own per-role access (not a page-field visibility entry) decides whether the
 * column appears and whether its cells may assign links. The full RBAC boundary
 * (related-entity record view, related field hidden/edit access, own-row scope on
 * both sides, and row-hidden-status exclusion) is re-applied identically.
 */
router.post("/entities/:entityId/related-values", requireAuth, async (req, res): Promise<void> => {
  await sendEntityRelatedValues(req, res, req.params, req.body);
});

/** Entity relation/lookup projections; also run in-process by records/query. */
export async function sendEntityRelatedValues(
  req: Request,
  res: JsonSink,
  rawParams: unknown,
  rawBody: unknown,
): Promise<void> {
  const params = GetEntityRelatedValuesParams.safeParse(rawParams);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = GetEntityRelatedValuesBody.safeParse(rawBody);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const entityId = params.data.entityId;
  const [entity] = await db
    .select({ id: entitiesTable.id })
    .from(entitiesTable)
    .where(eq(entitiesTable.id, entityId))
    .limit(1);
  if (!entity) {
    res.status(404).json({ error: "Entity not found" });
    return;
  }
  // Mirror-page context: when the records are viewed through a mirror page, the
  // viewer's access to this entity may come ONLY from a per-mirror override
  // (entity-level view can be off). Honor that override for both the view gate
  // and own-scope, exactly like the page-keyed record read paths. A spoofed
  // pageId is harmless: assertRecord/effectiveScopeFor only apply the override
  // when the caller is authorized to the page AND the page mirrors this entity.
  const pageId = parsed.data.pageId ?? undefined;
  if (!(await assertRecord(req, res, entityId, "view", pageId))) return;

  const perms = await getPermissions(req);
  const roleIds = await getUserRoleIds(req);
  const userId = req.user!.userId;

  const relationFields = (
    await db
      .select()
      .from(entityFieldsTable)
      .where(
        and(
          eq(entityFieldsTable.entityId, entityId),
          eq(entityFieldsTable.isActive, true),
          inArray(entityFieldsTable.fieldType, ["relation", "lookup"]),
        ),
      )
      .orderBy(asc(entityFieldsTable.sortOrder))
  ).filter((f) => resolveFieldAccess(f, perms, roleIds, entityId) !== "hidden");

  if (relationFields.length === 0 || parsed.data.recordIds.length === 0) {
    res.json({ columns: [], values: [] });
    return;
  }

  const { scope, scopeFieldKeys } = await effectiveScopeFor(req, perms, entityId, pageId);
  const requested = Array.from(new Set(parsed.data.recordIds));
  const baseConds: SQL[] = [
    eq(entityRecordsTable.entityId, entityId),
    idArrayAny(entityRecordsTable.id, requested),
  ];
  const baseHiddenRowWhere = hiddenRowStatusWhere(effectiveStatusVisibility(perms, entityId).hiddenRowStatusIds);
  if (baseHiddenRowWhere) baseConds.push(baseHiddenRowWhere);
  // Own-scope (relation-aware) filtered in SQL — see the page-fields variant for
  // rationale (relation/lookup owner fields have no value in values_json).
  if (scope === "own") {
    const entityFields = await loadActiveEntityFields(entityId);
    baseConds.push(await ownScopeWhere(entityId, scopeFieldKeys, userId, entityFields));
  }
  const baseRecords = await db
    .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
    .from(entityRecordsTable)
    .where(and(...baseConds));
  const allowedIds = baseRecords.map((r) => r.id);

  if (allowedIds.length === 0) {
    res.json({ columns: [], values: [] });
    return;
  }

  const columns: {
    fieldKey: string;
    relatedFieldKey: string;
    relatedFieldType: string | null;
    optionsJson: SelectOption[];
    editableColumn: boolean;
    relatedEntityId?: number;
    writeThrough?: boolean;
  }[] = [];
  const values: {
    recordId: number;
    fieldKey: string;
    value: unknown;
    linkedRecordId: number | null;
    editable: boolean;
  }[] = [];

  // Shared relation columns commonly project many fields through the same link.
  // Load relation metadata, links, projected-field metadata, and visible linked
  // records once per request instead of repeating that dependency graph for
  // every column (14 columns previously produced ~65 SQL statements).
  const configuredRelationIds = [...new Set(relationFields.flatMap((field) => {
    const relationId = (field.relationConfigJson as RelationFieldConfig | null)?.relationId;
    return relationId == null ? [] : [relationId];
  }))];
  const configuredRelations = configuredRelationIds.length
    ? await db.select().from(relationsTable).where(inArray(relationsTable.id, configuredRelationIds))
    : [];
  const relationById = new Map(configuredRelations.map((relation) => [relation.id, relation]));
  const relationDescriptors = relationFields.flatMap((field) => {
    const config = field.relationConfigJson as RelationFieldConfig | null;
    const relation = config?.relationId == null ? undefined : relationById.get(config.relationId);
    const direction = relation ? selectionDirection(relation, entityId, config) : null;
    const relatedFieldKey = config?.relatedFieldKey ?? null;
    if (!relation || !direction || !relatedFieldKey) return [];
    return [{
      field,
      config,
      relation,
      direction,
      relatedEntityId: relatedEntityIdFor(relation, direction),
      relatedFieldKey,
      relatedPageId: config?.relatedPageId ?? null,
    }];
  });
  const entityProjectionDescriptors = relationDescriptors.filter((item) => item.relatedPageId == null);
  const pageProjectionDescriptors = relationDescriptors.filter((item) => item.relatedPageId != null);
  const projectedEntityFields = entityProjectionDescriptors.length
    ? await db.select().from(entityFieldsTable).where(and(
        inArray(entityFieldsTable.entityId, [...new Set(entityProjectionDescriptors.map((item) => item.relatedEntityId))]),
        inArray(entityFieldsTable.fieldKey, [...new Set(entityProjectionDescriptors.map((item) => item.relatedFieldKey))]),
        eq(entityFieldsTable.isActive, true),
      ))
    : [];
  const projectedPageFields = pageProjectionDescriptors.length
    ? await db.select().from(pageFieldsTable).where(and(
        inArray(pageFieldsTable.pageId, [...new Set(pageProjectionDescriptors.map((item) => item.relatedPageId!))]),
        inArray(pageFieldsTable.fieldKey, [...new Set(pageProjectionDescriptors.map((item) => item.relatedFieldKey))]),
        eq(pageFieldsTable.isActive, true),
      ))
    : [];
  const projectedEntityFieldByPair = new Map(
    projectedEntityFields.map((field) => [`${field.entityId}\u0000${field.fieldKey}`, field]),
  );
  const projectedPageFieldByPair = new Map(
    projectedPageFields.map((field) => [`${field.pageId}\u0000${field.fieldKey}`, field]),
  );

  const allLinkRows = configuredRelationIds.length
    ? await db
        .select({
          relationId: recordLinksTable.relationId,
          sourceRecordId: recordLinksTable.sourceRecordId,
          targetRecordId: recordLinksTable.targetRecordId,
        })
        .from(recordLinksTable)
        .where(and(
          inArray(recordLinksTable.relationId, configuredRelationIds),
          or(
            idArrayAny(recordLinksTable.sourceRecordId, allowedIds),
            idArrayAny(recordLinksTable.targetRecordId, allowedIds),
          ),
        ))
    : [];
  const linkMapByRelation = new Map<number, Map<number, number>>();
  const memberMapByRelation = new Map<number, Map<number, number[]>>();
  for (const descriptor of relationDescriptors) {
    const map = linkMapByRelation.get(descriptor.relation.id) ?? new Map<number, number>();
    const members = new Map<number, number[]>();
    for (const link of allLinkRows) {
      if (link.relationId !== descriptor.relation.id) continue;
      const from = descriptor.direction === "source" ? link.sourceRecordId : link.targetRecordId;
      const to = descriptor.direction === "source" ? link.targetRecordId : link.sourceRecordId;
      if (allowedIds.includes(from)) {
        map.set(from, to);
        members.set(from, [...(members.get(from) ?? []), to]);
      }
    }
    linkMapByRelation.set(descriptor.relation.id, map);
    memberMapByRelation.set(descriptor.relation.id, members);
  }

  const linkedIdsByEntity = new Map<number, Set<number>>();
  for (const descriptor of relationDescriptors) {
    const ids = linkedIdsByEntity.get(descriptor.relatedEntityId) ?? new Set<number>();
    for (const members of memberMapByRelation.get(descriptor.relation.id)?.values() ?? []) {
      for (const linkedId of members) ids.add(linkedId);
    }
    linkedIdsByEntity.set(descriptor.relatedEntityId, ids);
  }
  const linkedMapByEntity = new Map<number, Map<number, Record<string, unknown>>>();
  for (const [relatedEntityId, linkedIdSet] of linkedIdsByEntity) {
    const linkedIds = [...linkedIdSet];
    const linkedMap = new Map<number, Record<string, unknown>>();
    if (linkedIds.length > 0) {
      const linkedConds: SQL[] = [
        eq(entityRecordsTable.entityId, relatedEntityId),
        idArrayAny(entityRecordsTable.id, linkedIds),
      ];
      const relHiddenRowWhere = hiddenRowStatusWhere(
        effectiveStatusVisibility(perms, relatedEntityId).hiddenRowStatusIds,
      );
      if (relHiddenRowWhere) linkedConds.push(relHiddenRowWhere);
      const relatedScope = effectiveScope(perms, relatedEntityId);
      if (relatedScope.scope === "own") {
        const relatedFields = await loadActiveEntityFields(relatedEntityId);
        linkedConds.push(await ownScopeWhere(
          relatedEntityId,
          relatedScope.scopeFieldKeys,
          userId,
          relatedFields,
        ));
      }
      const linkedRecords = await db
        .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
        .from(entityRecordsTable)
        .where(and(...linkedConds));
      for (const record of linkedRecords) {
        linkedMap.set(record.id, (record.valuesJson as Record<string, unknown>) ?? {});
      }
    }
    linkedMapByEntity.set(relatedEntityId, linkedMap);
  }

  const relatedPageIds = [...new Set(pageProjectionDescriptors.map((item) => item.relatedPageId!))];
  const visibleLinkedIds = [...new Set([...linkedMapByEntity.values()].flatMap((map) => [...map.keys()]))];
  const allProjectedPageValues =
    relatedPageIds.length > 0 && visibleLinkedIds.length > 0
      ? await db
          .select({
            pageId: pageRecordValuesTable.pageId,
            recordId: pageRecordValuesTable.recordId,
            valuesJson: pageRecordValuesTable.valuesJson,
          })
          .from(pageRecordValuesTable)
          .where(and(
            inArray(pageRecordValuesTable.pageId, relatedPageIds),
            idArrayAny(pageRecordValuesTable.recordId, visibleLinkedIds),
          ))
      : [];
  const projectedPageValuesByPage = new Map<number, Map<number, Record<string, unknown>>>();
  for (const row of allProjectedPageValues) {
    const pageValues = projectedPageValuesByPage.get(row.pageId) ?? new Map();
    pageValues.set(row.recordId, (row.valuesJson as Record<string, unknown>) ?? {});
    projectedPageValuesByPage.set(row.pageId, pageValues);
  }

  for (const descriptor of relationDescriptors) {
    const { field: f, config: cfg, relation, relatedEntityId, relatedFieldKey, relatedPageId } = descriptor;
    // Page-source: project a PAGE-LOCAL field of the linked record from
    // page_record_values, not one of the linked entity record's own fields.
    // Applies to both relation and lookup entity fields.
    const ownAccess = resolveFieldAccess(f, perms, roleIds, entityId);
    const canViewRelated = canRecord(perms, relatedEntityId, "view");

    // Resolve the projected field's metadata + visibility from the right source:
    // a page field (page-source lookup) or the linked entity's own field.
    let access: "hidden" | "view" | "edit";
    let relatedFieldType: string | null;
    let optionsJson: SelectOption[];
    let projectedChain = false;
    if (relatedPageId != null) {
      const relatedPageField = projectedPageFieldByPair.get(`${relatedPageId}\u0000${relatedFieldKey}`);
      if (!relatedPageField) continue;
      // Page-field visibility decides access; the related entity's record-view
      // boundary still gates whether anything is shown at all.
      const pagePerm = mostPermissiveFieldPerm(
        relatedPageField.permissionsJson as FieldPermissions | null,
        roleIds,
        "view",
        perms,
        relatedEntityId,
        relatedPageId,
      );
      access = canViewRelated && pagePerm !== "hidden" ? "view" : "hidden";
      relatedFieldType = access === "hidden" ? null : relatedPageField.fieldType;
      optionsJson = access === "hidden" ? [] : normalizeOptions(relatedPageField.optionsJson);
      if (relatedPageField.fieldType === "function") projectedChain = true;
    } else {
      const relatedField = projectedEntityFieldByPair.get(`${relatedEntityId}\u0000${relatedFieldKey}`);
      if (!relatedField) continue;
      // Re-apply the related entity's RECORD-VIEW boundary first (resolveFieldAccess
      // defaults to "view" when no explicit perm exists, so treat no related-entity
      // view as hidden). The relation field's OWN access decides assignability.
      access = canViewRelated ? resolveFieldAccess(relatedField, perms, roleIds, relatedEntityId) : "hidden";
      relatedFieldType = access === "hidden" ? null : relatedField.fieldType;
      optionsJson = access === "hidden" ? [] : normalizeOptions(relatedField.optionsJson);
      // Double-hop: when the projected field is itself an entity-source
      // relation/lookup, follow it one more hop (see resolveChainValues).
      if (
        relatedField.fieldType === "relation" ||
        relatedField.fieldType === "lookup" ||
        relatedField.fieldType === "function"
      ) {
        projectedChain = true;
      }
    }

    // Resolve the chained value/metadata once per column (entity-source only).
    let chain: ChainResolution | null = null;
    if (projectedChain && access !== "hidden") {
      chain = await resolveChainValues(entityId, allowedIds, relation.id, relatedFieldKey, relatedPageId, { perms, roleIds, userId, req }, 0);
      relatedFieldType = chain.access === "hidden" ? null : chain.relatedFieldType;
      optionsJson = chain.optionsJson;
      if (chain.access === "hidden") access = "hidden";
    }

    // The cell ASSIGNS the link (not edits the related value): assignable when
    // the relation field is editable for the role, the viewer can update the base
    // entity, and the related field is not hidden. Column-wide, so empty cells are
    // assignable too.
    // A lookup field is read-only: it projects another field of the linked record
    // and never assigns the link, so its column is never editable.
    const columnEditable =
      f.fieldType !== "lookup" &&
      ownAccess === "edit" && access !== "hidden" && canRecord(perms, entityId, "update");

    // A write-through lookup is read-only as a VALUE (columnEditable stays false,
    // no inline edit) but its cells act as a gateway: when a link exists the
    // client opens the linked record's full editor in the related entity. We
    // surface the related entity id + flag so the client knows where to navigate;
    // the real write boundary is enforced by that entity's own record PUT.
    // Page-source lookups are never write-through (the value lives on a page, not
    // a directly-editable entity field).
    // A chained (double-hop) lookup is never write-through: its value comes from a
    // record two+ hops away, so "open the linked record" would edit the wrong one.
    const writeThrough =
      f.fieldType === "lookup" &&
      relatedPageId == null &&
      !projectedChain &&
      cfg?.writeThrough === true &&
      access !== "hidden";

    columns.push({
      fieldKey: f.fieldKey,
      relatedFieldKey,
      relatedFieldType,
      optionsJson,
      editableColumn: columnEditable,
      relatedEntityId: access === "hidden" ? undefined : relatedEntityId,
      writeThrough,
    });

    const linkMap = linkMapByRelation.get(relation.id) ?? new Map<number, number>();
    // Membership in this map is the shared related-row visibility boundary
    // (entity view, own/filter scope, and hidden-row status).
    const linkedMap = access === "hidden"
      ? new Map<number, Record<string, unknown>>()
      : linkedMapByEntity.get(relatedEntityId) ?? new Map<number, Record<string, unknown>>();
    const pageValuesMap = relatedPageId == null
      ? new Map<number, Record<string, unknown>>()
      : projectedPageValuesByPage.get(relatedPageId) ?? new Map<number, Record<string, unknown>>();

    const memberStatuses = await relationMemberStatuses([...linkedMap.keys()], relatedEntityId, cfg, perms);
    for (const recordId of allowedIds) {
      const rawLinkedId = linkMap.get(recordId) ?? null;
      if (cfg?.selectionMode === "multiple") {
        const ids = memberMapByRelation.get(relation.id)?.get(recordId) ?? [];
        const members = ids.filter(id => linkedMap.has(id)).map(id => ({
          ...(memberStatuses.has(id) ? { status: memberStatuses.get(id)! } : {}),
          id, label: candidateLabel(relatedPageId != null ? pageValuesMap.get(id)?.[relatedFieldKey] : linkedMap.get(id)?.[relatedFieldKey]),
        }));
        values.push({ recordId, fieldKey: f.fieldKey, value: members.length, linkedRecordId: null,
          linkedRecordIds: members.map(m => m.id), members, editable: columnEditable } as typeof values[number]);
        continue;
      }
      let value: unknown = null;
      const editable = columnEditable;
      let visible = false;
      if (rawLinkedId != null && access !== "hidden") {
        // linkedMap already excludes non-owned/row-hidden linked records, so
        // presence here means the linked record itself is viewable.
        const linkedValues = linkedMap.get(rawLinkedId);
        if (linkedValues != null) {
          visible = true;
          value = chain
            ? chain.valueByRecordId.get(recordId) ?? null
            : relatedPageId != null
              ? pageValuesMap.get(rawLinkedId)?.[relatedFieldKey] ?? null
              : linkedValues[relatedFieldKey] ?? null;
        }
      }
      // Do not leak the linked record's id when its content is not visible.
      values.push({ recordId, fieldKey: f.fieldKey, value, linkedRecordId: visible ? rawLinkedId : null, editable });
    }
  }

  res.json({ columns, values });
}

/**
 * List candidate related-entity records the viewer may link to a relation
 * entity-field cell, each labelled by the related field value. RBAC: the viewer
 * must view the entity and the related entity (record-level), the relation field
 * must not be hidden for their role, and the related entity's own-row scope is
 * applied. Optional case-insensitive search over the label. Backs the picker.
 */
router.post("/entities/:entityId/related-candidates", requireAuth, async (req, res): Promise<void> => {
  const params = GetEntityRelatedCandidatesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = GetEntityRelatedCandidatesBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  // allowLookup: the conditions/value picker (e.g. automations) can read
  // candidates for a `lookup` field too; the WRITE path keeps the default
  // (relation-only) so lookups can never be used to mutate a link.
  const resolved = await resolveRelationEntityField(params.data.entityId, body.data.fieldKey, true);
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error });
    return;
  }
  const { field, relatedEntityId, relatedFieldKey, relatedPageId } = resolved;
  const entityId = params.data.entityId;
  if (!(await assertRecord(req, res, entityId, "view"))) return;

  const perms = await getPermissions(req);
  const roleIds = await getUserRoleIds(req);
  const userId = req.user!.userId;
  const ownAccess = resolveFieldAccess(field, perms, roleIds, entityId);
  // The relation field must not be hidden for the role, the viewer must be able
  // to view the related entity, and the labelled related field must not be hidden.
  // For page-source the related PAGE-field perm governs (resolveRelatedAccess).
  if (ownAccess === "hidden" || resolveRelatedAccess(resolved, perms, roleIds) === "hidden") {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const relScope = effectiveScope(perms, relatedEntityId);
  const conds: SQL[] = [eq(entityRecordsTable.entityId, relatedEntityId)];
  if (relScope.scope === "own") {
    const relatedFields = await loadActiveEntityFields(relatedEntityId);
    conds.push(await ownScopeWhere(relatedEntityId, relScope.scopeFieldKeys, userId, relatedFields));
  }
  const candHiddenRowWhere = hiddenRowStatusWhere(
    effectiveStatusVisibility(perms, relatedEntityId).hiddenRowStatusIds,
  );
  if (candHiddenRowWhere) conds.push(candHiddenRowWhere);
  const q = body.data.q?.trim();

  // A dependent (cascading) parent that yields no matching candidates must still
  // surface the related entity + create permission, so the picker can offer
  // "add record" even when the parent has zero existing children (e.g. a project
  // with no orders yet). Returning bare `{ candidates: [] }` would hide the
  // create affordance — the very bug this avoids. Creating from the picker
  // prefills the dependency filter with the parent value, so the new record
  // satisfies the cascade.
  const emptyResult = {
    candidates: [] as { id: number; label: string; value?: string }[],
    relatedEntityId,
    relatedFieldKey,
    canCreate: field.relationConfigJson?.allowCreate !== false && canRecord(perms, relatedEntityId, "create"),
  };

  // Dependent (cascading) relation field: when configured, narrow the candidate
  // list to related records whose `relatedFilterFieldKey` matches the parent
  // field's value in the row being edited. `parentValue` is supplied by the
  // client (a scalar value, or a linked record id for a relation parent). An
  // empty parent yields no candidates (the picker is also gated client-side).
  const dep = field.dependencyConfigJson as DependencyFieldConfig | null;
  const dependsOnFieldKey = dep?.dependsOnFieldKey?.trim();
  const relatedFilterFieldKey = dep?.relatedFilterFieldKey?.trim();
  if (!body.data.ignoreDependency && dependsOnFieldKey && relatedFilterFieldKey) {
    const parentValue = body.data.parentValue?.trim() ?? "";
    if (!parentValue) {
      res.json(emptyResult);
      return;
    }
    const [filterField] = await db
      .select()
      .from(entityFieldsTable)
      .where(
        and(
          eq(entityFieldsTable.entityId, relatedEntityId),
          eq(entityFieldsTable.fieldKey, relatedFilterFieldKey),
          eq(entityFieldsTable.isActive, true),
        ),
      );
    if (!filterField) {
      res.json(emptyResult);
      return;
    }
    if (filterField.fieldType === "relation") {
      // The filter field on the related entity is itself a relation: match by the
      // linked record id (parentValue) via record_links on that relation.
      const fr = await resolveRelationEntityField(relatedEntityId, relatedFilterFieldKey);
      const parent = await resolveRelationEntityField(entityId, dependsOnFieldKey);
      const [parentField] = await db.select({ fieldType: entityFieldsTable.fieldType }).from(entityFieldsTable)
        .where(and(eq(entityFieldsTable.entityId, entityId), eq(entityFieldsTable.fieldKey, dependsOnFieldKey), eq(entityFieldsTable.isActive, true)));
      const parentId = Number(parentValue);
      if (!fr.ok || !parentField || (parentField.fieldType === "relation" && (!parent.ok || fr.relatedEntityId !== parent.relatedEntityId)) || !Number.isSafeInteger(parentId)) {
        res.json(emptyResult);
        return;
      }
      const baseCol =
        fr.direction === "source" ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId;
      const otherCol =
        fr.direction === "source" ? recordLinksTable.targetRecordId : recordLinksTable.sourceRecordId;
      const linkRows = await db
        .select({ id: baseCol })
        .from(recordLinksTable)
        .where(and(eq(recordLinksTable.relationId, fr.relation.id), eq(otherCol, parentId)));
      const ids = linkRows.map((r) => r.id);
      if (ids.length === 0) {
        res.json(emptyResult);
        return;
      }
      conds.push(inArray(entityRecordsTable.id, ids));
    } else {
      // Scalar filter field: match the stored JSONB value as text.
      conds.push(sql`(${entityRecordsTable.valuesJson} ->> ${relatedFilterFieldKey}) = ${parentValue}`);
    }
  }

  // A projected `user` field stores the user id as its raw value (what automation
  // conditions match against via the engine). For such fields the picker must
  // show the user's display NAME (label) while emitting the user ID (value) — a
  // value/label split — so matching keeps working. Two cases:
  //  - condition context (ignoreDependency, no row/parent chain): offer ALL users
  //    the projected field's `allowedRoleIds` permits, not just users that happen
  //    to appear in existing records, so automations can target FUTURE records.
  //  - records-linking context: keep the existing-record-derived candidates (the
  //    relation picker links by record id) but resolve labels to names.
  const userProjection = resolved.relatedField?.fieldType === "user";
  let finalCandidates: { id: number; label: string; value?: string }[];
  if (userProjection && body.data.ignoreDependency) {
    const allowed = (resolved.relatedField!.userConfigJson as { allowedRoleIds?: number[] } | null)
      ?.allowedRoleIds;
    const allUsers = await db
      .select({
        id: usersTable.id,
        firstName: usersTable.firstName,
        lastName: usersTable.lastName,
        email: usersTable.email,
        roleId: usersTable.roleId,
      })
      .from(usersTable);
    const urRows = await db
      .select({ userId: userRolesTable.userId, roleId: userRolesTable.roleId })
      .from(userRolesTable);
    const rolesByUser = new Map<number, number[]>();
    for (const r of urRows) {
      const list = rolesByUser.get(r.userId);
      if (list) list.push(r.roleId);
      else rolesByUser.set(r.userId, [r.roleId]);
    }
    // Match on the user's FULL role set (primary roleId + additional via
    // user_roles), identical to the client's filterUserOptionsByRoles.
    const allowedSet =
      Array.isArray(allowed) && allowed.length > 0 ? new Set(allowed) : null;
    const needle = q?.toLowerCase();
    finalCandidates = allUsers
      .filter((u) => {
        if (!allowedSet) return true;
        const rs = rolesByUser.get(u.id);
        const set = rs && rs.length > 0 ? rs : [u.roleId];
        return set.some((rid) => allowedSet.has(rid));
      })
      .map((u) => ({
        id: u.id,
        label: [u.firstName, u.lastName].filter(Boolean).join(" ").trim() || u.email,
        value: String(u.id),
      }))
      .filter((c) => (needle ? c.label.toLowerCase().includes(needle) : true));
  } else {
    const candidates = await loadCandidateRows(relatedEntityId, relatedFieldKey, relatedPageId, conds, q, body.data.all,
      f => resolveFieldAccess(f, perms, roleIds, relatedEntityId) !== "hidden");
    if (userProjection) {
      const ids = [...new Set(candidates.map((c) => Number(c.label)).filter((n) => Number.isInteger(n)))];
      if (ids.length > 0) {
        const users = await db
          .select({ id: usersTable.id, firstName: usersTable.firstName, lastName: usersTable.lastName, email: usersTable.email })
          .from(usersTable)
          .where(inArray(usersTable.id, ids));
        const nameById = new Map(
          users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(" ").trim() || u.email] as const),
        );
        finalCandidates = candidates.map((c) => {
          const nm = nameById.get(Number(c.label));
          return nm ? { ...c, label: nm, value: c.label } : c;
        });
      } else {
        finalCandidates = candidates;
      }
    } else {
      finalCandidates = candidates;
    }
  }
  // Surface the related entity id + create permission so the client can offer an
  // in-place "add record" affordance (create a record in the related entity and
  // link it without leaving the picker).
  res.json({
    candidates: userProjection && body.data.ignoreDependency ? finalCandidates
      : await withRelationMemberStatuses(finalCandidates, relatedEntityId, field.relationConfigJson, perms),
    relatedEntityId,
    relatedFieldKey,
    canCreate: field.relationConfigJson?.allowCreate !== false && canRecord(perms, relatedEntityId, "create"),
  });
});

/**
 * Assign, change, or clear the single link backing a relation entity-field cell.
 * The link belongs to the base record. RBAC: the relation field editable for the
 * viewer's role, update on the base entity + base own-row scope, and (when
 * linking) view on the related entity + related own-row scope. Transactional
 * delete-then-insert of the single link; a cardinality conflict maps to 409.
 */
router.put("/entities/:entityId/related-link", requireAuth, async (req, res): Promise<void> => {
  const params = SetEntityRelatedLinkParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = SetEntityRelatedLinkBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const resolved = await resolveRelationEntityField(params.data.entityId, body.data.fieldKey);
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error });
    return;
  }
  const { field, relation, direction, relatedEntityId, relatedFieldKey, relatedPageId } = resolved;
  const entityId = params.data.entityId;
  const baseRecordId = body.data.recordId;
  let linkedRecordIds: number[];
  try {
    linkedRecordIds = normalizeSelection(body.data, field.relationConfigJson?.selectionMode === "multiple");
  } catch (error) {
    res.status(400).json({ error: (error as Error).message }); return;
  }
  const linkedRecordId = linkedRecordIds[0] ?? null;

  const perms = await getPermissions(req);
  const roleIds = await getUserRoleIds(req);
  const userId = req.user!.userId;
  const ownAccess = resolveFieldAccess(field, perms, roleIds, entityId);
  // For page-source the related PAGE-field perm governs (resolveRelatedAccess).
  const relatedAccess = resolveRelatedAccess(resolved, perms, roleIds);
  if (ownAccess !== "edit" || !canRecord(perms, entityId, "update") || relatedAccess === "hidden") {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const [baseRecord] = await db
    .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
    .from(entityRecordsTable)
    .where(and(eq(entityRecordsTable.id, baseRecordId), eq(entityRecordsTable.entityId, entityId)));
  if (!baseRecord) {
    res.status(404).json({ error: "Record not found" });
    return;
  }
  const baseScope = effectiveScope(perms, entityId);
  if (
    baseScope.scope === "own" &&
    !(await isRecordOwned(
      entityId,
      { id: baseRecord.id, valuesJson: baseRecord.valuesJson },
      baseScope.scopeFieldKeys,
      userId,
      await loadActiveEntityFields(entityId),
    ))
  ) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  let linkedValues: Record<string, unknown> | null = null;
  const selectedValues = new Map<number, Record<string, unknown>>();
  for (const linkedRecordId of linkedRecordIds) {
    if (!canRecord(perms, relatedEntityId, "view")) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    // Hard boundary: the linked record must pass the viewer's row-hidden-status
    // filter for the related entity too — mirrors the related-candidates
    // exclusion so a direct PUT with a known id cannot link to (and read the
    // value of) a status-hidden record.
    const linkConds: SQL[] = [
      eq(entityRecordsTable.id, linkedRecordId),
      eq(entityRecordsTable.entityId, relatedEntityId),
    ];
    const linkHiddenRowWhere = hiddenRowStatusWhere(
      effectiveStatusVisibility(perms, relatedEntityId).hiddenRowStatusIds,
    );
    if (linkHiddenRowWhere) linkConds.push(linkHiddenRowWhere);
    const [linked] = await db
      .select({ id: entityRecordsTable.id, valuesJson: entityRecordsTable.valuesJson })
      .from(entityRecordsTable)
      .where(and(...linkConds));
    if (!linked) {
      res.status(400).json({ error: "Linked record not found" });
      return;
    }
    const relScope = effectiveScope(perms, relatedEntityId);
    const lv = (linked.valuesJson as Record<string, unknown>) ?? {};
    if (
      relScope.scope === "own" &&
      !(await isRecordOwned(
        relatedEntityId,
        { id: linked.id, valuesJson: linked.valuesJson },
        relScope.scopeFieldKeys,
        userId,
        await loadActiveEntityFields(relatedEntityId),
      ))
    ) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    linkedValues = lv;
    selectedValues.set(linkedRecordId, lv);

    // Dependent (cascading) relation field: enforce that the chosen record matches
    // the base record's current parent value as a hard server boundary (the UI
    // gating/filtering alone is not authoritative). Clearing a link is exempt.
    const depCheck = await checkDependentRelationLink({
      field,
      baseEntityId: entityId,
      baseRecordId,
      baseValues: (baseRecord.valuesJson as Record<string, unknown>) ?? {},
      relatedEntityId,
      linkedRecordId,
      linkedValues: lv,
    });
    if (!depCheck.ok) {
      res.status(400).json({ error: depCheck.error });
      return;
    }
  }

  const replaced = await replaceSingleRelationLink({
    relationId: relation.id,
    entityId,
    baseRecordId,
    direction,
    linkedRecordId,
    linkedRecordIds,
    authorizeReparent: (tx, change) => authorizeDependentReparent(tx, req, change),
    validate: async tx => {
      await validateVisibleSelection(tx, req, relatedEntityId, linkedRecordIds);
      await validateVisibleSelection(tx, req, entityId, [baseRecordId]);
    },
    expectedVersion: body.data.expectedVersion,
    enforceStatusLock: true,
  });
  if (!replaced.ok) {
    res.status(replaced.status).json({
      error: replaced.error,
      ...(replaced.currentVersion != null ? { recordId: baseRecordId, currentVersion: replaced.currentVersion } : {}),
    });
    return;
  }

  if (replaced.changed) {
    await emitLinkChangedEvents({
      entityId,
      baseRecordId,
      relatedEntityId,
      affectedLinkedIds: [...replaced.previousLinkedIds, ...linkedRecordIds],
      actorUserId: userId,
      changedFields: [body.data.fieldKey],
      version: replaced.version,
      versions: replaced.versions,
      log: req.log,
    });
  }

  // For page-source the value is read from the linked record's page_record_values.
  const value = await loadLinkedValue(relatedPageId, relatedFieldKey, linkedRecordId, linkedValues);
  const members = await withRelationMemberStatuses(
    await selectedMembers(linkedRecordIds, relatedPageId, relatedFieldKey, selectedValues),
    relatedEntityId, field.relationConfigJson, perms,
  );
  res.json({ linkedRecordId, linkedRecordIds, members, value: field.relationConfigJson?.selectionMode === "multiple" ? members.length : value, version: replaced.version });
});

export default router;

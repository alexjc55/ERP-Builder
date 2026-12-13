import { and, eq, inArray, or } from "drizzle-orm";
import { db, entityFieldsTable, entityRecordsTable, entityStatusesTable, recordLinksTable, relationsTable } from "@workspace/db";

/**
 * Required documents for entering a status: each requirement is satisfied by
 * at least one typed entry (`typeId`) in any of its multi-file fields — the
 * record's own `files` field or a write-through lookup onto one (e.g. the
 * project's shared files). Only presence counts leave this module, never the
 * linked files themselves.
 */
type Reader = Pick<typeof db, "select">;
export type StatusDocumentRequirement = { typeId: string; fieldKeys: string[]; allowSkip?: boolean };
export type StatusDocumentState = { typeId: string; name: string; allowSkip: boolean; count: number; files: string[] };
const fileName = (v: unknown) => {
  const n = v && typeof v === "object" ? (v as { name?: unknown }).name : undefined;
  return typeof n === "string" && n ? n : "file";
};

export type StatusMissingField = { fieldKey: string; name: string };

export class StatusDocumentsError extends Error {
  constructor(readonly status: number, message: string, readonly missing: StatusDocumentState[] = [],
    readonly missingFields: StatusMissingField[] = []) { super(message); }
}

/** Field types whose value lives in the record values and can be filled by a user. */
const NON_FILLABLE_TYPES = new Set(["relation", "lookup", "formula", "function", "created_at", "latest_activity", "auto_number", "page_ref"]);
const emptyValue = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "")
  || (Array.isArray(v) && v.length === 0);

export async function statusRequiredFieldKeys(statusId: number, reader: Reader = db): Promise<string[]> {
  const [row] = await reader.select({ keys: entityStatusesTable.requiredFieldKeysJson })
    .from(entityStatusesTable).where(eq(entityStatusesTable.id, statusId));
  return Array.isArray(row?.keys) ? row.keys.filter((k): k is string => typeof k === "string") : [];
}

/** Validates admin input: every key is an active, user-fillable field of the entity. */
export async function validateStatusRequiredFields(entityId: number, keys: string[]): Promise<string | null> {
  if (!keys.length) return null;
  const fields = await db.select().from(entityFieldsTable)
    .where(and(eq(entityFieldsTable.entityId, entityId), eq(entityFieldsTable.isActive, true)));
  for (const key of keys) {
    const f = fields.find(x => x.fieldKey === key);
    if (!f) return `Unknown field: ${key}`;
    if (NON_FILLABLE_TYPES.has(f.fieldType)) return `Field ${key} cannot be required for a status`;
  }
  return null;
}

/** Required fields of the status that are empty in the given (final) values. */
export async function missingStatusFields(
  entityId: number, statusId: number, values: Record<string, unknown>, reader: Reader = db,
): Promise<StatusMissingField[]> {
  const keys = await statusRequiredFieldKeys(statusId, reader);
  if (!keys.length) return [];
  const fields = await reader.select().from(entityFieldsTable)
    .where(and(eq(entityFieldsTable.entityId, entityId), inArray(entityFieldsTable.fieldKey, keys), eq(entityFieldsTable.isActive, true)));
  return keys.flatMap(key => {
    const f = fields.find(x => x.fieldKey === key);
    if (!f || NON_FILLABLE_TYPES.has(f.fieldType) || !emptyValue(values[key])) return [];
    return [{ fieldKey: key, name: (f.nameJson as Record<string, string>)?.ru || key }];
  });
}

type FieldRow = typeof entityFieldsTable.$inferSelect;
const docTypes = (f: FieldRow | undefined): { id: string; name: string }[] =>
  ((f?.fileConfigJson as { documentTypes?: { id: string; name: string }[] } | null)?.documentTypes ?? []);

export async function statusDocumentRequirements(statusId: number, reader: Reader = db): Promise<StatusDocumentRequirement[]> {
  const [row] = await reader.select({ req: entityStatusesTable.requiredDocumentsJson })
    .from(entityStatusesTable).where(eq(entityStatusesTable.id, statusId));
  return (row?.req ?? []) as StatusDocumentRequirement[];
}

/** Validates admin input against the entity's fields (files or write-through lookup onto files). */
export async function validateStatusDocumentRequirements(entityId: number, reqs: StatusDocumentRequirement[]): Promise<string | null> {
  if (!reqs.length) return null;
  const fields = await db.select().from(entityFieldsTable)
    .where(and(eq(entityFieldsTable.entityId, entityId), eq(entityFieldsTable.isActive, true)));
  const seen = new Set<string>();
  for (const r of reqs) {
    if (!r.typeId.trim()) return "Document type is required";
    if (seen.has(r.typeId)) return `Duplicate document type: ${r.typeId}`;
    seen.add(r.typeId);
    for (const key of r.fieldKeys) {
      const f = fields.find(x => x.fieldKey === key);
      if (!f) return `Unknown field: ${key}`;
      if (f.fieldType === "files" || f.fieldType === "file") continue;
      const rc = f.relationConfigJson as { relationId?: number; relatedFieldKey?: string; relatedPageId?: number } | null;
      if (f.fieldType !== "lookup" || !rc?.relationId || !rc.relatedFieldKey || rc.relatedPageId) return `Field ${key} must be a file field or a lookup onto multi-file field`;
    }
  }
  return null;
}

/** Counts present documents per requirement for a record with the given (final) values. */
export async function evaluateStatusDocuments(
  entityId: number, recordId: number, values: Record<string, unknown>, reqs: StatusDocumentRequirement[], reader: Reader = db,
): Promise<StatusDocumentState[]> {
  if (!reqs.length) return [];
  const keys = [...new Set(reqs.flatMap(r => r.fieldKeys))];
  const fields = await reader.select().from(entityFieldsTable)
    .where(and(eq(entityFieldsTable.entityId, entityId), inArray(entityFieldsTable.fieldKey, keys), eq(entityFieldsTable.isActive, true)));
  // fieldKey -> { entries, source field (for type names) }
  const sources = new Map<string, { entries: unknown[]; field: FieldRow | undefined }>();
  const singles = new Map<string, { present: boolean; name: string; file: string }>();
  for (const f of fields) {
    if (f.fieldType === "file") {
      const v = values[f.fieldKey];
      singles.set(f.fieldKey, { present: !!v && typeof v === "object", file: fileName(v),
        name: (f.nameJson as Record<string, string>)?.ru ?? f.fieldKey });
      continue;
    }
    if (f.fieldType === "files") {
      const v = values[f.fieldKey];
      sources.set(f.fieldKey, { entries: Array.isArray(v) ? v : [], field: f });
      continue;
    }
    const rc = f.relationConfigJson as { relationId?: number; relatedFieldKey?: string } | null;
    if (f.fieldType !== "lookup" || !rc?.relationId || !rc.relatedFieldKey) continue;
    const [rel] = await reader.select().from(relationsTable).where(eq(relationsTable.id, rc.relationId));
    if (!rel) continue;
    const links = await reader.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId, rel.id),
      or(eq(recordLinksTable.sourceRecordId, recordId), eq(recordLinksTable.targetRecordId, recordId))));
    const linkedIds = links.map(l => (rel.sourceEntityId === entityId && l.sourceRecordId === recordId) ? l.targetRecordId : l.sourceRecordId)
      .filter(id => id !== recordId);
    const otherEntityId = rel.sourceEntityId === entityId ? rel.targetEntityId : rel.sourceEntityId;
    const [srcField] = await reader.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.entityId, otherEntityId),
      eq(entityFieldsTable.fieldKey, rc.relatedFieldKey)));
    const linked = linkedIds.length ? await reader.select({ v: entityRecordsTable.valuesJson }).from(entityRecordsTable)
      .where(inArray(entityRecordsTable.id, linkedIds)) : [];
    const entries = linked.flatMap(r => {
      const v = (r.v as Record<string, unknown>)[rc.relatedFieldKey!];
      return Array.isArray(v) ? v : [];
    });
    sources.set(f.fieldKey, { entries, field: srcField?.fieldType === "files" ? srcField : undefined });
  }
  return reqs.map(r => {
    let count = 0;
    let name = "";
    const files: string[] = [];
    for (const key of r.fieldKeys) {
      const single = singles.get(key);
      // A single file field satisfies a requirement by being filled (typeId is only a label key there).
      if (single) { if (single.present) { count += 1; files.push(single.file); } name ||= single.name; continue; }
      const s = sources.get(key);
      if (!s) continue;
      const hits = s.entries.filter(e => !!e && typeof e === "object" && (e as { typeId?: unknown }).typeId === r.typeId
        && !!(e as { file?: unknown }).file);
      count += hits.length;
      files.push(...hits.map(e => fileName((e as { file: unknown }).file)));
      name ||= docTypes(s.field).find(t => t.id === r.typeId)?.name ?? "";
    }
    return { typeId: r.typeId, name: name || r.typeId, allowSkip: r.allowSkip === true, count, files };
  });
}

/**
 * Enforces a status's required documents. Missing ones may be skipped only
 * when the status allows it and the caller explicitly asked to skip them.
 * Returns the skipped types (for the history entry).
 */
export async function assertStatusDocuments(
  entityId: number, recordId: number, statusId: number, values: Record<string, unknown>, skip: string[] = [], reader: Reader = db,
): Promise<StatusDocumentState[]> {
  const missingFields = await missingStatusFields(entityId, statusId, values, reader);
  if (missingFields.length) {
    throw new StatusDocumentsError(422, `Заполните поля: ${missingFields.map(f => f.name).join(", ")}`, [], missingFields);
  }
  const reqs = await statusDocumentRequirements(statusId, reader);
  if (!reqs.length) return [];
  const states = await evaluateStatusDocuments(entityId, recordId, values, reqs, reader);
  const missing = states.filter(s => s.count === 0);
  const blocking = missing.filter(s => !(s.allowSkip && skip.includes(s.typeId)));
  if (blocking.length) {
    throw new StatusDocumentsError(422, `Нужны документы: ${blocking.map(s => s.name).join(", ")}`, missing);
  }
  return missing;
}

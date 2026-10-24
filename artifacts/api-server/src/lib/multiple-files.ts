import type { FileFieldConfig } from "@workspace/db";
import { isDeepStrictEqual } from "node:util";

type SingleValidator = (field: { fieldKey: string; fileConfigJson?: unknown }, raw: unknown, enabled: boolean, previous?: unknown) => Record<string, unknown> | string;

export function multipleFilesConfigError(fieldType: string, config: unknown): string | null {
  if (fieldType !== "files") return null;
  const types = (config as FileFieldConfig | null)?.documentTypes;
  if (!Array.isArray(types) || !types.length || types.length > 100) return "Configure 1–100 document types";
  if (new Set(types.map(t => t.id)).size !== types.length || types.some(t => !t.id.trim() || !t.name.trim()))
    return "Document types need unique IDs and non-empty names";
  return null;
}

/** Only known file slots count as references; arbitrary nested JSON never grants access. */
export function multipleFileReferences(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [value];
  return value.flatMap(entry => entry && typeof entry === "object" && !Array.isArray(entry)
    ? [entry.file, ...(Array.isArray(entry.versions) ? entry.versions : [])] : []);
}

export function validateMultipleFiles(
  field: { fieldKey: string; fileConfigJson?: unknown; isRequired?: boolean }, raw: unknown,
  enabled: boolean, previous: unknown, validate: SingleValidator,
): unknown[] | string {
  const fail = (reason: string) => `Field "${field.fieldKey}": ${reason}`;
  if (!Array.isArray(raw) || raw.length > 200) return fail("expected at most 200 documents");
  if (field.isRequired && !raw.length) return fail("at least one document is required");
  const types = (field.fileConfigJson as FileFieldConfig | undefined)?.documentTypes ?? [];
  const oldEntries = Array.isArray(previous) ? previous : [];
  const ids = new Set<string>();
  const result: unknown[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return fail("invalid document");
    if (typeof entry.id !== "string" || !entry.id || entry.id.length > 100 || ids.has(entry.id)) return fail("invalid or duplicate document id");
    ids.add(entry.id);
    const old = oldEntries.find(e => e?.id === entry.id);
    const type = types.find(t => t.id === entry.typeId);
    // Removed types retain existing documents, but cannot accept new mutations.
    if (!type) {
      if (old && isDeepStrictEqual(old, entry)) { result.push(old); continue; }
      return fail("select a configured document type");
    }
    if (!Array.isArray(entry.tags) || entry.tags.length > 20 || entry.tags.some((t: unknown) => typeof t !== "string" || !t.trim() || t.length > 60))
      return fail("invalid document tags");
    if (!Array.isArray(entry.versions) || entry.versions.length > 100) return fail("invalid revision history");
    const config = { fieldKey: field.fieldKey, fileConfigJson: type };
    const oldFiles = old ? multipleFileReferences([old]) : [];
    if (old && oldFiles.some(v => ![entry.file, ...entry.versions].some(next => isDeepStrictEqual(v, next))))
      return fail("existing revisions must be retained; remove the entire document to delete it");
    const cleaned = [];
    for (const value of [entry.file, ...entry.versions]) {
      const unchanged = oldFiles.find(v => isDeepStrictEqual(v, value));
      // Settings changes must not invalidate already stored historical files.
      const file = unchanged ?? validate(config, value, enabled, undefined);
      if (typeof file === "string") return file;
      cleaned.push(file);
    }
    result.push({ id: entry.id, typeId: type.id, tags: [...new Set(entry.tags.map((t: string) => t.trim()))],
      file: cleaned[0], versions: cleaned.slice(1) });
  }
  return result;
}

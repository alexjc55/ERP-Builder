/**
 * Pure helpers for the `files` field type ("Множественные файлы").
 *
 * Config: fileConfigJson.documentTypes = [{ id, name, allowedSources?, driveFolderId?,
 *   localFolderId?, nameTemplateJson? }] — every document type carries exactly the
 *   same destination settings as a single `file` field.
 * Value: [{ id, typeId, tags, file, versions }] where `file` is a single FileValue and
 *   `versions` holds previous revisions (oldest first). Replacing a file appends the
 *   old current file to `versions`; nothing is ever relocated or renamed afterwards.
 *
 * Kept free of app imports so it runs under `node --experimental-strip-types`.
 */

export type MultiFileSource = "server" | "gdrive" | "link";

export type FileDocumentType = {
  id: string;
  name: string;
  allowedSources?: MultiFileSource[];
  driveFolderId?: string;
  localFolderId?: number | null;
  nameTemplateJson?: unknown[];
};

/** Structural FileValue (mirrors lib/storage FileValue). */
export type AnyFileValue = Record<string, unknown> & { kind?: string; name?: string };

export type FileEntry<F = AnyFileValue> = {
  id: string;
  typeId: string;
  tags: string[];
  file: F;
  versions: F[];
};

export function isAnyFileValue(value: unknown): value is AnyFileValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const o = value as Record<string, unknown>;
  if (o.kind === "link") return typeof o.url === "string";
  if (o.kind === "gdrive") return typeof o.fileId === "string" && typeof o.name === "string";
  return typeof o.path === "string" && typeof o.name === "string";
}

export function newStableId(prefix = "f"): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `${prefix}_${c.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Nested values never carry pendingRename: the single-file rename endpoint
 *  addresses a top-level field value only, so names are resolved at upload. */
export function stripPendingRename<F>(file: F): F {
  if (file && typeof file === "object" && "pendingRename" in (file as object)) {
    const { pendingRename: _drop, ...rest } = file as Record<string, unknown>;
    return rest as F;
  }
  return file;
}

export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  for (const t of tags) {
    if (typeof t !== "string") continue;
    const v = t.trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/** Tolerant read of a stored `files` value. Invalid entries are dropped from the
 *  view only (never rewritten unless the user edits the field). */
export function normalizeFileEntries(value: unknown): FileEntry[] {
  if (!Array.isArray(value)) return [];
  const out: FileEntry[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== "string" || !isAnyFileValue(o.file)) continue;
    out.push({
      id: o.id,
      typeId: typeof o.typeId === "string" ? o.typeId : "",
      tags: normalizeTags(o.tags),
      file: o.file,
      versions: Array.isArray(o.versions) ? o.versions.filter(isAnyFileValue) : [],
    });
  }
  return out;
}

export function normalizeDocumentTypes(config: unknown): FileDocumentType[] {
  const list = (config as { documentTypes?: unknown } | null | undefined)?.documentTypes;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (d): d is FileDocumentType =>
      !!d && typeof d === "object" && typeof (d as FileDocumentType).id === "string" && typeof (d as FileDocumentType).name === "string",
  );
}

export function typeSources(type: FileDocumentType | undefined): MultiFileSource[] {
  const s = type?.allowedSources;
  return Array.isArray(s) && s.length > 0 ? s : ["server"];
}

export function addFileEntry<F>(entries: FileEntry<F>[], typeId: string, file: F, id = newStableId()): FileEntry<F>[] {
  return [...entries, { id, typeId, tags: [], file: stripPendingRename(file), versions: [] }];
}

/** Add a revision: the old current file is appended to `versions` (history kept). */
export function replaceEntryFile<F>(entries: FileEntry<F>[], entryId: string, file: F): FileEntry<F>[] {
  return entries.map((e) =>
    e.id === entryId ? { ...e, file: stripPendingRename(file), versions: [...e.versions, e.file] } : e,
  );
}

/** Edit current file metadata (e.g. display name) without creating a revision. */
export function patchEntryFile<F>(entries: FileEntry<F>[], entryId: string, file: F): FileEntry<F>[] {
  return entries.map((e) => (e.id === entryId ? { ...e, file: stripPendingRename(file) } : e));
}

export function removeFileEntry<F>(entries: FileEntry<F>[], entryId: string): FileEntry<F>[] {
  return entries.filter((e) => e.id !== entryId);
}

/** Type/tag edits are metadata only — the file object is never touched. */
export function setEntryTags<F>(entries: FileEntry<F>[], entryId: string, tags: string[]): FileEntry<F>[] {
  return entries.map((e) => (e.id === entryId ? { ...e, tags: normalizeTags(tags) } : e));
}

export function setEntryType<F>(entries: FileEntry<F>[], entryId: string, typeId: string): FileEntry<F>[] {
  return entries.map((e) => (e.id === entryId ? { ...e, typeId } : e));
}

/** Drop empty names / duplicate ids, and settings for disabled sources. */
export function cleanDocumentTypes(types: FileDocumentType[]): FileDocumentType[] {
  const seen = new Set<string>();
  const out: FileDocumentType[] = [];
  for (const t of types) {
    const name = t.name.trim();
    if (!name || seen.has(t.id)) continue;
    seen.add(t.id);
    const sources = typeSources(t);
    const tpl = Array.isArray(t.nameTemplateJson) ? t.nameTemplateJson : [];
    out.push({
      id: t.id,
      name,
      allowedSources: sources,
      ...(sources.includes("gdrive") && t.driveFolderId ? { driveFolderId: t.driveFolderId } : {}),
      ...(sources.includes("server") && t.localFolderId != null ? { localFolderId: t.localFolderId } : {}),
      ...(sources.includes("gdrive") && tpl.length > 0 ? { nameTemplateJson: tpl } : {}),
    });
  }
  return out;
}

/** Metadata check (never by field name). Typed loosely until codegen adds "files". */
export function isFilesField(field: { fieldType?: unknown } | null | undefined): boolean {
  return (field?.fieldType as string | undefined) === "files";
}

/** Make an older version current. Nothing is lost: the current file joins the
 *  history and the promoted one leaves it, so every file stays referenced. */
export function promoteEntryVersion<F>(entries: FileEntry<F>[], entryId: string, versionIndex: number): FileEntry<F>[] {
  return entries.map((e) => {
    if (e.id !== entryId || versionIndex < 0 || versionIndex >= e.versions.length) return e;
    const promoted = e.versions[versionIndex];
    const rest = e.versions.filter((_, i) => i !== versionIndex);
    return { ...e, file: promoted, versions: [...rest, e.file] };
  });
}

/** Entries whose stored type is no longer configured must be re-typed first. */
export function entryTypeKnown(types: { id: string }[], typeId: string): boolean {
  return types.some((d) => d.id === typeId);
}

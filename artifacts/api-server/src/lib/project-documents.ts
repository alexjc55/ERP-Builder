import type { Request } from "express";
import { and, eq, or, sql } from "drizzle-orm";
import { db, entityRecordsTable, entityFieldsTable, relationsTable, recordLinksTable,
  projectDocumentPoliciesTable as policies, projectDocumentsTable as documents,
  projectDocumentRevisionsTable as revisions } from "@workspace/db";
import { activityAccess, ActivityError, type ActivityReader } from "./activity-access";
import { effectiveRecordPerm, getUserRoleIds, resolveFieldAccess } from "../middlewares/permissions";

export const docFail = (status: number, message: string): never => { throw new ActivityError(status, message); };
export function documentOwnerId(recordId: number, isProject: boolean, shared: boolean) {
  if (isProject && !shared) return docFail(422, "Project documents must explicitly use shared scope");
  return shared ? null : recordId;
}
export async function documentContext(req: Request, recordId: number, reader: ActivityReader = db) {
  const [record] = await reader.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId));
  if (!record) return docFail(404, "Record not available");
  const access = await activityAccess(req, record.entityId, recordId, undefined, reader);
  if (!access) return docFail(403, "Record not available");
  const [policy] = await reader.select().from(policies).where(eq(policies.entityId, record.entityId));
  if (!policy) return null;
  let projectId = recordId;
  if (policy.projectRelationFieldKey) {
    const field = access.fields.find(f => f.fieldKey === policy.projectRelationFieldKey && f.fieldType === "relation");
    const rp = await effectiveRecordPerm(req, access.perms, record.entityId, access.pageId ?? undefined, reader);
    if (!field || resolveFieldAccess(field, access.perms, await getUserRoleIds(req), record.entityId, rp, access.pageId ?? undefined) === "hidden")
      return docFail(403, "Project relation is unavailable");
    const [relation] = await reader.select().from(relationsTable).where(eq(relationsTable.id, field.relationConfigJson?.relationId ?? -1));
    if (!relation) return docFail(422, "Project relation is not configured");
    const source = relation.sourceEntityId === record.entityId;
    if ((source ? relation.targetEntityId : relation.sourceEntityId) !== policy.projectEntityId)
      return docFail(422, "Project relation configuration changed");
    const links = await reader.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId, relation.id),
      eq(source ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId, recordId)));
    if (links.length !== 1) return docFail(422, "Select exactly one project before working with documents");
    projectId = source ? links[0].targetRecordId : links[0].sourceRecordId;
  } else if (record.entityId !== policy.projectEntityId) return docFail(422, "Invalid project policy");
  const project = await activityAccess(req, policy.projectEntityId, projectId, undefined, reader);
  if (!project) return docFail(403, "Project is unavailable");
  return { access, project, projectId, isProject: projectId === recordId };
}

export async function documentAccess(req: Request, doc: typeof documents.$inferSelect, reader: ActivityReader = db) {
  const [project] = await reader.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, doc.projectId));
  if (!project) return null;
  const p = await activityAccess(req, project.entityId, project.id, undefined, reader);
  if (!p) return null;
  if (!doc.ownerId) return { canWrite: p.canWrite };
  // Re-evaluate the current project link; reassignment cannot expose old files.
  try {
    const owner = await documentContext(req, doc.ownerId, reader);
    if (!owner || owner.projectId !== doc.projectId) return null;
    return { canWrite: owner.access.canWrite };
  } catch (err) {
    if (err instanceof ActivityError) return null;
    throw err;
  }
}

export async function documentDto(req: Request, doc: typeof documents.$inferSelect, reader: ActivityReader = db) {
  const access = await documentAccess(req, doc, reader);
  if (!access) return null;
  const versions = await reader.select().from(revisions).where(eq(revisions.documentId, doc.id)).orderBy(revisions.id);
  return { ...doc, canWrite: access.canWrite, revisions: versions };
}

export async function listProjectDocuments(req: Request, recordId: number, reader: ActivityReader = db): Promise<{
  enabled: boolean; projectId: number | null; canWrite: boolean; canShare: boolean;
  documents: NonNullable<Awaited<ReturnType<typeof documentDto>>>[];
}> {
  const ctx = await documentContext(req, recordId, reader);
  if (!ctx) return { enabled: false, projectId: null, canWrite: false, canShare: false, documents: [] };
  const rows = await reader.select().from(documents).where(and(eq(documents.projectId, ctx.projectId),
    ctx.isProject ? undefined : or(sql`${documents.ownerId} IS NULL`, eq(documents.ownerId, recordId))));
  const result = [];
  for (const row of rows) {
    const dto = await documentDto(req, row, reader);
    if (dto) result.push(dto);
  }
  return { enabled: true, projectId: ctx.projectId, canWrite: !ctx.isProject && ctx.access.canWrite,
    canShare: ctx.project.canWrite, documents: result };
}

export async function canReadProjectDocumentFile(req: Request, path: string, name?: string) {
  const rows = await db.select({ doc: documents, file: revisions.file }).from(revisions).innerJoin(documents, eq(documents.id, revisions.documentId))
    .where(sql`${revisions.file}->>'path' = ${path}`);
  for (const { doc, file } of rows) {
    if (name !== undefined && (file as {name?: string})?.name !== name) continue;
    if (await documentAccess(req, doc)) return true;
  }
  return false;
}

/** Explicit document selection only. Never choose the first file matching a tag. */
export async function selectedProjectFiles(req: Request, recordId: number, selections: Record<string, number> | undefined, reader: ActivityReader) {
  if (!selections || !Object.keys(selections).length) return {};
  if (Object.keys(selections).length > 30) return docFail(422, "Too many document selections");
  const library = await listProjectDocuments(req, recordId, reader);
  const values: Record<string, unknown> = {};
  for (const [key, id] of Object.entries(selections)) {
    if (["__proto__", "prototype", "constructor"].includes(key)) return docFail(422, "Invalid destination field");
    const doc = library.documents.find(d => d.currentRevisionId === id && !d.archived);
    const revision = doc?.revisions.find(r => r.id === doc.currentRevisionId);
    if (!revision) return docFail(409, "Selected revision is unavailable or no longer current; refresh document selection");
    values[key] = revision.file;
  }
  return values;
}

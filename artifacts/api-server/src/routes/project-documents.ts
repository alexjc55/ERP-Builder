import express, { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db, entityRecordsTable, entityFieldsTable, entitiesTable, relationsTable, auditLogTable,
  projectDocumentPoliciesTable as policies, projectDocumentsTable as documents,
  projectDocumentRevisionsTable as revisions } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";
import { requireAdmin } from "../middlewares/permissions";
import { ActivityError } from "../lib/activity-access";
import { documentAccess, documentContext, documentDto, documentOwnerId, docFail, listProjectDocuments } from "../lib/project-documents";
import { saveLocalFile, deleteLocalFile } from "../lib/localStorage";

const router = Router();
const text = z.string().trim().min(1).max(200);
const tags = z.array(z.string().trim().min(1).max(60)).max(20);
const input = z.object({ title: text, type: text.max(80), tags, shared: z.boolean() }).strict();
const update = z.object({ expectedVersion: z.number().int().positive(), title: text.optional(), type: text.max(80).optional(),
  tags: tags.optional(), currentRevisionId: z.number().int().positive().optional(), archived: z.boolean().optional() }).strict();
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof ActivityError) { res.status(err.status).json({ error: err.message }); return; }
    if (err instanceof z.ZodError) { res.status(400).json({ error: "Invalid document data" }); return; }
    next(err);
  }
};
const idOf = (req: Request) => z.coerce.number().int().positive().parse(req.params.id);
async function audit(tx: any, req: Request, doc: typeof documents.$inferSelect, action: string) {
  await tx.insert(auditLogTable).values({ recordId: doc.ownerId ?? doc.projectId, userId: req.user!.userId,
    fieldKey: "__project_document__", oldValue: null, newValue: { documentId: doc.id, action, version: doc.version } });
}
export async function editProjectDocument(req: Request, id: number, version: number, fn: (tx: any, doc: typeof documents.$inferSelect) => Promise<Record<string, unknown>>) {
  return db.transaction(async tx => {
    const [doc] = await tx.select().from(documents).where(eq(documents.id, id)).for("update");
    if (!doc) return docFail(404, "Document not found");
    const access = await documentAccess(req, doc, tx);
    if (!access?.canWrite) return docFail(403, "Document editing is not permitted");
    if (doc.version !== version) return docFail(409, "Document changed; refresh before saving");
    const changes = await fn(tx, doc);
    const [saved] = await tx.update(documents).set({ ...changes, version: doc.version + 1 }).where(eq(documents.id, id)).returning();
    await audit(tx, req, saved, "updated");
    return documentDto(req, saved, tx);
  });
}
const edit = editProjectDocument;
router.get("/entities/:entityId/project-documents-policy", requireAuth, wrap(async (req, res) => {
  const [policy] = await db.select().from(policies).where(eq(policies.entityId, Number(req.params.entityId)));
  res.json(policy ?? { projectEntityId: null, projectRelationFieldKey: null });
}));
router.put("/entities/:entityId/project-documents-policy", requireAuth, requireAdmin("entities"), wrap(async (req, res) => {
  const entityId = z.coerce.number().int().positive().parse(req.params.entityId);
  const body = z.object({ projectEntityId: z.number().int().positive().nullable(), projectRelationFieldKey: z.string().min(1).nullable() }).strict().parse(req.body);
  await db.transaction(async tx => {
    await tx.select().from(entitiesTable).where(eq(entitiesTable.id, entityId)).for("update");
    if (body.projectEntityId == null) { await tx.delete(policies).where(eq(policies.entityId, entityId)); return; }
    const [project] = await tx.select().from(entitiesTable).where(and(eq(entitiesTable.id, body.projectEntityId), eq(entitiesTable.isActive, true)));
    if (!project) return docFail(422, "Project entity unavailable");
    if (entityId === body.projectEntityId) {
      if (body.projectRelationFieldKey) return docFail(422, "A project does not reference itself");
    } else {
      const [field] = await tx.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.entityId, entityId),
        eq(entityFieldsTable.fieldKey, body.projectRelationFieldKey ?? ""), eq(entityFieldsTable.fieldType, "relation"), eq(entityFieldsTable.isActive, true)));
      const [relation] = await tx.select().from(relationsTable).where(eq(relationsTable.id, field?.relationConfigJson?.relationId ?? -1));
      if (!relation || ![relation.sourceEntityId, relation.targetEntityId].includes(entityId) ||
          ![relation.sourceEntityId, relation.targetEntityId].includes(project.id)) return docFail(422, "Select a relation to the project");
    }
    await tx.insert(policies).values({ entityId, ...body, projectEntityId: project.id }).onConflictDoUpdate({
      target: policies.entityId, set: { ...body, projectEntityId: project.id } });
  });
  res.json(body);
}));
router.get("/records/:id/project-documents", requireAuth, wrap(async (req, res) => {
  res.json(await listProjectDocuments(req, idOf(req)));
}));
router.post("/records/:id/project-documents", requireAuth, wrap(async (req, res) => {
  const body = input.parse(req.body), recordId = idOf(req);
  const saved = await db.transaction(async tx => {
    await tx.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId)).for("update");
    const ctx = await documentContext(req, recordId, tx);
    if (!ctx || !(body.shared ? ctx.project.canWrite : ctx.access.canWrite)) return docFail(403, "Document creation is not permitted");
    const ownerId = documentOwnerId(recordId, ctx.isProject, body.shared);
    const [doc] = await tx.insert(documents).values({ projectId: ctx.projectId, ownerId,
      title: body.title, type: body.type, tags: [...new Set(body.tags)] }).returning();
    await audit(tx, req, doc, "created");
    return documentDto(req, doc, tx);
  });
  res.status(201).json(saved);
}));
router.put("/project-documents/:id", requireAuth, wrap(async (req, res) => {
  const { expectedVersion, ...changes } = update.parse(req.body);
  res.json(await edit(req, idOf(req), expectedVersion, async (tx, doc) => {
    if (changes.currentRevisionId) {
      const [rev] = await tx.select().from(revisions).where(and(eq(revisions.id, changes.currentRevisionId), eq(revisions.documentId, doc.id)));
      if (!rev) return docFail(422, "Revision does not belong to this document");
    }
    return changes;
  }));
}));
router.post("/project-documents/:id/revisions", requireAuth, wrap(async (req, res) => {
  const body = z.object({ expectedVersion: z.number().int().positive(), url: z.string().url().max(2000) }).strict().parse(req.body);
  const url = new URL(body.url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return docFail(400, "Use an HTTP or HTTPS link without credentials");
  res.json(await edit(req, idOf(req), body.expectedVersion, async (tx, doc) => {
    if (doc.archived) return docFail(409, "Restore document before adding a revision");
    const [revision] = await tx.insert(revisions).values({ documentId: doc.id, file: { kind: "link", url: body.url, name: doc.title } }).returning();
    return { currentRevisionId: revision.id };
  }));
}));
router.post("/project-documents/:id/upload", requireAuth, express.raw({ type: "application/octet-stream", limit: "25mb" }), wrap(async (req, res) => {
  const id = idOf(req), version = z.coerce.number().int().positive().parse(req.query.expectedVersion);
  const name = text.parse(decodeURIComponent(String(req.headers["x-file-name"] ?? "")));
  if (!Buffer.isBuffer(req.body) || !req.body.length) return docFail(400, "File is empty");
  // Permission is checked before disk I/O and again under the document lock.
  const [doc] = await db.select().from(documents).where(eq(documents.id, id));
  if (!doc || !(await documentAccess(req, doc))?.canWrite) return docFail(403, "Upload is not permitted");
  const file = await saveLocalFile("files/project-documents", name, "application/octet-stream", req.body);
  try {
    res.json(await edit(req, id, version, async (tx, current) => {
      if (current.archived) return docFail(409, "Restore document before adding a revision");
      const [revision] = await tx.insert(revisions).values({ documentId: id, file: { kind: "server", ...file } }).returning();
      return { currentRevisionId: revision.id };
    }));
  } catch (err) { await deleteLocalFile(file.path).catch(() => undefined); throw err; }
}));
export default router;

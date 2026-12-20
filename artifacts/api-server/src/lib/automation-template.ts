import { db, documentTemplatesTable as templates, documentTemplateRevisionsTable as revisions } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";

/** Saved revision IDs identify the template for compatibility with existing actions.
 * Resolve once per action in one snapshot. Manual downloads retain the explicitly
 * authorized revision; the renderer and run history always use a concrete ID. */
export async function automationTemplateRevision(
  entityId: number, savedRevisionId: number, reader: Pick<typeof db, "select"> = db,
): Promise<number> {
  const template = reader.select({ id: revisions.templateId }).from(revisions)
    .where(and(eq(revisions.id, savedRevisionId), eq(revisions.state, "published")));
  const [latest] = await reader.select({ id: revisions.id }).from(revisions)
    .innerJoin(templates, eq(templates.id, revisions.templateId))
    .where(and(eq(templates.id, template), eq(templates.entityId, entityId),
      eq(templates.isArchived, false), eq(revisions.state, "published")))
    .orderBy(desc(revisions.revision)).limit(1);
  if (!latest) throw new Error("Published document revision not found");
  return latest.id;
}

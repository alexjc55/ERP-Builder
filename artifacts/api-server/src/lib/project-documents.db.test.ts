import { canReadObjectPath } from "../routes/storage";
import { sealFileLocator, openFileLocator } from "./internal-file-link";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, entitiesTable, entityFieldsTable, entityRecordsTable, rolesTable, usersTable, relationsTable,
  recordLinksTable, projectDocumentPoliciesTable as policies, projectDocumentsTable as documents,
  projectDocumentRevisionsTable as revisions, NO_ACCESS_PERMS } from "@workspace/db";
import { listProjectDocuments, selectedProjectFiles, documentAccess, canReadProjectDocumentFile, documentOwnerId } from "./project-documents";
import { editProjectDocument } from "../routes/project-documents";

test("project documents: scope, permissions, exact revisions, snapshots, optimistic writes", async () => {
  assert.equal(process.env.REPLIT_ENVIRONMENT, "development");
  assert.equal(process.env.NODE_ENV, "test");
  const schema = `documents_test_${randomBytes(6).toString("hex")}`;
  const bootstrap = await pool.connect();
  try {
    await bootstrap.query(`CREATE SCHEMA "${schema}"`);
    const tables = await bootstrap.query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
    for (const { tablename } of tables.rows) {
      const name = tablename.replaceAll('"', '""');
      await bootstrap.query(`CREATE TABLE "${schema}"."${name}" (LIKE public."${name}" INCLUDING ALL)`);
    }
    // LIKE copies serial defaults; replace them to avoid advancing production-copy sequences.
    const serials = await bootstrap.query(`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=$1 AND column_default LIKE 'nextval(%'`, [schema]);
    let n = 0;
    for (const { table_name, column_name } of serials.rows) {
      const seq = `fixture_seq_${n++}`;
      await bootstrap.query(`CREATE SEQUENCE "${schema}"."${seq}"`);
      await bootstrap.query(`ALTER TABLE "${schema}"."${table_name.replaceAll('"','""')}" ALTER COLUMN "${column_name.replaceAll('"','""')}" SET DEFAULT nextval('"${schema}"."${seq}"')`);
    }
    pool.options.options = `-c search_path=${schema}`;
    const [role] = await db.insert(rolesTable).values({ nameJson: {}, permissionsJson: { ...NO_ACCESS_PERMS, superAdmin: true } }).returning();
    const [user] = await db.insert(usersTable).values({ email: "docs@example.test", firstName: "Test", lastName: "", roleId: role.id }).returning();
    const req = { user: { userId: user.id, roleId: role.id } } as any;
    assert.throws(() => documentOwnerId(1, true, false), /explicitly use shared scope/);
    assert.equal(documentOwnerId(1, true, true), null);
    assert.equal(documentOwnerId(2, false, false), 2);
    const [projectEntity, offerEntity] = await db.insert(entitiesTable).values(["projects", "offers"].map(entityKey => ({ entityKey, nameJson: {} }))).returning();
    const [relation] = await db.insert(relationsTable).values({ sourceEntityId: offerEntity.id, targetEntityId: projectEntity.id,
      relationKey: "project", relationType: "many_to_one" }).returning();
    await db.insert(entityFieldsTable).values({ entityId: offerEntity.id, fieldKey: "project", nameJson: {}, fieldType: "relation",
      relationConfigJson: { relationId: relation.id } });
    await db.insert(policies).values([
      { entityId: projectEntity.id, projectEntityId: projectEntity.id },
      { entityId: offerEntity.id, projectEntityId: projectEntity.id, projectRelationFieldKey: "project" },
    ]);
    const [project, otherProject, offer, sibling] = await db.insert(entityRecordsTable).values([
      { entityId: projectEntity.id }, { entityId: projectEntity.id }, { entityId: offerEntity.id }, { entityId: offerEntity.id },
    ]).returning();
    await db.insert(recordLinksTable).values([offer,sibling].map(r => ({ relationId: relation.id, relationType: "many_to_one", sourceRecordId: r.id, targetRecordId: project.id })));
    const [shared, own, other] = await db.insert(documents).values([
      { projectId: project.id, title: "Shared", type: "Plan" },
      { projectId: project.id, ownerId: offer.id, title: "Offer", type: "Quote" },
      { projectId: project.id, ownerId: sibling.id, title: "Other", type: "Drawing" },
    ]).returning();
    const [old, current] = await db.insert(revisions).values([
      { documentId: shared.id, file: { kind: "server", path: "/local/test-old.pdf", name: "old.pdf" } },
      { documentId: shared.id, file: { kind: "link", url: "https://example.com/current.pdf" } },
    ]).returning();
    await db.update(documents).set({ currentRevisionId: current.id }).where(eq(documents.id, shared.id));
    assert.deepEqual((await listProjectDocuments(req, offer.id)).documents.map(d => d.id), [shared.id,own.id]);
    assert.equal((await listProjectDocuments(req, project.id)).documents.length, 3);
    assert.deepEqual((await listProjectDocuments(req, otherProject.id)).documents, []);
    assert.equal(await canReadProjectDocumentFile(req, "/local/test-old.pdf"), true);
    assert.deepEqual(await selectedProjectFiles(req, offer.id, { drawing: current.id }, db), { drawing: current.file });
    await assert.rejects(selectedProjectFiles(req, offer.id, { drawing: old.id }, db), /no longer current/);
    await assert.rejects(selectedProjectFiles(req, otherProject.id, { drawing: current.id }, db), /unavailable/);
    const contenders = await Promise.allSettled(["A", "B"].map(title => editProjectDocument(req, shared.id, 1, async () => ({ title }))));
    assert.equal(contenders.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(contenders.filter(r => r.status === "rejected").length, 1);
    const [deniedRole] = await db.insert(rolesTable).values({ nameJson: {}, permissionsJson: NO_ACCESS_PERMS }).returning();
    const [deniedUser] = await db.insert(usersTable).values({ email: "denied@example.test", firstName: "Test", lastName: "", roleId: deniedRole.id }).returning();
    const denied = { user: { userId: deniedUser.id, roleId: deniedRole.id } } as any;
    await assert.rejects(listProjectDocuments(denied, project.id), /not available/);
    assert.equal(await canReadProjectDocumentFile(denied, "/local/test-old.pdf"), false);
    const locator = { path: "/local/files/test/вложение.pdf", name: "הצעה.pdf" };
    await db.insert(entityFieldsTable).values({entityId: offerEntity.id, fieldKey: "files", nameJson: {}, fieldType: "files"});
    await db.update(entityRecordsTable).set({valuesJson: {files:[{file:{path:"/local/current"}, versions:[locator]}]}}).where(eq(entityRecordsTable.id, offer.id));
    assert.equal(await canReadObjectPath(req, "/local/test-old.pdf", "old.pdf"), true);
    assert.equal(await canReadObjectPath(req, locator.path, "wrong.pdf"), false);
    const code = sealFileLocator(locator);
    assert.match(code, /^[a-zA-Z0-9_-]+$/);
    assert.notEqual(code, sealFileLocator(locator));
    assert.equal(openFileLocator(code.slice(1)), null);
    assert.deepEqual(openFileLocator(code), locator);
    assert.equal(await canReadObjectPath(req, locator.path, locator.name), true);
    assert.equal(await canReadObjectPath(denied, locator.path, locator.name), false);
    await db.update(entityRecordsTable).set({valuesJson:{}}).where(eq(entityRecordsTable.id, offer.id));
    assert.equal(await canReadObjectPath(req, locator.path, locator.name), false);
    assert.equal((await listProjectDocuments({ user: { ...req.user, guest: true } } as any, project.id)).canWrite, false);
    await db.update(recordLinksTable).set({ targetRecordId: otherProject.id }).where(eq(recordLinksTable.sourceRecordId, offer.id));
    assert.equal(await documentAccess(req, own), null);
    assert.equal((await listProjectDocuments(req, project.id)).documents.length, 2);
    await db.delete(policies).where(eq(policies.entityId, offerEntity.id));
    assert.equal((await listProjectDocuments(req, offer.id)).enabled, false);
  } finally {
    await bootstrap.query(`DROP SCHEMA "${schema}" CASCADE`);
    bootstrap.release();
    await pool.end();
  }
});

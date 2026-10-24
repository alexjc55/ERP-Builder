import assert from "node:assert/strict";
import JSZip from "jszip";
import { db, pool, entitiesTable, entityFieldsTable, entityRecordsTable, rolesTable, usersTable, documentTemplatesTable, documentTemplateRevisionsTable, localFoldersTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";
import { transferContext, performTransfer } from "../lib/record-transfers";
import { readLocalFile } from "../lib/localStorage";
import { generateDocument } from "../lib/document-generation";
import { validateFormulaSources } from "../lib/formula-source-validator";
import { resolveLinkedFormulaData, linkedFormulaResourceKey } from "../lib/linked-formula-resolver";

if (process.env.REPLIT_ENVIRONMENT !== "development" || process.env.CRM_DEMO_CONFIRM !== "development-only") throw new Error("Development demo only");
async function run() {
  const entities = await db.select().from(entitiesTable).where(sql`${entitiesTable.entityKey} LIKE 'crm_demo_%'`);
  const offer = entities.find(e => e.entityKey === "crm_demo_offers")!;
  for (const e of entities) {
    const fields = await db.select().from(entityFieldsTable).where(eq(entityFieldsTable.entityId, e.id));
    for (const f of fields.filter(f => f.fieldType === "function"))
      assert.deepEqual(await validateFormulaSources({ kind: "entity", entityId: e.id }, f.formulaConfigJson), [], f.fieldKey);
  }
  const records = await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.entityId, offer.id)).orderBy(entityRecordsTable.id);
  const initial = records[0].valuesJson as any;
  const [subtotal] = await db.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.entityId, offer.id), eq(entityFieldsTable.fieldKey, "subtotal")));
  await assert.rejects(resolveLinkedFormulaData({
    baseEntityId: offer.id, baseRecordIds: [records[0].id], sources: subtotal.formulaConfigJson.sources as any,
    permissions: {
      authorizeResources: async resources => new Set(resources.filter(r => !(r.kind === "field" && r.fieldKey === "price")).map(linkedFormulaResourceKey)),
      filterRows: async scope => new Set(scope.recordIds),
    },
  }), /access denied/);
  const xml = await (await JSZip.loadAsync(await readLocalFile(initial.document.path))).file("word/document.xml")!.async("string");
  assert.match(xml, /28556/);
  assert.match(xml, /Перила балкона/);
  assert.doesNotMatch(xml, /\{\{/);
  const [admin] = await db.select({ id: usersTable.id, roleId: usersTable.roleId }).from(usersTable).innerJoin(rolesTable, eq(rolesTable.id, usersTable.roleId))
    .where(and(eq(usersTable.isActive, true), sql`${rolesTable.permissionsJson}->>'superAdmin' = 'true'`)).limit(1);
  assert.ok(admin, "An active administrator is required for a real permission-checked demo transfer");
  const req = { user: { userId: admin.id, roleId: admin.roleId, roleIds: [admin.roleId] } } as any;
  const before = await transferContext(req, records[3].id);
  const result = await performTransfer(req, records[3].id, { requestKey: "crm-demo-verification-transfer", expectedVersion: before.record.version,
    policyRevision: before.policy.revision, lines: [{ id: before.lines[0].id, quantity: 5 }] });
  const after = await transferContext(req, records[3].id);
  assert.equal(after.lines[0].remaining, 7);
  assert.equal(after.lines[0].quantity, 12);
  const orderEntity = entities.find(e => e.entityKey === "crm_demo_orders")!;
  const [template] = await db.select().from(documentTemplatesTable).where(eq(documentTemplatesTable.entityId, orderEntity.id));
  const [revision] = await db.select().from(documentTemplateRevisionsTable).where(eq(documentTemplateRevisionsTable.templateId, template.id));
  const [folder] = await db.select().from(localFoldersTable).where(eq(localFoldersTable.name, "CRM — демонстрация"));
  const [order] = await db.select().from(entityRecordsTable).where(and(eq(entityRecordsTable.id, result.targetRecordId), eq(entityRecordsTable.entityId, orderEntity.id)));
  assert.ok(order, "Order returned by actual transfer or idempotent replay");
  await generateDocument({ revisionId: revision.id, recordId: order.id, actorUserId: null, idempotencyKey: "crm-demo-verified-order",
    output: { destination: "local", outputFormat: "docx", localFolderId: folder.id, targetFileFieldKey: "document", filenameTemplate: "ДЕМО-{number}", overwrite: "replace" } });
  console.log("PASS: formula configuration, generated DOCX rows and total 28556, real partial transfer 5/12 with remaining 7, order and document.");
}
run().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());

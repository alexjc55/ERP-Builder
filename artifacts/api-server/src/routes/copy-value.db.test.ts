import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import express from "express";
import { db, pool, rolesTable, usersTable, entitiesTable, entityFieldsTable, relationsTable, entityRecordsTable, recordLinksTable, NO_ACCESS_PERMS } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { signToken } from "../lib/jwt";
import { logger } from "../lib/logger";
import { compatibleCopyTypes } from "../lib/copy-value-config";

test("copy config and atomic saved relation+snapshot updates through authenticated HTTP", async () => {
  assert.equal(process.env.REPLIT_ENVIRONMENT, "development");
  assert.equal(process.env.NODE_ENV, "test");
  const schema = `copy_test_${randomBytes(8).toString("hex")}`;
  const bootstrap = await pool.connect();
  let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
  try {
    await bootstrap.query(`CREATE SCHEMA "${schema}"`);
    const tables = await bootstrap.query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
    for (const { tablename } of tables.rows) {
      const name = tablename.replaceAll('"', '""');
      await bootstrap.query(`CREATE TABLE "${schema}"."${name}" (LIKE public."${name}" INCLUDING ALL)`);
    }
    pool.options.options = `-c search_path=${schema}`;
    await bootstrap.query(`CREATE TRIGGER entity_records_version_bump BEFORE UPDATE ON "${schema}".entity_records
      FOR EACH ROW EXECUTE FUNCTION public.bump_collaboration_version()`);
    const { default: records } = await import("./records");
    const { default: fields } = await import("./fields");
    const [source, destination] = await db.insert(entitiesTable).values([
      { entityKey: "copy_source" }, { entityKey: "copy_destination" },
    ]).returning();
    const [role] = await db.insert(rolesTable).values({ nameJson: {}, permissionsJson: { ...NO_ACCESS_PERMS, superAdmin: true } }).returning();
    const [user] = await db.insert(usersTable).values({ email: "copy-test@example.invalid", firstName: "Fixture", lastName: "Test", roleId: role.id }).returning();
    const [relation] = await db.insert(relationsTable).values({
      relationKey: "copy_source", sourceEntityId: destination.id, targetEntityId: source.id, relationType: "many_to_one",
    }).returning();
    await db.insert(entityFieldsTable).values([
      { entityId: source.id, fieldKey: "title", fieldType: "text" },
      { entityId: source.id, fieldKey: "price", fieldType: "number" },
      { entityId: destination.id, fieldKey: "catalog", fieldType: "relation", relationConfigJson: { relationId: relation.id, relatedFieldKey: "title" } },
    ]);
    const [a, b] = await db.insert(entityRecordsTable).values([
      { entityId: source.id, valuesJson: { title: "A", price: 10 } },
      { entityId: source.id, valuesJson: { title: "B", price: 20 } },
    ]).returning();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.log = logger; next(); });
    app.use(fields); app.use(records);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server!.once("listening", resolve));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    const token = signToken({ userId: user.id, roleId: role.id });
    const call = async (path: string, body?: unknown, method = body ? "POST" : "GET", auth = token) => {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
        method, headers: { "content-type": "application/json", authorization: `Bearer ${auth}` },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() as any };
    };
    const config = { relationFieldKey: "catalog", sourceFieldKey: "price" };
    const createdField = await call(`/entities/${destination.id}/fields`, {
      fieldKey: "price", fieldType: "number", nameJson: { ru: "Цена" }, copyValueConfigJson: config,
    });
    assert.equal(createdField.status, 201, JSON.stringify(createdField.body));
    assert.deepEqual(createdField.body.copyValueConfigJson, config);
    assert.equal((await call(`/fields/${createdField.body.id}`, { copyValueConfigJson: { ...config, sourceFieldKey: "missing" } }, "PUT")).status, 400);
    assert.equal((await call(`/fields/${createdField.body.id}`, { fieldType: "date" }, "PUT")).status, 400);
    const created = await call(`/entities/${destination.id}/records`, { valuesJson: { price: 10 }, relationSelections: [{ fieldKey: "catalog", linkedRecordIds: [a.id] }] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.id;
    const links = () => db.select().from(recordLinksTable).where(and(eq(recordLinksTable.relationId, relation.id), eq(recordLinksTable.sourceRecordId, id)));
    const change = { valuesJson: { price: 17 }, relationSelections: [{ fieldKey: "catalog", linkedRecordIds: [b.id] }], expectedVersion: created.body.version };
    assert.equal((await call(`/records/${id}`, { ...change, expectedVersion: undefined }, "PUT")).status, 400);
    const saved = await call(`/records/${id}`, change, "PUT");
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.valuesJson.price, 17);
    assert.equal((await links())[0].targetRecordId, b.id);
    assert.equal(saved.body.version, created.body.version + 1);
    assert.equal((await call(`/records/${id}`, change, "PUT")).status, 409);
    // An invalid link rolls back the scalar write as well.
    assert.equal((await call(`/records/${id}`, { valuesJson: { price: 99 }, expectedVersion: saved.body.version,
      relationSelections: [{ fieldKey: "catalog", linkedRecordIds: [2147483647] }] }, "PUT")).status, 400);
    assert.equal((await call(`/records/${id}`)).body.valuesJson.price, 17);
    assert.equal((await links())[0].targetRecordId, b.id);
    // Catalogue changes do not recopy into saved snapshots.
    await db.update(entityRecordsTable).set({ valuesJson: { title: "B2", price: 222 } }).where(eq(entityRecordsTable.id, b.id));
    assert.equal((await call(`/records/${id}`)).body.valuesJson.price, 17);
    const [limitedRole] = await db.insert(rolesTable).values({ nameJson: {}, permissionsJson: NO_ACCESS_PERMS }).returning();
    const [limited] = await db.insert(usersTable).values({ email: "copy-denied@example.invalid", firstName: "Denied", lastName: "Test", roleId: limitedRole.id }).returning();
    const denied = signToken({ userId: limited.id, roleId: limitedRole.id });
    assert.equal((await call(`/records/${b.id}`, undefined, "GET", denied)).status, 403);
    assert.equal((await call(`/records/${id}`, { ...change, expectedVersion: saved.body.version }, "PUT", denied)).status, 403);
    assert.equal((await call(`/fields/${createdField.body.id}`, { copyValueConfigJson: null }, "PUT")).status, 200);
    assert.equal((await call(`/fields/${createdField.body.id}`)).body.copyValueConfigJson, null);
    assert.equal(compatibleCopyTypes("number", "percent"), true);
    assert.equal(compatibleCopyTypes("number", "text"), false);
    assert.equal(compatibleCopyTypes("function", "number"), false);
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(e => e ? reject(e) : resolve()));
    await bootstrap.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    bootstrap.release();
    await pool.end();
  }
});

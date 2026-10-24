import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, entitiesTable, entityFieldsTable, entityRecordsTable, rolesTable, usersTable, NO_ACCESS_PERMS } from "@workspace/db";
import { canReadObjectPath } from "../routes/storage";
import { canReadDriveFile } from "../routes/google-drive";

test("multiple-file byte access: current/history, hidden fields, own rows, no arbitrary tag references", async () => {
  assert.equal(process.env.REPLIT_ENVIRONMENT, "development");
  assert.equal(process.env.NODE_ENV, "test");
  const schema = `multi_files_test_${randomBytes(6).toString("hex")}`;
  const bootstrap = await pool.connect();
  const originalOptions = pool.options.options;
  try {
    await bootstrap.query(`CREATE SCHEMA "${schema}"`);
    const tables = await bootstrap.query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
    for (const { tablename } of tables.rows) {
      const name = tablename.replaceAll('"', '""');
      await bootstrap.query(`CREATE TABLE "${schema}"."${name}" (LIKE public."${name}" INCLUDING ALL)`);
    }
    const serials = await bootstrap.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=$1 AND column_default LIKE 'nextval(%'", [schema]);
    let n = 0;
    for (const { table_name, column_name } of serials.rows) {
      const seq = `fixture_seq_${n++}`;
      await bootstrap.query(`CREATE SEQUENCE "${schema}"."${seq}"`);
      await bootstrap.query(`ALTER TABLE "${schema}"."${table_name.replaceAll('"', '""')}" ALTER COLUMN "${column_name.replaceAll('"', '""')}" SET DEFAULT nextval('"${schema}"."${seq}"')`);
    }
    pool.options.options = `-c search_path=${schema}`;
    const [entity] = await db.insert(entitiesTable).values({ entityKey: "fixture_multi_files", nameJson: {} }).returning();
    const [role] = await db.insert(rolesTable).values({ nameJson: {}, permissionsJson: { ...NO_ACCESS_PERMS,
      records: { [entity.id]: { view: true, create: true, update: true, delete: false, scope: "own", scopeFieldKeys: ["owner"] } } } }).returning();
    const [owner, outsider] = await db.insert(usersTable).values(["owner", "outsider"].map(firstName => ({
      email: `${firstName}@example.test`, firstName, lastName: "", roleId: role.id,
    }))).returning();
    const [field] = await db.insert(entityFieldsTable).values({ entityId: entity.id, fieldKey: "docs", fieldType: "files", nameJson: {} }).returning();
    await db.insert(entityFieldsTable).values({ entityId: entity.id, fieldKey: "owner", fieldType: "user", nameJson: {} });
    await db.insert(entityRecordsTable).values({ entityId: entity.id, valuesJson: { owner: owner.id, docs: [
      { id: "local", typeId: "a", tags: [], file: { kind: "server", path: "/local/current.pdf", name: "current.pdf" },
        versions: [{ kind: "server", path: "/local/old.pdf", name: "old.pdf" }] },
      { id: "drive", typeId: "b", tags: [{ path: "/local/not-a-file.pdf", fileId: "not-a-file" }],
        file: { kind: "gdrive", fileId: "current-drive", name: "new.pdf" },
        versions: [{ kind: "gdrive", fileId: "old-drive", name: "old.pdf" }] },
    ] } });
    const request = (user: typeof owner) => ({ user: { userId: user.id, roleId: role.id } }) as any;
    assert.equal(await canReadObjectPath(request(owner), "/local/current.pdf"), true);
    assert.equal(await canReadObjectPath(request(owner), "/local/old.pdf"), true);
    assert.equal(await canReadDriveFile(request(owner), "current-drive"), true);
    assert.equal(await canReadDriveFile(request(owner), "old-drive"), true);
    assert.equal(await canReadObjectPath(request(outsider), "/local/old.pdf"), false);
    assert.equal(await canReadDriveFile(request(outsider), "old-drive"), false);
    assert.equal(await canReadObjectPath(request(owner), "/local/not-a-file.pdf"), false);
    assert.equal(await canReadDriveFile(request(owner), "not-a-file"), false);
    await db.update(entityFieldsTable).set({ permissionsJson: { [role.id]: "hidden" } }).where(eq(entityFieldsTable.id, field.id));
    assert.equal(await canReadObjectPath(request(owner), "/local/current.pdf"), false);
    assert.equal(await canReadDriveFile(request(owner), "old-drive"), false);
  } finally {
    pool.options.options = originalOptions;
    await bootstrap.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    bootstrap.release();
    await pool.end();
  }
});

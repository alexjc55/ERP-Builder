// Development-only check: inline cell edits conflict only on the edited cell.
// Creates a throwaway entity, exercises PUT /records/:id and automation
// no-op writes, then deletes the entity.
import assert from "node:assert/strict";
import pino from "pino";
import { db, pool, entitiesTable, entityFieldsTable, entityStatusesTable, entityRecordsTable, usersTable, rolesTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { signToken } from "../lib/jwt";
import { systemUpdateRecord } from "../lib/automations-engine";

if (process.env.REPLIT_ENVIRONMENT !== "development") throw new Error("Development only");
const base = process.env.API_BASE ?? "http://localhost:8080/api";
const log = pino({ level: "silent" });
const key = `cellconf_${Date.now()}`;
let entityId: number | undefined;
try {
  const [admin] = await db.select({ id: usersTable.id, roleId: usersTable.roleId, sessionVersion: usersTable.sessionVersion })
    .from(usersTable).innerJoin(rolesTable, eq(rolesTable.id, usersTable.roleId))
    .where(and(eq(usersTable.isActive, true), sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
  const token = signToken({ userId: admin.id, roleId: admin.roleId, sessionVersion: admin.sessionVersion });
  const [entity] = await db.insert(entitiesTable).values({ entityKey: key, nameJson: { ru: key } } as never).returning();
  entityId = entity.id;
  await db.insert(entityFieldsTable).values([
    { entityId, fieldKey: "a", fieldType: "text", nameJson: { ru: "A" }, sortOrder: 1 },
    { entityId, fieldKey: "b", fieldType: "text", nameJson: { ru: "B" }, sortOrder: 2 },
  ] as never);
  const statuses = await db.insert(entityStatusesTable).values([
    { entityId, statusKey: "s1", nameJson: { ru: "S1" } },
    { entityId, statusKey: "s2", nameJson: { ru: "S2" } },
    { entityId, statusKey: "s3", nameJson: { ru: "S3" } },
  ] as never).returning();
  const [rec] = await db.insert(entityRecordsTable).values({ entityId, valuesJson: { a: "a0", b: "b0" }, statusId: statuses[0].id } as never).returning();

  const put = async (body: Record<string, unknown>) => {
    const r = await fetch(`${base}/records/${rec.id}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() as { version?: number; valuesJson?: Record<string, unknown>; statusId?: number | null } };
  };
  const v0 = rec.version;

  // Someone else (or an automation) changes cell B.
  let r = await put({ valuesJson: { b: "b1" }, expectedVersion: v0 });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // Stale whole-row CAS without a cell base stays a conflict (forms keep their guarantee).
  r = await put({ valuesJson: { a: "a1" }, expectedVersion: v0 });
  assert.equal(r.status, 409, "whole-row stale write must still conflict");

  // Stale inline edit of a DIFFERENT cell succeeds and keeps the other change.
  r = await put({ valuesJson: { a: "a1" }, expectedVersion: v0, baseValues: { a: "a0" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.valuesJson?.a, r.body.valuesJson?.b], ["a1", "b1"]);
  console.log("OK: edit of another cell in the same row is not a conflict");

  // Stale inline edit of the SAME cell that was changed meanwhile is a conflict.
  r = await put({ valuesJson: { a: "a2" }, expectedVersion: v0, baseValues: { a: "a0" } });
  assert.equal(r.status, 409, "same-cell stale write must conflict");
  const [afterConflict] = await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, rec.id));
  assert.equal((afterConflict.valuesJson as Record<string, unknown>).a, "a1", "conflict must not overwrite");
  console.log("OK: same-cell stale edit still conflicts and does not overwrite");

  // Status: stale status edit with unchanged status succeeds; changed status conflicts.
  r = await put({ statusId: statuses[1].id, expectedVersion: v0, baseValues: {}, baseStatusId: statuses[0].id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await put({ statusId: statuses[2].id, expectedVersion: v0, baseValues: {}, baseStatusId: statuses[0].id });
  assert.equal(r.status, 409, "status changed meanwhile must conflict");
  console.log("OK: status cell follows the same rule");

  // Re-sending a value the cell already holds (stale base) is not a conflict.
  r = await put({ valuesJson: { a: "a1" }, expectedVersion: v0, baseValues: { a: "a0" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.valuesJson?.a, "a1");
  r = await put({ statusId: statuses[1].id, expectedVersion: v0, baseValues: {}, baseStatusId: statuses[0].id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  console.log("OK: re-sending an already saved value is not a conflict");

  // Malformed bases are rejected.
  r = await put({ valuesJson: { a: "x" }, expectedVersion: v0, baseValues: { b: "b1" } });
  assert.equal(r.status, 400);
  r = await put({ valuesJson: { a: "x" }, baseValues: { a: "a1" } });
  assert.equal(r.status, 400);
  r = await put({ statusId: statuses[0].id, expectedVersion: v0, baseValues: {} });
  assert.equal(r.status, 400);
  console.log("OK: malformed cell bases rejected");

  // Automation writing the same value must not advance the version.
  const [before] = await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, rec.id));
  assert.equal(await systemUpdateRecord(rec.id, { a: "a1" }, undefined, null, log as never), true);
  assert.equal(await systemUpdateRecord(rec.id, undefined, before.statusId, null, log as never), true);
  const [same] = await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, rec.id));
  assert.equal(same.version, before.version, "same-value automation write must not bump version");
  assert.equal(await systemUpdateRecord(rec.id, { a: "a9" }, undefined, null, log as never), true);
  const [changed] = await db.select().from(entityRecordsTable).where(eq(entityRecordsTable.id, rec.id));
  assert.equal(changed.version, before.version + 1, "real automation change bumps version once");
  console.log("OK: same-value automation writes keep the version");
} finally {
  if (entityId != null) {
    await db.execute(sql`DELETE FROM audit_log WHERE entity_id = ${entityId}`).catch(() => undefined);
    await db.delete(entityRecordsTable).where(eq(entityRecordsTable.entityId, entityId));
    await db.delete(entityStatusesTable).where(eq(entityStatusesTable.entityId, entityId));
    await db.delete(entityFieldsTable).where(eq(entityFieldsTable.entityId, entityId));
    await db.delete(entitiesTable).where(eq(entitiesTable.id, entityId));
  }
  await pool.end();
}

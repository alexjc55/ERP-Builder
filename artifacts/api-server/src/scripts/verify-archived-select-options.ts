// Development-only check: archived select options keep history but cannot be
// newly chosen; deleting a used option is refused. Uses a throwaway entity.
import assert from "node:assert/strict";
import { db, pool, entitiesTable, entityFieldsTable, entityRecordsTable, usersTable, rolesTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { signToken } from "../lib/jwt";

if (process.env.REPLIT_ENVIRONMENT !== "development") throw new Error("Development only");
const base = process.env.API_BASE ?? "http://localhost:80/api";
const key = `archopt_${Date.now()}`;
let entityId: number | undefined;
try {
  const [admin] = await db.select({ id: usersTable.id, roleId: usersTable.roleId, sessionVersion: usersTable.sessionVersion })
    .from(usersTable).innerJoin(rolesTable, eq(rolesTable.id, usersTable.roleId))
    .where(and(eq(usersTable.isActive, true), sql`${rolesTable.permissionsJson}->>'superAdmin'='true'`)).limit(1);
  const token = signToken({ userId: admin.id, roleId: admin.roleId, sessionVersion: admin.sessionVersion });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    try {
      return { status: r.status, body: JSON.parse(text) as Record<string, unknown> };
    } catch {
      throw new Error(`${method} ${path} -> ${r.status}: ${text.slice(0, 200)}`);
    }
  };

  const [entity] = await db.insert(entitiesTable).values({ entityKey: key, nameJson: { ru: key } } as never).returning();
  entityId = entity.id;
  const options = [
    { value: "a", labelJson: { ru: "Бригада А" } },
    { value: "b", labelJson: { ru: "Бригада Б" } },
    { value: "c", labelJson: { ru: "Бригада В" } },
  ];
  const [field] = await db.insert(entityFieldsTable).values([
    { entityId, fieldKey: "team", fieldType: "select", nameJson: { ru: "Бригада" }, optionsJson: options, sortOrder: 1 },
    { entityId, fieldKey: "note", fieldType: "text", nameJson: { ru: "Заметка" }, sortOrder: 2 },
  ] as never).returning();
  const [rec] = await db.insert(entityRecordsTable).values({ entityId, valuesJson: { team: "a", note: "x" } } as never).returning();
  const [other] = await db.insert(entityRecordsTable).values({ entityId, valuesJson: { team: "b" } } as never).returning();

  // The editor learns per-option usage up front (to refuse at the trash icon).
  let r = await call("GET", `/fields/${field.id}/option-usage`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const usage = Object.fromEntries((r.body.usage as { value: string; count: number }[]).map((u) => [u.value, u.count]));
  assert.deepEqual(usage, { a: 1, b: 1 });
  console.log("OK: option usage reported");

  // Deleting a used option is refused with a readable count.
  r = await call("PUT", `/fields/${field.id}`, { optionsJson: options.slice(1) });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.match(String(r.body.error), /Бригада А.*1/);
  console.log("OK: used option cannot be deleted");

  // Archive A and delete unused C.
  r = await call("PUT", `/fields/${field.id}`, { optionsJson: [{ ...options[0], archived: true }, options[1]] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const saved = (r.body.optionsJson as { value: string; archived?: boolean }[]);
  assert.deepEqual(saved.map((o) => [o.value, o.archived === true]), [["a", true], ["b", false]]);
  console.log("OK: archive + delete unused option saved");

  // A record that holds the archived value still saves other edits.
  r = await call("PUT", `/records/${rec.id}`, { valuesJson: { note: "y" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((r.body.valuesJson as Record<string, unknown>).team, "a");
  console.log("OK: record with archived value keeps saving");

  // The archived value cannot be newly chosen.
  r = await call("PUT", `/records/${other.id}`, { valuesJson: { team: "a" } });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  r = await call("POST", `/entities/${entityId}/records`, { valuesJson: { team: "a" } });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  console.log("OK: archived value cannot be newly chosen");

  // It can be replaced by an active value; then it cannot come back.
  r = await call("PUT", `/records/${rec.id}`, { valuesJson: { team: "b" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call("PUT", `/records/${rec.id}`, { valuesJson: { team: "a" } });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  console.log("OK: archived value replaceable, not re-selectable");

  // Restoring from the archive makes it selectable again.
  r = await call("PUT", `/fields/${field.id}`, { optionsJson: [options[0], options[1]] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call("PUT", `/records/${rec.id}`, { valuesJson: { team: "a" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  console.log("OK: restored option selectable again");
} finally {
  if (entityId != null) {
    await db.execute(sql`DELETE FROM audit_log WHERE entity_id = ${entityId}`).catch(() => undefined);
    await db.execute(sql`DELETE FROM system_events WHERE entity_id = ${entityId}`).catch(() => undefined);
    await db.delete(entityRecordsTable).where(eq(entityRecordsTable.entityId, entityId));
    await db.delete(entityFieldsTable).where(eq(entityFieldsTable.entityId, entityId));
    await db.delete(entitiesTable).where(eq(entitiesTable.id, entityId));
  }
  await pool.end();
}

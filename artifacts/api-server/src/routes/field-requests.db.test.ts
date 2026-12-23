import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { eq } from "drizzle-orm";
import {
  db,
  pool,
  entityFieldsTable as fields,
  entitiesTable,
  entityRecordsTable as records,
  relationsTable,
  recordLinksTable as links,
  usersTable,
  rolesTable,
  NO_ACCESS_PERMS,
} from "@workspace/db";
import { signToken } from "../lib/jwt";
import router from "./field-requests";

test(
  "protected fields: decisions, graph movement, permissions, transactional approval and stale rejection",
  { skip: process.env.NODE_ENV !== "test" || process.env.REPLIT_ENVIRONMENT !== "development" },
  async () => {
    const schema = "changes_" + randomUUID().replaceAll("-", "");
    const bootstrap = await pool.connect();
    const app = express();
    app.use(express.json());
    app.use("/api", router);
    const server = app.listen(0, "127.0.0.1");
    try {
      await bootstrap.query(`create schema "${schema}"`);
      for (const { tablename } of (
        await bootstrap.query("select tablename from pg_tables where schemaname='public'")
      ).rows) {
        await bootstrap.query(
          `create table "${schema}"."${tablename.replaceAll('"', '""')}" (like public."${tablename.replaceAll('"', '""')}" including all)`,
        );
      }
      pool.options.options = `-c search_path=${schema}`;
      const entities = await db
        .insert(entitiesTable)
        .values(["A", "B", "C"].map((entityKey) => ({ entityKey })))
        .returning();
      const [p, o, i] = entities.map((r) => r.id) as [number, number, number];
      const rights = Object.fromEntries(
        entities.map((r) => [r.id, { view: true, create: true, update: true, delete: false }]),
      );
      const roles = await db
        .insert(rolesTable)
        .values(
          [false, true, true].map((fieldRequests, index) => ({
            nameJson: { en: String(index) },
            permissionsJson: {
              ...NO_ACCESS_PERMS,
              ...(index === 2 ? {} : { submitFieldRequests: true }),
              admin: { ...NO_ACCESS_PERMS.admin, fieldRequests, users: index === 1 },
              records: rights,
            },
          })),
        )
        .returning();
      const users = await db
        .insert(usersTable)
        .values(
          roles.map((r, n) => ({
            firstName: "Test",
            lastName: String(n),
            roleId: r.id,
            email: `fixture${n}@example.invalid`,
            passwordHash: null,
          })),
        )
        .returning();
      const post = async (n: number, url: string, body?: unknown, expected = 200, via?: number) => {
        const address = server.address();
        assert.ok(address && typeof address !== "string");
        const response = await fetch(`http://127.0.0.1:${address.port}/api/field-requests${url}`, {
          method: body ? "POST" : "GET",
          headers: {
            authorization: `Bearer ${signToken({
              userId: users[n]!.id, roleId: roles[n]!.id,
              ...(via == null ? {} : { impersonatorId: users[via]!.id, impersonatorSessionVersion: users[via]!.sessionVersion }),
            })}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });
        const text = await response.text();
        assert.equal(response.status, expected, text.slice(0, 400));
        return JSON.parse(text);
      };
      const [op, ip, io] = (
        await db
          .insert(relationsTable)
          .values(
            [
              [o, p],
              [i, p],
              [i, o],
            ].map(([source, target], n) => ({
              sourceEntityId: source!,
              targetEntityId: target!,
              relationKey: `r${n}`,
              relationType: "many_to_one",
            })),
          )
          .returning()
      ).map((r) => r.id) as [number, number, number];
      const savedFields = await db
        .insert(fields)
        .values([
          { entityId: p, fieldKey: "owner", fieldType: "user", lockAfterCreate: true },
          {
            entityId: o,
            fieldKey: "group",
            fieldType: "relation",
            lockAfterCreate: true,
            relationConfigJson: { relationId: op, relatedFieldKey: "name" },
          },
          {
            entityId: o,
            fieldKey: "derived",
            fieldType: "lookup",
            relationConfigJson: { relationId: op, relatedFieldKey: "owner" },
          },
          { entityId: i, fieldKey: "person", fieldType: "user", lockAfterCreate: true },
          {
            entityId: i,
            fieldKey: "root",
            fieldType: "relation",
            lockAfterCreate: true,
            relationConfigJson: { relationId: ip, relatedFieldKey: "name" },
            dependencyConfigJson: { dependsOnFieldKey: "person", relatedFilterFieldKey: "owner" },
          },
          {
            entityId: i,
            fieldKey: "container",
            fieldType: "relation",
            lockAfterCreate: true,
            relationConfigJson: { relationId: io, relatedFieldKey: "name" },
            dependencyConfigJson: { dependsOnFieldKey: "root", relatedFilterFieldKey: "group" },
          },
        ])
        .returning();
      const client = users[0]!.id;
      const [a, b, x, y, m, n] = (
        await db
          .insert(records)
          .values(
            [p, p, o, o, i, i].map((entityId) => ({
              entityId,
              valuesJson: entityId === p ? { owner: client } : entityId === i ? { person: client } : {},
            })),
          )
          .returning()
      ).map((r) => r.id) as [number, number, number, number, number, number];
      await db.insert(links).values(
        [
          [op, x, a],
          [op, y, b],
          [ip, m, a],
          [ip, n, a],
          [io, m, x],
          [io, n, x],
        ].map(([rel, from, to]) => ({
          relationId: rel!,
          sourceRecordId: from!,
          targetRecordId: to!,
          relationType: "many_to_one",
        })),
      );
      const get = async (id: number) => (await db.select().from(records).where(eq(records.id, id)))[0]!;
      const target = async (id: number, rel: number) =>
        (await db.select().from(links).where(eq(links.sourceRecordId, id))).find((l) => l.relationId === rel)
          ?.targetRecordId;
      const proposal = async (vals: (number | null)[]) => ({
        recordId: m,
        fieldId: savedFields[4]!.id,
        version: (await get(m)).version,
        decisions: vals.map((v, k) => ({
          fieldId: savedFields[3 + k]!.id,
          keep: v === null,
          value: v === null ? undefined : String(v),
        })),
      });
      const pending = async () => "/" + (await post(1, ""))[0].id;
      await post(0, "", undefined, 403);
      await post(2, "", await proposal([null, b, null]), 403);
      await post(0, "", await proposal([null, b]), 422);
      await post(0, "", await proposal([null, null, y]), 422);
      await post(2, "", await proposal([null, b, null]), 403, 1);
      await post(0, "", await proposal([null, b, null]), 403, 2);
      await post(0, "", await proposal([null, b, null]), 200, 1);
      assert.equal((await post(1, ""))[0].requester, `Test 0 (через администратора #${users[1]!.id})`);
      const move = await pending();
      assert.equal(await target(x, op), a);
      assert.equal((await post(1, move)).filter((r: { kept: boolean }) => !r.kept).length, 3);
      await post(0, move, { approve: true }, 403);
      await post(2, move, { approve: true }, 403, 1);
      // Force the second audit write to fail after links have already been replaced.
      await bootstrap.query(`CREATE UNIQUE INDEX rollback_fixture ON "${schema}".audit_log (user_id)`);
      await post(1, move, { approve: true }, 409);
      assert.equal(await target(x, op), a);
      assert.equal(await target(n, ip), a);
      assert.equal(await pending(), move);
      await bootstrap.query(`DROP INDEX "${schema}".rollback_fixture`);
      await post(2, move, { approve: true });
      await post(1, move, { approve: true }, 409);
      assert.equal(await target(x, op), b);
      assert.equal(await target(n, ip), b);
      assert.equal(await target(m, io), x);
      await post(0, "", await proposal([null, null, y]));
      await post(1, await pending(), { approve: true });
      assert.equal(await target(n, io), x);
      assert.equal(await target(m, io), y);
      const other = users[1]!.id;
      await post(0, "", await proposal([other, null, null]));
      const change = await pending();
      assert.equal((await post(1, change)).filter((r: { kept: boolean }) => !r.kept).length, 5);
      await post(1, change, { approve: true });
      assert.deepEqual((await get(b)).valuesJson, { owner: other });
      assert.deepEqual((await get(n)).valuesJson, { person: other });
      assert.deepEqual((await get(x)).valuesJson, {});
      await post(0, "", await proposal([client, null, null]));
      const stale = await pending();
      await db.update(records).set({ version: 52 }).where(eq(records.id, n));
      await post(1, stale, { approve: true }, 409);
      await post(1, stale, { approve: false });
      assert.deepEqual((await get(b)).valuesJson, { owner: other });
      await post(1, "", await proposal([client, null, null]));
      const own = await pending();
      const role = roles[1]!;
      await db.update(rolesTable).set({ permissionsJson: roles[2]!.permissionsJson }).where(eq(rolesTable.id, role.id));
      await post(1, own, { approve: true }, 403);
      assert.deepEqual((await get(b)).valuesJson, { owner: other });
      await db.update(rolesTable).set({ permissionsJson: role.permissionsJson }).where(eq(rolesTable.id, role.id));
      await post(1, own, { approve: true });
      assert.deepEqual((await get(b)).valuesJson, { owner: client });
    } finally {
      server.close();
      await bootstrap.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      bootstrap.release();
      await pool.end();
    }
  },
);

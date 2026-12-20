import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import bcrypt from "bcryptjs";
import { db, pool, rolesTable, usersTable, securityEventsTable, securityEventReviewsTable, NO_ACCESS_PERMS,
  entitiesTable, entityFieldsTable, entityRecordsTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { signToken } from "../lib/jwt";
import { denyAnonymous, securityAuditContext, securityAuditStart, flushSecurityAudit, securityTokenRef, classifySecurityRequest } from "../lib/security-audit";
import { createSecurityIpResolver } from "../lib/security-ip";
import { requireAuth } from "../middlewares/auth";
import { requireSuperAdmin } from "../middlewares/permissions";
import { storeSecurityEvidence } from "../lib/security-aggregation";
import { isOptionalFilterDenial } from "../lib/security-alert-policy";
import { invalidTokenGroup } from "../lib/invalid-token-episode";
import { cleanupSecurityEvents } from "../lib/security-retention";
import { enrichSecurityReferences, securityReferenceIds } from "../lib/security-display-references";

test("IP attribution rejects spoofed chains and trusts only configured hops", () => {
  const resolve = createSecurityIpResolver("127.0.0.1/32").resolve;
  assert.equal(resolve("8.8.8.8", "1.1.1.1").clientIp, "8.8.8.8");
  assert.equal(resolve("::ffff:127.0.0.1", "1.1.1.1, 8.8.8.8").clientIp, "8.8.8.8");
  assert.equal(resolve("127.0.0.1", "not-an-ip").ipSource, "invalid-forwarded-ignored");
  assert.throws(() => createSecurityIpResolver("0.0.0.0/0"));
  assert.equal(classifySecurityRequest("/api/inbound-integrations/2/regenerate-secret", "POST").critical, true);
  assert.equal(classifySecurityRequest("/api/google-drive/oauth/callback", "GET").critical, true);
});

test("security evidence HTTP and database boundaries", { timeout: 120000 }, async (t) => {
  assert.equal(process.env.REPLIT_ENVIRONMENT, "development");
  assert.equal(process.env.NODE_ENV, "test");
  const schema = `security_test_${randomUUID().replaceAll("-", "")}`;
  const bootstrap = await pool.connect();
  let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
  try {
    await bootstrap.query(`CREATE SCHEMA "${schema}"`);
    const tables = await bootstrap.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname='public'");
    for (const { tablename } of tables.rows) {
      const name = tablename.replaceAll('"', '""');
      await bootstrap.query(`CREATE TABLE "${schema}"."${name}" (LIKE public."${name}" INCLUDING ALL)`);
    }
    pool.options.options = `-c search_path=${schema}`;
    await db.insert(rolesTable).values([
      { id: 1001, nameJson: {}, permissionsJson: { ...NO_ACCESS_PERMS, superAdmin: true } },
      { id: 1002, nameJson: {}, permissionsJson: { ...NO_ACCESS_PERMS } },
    ]);
    const password = "security-fixture-password";
    await db.insert(usersTable).values([
      { id: 1001, email: "admin@security.invalid", firstName: "Test", lastName: "", roleId: 1001, passwordHash: await bcrypt.hash(password, 10) },
      { id: 1002, email: "user@security.invalid", firstName: "Test", lastName: "", roleId: 1002 },
    ]);
    const app = express();
    app.use(securityAuditContext, express.json(), securityAuditStart);
    app.use((await import("./auth")).default);
    app.use((await import("./security")).default);
    app.post("/users", requireAuth, requireSuperAdmin(), (_req, res) => res.json({ id: 2001, passwordHash: "NEVER-STORE-HASH" }));
    let rotations = 0;
    app.post("/ai-agents/:id/regenerate-key", requireAuth, requireSuperAdmin(), (_req, res) => {
      rotations++; res.json({ apiKey: "NEVER-STORE-AGENT-KEY" });
    });
    app.get("/probe", requireAuth, (_req, res) => res.json({ ok: true }));
    app.get("/entities/:entityId/custom-filters", requireAuth, (_req, res) => res.status(403).json({ error: "Denied" }));
    app.get("/records/:id", requireAuth, (_req, res) => res.status(403).json({ error: "Denied test fixture" }));
    app.get("/entities/:entityId/records", requireAuth, (_req, res) => res.status(403).json({ error: "Denied test fixture" }));
    app.use((req,res) => denyAnonymous(req,res,404));
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const addr = server.address(); assert.ok(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}`;
    const request = async (path: string, token?: string, body?: unknown, method?: string) => {
      const response = await fetch(base + path, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const data = await response.json() as Record<string, any>;
      await flushSecurityAudit();
      return { status: response.status, data, requestId: response.headers.get("x-request-id") };
    };
    let token = "";
    await t.test("failed login reason is private; successful login and later actions share safe session reference", async () => {
      const bad = await request("/auth/login", undefined, { email: "admin@security.invalid", password: "NEVER-STORE-PASSWORD" });
      assert.equal(bad.status, 401);
      assert.equal(bad.data.error, "Invalid credentials");
      const signed = await request("/auth/login", undefined, { email: "admin@security.invalid", password });
      assert.equal(signed.status, 200); token = signed.data.token;
      const changed = await request("/users", token, { password: "NEVER-STORE-PASSWORD", roleIds: [1001], arbitrary: "NEVER-STORE-ARBITRARY" });
      assert.equal(changed.status, 200);
      const rows = await db.select().from(securityEventsTable);
      assert.ok(rows.some((r) => r.reason === "password_mismatch"));
      const created = rows.find((r) => r.action === "user.create" && r.outcome === "success")!;
      assert.equal(created.actorUserId, 1001); assert.equal(created.targetUserId, 2001);
      assert.equal(created.sessionRef, securityTokenRef(token)); assert.equal(created.isAlert, true);
      assert.equal(rows.find((r) => r.action === "auth.login" && r.outcome === "success")!.sessionRef, created.sessionRef);
      const encoded = JSON.stringify(rows);
      for (const secret of [password, "NEVER-STORE-PASSWORD", "NEVER-STORE-HASH", "NEVER-STORE-ARBITRARY", token]) assert.ok(!encoded.includes(secret));
      assert.ok(created.requestId && changed.requestId === created.requestId);
    });
    await t.test('anonymous bursts share one alert, respect access, repeat and preserve successful login', async () => {
      const user = signToken({ userId:1002,roleId:1002 });
      const path = '/security/anonymous-policy';
      const defaults = (await request(path,token)).data;
      assert.deepEqual(defaults,{revision:1,threshold:20,windowSeconds:10,blockMinutes:15,repeatMinutes:60});
      const edit = {...defaults,threshold:3};
      assert.equal((await request(path,user,edit,'PUT')).status,403);
      assert.equal((await request(path,token,{...edit,threshold:2.5},'PUT')).status,400);
      assert.equal((await request(path,token,edit,'PUT')).status,200);
      assert.equal((await request(path,token,edit,'PUT')).status,409);
      const first = await request('/probe');
      assert.equal(first.status,401);
      const [single] = await db.select().from(securityEventsTable).where(eq(securityEventsTable.requestId,first.requestId!));
      assert.equal(single?.isAlert,false);
      const notFound = await request('/not-a-route');
      assert.equal(notFound.status,404);
      assert.equal((await request('/records/1')).status,401);
      assert.equal((await request('/probe')).status,429);
      assert.equal((await request('/probe',token)).status,200);
      assert.equal((await request('/probe',user)).status,200);
      assert.equal((await request('/probe','invalid-test-token')).status,401);
      const [episode] = await db.select().from(securityEventsTable).where(eq(securityEventsTable.id,single!.id));
      assert.equal(episode!.occurrenceCount,4);
      assert.equal(episode!.severity,'warning');
      assert.deepEqual(episode!.detailsJson.counts,{'401':2,'404':1,'429':1});
      assert.doesNotMatch(JSON.stringify(episode),/not-a-route/);
      const login = await request('/auth/login',undefined,{email:'admin@security.invalid', password});
      assert.equal(login.status,200);
      const [success] = (await db.select().from(securityEventsTable).where(eq(securityEventsTable.requestId,login.requestId!))).filter(r=>r.outcome==='success');
      assert.equal(success?.severity,'high');
      assert.ok(success?.detailsJson.recentAnonymousLimitAt);
      const action = await request('/users',login.data.token,{});
      const [change] = (await db.select().from(securityEventsTable).where(eq(securityEventsTable.requestId,action.requestId!))).filter(r=>r.outcome==='success');
      assert.equal(change?.detailsJson.relatedLoginEventId,success!.id);
      assert.equal(change?.severity,'critical');
      assert.equal((await request(`/security/events/${episode!.id}/review`,token,{})).status,200);
      assert.equal((await request('/probe')).status,429);
      const reviewed = await request('/security/events/query',token,{requestId:first.requestId,onlyUnreviewed:true});
      assert.equal(reviewed.data.total,0);
      const search = await request('/security/events/query',token,{requestId:notFound.requestId});
      assert.equal(search.data.data[0].occurrenceCount,5);
      await db.execute(sql`UPDATE security_anonymous_limits SET limited_until=now()-interval '1 second'`);
      const batch = await Promise.all(Array.from({length:6},()=>request('/probe')));
      assert.equal(batch.filter(r=>r.status===429).length,3);
      const episodes = (await db.select().from(securityEventsTable)).filter(r=>r.detailsJson.summaryType==='anonymous-episode');
      assert.equal(episodes.length,2);
      assert.equal(episodes.find(r=>r.severity==='high')?.occurrenceCount,6);
      assert.equal((await request(path,token,{...defaults,revision:2},'PUT')).status,200);
      await db.execute(sql`DELETE FROM security_anonymous_limits`);
    });
    await t.test("optional filter refusals stay denied and retained, but old and new rows do not demand review", async () => {
      const userToken = signToken({ userId: 1002, roleId: 1002 });
      const before = (await request("/security/summary", token)).data.unreviewedAlerts;
      for (let i = 0; i < 2; i++) {
        assert.equal((await request("/entities/72/custom-filters", userToken)).status, 403);
      }
      const rows = await db.select().from(securityEventsTable)
        .where(eq(securityEventsTable.route, "/entities/:entityId/custom-filters"));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].occurrenceCount, 2);
      assert.equal(rows[0].isAlert, false);
      const [legacy] = await db.insert(securityEventsTable).values({
        requestId: "legacy-filter-fixture", action: "access.denied", outcome: "denied",
        statusCode: 403, method: "GET", route: "/entities/:entityId/custom-filters",
        authSource: "session", actorUserId: 1002, isAlert: true, severity: "warning",
        peerIp: "127.0.0.1", clientIp: "127.0.0.1", ipSource: "socket",
      }).returning();
      assert.equal((await request("/security/summary", token)).data.unreviewedAlerts, before);
      const alerts = await request("/security/events/query", token, { onlyUnreviewed: true });
      assert.ok(!alerts.data.data.some((e: { id: number }) => e.id === legacy.id));
      const history = await request("/security/events/query", token, { requestId: "legacy-filter-fixture" });
      assert.equal(history.data.data[0].isAlert, false);
      assert.equal(history.data.data[0].severity, "info");
      assert.ok(history.data.data[0].detailsJson.alertClassification);
      assert.equal(history.data.data[0].reviewedAt, null);
      // Projection is not deletion or a forged review.
      assert.equal((await db.select().from(securityEventsTable).where(eq(securityEventsTable.id, legacy.id)))[0].isAlert, true);
      for (const override of [
        { method: "POST" }, { statusCode: 401 }, { authSource: "agent", agentId: 1 },
        { authSource: "anonymous", actorUserId: null }, { impersonatorUserId: 1001 },
        { route: "/records/:id" }, { reason: "session_revoked_or_account_inactive" },
      ]) assert.equal(isOptionalFilterDenial({ ...legacy, ...override }), false);
      assert.equal((await request("/records/42", userToken)).status, 403);
      assert.ok((await request("/security/summary", token)).data.unreviewedAlerts > before);
    });
    await t.test("invalid token episode survives time buckets and review, but separates new tokens and sources", async () => {
      const row = {
        requestId: "invalid-episode", action: "access.denied", outcome: "denied",
        statusCode: 401, reason: "invalid_or_expired_token", authSource: "unverified-token",
        sessionRef: "test-opaque-token", method: "GET", route: "/collaboration/pages/:pageId/stream",
        clientIp: "192.0.2.1", peerIp: "127.0.0.1", ipSource: "socket", userAgent: "Chrome",
        severity: "warning", isAlert: true,
      };
      for (const delta of [{ action: "user.update" }, { outcome: "success" }, { actorUserId: 1001 },
        { statusCode: 403 }, { authSource: "session" }, { agentId: 1 }, { sessionRef: null }]) {
        assert.equal(invalidTokenGroup({ ...row, ...delta }), null);
      }
      await storeSecurityEvidence(row);
      const [first] = await db.select().from(securityEventsTable).where(eq(securityEventsTable.sessionRef, row.sessionRef));
      assert.ok(first.aggregationKey?.startsWith("invalid-token-v1:"));
      await db.update(securityEventsTable).set({
        createdAt: new Date(Date.now() - 3 * 3600_000),
        lastSeenAt: new Date(Date.now() - 3 * 3600_000),
      }).where(eq(securityEventsTable.id, first.id));
      assert.equal((await request(`/security/events/${first.id}/review`, token, {})).status, 200);
      await Promise.all(Array.from({ length: 5 }, () =>
        storeSecurityEvidence({ ...row, route: "/collaboration/pages/:pageId/presence", method: "PUT" })));
      const rows = await db.select().from(securityEventsTable).where(eq(securityEventsTable.sessionRef, row.sessionRef));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].occurrenceCount, 6);
      assert.equal(rows[0].actorUserId, null);
      assert.equal((rows[0].detailsJson.requestSummary as { count: number }[]).reduce((n, r) => n + r.count, 0), 6);
      assert.ok(rows[0].lastSeenAt > rows[0].createdAt);
      assert.ok(!(await request("/security/events/query", token, { onlyUnreviewed: true })).data.data.some((r: { id: number }) => r.id === first.id));
      assert.ok((await request("/security/events/query", token, { sessionRef: row.sessionRef })).data.data[0].reviewedAt);
      const before = (await request("/security/summary", token)).data.unreviewedAlerts;
      await storeSecurityEvidence({ ...row, clientIp: "192.0.2.2" });
      await storeSecurityEvidence({ ...row, sessionRef: "another-opaque-token" });
      assert.equal((await request("/security/summary", token)).data.unreviewedAlerts, before + 2);
      // Keep shared-suite fixtures isolated (other tests assert global quotas).
      await db.execute(sql`DELETE FROM ${securityEventReviewsTable} WHERE event_id IN
        (SELECT id FROM ${securityEventsTable} WHERE session_ref IN ('test-opaque-token', 'another-opaque-token'))`);
      await db.execute(sql`DELETE FROM ${securityEventsTable}
        WHERE session_ref IN ('test-opaque-token', 'another-opaque-token')`);
    });
    await t.test("batch review acknowledges only selected unchanged snapshots and enforces boundaries", async () => {
      const row = { requestId: "batch-fixture", action: "access.denied", outcome: "denied",
        peerIp: "127.0.0.1", clientIp: "192.0.2.99", ipSource: "socket", method: "GET", route: "/batch-test", isAlert: true };
      await storeSecurityEvidence(row);
      const [event] = await db.select().from(securityEventsTable).where(eq(securityEventsTable.requestId, row.requestId));
      const snapshot = { id: event.id, occurrenceCount: event.occurrenceCount, lastSeenAt: event.lastSeenAt.toISOString() };
      for (const auth of [undefined, signToken({ userId: 1002, roleId: 1002 }),
        signToken({ userId: 1001, roleId: 1001, guest: true }),
        signToken({ userId: 1001, roleId: 1001, impersonatorId: 1001, impersonatorSessionVersion: 0 })]) {
        assert.ok([401, 403].includes((await request("/security/events/review-batch", auth, { events: [snapshot] })).status));
      }
      for (const events of [[], [snapshot, snapshot], Array.from({ length: 101 }, (_, i) => ({ ...snapshot, id: i + 1 }))]) {
        assert.equal((await request("/security/events/review-batch", token, { events })).status, 400);
      }
      await storeSecurityEvidence(row);
      const skipped = await request("/security/events/review-batch", token, { events: [snapshot] });
      assert.deepEqual(skipped.data.skipped, [event.id]);
      const [current] = await db.select().from(securityEventsTable).where(eq(securityEventsTable.id, event.id));
      const before = (await request("/security/summary", token)).data.unreviewedAlerts;
      const result = await request("/security/events/review-batch", token, { events: [{
        id: current.id, occurrenceCount: current.occurrenceCount, lastSeenAt: current.lastSeenAt.toISOString(),
      }] });
      assert.deepEqual(result.data.reviewed, [event.id]);
      assert.equal((await request("/security/summary", token)).data.unreviewedAlerts, before - 1);
      assert.deepEqual((await db.select().from(securityEventsTable).where(eq(securityEventsTable.id, event.id)))[0], current);
      await storeSecurityEvidence(row);
      assert.equal((await request("/security/summary", token)).data.unreviewedAlerts, before);
      await db.execute(sql`DELETE FROM ${securityEventReviewsTable} WHERE event_id = ${event.id}`);
      await db.delete(securityEventsTable).where(eq(securityEventsTable.id, event.id));
    });
    await t.test("ordinary, guest, impersonated users cannot access evidence; malformed filters are rejected", async () => {
      assert.equal((await request("/security/summary", signToken({ userId: 1002, roleId: 1002 }))).status, 403);
      assert.equal((await request("/security/summary", signToken({ userId: 1001, roleId: 1001, guest: true }))).status, 403);
      assert.equal((await request("/security/summary", signToken({ userId: 1001, roleId: 1001, impersonatorId: 1001, impersonatorSessionVersion: 0 }))).status, 403);
      assert.equal((await request("/security/events/query", token, { limit: 99999 })).status, 400);
      const page = await request("/security/events/query", token, { actorUserId: 1001, sessionRef: securityTokenRef(token), limit: 2 });
      assert.equal(page.status, 200); assert.equal(page.data.data.length, 2);
      assert.ok(page.data.data.every((row: { actorUserId: number }) => row.actorUserId === 1001));
    });
    await t.test("acknowledgment is separate, idempotent and cannot delete evidence", async () => {
      const [event] = await db.select().from(securityEventsTable).where(eq(securityEventsTable.action, "user.create")).orderBy(securityEventsTable.id);
      const all = await db.select().from(securityEventsTable).where(eq(securityEventsTable.action, "user.create"));
      const alert = all.find((row) => row.isAlert)!; assert.ok(alert);
      const before = (await request("/security/summary", token)).data.unreviewedAlerts;
      assert.equal((await request(`/security/events/${alert.id}/review`, token, {})).status, 200);
      assert.equal((await request(`/security/events/${alert.id}/review`, token, {})).status, 200);
      assert.equal((await db.select().from(securityEventReviewsTable).where(eq(securityEventReviewsTable.eventId, alert.id))).length, 1);
      assert.equal((await request("/security/summary", token)).data.unreviewedAlerts, before - 1);
      assert.deepEqual((await db.select().from(securityEventsTable).where(eq(securityEventsTable.id, event!.id)))[0], event);
    });
    await t.test("authorized audit query resolves actor names and keeps missing targets explicit", async () => {
      const page = await request("/security/events/query", token, { action: "user.create" });
      const event = page.data.data.find((row: { outcome: string }) => row.outcome === "success");
      assert.ok(event);
      const [actor] = await db.select().from(usersTable).where(eq(usersTable.id, 1001));
      const actorRef = event.displayReferences.find((ref: { relation: string }) => ref.relation === "actor");
      assert.equal(actorRef.id, 1001);
      assert.equal(actorRef.nameJson.ru, `${actor!.firstName} ${actor!.lastName}`.trim());
      assert.equal(actorRef.missing, false);
      const target = event.displayReferences.find((ref: { relation: string }) => ref.relation === "target");
      assert.equal(target.id, 2001);
      assert.equal(target.missing, true);
      assert.ok(!JSON.stringify(event.displayReferences).includes("password"));
      assert.equal((await request("/security/events/query", signToken({ userId: 1002, roleId: 1002 }), {})).status, 403);
      assert.equal((await request("/security/events/query", signToken({ userId: 1001, roleId: 1001, agentId: 999 }), {})).status, 403);
    });
    await t.test("record and entity names are bounded live hints, not stored snapshots or full values", async () => {
      await db.insert(entitiesTable).values({ id: 1007, entityKey: "security_labels_fixture", nameJson: { ru: "Заказы", en: "Orders", he: "הזמנות" } });
      await db.insert(entityFieldsTable).values([
        { id: 1007, entityId: 1007, fieldKey: "number", nameJson: {}, fieldType: "text", isKey: true },
        { id: 1008, entityId: 1007, fieldKey: "file", nameJson: {}, fieldType: "file", sortOrder: -1 },
      ]);
      await db.insert(entityRecordsTable).values({ id: 1007, entityId: 1007,
        valuesJson: { number: "Заказ 3715", file: { url: "NEVER-DISPLAY-FILE-URL" }, unknown: "NEVER-DISPLAY-UNKNOWN" } });
      const evidence = { targetUserId: 1002, reviewedBy: 1001, detailsJson: { targetRecordId: 1007, requestedRoleIds: [1001, 1002] } };
      const original = JSON.stringify(evidence);
      const [result] = await enrichSecurityReferences([evidence]);
      assert.equal(result!.displayReferences.find(r => r.kind === "record")?.nameJson?.ru, "Заказ 3715");
      assert.equal(result!.displayReferences.find(r => r.kind === "entity")?.nameJson?.en, "Orders");
      assert.equal(result!.displayReferences.filter(r => r.kind === "role").length, 2);
      assert.ok(!JSON.stringify(result).includes("NEVER-DISPLAY"));
      assert.equal(JSON.stringify(evidence), original);
      await db.update(entityRecordsTable).set({ valuesJson: { number: "Новое название" } }).where(eq(entityRecordsTable.id, 1007));
      const [renamed] = await enrichSecurityReferences([evidence]);
      assert.equal(renamed!.displayReferences.find(r => r.kind === "record")?.nameJson?.ru, "Новое название");
      const deniedRecord = await request("/records/1007", token);
      const deniedEntity = await request("/entities/1007/records", token);
      assert.equal(deniedRecord.status, 403);
      const recordPage = await request("/security/events/query", token, { requestId: deniedRecord.requestId });
      assert.equal(recordPage.data.data[0].detailsJson.targetRecordId, 1007);
      assert.equal(recordPage.data.data[0].displayReferences.find((r: { kind: string }) => r.kind === "record").nameJson.ru, "Новое название");
      const entityPage = await request("/security/events/query", token, { requestId: deniedEntity.requestId });
      assert.equal(entityPage.data.data[0].displayReferences.find((r: { kind: string }) => r.kind === "entity").nameJson.ru, "Заказы");
      await db.delete(entityRecordsTable).where(eq(entityRecordsTable.id, 1007));
      const [deleted] = await enrichSecurityReferences([evidence]);
      assert.equal(deleted!.displayReferences.find(r => r.kind === "record")?.missing, true);
      assert.equal(deleted!.displayReferences.find(r => r.kind === "record")?.nameJson, undefined);
      assert.deepEqual(await enrichSecurityReferences([]), []);
      assert.deepEqual(securityReferenceIds({ detailsJson: { targetUserId: 1001, targetRecordId: "1007", targetEntityId: -1 } }), []);
    });
    await t.test("export includes every filtered page, names and metadata without modifying evidence; limits fail explicitly", async () => {
      const insertRows = (from: number, to: number) => db.execute(sql`
        INSERT INTO security_events (id, request_id, action, outcome, actor_user_id,
          peer_ip, client_ip, ip_source, method, route, created_at, last_seen_at, occurrence_count)
        SELECT 2000000 + n, 'export-fixture', 'export.fixture', 'denied', 1001,
          '127.0.0.1', '198.51.100.9', 'socket', 'GET', '/fixture',
          '2020-01-01T12:00:00Z'::timestamptz, '2020-01-01T12:10:00Z'::timestamptz, 3
        FROM generate_series(${from}::int, ${to}::int) AS n
      `);
      try {
        await insertRows(1, 60);
        const filters = { action: "export.fixture", actorUserId: 1001, clientIp: "198.51.100.9",
          from: "2020-01-01T00:00:00Z", to: "2020-01-02T00:00:00Z", limit: 1, offset: 40 };
        const before = await db.select().from(securityEventsTable).where(eq(securityEventsTable.action, "export.fixture"));
        const response = await fetch(base + "/security/events/export", {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(filters),
        });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.match(response.headers.get("content-disposition")!, /^attachment; filename="security-audit-.*\.json"$/);
        const file = await response.json() as Record<string, any>;
        assert.equal(file.count, 60); assert.equal(file.data.length, 60);
        assert.equal(file.timezone, "UTC"); assert.ok(file.exportedAt);
        assert.equal(file.filters.limit, undefined); assert.equal(file.filters.offset, undefined);
        assert.equal(file.filters.clientIp, filters.clientIp);
        assert.ok(file.data.every((r: any) => r.action === "export.fixture" && r.occurrenceCount === 3 && r.displayReferences[0].nameJson));
        assert.equal(new Set(file.data.map((r: any) => r.id)).size, 60);
        assert.ok(!JSON.stringify(file).includes(password));
        const after = await db.select().from(securityEventsTable).where(eq(securityEventsTable.action, "export.fixture"));
        assert.deepEqual(after, before);
        assert.equal((await request("/security/events/export", token, { action: "export.none" })).data.count, 0);
        assert.equal((await request("/security/events/export", token, { ...filters, onlyUnreviewed: true })).data.count, 0);
        assert.equal((await request("/security/events/export", token, { from: "2021-01-01T00:00:00Z", to: "2020-01-01T00:00:00Z" })).status, 400);
        assert.equal((await request("/security/events/export", undefined, {})).status, 401);
        for (const identity of [
          { userId: 1002, roleId: 1002 },
          { userId: 1001, roleId: 1001, guest: true },
          { userId: 1001, roleId: 1001, agentId: 999 },
          { userId: 1001, roleId: 1001, impersonatorId: 1001, impersonatorSessionVersion: 0 },
        ]) assert.equal((await request("/security/events/export", signToken(identity), {})).status, 403);
        await insertRows(61, 10001);
        const large = await request("/security/events/export", token, filters);
        assert.equal(large.status, 413);
        assert.equal(large.data.data, undefined);
      } finally {
        await db.delete(securityEventsTable).where(eq(securityEventsTable.action, "export.fixture"));
      }
    });
    await t.test("repeated failed login followed by success is highlighted", async () => {
      for (let i = 0; i < 5; i++) await request("/auth/login", undefined, { email: "admin@security.invalid", password: "wrong-fixture-password" });
      await request("/auth/login", undefined, { email: "admin@security.invalid", password });
      const rows = await db.select().from(securityEventsTable).where(eq(securityEventsTable.action, "auth.login"));
      assert.ok(rows.some((r) => r.outcome === "denied" && r.isAlert));
      assert.ok(rows.some((r) => r.outcome === "success" && r.isAlert));
      assert.notEqual(signToken({ userId: 1, roleId: 1 }), signToken({ userId: 1, roleId: 1 }));
    });
    await t.test("retention settings reject unauthorized writes, require confirmation and prevent stale edits", async () => {
      const input = { revision: 1, ordinaryDays: 30, importantDays: 180, warningSizeMb: 10, cleanupEnabled: false, confirmed: true };
      assert.equal((await request("/security/retention", signToken({ userId: 1002, roleId: 1002 }), input, "PUT")).status, 403);
      assert.equal((await request("/security/retention", token, { ...input, confirmed: false }, "PUT")).status, 400);
      assert.equal((await request("/security/retention", token, { ...input, importantDays: 5 }, "PUT")).status, 400);
      const saved = await request("/security/retention", token, input, "PUT");
      assert.equal(saved.status, 200); assert.equal(saved.data.cleanupEnabled, false);
      assert.equal((await request("/security/retention", token, input, "PUT")).status, 409);
      const read = await request("/security/retention", token);
      assert.equal(read.data.ordinaryDays, 30); assert.equal(read.data.revision, 2);
      assert.ok(read.data.sizeBytes > 0);
    });
    await t.test("cleanup is bounded, paused automatically, preserves fresh/important events and removes review orphans", async () => {
      const base = {
        requestId: "retention-fixture", action: "access.denied", outcome: "failure",
        peerIp: "test", clientIp: "test", ipSource: "socket", method: "GET", route: "/probe",
      };
      const ago = (days: number) => new Date(Date.now() - days * 86400000);
      await db.insert(securityEventsTable).values(Array.from({ length: 1005 }, (_, n) => ({
        ...base, id: 90000 + n, createdAt: ago(40), lastSeenAt: ago(40),
      })));
      await db.insert(securityEventsTable).values([
        { ...base, id: 92001, action: "user.create", severity: "critical", isAlert: true, lastSeenAt: ago(100) },
        { ...base, id: 92002, action: "user.create", severity: "critical", isAlert: true, lastSeenAt: ago(200) },
        { ...base, id: 92003, createdAt: ago(200), lastSeenAt: ago(1), occurrenceCount: 10 },
      ]);
      await db.insert(securityEventReviewsTable).values({ eventId: 92002, reviewedBy: 1001 });
      assert.equal(await cleanupSecurityEvents(), 0);
      assert.equal(await cleanupSecurityEvents(true), 1000);
      assert.equal(await cleanupSecurityEvents(true), 6);
      assert.equal((await db.select().from(securityEventReviewsTable).where(eq(securityEventReviewsTable.eventId, 92002))).length, 0);
      assert.equal((await db.select().from(securityEventsTable).where(eq(securityEventsTable.id, 92001))).length, 1);
      assert.equal((await db.select().from(securityEventsTable).where(eq(securityEventsTable.id, 92003))).length, 1);
      assert.equal((await request("/security/retention", token)).data.expiredCount, 0);
    });
    await t.test("revoked-session batches preserve counts, isolate sessions and reopen review on new requests", async () => {
      const base = { requestId: "revoked-fixture", action: "access.denied", outcome: "denied",
        statusCode: 401, authSource: "revoked-session", reason: "session_revoked_or_account_inactive",
        actorUserId: 1002, sessionRef: "revoked-fixture-session", peerIp: "127.0.0.1",
        clientIp: "192.0.2.55", ipSource: "socket", method: "GET", isAlert: true };
      await Promise.all(Array.from({ length: 14 }, (_, i) =>
        storeSecurityEvidence({ ...base, route: `/fixture-${i % 2}` })));
      const [group] = await db.select().from(securityEventsTable).where(eq(securityEventsTable.sessionRef, base.sessionRef));
      assert.equal(group.occurrenceCount, 14);
      assert.deepEqual((group.detailsJson.requestSummary as { count: number }[]).map((r) => r.count), [7, 7]);
      const reviewedAt = new Date();
      await db.insert(securityEventReviewsTable).values({ eventId: group.id, reviewedAt, reviewedBy: 1001 });
      await new Promise((resolve) => setTimeout(resolve, 5));
      await storeSecurityEvidence({ ...base, route: "/fixture-0" });
      const [updated] = await db.select().from(securityEventsTable).where(eq(securityEventsTable.id, group.id));
      assert.equal(updated.occurrenceCount, 15);
      assert.ok(updated.lastSeenAt > reviewedAt);
      const unreviewed = await request("/security/events/query", token, { sessionRef: base.sessionRef, onlyUnreviewed: true });
      assert.ok(unreviewed.data.data.some((event: { id: number; reviewedAt: unknown }) =>
        event.id === group.id && event.reviewedAt === null));
      await storeSecurityEvidence({ ...base, sessionRef: "other-revoked-session", route: "/fixture-0" });
      const isolated = await db.select().from(securityEventsTable).where(eq(securityEventsTable.sessionRef, "other-revoked-session"));
      assert.equal(isolated.length, 1);
      assert.equal(isolated[0].occurrenceCount, 1);
    });
    await t.test("repeat counters are atomic, successful actions stay separate and anonymous group growth is bounded", async () => {
      const base = { requestId: "aggregation-fixture", action: "access.denied", outcome: "denied",
        peerIp: "127.0.0.1", clientIp: "198.51.100.1", ipSource: "socket", method: "GET", route: "/probe", isAlert: true };
      await Promise.all(Array.from({ length: 10 }, () => storeSecurityEvidence(base)));
      let rows = await db.select().from(securityEventsTable);
      assert.equal(rows.find((r) => r.requestId === base.requestId)!.occurrenceCount, 10);
      await storeSecurityEvidence({ ...base, requestId: "success-one", action: "user.create", outcome: "success", actorUserId: 1001 });
      await storeSecurityEvidence({ ...base, requestId: "success-two", action: "user.create", outcome: "success", actorUserId: 1001 });
      for (let i = 0; i < 110; i++) await storeSecurityEvidence({ ...base, clientIp: `198.51.100.${i + 2}` });
      rows = await db.select().from(securityEventsTable);
      const groups = rows.filter((r) => r.aggregationKey);
      assert.ok(groups.length <= 101);
      assert.ok(groups.some((r) => r.detailsJson.sourceDetailsTruncated === true));
      assert.equal(rows.filter((r) => ["success-one", "success-two"].includes(r.requestId)).length, 2);
    });
    await t.test("key rotation retains the target, not the key; missing audit storage prevents the operation", async () => {
      assert.equal((await request("/ai-agents/91/regenerate-key", token, {})).status, 200);
      const page = await request("/security/events/query", token, { agentId: 91 });
      assert.ok(page.data.total >= 1);
      assert.ok(page.data.data.some((r: { outcome: string }) => r.outcome === "success"));
      assert.ok(page.data.data.every((r: { detailsJson: Record<string, unknown> }) => r.detailsJson.targetAgentId === 91));
      assert.ok(!JSON.stringify(page.data).includes("NEVER-STORE-AGENT-KEY"));
      assert.equal(rotations, 1);
      await bootstrap.query(`ALTER TABLE "${schema}".security_events RENAME TO security_events_unavailable`);
      try {
        assert.equal((await request("/ai-agents/91/regenerate-key", token, {})).status, 503);
        assert.equal(rotations, 1);
      } finally {
        await flushSecurityAudit();
        await bootstrap.query(`ALTER TABLE "${schema}".security_events_unavailable RENAME TO security_events`);
      }
    });
  } finally {
    if (server) await new Promise<void>((resolve) => { server!.close(() => resolve()); server!.closeAllConnections(); });
    await flushSecurityAudit();
    await bootstrap.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    bootstrap.release(); await pool.end();
  }
});

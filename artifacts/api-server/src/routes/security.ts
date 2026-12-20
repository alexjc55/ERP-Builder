import { getAnonymousPolicy } from '../lib/anonymous-protection';
import { anonymousPolicyTable as policy } from '@workspace/db';
import { UpdateAnonymousPolicyBody } from '@workspace/api-zod';
import { Router, type RequestHandler } from "express";
import { and, or, desc, eq, gt, gte, lte, isNull, getTableColumns, sql } from "drizzle-orm";
import { db, securityEventsTable as events, securityEventReviewsTable as reviews } from "@workspace/db";
import { QuerySecurityEventsBody, UpdateSecurityRetentionBody, ReviewSecurityEventBatchBody } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { requireSuperAdmin } from "../middlewares/permissions";
import { securityProxyAttribution } from "../lib/security-ip";
import { actionableAlertSql, classifyDisplayedEvidence } from "../lib/security-alert-policy";
import { invalidTokenEpisodeSql } from "../lib/invalid-token-episode";
import { enrichSecurityReferences } from "../lib/security-display-references";
import { cleanupSecurityEvents, getRetentionStatus, updateRetentionSettings, recordCleanupFailure, SecurityCleanupBusyError } from "../lib/security-retention";

const stableEpisode = sql`(${invalidTokenEpisodeSql} OR coalesce(${events.detailsJson}->>'summaryType' = 'anonymous-episode',false))`;
const router = Router();
const humanOnly: RequestHandler = (req, res, next) => {
  if (!req.user || req.user.guest || req.user.agentId || req.user.impersonatorId) {
    res.status(403).json({ error: "Only a non-impersonated human super-admin may access security evidence" });
    return;
  }
  next();
};
router.use("/security", requireAuth, humanOnly, requireSuperAdmin());

router.get('/security/anonymous-policy', async (_req, res) => {
  const {id, ...data} = await getAnonymousPolicy();
  res.set('Cache-Control','no-store').json(data);
});
router.put('/security/anonymous-policy', async (req, res) => {
  const parsed = UpdateAnonymousPolicyBody.safeParse(req.body);
  if (!parsed.success || !Object.values(parsed.data).every(Number.isSafeInteger) || parsed.data.repeatMinutes < parsed.data.blockMinutes) {
    res.status(400).json({error:'Invalid protection policy'}); return;
  }
  await getAnonymousPolicy();
  const [updated] = await db.update(policy).set({...parsed.data, revision:parsed.data.revision+1})
    .where(and(eq(policy.id,1),eq(policy.revision,parsed.data.revision))).returning();
  if (!updated) {res.status(409).json({error:'Protection policy changed'}); return;}
  const {id, ...data} = updated;
  res.json(data);
});

router.get("/security/retention", async (_req, res) => {
  res.json(await getRetentionStatus());
});
router.put("/security/retention", async (req, res) => {
  const parsed = UpdateSecurityRetentionBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.confirmed || parsed.data.importantDays < parsed.data.ordinaryDays) {
    res.status(400).json({ error: "Confirm deletion of expired evidence and choose valid retention periods" }); return;
  }
  if (!await updateRetentionSettings(parsed.data, req.user!.userId)) {
    res.status(409).json({ error: "Retention settings changed; reload before saving" }); return;
  }
  res.json(await getRetentionStatus());
});
router.post("/security/retention/cleanup", async (_req, res) => {
  try { await cleanupSecurityEvents(true); }
  catch (error) {
    if (error instanceof SecurityCleanupBusyError) {
      res.status(409).json({ error: "Cleanup is already running; try again later" }); return;
    }
    await recordCleanupFailure();
    res.status(500).json({ error: "Cleanup failed; the deletion transaction was rolled back" }); return;
  }
  res.json(await getRetentionStatus());
});

router.post(["/security/events/query", "/security/events/export"], async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const exporting = req.path.endsWith("/export");
  const parsed = QuerySecurityEventsBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid security filters" }); return; }
  const q = parsed.data;
  if (q.from && q.to && new Date(q.from) > new Date(q.to)) {
    res.status(400).json({ error: "Start time must be before end time" }); return;
  }
  const filters = [
    q.from ? gte(events.createdAt, new Date(q.from)) : undefined,
    q.to ? lte(events.createdAt, new Date(q.to)) : undefined,
    q.action ? eq(events.action, q.action) : undefined,
    q.outcome ? eq(events.outcome, q.outcome) : undefined,
    q.actorUserId ? eq(events.actorUserId, q.actorUserId) : undefined,
    q.targetUserId ? eq(events.targetUserId, q.targetUserId) : undefined,
    q.agentId ? or(eq(events.agentId, q.agentId), sql`${events.detailsJson}->>'targetAgentId' = ${String(q.agentId)}`) : undefined,
    q.integrationId ? or(eq(events.integrationId, q.integrationId), sql`${events.detailsJson}->>'targetIntegrationId' = ${String(q.integrationId)}`) : undefined,
    q.sessionRef ? eq(events.sessionRef, q.sessionRef) : undefined,
    q.requestId ? or(eq(events.requestId, q.requestId),
      sql`${events.detailsJson}->'samples' @> ${JSON.stringify([{requestId:q.requestId}])}::jsonb`) : undefined,
    q.clientIp ? eq(events.clientIp, q.clientIp) : undefined,
    q.loginEmail ? eq(events.loginEmail, q.loginEmail.trim().toLowerCase()) : undefined,
    q.onlyUnreviewed ? and(actionableAlertSql, or(isNull(reviews.eventId), sql`(${events.lastSeenAt} > ${reviews.reviewedAt} AND NOT ${stableEpisode})`)) : undefined,
  ];
  const where = and(...filters);
  const [data, count] = await Promise.all([
    db.select({ ...getTableColumns(events),
      reviewedAt: sql<Date | null>`CASE WHEN ${events.lastSeenAt} > ${reviews.reviewedAt} AND NOT ${stableEpisode} THEN NULL ELSE ${reviews.reviewedAt} END`,
      reviewedBy: reviews.reviewedBy })
      .from(events).leftJoin(reviews, eq(events.id, reviews.eventId)).where(where)
      .orderBy(desc(events.createdAt), desc(events.id)).limit(exporting ? 10001 : (q.limit ?? 50)).offset(exporting ? 0 : (q.offset ?? 0)),
    exporting ? [] : db.select({ total: sql<number>`count(*)::int` }).from(events)
      .leftJoin(reviews, eq(events.id, reviews.eventId)).where(where),
  ]);
  if (exporting) {
    const tooLarge = () => res.status(413).json({ error: "Export exceeds 10000 events or 20 MiB. Narrow the date range or filters." });
    const maxBytes = 20 * 1024 * 1024;
    if (data.length > 10000 || Buffer.byteLength(JSON.stringify(data)) > maxBytes) { tooLarge(); return; }
    // One query captures the evidence rows. Resolve current display names in
    // bounded batches; never page through a changing event list by offset.
    const enriched: Awaited<ReturnType<typeof enrichSecurityReferences<typeof data[number]>>> = [];
    let bytes = 0;
    for (let offset = 0; offset < data.length; offset += 200) {
      if (res.destroyed) return;
      const batch = await enrichSecurityReferences(data.slice(offset, offset + 200).map(classifyDisplayedEvidence));
      bytes += Buffer.byteLength(JSON.stringify(batch));
      if (bytes > maxBytes) { tooLarge(); return; }
      enriched.push(...batch);
    }
    const { limit: _limit, offset: _offset, ...filters } = q;
    const exportedAt = new Date().toISOString();
    const file = JSON.stringify({
      formatVersion: 1, exportedAt, timezone: "UTC", filters, count: enriched.length,
      notes: [
        "Complete matching selection; pagination is ignored. Aggregated rows retain occurrenceCount and lastSeenAt.",
        "Names are current lookup values, not historical snapshots. Account names and IP addresses do not prove a person's identity.",
        "HTTP evidence does not cover direct SQL/SSH, deleted evidence or unlogged past events. Contains personal and security information; share only with trusted recipients.",
      ],
      data: enriched,
    });
    if (Buffer.byteLength(file) > maxBytes) { tooLarge(); return; }
    res.setHeader("Content-Disposition", `attachment; filename="security-audit-${exportedAt.replace(/[:.]/g, "-")}.json"`);
    res.type("application/json").send(file);
    return;
  }
  res.json({ data: await enrichSecurityReferences(data.map(classifyDisplayedEvidence)), total: count[0]?.total ?? 0 });
});

router.get("/security/summary", async (_req, res) => {
  const [counts] = await db.select({
    unreviewedAlerts: sql<number>`count(*) filter (where ${actionableAlertSql} and (${reviews.eventId} is null or (${events.lastSeenAt} > ${reviews.reviewedAt} AND NOT ${stableEpisode})))::int`,
    failedLogins24h: sql<number>`coalesce(sum(${events.occurrenceCount}) filter (where ${events.action}='auth.login' and ${events.outcome}='denied' and ${events.lastSeenAt} >= now() - interval '24 hours'),0)::float8`,
    deniedRequests24h: sql<number>`coalesce(sum(${events.occurrenceCount}) filter (where ${events.outcome}='denied' and ${events.action}<>'auth.login' and ${events.lastSeenAt} >= now() - interval '24 hours'),0)::float8`,
    criticalChanges24h: sql<number>`count(*) filter (where ${events.severity}='critical' and ${events.outcome}='success' and ${events.createdAt} >= now() - interval '24 hours')::int`,
  }).from(events).leftJoin(reviews, eq(events.id, reviews.eventId));
  res.json({ ...counts, proxyAttribution: securityProxyAttribution });
});

router.post("/security/events/review-batch", async (req, res) => {
  const parsed = ReviewSecurityEventBatchBody.safeParse(req.body);
  if (!parsed.success || new Set(parsed.data.events.map(e => e.id)).size !== parsed.data.events.length) {
    res.status(400).json({ error: "Select 1–100 distinct event snapshots" }); return;
  }
  const result = await db.transaction(async tx => {
    const reviewed: number[] = [], skipped: number[] = [];
    for (const snapshot of [...parsed.data.events].sort((a, b) => a.id - b.id)) {
      const [event] = await tx.select().from(events).where(eq(events.id, snapshot.id)).for("update");
      if (!event || !event.isAlert || event.occurrenceCount !== snapshot.occurrenceCount ||
          event.lastSeenAt.getTime() !== new Date(snapshot.lastSeenAt).getTime()) {
        skipped.push(snapshot.id); continue;
      }
      await tx.insert(reviews).values({ eventId: event.id, reviewedBy: req.user!.userId,
        reviewedAt: sql`clock_timestamp()` })
        .onConflictDoNothing({ target: reviews.eventId });
      // Do not overwrite another administrator's review of this exact version.
      await tx.update(reviews).set({ reviewedBy: req.user!.userId, reviewedAt: sql`clock_timestamp()` })
        .where(and(eq(reviews.eventId, event.id), sql`${reviews.reviewedAt} < ${event.lastSeenAt}`));
      reviewed.push(event.id);
    }
    return { reviewed, skipped };
  });
  res.json(result);
});

router.post("/security/events/:eventId/review", async (req, res) => {
  const id = Number(req.params.eventId);
  if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid event id" }); return; }
  const [event] = await db.select({ id: events.id, isAlert: events.isAlert }).from(events).where(eq(events.id, id));
  if (!event || !event.isAlert) { res.status(404).json({ error: "Alert not found" }); return; }
  await db.insert(reviews).values({ eventId: id, reviewedBy: req.user!.userId })
    .onConflictDoUpdate({ target: reviews.eventId, set: { reviewedBy: req.user!.userId, reviewedAt: new Date() } });
  res.json({ success: true });
});
export default router;

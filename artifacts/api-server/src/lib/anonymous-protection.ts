import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import {
  db,
  anonymousLimitsTable as limits,
  anonymousPolicyTable as policy,
  securityEventsTable as events,
} from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import {
  SECURITY_AGGREGATION_WINDOW_MS,
  SECURITY_AGGREGATION_GROUP_LIMIT,
} from "./security-aggregation";

const DAY = 86400000;
export const sourceId = (ip: string) =>
  createHash("sha256").update(ip).digest("hex");
export async function getAnonymousPolicy() {
  const [row] = await db.select().from(policy).where(eq(policy.id, 1));
  if (row) return row;
  await db.insert(policy).values({ id: 1 }).onConflictDoNothing();
  return (await db.select().from(policy).where(eq(policy.id, 1)))[0]!;
}

export async function recentAnonymousLimit(ip: string) {
  const [row] = await db
    .select({ last: limits.lastLimit, episode: limits.episode })
    .from(limits)
    .where(eq(limits.source, sourceId(ip)));
  return row?.last && Date.now() - row.last.getTime() < DAY
    ? row.last.toISOString()
    : undefined;
}

type Sample = {
  method: string;
  route: string;
  status: number;
  agent: string;
  requestId: string;
  at: string;
  last: string;
  count: number;
  targets: Record<string, unknown>;
};
type Summary = {
  summaryType: "anonymous-episode";
  samples: Sample[];
  counts: Record<string, number>;
  other: number;
  limitedUntil?: string;
  limitStarted?: string;
  threshold?: number;
  windowSeconds?: number;
  repeated?: boolean;
};
type Refusal = {
  requestId: string;
  method: string;
  route: string;
  clientIp: string;
  peerIp: string;
  ipSource: string;
  userAgent: string;
  targets: Record<string, unknown>;
  status: 401 | 404;
};

/** One rolling counter per attributed IP. Only called at a known denial, never for an authenticated operation. */
export async function anonymousRefusal(input: Refusal, alreadySent = false) {
  const source = sourceId(input.clientIp);
  const settings = await getAnonymousPolicy();
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(736490, ${Buffer.from(source, "hex").readInt32BE()})`,
    );
    const [prior] = await tx
      .select()
      .from(limits)
      .where(eq(limits.source, source))
      .for("update");
    const now = Number(
      (
        await tx.execute(
          sql`SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms`,
        )
      ).rows[0]!.ms,
    );
    const at = new Date(now);
    const active = (prior?.limitedUntil?.getTime() ?? 0) > now;
    const [last] = prior
      ? await tx
          .select()
          .from(events)
          .where(eq(events.id, prior.episode))
          .for("update")
      : [];
    const current =
      last &&
      last.detailsJson.summaryType === "anonymous-episode" &&
      (active ||
        (!prior?.limitedUntil &&
          now - last.lastSeenAt.getTime() < SECURITY_AGGREGATION_WINDOW_MS))
        ? last
        : undefined;
    const bucket = Math.floor(now / SECURITY_AGGREGATION_WINDOW_MS);
    if (!current) {
      // Share the existing ceiling for new groups. Excess sources use the explicit
      // mixed-source overflow event instead of allocating unlimited IP rows.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(736482, ${bucket})`);
      const used = await tx.execute(
        sql`SELECT count(*)::int AS n FROM security_events WHERE aggregation_key >= ${`${bucket}:`} AND aggregation_key < ${`${bucket + 1}:`}`,
      );
      if (Number(used.rows[0]?.n) >= SECURITY_AGGREGATION_GROUP_LIMIT) {
        await tx
          .insert(events)
          .values({
            requestId: input.requestId,
            action: "audit.overflow",
            outcome: "summary",
            severity: "warning",
            isAlert: true,
            authSource: "mixed",
            peerIp: "multiple",
            clientIp: "multiple",
            ipSource: "not-retained",
            method: "MULTIPLE",
            route: "/[multiple]",
            detailsJson: {
              sourceDetailsTruncated: true,
              aggregationWindowMinutes: 5,
            },
            aggregationKey: `${bucket}:overflow`,
          })
          .onConflictDoUpdate({
            target: events.aggregationKey,
            set: {
              occurrenceCount: sql`${events.occurrenceCount}+1`,
              lastSeenAt: sql`clock_timestamp()`,
            },
          });
        return {
          status: 429,
          retryAfter: Math.ceil(
            ((bucket + 1) * SECURITY_AGGREGATION_WINDOW_MS - now) / 1000,
          ),
        };
      }
      await tx.execute(sql`DELETE FROM security_anonymous_limits WHERE source IN
        (SELECT source FROM security_anonymous_limits WHERE expires < now() ORDER BY expires LIMIT 20 FOR UPDATE SKIP LOCKED)`);
    }
    const recent = (prior?.recent ?? []).filter(
      (t) => t > now - settings.windowSeconds * 1000,
    );
    if (!active) recent.push(now);
    const hit = !active && recent.length >= settings.threshold;
    const repeated =
      !!prior?.lastLimit && now - prior.lastLimit.getTime() < DAY;
    const until = active
      ? prior!.limitedUntil!
      : hit
        ? new Date(
            now +
              (repeated ? settings.repeatMinutes : settings.blockMinutes) *
                60000,
          )
        : null;
    const status = active && !alreadySent ? 429 : input.status;
    const summary: Summary = current
      ? (current.detailsJson as Summary)
      : { summaryType: "anonymous-episode", samples: [], counts: {}, other: 0 };
    summary.counts[status] = (summary.counts[status] ?? 0) + 1;
    if (hit)
      Object.assign(summary, {
        limitedUntil: until!.toISOString(),
        limitStarted: at.toISOString(),
        repeated,
        threshold: settings.threshold,
        windowSeconds: settings.windowSeconds,
      });
    const sample = summary.samples.find(
      (s) =>
        s.route === input.route &&
        s.method === input.method &&
        s.status === status &&
        s.agent === input.userAgent &&
        isDeepStrictEqual(s.targets, input.targets),
    );
    if (sample) {
      sample.count++;
      sample.last = at.toISOString();
    } else if (summary.samples.length < 100)
      summary.samples.push({
        method: input.method,
        route: input.route,
        status,
        agent: input.userAgent,
        requestId: input.requestId,
        at: at.toISOString(),
        last: at.toISOString(),
        count: 1,
        targets: input.targets,
      });
    else summary.other++;
    const common = {
      detailsJson: summary,
      isAlert: !!until,
      severity: until ? (summary.repeated ? "high" : "warning") : "info",
      reason: until ? "anonymous_rate_limit" : "anonymous_requests",
    };
    let episode = current?.id;
    if (current) {
      await tx
        .update(events)
        .set({
          ...common,
          occurrenceCount: sql`${events.occurrenceCount}+1`,
          lastSeenAt: sql`GREATEST(clock_timestamp(), ${events.lastSeenAt} + interval '1 microsecond')`,
        })
        .where(eq(events.id, current.id));
    } else {
      const [added] = await tx
        .insert(events)
        .values({
          ...common,
          requestId: input.requestId,
          action: "access.denied",
          outcome: "denied",
          authSource: "anonymous",
          peerIp: input.peerIp,
          clientIp: input.clientIp,
          ipSource: input.ipSource,
          userAgent: input.userAgent,
          method: input.method,
          route: input.route,
          statusCode: status,
          createdAt: at,
          lastSeenAt: at,
          aggregationKey: `${bucket}:anon:${input.requestId}`,
        })
        .returning({ id: events.id });
      episode = added!.id;
    }
    const state = {
      episode: episode!,
      recent: until ? [] : recent,
      limitedUntil: until,
      lastLimit: hit ? at : (prior?.lastLimit ?? null),
      expires: new Date(now + DAY),
    };
    await tx
      .insert(limits)
      .values({ source, ...state })
      .onConflictDoUpdate({ target: limits.source, set: state });
    return {
      status,
      retryAfter: active ? Math.ceil((until!.getTime() - now) / 1000) : 0,
    };
  });
}

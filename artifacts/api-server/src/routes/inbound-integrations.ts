import { applyPageFieldDefaults } from "../lib/page-field-defaults";
import { logger } from "../lib/logger";
import { unresolvedInboundDelivery } from "../lib/inbound-attention";
import { createRecordRelationSelections, validateVisibleSelection } from "../lib/record-relation-selections";
import { randomBytes } from "crypto";
import { guardedRelationRequiresFieldSurface } from "../lib/relation-selection-integrity";
import { lookup } from "dns/promises";
import { request as httpsRequest } from "https";
import { Router, type IRouter, type Request } from "express";
import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import {
  db,
  inboundIntegrationsTable,
  inboundMappingVersionsTable,
  inboundDeliveriesTable,
  inboundDeliveryStepLogsTable,
  inboundExternalObjectMappingsTable,
  usersTable,
  rolesTable,
  userRolesTable,
  entityRecordsTable,
  entityFieldsTable,
  entityStatusesTable,
  pageFieldsTable,
  pageRecordValuesTable,
  relationsTable,
  recordLinksTable,
  auditLogTable,
  modulesTable,
  googleDriveFoldersTable,
  type InsertAuditLog,
} from "@workspace/db";
import { requireAuth, invalidateUserAliveCache } from "../middlewares/auth";
import { invalidateAgentCache } from "../lib/aiAgentAuth";
import {
  requireAdmin,
  getPermissions,
  getUserRoleIds,
  effectiveRecordPerm,
  effectiveScopeFor,
  mostPermissiveFieldPerm,
  resolveFieldAccess,
} from "../middlewares/permissions";
import { fieldAccessContext, validateValues, validateUserRefs, checkDependentValues, checkValidationRules, checkUniqueKeys, checkImmutableFields, type DbExecutor } from "./records";
import { isRecordOwned } from "./own-scope";
import { validatePageValues } from "./page-fields";
import { lockAndValidateGdriveFileReferences } from "../lib/gdrive-file-reference-lock";
import { getAccessToken, getConnection, isGoogleDriveModuleEnabled, uploadToFolder, getDriveFileMetadata, trashDriveFile } from "../lib/googleDrive";
import type { FileFieldConfig, DriveNameSection } from "@workspace/db";
import { inboundSelectValue, normalizeInboundSelects } from "../lib/inbound-select";
import { userSearchRules, omitSkippedUserReferences, inboundFileEntries, validateInboundMapping, resolveInboundValue, readInboundPath, type InboundMatch, type InboundStep } from "../lib/inbound-mapping";
import { INBOUND_SECRET_PREFIX, classifyInboundDuplicate, hashInboundSecret, parseInboundBearer } from "../lib/inbound-auth";
import { inboundSafetyIssues, inboundEventAllowed, inboundRoleIsPrivileged, isInboundGuestRole } from "../lib/inbound-safety";
import {
  UpdateInboundDeliveryAttentionBody,
  UpdateInboundDeliveryAttentionParams,
} from "@workspace/api-zod";
import { AUDIT_CREATED, auditStr, diffValues } from "./audit-log";
import {
  emitEvent,
  EVENT_PAGE_FIELD_SAVED,
  EVENT_RECORD_CREATED,
  EVENT_RECORD_UPDATED,
  EVENT_USER_CREATED,
  type EventInput,
} from "../lib/events";

const adminRouter: IRouter = Router();
// A machine key must never manage integrations, even if its role was misconfigured.
adminRouter.use(["/inbound-integrations", "/inbound-deliveries"], requireAuth, (req, res, next) => {
  if (req.user?.agentId) { res.status(403).json({ error: "Machine keys cannot manage inbound integrations" }); return; }
  next();
});
export const inboundWebhookRouter: IRouter = Router();
export const INBOUND_INTEGRATIONS_MODULE_KEY = "inbound_integrations";
const makeSecret = () => {
  const plainSecret = INBOUND_SECRET_PREFIX + randomBytes(32).toString("base64url");
  return { plainSecret, tokenHash: hashInboundSecret(plainSecret), tokenPrefix: `${plainSecret.slice(0, 12)}…` };
};
const int = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const errorMessage = (err: unknown) => err instanceof Error ? err.message.slice(0, 1000) : "Inbound processing failed";

async function validateRoleIds(roleIds: number[]): Promise<string | null> {
  const unique = [...new Set(roleIds)];
  if (unique.length === 0) return "At least one role is required";
  const rows = await db.select({ id: rolesTable.id, permissions: rolesTable.permissionsJson }).from(rolesTable).where(inArray(rolesTable.id, unique));
  if (rows.some((r) => inboundRoleIsPrivileged(r.permissions))) return "Administrative roles are forbidden for integrations";
  const found = new Set(rows.map((r) => r.id));
  return unique.find((id) => !found.has(id)) == null ? null : "Role not found";
}

adminRouter.get("/inbound-integrations", requireAuth, requireAdmin("inboundIntegrations"), async (_req, res) => {
  const rows = await db.select().from(inboundIntegrationsTable).where(isNull(inboundIntegrationsTable.deletedAt)).orderBy(desc(inboundIntegrationsTable.createdAt));
  res.json(await Promise.all(rows.map(async ({ tokenHash: _secretHash, ...row }) =>
    ({ ...row, securityIssues: await inboundSafetyIssues(row) }))));
});

adminRouter.post("/inbound-integrations", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const [module] = await db.select().from(modulesTable).where(eq(modulesTable.moduleKey, INBOUND_INTEGRATIONS_MODULE_KEY));
  if (!module?.isEnabled) { res.status(403).json({ error: "Inbound integrations module is disabled" }); return; }
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const roleIds: number[] = Array.isArray(req.body?.roleIds) ? req.body.roleIds.map(Number).filter((n: number) => Number.isInteger(n)) : [];
  if (!name || roleIds.length === 0) { res.status(400).json({ error: "Name and roleIds are required" }); return; }
  const roleError = await validateRoleIds(roleIds);
  if (roleError) { res.status(400).json({ error: roleError }); return; }
  const secret = makeSecret();
  const created = await db.transaction(async (tx) => {
    const [user] = await tx.insert(usersTable).values({
      email: `inbound-${randomBytes(8).toString("hex")}@integrations.local`,
      passwordHash: null,
      firstName: name,
      lastName: "(Inbound integration)",
      roleId: roleIds[0]!,
    }).returning({ id: usersTable.id });
    if (!user) throw new Error("Failed to create backing user");
    for (const roleId of [...new Set(roleIds.slice(1))]) await tx.insert(userRolesTable).values({ userId: user.id, roleId }).onConflictDoNothing();
    const [integration] = await tx.insert(inboundIntegrationsTable).values({
      name, userId: user.id, roleId: roleIds[0]!, tokenHash: secret.tokenHash, tokenPrefix: secret.tokenPrefix,
      maxBodyBytes: Math.min(5_000_000, Math.max(1024, int(req.body?.maxBodyBytes) ?? 1_048_576)),
    }).returning();
    return integration!;
  });
  res.status(201).json({ ...created, plainSecret: secret.plainSecret });
});

adminRouter.get("/inbound-integrations/errors", requireAuth, requireAdmin("inboundIntegrations"), async (req, res) => {
  const limit = Math.min(100, Math.max(1, int(req.query.limit) ?? 25));
  const rows = await db.select().from(inboundDeliveriesTable)
    .where(unresolvedInboundDelivery()).orderBy(desc(inboundDeliveriesTable.receivedAt)).limit(limit);
  res.json({ unresolved: rows.length, items: rows });
});

// Keep retained evidence in the database, but do not expose deleted configurations
// through the normal workspace or allow writes to resurrect them.
adminRouter.use("/inbound-integrations/:id", requireAuth, requireAdmin("inboundIntegrations"), async (req, res, next) => {
  // Named collection routes (e.g. analyze-sample) share this prefix; they are not integrations.
  if (!/^\d+$/.test(String(req.params.id))) { next(); return; }
  const id = int(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const [row] = await db.select({ deletedAt: inboundIntegrationsTable.deletedAt })
    .from(inboundIntegrationsTable).where(eq(inboundIntegrationsTable.id, id));
  if (!row || row.deletedAt) { res.status(404).json({ error: "Integration not found" }); return; }
  next();
});

adminRouter.get("/inbound-integrations/:id", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const id = int(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const [integration] = await db.select().from(inboundIntegrationsTable).where(eq(inboundIntegrationsTable.id, id));
  if (!integration) { res.status(404).json({ error: "Integration not found" }); return; }
  const [versions, deliveries, roleRows] = await Promise.all([
    db.select().from(inboundMappingVersionsTable).where(eq(inboundMappingVersionsTable.integrationId, id)).orderBy(desc(inboundMappingVersionsTable.version)),
    db.select().from(inboundDeliveriesTable).where(eq(inboundDeliveriesTable.integrationId, id)).orderBy(desc(inboundDeliveriesTable.receivedAt)).limit(100),
    db.select({ roleId: userRolesTable.roleId }).from(userRolesTable).where(eq(userRolesTable.userId, integration.userId)),
  ]);
  const { tokenHash: _secretHash, ...publicIntegration } = integration;
  res.json({ ...publicIntegration, securityIssues: await inboundSafetyIssues(integration),
    roleIds: [...new Set([integration.roleId, ...roleRows.map((r) => r.roleId)])], versions, deliveries });
});

adminRouter.put("/inbound-integrations/:id", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const id = int(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const [existing] = await db.select().from(inboundIntegrationsTable).where(eq(inboundIntegrationsTable.id, id));
  if (!existing) { res.status(404).json({ error: "Integration not found" }); return; }
  const updates: Record<string, unknown> = {};
  if (typeof req.body?.name === "string" && req.body.name.trim()) updates.name = req.body.name.trim();
  if (typeof req.body?.isActive === "boolean") updates.isActive = req.body.isActive;
  if (req.body?.maxBodyBytes != null) updates.maxBodyBytes = Math.min(5_000_000, Math.max(1024, int(req.body.maxBodyBytes) ?? 1_048_576));
  const roleIds: number[] | null = Array.isArray(req.body?.roleIds) ? req.body.roleIds.map(Number).filter((n: number) => Number.isInteger(n)) : null;
  if (roleIds) {
    const roleError = await validateRoleIds(roleIds);
    if (roleError) { res.status(400).json({ error: roleError }); return; }
    updates.roleId = roleIds[0]!;
  }
  const updated = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(inboundIntegrationsTable)
      .where(eq(inboundIntegrationsTable.id, id)).for("update");
    if (!current || current.deletedAt) return null;
    if (roleIds) {
      await tx.update(usersTable).set({ roleId: roleIds[0]! }).where(eq(usersTable.id, existing.userId));
      await tx.delete(userRolesTable).where(eq(userRolesTable.userId, existing.userId));
      for (const roleId of [...new Set(roleIds.slice(1))]) await tx.insert(userRolesTable).values({ userId: existing.userId, roleId }).onConflictDoNothing();
    }
    if (updates.name) await tx.update(usersTable).set({ firstName: String(updates.name) }).where(eq(usersTable.id, existing.userId));
    if (updates.isActive != null) await tx.update(usersTable).set({ isActive: Boolean(updates.isActive) }).where(eq(usersTable.id, existing.userId));
    const [row] = await tx.update(inboundIntegrationsTable).set(updates).where(eq(inboundIntegrationsTable.id, id)).returning();
    return row;
  });
  if (!updated) { res.status(404).json({ error: "Integration not found" }); return; }
  res.json(updated);
});

adminRouter.delete("/inbound-integrations/:id", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const id = int(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const [existing] = await db.select().from(inboundIntegrationsTable).where(eq(inboundIntegrationsTable.id, id));
  if (!existing) { res.status(404).json({ error: "Integration not found" }); return; }
  await db.transaction(async (tx) => {
    await tx.update(inboundIntegrationsTable).set({ isActive: false, deletedAt: new Date() })
      .where(eq(inboundIntegrationsTable.id, id));
    await tx.update(usersTable).set({ isActive: false, passwordHash: null, sessionVersion: sql`${usersTable.sessionVersion} + 1` })
      .where(eq(usersTable.id, existing.userId));
  });
  invalidateUserAliveCache(existing.userId);
  invalidateAgentCache();
  res.json({ success: true });
});

adminRouter.post("/inbound-integrations/:id/regenerate-secret", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const id = int(req.params.id); if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const secret = makeSecret();
  const [row] = await db.update(inboundIntegrationsTable).set({ tokenHash: secret.tokenHash, tokenPrefix: secret.tokenPrefix }).where(eq(inboundIntegrationsTable.id, id)).returning();
  if (!row) { res.status(404).json({ error: "Integration not found" }); return; }
  res.json({ ...row, plainSecret: secret.plainSecret });
});

adminRouter.post("/inbound-integrations/:id/mappings", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const integrationId = int(req.params.id); if (!integrationId) { res.status(400).json({ error: "Invalid id" }); return; }
  const checked = validateInboundMapping(req.body?.mapping ?? req.body);
  if (!checked.ok) { res.status(400).json({ error: "Invalid mapping", details: checked.errors }); return; }
  const [latest] = await db.select({ version: inboundMappingVersionsTable.version }).from(inboundMappingVersionsTable)
    .where(eq(inboundMappingVersionsTable.integrationId, integrationId)).orderBy(desc(inboundMappingVersionsTable.version)).limit(1);
  const [row] = await db.insert(inboundMappingVersionsTable).values({
    integrationId, version: (latest?.version ?? 0) + 1, mappingJson: checked.mapping as unknown as Record<string, unknown>,
    createdBy: req.user!.userId,
  }).returning();
  res.status(201).json(row);
});

adminRouter.post("/inbound-integrations/:id/mappings/:versionId/publish", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const id = int(req.params.id), versionId = int(req.params.versionId);
  if (!id || !versionId) { res.status(400).json({ error: "Invalid id" }); return; }
  const [mapping] = await db.select().from(inboundMappingVersionsTable).where(and(eq(inboundMappingVersionsTable.id, versionId), eq(inboundMappingVersionsTable.integrationId, id)));
  if (!mapping) { res.status(404).json({ error: "Mapping not found" }); return; }
  const checked = validateInboundMapping(mapping.mappingJson);
  if (!checked.ok) { res.status(400).json({ error: "Mapping is no longer valid", details: checked.errors }); return; }
  const [integration] = await db.select().from(inboundIntegrationsTable).where(eq(inboundIntegrationsTable.id, id));
  if (!integration) { res.status(404).json({ error: "Integration not found" }); return; }
  const safety = await inboundSafetyIssues(integration, db, checked.mapping);
  if (safety.length) { res.status(400).json({ error: safety.join("; "), securityIssues: safety }); return; }
  await db.transaction(async (tx) => {
    await tx.update(inboundMappingVersionsTable).set({ state: "published", publishedAt: new Date() }).where(eq(inboundMappingVersionsTable.id, versionId));
    await tx.update(inboundIntegrationsTable).set({ publishedMappingVersionId: versionId }).where(eq(inboundIntegrationsTable.id, id));
  });
  const [published] = await db.select().from(inboundMappingVersionsTable).where(eq(inboundMappingVersionsTable.id, versionId));
  res.json(published);
});

adminRouter.post("/inbound-integrations/analyze-sample", requireAuth, requireAdmin("inboundIntegrations"), (req, res) => {
  const paths: { path: string; type: string; sample: unknown }[] = [];
  const walk = (value: unknown, path: string, depth: number) => {
    if (paths.length >= 500 || depth > 12) return;
    const type = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
    paths.push({ path: path || "$", type, sample: type === "object" || type === "array" ? undefined : value });
    if (Array.isArray(value)) value.slice(0, 3).forEach((v, i) => walk(v, `${path}[${i}]`, depth + 1));
    else if (value && typeof value === "object") Object.entries(value).forEach(([k, v]) => walk(v, path ? `${path}.${k}` : k, depth + 1));
  };
  walk(req.body, "", 0); res.json({ paths });
});

adminRouter.post("/inbound-integrations/:id/dry-run", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const integrationId = int(req.params.id);
  const mappingVersionId = int(req.body?.mappingVersionId);
  if (!integrationId || !mappingVersionId || req.body?.sample === undefined) { res.status(400).json({ error: "mappingVersionId and sample are required" }); return; }
  const [mapping] = await db.select().from(inboundMappingVersionsTable).where(and(eq(inboundMappingVersionsTable.id, mappingVersionId), eq(inboundMappingVersionsTable.integrationId, integrationId)));
  if (!mapping) { res.status(404).json({ error: "Mapping not found" }); return; }
  const checked = validateInboundMapping(mapping.mappingJson);
  if (!checked.ok) { res.status(400).json({ error: "Invalid mapping", details: checked.errors }); return; }
  // Only normalized examples belong in test history, including from older clients.
  if (!inboundEventAllowed(checked.mapping, req.body.sample)) {
    res.status(400).json({ error: "Проверьте поле event в теле запроса и список разрешённых событий. Повторите анализ JSON." }); return;
  }
  const sampleText = JSON.stringify(req.body.sample, (key, value) =>
    /^(headers|authorization|proxy-authorization|cookie|set-cookie|x-api-key)$/i.test(key) ? undefined : value);
  const [delivery] = await db.insert(inboundDeliveriesTable).values({
    integrationId, mappingVersionId, eventId: `dry-run:${randomBytes(12).toString("hex")}`,
    payloadHash: hashInboundSecret(sampleText), payloadJson: JSON.parse(sampleText),
    status: "processing", processingStartedAt: new Date(), attemptCount: 1,
  }).returning();
  await processDelivery(delivery!.id, true);
  const [result] = await db.select().from(inboundDeliveriesTable).where(eq(inboundDeliveriesTable.id, delivery!.id));
  const steps = await db.select().from(inboundDeliveryStepLogsTable).where(eq(inboundDeliveryStepLogsTable.deliveryId, delivery!.id)).orderBy(inboundDeliveryStepLogsTable.id);
  res.json({ delivery: result, steps, dryRun: true });
});

adminRouter.post("/inbound-deliveries/:id/reprocess", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const id = int(req.params.id); if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const [current] = await db.select({ status: inboundDeliveriesTable.status, integrationId: inboundDeliveriesTable.integrationId }).from(inboundDeliveriesTable).where(eq(inboundDeliveriesTable.id, id));
  if (!current) { res.status(404).json({ error: "Delivery not found" }); return; }
  const [owner] = await db.select({ deletedAt: inboundIntegrationsTable.deletedAt }).from(inboundIntegrationsTable)
    .where(eq(inboundIntegrationsTable.id, current.integrationId));
  if (!owner || owner.deletedAt) { res.status(410).json({ error: "Integration deleted; delivery cannot be reprocessed" }); return; }
  if (current.status === "processing") { res.status(409).json({ error: "Delivery is currently processing" }); return; }
  const testOnly = req.body?.dryRun === true;
  const [row] = await db.update(inboundDeliveriesTable)
    .set({
      status: testOnly ? "processing" : "queued",
      ...(testOnly ? {attemptCount: sql`${inboundDeliveriesTable.attemptCount} + 1`} : {}),
      errorCode: null,
      errorMessage: null,
      completedAt: null,
      processingStartedAt: testOnly ? new Date() : null,
      attentionDismissedAt: null,
    })
    // Recheck the snapshot state: a worker may claim/complete between the
    // read above and this reset, and resetting that newer state would replay it.
    .where(and(eq(inboundDeliveriesTable.id, id), eq(inboundDeliveriesTable.status, current.status)))
    .returning();
  if (!row) {
    const [latest] = await db.select({ id: inboundDeliveriesTable.id }).from(inboundDeliveriesTable).where(eq(inboundDeliveriesTable.id, id));
    if (!latest) { res.status(404).json({ error: "Delivery not found" }); return; }
    res.status(409).json({ error: "Delivery state changed; it was not reprocessed" });
    return;
  }
  if (testOnly) {
    void processDelivery(id, true).catch(() => {});
  } else {
    void recoverInboundDeliveries(1).catch(() => {});
  }
  res.status(202).json(row);
});

adminRouter.put("/inbound-deliveries/:id/attention", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const params = UpdateInboundDeliveryAttentionParams.safeParse(req.params);
  const body = UpdateInboundDeliveryAttentionBody.safeParse(req.body);
  if (!params.success || !Number.isInteger(params.data.id) || !body.success) {
    res.status(400).json({ error: "Invalid delivery attention request" });
    return;
  }
  const [row] = await db.update(inboundDeliveriesTable)
    .set({ attentionDismissedAt: body.data.dismissed ? new Date() : null })
    .where(and(
      eq(inboundDeliveriesTable.id, params.data.id),
      eq(inboundDeliveriesTable.status, "failed"),
    ))
    .returning();
  if (row) {
    res.json(row);
    return;
  }
  const [current] = await db.select({ status: inboundDeliveriesTable.status })
    .from(inboundDeliveriesTable)
    .where(eq(inboundDeliveriesTable.id, params.data.id));
  if (!current) {
    res.status(404).json({ error: "Delivery not found" });
    return;
  }
  res.status(409).json({ error: "Only failed deliveries can change attention state" });
});

adminRouter.get("/inbound-deliveries/:id", requireAuth, requireAdmin("inboundIntegrations"), async (req, res): Promise<void> => {
  const id = int(req.params.id); if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const [delivery] = await db.select().from(inboundDeliveriesTable).where(eq(inboundDeliveriesTable.id, id));
  if (!delivery) { res.status(404).json({ error: "Delivery not found" }); return; }
  const steps = await db.select().from(inboundDeliveryStepLogsTable).where(eq(inboundDeliveryStepLogsTable.deliveryId, id)).orderBy(inboundDeliveryStepLogsTable.id);
  res.json({ ...delivery, steps });
});

inboundWebhookRouter.post("/api/webhooks/inbound/:integrationId", async (req, res): Promise<void> => {
  const integrationId = int(req.params.integrationId);
  const secret = parseInboundBearer(req.header("authorization"));
  if (!integrationId || !secret) { res.status(401).json({ error: "Invalid webhook credentials" }); return; }
  const [integration] = await db.select().from(inboundIntegrationsTable)
    .innerJoin(usersTable, eq(usersTable.id, inboundIntegrationsTable.userId))
    .where(and(eq(inboundIntegrationsTable.id, integrationId), eq(inboundIntegrationsTable.tokenHash, hashInboundSecret(secret))));
  if (!integration || !integration.inbound_integrations.isActive || !integration.users.isActive) { res.status(401).json({ error: "Invalid webhook credentials" }); return; }
  if (req.securityEvidence) {
    req.securityEvidence.actorUserId = integration.users.id;
    req.securityEvidence.integrationId = integrationId;
    req.securityEvidence.authSource = "integration";
  }
  if (!req.is("application/json")) { res.status(415).json({ error: "Content-Type must be application/json" }); return; }
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
  if (raw.length > integration.inbound_integrations.maxBodyBytes) { res.status(413).json({ error: "Webhook body is too large" }); return; }
  let payload: unknown;
  try { payload = JSON.parse(raw.toString("utf8")); } catch { res.status(400).json({ error: "Invalid JSON" }); return; }
  const eventId = (req.header("x-event-id") ?? "").trim();
  if (!eventId || eventId.length > 255) { res.status(400).json({ error: "A valid X-Event-Id header is required" }); return; }
  const safety = await inboundSafetyIssues(integration.inbound_integrations);
  if (safety.length) { res.status(403).json({ error: "Integration blocked by safety policy" }); return; }
  const [published] = await db.select().from(inboundMappingVersionsTable)
    .where(eq(inboundMappingVersionsTable.id, integration.inbound_integrations.publishedMappingVersionId!));
  const checked = validateInboundMapping(published?.mappingJson);
  if (!checked.ok || !inboundEventAllowed(checked.mapping, payload)) {
    res.status(422).json({ error: "Event is not allowed by the published mapping" }); return;
  }
  const payloadHash = hashInboundSecret(raw);
  try {
    const [delivery] = await db.insert(inboundDeliveriesTable).values({
      integrationId, eventId, payloadHash, payloadJson: payload, mappingVersionId: integration.inbound_integrations.publishedMappingVersionId, status: "queued",
    }).returning();
    void db.update(inboundIntegrationsTable).set({ lastUsedAt: new Date() }).where(eq(inboundIntegrationsTable.id, integrationId));
    res.status(202).json({ deliveryId: delivery!.id, status: "queued" });
    void recoverInboundDeliveries(1).catch(() => {});
  } catch (err) {
    const [existing] = await db.select().from(inboundDeliveriesTable).where(and(eq(inboundDeliveriesTable.integrationId, integrationId), eq(inboundDeliveriesTable.eventId, eventId)));
    if (!existing) throw err;
    if (classifyInboundDuplicate(existing.payloadHash, payloadHash) === "conflict") { res.status(409).json({ error: "Event id was already used with a different payload", deliveryId: existing.id }); return; }
    res.status(202).json({ deliveryId: existing.id, status: existing.status, duplicate: true });
  }
});

async function processDelivery(deliveryId: number, dryRun: boolean): Promise<void> {
  const [delivery] = await db.select().from(inboundDeliveriesTable).where(eq(inboundDeliveriesTable.id, deliveryId));
  if (!delivery) return;
  const [integration] = await db.select().from(inboundIntegrationsTable).where(eq(inboundIntegrationsTable.id, delivery.integrationId));
  if (!integration?.isActive || !delivery.mappingVersionId) {
    await failDelivery(deliveryId, "mapping_unavailable", "No active published mapping");
    return;
  }
  const [version] = await db.select().from(inboundMappingVersionsTable).where(eq(inboundMappingVersionsTable.id, delivery.mappingVersionId));
  const checked = validateInboundMapping(version?.mappingJson);
  if (!checked.ok) { await failDelivery(deliveryId, "mapping_invalid", checked.errors.join("; ")); return; }
  if (version?.integrationId !== integration.id || (!dryRun && version.state !== "published")) {
    await failDelivery(deliveryId, "mapping_invalid", "Mapping does not belong to this integration or is not published"); return;
  }
  const safety = await inboundSafetyIssues(integration, db, checked.mapping);
  if (safety.length || !inboundEventAllowed(checked.mapping, delivery.payloadJson)) {
    await failDelivery(deliveryId, "security_policy_blocked", safety.join("; ") || "Event is not allowed by this mapping"); return;
  }
  const authReq = { user: { userId: integration.userId, roleId: integration.roleId }, body: {}, params: {}, query: {} } as unknown as Request;
  let currentStepKey: string | null = null;
  const fileRun: FileRun = { attempts: 0, warnings: new Map() };
  const validatedStepKeys: string[] = [];
  const uploadedFileIds: string[] = [];
  let committed = false;
  try {
    const committedEvents = await db.transaction(async (tx) => {
      // Hold the delivery row for the entire business transaction. A stale-job
      // recovery UPDATE waits here and rechecks its status after commit, so a
      // long-running delivery cannot execute twice.
      const [lockedDelivery] = await tx.select({ status: inboundDeliveriesTable.status })
        .from(inboundDeliveriesTable)
        .where(eq(inboundDeliveriesTable.id, deliveryId))
        .for("update");
      if (!lockedDelivery || lockedDelivery.status !== "processing") return [] as EventInput[];
      // Recheck at the business-write boundary, not only when the webhook arrived.
      const [currentIntegration] = await tx.select().from(inboundIntegrationsTable)
        .where(eq(inboundIntegrationsTable.id, integration.id)).for("share");
      if (!currentIntegration?.isActive) throw new Error("Integration is disabled");
      const currentSafety = await inboundSafetyIssues(currentIntegration, tx, checked.mapping);
      if (currentSafety.length) throw new Error(currentSafety.join("; "));
      await lockInboundMapping(tx, checked.mapping.steps);
      const [backingUser] = await tx.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, integration.userId)).limit(1);
      const results = new Map<string, { id: number }>();
      const events: EventInput[] = [];
      let processedItems = 0;
      for (const step of checked.mapping.steps) {
        currentStepKey = step.key;
        const sources = step.source ? readInboundPath(delivery.payloadJson, step.source) : delivery.payloadJson;
        const items = Array.isArray(sources) && !(step.skipUserIfEmpty && !sources.length) ? sources : [sources];
        processedItems += items.length;
        if (processedItems > 500) throw new Error("Delivery exceeds the limit of 500 step executions");
        for (const source of items) await executeStep(tx, authReq, integration.id, deliveryId, step, source, results, events, dryRun, uploadedFileIds, backingUser?.email, fileRun);
        validatedStepKeys.push(step.key);
      }
      if (dryRun) throw new DryRunRollback();
      await tx.update(inboundDeliveriesTable).set({
        status: fileRun.warnings.size ? "completed_with_warnings" : "completed",
        completedAt: new Date(),
        errorCode: null,
        errorMessage: null,
      }).where(eq(inboundDeliveriesTable.id, deliveryId));
      return events;
    });
    committed = true;
    // Never seed dry runs, matched records or updates. Preserve explicit page mappings.
    for (const event of committedEvents) {
      if (event.eventName === EVENT_RECORD_CREATED && event.entityId && event.recordId) {
        await applyPageFieldDefaults(event.entityId, event.recordId, logger, true);
      }
    }
    if (committedEvents.length > 0) await emitEvent(committedEvents);
  } catch (err) {
    // Drive is outside the database transaction. Best-effort trash keeps failed
    // deliveries from accumulating orphaned app-owned files.
    if (!committed && uploadedFileIds.length) {
      try {
        const connection = await getConnection();
        if (connection?.refreshTokenEnc) {
          const token = await getAccessToken(connection);
          await Promise.all(uploadedFileIds.map(async (fileId) => {
            const metadata = await getDriveFileMetadata(token, fileId);
            await trashDriveFile(token, fileId, metadata.etag);
          }));
        }
      } catch { /* the delivery error remains authoritative; cleanup is retriable in Drive */ }
    }
    if (err instanceof DryRunRollback) {
      if (validatedStepKeys.length > 0) {
        await db.insert(inboundDeliveryStepLogsTable).values(validatedStepKeys.map((stepKey) => ({
          deliveryId, attemptNumber: delivery.attemptCount,
          stepKey,
          status: fileRun.warnings.has(stepKey) ? "completed_with_warnings" : "completed",
          action: fileRun.skippedUsers?.has(stepKey) ? "skipped" : "validated",
          message: [...(fileRun.selections?.get(stepKey) ?? []), ...(fileRun.warnings.get(stepKey) ?? []), ...(fileRun.skipped?.has(stepKey) ? [`Пропущено дублей: ${fileRun.skipped.get(stepKey)}`] : [])].join("\n") || "Dry run passed; changes rolled back",
        })));
      }
      await db.update(inboundDeliveriesTable).set({ status: fileRun.warnings.size ? "completed_with_warnings" : "completed", completedAt: new Date(), errorCode: "dry_run", errorMessage: "Validated successfully; changes rolled back" }).where(eq(inboundDeliveriesTable.id, deliveryId));
      return;
    }
    if (dryRun && validatedStepKeys.length > 0) {
      await db.insert(inboundDeliveryStepLogsTable).values(validatedStepKeys.map((stepKey) => ({
        deliveryId, attemptNumber: delivery.attemptCount,
        stepKey,
        status: fileRun.warnings.has(stepKey) ? "completed_with_warnings" : "completed",
        action: fileRun.skippedUsers?.has(stepKey) ? "skipped" : "validated",
        message: [...(fileRun.selections?.get(stepKey) ?? []), ...(fileRun.warnings.get(stepKey) ?? []), ...(fileRun.skipped?.has(stepKey) ? [`Пропущено дублей: ${fileRun.skipped.get(stepKey)}`] : [])].join("\n") || "Dry run step passed before a later step failed",
      })));
    }
    await failDelivery(deliveryId, "processing_failed", errorMessage(err), currentStepKey,
      currentStepKey ? fileRun.selections?.get(currentStepKey) : undefined);
  }
}

class DryRunRollback extends Error {}
type Executor = DbExecutor;

async function executeStep(
  tx: Executor,
  req: Request,
  integrationId: number,
  deliveryId: number,
  step: InboundStep,
  source: unknown,
  results: Map<string, { id: number }>,
  events: EventInput[],
  dryRun = false,
  _uploadedFileIds: string[] = [],
  integrationEmail?: string,
  fileRun: FileRun = { attempts: 0, warnings: new Map() },
): Promise<void> {
  step = omitSkippedUserReferences(step, fileRun.skippedUsers);
  if (step.target.kind === "user") {
    await executeUserStep(tx, req, integrationId, deliveryId, step, source, results, events, fileRun);
    return;
  }
  if (step.target.kind === "page") {
    await executePageStep(tx, req, integrationId, deliveryId, step, source, results, events);
    return;
  }
  const entityId = step.target.entityId;
  const fields = await tx.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.entityId, entityId), eq(entityFieldsTable.isActive, true)));
  const perms = await getPermissions(req);
  const rp = await effectiveRecordPerm(req, perms, entityId, step.target.pageId);
  const access = await fieldAccessContext(req, entityId, fields, step.target.pageId);
  const values = Object.fromEntries(Object.entries(step.values ?? {}).map(([k, v]) => [k, resolveInboundValue(v, source, results)]));
  // Check all declared destinations before touching an untrusted URL.
  for (const key of [...Object.keys(values), ...(step.files ?? []).map((file) => file.fieldKey)]) {
    if (!access.editable.has(key)) throw new Error(`Step ${step.key}: field ${key} is not editable`);
  }
  // The mapping's entity/relation locks serialize deliveries. Query within the
  // transaction so earlier products in this same array are also visible.
  if (step.operation === 'create' && step.skipDuplicate) {
    const {fieldKey, relationId} = step.skipDuplicate;
    const link = step.links?.find(l => l.relationId === relationId);
    const parentId = link && results.get(link.toStep)?.id;
    const relationField = fields.find(f => f.fieldType === 'relation' && f.relationConfigJson?.relationId === relationId && access.editable.has(f.fieldKey));
    const name = inboundSelectValue(fields.find(f => f.fieldKey === fieldKey), values[fieldKey]);
    if (!parentId || !relationField || (!perms.superAdmin && (!rp?.create || !rp.view))) throw Error(`Шаг ${step.key}: нет доступа к проверке дублей`);
    if (typeof name !== 'string' || !name.trim()) throw Error(`Шаг ${step.key}: заполните ${fieldKey}`);
    const [relation] = await tx.select().from(relationsTable).where(eq(relationsTable.id,relationId));
    if (!relation || relation.sourceEntityId === relation.targetEntityId || ![relation.sourceEntityId,relation.targetEntityId].includes(entityId)) throw Error('Некорректная связь для проверки дублей');
    const forward = relation.sourceEntityId === entityId;
    await validateVisibleSelection(tx, req, forward ? relation.targetEntityId : relation.sourceEntityId, [parentId]);
    const [duplicate] = await tx.select({id:entityRecordsTable.id}).from(entityRecordsTable)
      .innerJoin(recordLinksTable, eq(entityRecordsTable.id, forward ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId))
      .where(and(eq(recordLinksTable.relationId,relationId),
        eq(forward ? recordLinksTable.targetRecordId : recordLinksTable.sourceRecordId,parentId),
        eq(entityRecordsTable.entityId,entityId),
        sql`${entityRecordsTable.valuesJson} ->> ${fieldKey} = ${name}`))
      .orderBy(entityRecordsTable.id).limit(1);
    if (duplicate) {
      await validateVisibleSelection(tx,req,entityId,[duplicate.id]);
      results.delete(step.key);
      fileRun.skipped ??= new Map();
      fileRun.skipped.set(step.key,(fileRun.skipped.get(step.key) ?? 0) + 1);
      await logStep(tx,deliveryId,step.key,'completed','skipped',duplicate.id,'Совпадение по связи и полю. Запись пропущена без изменений.');
      return;
    }
  }
  let existing = await findMatch(tx, integrationId, step, source, results, access.hidden, fields);
  if (step.operation === "find") {
    if (!existing) throw new Error(`Step ${step.key}: record not found`);
    results.set(step.key, { id: existing.id });
    await logStep(tx, deliveryId, step.key, "completed", "found", existing.id);
    return;
  }
  let pendingLinks = step.links;
  const action = existing ? "update" : "create";
  if (step.operation === "update" && !existing) throw new Error(`Step ${step.key}: record not found`);
  if (step.operation === "create" && existing) throw new Error(`Step ${step.key}: record already exists`);
  if (rp?.[action] !== true && !perms.superAdmin) throw new Error(`Step ${step.key}: role cannot ${action} records`);
  if (existing) {
    if (step.updateOnMatch === false && (step.operation === "upsert" || step.operation === "update")) {
      results.set(step.key, { id: existing.id });
      await logStep(tx, deliveryId, step.key, "completed", "found", existing.id);
      return;
    }
    const relatedIds = (step.links ?? []).map((link) => results.get(link.toStep)?.id).filter((id): id is number => id != null);
    const lockIds = [...new Set([existing.id, ...relatedIds])].sort((a, b) => a - b);
    const lockedRows = await tx.select().from(entityRecordsTable)
      .where(inArray(entityRecordsTable.id, lockIds))
      .orderBy(entityRecordsTable.id)
      .for("update");
    const locked = lockedRows.find((record) => record.id === existing!.id && record.entityId === entityId && record.archivedAt == null);
    if (!locked) throw new Error(`Step ${step.key}: record disappeared during update`);
    existing = locked;
    const scope = await effectiveScopeFor(req, perms, entityId, step.target.pageId);
    if (scope.scope === "own" && !(await isRecordOwned(entityId, existing, scope.scopeFieldKeys, req.user!.userId, fields, tx))) throw new Error(`Step ${step.key}: record is outside row scope`);
    const previous = (existing.valuesJson as Record<string, unknown>) ?? {};
    normalizeInboundSelects(fields, values);
    Object.assign(values, await resolveInboundFiles(tx, step, source, fields, { ...previous, ...values }, dryRun, _uploadedFileIds, integrationEmail, fileRun, previous));
    const merged = { ...previous, ...values };
    const validated = validateValues(fields, merged, await isGoogleDriveModuleEnabled(), previous);
    if ("error" in validated) throw new Error(validated.error);
    const err = await validateFinal(tx, entityId, fields, validated.values, existing.id, previous);
    if (err) throw new Error(err);
    const changes = diffValues(previous, validated.values, fields.map((field) => field.fieldKey));
    const [row] = await tx.update(entityRecordsTable).set({
      valuesJson: validated.values,
      version: sql`${entityRecordsTable.version} + 1`,
    }).where(eq(entityRecordsTable.id, existing.id)).returning({
      id: entityRecordsTable.id,
      version: entityRecordsTable.version,
    });
    if (changes.length > 0) {
      await tx.insert(auditLogTable).values(changes.map((change) => ({
        entityId,
        recordId: row!.id,
        ...change,
        userId: req.user!.userId,
      })));
    }
    events.push({
      eventName: EVENT_RECORD_UPDATED,
      entityId,
      recordId: row!.id,
      payload: { actorUserId: req.user!.userId, changedFields: changes.map((change) => change.fieldKey), version: row!.version },
    });
    results.set(step.key, row!); await logStep(tx, deliveryId, step.key, "completed", "updated", row!.id, fileRun.warnings.get(step.key)?.join("; "));
  } else {
    // A required relation is a field selection, not an unrestricted raw link.
    const required = fields.filter(f => f.fieldType === 'relation' && f.isRequired);
    const selections = required.map(field => {
      const links = (step.links ?? []).filter(l => l.relationId === field.relationConfigJson?.relationId);
      if (!links.length || !access.editable.has(field.fieldKey)) throw Error(`Шаг ${step.key}: нужна доступная связь ${field.fieldKey}`);
      const linkedRecordIds = links.map(link => {
        const id = results.get(link.toStep)?.id;
        if (!id) throw Error(`Шаг ${step.key}: нет результата ${link.toStep}`);
        return id;
      });
      return {fieldKey: field.fieldKey, linkedRecordIds};
    });
    pendingLinks = step.links?.filter(l => !required.some(f => f.relationConfigJson?.relationId === l.relationId));
    normalizeInboundSelects(fields, values);
    Object.assign(values, await resolveInboundFiles(tx, step, source, fields, values, dryRun, _uploadedFileIds, integrationEmail, fileRun));
    const validated = validateValues(fields, values, await isGoogleDriveModuleEnabled());
    if ("error" in validated) throw new Error(validated.error);
    const err = await validateFinal(tx, entityId, fields, validated.values);
    if (err) throw new Error(err);
    const [defaultStatus] = await tx.select({ id: entityStatusesTable.id }).from(entityStatusesTable)
      .where(and(eq(entityStatusesTable.entityId, entityId), eq(entityStatusesTable.isDefault, true))).limit(1);
    const [row] = await tx.insert(entityRecordsTable).values({
      entityId,
      valuesJson: validated.values,
      statusId: defaultStatus?.id ?? null,
      statusChangedAt: new Date(),
    }).returning({ id: entityRecordsTable.id, version: entityRecordsTable.version, statusId: entityRecordsTable.statusId });
    const touched = await createRecordRelationSelections(tx, req, entityId, row!.id, selections);
    for (const target of touched) events.push({
      eventName: EVENT_RECORD_UPDATED, entityId: target.entityId, recordId: target.id,
      payload: {actorUserId: req.user!.userId, changedFields: [], version: target.version},
    });
    const entries: InsertAuditLog[] = fields.flatMap((field) => {
      const value = auditStr(validated.values[field.fieldKey]);
      return value == null ? [] : [{ entityId, recordId: row!.id, fieldKey: field.fieldKey, oldValue: null, newValue: value, userId: req.user!.userId }];
    });
    if (entries.length === 0) entries.push({ entityId, recordId: row!.id, fieldKey: AUDIT_CREATED, oldValue: null, newValue: null, userId: req.user!.userId });
    await tx.insert(auditLogTable).values(entries);
    events.push({
      eventName: EVENT_RECORD_CREATED,
      entityId,
      recordId: row!.id,
      payload: { actorUserId: req.user!.userId, statusId: row!.statusId, version: row!.version },
    });
    results.set(step.key, row!); await logStep(tx, deliveryId, step.key, "completed", "created", row!.id, fileRun.warnings.get(step.key)?.join("; "));
  }
  await applyStepLinks(tx, req, {...step, links: pendingLinks}, results, events);
  const external = step.externalId;
  if (external) {
    const externalId = String(resolveInboundValue(external.value, source, results) ?? "").trim();
    if (externalId) await tx.insert(inboundExternalObjectMappingsTable).values({ integrationId, objectType: external.objectType, externalId, targetKind: "entity", targetId: results.get(step.key)!.id })
      .onConflictDoUpdate({ target: [inboundExternalObjectMappingsTable.integrationId, inboundExternalObjectMappingsTable.objectType, inboundExternalObjectMappingsTable.externalId], set: { targetId: results.get(step.key)!.id } });
  }
}

/** Link only fixed schema relations to records created/found by earlier steps. */
async function applyStepLinks(tx: Executor, req: Request, step: InboundStep, results: Map<string, { id: number }>, events: EventInput[]): Promise<void> {
  const sourceId = results.get(step.key)?.id;
  if (!sourceId) return;
  const perms = await getPermissions(req);
  for (const link of step.links ?? []) {
    const targetId = results.get(link.toStep)?.id;
    if (!targetId) throw new Error(`Step ${step.key}: link target result is missing`);
    const [relation] = await tx.select().from(relationsTable).where(eq(relationsTable.id, link.relationId)).limit(1);
    if (!relation) throw new Error(`Step ${step.key}: relation ${link.relationId} does not exist`);
    if (await guardedRelationRequiresFieldSurface(tx, relation.id)) throw new Error(`Step ${step.key}: configured relation selections require the related-link field endpoint`);
    let sourceRecordId: number;
    let targetRecordId: number;
    let sourceEntityId: number;
    let targetEntityId: number;
    if (relation.sourceEntityId === step.target.entityId) {
      sourceRecordId = sourceId; targetRecordId = targetId; sourceEntityId = relation.sourceEntityId; targetEntityId = relation.targetEntityId;
    } else if (relation.targetEntityId === step.target.entityId) {
      sourceRecordId = targetId; targetRecordId = sourceId; sourceEntityId = relation.sourceEntityId; targetEntityId = relation.targetEntityId;
    } else throw new Error(`Step ${step.key}: relation does not belong to its entity`);
    const [target] = await tx.select({ id: entityRecordsTable.id, entityId: entityRecordsTable.entityId }).from(entityRecordsTable)
      .where(and(eq(entityRecordsTable.id, targetRecordId), sql`${entityRecordsTable.archivedAt} is null`)).limit(1);
    if (!target || target.entityId !== targetEntityId) throw new Error(`Step ${step.key}: relation target has wrong entity`);
    const sourcePerm = await effectiveRecordPerm(req, perms, sourceEntityId);
    const targetPerm = await effectiveRecordPerm(req, perms, targetEntityId);
    if (!perms.superAdmin && (sourcePerm?.update !== true || targetPerm?.view !== true)) throw new Error(`Step ${step.key}: role cannot link these records`);
    // Existing exact links are a no-op. Cardinality constraints remain enforced
    // by the existing database constraints and roll back the whole delivery.
    const inserted = await tx.insert(recordLinksTable).values({
      relationId: relation.id, relationType: relation.relationType, sourceRecordId, targetRecordId,
    }).onConflictDoNothing().returning({ id: recordLinksTable.id });
    if (inserted.length > 0) {
      const touchedIds = [...new Set([sourceRecordId, targetRecordId])].sort((a, b) => a - b);
      const versions = await tx.update(entityRecordsTable).set({
        version: sql`${entityRecordsTable.version} + 1`,
      }).where(inArray(entityRecordsTable.id, touchedIds)).returning({
        id: entityRecordsTable.id,
        entityId: entityRecordsTable.entityId,
        version: entityRecordsTable.version,
      });
      events.push(...versions.map((record) => ({
        eventName: EVENT_RECORD_UPDATED,
        entityId: record.entityId,
        recordId: record.id,
        payload: { actorUserId: req.user!.userId, changedFields: [], version: record.version },
      })));
    }
  }
}

async function executePageStep(tx: Executor, req: Request, integrationId: number, deliveryId: number, step: InboundStep, source: unknown, results: Map<string, { id: number }>, events: EventInput[]) {
  if (step.target.kind !== "page") return;
  const { entityId, pageId } = step.target;
  if (pageId == null) throw new Error(`Step ${step.key}: pageId is required`);
  const entityFields = await tx.select().from(entityFieldsTable).where(and(eq(entityFieldsTable.entityId, entityId), eq(entityFieldsTable.isActive, true)));
  const entityAccess = await fieldAccessContext(req, entityId, entityFields, pageId);
  const host = await findMatch(tx, integrationId, step, source, results, entityAccess.hidden, entityFields);
  if (!host) throw new Error(`Step ${step.key}: host record not found`);
  if (step.updateOnMatch === false && (step.operation === "upsert" || step.operation === "update")) {
    results.set(step.key, { id: host.id });
    await logStep(tx, deliveryId, step.key, "completed", "found", host.id);
    return;
  }
  const perms = await getPermissions(req);
  const rp = await effectiveRecordPerm(req, perms, entityId, pageId);
  if (!perms.superAdmin && rp?.update !== true) throw new Error(`Step ${step.key}: role cannot update page records`);
  const scope = await effectiveScopeFor(req, perms, entityId, pageId);
  if (scope.scope === "own" && !(await isRecordOwned(entityId, host, scope.scopeFieldKeys, req.user!.userId, entityFields, tx)))
    throw new Error(`Step ${step.key}: host record is outside row scope`);
  const [fields, roleIds] = await Promise.all([
    tx.select().from(pageFieldsTable).where(and(eq(pageFieldsTable.pageId, pageId), eq(pageFieldsTable.isActive, true))),
    getUserRoleIds(req),
  ]);
  const values = Object.fromEntries(Object.entries(step.values ?? {}).map(([k, v]) => [k, resolveInboundValue(v, source, results)]));
  const byKey = new Map(fields.map((f) => [f.fieldKey, f]));
  for (const key of Object.keys(values)) {
    const field = byKey.get(key);
    if (!field || mostPermissiveFieldPerm(field.permissionsJson, roleIds, "edit", perms, entityId, pageId) !== "edit")
      throw new Error(`Step ${step.key}: page field ${key} is not editable`);
  }
  await tx.execute(sql`SELECT pg_advisory_xact_lock((${pageId}::bigint << 32) | ${host.id}::bigint)`);
  const [stored] = await tx.select().from(pageRecordValuesTable).where(and(eq(pageRecordValuesTable.pageId, pageId), eq(pageRecordValuesTable.recordId, host.id))).for("update");
  const previous = (stored?.valuesJson as Record<string, unknown> | undefined) ?? {};
  normalizeInboundSelects(fields, values);
  const checked = validatePageValues(fields, { ...previous, ...values }, false, previous);
  if ("error" in checked) throw new Error(checked.error);
  const changedPageFieldKeys = diffValues(previous, checked.values, fields.map((field) => field.fieldKey)).map((change) => change.fieldKey);
  let version: number;
  if (stored) {
    const [written] = await tx.update(pageRecordValuesTable).set({ valuesJson: checked.values, version: sql`${pageRecordValuesTable.version} + 1` })
      .where(eq(pageRecordValuesTable.id, stored.id)).returning({ version: pageRecordValuesTable.version });
    version = written!.version;
  } else {
    const [written] = await tx.insert(pageRecordValuesTable).values({ pageId, recordId: host.id, valuesJson: checked.values })
      .returning({ version: pageRecordValuesTable.version });
    version = written!.version;
  }
  if (changedPageFieldKeys.length > 0) events.push({
    eventName: EVENT_PAGE_FIELD_SAVED,
    entityId,
    recordId: host.id,
    payload: { pageId, changedPageFieldKeys, actorUserId: req.user!.userId, version },
  });
  results.set(step.key, { id: host.id });
  await logStep(tx, deliveryId, step.key, "completed", stored ? "updated" : "created", host.id);
}

const INBOUND_FILE_MAX_BYTES = 25 * 1024 * 1024;

/** Fetch an untrusted URL through a DNS-pinned TLS connection. */
export async function downloadInboundFile(rawUrl: unknown): Promise<{ data: Buffer; contentType: string }> {
  if (typeof rawUrl !== "string") throw new Error("Inbound file URL is missing");
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error("Inbound file URL is invalid"); }
  const deadline = Date.now() + 15_000;
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("Inbound file URL must be credential-free HTTPS");
    const dnsRemaining = deadline - Date.now();
    if (dnsRemaining <= 0) throw new Error("Inbound file download timed out");
    const answers = await Promise.race([
      lookup(url.hostname, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Inbound file download timed out")), dnsRemaining)),
    ]);
    const pinned = answers.find((answer) => !unsafeInboundAddress(answer.address));
    if (!pinned) {
      throw new Error("Inbound file URL resolves to a prohibited address");
    }
    const response = await new Promise<{ status: number; headers: import("http").IncomingHttpHeaders; data: Buffer }>((resolve, reject) => {
      const requestRemaining = deadline - Date.now();
      if (requestRemaining <= 0) { reject(new Error("Inbound file download timed out")); return; }
      let settled = false;
      let timer: NodeJS.Timeout;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const req = httpsRequest(url, {
        // Connecting to this resolved address prevents a DNS rebinding between
        // validation and connect; hostname remains intact for SNI/certificate checks.
        lookup: ((_host: string, options: { all?: boolean } | number, callback: (
          error: Error | null,
          address: string | { address: string; family: number }[],
          family?: number,
        ) => void) => {
          if (typeof options === "object" && options.all) {
            callback(null, [{ address: pinned.address, family: pinned.family }]);
          } else {
            callback(null, pinned.address, pinned.family);
          }
        }) as never,
        headers: { Accept: "*/*" },
      }, (res) => {
        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > INBOUND_FILE_MAX_BYTES) {
          res.destroy();
          finish(() => reject(new Error("Inbound file exceeds 25MB limit")));
          return;
        }
        const chunks: Buffer[] = []; let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > INBOUND_FILE_MAX_BYTES) { res.destroy(new Error("Inbound file exceeds 25MB limit")); return; }
          chunks.push(chunk);
        });
        res.on("end", () => finish(() => resolve({ status: res.statusCode ?? 0, headers: res.headers, data: Buffer.concat(chunks) })));
        res.on("error", (error) => finish(() => reject(error)));
      });
      timer = setTimeout(() => req.destroy(new Error("Inbound file download timed out")), requestRemaining);
      req.on("error", (error) => finish(() => reject(error)));
      req.end();
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      if (!location || redirects === 4) throw new Error("Inbound file has too many redirects");
      url = new URL(Array.isArray(location) ? location[0] : location, url);
      continue;
    }
    if (response.status < 200 || response.status >= 300) throw new Error(`Inbound file download failed (${response.status})`);
    const contentType = (Array.isArray(response.headers["content-type"]) ? response.headers["content-type"][0] : response.headers["content-type"])?.split(";")[0] || "application/octet-stream";
    return { data: response.data, contentType };
  }
  throw new Error("Inbound file has too many redirects");
}

export function unsafeInboundAddress(address: string): boolean {
  // Fail closed for IPv6 and malformed answers. Public IPv4 is sufficient for
  // inbound file hosts and avoids subtle mapped/transition-address bypasses.
  const parts = address.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return true;
  const [a, b, c] = parts.map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113);
}

function sanitizeInboundSegment(raw: unknown): string {
  return String(raw ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
}

function safeInboundName(name: unknown): string {
  const cleaned = sanitizeInboundSegment(name ?? "file").slice(0, 180);
  return cleaned || "file";
}

/** Server equivalent of driveNaming.composeDriveFileName for inbound workers. */
export function inboundDriveName(original: string, sections: DriveNameSection[] | null | undefined, values: Record<string, unknown>, email?: string): string {
  if (!sections?.length) return original;
  const parts = sections.flatMap((section) => {
    if (section.kind === "text") { const value = sanitizeInboundSegment(section.text); return value ? [value] : []; }
    if (section.kind === "field") {
      const key = [section.fieldKey, ...(section.alts ?? []).map((a) => a.fieldKey)].find((k) => k && values[k] != null && values[k] !== "");
      const value = key ? values[key] : undefined;
      return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? [sanitizeInboundSegment(value)].filter(Boolean)
        : [];
    }
    if (section.kind === "date") { const d = new Date(); return [`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}-${String(d.getMinutes()).padStart(2, "0")}`]; }
    if (section.kind === "hash") {
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
      return [Array.from(randomBytes(7), (byte) => alphabet[byte % alphabet.length]).join("")];
    }
    if (section.kind === "user") { const value = sanitizeInboundSegment(email?.split("@")[0]); return value ? [value] : []; }
    return [];
  });
  const dot = original.lastIndexOf(".");
  return parts.length ? `${parts.join("_")}${dot > 0 ? original.slice(dot) : ""}` : original;
}

export function selectInboundTaggedFile(source: unknown, tag: string): Record<string, unknown> | undefined {
  const candidates = Array.isArray(source) ? source : source == null ? [] : [source];
  return candidates.find((candidate) => candidate && typeof candidate === "object" && (candidate as Record<string, unknown>).file_tag === tag) as Record<string, unknown> | undefined;
}

type FileRun = { skippedUsers?: Set<string>; selections?: Map<string,string[]>; skipped?: Map<string,number>; attempts: number; warnings: Map<string, string[]> };
async function resolveInboundFiles(tx: Executor, step: InboundStep, source: unknown, fields: typeof entityFieldsTable.$inferSelect[], values: Record<string, unknown>, dryRun: boolean, uploadedFileIds: string[], integrationEmail: string | undefined, run: FileRun, previous: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const warn = (msg: string) => {
    const messages = run.warnings.get(step.key) ?? [];
    if (!messages.includes(msg)) messages.push(msg);
    run.warnings.set(step.key, messages);
  };
  const plans = (step.files ?? []).map(spec => {
    const field = fields.find(f => f.fieldKey === spec.fieldKey);
    const multi = field?.fieldType === 'files';
    const base = field?.fileConfigJson as FileFieldConfig | undefined;
    const config = multi ? base?.documentTypes?.find(d => d.id === spec.typeId) : base;
    if ((!multi && field?.fieldType !== 'file') || !config?.allowedSources?.includes('gdrive')) throw Error(`${step.key}: ${spec.fieldKey} — разрешите Google Drive в настройках поля или типа документа`);
    if (!multi && spec.typeId) throw Error(`${spec.fieldKey}: тип документа указан для одиночного поля`);
    if (!multi && spec.pick === 'all') throw Error(`${spec.fieldKey}: нельзя сохранить несколько файлов в одиночном поле`);
    const entries = inboundFileEntries(source, spec, dryRun ? message => {
      run.selections ??= new Map();
      const lines = run.selections.get(step.key) ?? [];
      if (lines.length < 100) lines.push(message);
      run.selections.set(step.key, lines);
    } : undefined);
    if (!entries.length || entries.includes(null)) {
      const reason = `${spec.fieldKey}: файл не найден (${spec.source}${spec.tag ? ', '+spec.tag : ''})`;
      if (!spec.optional) throw Error(reason);
      // An optional rule accepts an absent source or no matching file. Keep
      // diagnostics for matching entries with missing URL or unusable dates.
      if (entries.includes(null)) warn(`${spec.fieldKey}: файл передан без ссылки или подходящей даты`);
    }
    return {multi,config,entries,spec};
  });
  if (!plans.some(plan => plan.entries.some(Boolean))) return out;
  if (!await isGoogleDriveModuleEnabled()) throw Error(`Шаг ${step.key}: модуль Google Drive выключен`);
  const connection = await getConnection();
  if (!connection?.refreshTokenEnc || !connection.folderId) throw Error(`Шаг ${step.key}: Google Drive не подключён`);
  // Reuse the same source entry for a legacy field and a document of the same record.
  // Different array positions are distinct even when URLs and filenames coincide.
  const stored = new Map<string, Record<string, unknown>>();
  for (const {multi,config,entries,spec} of plans) {
    if (!entries.some(Boolean)) continue;
    const folderId = config.driveFolderId ?? connection.folderId;
    const [folder] = await tx.select().from(googleDriveFoldersTable).where(eq(googleDriveFoldersTable.driveFolderId, folderId)).limit(1);
    if (!folder) throw Error(`${spec.fieldKey}: папка Google Drive недоступна`);
    const added: unknown[] = [];
    for (const [index,entry] of entries.entries()) {
      if (!entry) continue;
      const template = config.nameTemplateJson?.length ? config.nameTemplateJson : folder.nameTemplateJson;
      const key = JSON.stringify([spec.source,spec.tag,index,entry.url,entry.name,folderId,template]);
      const cached = stored.get(key);
      if (cached) {
        if (multi) added.push({id: randomBytes(16).toString('hex'), typeId: spec.typeId, tags: [], versions: [], file: cached});
        else out[spec.fieldKey] = cached;
        continue;
      }
      if (++run.attempts > 100) throw Error('Превышен лимит 100 файлов на доставку');
      let downloaded;
      try { downloaded = await downloadInboundFile(entry.url); }
      catch (error) {
        if (!spec.skipDownloadError) throw Error(`Шаг ${step.key}, ${spec.fieldKey}: не удалось скачать файл (${error instanceof Error && error.message.startsWith("Inbound file") ? error.message : "проверьте ссылку и доступ к файлу"})`);
        warn(`${spec.fieldKey}: пропущен файл из-за ошибки скачивания`); continue;
      }
      const original = safeInboundName(entry.name);
      let file;
      if (dryRun) {
        file = { kind: 'gdrive', fileId: `dry-run-${randomBytes(8).toString('hex')}`, name: original, contentType: downloaded.contentType, size: downloaded.data.length };
      } else {
        const token = await getAccessToken(connection);
        const uploaded = await uploadToFolder(token, folderId, inboundDriveName(original, config.nameTemplateJson?.length ? config.nameTemplateJson : folder.nameTemplateJson, values, integrationEmail), downloaded.contentType, downloaded.data);
        uploadedFileIds.push(uploaded.fileId);
        file = { kind: 'gdrive', fileId: uploaded.fileId, name: uploaded.name, contentType: uploaded.contentType, size: uploaded.size, webViewLink: uploaded.webViewLink };
      }
      stored.set(key,file);
      if (multi) added.push({id: randomBytes(16).toString('hex'), typeId: spec.typeId, tags: [], versions: [], file});
      else out[spec.fieldKey] = file;
    }
    const old = out[spec.fieldKey] ?? previous[spec.fieldKey];
    if (added.length) out[spec.fieldKey] = [...(Array.isArray(old) ? old : []), ...added];
  }
  return out;
}

async function executeUserStep(tx: Executor, req: Request, integrationId: number, deliveryId: number, step: InboundStep, source: unknown, results: Map<string, { id: number }>, events: EventInput[], run: FileRun) {
  if (step.target.kind !== "user") return;
  const [field] = await tx.select().from(entityFieldsTable).where(eq(entityFieldsTable.id, step.target.fieldId));
  if (!field || !field.isActive || field.fieldType !== "user")
    throw new Error(`Step ${step.key}: user target field is unavailable`);
  const matches = userSearchRules(step, source, results, field.isRequired);
  if (!matches) {
    results.delete(step.key);
    (run.skippedUsers ??= new Set()).add(step.key);
    const message = "Нет данных для поиска необязательного пользователя";
    (run.selections ??= new Map()).set(step.key, [message]);
    await logStep(tx, deliveryId, step.key, "completed", "skipped", null, message);
    return;
  }
  run.skippedUsers?.delete(step.key);
  const values = Object.fromEntries(Object.entries(step.values ?? {}).map(([k, v]) => [k, resolveInboundValue(v, source, results)]));
  const email = String(values.email ?? "").trim().toLowerCase();
  let id = await findUserMatch(tx, integrationId, { ...step, matches }, source, results);
  let createdUser = false;
  if (!id) {
    if (step.operation === "find" || step.operation === "update") throw new Error(`Step ${step.key}: user not found`);
    if (field.userConfigJson?.allowCreate !== true) throw new Error(`Step ${step.key}: inline user creation is not enabled`);
    const allowed = field.userConfigJson.allowedRoleIds ?? [];
    if (allowed.length > 0 && !allowed.includes(step.target.roleId))
      throw new Error(`Step ${step.key}: configured role is not allowed for this field`);
    const [role] = await tx.select({ permissions: rolesTable.permissionsJson }).from(rolesTable).where(eq(rolesTable.id, step.target.roleId));
    if (!role || !isInboundGuestRole(role.permissions)) throw new Error(`Step ${step.key}: only read-only guest roles are allowed`);
    const perms = await getPermissions(req);
    const [rp, roleIds] = await Promise.all([
      effectiveRecordPerm(req, perms, field.entityId, step.target.pageId),
      getUserRoleIds(req),
    ]);
    if (!perms.superAdmin && rp?.create !== true && rp?.update !== true) throw new Error(`Step ${step.key}: role cannot create users inline`);
    if (resolveFieldAccess(field, perms, roleIds, field.entityId, rp, step.target.pageId) !== "edit")
      throw new Error(`Step ${step.key}: inline user field is not editable`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`Step ${step.key}: valid email is required`);
    const [created] = await tx.insert(usersTable).values({
      email, passwordHash: null,
      firstName: String(values.firstName ?? email.split("@")[0] ?? "").trim(),
      lastName: String(values.lastName ?? "").trim(),
      roleId: step.target.roleId,
    }).returning({ id: usersTable.id });
    id = created!.id;
    createdUser = true;
    await tx.insert(userRolesTable).values({ userId: id, roleId: step.target.roleId }).onConflictDoNothing();
    events.push({
      eventName: EVENT_USER_CREATED,
      payload: { actorUserId: req.user!.userId, userId: id, roleId: step.target.roleId },
    });
  } else if (step.operation === "create") throw new Error(`Step ${step.key}: user already exists`);
  results.set(step.key, { id });
  const external = step.externalId;
  if (external) {
    const externalId = String(resolveInboundValue(external.value, source, results) ?? "").trim();
    if (externalId) await tx.insert(inboundExternalObjectMappingsTable).values({ integrationId, objectType: external.objectType, externalId, targetKind: "user", targetId: id })
      .onConflictDoUpdate({ target: [inboundExternalObjectMappingsTable.integrationId, inboundExternalObjectMappingsTable.objectType, inboundExternalObjectMappingsTable.externalId], set: { targetId: id } });
  }
  await logStep(tx, deliveryId, step.key, "completed", createdUser ? "created" : "found", id);
}

async function lockInboundMapping(tx: Executor, steps: InboundStep[]): Promise<void> {
  // The key intentionally excludes integrationId: independently configured
  // webhooks writing the same ERP target must serialize matching + creation.
  const targetKeys = [...new Set(steps.flatMap((step) => {
    if (step.target.kind === "entity") return [`entity:${step.target.entityId}`];
    if (step.target.kind === "page") return [`entity:${step.target.entityId}`, `page:${step.target.pageId}`];
    return ["users"];
  }))].sort();
  for (const key of targetKeys) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`inbound-target:${key}`}, 0))`);
  }

  // Shared link writers lock relation rows before record rows. Do the same for
  // every relation in the mapping before any step can lock/update a record.
  const relationIds = [...new Set(steps.flatMap((step) => (step.links ?? []).map((link) => link.relationId)))].sort((a, b) => a - b);
  if (relationIds.length > 0) {
    const locked = await tx.select({ id: relationsTable.id }).from(relationsTable)
      .where(inArray(relationsTable.id, relationIds))
      .orderBy(relationsTable.id)
      .for("update");
    if (locked.length !== relationIds.length) throw new Error("One or more configured relations no longer exist");
  }
}

async function findUserMatch(tx: Executor, integrationId: number, step: InboundStep, source: unknown, results: Map<string, { id: number }>): Promise<number | null> {
  for (const match of step.matches ?? []) {
    if (match.kind === "system_id") {
      const id = Number(match.value ? resolveInboundValue(match.value, source, results) : undefined);
      if (isSystemIdAtOrAboveMatchMaximum(id, match.maxValueExclusive)) continue;
      if ((!Number.isInteger(id) || id <= 0) && match.skipWhenEmpty) continue;
      const [row] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, id)).limit(1);
      if (row) return row.id;
      if (match.onMissingExplicitId !== "continue") throw new Error(`Explicit user id ${id} does not exist`);
      continue;
    }
    if (match.kind === "external") {
      const externalId = String(match.value ? resolveInboundValue(match.value, source, results) ?? "" : "").trim();
      if (!externalId && match.skipWhenEmpty) continue;
      const [mapped] = await tx.select({ targetId: inboundExternalObjectMappingsTable.targetId }).from(inboundExternalObjectMappingsTable)
        .where(and(eq(inboundExternalObjectMappingsTable.integrationId, integrationId), eq(inboundExternalObjectMappingsTable.objectType, match.objectType ?? ""), eq(inboundExternalObjectMappingsTable.externalId, externalId), eq(inboundExternalObjectMappingsTable.targetKind, "user")));
      if (mapped) return mapped.targetId;
      continue;
    }
    const clauses: SQL[] = [];
    for (const condition of match.conditions ?? []) {
      if (!["email", "firstName", "lastName"].includes(condition.fieldKey)) throw new Error(`User match field ${condition.fieldKey} is not allowed`);
      const raw = resolveInboundValue(condition.value, source, results);
      if ((raw == null || raw === "") && match.skipWhenEmpty) { clauses.length = 0; break; }
      const value = String(raw ?? "").trim().toLowerCase();
      const column = condition.fieldKey === "email" ? usersTable.email : condition.fieldKey === "firstName" ? usersTable.firstName : usersTable.lastName;
      clauses.push(sql`lower(trim(${column})) = ${value}`);
    }
    if (clauses.length === 0) continue;
    const rows = await tx.select({ id: usersTable.id }).from(usersTable).where(and(...clauses)).limit(2);
    if (rows.length > 1) throw new Error(`User match is ambiguous`);
    if (rows[0]) return rows[0].id;
  }
  return null;
}

async function validateFinal(tx: Executor, entityId: number, fields: typeof entityFieldsTable.$inferSelect[], values: Record<string, unknown>, id?: number, previous?: Record<string, unknown>): Promise<string | null> {
  await lockAndValidateGdriveFileReferences(tx, previous ?? {}, values);
  return await validateUserRefs(fields, values, tx) ??
    await checkDependentValues(entityId, fields, values, id, tx) ??
    checkValidationRules(fields, values) ??
    (previous ? checkImmutableFields(fields, values, previous) : null) ??
    await checkUniqueKeys(tx, entityId, fields.filter((f) => f.isKey), values, id);
}

async function findMatch(tx: Executor, integrationId: number, step: InboundStep, source: unknown, results: Map<string, { id: number }>, hidden: Set<string>, fields: typeof entityFieldsTable.$inferSelect[]) {
  if (step.target.kind === "user") return null;
  for (const match of step.matches ?? []) {
    const found = await runMatch(tx, integrationId, step.target.entityId, match, source, results, hidden, fields);
    if (found === "continue") continue;
    if (found) return found;
  }
  return null;
}

async function runMatch(tx: Executor, integrationId: number, entityId: number, match: InboundMatch, source: unknown, results: Map<string, { id: number }>, hidden: Set<string>, fields: typeof entityFieldsTable.$inferSelect[]) {
  if (match.kind === "external") {
    const externalId = String(match.value ? resolveInboundValue(match.value, source, results) ?? "" : "").trim();
    if (!externalId && match.skipWhenEmpty) return "continue" as const;
    const [mapped] = await tx.select({ targetId: inboundExternalObjectMappingsTable.targetId }).from(inboundExternalObjectMappingsTable).where(and(
      eq(inboundExternalObjectMappingsTable.integrationId, integrationId), eq(inboundExternalObjectMappingsTable.objectType, match.objectType ?? ""), eq(inboundExternalObjectMappingsTable.externalId, externalId),
    ));
    if (!mapped) return null;
    const [record] = await tx.select().from(entityRecordsTable).where(and(eq(entityRecordsTable.id, mapped.targetId), eq(entityRecordsTable.entityId, entityId), sql`${entityRecordsTable.archivedAt} is null`));
    return record ?? null;
  }
  if (match.kind === "system_id") {
    const id = Number(match.value ? resolveInboundValue(match.value, source, results) : undefined);
    if (isSystemIdAtOrAboveMatchMaximum(id, match.maxValueExclusive)) return "continue" as const;
    if ((!Number.isInteger(id) || id <= 0) && match.skipWhenEmpty) return "continue" as const;
    const [record] = await tx.select().from(entityRecordsTable).where(and(eq(entityRecordsTable.id, id), eq(entityRecordsTable.entityId, entityId), sql`${entityRecordsTable.archivedAt} is null`));
    if (!record && match.onMissingExplicitId !== "continue") throw new Error(`Explicit ERP id ${id} does not exist`);
    return record ?? "continue" as const;
  }
  const clauses = [eq(entityRecordsTable.entityId, entityId), sql`${entityRecordsTable.archivedAt} is null`];
  for (const condition of match.conditions ?? []) {
    if (hidden.has(condition.fieldKey)) throw new Error(`Match field ${condition.fieldKey} is hidden`);
    const value = inboundSelectValue(fields.find(f => f.fieldKey === condition.fieldKey), resolveInboundValue(condition.value, source, results));
    if ((value == null || value === "") && match.skipWhenEmpty) return "continue" as const;
    clauses.push(sql`${entityRecordsTable.valuesJson} ->> ${condition.fieldKey} = ${String(value ?? "")}`);
  }
  if (match.parent) {
    if (hidden.has(match.parent.fieldKey)) throw new Error(`Parent match field ${match.parent.fieldKey} is hidden`);
    clauses.push(sql`${entityRecordsTable.valuesJson} ->> ${match.parent.fieldKey} = ${String(results.get(match.parent.step)?.id ?? "")}`);
  }
  const rows = await tx.select().from(entityRecordsTable).where(and(...clauses)).limit(2);
  if (rows.length > 1) throw new Error(`Match is ambiguous for entity ${entityId}`);
  return rows[0] ?? null;
}

/** A bounded system-id strategy falls through to subsequent match strategies. */
export function isSystemIdAtOrAboveMatchMaximum(id: number, maxValueExclusive: number | undefined): boolean {
  return maxValueExclusive != null && Number.isFinite(id) && id >= maxValueExclusive;
}

async function logStep(tx: Executor, deliveryId: number, stepKey: string, status: string, action: string, targetId: number | null, message?: string) {
  await tx.insert(inboundDeliveryStepLogsTable).values({ deliveryId, stepKey,
    attemptNumber: sql`(SELECT attempt_count FROM inbound_deliveries WHERE id = ${deliveryId})`,
    status: message && action !== 'skipped' ? 'completed_with_warnings' : status, action, targetId, message });
}
async function failDelivery(id: number, code: string, message: string, stepKey?: string | null, details: string[] = []) {
  await db.transaction(async tx => {
    const [row] = await tx.update(inboundDeliveriesTable).set({ status: "failed", errorCode: code,
      errorMessage: message.slice(0, 1000), completedAt: new Date() }).where(eq(inboundDeliveriesTable.id, id))
      .returning({ attempt: inboundDeliveriesTable.attemptCount });
    if (row) await tx.insert(inboundDeliveryStepLogsTable).values({
      deliveryId: id, attemptNumber: row.attempt, stepKey: stepKey ?? 'delivery', status: 'failed',
      message: [message.slice(0, 1000), ...details].join("\n"),
    });
  });
}

/**
 * Atomically claim and execute one eligible delivery. Exported as a narrow
 * worker seam so the real PostgreSQL claim can be regression-tested without
 * making a recovery scan touch unrelated development rows.
 */
export async function claimAndProcessInboundDelivery(deliveryId: number): Promise<boolean> {
  const [claimed] = await db.update(inboundDeliveriesTable)
    .set({
      status: "processing",
      processingStartedAt: new Date(),
      attemptCount: sql`${inboundDeliveriesTable.attemptCount} + 1`,
    })
    .where(and(eq(inboundDeliveriesTable.id, deliveryId), sql`(${inboundDeliveriesTable.status} = 'queued' OR (${inboundDeliveriesTable.status} = 'processing' AND ${inboundDeliveriesTable.processingStartedAt} < now() - interval '10 minutes'))`))
    .returning({ id: inboundDeliveriesTable.id });
  if (!claimed) return false;
  await processDelivery(claimed.id, false);
  return true;
}

/** Persistent recovery worker: claim rows atomically so processes never execute a job twice. */
export async function recoverInboundDeliveries(limit = 10): Promise<void> {
  const candidates = await db.select({ id: inboundDeliveriesTable.id }).from(inboundDeliveriesTable)
    .where(sql`(${inboundDeliveriesTable.status} = 'queued' OR (${inboundDeliveriesTable.status} = 'processing' AND ${inboundDeliveriesTable.processingStartedAt} < now() - interval '10 minutes'))`)
    .orderBy(inboundDeliveriesTable.receivedAt).limit(limit);
  await Promise.all(candidates.map((candidate) => claimAndProcessInboundDelivery(candidate.id)));
}

/** Insert the system module row once so it appears in the Modules registry. */
export async function ensureInboundIntegrationsModule(): Promise<void> {
  await db.insert(modulesTable).values({
    moduleKey: INBOUND_INTEGRATIONS_MODULE_KEY,
    nameJson: { ru: "Входящие интеграции", en: "Inbound Integrations", he: "אינטגרציות נכנסות" },
    version: "1.0.0",
    isEnabled: true,
  }).onConflictDoNothing({ target: modulesTable.moduleKey });
}

export default adminRouter;
import { Router, type IRouter } from "express";
import { and, asc, eq } from "drizzle-orm";
import { db, entityAutomationsTable, entityRecordsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";
import { canRecord, getPermissions } from "../middlewares/permissions";
import { activityAccess } from "../lib/activity-access";
import { runManualAutomation } from "../lib/automations-engine";

/** Button-triggered automations: listed to anyone who can see the entity, run only by record editors. */
const router: IRouter = Router();

async function buttonsOf(entityId: number) {
  const rows = await db.select().from(entityAutomationsTable)
    .where(and(eq(entityAutomationsTable.entityId, entityId), eq(entityAutomationsTable.isActive, true)))
    .orderBy(asc(entityAutomationsTable.sortOrder), asc(entityAutomationsTable.id));
  return rows.filter(r => (r.triggerJson as { type?: string })?.type === "manual_button");
}

const label = (a: typeof entityAutomationsTable.$inferSelect) => {
  const b = (a.triggerJson as { buttonLabel?: Record<string, string> }).buttonLabel ?? {};
  const n = (a.nameJson ?? {}) as Record<string, string>;
  return { ru: b.ru || n.ru || "", en: b.en || n.en || "", he: b.he || n.he || "" };
};

router.get("/entities/:entityId/automation-buttons", requireAuth, async (req, res): Promise<void> => {
  const entityId = Number(req.params.entityId);
  if (!Number.isInteger(entityId)) { res.status(400).json({ error: "Invalid entity" }); return; }
  const perms = await getPermissions(req);
  if (!perms.superAdmin && !canRecord(perms, entityId, "view")) { res.json([]); return; }
  res.json((await buttonsOf(entityId)).map(a => ({ id: a.id, label: label(a), runOn: (a.triggerJson as { runOn?: string }).runOn === "card_save" ? "card_save" : "button" })));
});

router.post("/records/:id/automation-buttons/:automationId/run", requireAuth, async (req, res): Promise<void> => {
  const recordId = Number(req.params.id);
  const automationId = Number(req.params.automationId);
  if (!Number.isInteger(recordId) || !Number.isInteger(automationId)) { res.status(400).json({ error: "Invalid request" }); return; }
  const [automation] = await db.select().from(entityAutomationsTable).where(eq(entityAutomationsTable.id, automationId));
  if (!automation || !automation.isActive || (automation.triggerJson as { type?: string })?.type !== "manual_button") {
    res.status(404).json({ error: "Кнопка недоступна" }); return;
  }
  const access = await activityAccess(req, automation.entityId, recordId);
  if (!access) { res.status(404).json({ error: "Запись недоступна" }); return; }
  if (!access.canWrite) { res.status(403).json({ error: "Нет прав на изменение этой записи" }); return; }
  const outcome = await runManualAutomation(automation, recordId, req.user!.userId);
  const failed = outcome.actions.find(a => !a.ok);
  const createdRecordIds = outcome.actions.flatMap(a => a.recordIds ?? []);
  const [current] = await db.select({ version: entityRecordsTable.version }).from(entityRecordsTable).where(eq(entityRecordsTable.id, recordId));
  res.json({
    status: failed?.nothingToCopy ? "skipped" : outcome.status,
    ...(outcome.status === "skipped" ? { message: "Условия автоматизации не выполнены для этой записи" } : {}),
    ...(failed?.error ? { message: failed.error } : {}),
    createdRecordIds,
    ...(current ? { recordVersion: current.version } : {}),
  });
});

export default router;

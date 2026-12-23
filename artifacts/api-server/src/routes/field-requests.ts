import { Router, type Request, type Response } from "express";
import { and, eq, desc, ne, sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { db, fieldRequestsTable as requests, usersTable } from "@workspace/db";
import {
  SubmitFieldRequestBody,
  DecideFieldRequestBody,
  InspectFieldRequestParams,
  InspectFieldRequestResponse,
  ListFieldRequestsResponse,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { requireAdmin } from "../middlewares/permissions";
import { check, planChanges } from "../lib/field-change-plan";
import { actor, authorizePlan, describePlan, executePlan } from "../lib/field-change-execute";
import { RelationSelectionError } from "../lib/relation-selection-integrity";
import { isUniqueViolation } from "../lib/record-links";
import { emitEvent } from "../lib/events";

const router = Router();
const review = requireAdmin("fieldRequests");
function handle(fn: (req: Request, res: Response) => Promise<void>, allowDelegatedSubmission = false) {
  return async (req: Request, res: Response) => {
    try {
      check(
        req.user && !req.user.guest && !req.user.agentId && (!req.user.impersonatorId || allowDelegatedSubmission),
        "Требуется личная учётная запись",
        403,
      );
      await fn(req, res);
    } catch (e) {
      if (e instanceof RelationSelectionError) {
        res.status(e.status).json({ error: e.message });
        return;
      }
      const cause = (e as { cause?: { code?: string } }).cause;
      if (cause?.code === "40001" || cause?.code === "40P01") {
        res.status(409).json({ error: "Данные изменились. Обновите список заявок." });
        return;
      }
      if (isUniqueViolation(e)) {
        res.status(409).json({ error: "Уже есть заявка или конфликт уникальности" });
        return;
      }
      throw e;
    }
  };
}
router.post(
  "/field-requests",
  requireAuth,
  handle(async (req, res) => {
    const parsed = SubmitFieldRequestBody.safeParse(req.body);
    check(
      parsed.success &&
        [parsed.data.recordId, parsed.data.fieldId, parsed.data.version].every(Number.isSafeInteger),
      "Проверьте значения заявки",
      422,
    );
    const input = parsed.data;
    await db.transaction(
      async (tx) => {
        const requester = await actor(tx, req.user!.userId);
        const impersonatorId = req.user!.impersonatorId;
        if (impersonatorId) {
          const admin = (await actor(tx, impersonatorId)).permissions!;
          check(admin.superAdmin || (admin.admin.users && !requester.permissions!.superAdmin), "Нет права действовать от имени пользователя", 403);
        }
        const plan = await planChanges(tx, input, requester);
        await authorizePlan(tx, requester, plan, false);
        await executePlan(tx, plan, req.user!.userId, false);
        await tx
          .insert(requests)
          .values({
            recordId: input.recordId,
            fieldId: input.fieldId,
            requesterId: req.user!.userId,
            reason: input.reason?.trim() ?? "",
            decisions: { ...input, impersonatorId: impersonatorId ?? null },
            snapshot: plan.snapshot,
          });
      },
      { isolationLevel: "repeatable read" },
    );
    res.json({ success: true });
  }, true),
);
router.get(
  "/field-requests",
  requireAuth,
  review,
  handle(async (_req, res) => {
    const list = (pending: boolean) =>
      db
        .select({
          id: requests.id,
          recordId: requests.recordId,
          impersonatorId: sql<string | null>`${requests.decisions} ->> 'impersonatorId'`,
          first: usersTable.firstName,
          last: usersTable.lastName,
          createdAt: requests.createdAt,
          state: requests.state,
          reason: requests.reason,
          note: requests.reviewNote,
        })
        .from(requests)
        .leftJoin(usersTable, eq(requests.requesterId, usersTable.id))
        .where(pending ? eq(requests.state, "pending") : ne(requests.state, "pending"))
        .orderBy(desc(requests.id))
        .limit(pending ? 2147483647 : 100);
    const rows = (await Promise.all([list(true), list(false)])).flat();
    res.json(
      ListFieldRequestsResponse.parse(
        rows.map((r) => ({
          ...r,
          createdAt: r.createdAt.toISOString(),
          requester: `${r.first ?? ""} ${r.last ?? ""}`.trim() +
            (r.impersonatorId ? ` (через администратора #${r.impersonatorId})` : ""),
          note: r.note ?? "",
        })),
      ),
    );
  }),
);
const processRequest = handle(async (req, res) => {
  const params = InspectFieldRequestParams.safeParse(req.params);
  check(params.success && Number.isSafeInteger(params.data.id), "Некорректная заявка", 400);
  const decision = req.method === "POST" ? DecideFieldRequestBody.safeParse(req.body) : null;
  check(!decision || decision.success, "Не указано решение", 422);
  const result = await db.transaction(
    async (tx) => {
      const [request] = await tx.select().from(requests).where(eq(requests.id, params.data.id)).for("update");
      check(request?.state === "pending", "Заявка уже обработана или недоступна");
      const reviewerId = req.user!.userId;
      const reviewer = await actor(tx, reviewerId);
      check(reviewer.permissions?.superAdmin || reviewer.permissions?.admin.fieldRequests, "Нет прав", 403);
      const finish = async (state: string) => {
        await tx
          .update(requests)
          .set({ state, reviewerId, reviewedAt: new Date(), reviewNote: decision?.data?.note?.trim() ?? "" })
          .where(and(eq(requests.id, request.id), eq(requests.state, "pending")));
      };
      if (decision && !decision.data?.approve) {
        await finish("rejected");
        return { events: [] };
      }
      const requester = await actor(tx, request.requesterId);
      const plan = await planChanges(tx, SubmitFieldRequestBody.parse(request.decisions), requester);
      check(
        isDeepStrictEqual(JSON.parse(JSON.stringify(plan.snapshot)), request.snapshot),
        "Состав или значения изменились. Отклоните заявку и запросите новую.",
      );
      await authorizePlan(tx, requester, plan, false);
      await authorizePlan(tx, reviewer, plan, true);
      if (!decision)
        return { preview: InspectFieldRequestResponse.parse(await describePlan(tx, plan, reviewer)), events: [] };
      const events = await executePlan(tx, plan, reviewerId, true);
      await finish("approved");
      return { events };
    },
    { isolationLevel: "repeatable read" },
  );
  if (result.events.length) await emitEvent(result.events, req.log);
  res.json(result.preview ?? { success: true });
});
router.get("/field-requests/:id", requireAuth, review, processRequest);
router.post("/field-requests/:id", requireAuth, review, processRequest);
export default router;

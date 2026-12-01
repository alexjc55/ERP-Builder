import { Router, type IRouter } from "express";
import { db, userColumnWidthsTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";
import { SaveMyColumnWidthsBody } from "@workspace/api-zod";

const router: IRouter = Router();

/**
 * Personal table column widths. Purely a display preference of the signed-in
 * user: every request reads/writes only the caller's own rows, so there is no
 * cross-user access to check. Limits keep one account from growing the table
 * without bound.
 */
const SCOPE_RE = /^[a-z][a-z-]*(:[A-Za-z0-9_.-]+)+$/;
const MAX_COLUMNS = 400;
const MAX_KEY_LENGTH = 200;
const MIN_WIDTH = 20;
const MAX_WIDTH = 5000;
const MAX_SCOPES_PER_USER = 2000;

router.get("/me/column-widths", requireAuth, async (req, res): Promise<void> => {
  const rows = await db
    .select({ scopeKey: userColumnWidthsTable.scopeKey, widthsJson: userColumnWidthsTable.widthsJson })
    .from(userColumnWidthsTable)
    .where(eq(userColumnWidthsTable.userId, req.user!.userId));
  const out: Record<string, Record<string, number>> = {};
  for (const row of rows) out[row.scopeKey] = row.widthsJson ?? {};
  res.json(out);
});

router.put("/me/column-widths", requireAuth, async (req, res): Promise<void> => {
  const parsed = SaveMyColumnWidthsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { scopeKey, widths } = parsed.data;
  if (!SCOPE_RE.test(scopeKey)) {
    res.status(400).json({ error: "Invalid scopeKey" });
    return;
  }
  const entries = Object.entries(widths);
  if (entries.length > MAX_COLUMNS) {
    res.status(400).json({ error: "Too many columns" });
    return;
  }
  const clean: Record<string, number> = {};
  for (const [key, value] of entries) {
    if (key === "" || key.length > MAX_KEY_LENGTH || key === "__proto__") {
      res.status(400).json({ error: "Invalid column key" });
      return;
    }
    if (!Number.isInteger(value) || value < MIN_WIDTH || value > MAX_WIDTH) {
      res.status(400).json({ error: "Invalid column width" });
      return;
    }
    clean[key] = value;
  }
  const userId = req.user!.userId;
  if (entries.length === 0) {
    await db
      .delete(userColumnWidthsTable)
      .where(and(eq(userColumnWidthsTable.userId, userId), eq(userColumnWidthsTable.scopeKey, scopeKey)));
    res.status(204).end();
    return;
  }
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(userColumnWidthsTable)
    .where(eq(userColumnWidthsTable.userId, userId));
  if (count >= MAX_SCOPES_PER_USER) {
    const [existing] = await db
      .select({ scopeKey: userColumnWidthsTable.scopeKey })
      .from(userColumnWidthsTable)
      .where(and(eq(userColumnWidthsTable.userId, userId), eq(userColumnWidthsTable.scopeKey, scopeKey)));
    if (!existing) {
      res.status(400).json({ error: "Too many saved tables" });
      return;
    }
  }
  await db
    .insert(userColumnWidthsTable)
    .values({ userId, scopeKey, widthsJson: clean })
    .onConflictDoUpdate({
      target: [userColumnWidthsTable.userId, userColumnWidthsTable.scopeKey],
      set: { widthsJson: clean, updatedAt: new Date() },
    });
  res.status(204).end();
});

export default router;

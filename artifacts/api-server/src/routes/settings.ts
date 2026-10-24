import { Router, type IRouter } from "express";
import express from "express";
import { db, appSettingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { UpdateSettingsBody } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { requireAdmin } from "../middlewares/permissions";
import { saveLocalFile } from "../lib/localStorage";
import {
  DEFAULT_FORMULA_TIME_ZONE,
  isValidFormulaTimeZone,
} from "@workspace/formula";
import {
  normalizeAppCalendarSettings,
  validateAppCalendarSettingsUpdate,
} from "../lib/app-settings-validation";

const router: IRouter = Router();

const SETTINGS_ID = 1;

/** Read the singleton settings row, creating it on first access. */
async function getOrCreateSettings() {
  const [existing] = await db
    .select()
    .from(appSettingsTable)
    .where(eq(appSettingsTable.id, SETTINGS_ID));
  if (existing) return existing;

  const [created] = await db
    .insert(appSettingsTable)
    .values({ id: SETTINGS_ID })
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  const [row] = await db
    .select()
    .from(appSettingsTable)
    .where(eq(appSettingsTable.id, SETTINGS_ID));
  return row;
}

/**
 * GET /settings — public platform presentation settings. Login needs branding
 * before a session exists; mutations remain behind the admin boundary below.
 */
router.get("/settings", async (_req, res): Promise<void> => {
  const row = await getOrCreateSettings();
  const calendarSettings = normalizeAppCalendarSettings(row);
  res.json({
    appNameJson: row.appNameJson ?? {},
    subtitleJson: row.subtitleJson ?? {},
    logoObjectPath: row.logoObjectPath ?? null,
    currencySymbol: row.currencySymbol ?? "₽",
    defaultVatRate: Number(row.defaultVatRate),
    defaultLanguage: row.defaultLanguage ?? "ru",
    timeZone: row.timeZone ?? DEFAULT_FORMULA_TIME_ZONE,
    ...calendarSettings,
    tableStyle: row.tableStyle ?? "plain",
    tableStripeColor: row.tableStripeColor ?? null,
    tableHeaderColor: row.tableHeaderColor ?? null,
    tableBorderColor: row.tableBorderColor ?? null,
    textDirection: row.textDirection ?? null,
    updatedAt: row.updatedAt,
  });
});

/** Validate an optional hex colour; null/empty clears it. Returns the
 * normalised value (null when cleared) or throws on a malformed string so
 * untrusted input can never reach the inline CSS used to render the table. */
function normalizeHexColor(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error("invalid hex colour");
  }
  return value.toLowerCase();
}

/**
 * POST /settings/logo — upload a branding logo to LOCAL disk storage and return
 * its stored path. The bytes are the raw request body (Content-Type = file type,
 * X-File-Name carries the URL-encoded name). Gated by the "settings" admin cap.
 * The caller is expected to persist the returned path via PUT /settings.
 */
router.post(
  "/settings/logo",
  requireAuth,
  requireAdmin("settings"),
  express.raw({ type: () => true, limit: "10mb" }),
  async (req, res): Promise<void> => {
    try {
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: "Empty upload body" });
        return;
      }
      const rawName = req.header("x-file-name");
      const name = rawName ? decodeURIComponent(rawName) : "logo";
      const contentType = req.header("content-type") || "application/octet-stream";
      const saved = await saveLocalFile("branding", name, contentType, body);
      res.json(saved);
    } catch (error) {
      req.log.error({ err: error }, "Branding logo upload failed");
      res.status(500).json({ error: "Failed to upload logo" });
    }
  },
);

/**
 * PUT /settings — update platform branding. Gated by the "settings" admin
 * capability (superAdmin bypasses). Singleton upsert on id=1.
 */
router.put(
  "/settings",
  requireAuth,
  requireAdmin("settings"),
  async (req, res): Promise<void> => {
    const parsed = UpdateSettingsBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const updates: Record<string, unknown> = {};
    if (parsed.data.defaultVatRate !== undefined) {
      const rate = parsed.data.defaultVatRate;
      if (!Number.isFinite(rate) || rate < 0 || rate > 100 || Math.abs(rate * 100 - Math.round(rate * 100)) > 1e-7) {
        res.status(400).json({ error: "VAT must be between 0 and 100 with at most two decimals" }); return;
      }
      updates.defaultVatRate = rate.toFixed(2);
    }
    if (parsed.data.appNameJson !== undefined) updates.appNameJson = parsed.data.appNameJson;
    if (parsed.data.subtitleJson !== undefined) updates.subtitleJson = parsed.data.subtitleJson;
    if (parsed.data.logoObjectPath !== undefined) updates.logoObjectPath = parsed.data.logoObjectPath;
    if (parsed.data.currencySymbol !== undefined) updates.currencySymbol = parsed.data.currencySymbol;
    if (parsed.data.defaultLanguage !== undefined) updates.defaultLanguage = parsed.data.defaultLanguage;
    if (parsed.data.timeZone !== undefined) {
      if (!isValidFormulaTimeZone(parsed.data.timeZone)) {
        res.status(400).json({ error: "Invalid IANA time zone" });
        return;
      }
      updates.timeZone = parsed.data.timeZone;
    }
    const calendarError = validateAppCalendarSettingsUpdate(parsed.data);
    if (calendarError) {
      res.status(400).json({ error: calendarError });
      return;
    }
    if (parsed.data.workingDays !== undefined) {
      updates.workingDays = parsed.data.workingDays;
    }
    if (parsed.data.firstDayOfWeek !== undefined) {
      updates.firstDayOfWeek = parsed.data.firstDayOfWeek;
    }
    if (parsed.data.tableStyle !== undefined) updates.tableStyle = parsed.data.tableStyle;
    if (parsed.data.textDirection !== undefined) updates.textDirection = parsed.data.textDirection;
    try {
      if (parsed.data.tableStripeColor !== undefined)
        updates.tableStripeColor = normalizeHexColor(parsed.data.tableStripeColor);
      if (parsed.data.tableHeaderColor !== undefined)
        updates.tableHeaderColor = normalizeHexColor(parsed.data.tableHeaderColor);
      if (parsed.data.tableBorderColor !== undefined)
        updates.tableBorderColor = normalizeHexColor(parsed.data.tableBorderColor);
    } catch {
      res.status(400).json({ error: "Неверный формат цвета. Используйте hex, например #e0f2fe." });
      return;
    }

    // Ensure the row exists, then apply any provided fields.
    await getOrCreateSettings();
    if (Object.keys(updates).length > 0) {
      await db
        .update(appSettingsTable)
        .set(updates)
        .where(eq(appSettingsTable.id, SETTINGS_ID));
    }

    const [row] = await db
      .select()
      .from(appSettingsTable)
      .where(eq(appSettingsTable.id, SETTINGS_ID));
    const calendarSettings = normalizeAppCalendarSettings(row);

    res.json({
      appNameJson: row.appNameJson ?? {},
      subtitleJson: row.subtitleJson ?? {},
      logoObjectPath: row.logoObjectPath ?? null,
      currencySymbol: row.currencySymbol ?? "₽",
      defaultVatRate: Number(row.defaultVatRate),
      defaultLanguage: row.defaultLanguage ?? "ru",
      timeZone: row.timeZone ?? DEFAULT_FORMULA_TIME_ZONE,
      ...calendarSettings,
      tableStyle: row.tableStyle ?? "plain",
      tableStripeColor: row.tableStripeColor ?? null,
      tableHeaderColor: row.tableHeaderColor ?? null,
      tableBorderColor: row.tableBorderColor ?? null,
      textDirection: row.textDirection ?? null,
      updatedAt: row.updatedAt,
    });
  },
);

export default router;

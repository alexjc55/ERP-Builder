import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { eq, inArray } from "drizzle-orm";
import { db, pool, entitiesTable, entityFieldsTable, entityAutomationsTable, relationsTable,
  pagesTable, pageFieldsTable, usersTable, rolesTable, NO_ACCESS_PERMS, loginHistoryTable,
  auditLogTable, systemEventsTable } from "@workspace/db";

test.skip(process.env.RUN_WEBHOOK_UI_TESTS !== "1", "Isolated development fixtures require explicit opt-in");
const tag = `webhook-ui-${randomUUID()}`;
const password = randomUUID();
const ids = { entities: [] as number[], pages: [] as number[], relations: [] as number[], role: 0, user: 0 };
let automationId = 0;
const ml = (s: string) => ({ ru: s, en: s, he: s });
test.beforeAll(async () => {
  if (process.env.RUN_WEBHOOK_UI_TESTS !== "1") return;
  if (process.env.NODE_ENV !== "development") throw new Error("Development only");
  const es = await db.insert(entitiesTable).values(["Items", "Orders", "Projects"].map(s => ({
    entityKey: `${tag}-${s}`, nameJson: ml(`${tag}-${s}`),
  }))).returning();
  ids.entities = es.map(e => e.id);
  const [a, b, c] = ids.entities;
  await db.insert(entityFieldsTable).values(ids.entities.map(entityId => ({
    entityId, fieldKey: "comment", fieldType: "text" as const, nameJson: ml("Fixture comment"),
  })));
  const rs = await db.insert(relationsTable).values([
    { sourceEntityId: a, targetEntityId: b, relationKey: `${tag}-order`, nameJson: ml("Primary order") },
    { sourceEntityId: a, targetEntityId: b, relationKey: `${tag}-extra`, nameJson: ml("Second order") },
    { sourceEntityId: c, targetEntityId: a, relationKey: `${tag}-project`, inverseNameJson: ml("Parent project") },
  ].map(r => ({ ...r, relationType: "many_to_many" as const }))).returning();
  ids.relations = rs.map(r => r.id);
  const [p] = await db.insert(pagesTable).values({ nameJson: ml("Order page"), mirrorEntityId: b,
    path: `/${tag}` }).returning();
  ids.pages.push(p.id);
  await db.insert(pageFieldsTable).values({ pageId: p.id, fieldKey: "local_note", fieldType: "text",
    nameJson: ml("Page note") });
  const [role] = await db.insert(rolesTable).values({ nameJson: ml(tag), permissionsJson: {
    ...NO_ACCESS_PERMS, admin: { ...NO_ACCESS_PERMS.admin, automations: true },
    pageIds: ids.pages, records: Object.fromEntries(ids.entities.map(id => [id, { view: true }])),
  } }).returning();
  ids.role = role.id;
  const [user] = await db.insert(usersTable).values({ email: `${tag}@example.test`,
    passwordHash: await bcrypt.hash(password, 4), roleId: ids.role, language: "ru",
    firstName: "Webhook", lastName: "Fixture" }).returning();
  ids.user = user.id;
  const rows = await db.insert(entityAutomationsTable).values([a, c].map(entityId => ({
    entityId, nameJson: ml("Fixture export"), isActive: false, triggerJson: { type: "record_created" as const },
    actionsJson: [{ type: "webhook" as const, url: "https://example.invalid/never-send", includeRecord: true, selectedFields: [] }],
  }))).returning();
  automationId = rows[0].id;
});

test.afterAll(async () => {
  if (!ids.entities.length) return;
  try {
    await db.delete(systemEventsTable).where(inArray(systemEventsTable.entityId, ids.entities));
    await db.delete(auditLogTable).where(inArray(auditLogTable.entityId, ids.entities));
    if (ids.user) {
      await db.delete(loginHistoryTable).where(eq(loginHistoryTable.userId, ids.user));
      await db.delete(usersTable).where(eq(usersTable.id, ids.user));
    }
    if (ids.relations.length) await db.delete(relationsTable).where(inArray(relationsTable.id, ids.relations));
    if (ids.pages.length) await db.delete(pagesTable).where(inArray(pagesTable.id, ids.pages));
    await db.delete(entitiesTable).where(inArray(entitiesTable.id, ids.entities));
    if (ids.role) await db.delete(rolesTable).where(eq(rolesTable.id, ids.role));
  } finally { await pool.end(); }
});

async function open(page: Page, entityId = ids.entities[0]) {
  await page.goto(`/admin/entities/${entityId}/automations`);
  await page.getByTestId("automation-edit").click();
  await expect(page.getByTestId("webhook-field-selector")).toBeVisible();
}
async function save(page: Page) {
  const response = page.waitForResponse(r => r.request().method() === "PUT" && /\/automations\/\d+$/.test(new URL(r.url()).pathname));
  await page.getByRole("dialog").getByRole("button", { name: /^(Сохранить|Save|שמירה)$/ }).click();
  expect((await response).ok()).toBe(true);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
const section = (page: Page, title: string) => page.getByTestId("webhook-field-selector").locator("details")
  .filter({ has: page.locator("summary", { hasText: title }) }).first();

for (const language of ["ru", "en", "he"] as const) {
  test(`${language}: actual login, persistent related selection, clear, navigation and schema retry`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(language === "ru" ? { width: 1400, height: 1000 } : { width: 390, height: 844 });
    await db.update(usersTable).set({ language }).where(eq(usersTable.id, ids.user));
    await db.update(entityAutomationsTable).set({ actionsJson: [{
      type: "webhook", url: "https://example.invalid/never-send", includeRecord: true, selectedFields: [],
    }] }).where(eq(entityAutomationsTable.id, automationId));
    let deliveries = 0;
    await page.route("**/*webhook-test*", route => { deliveries++; return route.abort(); });
    await page.goto("/login");
    await page.getByLabel("Email").fill(`${tag}@example.test`);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await expect(page).not.toHaveURL(/\/login$/);
    await open(page);
    const selector = page.getByTestId("webhook-field-selector");
    const headings = { ru: "Поля связанных сущностей", en: "Related entity fields", he: "שדות של ישויות מקושרות" };
    await expect(selector).toContainText(headings[language]);
    for (const title of ["Primary order", "Second order", "Parent project"]) {
      const group = section(page, title);
      await group.locator("summary").first().click();
      await group.getByLabel("Fixture comment", { exact: true }).check();
    }
    const primary = section(page, "Primary order");
    await primary.locator("summary", { hasText: "Order page" }).click();
    await primary.getByLabel("Page note", { exact: true }).check();
    const [a, b, c] = ids.entities, [r1, r2, r3] = ids.relations;
    const expected = [`relation:${r1}:source/entity:${b}.comment`, `relation:${r2}:source/entity:${b}.comment`,
      `relation:${r3}:target/entity:${c}.comment`, `relation:${r1}:source/page:${ids.pages[0]}.local_note`];
    await save(page);
    const [stored] = await db.select().from(entityAutomationsTable).where(eq(entityAutomationsTable.id, automationId));
    expect(stored.isActive).toBe(false);
    expect(stored.actionsJson[0]).toMatchObject({ selectedFields: expected });
    await open(page);
    for (const title of ["Primary order", "Second order", "Parent project"]) {
      await section(page, title).locator("summary").first().click();
      await expect(section(page, title).getByLabel("Fixture comment", { exact: true })).toBeChecked();
    }
    await primary.locator("summary", { hasText: "Order page" }).click();
    await expect(primary.getByLabel("Page note")).toBeChecked();
    const box = await selector.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await page.screenshot({ path: `test-results/webhook-selection-${language}.png` });
    // A failed lazy schema fetch must preserve existing selections and allow retry.
    await page.route(`**/api/entities/${b}/fields`, route => route.fulfill({ status: 503, json: { error: "fixture" } }));
    await open(page);
    await primary.locator("summary").first().click();
    await expect(primary.getByRole("button", { name: /Повторить|Retry|ניסיון חוזר/ })).toBeVisible({ timeout: 20_000 });
    await page.unroute(`**/api/entities/${b}/fields`);
    await primary.getByRole("button").click();
    await expect(primary.getByLabel("Fixture comment", { exact: true })).toBeChecked();
    if (language === "ru") {
      for (const path of [`entities/${a}/webhook-relations`, "pages", `pages/${ids.pages[0]}/fields`]) {
        const url = `**/api/${path}`;
        await page.route(url, route => route.fulfill({ status: 503, json: { error: "fixture" } }));
        await open(page);
        if (path.includes("/fields")) {
          await primary.locator("summary").first().click();
          await primary.locator("summary", { hasText: "Order page" }).click();
        }
        const retry = selector.getByRole("button", { name: "Повторить", exact: true }).first();
        await expect(retry).toBeVisible({ timeout: 20_000 });
        await page.unroute(url);
        await retry.click();
        await expect(retry).toHaveCount(0);
        if (!path.includes("/fields")) await primary.locator("summary").first().click();
        await expect(primary.getByLabel("Fixture comment", { exact: true })).toBeChecked();
      }
    }
    await selector.getByRole("button", { name: /Снять выбор|Clear|ניקוי הבחירה/ }).click();
    await save(page);
    await open(page);
    await primary.locator("summary").first().click();
    await expect(primary.getByLabel("Fixture comment", { exact: true })).not.toBeChecked();
    const [cleared] = await db.select().from(entityAutomationsTable).where(eq(entityAutomationsTable.id, automationId));
    expect(cleared.actionsJson[0]).toMatchObject({ selectedFields: [] });
    // Undefined (legacy all-fields) is distinct from the explicitly empty list.
    await selector.getByRole("checkbox").first().uncheck();
    await save(page);
    await open(page);
    await expect(selector.getByRole("checkbox").first()).not.toBeChecked();
    const [legacy] = await db.select().from(entityAutomationsTable).where(eq(entityAutomationsTable.id, automationId));
    expect(legacy.actionsJson[0]).not.toHaveProperty("selectedFields");
    await open(page, c);
    await expect(selector.locator("summary", { hasText: "Primary order" })).toHaveCount(0);
    await expect(selector.getByText(/Выбрано: 0|Selected: 0|נבחרו: 0/)).toBeVisible();
    expect(deliveries).toBe(0);
  });
}

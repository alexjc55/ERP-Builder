import { expect, test, type Page, type Route } from "@playwright/test";

// Rendered UI regression for stage 2 universal numbering (auto_number) and the
// ERP VAT default source. Same fully route-intercepted fixture pattern as
// multi-files-ui.spec.ts: every /api request is fulfilled here, nothing real is touched.

const E = 893101, PAGE = 893201, ME = 1;
const DOC_ID = 2, VAT_ID = 3, PCT_ID = 4;
const ml = (en: string) => ({ en, ru: en, he: en });
const entity = { id: E, pageId: PAGE, entityKey: "nv_invoices", nameJson: ml("Invoices"), isActive: true, allowNoStatus: true, defaultPageSize: 50, sortOrder: 0 };
const pages = [{ id: PAGE, path: "/nv-invoices", nameJson: ml("Invoices"), isActive: true, sortOrder: 0 }];
const f = (id: number, fieldKey: string, fieldType: string, extra: Record<string, unknown> = {}) => ({
  id, entityId: E, fieldKey, nameJson: ml(fieldKey), fieldType, sortOrder: id, isActive: true, showInTable: true, permissionsJson: {}, optionsJson: [], isRequired: false, ...extra,
});
const fields = () => [
  f(1, "title", "text"),
  f(DOC_ID, "doc_no", "auto_number", { numberingConfigJson: { prefix: "INV-", nextNumber: 42, minDigits: 5 } }),
  // Required number with ERP VAT source: blank must be omitted, not sent as null.
  f(VAT_ID, "vat", "number", { isRequired: true, defaultValueSource: "erp_vat" }),
  f(PCT_ID, "discount", "percent", { defaultValueSource: null }),
];
const record = { id: 77, entityId: E, statusId: null, valuesJson: { title: "Existing", doc_no: "INV-00041", vat: 17 }, version: 3, archivedAt: null, createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" };
const baseSettings = { defaultLanguage: "en", timeZone: "UTC", currencySymbol: "$", workingDays: [1, 2, 3, 4, 5], firstDayOfWeek: 1, tableStyle: "plain", appNameJson: ml("ERP"), subtitleJson: ml(""), logoObjectPath: null, defaultVatRate: 18, updatedAt: "2025-01-01T00:00:00Z" };

type Log = { method: string; path: string; body: any }[];

function me() {
  return {
    id: ME, email: "nv@example.test", firstName: "Noa", roleId: 1, roleIds: [1], language: "en", direction: "ltr", isActive: true,
    permissions: { superAdmin: true, pageIds: [PAGE], admin: {}, records: { [E]: { view: true, create: true, update: true, delete: false, scope: "all" } } },
  };
}

async function routes(page: Page, log: Log) {
  let settings = { ...baseSettings };
  await page.addInitScript(() => localStorage.setItem("erp_token", "intercepted-numbering-vat"));
  await page.route("**/api/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const m = req.method();
    const reply = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const capture = () => { const body = req.postDataJSON(); log.push({ method: m, path, body }); return body; };
    if (path.includes("/collaboration/")) return route.abort();
    if (path === "/api/auth/me") return reply(me());
    if (path === "/api/pages") return reply(pages);
    if (path === "/api/entities") return reply([entity]);
    if (path === `/api/entities/${E}`) return reply(entity);
    if (path === "/api/settings" && m === "GET") return reply(settings);
    if (path === "/api/settings" && m !== "GET") { settings = { ...settings, ...capture() }; return reply(settings); }
    if (path === `/api/entities/${E}/fields` && m === "GET") return reply(fields());
    if (path === `/api/entities/${E}/fields` && m === "POST") { const body = capture(); return reply({ ...f(99, body.fieldKey, body.fieldType), ...body, id: 99 }, 201); }
    if (path.startsWith("/api/fields/") && m === "PUT") { const body = capture(); return reply({ ...fields().find(x => `/api/fields/${x.id}` === path), ...body }); }
    if (path === `/api/entities/${E}/records` && m === "POST") {
      const body = capture();
      return reply({ ...record, id: 78, version: 1, valuesJson: { ...body.valuesJson, doc_no: "INV-00042", vat: 18 } }, 201);
    }
    if (path === `/api/records/${record.id}` && m === "GET") return reply(record);
    if (path === `/api/records/${record.id}` && (m === "PUT" || m === "PATCH")) { const body = capture(); return reply({ ...record, version: 4, valuesJson: { ...record.valuesJson, ...body.valuesJson } }); }
    if (path === `/api/entities/${E}/records/query`) return reply({ data: [record], total: 1, numericTotals: {} });
    if (path === "/api/card-templates/resolve") return reply({ template: null });
    if (path === "/api/record-activity") return reply({ enabled: false, canWrite: false, items: [], nextBeforeId: null });
    if (path === "/api/activity-tasks" || path === "/api/activity-notifications") return reply({ items: [], nextOffset: null });
    return reply([]);
  });
}

test("field settings: number generator config, preview, key switch forced off", async ({ page }) => {
  const log: Log = [];
  await routes(page, log);
  await page.goto(`/admin/entities/${E}/fields`);
  await page.getByTestId("button-edit-field-doc_no").click();

  await expect(page.getByTestId("section-numbering")).toBeVisible();
  // nextNumber shown is the actual DB counter from metadata.
  await expect(page.getByTestId("input-numbering-next")).toHaveValue("42");
  await expect(page.getByTestId("text-numbering-preview")).toContainText("INV-00042");
  await expect(page.getByTestId("switch-is-key")).toBeDisabled();

  await page.getByTestId("input-numbering-prefix").fill("PO/");
  await page.getByTestId("input-numbering-digits").fill("13");
  await expect(page.getByTestId("button-field-submit")).toBeDisabled();
  await page.getByTestId("input-numbering-digits").fill("3");
  await page.getByTestId("input-numbering-next").fill("7");
  await expect(page.getByTestId("text-numbering-preview")).toContainText("PO/007");
  await page.getByTestId("button-field-submit").click();

  await expect.poll(() => log.filter(l => l.method === "PUT").length).toBe(1);
  const body = log[0].body;
  expect(body.numberingConfigJson).toEqual({ prefix: "PO/", nextNumber: 7, minDigits: 3 });
  expect(body.isKey).toBe(false);
  expect(body.isRequired).toBe(false);
  expect(body.defaultValue).toBeNull();
});

test("field settings: ERP VAT source on number field hides static default", async ({ page }) => {
  const log: Log = [];
  await routes(page, log);
  await page.goto(`/admin/entities/${E}/fields`);
  await page.getByTestId("button-edit-field-discount").click();
  await page.getByTestId("select-default-source").click();
  await page.getByRole("option", { name: /VAT from ERP settings|НДС из настроек ERP/ }).click();
  await expect(page.getByText(/Значение по умолчанию|Default value$/)).toHaveCount(0);
  await page.getByTestId("button-field-submit").click();
  await expect.poll(() => log.filter(l => l.method === "PUT").length).toBe(1);
  expect(log[0].body.defaultValueSource).toBe("erp_vat");
  expect(log[0].body.defaultValue).toBeNull();
  expect(log[0].body).not.toHaveProperty("numberingConfigJson");
});

test("new record: number read-only, blank required ERP VAT omitted, assigned number shown", async ({ page }) => {
  const log: Log = [];
  await routes(page, log);
  await page.goto("/nv-invoices");
  await page.getByRole("button", { name: /Add record|Добавить запись/ }).click();

  const docBlock = page.getByTestId("form-field-doc_no");
  await expect(page.getByTestId("text-auto-number-doc_no")).toBeVisible();
  await expect(docBlock.locator("input:not([disabled]), textarea:not([disabled])")).toHaveCount(0);
  await expect(page.getByTestId("text-vat-default-vat")).toContainText("18");
  await expect(page.getByTestId("form-field-vat").locator("input")).toHaveValue("");

  await page.getByTestId("form-field-title").locator("input").fill("Fresh");
  await page.getByTestId("record-dialog-save").click();
  await expect.poll(() => log.filter(l => l.method === "POST").length).toBe(1);
  const values = log.find(l => l.method === "POST")!.body.valuesJson;
  expect(values).toEqual({ title: "Fresh" });
  expect(values).not.toHaveProperty("vat");
  expect(values).not.toHaveProperty("doc_no");
  await expect(page.getByText("INV-00042").first()).toBeVisible();
});

test("existing record: assigned number is never editable in the form or payload", async ({ page }) => {
  const log: Log = [];
  await routes(page, log);
  await page.goto("/nv-invoices");
  await page.getByTestId("record-edit-button").first().click();
  const docBlock = page.getByTestId("form-field-doc_no");
  await expect(docBlock).toContainText("INV-00041");
  await expect(docBlock.locator("input:not([disabled]), textarea:not([disabled])")).toHaveCount(0);
  await expect(page.getByTestId("text-vat-default-vat")).toHaveCount(0);
  await page.getByTestId("form-field-title").locator("input").fill("Edited");
  await page.getByTestId("record-dialog-save").click();
  await expect.poll(() => log.filter(l => l.method === "PUT" || l.method === "PATCH").length).toBe(1);
  const values = log.find(l => l.method === "PUT" || l.method === "PATCH")!.body.valuesJson;
  expect(values).not.toHaveProperty("doc_no");
  expect(values.title).toBe("Edited");
  expect(values.vat).toBe(17);
});

test("settings: default VAT rate validates and saves a decimal number", async ({ page }) => {
  const log: Log = [];
  await routes(page, log);
  await page.goto("/settings");
  const input = page.getByTestId("input-default-vat-rate");
  await expect(input).toHaveValue("18");
  await input.fill("100.5");
  await expect(page.getByTestId("error-default-vat-rate")).toBeVisible();
  await input.fill("17,25");
  await expect(page.getByTestId("error-default-vat-rate")).toHaveCount(0);
  await page.getByTestId("button-save-branding").click();
  await expect.poll(() => log.filter(l => l.path === "/api/settings").length).toBe(1);
  const body = log.find(l => l.path === "/api/settings")!.body;
  expect(body.defaultVatRate).toBe(17.25);
  expect(typeof body.defaultVatRate).toBe("number");
});

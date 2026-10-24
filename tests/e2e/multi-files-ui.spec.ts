import { expect, test, type Page, type Route } from "@playwright/test";

// Route-intercepted regression for the `files` field type (Множественные файлы).
// Same mocked-fixture pattern as project-documents-ui.spec.ts: every /api request
// is fulfilled here, no real data is touched and no auth bypass exists in the app.

const E = 892101, PAGE = 892201, ME = 1, DOCS_ID = 2;
const ml = (en: string) => ({ en, ru: en, he: en });
const entity = { id: E, pageId: PAGE, entityKey: "mf_requests", nameJson: ml("Requests"), isActive: true, allowNoStatus: true, defaultPageSize: 50, sortOrder: 0 };
const pages = [{ id: PAGE, path: "/mf-requests", nameJson: ml("Requests"), isActive: true, sortOrder: 0 }];
const f = (id: number, fieldKey: string, fieldType: string, extra: Record<string, unknown> = {}) => ({
  id, entityId: E, fieldKey, nameJson: ml(fieldKey), fieldType, sortOrder: id, isActive: true, showInTable: true, permissionsJson: {}, optionsJson: [], isRequired: false, ...extra,
});
const docsField = () => f(DOCS_ID, "docs", "files", {
  fileConfigJson: { documentTypes: [{ id: "dt_contract", name: "Contract", allowedSources: ["link"] }] },
});

type Reply = (body: unknown, status?: number) => Promise<void>;
type Log = { method: string; path: string; body: any }[];

function me() {
  return {
    id: ME, email: "mf@example.test", firstName: "Noa", roleId: 1, roleIds: [1], language: "en", direction: "ltr", isActive: true,
    permissions: { superAdmin: true, pageIds: [PAGE], admin: {}, records: { [E]: { view: true, create: true, update: true, delete: false, scope: "all" } } },
  };
}

async function routes(page: Page, log: Log) {
  await page.addInitScript(() => localStorage.setItem("erp_token", "intercepted-multi-files"));
  await page.route("**/api/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const m = req.method();
    const reply: Reply = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path.includes("/collaboration/")) return route.abort();
    if (path === "/api/auth/me") return reply(me());
    if (path === "/api/pages") return reply(pages);
    if (path === "/api/entities") return reply([entity]);
    if (path === `/api/entities/${E}`) return reply(entity);
    if (path === "/api/settings") return reply({ defaultLanguage: "en", timeZone: "UTC" });
    if (path === `/api/entities/${E}/fields`) return reply([f(1, "title", "text"), docsField()]);
    if (path === `/api/fields/${DOCS_ID}` && m === "PUT") { const body = req.postDataJSON(); log.push({ method: m, path, body }); return reply({ ...docsField(), ...body }); }
    if (path === `/api/entities/${E}/records` && m === "POST") {
      const body = req.postDataJSON(); log.push({ method: m, path, body });
      return reply({ id: 77, entityId: E, statusId: null, valuesJson: body.valuesJson ?? {}, version: 1, archivedAt: null, createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" }, 201);
    }
    if (path === `/api/entities/${E}/records/query`) return reply({ data: [], total: 0, numericTotals: {} });
    if (path === "/api/card-templates/resolve") return reply({ template: null });
    if (path === "/api/record-activity") return reply({ enabled: false, canWrite: false, items: [], nextBeforeId: null });
    if (path === "/api/activity-tasks" || path === "/api/activity-notifications") return reply({ items: [], nextOffset: null });
    return reply([]);
  });
}

test("field settings: document types reuse single-file source settings", async ({ page }) => {
  const log: Log = [];
  await routes(page, log);
  await page.goto(`/admin/entities/${E}/fields`);
  await page.getByTestId("button-edit-field-docs").click();
  await expect(page.getByTestId("files-document-types")).toBeVisible();
  await expect(page.getByTestId("input-doc-type-name-0")).toHaveValue("Contract");

  await page.getByTestId("button-doc-type-add").click();
  // Empty name blocks saving.
  await expect(page.getByTestId("button-field-submit")).toBeDisabled();
  await page.getByTestId("input-doc-type-name-1").fill("Drawing");
  // Same FileSourcesConfig switches as a single file field.
  await page.getByTestId("doc-type-1").locator('[id$="-link"]').click();
  await page.getByTestId("button-field-submit").click();

  await expect.poll(() => log.filter(l => l.method === "PUT").length).toBe(1);
  const types = log[0].body.fileConfigJson.documentTypes;
  expect(types[0]).toEqual({ id: "dt_contract", name: "Contract", allowedSources: ["link"] });
  expect(types[1].name).toBe("Drawing");
  expect(types[1].id).toMatch(/^dt_/);
  expect(types[1].allowedSources).toEqual(["server", "link"]);
  expect(log[0].body.isFilterable).toBe(false);
});

test("new record: typed link entry, revision keeps prior version, tags saved", async ({ page }) => {
  const log: Log = [];
  await routes(page, log);
  await page.goto("/mf-requests");
  await page.getByRole("button", { name: /Add record|Добавить запись/ }).click();

  const input = page.getByTestId("files-field-input");
  await expect(input).toBeVisible();
  await input.getByTestId("button-files-add").click();
  // Type must be chosen before any upload control appears.
  await expect(input.getByTestId("file-field-input")).toHaveCount(0);
  await expect(input.getByTestId("button-files-confirm-add")).toBeDisabled();
  await input.getByTestId("select-files-add-type").click();
  await page.getByRole("option", { name: "Contract" }).click();
  await input.locator('[data-testid="files-add-panel"] input[type="url"]').fill("https://example.test/v1.pdf");
  await input.getByTestId("button-files-confirm-add").click();

  const revision = input.locator('[data-testid^="button-files-revision-"]');
  await expect(revision).toHaveCount(1);
  await revision.click();
  await input.locator('input[type="url"]').fill("https://example.test/v2.pdf");
  await input.locator('[data-testid^="button-files-save-revision-"]').click();

  await input.locator('[data-testid^="button-files-versions-"]').click();
  await expect(input.locator('[data-testid^="list-files-versions-"]')).toContainText("example.test/v1.pdf");

  await input.locator('[data-testid^="input-files-tag-"]').fill("signed");
  await input.locator('[data-testid^="input-files-tag-"]').press("Enter");

  await page.getByTestId("record-dialog-save").click();
  await expect.poll(() => log.filter(l => l.method === "POST").length).toBe(1);
  const docs = log.find(l => l.method === "POST")!.body.valuesJson.docs;
  expect(docs).toHaveLength(1);
  expect(docs[0]).toMatchObject({
    typeId: "dt_contract",
    tags: ["signed"],
    file: { kind: "link", url: "https://example.test/v2.pdf" },
    versions: [{ kind: "link", url: "https://example.test/v1.pdf" }],
  });
  expect(typeof docs[0].id).toBe("string");
});

import { expect, test, type Page, type Route } from "@playwright/test";

// Route-intercepted smoke tests for the record-transfer UI: the admin
// TransferPolicyDialog and the RecordTransferDialog opened by a status change.
// Every /api request is fulfilled here; no real data is touched.

const E = 891101, POS = 891102, ORD = 891103, ITEMS = 891104, PAGE = 891201, ME = 1;
const ml = (en: string) => ({ en, ru: en, he: en });
const ent = (id: number, key: string, name: string) => ({ id, pageId: id === E ? PAGE : null, entityKey: key, nameJson: ml(name), isActive: true, allowNoStatus: true, defaultPageSize: 50, sortOrder: id });
const entities = [ent(E, "xf_requests", "Requests"), ent(POS, "xf_positions", "Positions"), ent(ORD, "xf_orders", "Orders"), ent(ITEMS, "xf_items", "Order items")];
const pages = [{ id: PAGE, path: "/xf-requests", nameJson: ml("Requests"), isActive: true, sortOrder: 0 }];
const f = (id: number, entityId: number, fieldKey: string, fieldType: string, extra: Record<string, unknown> = {}) => ({
  id, entityId, fieldKey, nameJson: ml(fieldKey), fieldType, sortOrder: id, isActive: true, showInTable: true, permissionsJson: {}, optionsJson: [], isRequired: false, ...extra,
});
const fieldsBy: Record<number, unknown[]> = {
  [E]: [f(1, E, "title", "text"), f(2, E, "positions", "relation", { relationConfigJson: { relationId: 77, selectionMode: "multiple" } })],
  [POS]: [f(11, POS, "name", "text"), f(12, POS, "qty", "number")],
  [ORD]: [f(21, ORD, "subject", "text")],
  [ITEMS]: [f(31, ITEMS, "item_name", "text"), f(32, ITEMS, "item_qty", "number"), f(33, ITEMS, "order", "relation")],
};
const relations = [{ id: 77, sourceEntityId: E, targetEntityId: POS, relationKey: "req_pos", relationType: "one_to_many", nameJson: ml("Positions"), inverseNameJson: ml("Request"), settingsJson: {}, createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" }];
const statuses = [
  { id: 41, entityId: E, nameJson: ml("New"), statusKey: "new", isActive: true, color: "#2563eb", sortOrder: 0 },
  { id: 42, entityId: E, nameJson: ml("Ordered"), statusKey: "ordered", isActive: true, color: "#16a34a", sortOrder: 1 },
  { id: 43, entityId: E, nameJson: ml("Partly ordered"), statusKey: "partial", isActive: true, color: "#d97706", sortOrder: 2 },
];
const config = {
  enabled: true, lineRelationFieldKey: "positions", labelFieldKey: "name", quantityFieldKey: "qty",
  targetEntityId: ORD, targetLineEntityId: ITEMS, targetQuantityFieldKey: "item_qty", targetParentFieldKey: "order",
  transferStatusId: 42, partialStatusId: 43, headerMappings: { subject: "title" }, lineMappings: { item_name: "name" },
};

function me(superAdmin: boolean) {
  return {
    id: ME, email: "xf@example.test", firstName: "Noa", roleId: 1, roleIds: [1], language: "en", direction: "ltr", isActive: true,
    permissions: { superAdmin, pageIds: [PAGE], admin: {}, records: { [E]: { view: true, create: true, update: true, delete: false, scope: "all" } } },
  };
}

type Reply = (body: unknown, status?: number) => Promise<void>;
async function common(route: Route, path: string, reply: Reply, superAdmin: boolean): Promise<boolean> {
  if (path === "/api/auth/me") { await reply(me(superAdmin)); return true; }
  if (path === "/api/pages") { await reply(pages); return true; }
  if (path === "/api/entities") { await reply(entities); return true; }
  const one = entities.find(e => path === `/api/entities/${e.id}`);
  if (one) { await reply(one); return true; }
  if (path === "/api/settings") { await reply({ defaultLanguage: "en", timeZone: "UTC" }); return true; }
  const fm = path.match(/^\/api\/entities\/(\d+)\/fields$/);
  if (fm) { await reply(fieldsBy[Number(fm[1])] ?? []); return true; }
  if (path === `/api/entities/${E}/statuses`) { await reply(statuses); return true; }
  if (path === `/api/entities/${E}/relations`) { await reply(relations); return true; }
  if (path.includes("/collaboration/")) { await route.abort(); return true; }
  return false;
}

async function auth(page: Page) {
  await page.addInitScript(() => localStorage.setItem("erp_token", "intercepted-transfer-ui"));
}

test("admin: transfer policy dialog loads controls, saves config, removes it", async ({ page }) => {
  await auth(page);
  let policy: { revision: number; config: typeof config | null } = { revision: 3, config };
  const puts: any[] = [];
  await page.route("**/api/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const reply: Reply = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (await common(route, path, reply, true)) return;
    if (path === `/api/entities/${E}/transfer-policy` && req.method() === "PUT") {
      const body = req.postDataJSON(); puts.push(body);
      policy = { revision: policy.revision + 1, config: body.config ?? { ...config, enabled: false } };
      return reply(policy);
    }
    if (path === `/api/entities/${E}/transfer-policy`) return reply(policy);
    if (path.endsWith("/document-policy")) return reply({ entityId: E, revision: 0, numberFieldId: null, vatFieldId: null, prefix: "", nextNumber: 1, defaultVatRate: 0 });
    if (path === "/api/entity-folders") return reply([]);
    return reply([]);
  });

  await page.goto("/admin/entities");
  const row = page.locator("tr", { hasText: "xf_requests" });
  await row.getByRole("button", { name: /Settings|Настройка/ }).click();
  await page.getByTestId(`menu-transfer-policy-${E}`).click();

  const dialog = page.getByTestId("transfer-policy-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("switch-transfer-enabled")).toBeChecked();
  await expect(page.getByTestId("select-transfer-status")).toContainText("Ordered");
  await expect(page.getByTestId("select-partial-status")).toContainText("Partly ordered");
  await expect(page.getByTestId("select-line-relation")).toContainText("positions");
  await expect(page.getByTestId("select-position-entity")).toContainText("Positions");
  await expect(page.getByTestId("select-quantity-field")).toContainText("qty");
  await expect(page.getByTestId("select-target-entity")).toContainText("Orders");
  await expect(page.getByTestId("select-target-parent")).toContainText("order");
  await expect(page.getByTestId("select-headerMappings-target-0")).toContainText("subject");

  await page.getByTestId("button-transfer-policy-save").click();
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0]).toEqual({ revision: 3, config });
  await expect(dialog).toHaveCount(0);

  await row.getByRole("button", { name: /Settings|Настройка/ }).click();
  await page.getByTestId(`menu-transfer-policy-${E}`).click();
  await expect(page.getByTestId("select-transfer-status")).toContainText("Ordered");
  await page.getByTestId("button-transfer-policy-remove").click();
  await expect.poll(() => puts.length).toBe(2);
  expect(puts[1]).toEqual({ revision: 4, config: null });
});

test("record: transfer status opens modal; cancel writes nothing; partial submit payload", async ({ page }) => {
  await auth(page);
  const record = { id: 50, entityId: E, statusId: 41, valuesJson: { title: "Request 50" }, version: 7, archivedAt: null, createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" };
  const preview = {
    recordId: 50, version: 7, policyRevision: 3,
    lines: [
      { id: 501, label: "Steel bolts", quantity: 10, allocated: 4, remaining: 6 },
      { id: 502, label: "Washers", quantity: 5, allocated: 0, remaining: 5 },
    ],
    transfers: [{ id: 9001, targetRecordId: 700, targetEntityId: ORD, createdAt: "2025-02-01T10:00:00Z" }],
  };
  const statusWrites: any[] = [];
  const transfers: any[] = [];
  let previewGets = 0;
  await page.route("**/api/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const reply: Reply = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (await common(route, path, reply, false)) return;
    if (path === `/api/entities/${E}/transfer-policy`) return reply({ revision: 3, config });
    if (path === "/api/records/50/transfer-preview") { previewGets++; return reply(preview); }
    if (path === "/api/records/50/transfers" && req.method() === "POST") {
      transfers.push(req.postDataJSON());
      return reply({ transferId: 9002, targetRecordId: 701, targetEntityId: ORD, partial: true }, 201);
    }
    if (path === "/api/card-templates/resolve") return reply({ template: null });
    if (path === `/api/entities/${E}/records/query`) return reply({ data: [record], total: 1, numericTotals: {} });
    if (path === "/api/records/50" && req.method() === "PUT") { statusWrites.push(req.postDataJSON()); return reply(record); }
    if (path === "/api/records/50") return reply(record);
    if (path === "/api/record-activity") return reply({ enabled: false, canWrite: false, items: [], nextBeforeId: null });
    if (path === "/api/activity-tasks" || path === "/api/activity-notifications") return reply({ items: [], nextOffset: null });
    return reply([]);
  });

  await page.goto("/xf-requests?recordId=50");
  const statusControl = page.getByTestId("record-dialog-status");
  await expect(statusControl).toBeVisible();

  // 1) Change to transfer status -> modal, then cancel: no writes at all.
  await statusControl.getByRole("combobox").click();
  await page.getByRole("option", { name: "Ordered", exact: true }).click();
  const modal = page.getByTestId("record-transfer-dialog");
  await expect(modal).toBeVisible();
  await expect(page.getByTestId("text-transfer-version")).toHaveText("7");
  await expect(page.getByTestId("text-transfer-policy-revision")).toHaveText("3");
  await expect(page.getByTestId("list-previous-transfers")).toContainText("#700");
  await expect(page.getByTestId("input-transfer-qty-501")).toHaveValue("6");
  await page.getByTestId("button-transfer-cancel").click();
  await expect(modal).toHaveCount(0);
  expect(statusWrites).toHaveLength(0);
  expect(transfers).toHaveLength(0);

  // 2) Reopen (preview refetched on mount), partial selection, submit.
  const before = previewGets;
  await statusControl.getByRole("combobox").click();
  await page.getByRole("option", { name: "Ordered", exact: true }).click();
  await expect(modal).toBeVisible();
  await expect.poll(() => previewGets).toBeGreaterThan(before);
  await page.getByTestId("checkbox-transfer-line-502").click(); // deselect washers
  await page.getByTestId("input-transfer-qty-501").fill("99");
  await expect(page.getByTestId("button-transfer-submit")).toBeDisabled(); // above remaining
  await page.getByTestId("input-transfer-qty-501").fill("2.5");
  await page.getByTestId("button-transfer-submit").click();

  await expect.poll(() => transfers.length).toBe(1);
  expect(transfers[0]).toMatchObject({ expectedVersion: 7, policyRevision: 3, lines: [{ id: 501, quantity: 2.5 }] });
  expect(typeof transfers[0].requestKey).toBe("string");
  expect(transfers[0].requestKey.length).toBeGreaterThanOrEqual(16);
  await expect(modal).toHaveCount(0);
  expect(statusWrites).toHaveLength(0);
});

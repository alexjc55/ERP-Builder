import { expect, test, type Page, type Route } from "@playwright/test";

// Route-intercepted tests for the project document hub (panel, admin policy,
// transfer revision selections). Mock fixtures only.
// Every /api request is fulfilled here; no real data is touched.

const E = 891101, POS = 891102, ORD = 891103, ITEMS = 891104, PROJ = 891105, PAGE = 891201, ME = 1;
const ml = (en: string) => ({ en, ru: en, he: en });
const ent = (id: number, key: string, name: string) => ({ id, pageId: id === E ? PAGE : null, entityKey: key, nameJson: ml(name), isActive: true, allowNoStatus: true, defaultPageSize: 50, sortOrder: id });
const entities = [ent(E, "xf_requests", "Requests"), ent(POS, "xf_positions", "Positions"), ent(ORD, "xf_orders", "Orders"), ent(ITEMS, "xf_items", "Order items"), ent(PROJ, "xf_projects", "Projects")];
const pages = [{ id: PAGE, path: "/xf-requests", nameJson: ml("Requests"), isActive: true, sortOrder: 0 }];
const f = (id: number, entityId: number, fieldKey: string, fieldType: string, extra: Record<string, unknown> = {}) => ({
  id, entityId, fieldKey, nameJson: ml(fieldKey), fieldType, sortOrder: id, isActive: true, showInTable: true, permissionsJson: {}, optionsJson: [], isRequired: false, ...extra,
});
const fieldsBy: Record<number, unknown[]> = {
  [E]: [f(1, E, "title", "text"), f(2, E, "positions", "relation", { relationConfigJson: { relationId: 77, selectionMode: "multiple" } }), f(3, E, "project", "relation", { relationConfigJson: { relationId: 78 } })],
  [POS]: [f(11, POS, "name", "text"), f(12, POS, "qty", "number")],
  [ORD]: [f(21, ORD, "subject", "text"), f(22, ORD, "drawing", "file"), f(23, ORD, "contract", "file")],
  [ITEMS]: [f(31, ITEMS, "item_name", "text"), f(32, ITEMS, "item_qty", "number"), f(33, ITEMS, "order", "relation")],
};
const relations = [{ id: 78, sourceEntityId: E, targetEntityId: PROJ, relationKey: "req_proj", relationType: "many_to_one", nameJson: ml("Project"), inverseNameJson: ml("Requests"), settingsJson: {}, createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" }, { id: 77, sourceEntityId: E, targetEntityId: POS, relationKey: "req_pos", relationType: "one_to_many", nameJson: ml("Positions"), inverseNameJson: ml("Request"), settingsJson: {}, createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" }];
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


const record = { id: 50, entityId: E, statusId: 41, valuesJson: { title: "Request 50" }, version: 7, archivedAt: null, createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" };
const rev = (id: number, name: string, at: string, file?: Record<string, unknown>) => ({ id, file: file ?? { kind: "server", path: `/objects/${id}`, name }, createdAt: at });
function seedDocs() {
  return [
    { id: 301, projectId: 900, ownerId: null, title: "Spec", type: "drawing", tags: ["rev-a"], version: 4, currentRevisionId: 1, archived: false, canWrite: true,
      revisions: [rev(1, "spec-v1.pdf", "2025-01-01T00:00:00Z"), rev(2, "spec-v2.pdf", "2025-01-02T00:00:00Z")] },
    { id: 302, projectId: 900, ownerId: 50, title: "Private note", type: "contract", tags: [], version: 1, currentRevisionId: 5, archived: false, canWrite: false,
      revisions: [rev(5, "note.pdf", "2025-01-03T00:00:00Z")] },
  ];
}
type Lib = { enabled: boolean; projectId: number | null; canWrite: boolean; canShare: boolean; documents: any[] };

async function recordRoutes(page: Page, lib: Lib, log: { method: string; path: string; body: any; headers?: Record<string, string>; raw?: Buffer | null }[], transferConfig: typeof config | null) {
  await page.route("**/api/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const reply: Reply = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (await common(route, path, reply, false)) return;
    const m = req.method();
    if (path === "/api/records/50/project-documents" && m === "GET") { log.push({ method: m, path, body: null }); return reply(lib); }
    if (path === "/api/records/50/project-documents" && m === "POST") {
      const b = req.postDataJSON(); log.push({ method: m, path, body: b });
      const d = { id: 303, projectId: 900, ownerId: b.shared ? null : 50, title: b.title, type: b.type, tags: b.tags, version: 1, currentRevisionId: null, archived: false, canWrite: true, revisions: [] };
      lib.documents.push(d); return reply(d, 201);
    }
    const pd = path.match(/^\/api\/project-documents\/(\d+)(\/revisions|\/upload)?$/);
    if (pd) {
      const d = lib.documents.find(x => x.id === Number(pd[1]));
      if (pd[2] === "/upload") {
        log.push({ method: m, path: path + url.search, body: null, headers: req.headers(), raw: req.postDataBuffer() });
        if (Number(url.searchParams.get("expectedVersion")) !== d.version) return reply({ error: "stale" }, 409);
        const r = rev(900 + d.revisions.length, decodeURIComponent(req.headers()["x-file-name"]), "2025-03-01T00:00:00Z");
        d.revisions.push(r); d.currentRevisionId = r.id; d.version++; return reply(d);
      }
      const b = req.postDataJSON(); log.push({ method: m, path, body: b });
      if (b.expectedVersion !== d.version) return reply({ error: "stale" }, 409);
      if (pd[2] === "/revisions") {
        const r = rev(800 + d.revisions.length, b.url, "2025-03-02T00:00:00Z", { kind: "link", url: b.url });
        d.revisions.push(r); d.currentRevisionId = r.id;
      } else {
        for (const k of ["title", "type", "tags", "currentRevisionId", "archived"]) if (k in b) d[k] = b[k];
      }
      d.version++; return reply(d);
    }
    if (path === `/api/entities/${E}/transfer-policy`) return reply({ revision: 3, config: transferConfig });
    if (path === "/api/records/50/transfer-preview") return reply({ recordId: 50, version: 7, policyRevision: 3, lines: [{ id: 501, label: "Steel bolts", quantity: 10, allocated: 4, remaining: 6 }], transfers: [] });
    if (path === "/api/records/50/transfers" && m === "POST") { log.push({ method: m, path, body: req.postDataJSON() }); return reply({ transferId: 9002, targetRecordId: 701, targetEntityId: ORD, partial: false }, 201); }
    if (path === "/api/card-templates/resolve") return reply({ template: null });
    if (path === `/api/entities/${E}/records/query`) return reply({ data: [record], total: 1, numericTotals: {} });
    if (path === "/api/records/50") return reply(record);
    if (path === "/api/record-activity") return reply({ enabled: false, canWrite: false, items: [], nextBeforeId: null });
    if (path === "/api/activity-tasks" || path === "/api/activity-notifications") return reply({ items: [], nextOffset: null });
    return reply([]);
  });
}

test("panel hidden when library disabled", async ({ page }) => {
  await auth(page);
  const log: any[] = [];
  await recordRoutes(page, { enabled: false, projectId: null, canWrite: false, canShare: false, documents: [] }, log, null);
  await page.goto("/xf-requests?recordId=50");
  await expect(page.getByTestId("record-dialog-status")).toBeVisible();
  await expect.poll(() => log.filter(l => l.path.endsWith("/project-documents")).length).toBeGreaterThan(0);
  await expect(page.getByTestId("project-documents-panel")).toHaveCount(0);
});

test("panel: scopes, current revision, create, edit, link, upload, archive, conflict", async ({ page }) => {
  await auth(page);
  const lib: Lib = { enabled: true, projectId: 900, canWrite: true, canShare: true, documents: seedDocs() };
  const log: any[] = [];
  await recordRoutes(page, lib, log, null);
  await page.goto("/xf-requests?recordId=50");
  const panel = page.getByTestId("project-documents-panel");
  await expect(panel).toBeVisible();
  await expect(page.getByTestId("badge-project-doc-scope-301")).toContainText("Shared");
  await expect(page.getByTestId("badge-project-doc-scope-302")).toContainText("This record only");
  await expect(page.getByTestId("badge-project-doc-current-1")).toBeVisible();
  await expect(page.getByTestId("button-project-doc-edit-302")).toHaveCount(0); // canWrite false

  await page.getByTestId("tab-project-docs-shared").click();
  await expect(page.getByTestId("project-doc-302")).toHaveCount(0);
  await page.getByTestId("tab-project-docs-all").click();

  // explicit current selection
  await page.getByTestId("button-project-doc-current-2").click();
  await expect(page.getByTestId("badge-project-doc-current-2")).toBeVisible();
  expect(log.find(l => l.method === "PUT")?.body).toEqual({ expectedVersion: 4, currentRevisionId: 2 });

  // create blank own doc with free type/tags
  await page.getByTestId("button-project-doc-add").click();
  await page.getByTestId("input-project-doc-title").fill("Cut list");
  await page.getByTestId("input-project-doc-type").fill("cnc-program");
  await page.getByTestId("input-project-doc-tags").fill("laser, urgent, laser");
  await page.getByTestId("button-project-doc-scope-own").click();
  await page.getByTestId("button-project-doc-save").click();
  await expect(page.getByTestId("project-doc-303")).toBeVisible();
  expect(log.find(l => l.method === "POST" && l.path.endsWith("/project-documents"))?.body).toEqual({ title: "Cut list", type: "cnc-program", tags: ["laser", "urgent"], shared: false });

  // edit metadata
  await page.getByTestId("button-project-doc-edit-303").click();
  await page.getByTestId("input-project-doc-title").fill("Cut list B");
  await page.getByTestId("button-project-doc-save").click();
  await expect(page.getByTestId("text-project-doc-title-303")).toHaveText("Cut list B");
  expect(log.filter(l => l.path === "/api/project-documents/303").at(-1).body).toMatchObject({ expectedVersion: 1, title: "Cut list B", tags: ["laser", "urgent"] });

  // google drive url as external link
  await page.getByTestId("button-project-doc-link-303").click();
  await page.getByTestId("input-project-doc-url").fill("https://drive.google.com/file/d/abc/view");
  await expect(page.getByTestId("dialog-project-doc-link")).toContainText("external link");
  await page.getByTestId("button-project-doc-link-save").click();
  await expect(page.getByTestId("dialog-project-doc-link")).toHaveCount(0);
  expect(log.find(l => l.path.endsWith("/revisions"))?.body).toEqual({ expectedVersion: 2, url: "https://drive.google.com/file/d/abc/view" });

  // raw upload
  await page.getByTestId("input-project-doc-file-303").setInputFiles({ name: "чертёж 1.pdf", mimeType: "application/pdf", buffer: Buffer.from("PDFBYTES") });
  await expect(page.getByTestId("project-doc-303")).toContainText("чертёж 1.pdf");
  const up = log.find(l => l.path.includes("/upload"));
  expect(up.path).toBe("/api/project-documents/303/upload?expectedVersion=3");
  expect(up.headers["content-type"]).toBe("application/octet-stream");
  expect(up.headers["x-file-name"]).toBe(encodeURIComponent("чертёж 1.pdf"));
  expect(up.headers["authorization"]).toBe("Bearer intercepted-transfer-ui");
  expect(up.raw?.toString()).toBe("PDFBYTES");

  // archive
  await page.getByTestId("button-project-doc-archive-303").click();
  await expect(page.getByTestId("project-doc-303")).toHaveCount(0);
  expect(log.filter(l => l.path === "/api/project-documents/303").at(-1).body).toEqual({ expectedVersion: 4, archived: true });

  // conflict: server version moves ahead without UI knowing
  lib.documents[0].version = 99;
  await page.getByTestId("button-project-doc-current-1").click();
  await expect(page.getByTestId("project-docs-banner")).toBeVisible();
});

test("panel: load error is explicit with retry", async ({ page }) => {
  await auth(page);
  let fail = true;
  const lib: Lib = { enabled: true, projectId: 900, canWrite: true, canShare: true, documents: seedDocs() };
  const log: any[] = [];
  await recordRoutes(page, lib, log, null); // registered first: the specific route below takes precedence
  await page.route("**/api/records/50/project-documents", route => fail
    ? route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Forbidden project" }) })
    : route.fallback());
  await page.goto("/xf-requests?recordId=50");
  await expect(page.getByTestId("project-documents-error")).toContainText("Forbidden project");
  fail = false;
  await page.getByTestId("button-project-documents-retry").click();
  await expect(page.getByTestId("project-documents-panel")).toBeVisible();
});

test("admin: project documents policy", async ({ page }) => {
  await auth(page);
  const puts: any[] = [];
  let policy: any = { projectEntityId: null, projectRelationFieldKey: null };
  await page.route("**/api/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const reply: Reply = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (await common(route, path, reply, true)) return;
    if (path === `/api/entities/${E}/project-documents-policy`) {
      if (req.method() === "PUT") { policy = req.postDataJSON(); puts.push(policy); }
      return reply(policy);
    }
    return reply([]);
  });
  const open = async () => {
    await page.goto("/admin/entities");
    await page.locator("tr", { hasText: "xf_requests" }).getByRole("button", { name: /Settings|Настройка/ }).click();
    await page.getByTestId(`menu-project-documents-policy-${E}`).click();
    await expect(page.getByTestId("dialog-project-documents-policy")).toBeVisible();
  };
  await open();
  await page.getByTestId("select-project-entity").click();
  await page.getByRole("option", { name: "Projects", exact: true }).click();
  await expect(page.getByTestId("button-project-docs-policy-save")).toBeDisabled();
  await page.getByTestId("select-project-relation-field").click();
  await expect(page.getByRole("option", { name: /positions/ })).toHaveCount(0);
  await page.getByRole("option", { name: /\(project\)/ }).click();
  await page.getByTestId("button-project-docs-policy-save").click();
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0]).toEqual({ projectEntityId: PROJ, projectRelationFieldKey: "project" });

  await open();
  await page.getByTestId("select-project-entity").click();
  await page.getByRole("option", { name: "Requests", exact: true }).click();
  await expect(page.getByTestId("text-project-same-entity")).toBeVisible();
  await page.getByTestId("button-project-docs-policy-save").click();
  await expect.poll(() => puts.length).toBe(2);
  expect(puts[1]).toEqual({ projectEntityId: E, projectRelationFieldKey: null });

  await open();
  await page.getByTestId("select-project-entity").click();
  await page.getByRole("option", { name: "Disabled", exact: true }).click();
  await page.getByTestId("button-project-docs-policy-save").click();
  await expect.poll(() => puts.length).toBe(3);
  expect(puts[2]).toEqual({ projectEntityId: null, projectRelationFieldKey: null });
});

test("transfer: explicit document selection sends current revision id", async ({ page }) => {
  await auth(page);
  const lib: Lib = { enabled: true, projectId: 900, canWrite: true, canShare: true, documents: seedDocs() };
  const log: any[] = [];
  await recordRoutes(page, lib, log, config);
  await page.goto("/xf-requests?recordId=50");
  const statusControl = page.getByTestId("record-dialog-status");
  await statusControl.getByRole("combobox").click();
  await page.getByRole("option", { name: "Ordered", exact: true }).click();
  await expect(page.getByTestId("record-transfer-dialog")).toBeVisible();
  const sel = page.getByTestId("transfer-document-selections");
  await expect(page.getByTestId("select-transfer-doc-drawing")).toContainText("Not selected");
  await expect(page.getByTestId("select-transfer-doc-contract")).toContainText("Not selected");
  await expect(sel).not.toContainText("subject");
  await page.getByTestId("select-transfer-doc-drawing").click();
  await page.getByRole("option", { name: /Spec/ }).click();
  await page.getByTestId("button-transfer-submit").click();
  await expect.poll(() => log.filter(l => l.path.endsWith("/transfers")).length).toBe(1);
  const t = log.find(l => l.path.endsWith("/transfers")).body;
  expect(t.documentSelections).toEqual({ drawing: 1 });
  expect(t.lines).toEqual([{ id: 501, quantity: 6 }]);
});

test("project root card: private scope unavailable, creation is shared only", async ({ page }) => {
  await auth(page);
  const lib: Lib = { enabled: true, projectId: 50, canWrite: false, canShare: true, documents: [] };
  const log: any[] = [];
  await recordRoutes(page, lib, log, null);
  await page.goto("/xf-requests?recordId=50");
  await page.getByTestId("button-project-doc-add").click();
  await expect(page.getByTestId("button-project-doc-scope-own")).toBeDisabled();
  await expect(page.getByTestId("button-project-doc-scope-shared")).toHaveClass(/border-sky-500/);
  await page.getByTestId("input-project-doc-title").fill("Master plan");
  await page.getByTestId("input-project-doc-type").fill("plan");
  await page.getByTestId("button-project-doc-save").click();
  await expect(page.getByTestId("project-doc-303")).toBeVisible();
  const posts = log.filter(l => l.method === "POST" && l.path.endsWith("/project-documents"));
  expect(posts).toHaveLength(1);
  expect(posts[0].body).toEqual({ title: "Master plan", type: "plan", tags: [], shared: true });
  await expect(page.getByTestId("badge-project-doc-scope-303")).toContainText("Shared");
});

import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";

// Real rendering of CardRelatedRecordsTable on the running Vite dev server.
// Every API call is intercepted: no database reads/writes happen.
test("copy-on-select: draft + saved rows, confirm/cancel, failures, races, read-only", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH ?? execFileSync("which", ["chromium"], { encoding: "utf8" }).trim() });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("erp_token", "isolated-intercepted-test"));
  const state = { me: { id: 1, language: "ru", permissions: { superAdmin: true }, roles: [] }, puts: [], posts: [], fail78: false, delay77: 0, gets: [] };
  const f = (id, fieldKey, fieldType, extra = {}) => ({ id, entityId: 2, fieldKey, fieldType, nameJson: { ru: fieldKey }, isActive: true, isRequired: false, sortOrder: id, permissionsJson: null, ...extra });
  const childFields = [
    f(1, "offer", "relation", { relationConfigJson: { relationId: 5 } }),
    f(3, "description", "text", { copyValueConfigJson: { relationFieldKey: "product", sourceFieldKey: "name" } }),
    f(4, "qty", "number", { copyValueConfigJson: { relationFieldKey: "product", sourceFieldKey: "price" } }),
    f(5, "product", "relation", { relationConfigJson: { relationId: 9 } }),
    f(6, "supplier", "relation", { relationConfigJson: { relationId: 10 } }),
    f(7, "note", "text", { copyValueConfigJson: { relationFieldKey: "supplier", sourceFieldKey: "secret" } }),
    f(8, "code", "text", { lockAfterCreate: true, copyValueConfigJson: { relationFieldKey: "product", sourceFieldKey: "name" } }),
  ];
  const rec = { id: 101, entityId: 2, version: 3, statusId: null, archivedAt: null, statusChangedAt: null, createdAt: "", updatedAt: "",
    valuesJson: { description: "Old", qty: 2, code: "LOCKED" } };
  const src = { 77: { name: "Valve", price: 12 }, 78: { name: "Pump", price: 40 } };
  await page.route("**/api/**", async route => {
    const req = route.request(); const url = req.url(); const method = req.method();
    if (url.endsWith("/auth/me")) return route.fulfill({ json: state.me });
    if (url.endsWith("/settings")) return route.fulfill({ json: { defaultLanguage: "ru" } });
    if (url.includes("/translations")) return route.fulfill({ json: [] });
    if (url.endsWith("/entities/1/relations")) return route.fulfill({ json: [{ id: 5, sourceEntityId: 1, targetEntityId: 2 }] });
    if (url.endsWith("/entities/2/fields")) return route.fulfill({ json: childFields });
    if (url.endsWith("/entities/3/fields")) return route.fulfill({ json: [{ id: 30, entityId: 3, fieldKey: "name", fieldType: "text", isActive: true, nameJson: {} }, { id: 31, entityId: 3, fieldKey: "price", fieldType: "number", isActive: true, nameJson: {} }] });
    if (url.endsWith("/entities/2/related-values")) return route.fulfill({ json: { columns: [], values: [] } });
    if (url.endsWith("/entities/2/card/records/query")) {
      assert.equal(method, "POST");
      return route.fulfill({ json: !state.deleted && req.postDataJSON().recordIds.includes(101) ? [rec] : [] });
    }
    if (url.endsWith("/records/101") && method === "GET") return route.fulfill({ json: rec });
    const m = url.match(/\/records\/(77|78)$/);
    if (m && method === "GET") {
      state.gets.push(m[1]);
      if (m[1] === "77" && state.delay77) await new Promise(r => setTimeout(r, state.delay77));
      if (m[1] === "78" && state.fail78) return route.fulfill({ status: 500, json: { error: "boom" } });
      return route.fulfill({ json: { id: Number(m[1]), entityId: 3, version: 1, valuesJson: src[m[1]] } });
    }
    if (url.endsWith("/records/101") && method === "PUT") { state.puts.push(req.postDataJSON()); return route.fulfill({ json: { ...rec, version: 4 } }); }
    if (url.endsWith("/entities/2/records") && method === "POST") { state.posts.push(req.postDataJSON()); return route.fulfill({ json: { ...rec, id: 300 } }); }
    return route.fulfill({ status: 403, json: { error: "Unexpected API request " + url } });
  });
  await page.route("**/__related_table_test", route => route.fulfill({
    contentType: "text/html",
    body: `<html><body><div id="root"></div><script type="module">
      import RefreshRuntime from "/@react-refresh";
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => (type) => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import("/src/index.css");
      const src = await (await fetch("/src/components/CardRelatedRecordsTable.tsx")).text();
      const version = src.match(/react.js(\\?v=[a-z0-9]+)/)[1];
      const {default: React} = await import("/node_modules/.vite/deps/react.js" + version);
      const {default: {createRoot}} = await import("/node_modules/.vite/deps/react-dom_client.js" + version);
      const {QueryClient, QueryClientProvider} = await import("/node_modules/.vite/deps/@tanstack_react-query.js" + version);
      const {CardRelatedRecordsTable} = await import("/src/components/CardRelatedRecordsTable.tsx");
      const i18nUrl = src.match(/from "([^"]*\\/lib\\/i18n\\.tsx[^"]*)"/)[1];
      const authUrl = src.match(/from "([^"]*\\/lib\\/auth\\.tsx[^"]*)"/)[1];
      const {I18nProvider} = await import(i18nUrl);
      const {AuthProvider} = await import(authUrl);
      const root = createRoot(document.getElementById("root"));
      const h = React.createElement;
      let key = 0;
      window.changed = 0; window.links = [];
      window.renderTable = (props = {}) => {
        const client = new QueryClient({defaultOptions:{mutations:{retry:false}}});
        root.render(h(QueryClientProvider, {client}, h(AuthProvider, null, h(I18nProvider, null,
          h(CardRelatedRecordsTable, {key: ++key, entityId: 1, relatedEntityIdHint: 2, ids: [101],
            field: {id: 50, entityId: 1, fieldKey: "lines", fieldType: "relation", nameJson: {}, relationConfigJson: {relationId: 5, selectionMode: "multiple"}},
            columns: ["description", "qty", "product", "supplier", "note"],
            renderValue: (_f, v) => v == null ? "—" : String(v),
            editable: true, parentRecordId: 10, onChanged: () => { window.changed += 1; },
            renderRelationDraftInput: ({field, value, onChange}) => h("span", null,
              h("button", {type: "button", "data-testid": "pick-" + field.fieldKey + "-77", onClick: () => onChange(77)}, "77"),
              h("button", {type: "button", "data-testid": "pick-" + field.fieldKey + "-78", onClick: () => onChange(78)}, "78"),
              h("button", {type: "button", "data-testid": "clear-" + field.fieldKey, onClick: () => onChange(null)}, "x"),
              h("i", {"data-testid": "val-" + field.fieldKey}, String(value))),
            renderRelationRowEditor: ({field, record, interceptChoose}) => h("button", {type: "button", "data-testid": "row-pick-" + field.fieldKey + "-" + record.id,
              onClick: () => { const link = async () => { window.links.push(field.fieldKey); return 9; }; void (interceptChoose ? interceptChoose(78, link) : link()); }}, "row"),
            ...props})))));
      };
      window.renderTable();
    </script></body></html>`,
  }));
  try {
    await page.goto(`${process.env.FRONTEND_URL ?? "http://localhost:80"}/__related_table_test`);
    await page.getByTestId("row-related-lines-101").waitFor({ timeout: 15000 });
    const desc = () => page.getByTestId("input-related-draft-lines-1-description").inputValue();
    const qty = () => page.getByTestId("input-related-draft-lines-1-qty").inputValue();
    await page.getByTestId("button-add-related-row-lines").click();

    // Explicit selection copies into empty draft cells.
    await page.getByTestId("pick-product-77").click();
    await page.waitForFunction(() => document.querySelector('[data-testid="val-product"]')?.textContent === "77");
    assert.equal(await desc(), "Valve"); assert.equal(await qty(), "12");

    // Copied value stays editable.
    await page.getByTestId("input-related-draft-lines-1-description").fill("Valve custom");

    // Replacement asks; cancel keeps prior selection and every value.
    await page.getByTestId("pick-product-78").click();
    await page.getByTestId("dialog-copy-overwrite").waitFor();
    await page.getByTestId("button-copy-overwrite-cancel").click();
    await page.getByTestId("dialog-copy-overwrite").waitFor({ state: "detached" });
    assert.equal(await page.getByTestId("val-product").textContent(), "77");
    assert.equal(await desc(), "Valve custom"); assert.equal(await qty(), "12");

    // Confirm replaces.
    await page.getByTestId("pick-product-78").click();
    await page.getByTestId("button-copy-overwrite-confirm").click();
    await page.waitForFunction(() => document.querySelector('[data-testid="val-product"]')?.textContent === "78");
    assert.equal(await desc(), "Pump"); assert.equal(await qty(), "40");

    // Confirmation race: a newer selection supersedes the open dialog; the stale
    // run's cancellation must not close the newer dialog.
    await page.getByTestId("pick-product-77").click();
    await page.getByTestId("dialog-copy-overwrite").waitFor();
    const n0 = state.gets.length;
    await page.evaluate(() => document.querySelector('[data-testid="pick-product-77"]').click());
    while (state.gets.length === n0) await page.waitForTimeout(50);
    await page.waitForTimeout(400);
    assert.equal(await page.getByTestId("dialog-copy-overwrite").count(), 1, "newer dialog stays open");
    await page.getByTestId("button-copy-overwrite-confirm").click();
    await page.waitForFunction(() => document.querySelector('[data-testid="val-product"]')?.textContent === "77");
    assert.equal(await desc(), "Valve");
    await page.getByTestId("pick-product-78").click();
    await page.getByTestId("button-copy-overwrite-confirm").click();
    await page.waitForFunction(() => document.querySelector('[data-testid="val-product"]')?.textContent === "78");

    // Clearing the relation keeps the snapshots.
    await page.getByTestId("clear-product").click();
    await page.waitForFunction(() => document.querySelector('[data-testid="val-product"]')?.textContent === "null");
    assert.equal(await desc(), "Pump");

    // Failed fetch: nothing changes, error is reported.
    state.fail78 = true;
    const n1 = state.gets.length;
    await page.getByTestId("pick-product-78").click().catch(() => {});
    while (state.gets.length === n1) await page.waitForTimeout(50);
    await page.waitForTimeout(300); // toast host is not mounted in this harness; assert state instead
    assert.equal(await page.getByTestId("val-product").textContent(), "null");
    assert.equal(await desc(), "Pump");
    state.fail78 = false;

    // Hidden source field (absent from the source entity's visible metadata): explicit error, no link.
    const n2 = state.gets.length;
    await page.getByTestId("pick-supplier-77").click();
    while (state.gets.length === n2) await page.waitForTimeout(50);
    await page.waitForTimeout(300);
    assert.equal(await page.getByTestId("val-supplier").textContent(), "null");

    // Race: slow older response is ignored when a newer selection wins.
    await page.getByTestId("input-related-draft-lines-1-description").fill("");
    await page.getByTestId("input-related-draft-lines-1-qty").fill("");
    state.delay77 = 800;
    await page.getByTestId("pick-product-77").click();
    await page.getByTestId("pick-product-78").click();
    await page.waitForFunction(() => document.querySelector('[data-testid="val-product"]')?.textContent === "78");
    await page.waitForTimeout(1100);
    assert.equal(await page.getByTestId("val-product").textContent(), "78");
    assert.equal(await desc(), "Pump");
    state.delay77 = 0;

    await page.getByTestId("button-save-related-rows-lines").click();
    await page.waitForFunction(() => window.changed >= 1);
    assert.deepEqual(state.posts[0].relationSelections, [{ fieldKey: "offer", linkedRecordIds: [10] }, { fieldKey: "product", linkedRecordIds: [78] }]);
    assert.equal(state.posts[0].valuesJson.description, "Pump");
    assert.equal(state.posts[0].valuesJson.qty, 40);

    // Saved row: one atomic PUT with values + relationSelections + expectedVersion; no link call;
    // the locked (lockAfterCreate, filled) destination is never touched.
    await page.getByTestId("row-pick-product-101").click();
    await page.getByTestId("button-copy-overwrite-confirm").click();
    await page.waitForFunction(() => window.changed >= 2);
    assert.deepEqual(state.puts.at(-1), { valuesJson: { description: "Pump", qty: 40 },
      relationSelections: [{ fieldKey: "product", linkedRecordIds: [78] }], expectedVersion: 3 });
    assert.deepEqual(await page.evaluate(() => window.links), []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

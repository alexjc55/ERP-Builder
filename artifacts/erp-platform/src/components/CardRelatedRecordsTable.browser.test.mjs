import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";

// Real rendering of CardRelatedRecordsTable on the running Vite dev server.
// Every API call is intercepted: no database reads/writes happen.
test("related table: inline CAS edit, atomic multi-row create, read-only without permissions", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH ?? execFileSync("which", ["chromium"], { encoding: "utf8" }).trim() });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("erp_token", "isolated-intercepted-test"));
  const state = { me: { id: 1, language: "ru", permissions: { superAdmin: true }, roles: [] }, puts: [], posts: [], conflict: false };
  const f = (id, fieldKey, fieldType, extra = {}) => ({ id, entityId: 2, fieldKey, fieldType, nameJson: { ru: fieldKey }, isActive: true, isRequired: false, sortOrder: id, permissionsJson: null, ...extra });
  const childFields = [
    f(1, "offer", "relation", { relationConfigJson: { relationId: 5 } }),
    f(2, "line_no", "auto_number", { configJson: { numbering: { prefix: "L" } } }),
    f(3, "description", "text"),
    f(4, "qty", "number", { isRequired: true }),
    f(5, "product", "relation", { relationConfigJson: { relationId: 9 } }),
  ];
  const rec = { id: 101, entityId: 2, version: 3, statusId: null, archivedAt: null, statusChangedAt: null, createdAt: "", updatedAt: "",
    valuesJson: { line_no: "L-1", description: "Pump", qty: 2 } };
  await page.route("**/api/**", async route => {
    const req = route.request(); const url = req.url(); const method = req.method();
    if (url.endsWith("/auth/me")) return route.fulfill({ json: state.me });
    if (url.endsWith("/settings")) return route.fulfill({ json: { defaultLanguage: "ru" } });
    if (url.includes("/translations")) return route.fulfill({ json: [] });
    if (url.endsWith("/entities/1/relations")) return route.fulfill({ json: [{ id: 5, sourceEntityId: 1, targetEntityId: 2 }] });
    if (url.endsWith("/entities/2/fields")) return route.fulfill({ json: childFields });
    if (url.endsWith("/entities/2/related-values")) return route.fulfill({ json: { columns: [{ fieldKey: "product", relatedFieldType: "text" }],
      values: [{ recordId: 101, fieldKey: "product", linkedRecordId: 77, value: "Valve DN50" }] } });
    if (url.endsWith("/entities/2/card/records/query")) {
      assert.equal(method, "POST");
      return route.fulfill({ json: !state.deleted && req.postDataJSON().recordIds.includes(101) ? [rec] : [] });
    }
    if (url.endsWith("/records/101") && method === "GET") {
      if (state.puts.length) await new Promise(resolve => setTimeout(resolve, 600));
      return route.fulfill({ json: rec });
    }
    if (url.endsWith("/records/101") && method === "PUT") {
      state.puts.push(req.postDataJSON());
      if (state.conflict) return route.fulfill({ status: 409, json: { error: "version conflict" } });
      rec.valuesJson = { ...rec.valuesJson, ...req.postDataJSON().valuesJson };
      rec.version += 1;
      return route.fulfill({ json: rec });
    }
    if (url.endsWith("/entities/2/records") && method === "POST") {
      state.posts.push(req.postDataJSON());
      return route.fulfill({ json: { ...rec, id: 200 + state.posts.length } });
    }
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
      function TableHarness(props) {
        const [refreshKey, setRefreshKey] = React.useState(0);
        return h(CardRelatedRecordsTable, {...props, refreshKey, onChanged: () => {
          setRefreshKey(k => k + 1); props.onChanged?.();
        }});
      }
      let key = 0;
      window.changed = 0;
      window.renderTable = (props = {}) => {
        const client = new QueryClient({defaultOptions:{mutations:{retry:false}}});
        root.render(h(QueryClientProvider, {client}, h(AuthProvider, null, h(I18nProvider, null,
          h(TableHarness, {key: ++key, entityId: 1, relatedEntityIdHint: 2, ids: [101],
            field: {id: 50, entityId: 1, fieldKey: "lines", fieldType: "relation", nameJson: {}, relationConfigJson: {relationId: 5, selectionMode: "multiple"}},
            columns: ["line_no", "description", "qty", "product"],
            renderValue: (_f, v) => v == null ? "—" : String(v),
            editable: true, parentRecordId: 10, onChanged: () => { window.changed += 1; },
            renderRelationDraftInput: ({value, onChange}) => h("button", {type: "button", "data-testid": "stub-product-picker", onClick: () => onChange(77)}, value == null ? "pick" : "picked " + value),
            ...props})))));
      };
      window.renderTable();
    </script></body></html>`,
  }));
  try {
    await page.goto(`${process.env.FRONTEND_URL ?? "http://localhost:80"}/__related_table_test`);
    await page.getByTestId("row-related-lines-101").waitFor({ timeout: 15000 });
    assert.equal(await page.getByTestId("row-related-lines-101").getByText("Valve DN50").count(), 1);
    // auto_number is never editable; scalar cells are.
    assert.equal(await page.getByTestId("button-edit-related-cell-lines-101-line_no").count(), 0);
    await page.getByTestId("button-edit-related-cell-lines-101-qty").click();
    await page.getByTestId("input-related-cell-lines-101-qty").fill("5,5");
    await page.evaluate(() => {
      const row = document.querySelector('[data-testid="row-related-lines-101"]');
      window.rowDisappeared = false;
      window.rowWatch = new MutationObserver(() => { if (!row.isConnected) window.rowDisappeared = true; });
      window.rowWatch.observe(document.body, { childList: true, subtree: true });
    });
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.changed === 1);
    assert.deepEqual(state.puts[0], { valuesJson: { qty: 5.5 }, expectedVersion: 3 });
    assert.equal(await page.getByTestId("row-related-lines-101").isVisible(), true);
    await page.waitForTimeout(750);
    assert.equal(await page.evaluate(() => window.rowDisappeared), false, "Row must stay mounted during parent refresh and slow GET");
    await page.evaluate(() => window.rowWatch.disconnect());

    // Version conflict: surfaced, no crash, parent is not told about a change.
    state.conflict = true;
    await page.getByTestId("button-edit-related-cell-lines-101-description").click();
    await page.getByTestId("input-related-cell-lines-101-description").fill("Pump X");
    await page.keyboard.press("Enter");
    await page.getByTestId("button-edit-related-cell-lines-101-description").waitFor();
    assert.equal(state.puts.length, 2);
    assert.equal(state.puts[1].expectedVersion, 4);
    assert.equal(await page.evaluate(() => window.changed), 1);

    // Multiple lines without a modal: Enter in the last row opens the next row.
    await page.getByTestId("button-add-related-row-lines").click();
    await page.getByTestId("input-related-draft-lines-1-description").fill("Seal kit");
    await page.getByTestId("input-related-draft-lines-1-qty").fill("3");
    await page.getByTestId("row-related-draft-lines-1").getByTestId("stub-product-picker").click();
    await page.keyboard.press("Tab");
    await page.getByTestId("input-related-draft-lines-1-qty").press("Enter");
    await page.getByTestId("input-related-draft-lines-2-qty").fill("1");
    assert.equal(await page.getByTestId("input-related-draft-lines-1-line_no").count(), 0);
    await page.getByTestId("button-save-related-rows-lines").click();
    await page.waitForFunction(() => window.changed === 2);
    assert.equal(state.posts.length, 2, "one atomic create per line, no separate link call");
    assert.deepEqual(state.posts[0], { valuesJson: { description: "Seal kit", qty: 3 },
      relationSelections: [{ fieldKey: "offer", linkedRecordIds: [10] }, { fieldKey: "product", linkedRecordIds: [77] }] });
    assert.deepEqual(state.posts[1], { valuesJson: { qty: 1 }, relationSelections: [{ fieldKey: "offer", linkedRecordIds: [10] }] });
    assert.equal(await page.getByTestId("row-related-draft-lines-1").count(), 0);

    // Invalid number stays as a draft with an error; nothing is sent.
    await page.getByTestId("button-add-related-row-lines").click();
    await page.getByTestId("input-related-draft-lines-3-qty").fill("abc");
    await page.getByTestId("button-save-related-rows-lines").click();
    await page.getByTestId("text-draft-error-lines-3").waitFor();
    assert.equal(state.posts.length, 2);

    // No parent record (create mode) or non-editable mode: read-only.
    for (const props of [{ parentRecordId: null }, { editable: false }]) {
      await page.evaluate(p => window.renderTable(p), props);
      await page.getByTestId("row-related-lines-101").waitFor();
      assert.equal(await page.getByTestId("button-add-related-row-lines").count(), 0);
      assert.equal(await page.getByTestId("button-edit-related-cell-lines-101-qty").count(), 0);
    }

    // View-only role: read-only table even in edit mode.
    state.me = { id: 2, language: "ru", roleId: 3, roleIds: [3], roles: [], permissions: { records: { "2": { view: true } } } };
    await page.evaluate(() => { localStorage.setItem("erp_token", "isolated-2"); });
    await page.reload();
    await page.getByTestId("row-related-lines-101").waitFor({ timeout: 15000 });
    assert.equal(await page.getByTestId("button-add-related-row-lines").count(), 0);
    assert.equal(await page.getByTestId("button-edit-related-cell-lines-101-qty").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

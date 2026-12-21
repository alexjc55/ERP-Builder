import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";

// Real rendering of CardRelatedRecordsTable on the running Vite dev server.
// Every API call is intercepted: no database reads/writes happen.
test("related table UX: select inline edit, resizable persisted widths, wrapping", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH ?? execFileSync("which", ["chromium"], { encoding: "utf8" }).trim() });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("erp_token", "isolated-intercepted-test"));
  const state = { me: { id: 1, language: "ru", permissions: { superAdmin: true }, roles: [] }, puts: [], posts: [], deletes: [], deleted: false, conflict: false };
  const f = (id, fieldKey, fieldType, extra = {}) => ({ id, entityId: 2, fieldKey, fieldType, nameJson: { ru: fieldKey }, isActive: true, isRequired: false, sortOrder: id, permissionsJson: null, ...extra });
  const childFields = [
    f(1, "offer", "relation", { relationConfigJson: { relationId: 5 } }),
    f(2, "line_no", "auto_number", { configJson: { numbering: { prefix: "L" } } }),
    f(3, "description", "text"),
    f(4, "qty", "number", { isRequired: true }),
    f(5, "product", "relation", { textDirection: "rtl", relationConfigJson: { relationId: 9 } }),
    f(6, "unit", "select", { nameJson: { ru: "Единица измерения товара" }, optionsJson: [{ value: "pcs", labelJson: { ru: "шт" } }, { value: "m", labelJson: { ru: "метр" } }] }),
    f(7, "location", "text"),
    f(8, "price", "number"),
    f(9, "subtotal", "function", { formulaConfigJson: { expression: "{qty} * {price}", decimals: 2 } }),
    f(10, "total", "function", { formulaConfigJson: { expression: "{subtotal} * 1.18", decimals: 2 } }),
  ];
  const rec = { id: 101, entityId: 2, version: 3, statusId: null, archivedAt: null, statusChangedAt: null, createdAt: "", updatedAt: "",
    valuesJson: { line_no: "L-1", description: "Pump", qty: 2, unit: "pcs", location: "Склад" } };
  await page.route("**/api/**", async route => {
    const req = route.request(); const url = req.url(); const method = req.method();
    if (url.endsWith("/auth/me")) return route.fulfill({ json: state.me });
    if (url.endsWith("/settings")) return route.fulfill({ json: { defaultLanguage: "ru" } });
    if (url.includes("/translations")) return route.fulfill({ json: [] });
    if (url.endsWith("/entities/1/relations")) return route.fulfill({ json: [{ id: 5, sourceEntityId: 1, targetEntityId: 2 }] });
    if (url.endsWith("/entities/2/fields")) return route.fulfill({ json: childFields });
    if (url.endsWith("/entities/2")) return route.fulfill({ json: { id: 2, allowNoStatus: true, statusManualEditPolicy: "allowed", statusManualEditUserIds: [] } });
    if (url.endsWith("/entities/2/transitions")) return route.fulfill({ json: [] });
    if (url.endsWith("/entities/2/statuses")) return route.fulfill({ json: [
      { id: 11, nameJson: { ru: "В составе КП" }, color: "#22aa88" },
      { id: 12, nameJson: { ru: "Доп. заказ" }, color: "#2288aa" },
    ] });
    if (url.endsWith("/entities/2/related-values")) return route.fulfill({ json: { columns: [{ fieldKey: "product", relatedFieldType: "text" }],
      values: [{ recordId: 101, fieldKey: "product", linkedRecordId: 77, value: "Valve DN50 stainless flanged with very long descriptive name" }] } });
    if (url.endsWith("/entities/2/card/records/query")) {
      assert.equal(method, "POST");
      return route.fulfill({ json: !state.deleted && req.postDataJSON().recordIds.includes(101) ? [rec] : [] });
    }
    if (url.endsWith("/records/101") && method === "GET") return state.deleted
      ? route.fulfill({ status: 404, json: { error: "Not found" } }) : route.fulfill({ json: rec });
    if (url.endsWith("/records/101") && method === "DELETE") {
      state.deletes.push(req.postDataJSON());
      if (state.conflict) return route.fulfill({ status: 409, json: { error: "version conflict" } });
      state.deleted = true;
      return route.fulfill({ json: { success: true } });
    }
    if (url.endsWith("/records/101") && method === "PUT") {
      state.puts.push(req.postDataJSON());
      return state.conflict ? route.fulfill({ status: 409, json: { error: "version conflict" } }) : route.fulfill({ json: { ...rec, version: 4 } });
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
      let key = 0;
      window.changed = 0;
      window.renderTable = (props = {}) => {
        const client = new QueryClient({defaultOptions:{mutations:{retry:false}}});
        root.render(h(QueryClientProvider, {client}, h(AuthProvider, null, h(I18nProvider, null,
          h(CardRelatedRecordsTable, {key: ++key, entityId: 1, relatedEntityIdHint: 2, ids: [101],
            field: {id: 50, entityId: 1, fieldKey: "lines", fieldType: "relation", nameJson: {}, relationConfigJson: {relationId: 5, selectionMode: "multiple"}},
            columns: ["line_no", "description", "qty", "unit", "location", "product", "price", "total"],
            renderValue: (f, v) => v == null ? "—" : f.fieldType === "select" ? ((f.optionsJson || []).find(o => o.value === v)?.labelJson?.ru ?? String(v)) : String(v),
            renderRelationRowEditor: ({display}) => h("button", {type: "button", "data-testid": "stub-row-picker", className: "truncate"}, h("span", {className: "truncate whitespace-nowrap"}, display)),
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
    await page.evaluate(() => { localStorage.removeItem("erp:related-colwidths:1:1:lines"); window.renderTable(); });
    await page.getByTestId("row-related-lines-101").waitFor({ timeout: 15000 });
    // Select: localized label shown, stable value stored, CAS kept.
    assert.equal(await page.getByTestId("cell-related-lines-101-product").locator("[dir]").first().getAttribute("dir"), "rtl");
    assert.equal(await page.getByTestId("cell-related-lines-101-location").locator("[dir]").first().getAttribute("dir"), "ltr");
    assert.equal(await page.getByTestId("button-edit-related-cell-lines-101-unit").innerText(), "шт");
    await page.getByTestId("button-edit-related-cell-lines-101-unit").click();
    const sel = page.getByTestId("select-related-cell-lines-101-unit");
    assert.deepEqual(await sel.locator("option").allInnerTexts(), ["—", "шт", "метр"]);
    await sel.selectOption("m");
    await page.waitForFunction(() => window.changed === 1);
    assert.deepEqual(state.puts[0], { valuesJson: { unit: "m" }, expectedVersion: 3 });
    // location is an ordinary text cell.
    await page.getByTestId("button-edit-related-cell-lines-101-location").click();
    await page.getByTestId("input-related-cell-lines-101-location").fill("Цех 2");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.changed === 2);
    assert.deepEqual(state.puts[1], { valuesJson: { location: "Цех 2" }, expectedVersion: 3 });
    // Draft row uses the same select with stored value.
    await page.getByTestId("button-add-related-row-lines").click();
    await page.getByTestId("input-related-draft-lines-1-qty").fill("4");
    await page.getByTestId("input-related-draft-lines-1-price").fill("10");
    const preview = page.getByTestId("formula-related-draft-lines-1-total");
    assert.match(await preview.innerText(), /47[.,]20/);
    await page.getByTestId("input-related-draft-lines-1-qty").fill("2,5");
    assert.match(await preview.innerText(), /29[.,]50/);
    await page.getByTestId("input-related-draft-lines-1-price").fill("20");
    assert.match(await preview.innerText(), /59[.,]00/);
    assert.equal(state.posts.length, 0, "Formula preview must not save the draft");
    await page.getByTestId("select-related-draft-lines-1-unit").selectOption("m");
    await page.getByTestId("button-save-related-rows-lines").click();
    await page.waitForFunction(() => window.changed === 3);
    assert.deepEqual(state.posts[0].valuesJson, { qty: 2.5, unit: "m", price: 20 });

    // Wrapping: header and relation cell (nested truncate spans) wrap, row grows.
    const hdr = page.getByTestId("header-related-lines-unit");
    const handle = page.getByTestId("resize-related-lines-unit");
    const h0 = (await hdr.boundingBox()).height;
    let box = await handle.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(1, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    const w1 = (await hdr.boundingBox()).width;
    assert.ok(w1 <= 60, "dragged to min width, got " + w1);
    assert.ok((await hdr.boundingBox()).height > h0, "narrow header wraps to more lines");
    const row = page.getByTestId("row-related-lines-101");
    const r0 = (await row.boundingBox()).height;
    box = await page.getByTestId("resize-related-lines-product").boundingBox();
    await page.mouse.move(box.x + 2, box.y + 5); await page.mouse.down();
    await page.mouse.move(1, box.y + 5, { steps: 8 }); await page.mouse.up();
    assert.ok((await row.boundingBox()).height > r0, "narrow relation column makes row taller");
    const pick = page.getByTestId("stub-row-picker").locator("span");
    assert.equal(await pick.evaluate(e => getComputedStyle(e).whiteSpace), "normal");
    assert.equal(await pick.evaluate(e => e.scrollWidth <= e.clientWidth + 1), true, "no clipped text");
    // Keyboard resize incl. status sentinel absent here: use location column.
    await page.getByTestId("resize-related-lines-location").focus();
    const lw = (await page.getByTestId("header-related-lines-location").boundingBox()).width;
    await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
    const lw2 = (await page.getByTestId("header-related-lines-location").boundingBox()).width;
    assert.ok(Math.abs(lw2 - (lw + 32)) <= 2, `keyboard grows by 32 (${lw} -> ${lw2})`);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("erp:related-colwidths:1:1:lines")));
    assert.equal(stored.unit, 56);
    assert.equal(stored.product, 56);
    // Persisted across remount; RTL inverts keyboard direction.
    await page.evaluate(() => { document.documentElement.dir = "rtl"; window.renderTable(); });
    await page.getByTestId("row-related-lines-101").waitFor();
    assert.ok((await page.getByTestId("header-related-lines-unit").boundingBox()).width <= 60);
    await page.getByTestId("resize-related-lines-location").focus();
    await page.keyboard.press("ArrowLeft");
    const st2 = await page.evaluate(() => JSON.parse(localStorage.getItem("erp:related-colwidths:1:1:lines")));
    assert.equal(st2.location, stored.location + 16);
    // Status column is resizable too.
    await page.evaluate(() => { document.documentElement.dir = "ltr"; window.renderTable({ columns: ["description", "__status__"] }); });
    await page.getByTestId("resize-related-lines-__status__").focus();
    await page.keyboard.press("ArrowRight");
    const st3 = await page.evaluate(() => JSON.parse(localStorage.getItem("erp:related-colwidths:1:1:lines")));
    assert.ok(st3.__status__ > 0);
    // Wide columns must overflow inside the block, not shrink to fit it.
    await page.evaluate(() => {
      localStorage.setItem("erp:related-colwidths:1:1:lines", JSON.stringify({
        description: 480, unit: 480, location: 480, __status__: 480,
      }));
      window.renderTable({ columns: ["description", "unit", "location", "__status__"] });
    });
    await page.getByTestId("header-related-lines-unit").waitFor();
    assert.ok(Math.abs((await page.getByTestId("header-related-lines-unit").boundingBox()).width - 480) < 2);
    const overflow = await page.getByTestId("scroll-related-lines").evaluate(el => {
      el.scrollLeft = 400;
      return { content: el.scrollWidth, visible: el.clientWidth, moved: el.scrollLeft };
    });
    assert.ok(overflow.content > overflow.visible, "Table must overflow its own scrolling container");
    assert.ok(overflow.moved > 0, "Horizontal scrolling must be possible");
    // Read-only blocks never offer destructive actions.
    await page.evaluate(() => window.renderTable({ columns: ["description", "__status__"] }));
    await page.getByTestId("button-edit-related-status-lines-101").click();
    await page.getByTestId("select-related-status-lines-101").selectOption("12");
    await page.waitForFunction(() => window.changed === 4);
    assert.deepEqual(state.puts.at(-1), { statusId: 12, expectedVersion: 3 });
    await page.evaluate(() => window.renderTable({ editable: false }));
    await page.getByTestId("row-related-lines-101").waitFor();
    assert.equal(await page.getByTestId("button-delete-related-lines-101").count(), 0);
    assert.equal(await page.getByTestId("button-edit-related-status-lines-101").count(), 0);
    await page.evaluate(() => window.renderTable());
    await page.getByTestId("button-delete-related-lines-101").click();
    await page.getByRole("button", { name: "Отмена", exact: true }).click();
    assert.equal(state.deletes.length, 0);
    state.conflict = true;
    await page.getByTestId("button-delete-related-lines-101").click();
    await page.getByTestId("confirm-delete-related").click();
    await page.getByTestId("confirm-delete-related").waitFor({ state: "hidden" });
    assert.equal(await page.getByTestId("row-related-lines-101").count(), 1);
    state.conflict = false;
    await page.getByTestId("button-delete-related-lines-101").click();
    await page.getByTestId("confirm-delete-related").click();
    await page.getByTestId("row-related-lines-101").waitFor({ state: "detached" });
    assert.deepEqual(state.deletes, [{ expectedVersion: 3 }, { expectedVersion: 3 }]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

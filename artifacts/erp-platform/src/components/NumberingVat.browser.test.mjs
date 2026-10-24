import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { transformWithEsbuild } from "vite";
import { chromium } from "@playwright/test";

// Stage 2 numbering + ERP VAT: the REAL record serializer runs in a browser and the
// create/update requests are intercepted. No database access.
test("create/update payloads never carry auto_number and omit unset ERP VAT", async () => {
  const source = readFileSync(new URL("./EntityRecords.tsx", import.meta.url), "utf8");
  const converter = source.slice(source.indexOf("function formToValues("), source.indexOf("\nfunction renderCellValue("));
  const { code } = await transformWithEsbuild(converter, "formToValues.ts");
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH ?? execFileSync("which", ["chromium"], { encoding: "utf8" }).trim() });
  try {
    const page = await browser.newPage();
    const writes = [];
    await page.route("**/api/**", route => {
      const req = route.request();
      if (req.method() !== "GET") writes.push({ method: req.method(), url: req.url(), body: req.postDataJSON() });
      return route.fulfill({ json: { id: 1, valuesJson: { doc_no: "INV-00042", vat: 18 } } });
    });
    await page.goto(process.env.PREVIEW_URL ?? "http://localhost:80/");
    await page.evaluate(async (serializer) => {
      const formToValues = new Function(serializer + "\nreturn formToValues;")();
      const fields = [
        { fieldKey: "doc_no", fieldType: "auto_number", isActive: true, numberingConfigJson: { prefix: "INV-", nextNumber: 42, minDigits: 5 } },
        { fieldKey: "vat", fieldType: "number", isActive: true, defaultValueSource: "erp_vat" },
        { fieldKey: "vat_pct", fieldType: "percent", isActive: true, defaultValueSource: "erp_vat" },
        { fieldKey: "title", fieldType: "text", isActive: true },
      ];
      const post = (url, method, valuesJson) => fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ valuesJson }) });
      // Create: stale number from a previous record + unset VAT, explicit percent.
      await post("/api/entities/7/records", "POST", formToValues(fields, { doc_no: "INV-00041", vat: "", vat_pct: "17", title: "A" }));
      // Edit: auto_number still excluded even when the form carries the assigned value.
      await post("/api/records/1", "PUT", formToValues(fields, { doc_no: "INV-00042", vat: 18, vat_pct: "", title: "B" }, true));
    }, code);
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[0].body.valuesJson, { vat_pct: 17, title: "A" });
    assert.ok(!("vat" in writes[0].body.valuesJson), "unset ERP VAT must be omitted on create");
    assert.deepEqual(writes[1].body.valuesJson, { vat: 18, vat_pct: null, title: "B" });
    for (const w of writes) assert.ok(!("doc_no" in w.body.valuesJson), "auto_number must never be sent");
  } finally {
    await browser.close();
  }
});

test("record surfaces treat auto_number as read-only and the old policy UI is gone", () => {
  const src = readFileSync(new URL("./EntityRecords.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("useGetDocumentPolicy"), "document-policy hooks must not drive defaults");
  assert.match(src, /function scalarFieldLocked[\s\S]{0,200}isAutoNumberField\(field\)\) return true/);
  assert.match(src, /function supportsBulkFieldValue[\s\S]{0,500}!isAutoNumberField\(field\)/);
  const entities = readFileSync(new URL("../pages/admin/entities.tsx", import.meta.url), "utf8");
  assert.ok(!entities.includes("DocumentPolicyDialog") && !entities.includes("menu-document-policy"));
});

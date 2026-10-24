import { test } from "node:test";
import assert from "node:assert/strict";
import type { EntityField } from "@workspace/db";
import { validateValues } from "../routes/records";
const fields = [
  { fieldKey: "number", fieldType: "auto_number", isRequired: true },
  { fieldKey: "vat", fieldType: "number", defaultValueSource: "erp_vat", isRequired: true, nameJson: { ru: "НДС" } },
  { fieldKey: "title", fieldType: "text" },
] as EntityField[];
test("creation leaves number and unset VAT to the database", () => {
  assert.deepEqual(validateValues(fields, { number: "forged", vat: null, title: "new" }, false), { values: { title: "new" } });
  assert.deepEqual(validateValues(fields, { vat: 18 }, false), { values: { vat: 18 } });
});
test("edit validation preserves the server number while ignoring spoofed values", () => {
  assert.deepEqual(validateValues(fields, { number: "forged", vat: 18, title: "changed" }, false,
    { number: "INV-41", vat: 18, title: "old" }), { values: { number: "INV-41", vat: 18, title: "changed" } });
});
test("invalid VAT fails before reaching the DB", () => {
  for (const vat of [-1, 101, 18.123, "bad"]) assert.ok("error" in validateValues(fields, { vat }, false));
});

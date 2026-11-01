import assert from "node:assert/strict";
import test from "node:test";
import { textFormatError } from "@workspace/db";
import { validateValues } from "../routes/records";

test("text formats preserve prefixes/zeros and reject links with actionable guidance", () => {
  for (const value of ["4525", "004525", "ORD-004525", "אב-12", "A/12", "A_12"]) assert.equal(textFormatError(value, { mode: "code" }), null);
  for (const value of ["https://google.com", "www.example.com", "google.com", "ABC 12", "12\n34"]) assert.match(textFormatError(value, { mode: "code" })!, /Введите/);
  assert.equal(textFormatError("004525", { mode: "digits" }), null);
  assert.ok(textFormatError("A12", { mode: "digits" }));
  assert.equal(textFormatError("AB-0012", { mode: "mask", mask: "AA-####" }), null);
  assert.ok(textFormatError("AB-001", { mode: "mask", mask: "AA-####" }));
  assert.ok(textFormatError("1234", { maxLength: 3 }));
  assert.equal(textFormatError("arbitrary text", {}), null);
});

test("shared write validation rejects new bad values but lets legacy records be corrected", () => {
  const fields = [{ fieldKey: "number", nameJson: { ru: "Номер заказа" }, fieldType: "text", textFormatJson: { mode: "code" } }] as Parameters<typeof validateValues>[0];
  assert.ok("error" in validateValues(fields, { number: "https://example.com" }, false));
  assert.deepEqual(validateValues(fields, { number: "ORD-004525" }, false), { values: { number: "ORD-004525" } });
  const old = { number: "https://old.example" };
  assert.deepEqual(validateValues(fields, old, false, old), { values: old });
  assert.ok("error" in validateValues(fields, { number: "https://new.example" }, false, old));
  assert.deepEqual(validateValues(fields, { number: "4525" }, false, old), { values: { number: "4525" } });
});

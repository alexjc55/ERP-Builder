import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatAutoNumber,
  readNumberingConfig,
  stripAutoNumberValues,
  omitUnsetVatValues,
  validateNumberingDraft,
  draftToNumberingConfig,
  parseVatRate,
  usesErpVat,
  numberingStrings,
  numberingTranslationSeed,
  NUMBERING_VAT_STRINGS,
} from "./numberingVat.ts";

const fields = [
  { fieldKey: "doc_no", fieldType: "auto_number", numberingConfigJson: { prefix: "INV-", nextNumber: 42, minDigits: 5 } },
  { fieldKey: "vat", fieldType: "number", defaultValueSource: "erp_vat" },
  { fieldKey: "vat_pct", fieldType: "percent", defaultValueSource: "erp_vat" },
  { fieldKey: "qty", fieldType: "number", defaultValueSource: null },
  { fieldKey: "title", fieldType: "text", defaultValueSource: "erp_vat" },
];

test("preview pads with minDigits and prefix", () => {
  assert.equal(formatAutoNumber(readNumberingConfig(fields[0])), "INV-00042");
  assert.equal(formatAutoNumber({ prefix: "", nextNumber: 123456, minDigits: 3 }), "123456");
});

test("readNumberingConfig tolerates missing/invalid metadata", () => {
  assert.deepEqual(readNumberingConfig({ fieldKey: "x", fieldType: "auto_number" }), { prefix: "", nextNumber: 1, minDigits: 0 });
  assert.deepEqual(readNumberingConfig({ fieldKey: "x", fieldType: "auto_number", numberingConfigJson: { nextNumber: 0, minDigits: 40 } }), { prefix: "", nextNumber: 1, minDigits: 12 });
});

test("stale auto_number values never reach a payload", () => {
  const out = stripAutoNumberValues({ doc_no: "INV-00041", qty: 2 }, fields);
  assert.deepEqual(out, { qty: 2 });
});

test("unset VAT values are omitted, explicit values remain", () => {
  assert.deepEqual(omitUnsetVatValues({ vat: "", vat_pct: null, qty: null }, fields), { qty: null });
  assert.deepEqual(omitUnsetVatValues({ vat: 0, vat_pct: 17 }, fields), { vat: 0, vat_pct: 17 });
});

test("erp_vat applies to number/percent only", () => {
  assert.equal(usesErpVat(fields[1]), true);
  assert.equal(usesErpVat(fields[2]), true);
  assert.equal(usesErpVat(fields[4]), false);
});

test("numbering draft validation", () => {
  const s = numberingStrings("en");
  assert.deepEqual(validateNumberingDraft({ prefix: "A", nextNumber: "1", minDigits: "12" }, s), {});
  const e = validateNumberingDraft({ prefix: "x".repeat(25), nextNumber: "0", minDigits: "13" }, s);
  assert.deepEqual(Object.keys(e).sort(), ["minDigits", "nextNumber", "prefix"]);
  assert.deepEqual(draftToNumberingConfig({ prefix: "P", nextNumber: " 7 ", minDigits: "2" }), { prefix: "P", nextNumber: 7, minDigits: 2 });
});

test("VAT rate parsing: 0..100, max 2 decimals", () => {
  assert.equal(parseVatRate("18"), 18);
  assert.equal(parseVatRate("17,25"), 17.25);
  assert.equal(parseVatRate("100.001"), null);
  assert.equal(parseVatRate("101"), null);
  assert.equal(parseVatRate("-1"), null);
});

test("translations are complete for ru/en/he and seedable", () => {
  const keys = Object.keys(NUMBERING_VAT_STRINGS.en).sort();
  assert.deepEqual(Object.keys(NUMBERING_VAT_STRINGS.ru).sort(), keys);
  assert.deepEqual(Object.keys(NUMBERING_VAT_STRINGS.he).sort(), keys);
  const seed = numberingTranslationSeed();
  assert.equal(seed.length, keys.length);
  assert.ok(seed.every(r => r.key.startsWith("numbering.") && r.ru && r.en && r.he));
  assert.equal(numberingStrings("ru").typeLabel, "Генератор номера");
});

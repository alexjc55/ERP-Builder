import assert from "node:assert/strict";
import test from "node:test";
import {
  coerceCopiedValue, copiedValuesToStored, copySourceCompatible, copyTargetsFor, isCopyRelationField, planRelationCopy,
} from "./copyValue.ts";

const dest = (fieldKey: string, fieldType: string, sourceFieldKey: string, relationFieldKey = "client") =>
  ({ fieldKey, fieldType, isActive: true, copyValueConfigJson: { relationFieldKey, sourceFieldKey } });

test("compatibility: same type, text family, number/percent only", () => {
  assert.ok(copySourceCompatible("email", "text"));
  assert.ok(copySourceCompatible("percent", "number"));
  assert.ok(copySourceCompatible("date", "date"));
  assert.ok(!copySourceCompatible("number", "text"));
  assert.ok(!copySourceCompatible("date", "datetime"));
  assert.ok(copySourceCompatible("select", "select"));
  assert.ok(!copySourceCompatible("select", "text"));
});

test("relation eligibility: single, entity-sourced only", () => {
  assert.ok(isCopyRelationField({ fieldKey: "a", fieldType: "relation", relationConfigJson: { selectionMode: "single" } }));
  assert.ok(!isCopyRelationField({ fieldKey: "a", fieldType: "relation", relationConfigJson: { selectionMode: "multiple" } }));
  assert.ok(!isCopyRelationField({ fieldKey: "a", fieldType: "relation", relationConfigJson: { relatedPageId: 3 } }));
});

test("coercion never guesses", () => {
  assert.deepEqual(coerceCopiedValue("number", "12,5"), { ok: true, value: 12.5 });
  assert.deepEqual(coerceCopiedValue("percent", 17), { ok: true, value: "17" });
  assert.deepEqual(coerceCopiedValue("number", "abc"), { ok: false });
  assert.deepEqual(coerceCopiedValue("date", "2024-03-09T00:00:00Z"), { ok: true, value: "2024-03-09" });
  assert.deepEqual(coerceCopiedValue("boolean", null), { ok: true, value: false });
  assert.deepEqual(coerceCopiedValue("text", { a: 1 }), { ok: false });
});

test("plan: copies, detects overwrites, ignores equal values", () => {
  const targets = [dest("phone", "phone", "tel"), dest("vat", "percent", "vat"), dest("note", "text", "memo")];
  const plan = planRelationCopy({
    targets,
    sourceValues: { tel: "+972-3-555", vat: 17, memo: "x" },
    current: { phone: "+1", vat: "17", note: "" },
    sourceType: (k: string) => ({ tel: "phone", vat: "number", memo: "text", q: "number", s: "text" } as Record<string, string>)[k] ?? null,
  });
  assert.equal(plan.kind, "ok");
  if (plan.kind !== "ok") return;
  assert.deepEqual(plan.updates, { phone: "+972-3-555", vat: "17", note: "x" });
  assert.deepEqual(plan.overwrites, ["phone"]);
});

test("plan: hidden source fails explicitly; absent visible optional copies empty", () => {
  const targets = [dest("phone", "phone", "tel")];
  const hidden = planRelationCopy({ targets, sourceValues: {}, current: {}, sourceType: () => null });
  assert.deepEqual(hidden, { kind: "error", reason: "missing", fieldKeys: ["phone"] });
  const empty = planRelationCopy({ targets, sourceValues: {}, current: { phone: "old" }, sourceType: (k: string) => ({ tel: "phone", vat: "number", memo: "text", q: "number", s: "text" } as Record<string, string>)[k] ?? null });
  assert.deepEqual(empty, { kind: "ok", updates: { phone: "" }, overwrites: ["phone"] });
});

test("plan: incompatible value aborts the whole copy", () => {
  const plan = planRelationCopy({
    targets: [dest("qty", "number", "q"), dest("t", "text", "s")],
    sourceValues: { q: "n/a", s: "ok" }, current: {}, sourceType: (k: string) => ({ tel: "phone", vat: "number", memo: "text", q: "number", s: "text" } as Record<string, string>)[k] ?? null,
  });
  assert.deepEqual(plan, { kind: "error", reason: "incompatible", fieldKeys: ["qty"] });
});

test("plan: source type changed since configuration is rejected", () => {
  const plan = planRelationCopy({
    targets: [dest("qty", "number", "q")], sourceValues: { q: "12" }, current: {}, sourceType: () => "text",
  });
  assert.deepEqual(plan, { kind: "error", reason: "incompatible", fieldKeys: ["qty"] });
});

test("targets and stored conversion", () => {
  const fields = [dest("a", "text", "x"), dest("b", "number", "y", "other"), { ...dest("c", "text", "z"), isActive: false }];
  assert.deepEqual(copyTargetsFor(fields, "client").map(f => f.fieldKey), ["a"]);
  assert.deepEqual(copiedValuesToStored(fields, { a: "", b: 3 }), { a: null, b: 3 });
});

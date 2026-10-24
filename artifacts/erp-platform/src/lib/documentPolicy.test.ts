import { test } from "node:test";
import assert from "node:assert/strict";
import {
  numberFieldCandidates, vatFieldCandidates, validatePolicyDraft, draftToPayload,
  policyStrings, POLICY_STRINGS,
} from "./documentPolicy.ts";

const f = (id: number, fieldType: string, isRequired = false, isActive = true) => ({ id, fieldType, isRequired, isActive });

test("candidates filter by type, active and non-required", () => {
  const fields = [f(1, "text"), f(2, "text", true), f(3, "text", false, false), f(4, "number"), f(5, "number", true), f(6, "textarea")];
  assert.deepEqual(numberFieldCandidates(fields).map(x => x.id), [1]);
  assert.deepEqual(vatFieldCandidates(fields).map(x => x.id), [4]);
});

test("validation bounds", () => {
  const s = policyStrings("en");
  const ok = { numberFieldId: "none", vatFieldId: "none", prefix: "INV-", nextNumber: "1", defaultVatRate: "17.5" };
  assert.deepEqual(validatePolicyDraft(ok, s), {});
  assert.ok(validatePolicyDraft({ ...ok, prefix: "x".repeat(25) }, s).prefix);
  assert.ok(validatePolicyDraft({ ...ok, nextNumber: "0" }, s).nextNumber);
  assert.ok(validatePolicyDraft({ ...ok, nextNumber: "2147483648" }, s).nextNumber);
  assert.ok(validatePolicyDraft({ ...ok, nextNumber: "1.5" }, s).nextNumber);
  assert.ok(validatePolicyDraft({ ...ok, defaultVatRate: "100.01" }, s).defaultVatRate);
  assert.ok(validatePolicyDraft({ ...ok, defaultVatRate: "1.234" }, s).defaultVatRate);
  assert.deepEqual(validatePolicyDraft({ ...ok, defaultVatRate: "0" }, s), {});
});

test("payload maps none to null", () => {
  const p = draftToPayload({ numberFieldId: "none", vatFieldId: "7", prefix: "A", nextNumber: "12", defaultVatRate: "18,5" }, 3);
  assert.deepEqual(p, { revision: 3, numberFieldId: null, vatFieldId: 7, prefix: "A", nextNumber: 12, defaultVatRate: 18.5 });
});

test("all languages define identical keys", () => {
  const keys = Object.keys(POLICY_STRINGS.en).sort();
  assert.deepEqual(Object.keys(POLICY_STRINGS.ru).sort(), keys);
  assert.deepEqual(Object.keys(POLICY_STRINGS.he).sort(), keys);
  assert.equal(policyStrings("xx"), POLICY_STRINGS.ru);
});

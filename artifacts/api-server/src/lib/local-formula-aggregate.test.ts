import test from "node:test";
import assert from "node:assert/strict";
import { localAggregateDependencies, evaluateLocalAggregate } from "./local-formula-aggregate";
const fields = [
  { fieldKey: "qty", fieldType: "number" }, { fieldKey: "price", fieldType: "number" },
  { fieldKey: "amount", fieldType: "function", formulaConfigJson: { expression: "{qty} * {price}" } },
];
test("computed aggregate ignores stale stored values and exposes dependency closure for RBAC", () => {
  assert.deepEqual(localAggregateDependencies("amount", fields), ["qty", "price", "amount"]);
  assert.equal(evaluateLocalAggregate("amount", fields, { qty: 12, price: 850, amount: 1 }), 10200);
});
test("external, cyclic and nonnumeric dependencies fail closed", () => {
  assert.throws(() => localAggregateDependencies("amount", [{ ...fields[2], formulaConfigJson: { expression: "{amount}" } }]), /Cyclic/);
  assert.throws(() => localAggregateDependencies("amount", [{ ...fields[2], formulaConfigJson: { expression: "1", sources: [{}] } }]), /external/);
  assert.throws(() => localAggregateDependencies("amount", [...fields.slice(1), { fieldKey: "qty", fieldType: "text" }]), /numeric/);
});

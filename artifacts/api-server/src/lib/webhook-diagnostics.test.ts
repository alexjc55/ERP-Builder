import { test } from "node:test";
import assert from "node:assert/strict";
import { preparationDiagnostic, safeRunDetail, safeDiagnostic, WebhookPreparationError } from "./webhook-diagnostics";

test("raw errors and receiver content never reach history", () => {
  const secret = "https://user:password@example.com/?token=secret private-person";
  const result = safeRunDetail({ error: secret, body: secret, actions: [
    { error: secret, url: secret, diagnostic: { stage: "delivery", code: "http_error", statusCode: 503, body: secret } },
    { diagnostic: { stage: "delivery", code: secret } },
  ] });
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.equal((result.actions as any[])[0].diagnostic.statusCode, 503);
});
test("legacy grouped errors are recognized without copying exception text", () => {
  assert.deepEqual(safeRunDetail({ error: "Error: Webhook grouped formulas exceed 500 candidate records" }),
    { diagnostic: { stage: "preparation", code: "group_limit" } });
  assert.equal(preparationDiagnostic(new Error("private data")).code, "preparation_failed");
});
test("field diagnostics and timeout survive safe round trip", () => {
  const d = preparationDiagnostic(new WebhookPreparationError({ stage: "preparation", code: "group_limit", fieldId: 93, pageId: 89 }));
  assert.deepEqual(safeDiagnostic(d), d);
  assert.deepEqual(safeDiagnostic({ stage: "delivery", code: "timeout", statusCode: -1, fieldId: "secret" }),
    { stage: "delivery", code: "timeout" });
});

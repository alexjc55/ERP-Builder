import assert from "node:assert/strict";
import test from "node:test";

process.env.SESSION_SECRET ||= "drive-health-test-secret-that-is-long-enough";

test("Drive health classifies invalid_grant as requiring reauthorization", async () => {
  const { classifyDriveFailure } = await import("./googleDrive");
  assert.deepEqual(
    classifyDriveFailure(
      { response: { status: 400, data: { error: "invalid_grant", error_description: "sensitive provider text" } } },
      "refresh",
    ),
    { state: "reauth_required", reason: "invalid_grant" },
  );
});

test("Drive health uses stable safe reasons for transient provider failures", async () => {
  const { classifyDriveFailure } = await import("./googleDrive");
  assert.deepEqual(
    classifyDriveFailure({ response: { status: 503, data: { error: "raw provider response" } } }, "upload"),
    { state: "transient_error", reason: "provider_unavailable" },
  );
  assert.deepEqual(
    classifyDriveFailure({ response: { status: 429 } }, "upload"),
    { state: "transient_error", reason: "provider_rate_limited" },
  );
});
test('only known Google OAuth error codes appear in diagnostics', async () => {
  const { classifyDriveFailure } = await import('./googleDrive');
  for (const error of ['invalid_client','unauthorized_client','admin_policy_enforced','invalid_scope']) {
    assert.equal(classifyDriveFailure({response:{status:400,data:{error}}}, 'refresh').reason, error);
  }
  assert.equal(classifyDriveFailure({response:{status:400,data:{error:'private'}}}, 'refresh').reason,'oauth_refresh_rejected');
});

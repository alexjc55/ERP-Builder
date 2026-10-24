import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTags, isValidUrl, isDriveUrl, currentRevision, uploadProjectDocumentFile, projectDocStrings } from "./projectDocuments.ts";

test("tags are free strings, deduped and trimmed", () => {
  assert.deepEqual(parseTags(" a, b ,a,, Чертёж "), ["a", "b", "Чертёж"]);
});
test("urls: http(s) only; drive detected as external link", () => {
  assert.ok(isValidUrl("https://drive.google.com/file/d/x"));
  assert.ok(!isValidUrl("javascript:alert(1)"));
  assert.ok(isDriveUrl("https://drive.google.com/file/d/x"));
});
test("current revision is explicit, not latest", () => {
  const d = { currentRevisionId: 1, revisions: [{ id: 2, file: {}, createdAt: "2" }, { id: 1, file: {}, createdAt: "1" }] } as never;
  assert.equal(currentRevision(d)?.id, 1);
});
test("strings exist for ru/he/en", () => {
  for (const l of ["ru", "he", "en"]) assert.ok(projectDocStrings(l).emptyHint.length > 10);
});
test("raw upload sends octet-stream, encoded name, bearer, expectedVersion", async () => {
  (globalThis as any).localStorage = { getItem: () => "tok" };
  let seen: any;
  (globalThis as any).fetch = async (url: string, init: any) => { seen = { url, init }; return new Response(JSON.stringify({ id: 5 }), { status: 200 }); };
  const r = await uploadProjectDocumentFile(5, 3, new File(["x"], "файл 1.pdf"));
  assert.equal(r.id, 5);
  assert.equal(seen.url, "/api/project-documents/5/upload?expectedVersion=3");
  assert.equal(seen.init.headers["Content-Type"], "application/octet-stream");
  assert.equal(seen.init.headers["X-File-Name"], encodeURIComponent("файл 1.pdf"));
  assert.equal(seen.init.headers.Authorization, "Bearer tok");
  (globalThis as any).fetch = async () => new Response(JSON.stringify({ error: "stale" }), { status: 409 });
  await assert.rejects(uploadProjectDocumentFile(5, 3, new File(["x"], "a")), (e: any) => e.status === 409 && e.message === "stale");
});

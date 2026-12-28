import { test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { asPdf, documentXml, previewKind, previewText } from "./filePreview.ts";
import { fetchManagedFile } from "./storage.ts";

test("CRM attachments: filenames, unknown types and safe PDF embedding", async () => {
  assert.equal(previewKind("application/octet-stream", "תכנית.PDF"), "pdf");
  assert.equal(previewKind(undefined, "План.png"), "image");
  assert.equal(previewKind("application/octet-stream", "КП.docx"), "docx");
  assert.equal(previewKind("text/html", "page.html"), "other");
  const pdf = await asPdf(new Blob(["%PDF-1.7\n"], { type: "application/octet-stream" }));
  assert.equal(pdf.type, "application/pdf");
  await assert.rejects(asPdf(new Blob(["<html>not pdf</html>"])));
  assert.equal(await previewText(new Blob(["Размеры"]), false), "Размеры");
});
test("Word preview reads document text XML and rejects missing or oversized documents", async () => {
  const archive = new JSZip();
  const read = async () =>
    documentXml(new Blob([await archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" })]));
  await assert.rejects(read(), /Missing document/);
  const xml = "<w:t>Размеры מדידה</w:t>";
  archive.file("word/document.xml", xml);
  assert.equal(await read(), xml);
  archive.file("word/document.xml", "x".repeat(5000001));
  await assert.rejects(read(), /Large document/);
});
test("file previews respect authenticated routes and propagate cancellation and access errors", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => "fixture" } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const signal = new AbortController().signal;
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    urls.push(url);
    assert.equal(init.signal, signal);
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer fixture");
    return new Response("sample", { status: urls.length === 3 ? 403 : 200 });
  });
  const drive = { kind: "gdrive" as const, fileId: "one", name: "a.pdf" };
  await fetchManagedFile({ path: "/local/id", name: "b.pdf" }, signal);
  await fetchManagedFile(drive, signal, true);
  await assert.rejects(fetchManagedFile(drive, signal), /403/);
  assert.deepEqual(urls, [
    "/api/storage/local/id",
    "/api/google-drive/files/one/thumbnail",
    "/api/google-drive/files/one/content",
  ]);
});

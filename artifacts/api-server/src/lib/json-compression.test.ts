import assert from "node:assert/strict";
import test from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { compressJsonResponses, pickJsonEncoding } from "./json-compression";

test("pickJsonEncoding prefers br, honours q=0 and ignores unknown encodings", () => {
  assert.equal(pickJsonEncoding(undefined), null);
  assert.equal(pickJsonEncoding("identity"), null);
  assert.equal(pickJsonEncoding("gzip, deflate"), "gzip");
  assert.equal(pickJsonEncoding("gzip, deflate, br, zstd"), "br");
  assert.equal(pickJsonEncoding("br;q=0, gzip"), "gzip");
  assert.equal(pickJsonEncoding("BR;q=0.5"), "br");
});

test("JSON responses are compressed, small and stream responses are untouched", async () => {
  const app = express();
  app.use(compressJsonResponses);
  const big = { rows: Array.from({ length: 500 }, (_, id) => ({ id, name: `Запись ${id}`, values: { a: id } })) };
  app.get("/big", (_req, res) => { res.status(201).json(big); });
  app.get("/small", (_req, res) => { res.json({ ok: true }); });
  app.get("/stream", (_req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.write("data: x\n\n");
    res.end();
  });
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const raw = async (path: string, enc: string) => {
      const http = await import("node:http");
      return new Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }>((resolve, reject) => {
        http.get(`${base}${path}`, { headers: { "Accept-Encoding": enc } }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
        }).on("error", reject);
      });
    };
    const br = await raw("/big", "gzip, br");
    assert.equal(br.status, 201);
    assert.equal(br.headers["content-encoding"], "br");
    assert.match(String(br.headers["content-type"]), /application\/json/);
    assert.deepEqual(JSON.parse(brotliDecompressSync(br.body).toString("utf8")), big);
    assert.ok(br.body.length < JSON.stringify(big).length / 4);

    const gz = await raw("/big", "gzip");
    assert.equal(gz.headers["content-encoding"], "gzip");
    assert.deepEqual(JSON.parse(gunzipSync(gz.body).toString("utf8")), big);

    const plain = await raw("/big", "identity");
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.deepEqual(JSON.parse(plain.body.toString("utf8")), big);

    const small = await raw("/small", "br");
    assert.equal(small.headers["content-encoding"], undefined);
    assert.deepEqual(JSON.parse(small.body.toString("utf8")), { ok: true });

    const stream = await raw("/stream", "br");
    assert.equal(stream.headers["content-encoding"], undefined);
    assert.equal(stream.body.toString("utf8"), "data: x\n\n");
  } finally {
    server.close();
  }
});

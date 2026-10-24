import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { uploadProjectDocument } from "../lib/api-client-react/src/generated/api";
import { setBaseUrl, setAuthTokenGetter } from "../lib/api-client-react/src/custom-fetch";

// Real HTTP transport: asserts the emitted SDK method, not the UI workaround.
const received: { url?: string; headers: any; bytes: Buffer }[] = [];
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  received.push({ url: req.url, headers: req.headers, bytes: Buffer.concat(chunks) });
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ id: 17, version: 4 }));
});
async function main() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as { port: number };
  setBaseUrl(`http://127.0.0.1:${address.port}`);
  setAuthTokenGetter(() => "fixture-token");
  try {
    const bytes = Buffer.from([0, 255, 1, 128, 10, 13]);
    const result = await uploadProjectDocument(17, new File([bytes], "чертёж.pdf"), { expectedVersion: 3 });
    assert.equal(result.id, 17);
    assert.equal(received[0].url, "/api/project-documents/17/upload?expectedVersion=3");
    assert.equal(received[0].headers["content-type"], "application/octet-stream");
    assert.equal(received[0].headers["x-file-name"], encodeURIComponent("чертёж.pdf"));
    assert.equal(received[0].headers.authorization, "Bearer fixture-token");
    assert.deepEqual(received[0].bytes, bytes);
    await uploadProjectDocument(17, new Blob([bytes]), { expectedVersion: 4 }, { headers: { "X-File-Name": "blob.bin" } });
    assert.equal(received[1].headers["x-file-name"], "blob.bin");
    assert.deepEqual(received[1].bytes, bytes);
    await assert.rejects(uploadProjectDocument(17, new Blob([bytes]), { expectedVersion: 4 }), /X-File-Name/);
    console.log("PASS generated SDK binary upload, query version, authentication, File and Blob headers");
  } finally {
    setBaseUrl(null);
    setAuthTokenGetter(null);
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });

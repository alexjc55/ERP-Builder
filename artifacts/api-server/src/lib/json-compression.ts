import type { NextFunction, Request, Response } from "express";
import { brotliCompress, constants as zlibConstants, gzip } from "node:zlib";

/**
 * Compresses JSON API responses (`res.json`) only. Streams such as the
 * collaboration event stream and file downloads write directly and are never
 * buffered or delayed by this middleware. Implemented with node:zlib so the
 * production server needs no additional dependency.
 */
const MIN_COMPRESS_BYTES = 1024;

type JsonEncoding = "br" | "gzip";

export function pickJsonEncoding(acceptEncoding: string | undefined): JsonEncoding | null {
  if (!acceptEncoding) return null;
  const accepted = new Set<string>();
  for (const part of acceptEncoding.split(",")) {
    const [rawName, ...params] = part.trim().toLowerCase().split(";");
    const name = rawName.trim();
    if (!name) continue;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    if (q && Number(q.slice(2)) <= 0) continue;
    accepted.add(name);
  }
  if (accepted.has("br")) return "br";
  if (accepted.has("gzip")) return "gzip";
  return null;
}

function compress(encoding: JsonEncoding, input: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (encoding === "br") {
      brotliCompress(
        input,
        {
          params: {
            // Quality 4 compresses table JSON ~8-10x in a few milliseconds.
            [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
            [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
            [zlibConstants.BROTLI_PARAM_SIZE_HINT]: input.length,
          },
        },
        (error, result) => (error ? reject(error) : resolve(result)),
      );
      return;
    }
    gzip(input, { level: 5 }, (error, result) => (error ? reject(error) : resolve(result)));
  });
}

export function compressJsonResponses(req: Request, res: Response, next: NextFunction): void {
  const encoding = pickJsonEncoding(req.headers["accept-encoding"]);
  const originalJson = res.json.bind(res);
  res.json = ((body?: unknown) => {
    res.vary("Accept-Encoding");
    if (!encoding || res.headersSent || res.getHeader("Content-Encoding")) return originalJson(body);
    const text = JSON.stringify(body);
    if (text === undefined || Buffer.byteLength(text) < MIN_COMPRESS_BYTES) return originalJson(body);
    const raw = Buffer.from(text, "utf8");
    compress(encoding, raw).then(
      (compressed) => {
        if (res.headersSent || res.writableEnded) return;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Encoding", encoding);
        res.send(compressed);
      },
      () => {
        if (res.headersSent || res.writableEnded) return;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.send(raw);
      },
    );
    return res;
  }) as Response["json"];
  next();
}

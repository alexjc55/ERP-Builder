import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { APP_SECRET } from "./secret";
import type { ApiTypes } from "@workspace/api-zod";

// The code conceals a locator. It is never an authorization credential.
const key = Buffer.from(hkdfSync("sha256", APP_SECRET, "", "erp:internal-file-link:v1", 32));
export function sealFileLocator(locator: ApiTypes.StoredFileLocator): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(locator), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

export function openFileLocator(code: string): unknown {
  try {
    const raw = Buffer.from(code, "base64url");
    if (raw.length <= 28 || raw.toString("base64url") !== code) return null;
    const cipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 });
    cipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString("utf8"));
  } catch {
    return null;
  }
}

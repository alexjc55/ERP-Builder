import { driveConnectionVersion } from './drive-disconnect';
import { recordDriveHealth } from './drive-monitor';
import { OAuth2Client } from "google-auth-library";
import { eq } from "drizzle-orm";
import {
  db,
  googleDriveConnectionTable,
  modulesTable,
  type GoogleDriveConnection,
  type GoogleDriveHealthState,
} from "@workspace/db";
import { decryptSecret, encryptSecret } from "./crypto";

/**
 * Google Drive integration helpers. The platform stores a single Drive
 * connection (row id = 1). Files are uploaded into one managed folder using the
 * `drive.file` scope only (the app can see/manage just the files it creates),
 * so a plain free Gmail account works without broad Drive access.
 */

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const DRIVE_CONNECTION_ID = 1;
export const DRIVE_FOLDER_NAME = "ERP Uploads";

/** Module-registry key for the Google Drive module (system, non-deletable). */
export const GOOGLE_DRIVE_MODULE_KEY = "google_drive";

/**
 * Whether the Google Drive module is toggled on in the modules registry. This is
 * the master switch: when off, the only file source is the normal server upload.
 * A missing row (e.g. registry not yet seeded) is treated as enabled so the
 * feature is never silently broken by deploy ordering — disabling is explicit.
 */
export async function isGoogleDriveModuleEnabled(exec: Pick<typeof db, "select"> = db): Promise<boolean> {
  const [row] = await exec
    .select({ isEnabled: modulesTable.isEnabled })
    .from(modulesTable)
    .where(eq(modulesTable.moduleKey, GOOGLE_DRIVE_MODULE_KEY));
  return row ? row.isEnabled : true;
}

export interface DriveClientCreds {
  clientId: string;
  clientSecret: string;
}

const providerReasons = ['invalid_grant', 'invalid_client', 'unauthorized_client', 'admin_policy_enforced', 'invalid_scope'] as const;
export type DriveHealthReason =
  | typeof providerReasons[number]
  | 'decryption_failed'
  | "oauth_refresh_rejected"
  | "credentials_not_configured"
  | "token_not_configured"
  | "provider_auth_rejected"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_request_rejected"
  | "network_error";

export class DriveHealthOperationError extends Error {
  constructor(
    public readonly healthState: "reauth_required" | "transient_error",
    public readonly healthReason: DriveHealthReason,
  ) {
    super(healthState === "reauth_required"
      ? "Google Drive authorization requires administrator attention"
      : "Google Drive is temporarily unavailable");
  }
}

/** Reduce provider errors to a stable, non-sensitive health result. */
export function classifyDriveFailure(
  err: unknown,
  operation: "refresh" | "upload" | "check",
): { state: Exclude<GoogleDriveHealthState, "unknown" | "healthy">; reason: DriveHealthReason } {
  const value = err as {
    code?: unknown;
    message?: unknown;
    status?: unknown;
    response?: { status?: unknown; data?: { error?: unknown } | unknown };
    healthState?: unknown;
    healthReason?: unknown;
  };
  if (err instanceof DriveHealthOperationError) return { state: err.healthState, reason: err.healthReason };
  const providerError =
    value?.response?.data && typeof value.response.data === "object"
      ? (value.response.data as { error?: unknown }).error
      : undefined;
  const text = [value?.code, value?.message, providerError]
    .filter((part) => typeof part === "string")
    .join(" ")
    .toLowerCase();
  const status = Number(value?.status ?? value?.response?.status);
  const subtype = (value?.response?.data as {error_subtype?: unknown} | undefined)?.error_subtype;
  if (subtype === 'admin_policy_enforced') return { state: 'reauth_required', reason: subtype };
  for (const reason of providerReasons) {
    if (providerError === reason || value?.code === reason || text.startsWith(reason)) {
      return {state: 'reauth_required', reason};
    }
  }
  if (text.includes("client credentials are not configured") || text.includes("is not connected")) {
    return { state: "reauth_required", reason: "oauth_refresh_rejected" };
  }
  if (operation === "refresh" && (status === 400 || status === 401)) {
    return { state: "reauth_required", reason: "oauth_refresh_rejected" };
  }
  if (status === 401) return { state: operation === "upload" ? "transient_error" : "reauth_required", reason: "provider_auth_rejected" };
  if (status === 429) return { state: "transient_error", reason: "provider_rate_limited" };
  if (status >= 500) return { state: "transient_error", reason: "provider_unavailable" };
  if (Number.isFinite(status) && status >= 400) {
    return { state: "transient_error", reason: "provider_request_rejected" };
  }
  return { state: "transient_error", reason: "network_error" };
}

/** True if the platform ships built-in OAuth client credentials via env. */
export function builtinCredsAvailable(): boolean {
  return Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
}

/**
 * Absolute OAuth redirect URI (must be registered in the Google OAuth client).
 *
 * Prefers the host of the CURRENT request (x-forwarded-host from the reverse
 * proxy, then Host) so external deployments need no env configuration — the
 * app is always reached on its public domain. Falls back to REPLIT_DOMAINS
 * (scheme/slashes stripped defensively) for non-request contexts.
 */
export function driveRedirectUri(req?: { get(name: string): string | undefined }): string {
  const cleanHost = (v: string | undefined): string =>
    (v ?? "").split(",")[0]!.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const host =
    cleanHost(req?.get("x-forwarded-host")) ||
    cleanHost(req?.get("host")) ||
    cleanHost(process.env.REPLIT_DOMAINS) ||
    "localhost";
  return `https://${host}/api/google-drive/oauth/callback`;
}

/** Resolve the active client credentials for the connection's key mode. */
export function resolveCreds(conn: GoogleDriveConnection | undefined): DriveClientCreds | null {
  if (conn?.keyMode === "own") {
    if (conn.ownClientId && conn.ownClientSecretEnc) {
      return { clientId: conn.ownClientId, clientSecret: decryptSecret(conn.ownClientSecretEnc) };
    }
    return null;
  }
  if (builtinCredsAvailable()) {
    return { clientId: process.env.GOOGLE_OAUTH_CLIENT_ID!, clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET! };
  }
  return null;
}

export function makeOAuthClient(creds: DriveClientCreds, redirectUri: string = driveRedirectUri()): OAuth2Client {
  return new OAuth2Client({
    transporterOptions: { timeout: 15000, retry: false },
    clientId: creds.clientId,
    clientSecret: creds.clientSecret,
    redirectUri,
  });
}

/** Fetch the single connection row (undefined if never configured). */
export async function getConnection(): Promise<GoogleDriveConnection | undefined> {
  const [row] = await db
    .select()
    .from(googleDriveConnectionTable)
    .where(eq(googleDriveConnectionTable.id, DRIVE_CONNECTION_ID));
  return row;
}

/** Build the consent URL. `state` is an opaque CSRF/return token. */
export function buildAuthUrl(creds: DriveClientCreds, state: string, redirectUri?: string): string {
  const client = makeOAuthClient(creds, redirectUri);
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: [DRIVE_SCOPE],
    state,
  });
}

/** Exchange an auth code for tokens. Returns the refresh token + account email. */
export async function exchangeCode(
  creds: DriveClientCreds,
  code: string,
  redirectUri?: string,
): Promise<{ refreshToken: string; accessToken: string; email?: string }> {
  const client = makeOAuthClient(creds, redirectUri);
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token || !tokens.access_token) {
    throw new Error("Google did not return a refresh token");
  }
  let email: string | undefined;
  if (tokens.id_token) {
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: creds.clientId });
    email = ticket.getPayload()?.email ?? undefined;
  }
  // drive.file alone does not guarantee an OpenID token. Use Drive's own identity
  // before checking a retained account; never substitute a different account.
  if (!email) {
    const about = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
      headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15000),
    });
    if (!about.ok) throw new Error('Cannot verify Google Drive account');
    email = (await about.json() as {user?: {emailAddress?: string}}).user?.emailAddress;
  }
  return { refreshToken: tokens.refresh_token, accessToken: tokens.access_token, email };
}

type CachedAccess = { version: string; token: string; expires: number };
let cached: CachedAccess | undefined;
const pending = new Map<string, Promise<string>>();

async function freshAccess(conn: GoogleDriveConnection, version: string): Promise<string> {
  let creds: DriveClientCreds | null;
  let refresh: string;
  if (!conn.refreshTokenEnc) throw new DriveHealthOperationError('reauth_required', 'token_not_configured');
  try {
    creds = resolveCreds(conn);
    refresh = decryptSecret(conn.refreshTokenEnc);
  } catch {
    throw new DriveHealthOperationError('reauth_required', 'decryption_failed');
  }
  if (!creds) throw new DriveHealthOperationError('reauth_required', 'credentials_not_configured');
  const client = makeOAuthClient(creds);
  client.setCredentials({refresh_token: refresh});
  const {token} = await client.getAccessToken();
  if (!token) throw new Error('Missing Drive access token');
  cached = {version, token, expires: client.credentials.expiry_date ?? 0};
  return token;
}

/** Only reuse an unexpired token for the same authorization. Manual and scheduled checks force renewal. */
export function getAccessToken(conn: GoogleDriveConnection, force = false): Promise<string> {
  const version = driveConnectionVersion(conn);
  const running = pending.get(version);
  if (running) return running;
  if (!force && cached?.version === version && cached.expires > Date.now() + 120000) {
    return Promise.resolve(cached.token);
  }
  if (cached?.version === version) cached = undefined;
  const task = freshAccess(conn, version).then(async token => {
    if (!force) await recordDriveHealth(version, 'refresh', 'healthy', null);
    return token;
  }, async err => {
    const health = classifyDriveFailure(err, 'refresh');
    if (!force) await recordDriveHealth(version, 'refresh', health.state, health.reason);
    throw new DriveHealthOperationError(health.state, health.reason);
  }).finally(() => pending.delete(version));
  pending.set(version, task);
  return task;
}

export async function checkDriveConnection(conn: GoogleDriveConnection, source: 'manual' | 'automatic' = 'manual'): Promise<void> {
  const version = driveConnectionVersion(conn);
  try {
    const token = await getAccessToken(conn, true);
    const response = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
      headers: {Authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(15000),
    });
    await response.body?.cancel();
    if (!response.ok) throw {status: response.status};
    await recordDriveHealth(version, source, 'healthy', null);
  } catch (err) {
    const health = classifyDriveFailure(err, 'check');
    if (cached?.version === version) cached = undefined;
    await recordDriveHealth(version, source, health.state, health.reason);
    throw new DriveHealthOperationError(health.state, health.reason);
  }
}

async function uploadHealth(token: string, state: GoogleDriveHealthState, reason: DriveHealthReason | null) {
  if (cached?.token !== token) return;
  const version = cached.version;
  if (reason === 'provider_auth_rejected') cached = undefined;
  await recordDriveHealth(version, 'upload', state, reason);
}

/** Ensure the managed upload folder exists, returning its id. */
export async function ensureFolder(
  accessToken: string,
  existingFolderId: string | null,
): Promise<{ id: string; name: string }> {
  if (existingFolderId) {
    const resp = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingFolderId)}?fields=id,name,trashed`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (resp.ok) {
      const data = (await resp.json()) as { id: string; name: string; trashed?: boolean };
      if (!data.trashed) return { id: data.id, name: data.name };
    }
    throw new Error("Saved Drive folder is unavailable; retained configuration was not replaced");
  }
  const create = await fetch("https://www.googleapis.com/drive/v3/files?fields=id,name", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }),
  });
  if (!create.ok) throw new Error(`Failed to create Drive folder (${create.status})`);
  const folder = (await create.json()) as { id: string; name: string };
  return { id: folder.id, name: folder.name };
}

/** Create a new app-owned Drive folder by name, returning its id. Pass
 * `parentFolderId` (an app-created folder id) to nest it as a subfolder. */
export async function createDriveFolder(
  accessToken: string,
  name: string,
  parentFolderId?: string,
): Promise<{ id: string; name: string }> {
  const create = await fetch("https://www.googleapis.com/drive/v3/files?fields=id,name", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      mimeType: "application/vnd.google-apps.folder",
      ...(parentFolderId ? { parents: [parentFolderId] } : {}),
    }),
  });
  if (!create.ok) throw new Error(`Failed to create Drive folder (${create.status})`);
  const folder = (await create.json()) as { id: string; name: string };
  return { id: folder.id, name: folder.name };
}

export interface DriveUploadedFile {
  fileId: string;
  name: string;
  contentType?: string;
  size?: number;
  webViewLink?: string;
}

export type DriveFileMetadata = { id: string; parents: string[]; trashed: boolean; etag: string };
export class DriveProviderError extends Error {
  constructor(public readonly status: number, operation: string) {
    super(`Drive ${operation} is unavailable`);
  }
}
export class DrivePreconditionError extends Error {
  constructor() { super("Drive file changed during orphan resolution"); }
}

/** Read only the ownership-relevant metadata for an app-managed Drive file. */
export async function getDriveFileMetadata(accessToken: string, fileId: string): Promise<DriveFileMetadata> {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,parents,trashed`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!resp.ok) throw new DriveProviderError(resp.status, "metadata verification");
  const etag = resp.headers.get("etag");
  if (!etag) throw new DriveProviderError(502, "metadata verification");
  const file = await resp.json() as { id: string; parents?: string[]; trashed?: boolean };
  return { id: file.id, parents: Array.isArray(file.parents) ? file.parents : [], trashed: file.trashed === true, etag };
}

/** Move an app-owned file to Drive Trash. This deliberately never permanently deletes. */
export async function trashDriveFile(accessToken: string, fileId: string, expectedEtag: string): Promise<DriveFileMetadata> {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,parents,trashed`,
    { method: "PATCH", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", "If-Match": expectedEtag }, body: JSON.stringify({ trashed: true }) },
  );
  if (resp.status === 412) throw new DrivePreconditionError();
  if (!resp.ok) throw new DriveProviderError(resp.status, "trash operation");
  const etag = resp.headers.get("etag");
  if (!etag) throw new DriveProviderError(502, "trash operation");
  const file = await resp.json() as { id: string; parents?: string[]; trashed?: boolean };
  return { id: file.id, parents: Array.isArray(file.parents) ? file.parents : [], trashed: file.trashed === true, etag };
}

/** Upload a buffer into the managed folder via Drive multipart upload. */
export async function uploadToFolder(
  accessToken: string,
  folderId: string,
  name: string,
  contentType: string,
  data: Buffer,
): Promise<DriveUploadedFile> {
  const boundary = `erp${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const metadata = JSON.stringify({ name, parents: [folderId] });
  const head = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  const body = Buffer.concat([head, data, tail]);
  let resp: Response;
  try {
    resp = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,mimeType,webViewLink",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    if (!resp.ok) {
      const error = new Error("Drive upload failed") as Error & { status: number };
      error.status = resp.status;
      throw error;
    }
  } catch (err) {
    const health = classifyDriveFailure(err, "upload");
    await uploadHealth(accessToken, health.state, health.reason);
    throw new DriveHealthOperationError(health.state, health.reason);
  }
  let file: {
    id: string;
    name: string;
    size?: string;
    mimeType?: string;
    webViewLink?: string;
  };
  try {
    file = (await resp.json()) as typeof file;
    if (!file.id || !file.name) {
      const error = new Error("Drive upload returned invalid metadata") as Error & { status: number };
      error.status = 502;
      throw error;
    }
  } catch (err) {
    const health = classifyDriveFailure(err, "upload");
    await uploadHealth(accessToken, health.state, health.reason);
    throw new DriveHealthOperationError(health.state, health.reason);
  }
  await uploadHealth(accessToken, "healthy", null);
  return {
    fileId: file.id,
    name: file.name,
    contentType: file.mimeType,
    size: file.size ? Number(file.size) : undefined,
    webViewLink: file.webViewLink,
  };
}

/** Fetch a Drive file's binary content (for the auth-gated server proxy). */
/** Rename a managed Drive file (drive.file scope covers files this app created). */
export async function renameDriveFile(accessToken: string, fileId: string, name: string): Promise<string> {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name`,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    },
  );
  if (!resp.ok) throw new Error(`Drive rename failed (${resp.status})`);
  const file = (await resp.json()) as { id: string; name: string };
  return file.name;
}

export async function downloadDriveFile(
  accessToken: string,
  fileId: string,
): Promise<{ status: number; body: ReadableStream<Uint8Array> | null; contentType: string | null; contentLength: string | null }> {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  return {
    status: resp.status,
    body: resp.body as ReadableStream<Uint8Array> | null,
    contentType: resp.headers.get("content-type"),
    contentLength: resp.headers.get("content-length"),
  };
}

/**
 * Fetch a Drive file's Google-generated thumbnail (a small rendered preview
 * image — fast to load for hover previews). Returns `null` when the file has no
 * thumbnail (Google hasn't generated one / unsupported type), so callers can
 * fall back to the full-content proxy. The thumbnailLink is short-lived and
 * requires the OAuth token, so it is fetched server-side and piped through.
 */
export async function fetchDriveThumbnail(
  accessToken: string,
  fileId: string,
  size = 400,
): Promise<{ status: number; body: ReadableStream<Uint8Array> | null; contentType: string | null } | null> {
  const meta = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=thumbnailLink`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!meta.ok) return { status: meta.status, body: null, contentType: null };
  const data = (await meta.json()) as { thumbnailLink?: string };
  if (!data.thumbnailLink) return null;
  // Drive thumbnailLinks end with a size suffix like `=s220` (optionally `-c`);
  // bump it to the requested size for a crisper hover preview.
  const sized = data.thumbnailLink.replace(/=s\d+(-c)?$/, `=s${size}`);
  const img = await fetch(sized, { headers: { Authorization: `Bearer ${accessToken}` } });
  return {
    status: img.status,
    body: img.body as ReadableStream<Uint8Array> | null,
    contentType: img.headers.get("content-type"),
  };
}

/** Persist a refresh token + account email, marking the connection live. */
export async function saveConnectionTokens(refreshToken: string, email: string | undefined): Promise<void> {
  await db
    .update(googleDriveConnectionTable)
    .set({
      refreshTokenEnc: encryptSecret(refreshToken),
      healthState: "healthy",
      healthReason: null,
      healthLastCheckedAt: new Date(),
      healthLastSuccessAt: new Date(),
      ...(email ? { accountEmail: email } : {}),
    })
    .where(eq(googleDriveConnectionTable.id, DRIVE_CONNECTION_ID));
}

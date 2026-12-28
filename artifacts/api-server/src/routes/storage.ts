import { openFileLocator, sealFileLocator } from "../lib/internal-file-link";
import { canReadProjectDocumentFile } from "../lib/project-documents";
import { multipleFileReferences } from "../lib/multiple-files";
import { Router, type IRouter, type Request, type Response } from "express";
import express from "express";
import { Readable } from "stream";
import { and, eq, sql } from "drizzle-orm";
import {
  db,
  entityRecordsTable,
  entityFieldsTable,
  appSettingsTable,
  pageRecordValuesTable,
  pageFieldsTable,
  type EntityField,
  type FieldPermissions,
} from "@workspace/db";
import {
  CreateInternalFileLinkBody, CreateInternalFileLinkResponse,
  ResolveInternalFileLinkBody, ResolveInternalFileLinkResponse,
  RequestUploadUrlBody,
  RequestUploadUrlResponse,
} from "@workspace/api-zod";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import {
  isLocalPath,
  saveLocalFile,
  streamLocalFile,
} from "../lib/localStorage";
import { resolveTargetStorageDir } from "../lib/localFolders";
import { requireAuth } from "../middlewares/auth";
import {
  getPermissions,
  getUserRoleIds,
  canRecord,
  effectiveScope,
  effectiveRecordPerm,
  effectiveScopeFor,
  effectiveStatusVisibility,
  mostPermissiveFieldPerm,
  resolveFieldAccess,
} from "../middlewares/permissions";
import { isRecordOwned } from "./own-scope";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

/** True if a stored field value is a file object pointing at `objectPath`. */
function fileValueRefersTo(value: unknown, objectPath: string, name?: string): boolean {
  if (Array.isArray(value)) return multipleFileReferences(value).some(v => fileValueRefersTo(v, objectPath, name));
  return (
    !!value &&
    typeof value === "object" &&
    (name === undefined || (value as Record<string, unknown>).name === name) &&
    (value as Record<string, unknown>).path === objectPath
  );
}

/**
 * Authorize a private object read by mirroring the records permission boundary:
 * an authenticated user may read an object only if it is referenced by a record
 * they are allowed to view through a non-hidden file field (entity read perm +
 * row scope + field not hidden). This re-applies the same field/row/entity guard
 * the records endpoints enforce, so object serving never leaks bytes a user could
 * not have seen via the record itself. Returns false when no such record exists.
 */
export async function canReadObjectPath(req: Request, objectPath: string, name?: string): Promise<boolean> {
  if (!req.user) return false;
  if (await canReadProjectDocumentFile(req, objectPath, name)) return true;
  const candidates = await db
    .select({
      id: entityRecordsTable.id,
      statusId: entityRecordsTable.statusId,
      entityId: entityRecordsTable.entityId,
      valuesJson: entityRecordsTable.valuesJson,
    })
    .from(entityRecordsTable)
    .where(sql`${entityRecordsTable.valuesJson}::text LIKE ${"%" + objectPath + "%"}`);


  const perms = await getPermissions(req);
  const roleIds = await getUserRoleIds(req);
  const userId = req.user.userId;
  const fieldsByEntity = new Map<number, EntityField[]>();

  for (const rec of candidates) {
    if (!canRecord(perms, rec.entityId, "view")) continue;
    if (rec.statusId != null && effectiveStatusVisibility(perms, rec.entityId).hiddenRowStatusIds.includes(rec.statusId)) continue;
    let fields = fieldsByEntity.get(rec.entityId);
    if (!fields) {
      fields = await db
        .select()
        .from(entityFieldsTable)
        .where(and(eq(entityFieldsTable.entityId, rec.entityId), eq(entityFieldsTable.isActive, true)));
      fieldsByEntity.set(rec.entityId, fields);
    }
    const values = (rec.valuesJson as Record<string, unknown>) ?? {};
    const holder = fields.find(
      (f) => (f.fieldType === "file" || f.fieldType === "files") && fileValueRefersTo(values[f.fieldKey], objectPath, name),
    );
    if (!holder) continue;
    if (resolveFieldAccess(holder, perms, roleIds, rec.entityId) === "hidden") continue;
    const { scope, scopeFieldKeys } = effectiveScope(perms, rec.entityId);
    if (scope === "own" && !(await isRecordOwned(rec.entityId, rec, scopeFieldKeys, userId, fields))) continue;
    return true;
  }
  // Fall back to page-local file fields: their values live in
  // page_record_values, not on the record itself.
  return canReadFileViaPageValues(req, objectPath, (v) => fileValueRefersTo(v, objectPath, name));
}

/**
 * Shared page-local twin of the record-based file guards: a user may read a
 * file referenced by a page-local file field only if they can view the page's
 * effective entity record (honoring a mirror-page view override), the holding
 * page field is not hidden for their roles, and own-scope allows the row.
 * Used by both object serving and the Google Drive proxy.
 */
export async function canReadFileViaPageValues(
  req: Request,
  needle: string,
  matches: (value: unknown) => boolean,
): Promise<boolean> {
  if (!req.user) return false;
  const candidates = await db
    .select({
      pageId: pageRecordValuesTable.pageId,
      recordId: pageRecordValuesTable.recordId,
      pageValues: pageRecordValuesTable.valuesJson,
      entityId: entityRecordsTable.entityId,
      statusId: entityRecordsTable.statusId,
      recordValues: entityRecordsTable.valuesJson,
    })
    .from(pageRecordValuesTable)
    .innerJoin(entityRecordsTable, eq(entityRecordsTable.id, pageRecordValuesTable.recordId))
    .where(sql`${pageRecordValuesTable.valuesJson}::text LIKE ${"%" + needle + "%"}`);
  if (candidates.length === 0) return false;

  const perms = await getPermissions(req);
  const roleIds = await getUserRoleIds(req);
  const userId = req.user.userId;
  const pageFieldsByPage = new Map<number, { fieldKey: string; fieldType: string; permissionsJson: unknown }[]>();
  const entityFieldsByEntity = new Map<number, EntityField[]>();

  for (const cand of candidates) {
    const values = (cand.pageValues as Record<string, unknown>) ?? {};
    let pfs = pageFieldsByPage.get(cand.pageId);
    if (!pfs) {
      pfs = await db
        .select({
          fieldKey: pageFieldsTable.fieldKey,
          fieldType: pageFieldsTable.fieldType,
          permissionsJson: pageFieldsTable.permissionsJson,
        })
        .from(pageFieldsTable)
        .where(and(eq(pageFieldsTable.pageId, cand.pageId), eq(pageFieldsTable.isActive, true)));
      pageFieldsByPage.set(cand.pageId, pfs);
    }
    const holder = pfs.find((f) => (f.fieldType === "file" || f.fieldType === "files") && matches(values[f.fieldKey]));
    if (!holder) continue;
    // Record view permission on the effective entity, honoring a mirror-page
    // override for the page that owns the value.
    const rp = await effectiveRecordPerm(req, perms, cand.entityId, cand.pageId);
    if (!perms.superAdmin && !rp?.view) continue;
    // Status row-visibility boundary: rows whose status is hidden for the
    // viewer are excluded from every record/page-value read — the file
    // fallback must not disclose their bytes either.
    if (
      cand.statusId != null &&
      effectiveStatusVisibility(perms, cand.entityId).hiddenRowStatusIds.includes(cand.statusId)
    )
      continue;
    if (
      mostPermissiveFieldPerm(
        holder.permissionsJson as FieldPermissions | null,
        roleIds,
        "view",
        perms,
        cand.entityId,
        cand.pageId,
      ) === "hidden"
    )
      continue;
    const { scope, scopeFieldKeys } = await effectiveScopeFor(req, perms, cand.entityId, cand.pageId);
    if (scope === "own") {
      let efs = entityFieldsByEntity.get(cand.entityId);
      if (!efs) {
        efs = await db
          .select()
          .from(entityFieldsTable)
          .where(and(eq(entityFieldsTable.entityId, cand.entityId), eq(entityFieldsTable.isActive, true)));
        entityFieldsByEntity.set(cand.entityId, efs);
      }
      if (
        !(await isRecordOwned(
          cand.entityId,
          { id: cand.recordId, valuesJson: cand.recordValues },
          scopeFieldKeys,
          userId,
          efs,
        ))
      )
        continue;
    }
    return true;
  }
  return false;
}

/**
 * POST /storage/uploads/request-url
 *
 * Request a presigned URL for file upload.
 * The client sends JSON metadata (name, size, contentType) — NOT the file.
 * Then uploads the file directly to the returned presigned URL.
 */
router.post("/storage/uploads/request-url", requireAuth, async (req: Request, res: Response) => {
  const parsed = RequestUploadUrlBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Missing or invalid required fields" });
    return;
  }

  try {
    const { name, size, contentType } = parsed.data;

    const uploadURL = await objectStorageService.getObjectEntityUploadURL();
    const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);

    res.json(
      RequestUploadUrlResponse.parse({
        uploadURL,
        objectPath,
        metadata: { name, size, contentType },
      }),
    );
  } catch (error) {
    req.log.error({ err: error }, "Error generating upload URL");
    res.status(500).json({ error: "Failed to generate upload URL" });
  }
});

/**
 * POST /storage/local/upload
 *
 * Upload a file-field file to LOCAL disk storage. The bytes are sent as the raw
 * request body (Content-Type = file type, X-File-Name carries the URL-encoded
 * name) to avoid a multipart parser, mirroring the Google Drive upload route.
 * The optional X-Local-Folder-Id header binds the upload to a managed folder;
 * an unknown/absent id falls back to the default folder. Any authenticated user
 * may upload — the record-write boundary is enforced when the value is saved.
 */
router.post(
  "/storage/local/upload",
  requireAuth,
  express.raw({ type: () => true, limit: "50mb" }),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: "Empty upload body" });
        return;
      }
      const rawName = req.header("x-file-name");
      const name = rawName ? decodeURIComponent(rawName) : "upload";
      const contentType = req.header("content-type") || "application/octet-stream";
      const requestedFolderId = Number(req.header("x-local-folder-id"));
      const storageDir = await resolveTargetStorageDir(
        Number.isInteger(requestedFolderId) ? requestedFolderId : null,
      );
      const saved = await saveLocalFile(`files/${storageDir}`, name, contentType, body);
      res.json(saved);
    } catch (error) {
      req.log.error({ err: error }, "Local file upload failed");
      res.status(500).json({ error: "Failed to upload file" });
    }
  },
);

/**
 * GET /storage/local/*
 *
 * Serve a locally-stored file, re-applying the records permission boundary so it
 * never leaks bytes a user could not have seen via the record itself (same guard
 * as object serving below).
 */
router.get("/storage/local/*path", requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    const storedPath = `/local/${wildcardPath}`;

    if (!(await canReadObjectPath(req, storedPath))) {
      res.status(404).json({ error: "Object not found" });
      return;
    }

    const ok = await streamLocalFile(res, storedPath);
    if (!ok) {
      res.status(404).json({ error: "Object not found" });
    }
  } catch (error) {
    req.log.error({ err: error }, "Error serving local file");
    res.status(500).json({ error: "Failed to serve file" });
  }
});

/**
 * GET /storage/public-objects/*
 *
 * Serve public assets from PUBLIC_OBJECT_SEARCH_PATHS.
 * These are unconditionally public — no authentication or ACL checks.
 * IMPORTANT: Always provide this endpoint when object storage is set up.
 */
router.get("/storage/public-objects/*filePath", async (req: Request, res: Response) => {
  try {
    const raw = req.params.filePath;
    const filePath = Array.isArray(raw) ? raw.join("/") : raw;
    const file = await objectStorageService.searchPublicObject(filePath);
    if (!file) {
      res.status(404).json({ error: "File not found" });
      return;
    }

    const response = await objectStorageService.downloadObject(file);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    req.log.error({ err: error }, "Error serving public object");
    res.status(500).json({ error: "Failed to serve public object" });
  }
});

/**
 * GET /storage/branding-logo
 *
 * Serve the platform branding logo. The object path comes from the singleton
 * app_settings row (set by an admin), NOT from user input — so there is no IDOR
 * risk and this is intentionally public (branding is shown in the sidebar and
 * can appear pre-auth). Returns 404 when no logo is configured.
 */
router.get("/storage/branding-logo", async (req: Request, res: Response) => {
  try {
    const [row] = await db
      .select({ logoObjectPath: appSettingsTable.logoObjectPath })
      .from(appSettingsTable)
      .where(eq(appSettingsTable.id, 1));

    const objectPath = row?.logoObjectPath;
    if (!objectPath) {
      res.status(404).json({ error: "No logo configured" });
      return;
    }

    // New logos are stored on local disk (`/local/branding/...`); legacy logos
    // point at object storage. The path comes from the DB (admin-set), not user
    // input, so serving it publicly carries no IDOR risk.
    if (isLocalPath(objectPath)) {
      const ok = await streamLocalFile(res, objectPath, { cacheControl: "public, max-age=300" });
      if (!ok) {
        res.status(404).json({ error: "Logo not found" });
      }
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
    const response = await objectStorageService.downloadObject(objectFile);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Logo not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving branding logo");
    res.status(500).json({ error: "Failed to serve branding logo" });
  }
});

/**
 * GET /storage/objects/*
 *
 * Serve object entities from PRIVATE_OBJECT_DIR.
 * These are served from a separate path from /public-objects and can optionally
 * be protected with authentication or ACL checks based on the use case.
 */
router.get("/storage/objects/*path", requireAuth, async (req: Request, res: Response) => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    const objectPath = `/objects/${wildcardPath}`;

    // Mirror the records permission boundary: only serve an object the requester
    // could have seen through a record they may view (never trust the URL alone).
    if (!(await canReadObjectPath(req, objectPath))) {
      res.status(404).json({ error: "Object not found" });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);

    const response = await objectStorageService.downloadObject(objectFile);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, "Object not found");
      res.status(404).json({ error: "Object not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving object");
    res.status(500).json({ error: "Failed to serve object" });
  }
});

// Both operations are read-only. Neither a copied code nor its creator's
// permissions confer any access on the recipient.
for (const operation of ["link", "resolve"] as const) {
  router.post(`/storage/file-links/${operation}`, requireAuth, async (req, res): Promise<void> => {
    res.setHeader("Cache-Control", "private, no-store");
    const code = operation === "resolve" ? ResolveInternalFileLinkBody.safeParse(req.body).data?.code : undefined;
    const locator = CreateInternalFileLinkBody.safeParse(
      operation === "link" ? req.body : code ? openFileLocator(code) : null,
    ).data;
    if (!locator || !/^\/(local|objects)\//.test(locator.path) ||
        locator.path.slice(1).split("/").some(part => !part || part === "." || part === ".." || /[\\\x00]/.test(part)) ||
        !(await canReadObjectPath(req, locator.path, locator.name))) {
      res.status(404).json({ error: "File unavailable" });
      return;
    }
    res.json(operation === "link"
      ? CreateInternalFileLinkResponse.parse({ code: sealFileLocator(locator) })
      : ResolveInternalFileLinkResponse.parse(locator));
  });
}

export default router;

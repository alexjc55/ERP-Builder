// Orval 8's fetch generator currently stringifies binary bodies and emits an
// empty query encoder for this operation's query+header parameter combination.
// Keep this operation-specific correction in the codegen pipeline, not a
// hand-edited generated file. Fail closed if upstream output changes shape.
import { readFile, writeFile } from "node:fs/promises";
const path = new URL("../api-client-react/src/generated/api.ts", import.meta.url);
let source = await readFile(path, "utf8");
const start = source.indexOf("export const getUploadProjectDocumentUrl =");
const end = source.indexOf("export const getUploadProjectDocumentMutationOptions =", start);
if (start < 0 || end < start) throw new Error("Upload operation boundaries changed; review binary generator correction");
source = source.slice(0, start) + `
export const getUploadProjectDocumentUrl = (id: number, params: UploadProjectDocumentParams) => {
  if (!Number.isSafeInteger(params.expectedVersion) || params.expectedVersion <= 0)
    throw new Error("expectedVersion must be a positive integer");
  return \`/api/project-documents/\${id}/upload?expectedVersion=\${encodeURIComponent(params.expectedVersion)}\`;
};
export const uploadProjectDocument = async (
  id: number, data: Blob, params: UploadProjectDocumentParams, options?: RequestInit
): Promise<ProjectDocument> => {
  const headers = new Headers(options?.headers);
  headers.set("Content-Type", "application/octet-stream");
  if (!headers.has("X-File-Name")) {
    if (!("name" in data) || typeof data.name !== "string")
      throw new Error("X-File-Name is required for a Blob without a filename");
    headers.set("X-File-Name", encodeURIComponent(data.name));
  }
  return customFetch<ProjectDocument>(getUploadProjectDocumentUrl(id, params),
    { ...options, method: "POST", headers, body: data });
};

` + source.slice(end);
await writeFile(path, source);

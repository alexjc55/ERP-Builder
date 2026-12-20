import { createHash } from "node:crypto";
import type { FileFieldConfig } from "@workspace/db";

export function documentTargetConfig(
  fieldType: string,
  config: unknown,
  typeId?: string,
) {
  if (!typeId)
    return fieldType === "file"
      ? ((config ?? {}) as FileFieldConfig)
      : undefined;
  if (fieldType !== "files") return undefined;
  return (config as FileFieldConfig | null)?.documentTypes?.find(
    (d) => d.id === typeId,
  );
}

// Keep manually uploaded and signed documents separate, even with the same type.
// A template has one generated slot per document type on each record.
export function generatedSlotId(templateId: number, typeId: string) {
  return `generated_${templateId}_${createHash("sha256").update(typeId).digest("hex").slice(0, 24)}`;
}

export function attachGeneratedFile(
  previous: unknown,
  file: unknown,
  typeId: string,
  slotId: string,
  overwrite: "replace" | "error",
) {
  if (previous != null && !Array.isArray(previous))
    throw new Error("Invalid document collection");
  const entries: unknown[] = previous ?? [];
  const index = entries.findIndex((e) => (e as { id?: string })?.id === slotId);
  if (index < 0)
    return [...entries, { id: slotId, typeId, tags: [], file, versions: [] }];
  const old = entries[index] as {
    file: unknown;
    versions: unknown[];
    typeId: string;
  };
  if (overwrite === "error") throw new Error("Target document already exists");
  if (old.typeId !== typeId || !Array.isArray(old.versions) || !old.file)
    throw new Error("Generated document slot changed");
  return entries.map((entry, i) =>
    i === index
      ? { ...old, file, versions: [...old.versions, old.file] }
      : entry,
  );
}

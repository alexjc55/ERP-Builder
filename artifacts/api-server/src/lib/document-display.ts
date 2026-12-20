import {
  db,
  usersTable,
  relationsTable,
  type DocumentMapping,
  type entityFieldsTable,
} from "@workspace/db";
import { inArray } from "drizzle-orm";
import { legacyFormulaSourcesFromFields } from "./formula-runtime";
import {
  resolveLinkedFormulaData,
  type LinkedFormulaPermissionContext,
} from "./linked-formula-resolver";

// Opt-in display markers. Never change raw inputs used for totals, sorting or filtering.
export async function formatDocumentRows(
  entityId: number,
  fields: (typeof entityFieldsTable.$inferSelect)[],
  mapping: DocumentMapping["scalars"],
  rows: { id: number; out: Record<string, unknown> }[],
  permissions: LinkedFormulaPermissionContext,
  timeZone: string | undefined,
) {
  if (!rows.length) return;
  const names = new Set<number>();
  const links = new Map<string, string>();
  const userKeys: string[] = [];
  for (const [key, source] of Object.entries(mapping)) {
    if (
      key.endsWith("__dmy") &&
      source.source === "system" &&
      source.key !== "record_id"
    ) {
      const formatter = new Intl.DateTimeFormat("de-DE", {
        timeZone,
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      for (const { out } of rows)
        out[key] = formatter.format(new Date(String(out[key])));
    }
    if (source.source !== "field") continue;
    const field = fields.find((f) => f.fieldKey === source.fieldKey);
    if (!field) continue;
    if (key.endsWith("__fixed2"))
      for (const { out } of rows) {
        const value = out[key];
        if (typeof value === "number") out[key] = value.toFixed(2);
      }
    if (key.endsWith("__he") && field.fieldType === "select") {
      const options = field.optionsJson as {
        value: string;
        labelJson?: { he?: string };
      }[];
      if (Array.isArray(options))
        for (const { out } of rows)
          out[key] =
            options.find((o) => o.value === out[key])?.labelJson?.he ||
            out[key];
    }
    if (!key.endsWith("__display")) continue;
    if (field.fieldType === "user") {
      userKeys.push(key);
      for (const { out } of rows)
        if (typeof out[key] === "number" && Number.isSafeInteger(out[key]))
          names.add(out[key]);
    }
    if (field.fieldType === "relation" || field.fieldType === "lookup")
      links.set(key, field.fieldKey);
  }
  if (userKeys.length) {
    const users = names.size
      ? await db
          .select({
            id: usersTable.id,
            first: usersTable.firstName,
            last: usersTable.lastName,
          })
          .from(usersTable)
          .where(inArray(usersTable.id, [...names]))
      : [];
    const labels = new Map(
      users.map((u) => [u.id, [u.first, u.last].filter(Boolean).join(" ")]),
    );
    for (const { out } of rows)
      for (const key of userKeys)
        out[key] = labels.get(out[key] as number) ?? "";
  }
  if (links.size) {
    const selected = fields
      .filter((f) => [...links.values()].includes(f.fieldKey))
      .map((f) => ({ ...f, scope: "entity" as const }));
    const ids = selected.flatMap((f) =>
      f.relationConfigJson?.relationId ? [f.relationConfigJson.relationId] : [],
    );
    const relations = ids.length
      ? await db
          .select()
          .from(relationsTable)
          .where(inArray(relationsTable.id, ids))
      : [];
    const sources = legacyFormulaSourcesFromFields(
      selected,
      relations,
      entityId,
      new Set(links.values()),
    );
    const result = await resolveLinkedFormulaData({
      baseEntityId: entityId,
      baseRecordIds: rows.map((r) => r.id),
      sources,
      permissions,
    });
    for (const { id, out } of rows)
      for (const [key, field] of links)
        out[key] = result.valuesByRecordId.get(id)?.[field] ?? "";
  }
}

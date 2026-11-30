// Guard against deleting select options that records still hold.
//
// Deleting a used option would turn stored history into unknown values; the
// admin must archive it instead (hidden from choice, kept for display/filters).
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, entityRecordsTable, pageRecordValuesTable } from "@workspace/db";
import { normalizeOptions, type SelectOption } from "./selectOptions";

export function removedOptions(currentRaw: unknown, next: SelectOption[]): SelectOption[] {
  const kept = new Set(next.map((o) => o.value));
  return normalizeOptions(currentRaw).filter((o) => !kept.has(o.value));
}

type UsageRow = { value: string | null; count: number };

export async function entityOptionUsage(entityId: number, fieldKey: string, values: string[]): Promise<Map<string, number>> {
  if (values.length === 0) return new Map();
  const valueExpr = sql<string>`${entityRecordsTable.valuesJson} ->> ${fieldKey}`;
  const rows: UsageRow[] = await db
    .select({ value: valueExpr, count: sql<number>`count(*)::int` })
    .from(entityRecordsTable)
    .where(and(eq(entityRecordsTable.entityId, entityId), inArray(valueExpr, values)))
    // Positional: a re-bound parameter would not match the selected expression.
    .groupBy(sql`1`);
  return new Map(rows.filter((r) => r.value != null).map((r) => [r.value as string, r.count]));
}

export async function pageOptionUsage(pageId: number, fieldKey: string, values: string[]): Promise<Map<string, number>> {
  if (values.length === 0) return new Map();
  const valueExpr = sql<string>`${pageRecordValuesTable.valuesJson} ->> ${fieldKey}`;
  const rows: UsageRow[] = await db
    .select({ value: valueExpr, count: sql<number>`count(*)::int` })
    .from(pageRecordValuesTable)
    .where(and(eq(pageRecordValuesTable.pageId, pageId), inArray(valueExpr, values)))
    // Positional: a re-bound parameter would not match the selected expression.
    .groupBy(sql`1`);
  return new Map(rows.filter((r) => r.value != null).map((r) => [r.value as string, r.count]));
}

/** Russian error naming each used option, or null when every removed option is unused. */
export function usedOptionsError(removed: SelectOption[], usage: Map<string, number>): string | null {
  const used = removed.filter((o) => (usage.get(o.value) ?? 0) > 0);
  if (used.length === 0) return null;
  const list = used
    .map((o) => `«${o.labelJson.ru || o.labelJson.en || o.labelJson.he || o.value}» — записей: ${usage.get(o.value)}`)
    .join("; ");
  return `Нельзя удалить варианты, которые уже выбраны в записях (${list}). ` +
    "Отправьте их в архив: они перестанут предлагаться при выборе, а в существующих записях сохранятся.";
}

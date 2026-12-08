import type { Request, Response } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { db, entityRecordsTable, entityStatusesTable } from "@workspace/db";

type Reader = Pick<typeof db, "select">;

/**
 * Records whose current status locks them (`entity_statuses.locks_record`).
 * Such records are read-only for people: values, status, page values, links
 * and deletion are refused on every human write path. System actions
 * (automations, workflow consequences) are not affected. The lock applies to
 * every user, super admins included: to correct such a record an admin turns
 * the status flag off first, which keeps the rule explicit and auditable.
 */
export async function lockedRecordStatuses(ids: number[], reader: Reader = db): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter(id => Number.isInteger(id) && id > 0))];
  if (!unique.length) return new Map();
  const rows = await reader.select({ id: entityRecordsTable.id, name: entityStatusesTable.nameJson, key: entityStatusesTable.statusKey })
    .from(entityRecordsTable)
    .innerJoin(entityStatusesTable, eq(entityStatusesTable.id, entityRecordsTable.statusId))
    .where(and(inArray(entityRecordsTable.id, unique), eq(entityStatusesTable.locksRecord, true)));
  return new Map(rows.map(r => {
    const n = (r.name ?? {}) as Record<string, string>;
    return [r.id, n.ru || n.en || n.he || r.key] as const;
  }));
}

export const RECORD_LOCKED_CODE = "RECORD_LOCKED";
export const lockedMessage = (statusName: string) => `Запись в статусе «${statusName}» нельзя изменять`;

/** Sends 423 and returns false when any of the records is locked. */
export async function assertRecordsUnlocked(_req: Request, res: Response, ids: number[]): Promise<boolean> {
  const locked = await lockedRecordStatuses(ids);
  if (!locked.size) return true;
  const [id, name] = [...locked][0]!;
  res.status(423).json({ error: lockedMessage(name), code: RECORD_LOCKED_CODE, recordId: id });
  return false;
}

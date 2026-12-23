import type { Request } from "express";
import {
  canRecord,
  effectiveScope,
  effectiveStatusVisibility,
  resolveFieldAccess,
} from "../middlewares/permissions";
import { isRecordOwned } from "../routes/own-scope";
import { and, eq, inArray } from "drizzle-orm";
import {
  entityFieldsTable,
  entityRecordsTable,
  recordLinksTable,
  relationsTable,
  type EntityField,
  type EntityRecord,
} from "@workspace/db";
import type { SubmitFieldRequestBody } from "@workspace/api-zod";
import { type SelectionTx, RelationSelectionError } from "./relation-selection-integrity";
import { selectionDirection } from "./relation-selection-policy";
import { lockSelectionRelations } from "./relation-reparent";
import { lockedRecordStatuses } from "./record-lock";
import { normalizeOptions } from "./selectOptions";

export type Proposal = ReturnType<typeof SubmitFieldRequestBody.parse>;
export function check(
  condition: unknown,
  message = "Данные изменились. Создайте новую заявку.",
  status = 409,
): asserts condition {
  if (!condition) throw new RelationSelectionError(message, status);
}
const same = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "");
export const label = (v: unknown) => {
  const m = v as Record<string, string> | null;
  return m?.ru || m?.en || m?.he || "";
};
const scalar = (f: EntityField, raw: string) => {
  check(raw.trim(), "Укажите новое значение", 422);
  if (["relation", "user"].includes(f.fieldType)) {
    check(Number.isSafeInteger(+raw) && +raw > 0 && +raw <= 2147483647, "Неверный выбор", 422);
    return +raw;
  }
  if (["number", "percent"].includes(f.fieldType)) {
    check(Number.isFinite(+raw), "Введите число", 422);
    return +raw;
  }
  if (f.fieldType === "boolean") {
    check(["true", "false"].includes(raw));
    return raw === "true";
  }
  return raw;
};
export type PlannedCell = {
  row: EntityRecord;
  field: EntityField;
  before: unknown;
  after: unknown;
  kept: boolean;
};

/** Build the proposed final graph without writing links, even for preview. Only
 * explicit single selections convey ownership. Never edit a newly selected
 * target to make a contradictory proposal appear valid. */
export async function planChanges(tx: SelectionTx, input: Proposal, requester: Request) {
  const permissions = requester.permissions!;
  check(permissions.superAdmin || permissions.submitFieldRequests === true, "Нет права отправлять заявки на изменение защищённых полей", 403);
  const [anchor] = await tx.select().from(entityFieldsTable).where(eq(entityFieldsTable.id, input.fieldId));
  check(anchor?.isActive && anchor.lockAfterCreate, "Поле не защищено", 422);
  const denied = "Недостаточно прав для заявки";
  check(
    canRecord(permissions, anchor.entityId, "update") &&
      canRecord(permissions, anchor.entityId, "view") &&
      resolveFieldAccess(anchor, permissions, requester._roleIds!, anchor.entityId) === "edit",
    denied,
    403,
  );
  await lockSelectionRelations(tx, anchor.entityId);
  const fields = await tx
    .select()
    .from(entityFieldsTable)
    .where(eq(entityFieldsTable.isActive, true))
    .orderBy(entityFieldsTable.id);
  const relations = await tx.select().from(relationsTable);
  const lookup = (entity: number, key?: string) => fields.find((f) => f.entityId === entity && f.fieldKey === key);
  const group = new Set([anchor.fieldKey]);
  const local = fields.filter((f) => f.entityId === anchor.entityId);
  for (let count = 0; count !== group.size; ) {
    count = group.size;
    for (const f of local) {
      const parent = f.dependencyConfigJson?.dependsOnFieldKey;
      if (parent && (group.has(parent) || group.has(f.fieldKey))) {
        group.add(parent);
        group.add(f.fieldKey);
      }
    }
  }
  const wanted = local.filter((f) => group.has(f.fieldKey));
  check(
    wanted.length === input.decisions.length &&
      wanted.every((f) => input.decisions.some((d) => d.fieldId === f.id)),
    "Подтвердите каждое зависимое поле",
    422,
  );
  const rows = new Map<number, EntityRecord>();
  async function row(id: number, entityId: number) {
    let r = rows.get(id);
    if (!r) {
      [r] = await tx
        .select()
        .from(entityRecordsTable)
        .where(and(eq(entityRecordsTable.id, id), eq(entityRecordsTable.entityId, entityId)));
      check(r && !r.archivedAt, "Запись недоступна или архивирована");
      rows.set(id, r);
    }
    check(r.entityId === entityId);
    return r;
  }
  const root = await row(input.recordId, anchor.entityId);
  const scope = effectiveScope(permissions, anchor.entityId);
  check(
    root.statusId == null ||
      !effectiveStatusVisibility(permissions, anchor.entityId).hiddenRowStatusIds.includes(root.statusId),
    denied,
    403,
  );
  check(
    scope.scope !== "own" ||
      (await isRecordOwned(anchor.entityId, root, scope.scopeFieldKeys, requester.user!.userId, local, tx)),
    denied,
    403,
  );
  check(root.version === input.version);
  const edge = (f: EntityField) => {
    const rel = relations.find((r) => r.id === f.relationConfigJson?.relationId);
    const dir = rel && selectionDirection(rel, f.entityId, f.relationConfigJson);
    check(rel && dir, "Неверная настройка связи", 422);
    return {
      rel,
      dir,
      target: dir === "source" ? rel.targetEntityId : rel.sourceEntityId,
      base: dir === "source" ? recordLinksTable.sourceRecordId : recordLinksTable.targetRecordId,
      dest: dir === "source" ? recordLinksTable.targetRecordId : recordLinksTable.sourceRecordId,
    };
  };
  async function read(r: EntityRecord, f: EntityField) {
    if (f.fieldType !== "relation") return (r.valuesJson as Record<string, unknown>)[f.fieldKey] ?? null;
    const e = edge(f);
    const links = await tx
      .select({ id: e.dest })
      .from(recordLinksTable)
      .where(and(eq(recordLinksTable.relationId, e.rel.id), eq(e.base, r.id)));
    check(links.length <= 1, "Множественная связь не задаёт владельца");
    return links[0]?.id ?? null;
  }
  const cells = new Map<string, PlannedCell>();
  const key = (r: EntityRecord, f: EntityField) => `${r.id}:${f.id}`;
  const final = (r: EntityRecord, f: EntityField) => cells.get(key(r, f))?.after ?? read(r, f);
  async function propose(r: EntityRecord, f: EntityField, after: unknown, explicit = false) {
    check(
      [
        "text",
        "textarea",
        "email",
        "phone",
        "url",
        "number",
        "boolean",
        "date",
        "datetime",
        "user",
        "percent",
        "select",
        "relation",
      ].includes(f.fieldType) && f.relationConfigJson?.selectionMode !== "multiple",
      "Для этого поля нельзя определить одиночное значение",
      422,
    );
    const old = cells.get(key(r, f));
    if (old) {
      check(same(old.after, after), "Зависимые поля требуют разных значений", 422);
      return;
    }
    const before = await read(r, f);
    const kept = same(before, after);
    if (kept && !explicit) return;
    if (!kept && f.fieldType === "select")
      check(
        !normalizeOptions(f.optionsJson).some((o) => o.value === after && o.statusId && o.statusId !== r.statusId),
        "Этот вариант требует отдельной смены статуса",
        422,
      );
    if (f.fieldType === "relation") {
      const e = edge(f);
      for (const id of [before, after]) if (id != null) await row(Number(id), e.target);
    }
    cells.set(key(r, f), { row: r, field: f, before, after, kept });
  }
  for (const f of wanted) {
    const d = input.decisions.find((x) => x.fieldId === f.id)!;
    const access = resolveFieldAccess(f, permissions, requester._roleIds!, anchor.entityId);
    check(access === "edit" || (d.keep && access === "view"), denied, 403);
    const before = await read(root, f);
    if (f.id === anchor.id) check(before != null && before !== "", "Защищённое значение отсутствует");
    check(
      d.keep ? d.value === undefined : !!d.value?.trim(),
      "Выберите «Оставить» или укажите новое значение",
      422,
    );
    const next = d.keep ? before : scalar(f, d.value!);
    check(d.keep || !same(before, next), "Для прежнего значения выберите «Оставить»", 422);
    await propose(root, f, next, true);
  }
  check(
    [...cells.values()].some((c) => !c.kept),
    "Не указано ни одного изменения",
    422,
  );
  // Keeping a child and changing its parent moves that child. Changing a
  // scalar above a retained parent updates the actual owner, not its lookup.
  for (const f of wanted.filter((f) => f.fieldType === "relation")) {
    const parent = lookup(root.entityId, f.dependencyConfigJson?.dependsOnFieldKey);
    const selection = cells.get(key(root, f))!;
    if (!parent || selection.after == null) continue;
    const target = await row(Number(selection.after), edge(f).target);
    const filter = lookup(target.entityId, f.dependencyConfigJson?.relatedFilterFieldKey);
    check(filter, "Не настроено поле связи", 422);
    const expected = await final(root, parent);
    if (!same(await final(target, filter), expected)) {
      check(
        selection.kept && !cells.get(key(root, parent))?.kept,
        "Выбранная запись не соответствует родителю",
        422,
      );
      await propose(target, filter, expected);
    }
  }
  // Map iteration includes newly scheduled dependent rows. Conflicting paths
  // are rejected in propose(), not silently resolved by traversal order.
  for (const c of cells.values()) {
    if (c.kept) continue;
    const { row: r, field: f } = c;
    for (const child of fields.filter(
      (x) => x.fieldType === "relation" && x.dependencyConfigJson?.relatedFilterFieldKey === f.fieldKey,
    )) {
      const rel = relations.find((a) => a.id === child.relationConfigJson?.relationId);
      if (!rel || ![rel.sourceEntityId, rel.targetEntityId].includes(r.entityId)) continue;
      const e = edge(child);
      if (e.target !== r.entityId) continue;
      const parent = lookup(child.entityId, child.dependencyConfigJson?.dependsOnFieldKey);
      check(parent);
      const children = await tx
        .select({ id: e.base })
        .from(recordLinksTable)
        .where(and(eq(recordLinksTable.relationId, e.rel.id), eq(e.dest, r.id)))
        .orderBy(e.base);
      for (const { id } of children) {
        check(child.relationConfigJson?.selectionMode !== "multiple", "Перенос затрагивает множественную связь");
        const owner = await row(id, child.entityId);
        if (!same(await final(owner, child), r.id)) continue;
        await propose(owner, parent, c.after);
      }
    }
    // On a cascade, inherit the upper level from the new target (e.g. a
    // moved order's items must use the client of the destination project).
    if (f.fieldType === "relation" && c.after != null && r.id !== root.id) {
      const parent = lookup(r.entityId, f.dependencyConfigJson?.dependsOnFieldKey);
      if (parent) {
        const to = await row(Number(c.after), edge(f).target);
        const filter = lookup(to.entityId, f.dependencyConfigJson?.relatedFilterFieldKey);
        check(filter);
        await propose(r, parent, await final(to, filter));
      }
    }
  }
  // A lookup follows its owner. Include the affected rows in the approval
  // snapshot, never copy the owner's scalar into the lookup's valuesJson.
  const projected: PlannedCell[] = [];
  for (const c of cells.values()) {
    if (c.kept) continue;
    for (const f of fields.filter(
      (f) =>
        f.fieldType === "lookup" &&
        !f.relationConfigJson?.relatedPageId &&
        f.relationConfigJson?.relatedFieldKey === c.field.fieldKey,
    )) {
      const rel = relations.find((r) => r.id === f.relationConfigJson?.relationId);
      if (
        !rel ||
        ![rel.sourceEntityId, rel.targetEntityId].includes(c.row.entityId) ||
        !selectionDirection(rel, f.entityId, f.relationConfigJson)
      )
        continue;
      const e = edge(f);
      if (e.target !== c.row.entityId) continue;
      const links = await tx
        .select({ id: e.base })
        .from(recordLinksTable)
        .where(and(eq(recordLinksTable.relationId, e.rel.id), eq(e.dest, c.row.id)));
      for (const link of links) projected.push({ ...c, row: await row(link.id, f.entityId), field: f });
    }
  }
  const ids = [...rows.keys()].sort((a, b) => a - b);
  const locked = await tx
    .select()
    .from(entityRecordsTable)
    .where(inArray(entityRecordsTable.id, ids))
    .orderBy(entityRecordsTable.id)
    .for("update");
  check(locked.length === ids.length && locked.every((r) => rows.get(r.id)?.version === r.version));
  check(!(await lockedRecordStatuses(ids, tx)).size, "Одна из записей защищена статусом", 423);
  const changes = [...cells.values(), ...projected].sort((a, b) => a.row.id - b.row.id || a.field.id - b.field.id);
  const snapshot = {
    versions: locked.map((r) => [r.id, r.version]),
    changes: changes.map((c) => [
      c.row.id,
      c.field.id,
      c.field.fieldKey,
      c.field.fieldType,
      c.before,
      c.after,
      c.field.updatedAt,
    ]),
  };
  return { fields, root, rows, edge, changes, snapshot };
}

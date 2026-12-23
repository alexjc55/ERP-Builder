import { and, eq, inArray, sql } from "drizzle-orm";
import type { Request } from "express";
import {
  auditLogTable,
  entitiesTable,
  entityRecordsTable,
  recordLinksTable,
  userRolesTable,
  usersTable,
  type EntityField,
} from "@workspace/db";
import { canRecord, freshPermissions, resolveFieldAccess } from "../middlewares/permissions";
import { validateVisibleSelection } from "./record-relation-selections";
import { validateRecordDependencies } from "./relation-reparent";
import type { SelectionTx } from "./relation-selection-integrity";
import { check, label, planChanges } from "./field-change-plan";
import {
  checkDependentValues,
  checkUniqueKeys,
  checkValidationRules,
  UNIQUE_KEY_LOCK_NS,
  validateUserRefs,
  validateValues,
} from "../routes/records";
import { auditStr } from "../routes/audit-log";
import { EVENT_RECORD_UPDATED } from "./events";
import { normalizeOptions } from "./selectOptions";

type Plan = Awaited<ReturnType<typeof planChanges>>;
const denied = "Недостаточно прав на затронутые записи или поля";
export async function actor(tx: SelectionTx, userId: number) {
  const [u] = await tx.select().from(usersTable).where(eq(usersTable.id, userId));
  check(u?.isActive, denied, 403);
  const roles = await tx.select().from(userRolesTable).where(eq(userRolesTable.userId, u.id));
  const req = {
    user: { userId, roleId: u.roleId },
    _roleIds: [u.roleId, ...roles.map((r) => r.roleId)],
  } as Request;
  req.permissions = await freshPermissions(req, tx);
  return req;
}
export async function authorizePlan(tx: SelectionTx, req: Request, plan: Plan, review: boolean) {
  const perms = req.permissions!;
  if (review) check(perms.superAdmin || perms.admin.fieldRequests, denied, 403);
  const ids = new Set([plan.root.id]);
  for (const c of plan.changes) {
    if (!review && c.row.id !== plan.root.id) continue;
    ids.add(c.row.id);
    const access = resolveFieldAccess(c.field, perms, req._roleIds!, c.row.entityId);
    check(
      access !== "hidden" &&
        (c.kept ||
          c.field.fieldType === "lookup" ||
          (access === "edit" && canRecord(perms, c.row.entityId, "update"))),
      denied,
      403,
    );
    if (c.field.fieldType === "relation") {
      for (const value of [c.before, c.after]) if (value != null) ids.add(Number(value));
    }
  }
  const rows = [...plan.rows.values()].filter((r) => ids.has(r.id));
  for (const entity of new Set(rows.map((r) => r.entityId)))
    await validateVisibleSelection(
      tx,
      req,
      entity,
      rows.filter((r) => r.entityId === entity).map((r) => r.id),
    );
}

export async function describePlan(tx: SelectionTx, plan: Plan, req: Request) {
  const entities = await tx.select().from(entitiesTable);
  const userIds = [
    ...new Set(
      plan.changes
        .filter((c) => c.field.fieldType === "user")
        .flatMap((c) => [Number(c.before), Number(c.after)])
        .filter((id) => id > 0),
    ),
  ];
  const people = userIds.length
    ? await tx
        .select({ id: usersTable.id, firstName: usersTable.firstName, lastName: usersTable.lastName })
        .from(usersTable)
        .where(inArray(usersTable.id, userIds))
    : [];
  const text = async (f: EntityField, v: unknown) => {
    if (v == null) return "—";
    if (f.fieldType === "lookup") {
      const owner = plan.fields.find(
        (x) => x.entityId === plan.edge(f).target && x.fieldKey === f.relationConfigJson?.relatedFieldKey,
      );
      if (owner?.fieldType === "user") f = owner;
    }
    if (f.fieldType === "user") {
      const u = people.find((person) => person.id === Number(v));
      return `${u?.firstName ?? ""} ${u?.lastName ?? ""} (#${v})`.trim();
    }
    if (f.fieldType === "relation") {
      const row = plan.rows.get(Number(v))!;
      const display = plan.fields.find(
        (x) => x.entityId === row.entityId && x.fieldKey === f.relationConfigJson?.relatedFieldKey,
      );
      if (
        display &&
        !f.relationConfigJson?.relatedPageId &&
        resolveFieldAccess(display, req.permissions!, req._roleIds!, row.entityId) !== "hidden"
      ) {
        const raw = (row.valuesJson as Record<string, unknown>)[display.fieldKey];
        if (["string", "number"].includes(typeof raw)) return `${raw} (#${v})`;
      }
      return `#${v}`;
    }
    if (f.fieldType === "select")
      return label(normalizeOptions(f.optionsJson).find((o) => o.value === v)?.labelJson) || String(v);
    return String(v);
  };
  return Promise.all(
    plan.changes.map(async (c) => ({
      recordId: c.row.id,
      entity: label(entities.find((e) => e.id === c.row.entityId)?.nameJson),
      field: label(c.field.nameJson) || c.field.fieldKey,
      before: await text(c.field, c.before),
      after: await text(c.field, c.after),
      kept: c.kept,
    })),
  );
}

/** Only the approved cells may cross lockAfterCreate. No metadata switch or
 * client-controlled override is passed to any regular record mutation. */
export async function executePlan(tx: SelectionTx, plan: Plan, reviewerId: number, commit: boolean) {
  const edits = plan.changes.filter((c) => !c.kept && c.field.fieldType !== "lookup");
  const touched = new Set<number>();
  const updates = new Map<number, Record<string, unknown>>();
  for (const c of edits) {
    const { row, field, after } = c;
    touched.add(row.id);
    if (field.fieldType === "relation") {
      const e = plan.edge(field);
      check(after != null, "Нельзя оставить пустую связь");
      for (const id of [c.before, after]) if (id != null) touched.add(Number(id));
      check(
        !plan.fields.some(
          (f) =>
            f.fieldType === "relation" &&
            f.id !== field.id &&
            f.relationConfigJson?.relationId === e.rel.id &&
            f.lockAfterCreate &&
            f.entityId === e.target,
        ),
        "Обратная связь также защищена",
      );
      continue;
    }
    const values = updates.get(row.id) ?? { ...(row.valuesJson as Record<string, unknown>) };
    const validated = validateValues([field], { [field.fieldKey]: after }, false, values);
    if ("error" in validated) check(false, validated.error, 422);
    check(validated.values[field.fieldKey] === after, "Недопустимое значение", 422);
    if (field.fieldType === "user") {
      const [user] = await tx
        .select()
        .from(usersTable)
        .where(
          and(
            eq(usersTable.id, Number(after)),
            sql`NOT EXISTS (SELECT 1 FROM ai_agents WHERE user_id = ${Number(after)})`,
            sql`NOT EXISTS (SELECT 1 FROM inbound_integrations WHERE user_id = ${Number(after)})`,
          ),
        );
      check(user?.isActive, "Пользователь недоступен", 422);
      const allowed = field.userConfigJson?.allowedRoleIds;
      if (allowed?.length && !allowed.includes(user.roleId)) {
        const [match] = await tx
          .select()
          .from(userRolesTable)
          .where(and(eq(userRolesTable.userId, user.id), inArray(userRolesTable.roleId, allowed)));
        check(match, "Роль пользователя не подходит для поля", 422);
      }
      const err = await validateUserRefs([field], validated.values, tx);
      check(!err, err ?? "", 422);
    }
    values[field.fieldKey] = after;
    updates.set(row.id, values);
  }
  for (const [id, values] of updates) {
    const entity = plan.rows.get(id)!.entityId;
    const fields = plan.fields.filter((f) => f.entityId === entity);
    const keys = fields.filter((f) => f.isKey);
    if (keys.length) await tx.execute(sql`select pg_advisory_xact_lock(${UNIQUE_KEY_LOCK_NS},${entity})`);
    const error =
      checkValidationRules(fields, values) ??
      (await checkDependentValues(entity, fields, values, id, tx)) ??
      (await checkUniqueKeys(tx, entity, keys, values, id));
    check(!error, error ?? "", 422);
  }
  if (!commit) return [];
  for (const c of edits) {
    if (c.field.fieldType === "relation") {
      const { rel, dir, base } = plan.edge(c.field);
      await tx.delete(recordLinksTable).where(and(eq(recordLinksTable.relationId, rel.id), eq(base, c.row.id)));
      await tx
        .insert(recordLinksTable)
        .values({
          relationId: rel.id,
          relationType: rel.relationType,
          sourceRecordId: dir === "source" ? c.row.id : Number(c.after),
          targetRecordId: dir === "source" ? Number(c.after) : c.row.id,
        });
    }
    await tx
      .insert(auditLogTable)
      .values({
        entityId: c.row.entityId,
        recordId: c.row.id,
        fieldKey: c.field.fieldKey,
        oldValue: auditStr(c.before),
        newValue: auditStr(c.after),
        userId: reviewerId,
      });
  }
  const events = [];
  for (const id of [...touched].sort((a, b) => a - b)) {
    const row = plan.rows.get(id)!;
    const [saved] = await tx
      .update(entityRecordsTable)
      .set({
        ...(updates.has(id) ? { valuesJson: updates.get(id) } : {}),
        version: row.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(entityRecordsTable.id, id), eq(entityRecordsTable.version, row.version)))
      .returning();
    check(saved);
    events.push({
      eventName: EVENT_RECORD_UPDATED,
      entityId: row.entityId,
      recordId: id,
      payload: {
        actorUserId: reviewerId,
        changedFields: edits.filter((c) => c.row.id === id).map((c) => c.field.fieldKey),
        version: saved.version,
      },
    });
  }
  await validateRecordDependencies(
    tx,
    [...touched].map((id) => plan.rows.get(id)!),
  );
  return events;
}

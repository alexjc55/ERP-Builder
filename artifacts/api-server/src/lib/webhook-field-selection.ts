import { db, entityFieldsTable, pageFieldsTable, pagesTable, relationsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

export const webhookFieldKey = (field: { fieldKey: string; entityId?: number; pageId?: number }) =>
  field.pageId != null ? `page:${field.pageId}.${field.fieldKey}` : `entity:${field.entityId}.${field.fieldKey}`;

/**
 * Resolve schema dependencies BEFORE fetching records. Output fields and internal
 * operands are separate: selecting a formula must not export its operands.
 * Undefined is the historical all-fields mode; [] intentionally exports none.
 */
export async function planWebhookFields(entityId: number, selection?: string[]) {
  if (selection === undefined) return undefined;
  const [entityFields, localFields, pages, relations] = await Promise.all([
    db.select().from(entityFieldsTable).where(eq(entityFieldsTable.isActive, true)),
    db.select().from(pageFieldsTable).where(eq(pageFieldsTable.isActive, true)),
    db.select().from(pagesTable),
    db.select().from(relationsTable),
  ]);
  const all = new Map([...entityFields, ...localFields].map(f => [webhookFieldKey(f), f]));
  const owner = (key: string) => {
    const f = all.get(key);
    return f && ("pageId" in f ? pages.find(p => p.id === f.pageId)?.mirrorEntityId : f.entityId);
  };
  const required = new Set<string>();
  const related: { key: string; relationId: number; direction: "source" | "target"; targetEntityId: number; field: (typeof entityFields)[number] | (typeof localFields)[number] }[] = [];
  const visit = (key: string) => {
    if (required.has(key)) return;
    const f = all.get(key);
    if (!f) throw new Error(`Webhook field is missing or inactive: ${key}`);
    required.add(key);
    const entity = owner(key)!;
    const pageId = "pageId" in f ? f.pageId : undefined;
    const ref = (r: { scope: string; fieldKey: string; pageId?: number }) =>
      visit(r.scope === "page" ? `page:${r.pageId ?? pageId}.${r.fieldKey}` : `entity:${entity}.${r.fieldKey}`);
    if (f.fieldType === "function") {
      const cfg = f.formulaConfigJson;
      const sources = cfg.sources ?? [];
      for (const match of (cfg.expression ?? "").matchAll(/\{([^{}]+)\}/g)) {
        const token = match[1]!;
        if (sources.some(s => s.key === token)) continue;
        const local = `page:${pageId}.${token}`;
        visit(pageId != null && all.has(local) ? local : `entity:${entity}.${token}`);
      }
      for (const source of sources) {
        if (source.kind === "pageLocal") visit(`page:${source.pageId}.${source.fieldKey}`);
        else if (source.join.kind === "equality") for (const pair of source.join.on) ref(pair.base);
      }
      if (cfg.groupResult?.enabled) for (const r of cfg.groupResult.fields) ref(r);
    }
    if (f.fieldType === "relation" || f.fieldType === "lookup") {
      const cfg = f.relationConfigJson;
      const rel = relations.find(r => r.id === cfg.relationId);
      if (rel && cfg.relatedFieldKey) {
        const target = rel.sourceEntityId === entity ? rel.targetEntityId : rel.sourceEntityId;
        visit(cfg.relatedPageId != null ? `page:${cfg.relatedPageId}.${cfg.relatedFieldKey}` : `entity:${target}.${cfg.relatedFieldKey}`);
      }
    }
  };
  for (const key of selection) {
    const match = /^relation:([1-9]\d*):(source|target)\/((?:entity|page):[1-9]\d*\.[^\s]+)$/.exec(key);
    if (match) {
      const relationId = Number(match[1]);
      const direction = match[2] as "source" | "target";
      const fieldKey = match[3]!;
      const relation = relations.find(r => r.id === relationId);
      if (!relation || (direction === "source" ? relation.sourceEntityId : relation.targetEntityId) !== entityId)
        throw new Error("Webhook relation does not belong to the triggering entity");
      const targetEntityId = direction === "source" ? relation.targetEntityId : relation.sourceEntityId;
      if (owner(fieldKey) !== targetEntityId) throw new Error("Webhook field does not belong to the related entity");
      visit(fieldKey);
      if (!related.some(r => r.key === key)) related.push({ key, relationId, direction, targetEntityId, field: all.get(fieldKey)! });
      continue;
    }
    if (owner(key) !== entityId) throw new Error(`Webhook field does not belong to the triggering entity: ${key}`);
    visit(key);
  }
  return { required, selected: new Set(selection), related };
}

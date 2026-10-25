import { db, entityFieldsTable, relationsTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";

const textTypes = new Set(["text", "textarea", "email", "url", "phone"]);
const numberTypes = new Set(["number", "percent"]);
const scalarTypes = new Set([...textTypes, ...numberTypes, "date", "datetime", "boolean", "select"]);

export function compatibleCopyTypes(destination: string, source: string): boolean {
  return scalarTypes.has(destination) && scalarTypes.has(source) &&
    (destination === source || (textTypes.has(destination) && textTypes.has(source)) ||
      (numberTypes.has(destination) && numberTypes.has(source)));
}

/** Metadata only: actual copies use the permission-scoped record API and normal writes. */
export async function validateCopyValueConfig(
  entityId: number, destinationKey: string, destinationType: string,
  config: { relationFieldKey: string; sourceFieldKey: string } | null | undefined,
): Promise<string | null> {
  if (config == null) return null;
  if (!scalarTypes.has(destinationType)) return "Подстановка с сохранением доступна только для обычных скалярных полей";
  if (config.relationFieldKey === destinationKey) return "Поле не может ссылаться на себя";
  const [field] = await db.select().from(entityFieldsTable).where(and(
    eq(entityFieldsTable.entityId, entityId), eq(entityFieldsTable.fieldKey, config.relationFieldKey),
    eq(entityFieldsTable.isActive, true),
  ));
  if (!field || field.fieldType !== "relation" || field.relationConfigJson?.selectionMode === "multiple") return "Выберите активное поле одиночной связи";
  const [relation] = await db.select().from(relationsTable).where(eq(relationsTable.id, field.relationConfigJson?.relationId ?? 0));
  if (!relation || relation.sourceEntityId !== entityId || !["one_to_one", "many_to_one"].includes(relation.relationType)) return "Связь должна вести к одной записи";
  const [source] = await db.select().from(entityFieldsTable).where(and(
    eq(entityFieldsTable.entityId, relation.targetEntityId), eq(entityFieldsTable.fieldKey, config.sourceFieldKey),
    eq(entityFieldsTable.isActive, true),
  ));
  if (!source || !compatibleCopyTypes(destinationType, source.fieldType)) return "Тип поля-источника несовместим с сохраняемым полем";
  return null;
}

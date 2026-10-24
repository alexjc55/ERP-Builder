import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, documentPoliciesTable as policies, entityFieldsTable, entitiesTable, entityRecordsTable } from "@workspace/db";
import { UpdateDocumentPolicyBody } from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { requireAdmin } from "../middlewares/permissions";

const router = Router();
// Superseded by field configuration and the global ERP VAT default.
router.put("/entities/:entityId/document-policy", requireAuth, requireAdmin("entities"), (_req, res) => {
  res.status(410).json({ error: "Configure numbering on the field and VAT in ERP settings" });
});
const empty = (entityId: number) => ({
  entityId, revision: 0, numberFieldId: null, vatFieldId: null,
  prefix: "", nextNumber: 1, defaultVatRate: 18,
});
const dto = (row: typeof policies.$inferSelect) => ({ ...row, defaultVatRate: Number(row.defaultVatRate) });

// Read-only metadata; does not expose records, next-number reservations or hidden values.
router.get("/entities/:entityId/document-policy", requireAuth, async (req, res) => {
  const entityId = Number(req.params.entityId);
  if (!Number.isSafeInteger(entityId) || entityId < 1) { res.status(400).json({ error: "Invalid entity" }); return; }
  const [row] = await db.select().from(policies).where(eq(policies.entityId, entityId));
  res.json(row ? dto(row) : empty(entityId));
});
router.put("/entities/:entityId/document-policy", requireAuth, requireAdmin("entities"), async (req, res) => {
  const entityId = Number(req.params.entityId);
  const body = UpdateDocumentPolicyBody.safeParse(req.body);
  if (!body.success || !Number.isSafeInteger(entityId) || entityId < 1) {
    res.status(400).json({ error: "Invalid document policy" }); return;
  }
  const input = body.data;
  try {
    const result = await db.transaction(async tx => {
      const [entity] = await tx.select().from(entitiesTable).where(eq(entitiesTable.id, entityId)).for("update");
      if (!entity) throw new PolicyError(404, "Entity not found");
      const [current] = await tx.select().from(policies).where(eq(policies.entityId, entityId)).for("update");
      if ((current?.revision ?? 0) !== input.revision) throw new PolicyError(409, "Settings changed; reload before saving");
      const fields = await tx.select().from(entityFieldsTable).where(eq(entityFieldsTable.entityId, entityId)).for("update");
      const numberField = fields.find(f => f.id === input.numberFieldId);
      const vatField = fields.find(f => f.id === input.vatFieldId);
      if (input.numberFieldId != null && (!numberField?.isActive || numberField.fieldType !== "text" || numberField.isRequired))
        throw new PolicyError(422, "Number field must be active, text and not required");
      if (input.vatFieldId != null && (!vatField?.isActive || vatField.fieldType !== "number" || vatField.isRequired))
        throw new PolicyError(422, "VAT field must be active, numeric and not required");
      if (Math.round(input.defaultVatRate * 100) !== input.defaultVatRate * 100 && Math.abs(Math.round(input.defaultVatRate * 100) - input.defaultVatRate * 100) > 1e-7)
        throw new PolicyError(422, "VAT supports up to two decimal places");
      if (current?.numberFieldId && input.numberFieldId === current.numberFieldId &&
          current.prefix === input.prefix && input.nextNumber < current.nextNumber)
        throw new PolicyError(409, "Next number cannot move backwards");
      if (numberField) {
        const candidate = input.prefix + input.nextNumber;
        const [duplicate] = await tx.select({ id: entityRecordsTable.id }).from(entityRecordsTable)
          .where(and(eq(entityRecordsTable.entityId, entityId),
            sql`lower(btrim(${entityRecordsTable.valuesJson}->>${numberField.fieldKey})) = lower(btrim(${candidate}))`)).limit(1);
        if (duplicate) throw new PolicyError(409, "This number already exists");
      }
      const value = { ...input, entityId, revision: input.revision + 1, defaultVatRate: input.defaultVatRate.toFixed(2) };
      const [saved] = await tx.insert(policies).values(value).onConflictDoUpdate({
        target: policies.entityId, set: value,
      }).returning();
      // Leave defaults empty: DB snapshots VAT, never a stale frontend default.
      for (const field of [numberField, vatField]) if (field) await tx.update(entityFieldsTable)
        .set({ defaultValue: null }).where(eq(entityFieldsTable.id, field.id));
      return saved!;
    });
    res.json(dto(result));
  } catch (error) {
    if (error instanceof PolicyError) { res.status(error.status).json({ error: error.message }); return; }
    throw error;
  }
});
class PolicyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export default router;

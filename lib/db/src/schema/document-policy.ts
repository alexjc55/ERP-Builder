import { pgTable, integer, text, numeric } from "drizzle-orm/pg-core";
import { entitiesTable } from "./entities";
import { entityFieldsTable } from "./fields";

/** Opt-in defaults only; persisted record values are the authoritative history. */
export const documentPoliciesTable = pgTable("document_policies", {
  entityId: integer("entity_id").primaryKey().references(() => entitiesTable.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull().default(1),
  numberFieldId: integer("number_field_id").references(() => entityFieldsTable.id, { onDelete: "restrict" }),
  vatFieldId: integer("vat_field_id").references(() => entityFieldsTable.id, { onDelete: "restrict" }),
  prefix: text("prefix").notNull().default(""),
  nextNumber: integer("next_number").notNull().default(1),
  defaultVatRate: numeric("default_vat_rate", { precision: 5, scale: 2 }).notNull().default("18"),
});

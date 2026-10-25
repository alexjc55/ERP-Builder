import { pgTable, integer, serial, jsonb, text, numeric, timestamp, unique } from "drizzle-orm/pg-core";
import { entitiesTable } from "./entities";
import { entityRecordsTable } from "./records";
import { usersTable } from "./users";

export const transferPoliciesTable = pgTable("transfer_policies", {
  entityId: integer("entity_id").primaryKey().references(() => entitiesTable.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull().default(1),
  automationId: integer("automation_id"),
  config: jsonb("config").notNull(),
});
export const recordTransfersTable = pgTable("record_transfers", {
  id: serial("id").primaryKey(),
  requestKey: text("request_key").notNull().unique(),
  documentSelections: jsonb("document_selections").$type<Record<string, number>>().notNull().default({}),
  fileSelections: jsonb("file_selections").$type<Record<string, string>>().notNull().default({}),
  sourceRecordId: integer("source_record_id").notNull().references(() => entityRecordsTable.id, { onDelete: "restrict" }),
  targetRecordId: integer("target_record_id").notNull().references(() => entityRecordsTable.id, { onDelete: "restrict" }),
  intermediateRecordId: integer("intermediate_record_id").references(() => entityRecordsTable.id, { onDelete: "restrict" }),
  actorId: integer("actor_id").references(() => usersTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const transferAllocationsTable = pgTable("transfer_allocations", {
  id: serial("id").primaryKey(),
  transferId: integer("transfer_id").notNull().references(() => recordTransfersTable.id, { onDelete: "restrict" }),
  sourceLineId: integer("source_line_id").notNull().references(() => entityRecordsTable.id, { onDelete: "restrict" }),
  targetLineId: integer("target_line_id").notNull().references(() => entityRecordsTable.id, { onDelete: "restrict" }),
  quantityFieldKey: text("quantity_field_key").notNull(),
  quantity: numeric("quantity", { precision: 20, scale: 6 }).notNull(),
}, t => [unique("transfer_source_line_once").on(t.transferId, t.sourceLineId)]);

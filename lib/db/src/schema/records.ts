import { pgTable, serial, jsonb, integer, timestamp, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { entitiesTable } from "./entities";
import { entityStatusesTable } from "./statuses";

export const entityRecordsTable = pgTable("entity_records", {
  id: serial("id").primaryKey(),
  entityId: integer("entity_id")
    .notNull()
    .references(() => entitiesTable.id, { onDelete: "cascade" }),
  valuesJson: jsonb("values_json").notNull().default({}),
  labels: jsonb("labels").$type<string[]>().notNull().default([]),
  statusId: integer("status_id").references(() => entityStatusesTable.id, { onDelete: "set null" }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  statusChangedAt: timestamp("status_changed_at", { withTimezone: true }),
  // Server-internal: a manual unarchive sets this so the auto-archive sweep skips
  // the record until its status changes again (otherwise a delay=0 trigger status
  // would immediately re-archive it). Not exposed via the API.
  archiveExempt: boolean("archive_exempt").notNull().default(false),
  // Kept as a PostgreSQL integer deliberately: clients use JSON numbers and
  // JavaScript cannot safely represent arbitrary bigint values.
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertEntityRecordSchema = createInsertSchema(entityRecordsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertEntityRecord = z.infer<typeof insertEntityRecordSchema>;
export type EntityRecord = typeof entityRecordsTable.$inferSelect;

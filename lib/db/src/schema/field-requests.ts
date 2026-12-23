import { integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
export const fieldRequestsTable = pgTable(
  "field_change_requests",
  {
    id: serial("id").primaryKey(),
    recordId: integer("record_id").notNull(),
    fieldId: integer("field_id").notNull(),
    requesterId: integer("requester_id").notNull(),
    decisions: jsonb("decisions").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    reason: text("reason").notNull().default(""),
    state: text("state").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    reviewerId: integer("reviewer_id"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
  },
  (t) => [
    uniqueIndex("field_requests_pending")
      .on(t.recordId, t.fieldId)
      .where(sql`${t.state} = 'pending'`),
  ],
);
export const insertFieldRequestSchema = createInsertSchema(fieldRequestsTable).omit({ id: true, createdAt: true });
export type FieldRequest = typeof fieldRequestsTable.$inferSelect;

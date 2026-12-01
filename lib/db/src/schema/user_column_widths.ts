import { pgTable, integer, text, jsonb, timestamp, primaryKey } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * Per-user table column widths (a personal display preference, not a security
 * boundary). One row per user and table scope, e.g. `records:12:34` for the
 * records table of entity 12 on page 34. `widthsJson` maps a column key to a
 * pixel width. Rows disappear with the user (cascade).
 */
export const userColumnWidthsTable = pgTable(
  "user_column_widths",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    scopeKey: text("scope_key").notNull(),
    widthsJson: jsonb("widths_json").$type<Record<string, number>>().notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.scopeKey] })],
);

export type UserColumnWidths = typeof userColumnWidthsTable.$inferSelect;

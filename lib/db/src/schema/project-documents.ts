import { pgTable, serial, integer, text, jsonb, timestamp, boolean } from "drizzle-orm/pg-core";
import { entitiesTable } from "./entities";
import { entityRecordsTable } from "./records";

export const projectDocumentPoliciesTable = pgTable("project_document_policies", {
  entityId: integer("entity_id").primaryKey().references(() => entitiesTable.id),
  projectEntityId: integer("project_entity_id").notNull().references(() => entitiesTable.id),
  projectRelationFieldKey: text("project_relation_field_key"),
});
export const projectDocumentsTable = pgTable("project_documents", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => entityRecordsTable.id),
  ownerId: integer("owner_id").references(() => entityRecordsTable.id),
  title: text("title").notNull(),
  type: text("type").notNull(),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  version: integer("version").notNull().default(1),
  currentRevisionId: integer("current_revision_id"),
  archived: boolean("archived").notNull().default(false),
});
export const projectDocumentRevisionsTable = pgTable("project_document_revisions", {
  id: serial("id").primaryKey(),
  documentId: integer("document_id").notNull().references(() => projectDocumentsTable.id),
  file: jsonb("file").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

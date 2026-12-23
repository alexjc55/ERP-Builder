import { pgTable, serial, jsonb, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/** Row-visibility scope for a role's records on an entity. */
export type RecordScope = "all" | "own" | "filter";

/**
 * One value-filter condition for the "filter" row scope: the row is visible
 * when the record's value for `fieldKey` (text form, `values_json ->> key`)
 * is one of `values`. Several conditions in `scopeFilters` are OR'd (a row
 * matching ANY condition is visible) — mirroring how several owner fields
 * behave under the "own" scope.
 */
export interface ScopeFilter {
  fieldKey: string;
  values: string[];
  /**
   * When set, `fieldKey` names a PAGE-LOCAL field of this mirror page (its
   * value lives in page_record_values keyed by (pageId, recordId)), not an
   * entity field. Configured on mirror-page scope overrides; an unknown page
   * field simply never matches (deny-safe, like unknown entity keys).
   */
  pageId?: number;
}

/** Per-entity record CRUD rights (keyed by entityId in RolePermissions.records). */
export interface RecordPermission {
  view: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
  /**
   * Row scope: "all" (default) sees every row; "own" restricts to rows the
   * current user owns — i.e. where any of `scopeFieldKeys` (user-type fields)
   * equals the requester's id. Missing = "all" for backward compatibility.
   */
  scope?: RecordScope;
  /** User-type field keys that designate ownership when scope === "own". */
  scopeFieldKeys?: string[];
  /**
   * Value conditions restricting visible rows when scope === "filter" (hard
   * server boundary, enforced on reads AND single-record writes exactly like
   * "own"). Empty/missing with scope "filter" means NO rows (deny, never
   * fail-open). superAdmin bypasses.
   */
  scopeFilters?: ScopeFilter[];
  /**
   * Per-entity status visibility for this role (records UI). Both arrays are
   * SPARSE — they list only the exceptions, so any status not listed (including
   * statuses added later) defaults to fully visible. superAdmin ignores both.
   */
  /** Status ids hidden from the status picker/quick-filter: the role can neither filter by nor switch a record to them. */
  hiddenStatusIds?: number[];
  /** Status ids whose ROWS are excluded from list/query results for this role (hard boundary — also removes them from filters). */
  hiddenRowStatusIds?: number[];
  /**
   * Global tag ids resolved to concrete statuses before role union. Sparse just
   * like hiddenStatusIds; persisted configuration remains tag-id based so tag
   * membership changes take effect immediately without copying records.
   */
  hiddenStatusTagIds?: number[];
  /** Tag-based counterpart of hiddenRowStatusIds (the hard row-read boundary). */
  hiddenRowStatusTagIds?: number[];
  /**
   * Cosmetic per-role hide of the whole "Status" column in the records table.
   * SPARSE — only stored when true. superAdmin bypasses (always sees columns).
   */
  hideStatusColumn?: boolean;
  /**
   * Cosmetic per-role hide of the whole "Actions" column (edit/history/archive/
   * delete) in the records table. SPARSE. superAdmin bypasses.
   */
  hideActionsColumn?: boolean;
}

/** Admin-builder capability areas. */
export interface RoleAdminCaps {
  cardTemplates?: boolean;
  pages: boolean;
  entities: boolean;
  roles: boolean;
  users: boolean;
  translations: boolean;
  /** View the system event stream (Event System). */
  events: boolean;
  /** Manage the module registry (Modules Architecture). */
  modules: boolean;
  /** Manage per-entity automations (Automations Engine). */
  automations: boolean;
  /** Manage per-entity custom filters (Кастомные фильтры). */
  customFilters: boolean;
  /** Manage the global column-groups registry (Column Groups). */
  columnGroups: boolean;
  /** Manage the Google Drive connection used by file fields. */
  googleDrive: boolean;
  /** Manage platform branding / general settings (app name, subtitle, logo). */
  settings: boolean;
  /** Import entity records from an uploaded file (XLSX/CSV). */
  dataImport: boolean;
  /** Manage universal inbound webhook integrations. */
  fieldRequests?: boolean;
  inboundIntegrations?: boolean;
  /** Manage and execute entity-bound document templates. */
  documentGeneration?: boolean;
  /** Manage the global reusable status tags registry. Absent on older roles = denied. */
  tags?: boolean;
}

/**
 * Permission-map key for a mirror page's record-rights override.
 *
 * `RolePermissions.records` is keyed primarily by stringified entityId, but a
 * mirror page can carry its OWN record CRUD override under `mirror:<pageId>`.
 * When present it replaces the source entity's CRUD rights for record actions
 * taken through that mirror page (create/update/delete/view); when absent the
 * mirror page inherits the entity's rights (backward compatible). Only the four
 * CRUD booleans are meaningful for a mirror override — row scope (all/own) is
 * always resolved from the source entity, never overridden per page.
 */
export const mirrorPermKey = (pageId: number): string => `mirror:${pageId}`;

/** Structured RBAC permission spec stored on each role. */
export interface RolePermissions {
  /** Bypasses all checks (the seeded admin role). */
  superAdmin: boolean;
  /** Capability to manage each admin builder. */
  admin: RoleAdminCaps;
  /** Page ids visible in the sidebar / accessible (content pages). */
  pageIds: number[];
  /**
   * Record CRUD rights. Keyed by stringified entityId for entity-level rights,
   * and optionally by `mirror:<pageId>` (see {@link mirrorPermKey}) for a
   * per-mirror-page override.
   */
  records: Record<string, RecordPermission>;
  submitFieldRequests?: boolean;
  /**
   * Access to the built-in home dashboard (Панель управления, route "/").
   * SPARSE: absent = allowed (backward compatible). Display/navigation-only —
   * data on the dashboard is still bounded by records RBAC. superAdmin bypasses.
   */
  dashboard?: boolean;
  /**
   * Start page for this role: the page the user lands on when opening the app
   * (route "/"). Null/absent = the dashboard. Only meaningful when the role can
   * access that page (pageIds); merged most-permissively primary-role-first.
   */
  homePageId?: number | null;
  /**
   * Runtime-only (never persisted): per-role permission specs keyed by role id,
   * attached when a user's roles are merged. Lets field-access resolution derive
   * each role's OWN inherited level instead of the merged one, so a role that
   * grants nothing on an entity cannot widen field access for the union.
   */
  perRole?: Record<string, RolePermissions>;
}

/** Default permissions for new/existing roles: no access until granted. */
export const NO_ACCESS_PERMS: RolePermissions = {
  superAdmin: false,
  admin: { pages: false, entities: false, roles: false, users: false, translations: false, events: false, modules: false, automations: false, customFilters: false, columnGroups: false, googleDrive: false, settings: false, dataImport: false, fieldRequests: false, inboundIntegrations: false, documentGeneration: false, tags: false, cardTemplates: false },
  pageIds: [],
  records: {},
};

export const rolesTable = pgTable("roles", {
  id: serial("id").primaryKey(),
  nameJson: jsonb("name_json").notNull().default({}),
  descriptionJson: jsonb("description_json").default({}),
  permissionsJson: jsonb("permissions_json").$type<RolePermissions>().notNull().default(NO_ACCESS_PERMS),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertRoleSchema = createInsertSchema(rolesTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertRole = z.infer<typeof insertRoleSchema>;
export type Role = typeof rolesTable.$inferSelect;

import { pgTable, serial, jsonb, text, integer, boolean, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { textDirectionEnum } from "./app_settings";

export const pagesTable = pgTable("pages", {
  id: serial("id").primaryKey(),
  nameJson: jsonb("name_json").notNull().default({}),
  descriptionJson: jsonb("description_json").default({}),
  // Data-text presentation only; null inherits the application setting.
  textDirection: textDirectionEnum("text_direction"),
  icon: text("icon").notNull().default("file"),
  path: text("path"),
  parentPageId: integer("parent_page_id"),
  menuDefaultExpanded: boolean("menu_default_expanded").notNull().default(true),
  // Navigation only: the page stays active and keeps granting access to its
  // records (cards, links, transfers); it is just not listed in the sidebar.
  hideInMenu: boolean("hide_in_menu").notNull().default(false),
  // Server-owned identity: never exposed as a writable page setting.
  isSystem: boolean("is_system").notNull().default(false),
  // Mirror page: when set, this page displays the live records of an existing
  // entity (a second, read-through window onto another entity's data). Stored as
  // a plain integer (not a hard FK) to avoid a circular pages<->entities import;
  // existence is validated in the API and the renderer tolerates a dangling id.
  mirrorEntityId: integer("mirror_entity_id"),
  // Optional display projection: the subset of the mirrored entity's field keys
  // to show. Null/empty means "all visible fields". This is a display-level
  // projection only — real security (row scope, field hiding) is enforced by RBAC
  // on the mirrored entity.
  mirrorFieldKeysJson: jsonb("mirror_field_keys_json").$type<string[]>(),
  statusScopeJson: jsonb("status_scope_json").$type<{
    statusIds: number[];
    includeNoStatus: boolean;
    allowAllChanges: boolean;
  }>(),
  // Optional per-mirror-page DISPLAY label override for mirrored source-entity
  // fields, keyed by fieldKey → multilingual {ru,en,he}. Lets a mirror page show
  // a different column/field label (e.g. "Цена для производителя" → "Цена")
  // WITHOUT touching the source field. Display-only — never a security boundary;
  // field identity and hiding stay keyed off fieldKey + RBAC on the source entity.
  mirrorFieldLabelsJson: jsonb("mirror_field_labels_json").$type<Record<string, { ru?: string; en?: string; he?: string }>>(),
  // Optional per-mirror-page UNIFIED COLUMN ORDER across both the mirrored
  // entity's columns and the page's own page-local columns. Stored as an ordered
  // array of tokens: "e:<fieldKey>" for a source-entity field, "p:<fieldKey>" for
  // a page-local field. Lets a mirror page interleave page-local columns between
  // entity columns and keep an order independent of the source entity's field
  // sortOrder. Null/empty means "default order" (entity columns by sortOrder,
  // then page columns). Display-only — never a security boundary. Columns not
  // listed fall back to the default order, appended after the listed ones.
  mirrorColumnOrderJson: jsonb("mirror_column_order_json").$type<string[]>(),
  // Per-page column-group OVERRIDE map for entity (source) columns, keyed by the
  // unified token "e:<fieldKey>" → column_groups.id. Only meaningful on a mirror
  // page: it lets the mirror assign a DIFFERENT group than the source field's
  // base `columnGroupId` (inheritance). A key present overrides; value 0 means
  // "force no group"; absent means "inherit the field's base group". Page-local
  // columns are never stored here (their base on page_fields is authoritative).
  columnGroupsJson: jsonb("column_groups_json").$type<Record<string, number>>(),
  // Per-page PIN (sticky column) OVERRIDE map for entity (source) columns, keyed
  // by the unified token "e:<fieldKey>" → boolean. Only meaningful on a mirror
  // page: it lets the mirror pin/unpin a column INDEPENDENTLY of the source
  // field's base `isPinned` (e.g. pinned on the mirror but not on the entity
  // page). A key present overrides; absent means "inherit the field's base
  // isPinned". Page-local columns are never stored here (their base on
  // page_fields is authoritative and already per-page editable). Display-only.
  mirrorPinnedJson: jsonb("mirror_pinned_json").$type<Record<string, boolean>>(),
  // Dashboard page: when true, this page renders admin-defined dashboard widgets
  // instead of entity records. Mutually exclusive with a bound entity and with
  // mirrorEntityId (enforced in the API and the pages editor). The renderer reads
  // this flag to pick the dashboard view over the records view.
  isDashboard: boolean("is_dashboard").notNull().default(false),
  // Pivot page: when true, this page renders a single full-page pivot
  // (Сводная таблица) cross-tab instead of records/widgets. Mutually exclusive
  // with a bound entity, mirrorEntityId and isDashboard (enforced in the API and
  // the pages editor). Totals are ADMIN-AUTHORITATIVE (real aggregates over all
  // records, identical for everyone with page access), so role gating is the
  // existing per-role page access — no per-page role list here.
  isPivot: boolean("is_pivot").notNull().default(false),
  // The entity this pivot page reports on. A plain integer (not a hard FK) to
  // avoid a circular pages<->entities import; existence validated in the API and
  // the renderer/compute tolerates a dangling id (degrades to empty).
  pivotEntityId: integer("pivot_entity_id"),
  // Pivot page configuration. `source` selects where the PivotConfig comes from:
  //  - "entity": use the entity's defaultPivotJson at compute time,
  //  - "view":   use the referenced pivot view's configJson.pivot (viewId),
  //  - "custom": use the inline `pivot` PivotConfig stored here.
  // `filters`/`filterConjunction`/`statusIds`/`search` pre-filter which records
  // feed the aggregation (applied admin-authoritatively over all active fields).
  pivotConfigJson: jsonb("pivot_config_json").$type<{
    source: "entity" | "view" | "custom";
    viewId?: number | null;
    pivot?: unknown;
    filters?: unknown[];
    filterConjunction?: "and" | "or";
    statusIds?: number[];
    search?: string | null;
  }>(),
  // Mirror-page GROUPING: when set (only meaningful on a mirror page), the
  // records table renders grouped by this source-entity field key. Supports
  // scalar fields (grouped by the stored value) and relation fields (grouped by
  // the linked record via record_links). Group rows are read-only aggregates
  // (count + per-column sums for fields flagged showColumnTotal), computed
  // server-side over the full filtered set — same raw-values invariant as
  // numericTotals. Display/aggregation-level only — never a security boundary.
  groupByFieldKey: text("group_by_field_key"),
  // Default accordion state for a grouped mirror page: false = all groups
  // collapsed on open (historical behaviour), true = start with every group
  // expanded (expand-all). Display-only; each viewer can still toggle in the UI.
  groupDefaultExpanded: boolean("group_default_expanded").notNull().default(false),
  // Default collapsed state of the analytics widgets block shown above a page's
  // records table. Admin-configurable; each viewer's own toggle is remembered
  // client-side (localStorage) and falls back to this default.
  widgetsCollapsedDefault: boolean("widgets_collapsed_default").notNull().default(false),
  // Default collapsed state of the quick-filter bar (status/field dropdowns)
  // shown above the page's records table. Admin-configurable in setup mode;
  // each viewer's own toggle is remembered client-side (localStorage) and
  // falls back to this default. Mirrors widgetsCollapsedDefault.
  filtersCollapsedDefault: boolean("filters_collapsed_default").notNull().default(false),
  // Hide the "Status" column on THIS page's records table for EVERYONE,
  // including admins/superAdmin. Display-only (like the per-role
  // hideStatusColumn permission, but page-scoped and role-independent): the
  // server never strips statuses from API responses because of this flag.
  hideStatusColumn: boolean("hide_status_column").notNull().default(false),
  // Per-page SOFT default filter that pre-fills the records filter bar on open.
  // Unlike a view's/entity's hard defaultFilterJson (a security boundary that
  // rows can never escape), this only seeds the user-adjustable AD-HOC quick
  // filters (field dropdowns + status quick-filter): the viewer can change or
  // clear it to reveal rows it hid, but it can NEVER reveal rows the view's hard
  // filter hides (it AND-combines on top of the base boundary). Stored per-page
  // so a main entity page and a mirror page onto the same entity keep separate
  // defaults. Null = no default. Authored from the records page setup mode
  // (gated by the "pages" admin cap).
  defaultQuickFilterJson: jsonb("default_quick_filter_json").$type<{
    fieldFilters?: Record<string, string[]>;
    statusIds?: number[];
    /** SOFT default filter on PAGE-LOCAL fields (mirror pages), keyed by page-field fieldKey. */
    pageFieldFilters?: Record<string, string[]>;
    /** SOFT exclusions on entity select fields ("hide rows with these values until 'show hidden'"). */
    excludeFieldFilters?: Record<string, string[]>;
    /** Entity value-backed fields whose empty/unset rows are hidden until "show hidden". */
    excludeEmptyFieldKeys?: string[];
    excludeStatusIds?: number[];
    /** SOFT exclusions on PAGE-LOCAL select fields, keyed by page-field fieldKey. */
    excludePageFieldFilters?: Record<string, string[]>;
    /** PAGE-LOCAL value-backed fields whose empty/unset rows are hidden until "show hidden". */
    excludeEmptyPageFieldKeys?: string[];
  }>(),
  // Per-page default sort (display-only). Overrides the entity/view default
  // sort for THIS page's records table, independently of the entity's views
  // config. Null/empty = inherit the view/entity default. The viewer's own
  // header-click sort always wins over this.
  defaultSortJson: jsonb("default_sort_json").$type<{ field: string; direction?: "asc" | "desc" }[]>(),
  // Per-page rows-per-page override for the records table (50/100/200/300/500).
  // NULL = inherit the view's pageSize / entity defaultPageSize / 50.
  defaultPageSize: integer("default_page_size"),
  // Forbid creating new records FROM THIS PAGE for everyone (role-independent,
  // like hideStatusColumn). Enforced server-side on the create endpoint when the
  // request carries this pageId; other pages of the same entity are unaffected.
  disableCreate: boolean("disable_create").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertPageSchema = createInsertSchema(pagesTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertPage = z.infer<typeof insertPageSchema>;
export type Page = typeof pagesTable.$inferSelect;

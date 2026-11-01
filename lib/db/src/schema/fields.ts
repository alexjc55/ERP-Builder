import { pgTable, serial, jsonb, text, integer, boolean, timestamp, unique } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { textDirectionEnum } from "./app_settings";
import { entitiesTable } from "./entities";

/** Per-field access level for a role. Unset role inherits the role's record perms. */
export type FieldAccess = "hidden" | "view" | "edit";

/** Field-level permission map: stringified roleId -> access level. */
export type FieldPermissions = Record<string, FieldAccess>;

/** A source a `file`-type field value may come from. */
export type FileSource = "server" | "gdrive" | "link";

/**
 * Per-field configuration for a `file`-type field. `allowedSources` lists which
 * fill-time sources are offered/accepted. Empty/unset means the legacy default
 * (server upload only). `driveFolderId` is the Google Drive folder id (one of
 * the managed folders) that `gdrive` uploads for this field land in; unset means
 * the connection's default folder. `localFolderId` is the managed LOCAL folder
 * (`local_folders.id`) that `server` uploads for this field land in; unset means
 * the default local folder.
 */
export type FileFieldConfig = {
  documentTypes?: (Omit<FileFieldConfig, "documentTypes"> & { id: string; name: string })[];
  allowedSources?: FileSource[];
  driveFolderId?: string;
  localFolderId?: number;
  /**
   * Per-FIELD Drive file-name template (sections, same shape as the folder's
   * google_drive_folders.nameTemplateJson). When non-empty it takes priority
   * over the target folder's template; empty/unset falls back to the folder.
   */
  nameTemplateJson?: import("./google_drive").DriveNameSection[];
};

/**
 * Per-field configuration for a `user`-type field. `allowedRoleIds` restricts the
 * selectable users to those roles. Empty/unset means any user may be selected.
 */
export type UserFieldConfig = { allowedRoleIds?: number[]; allowCreate?: boolean };

/** Comparison used by a conditional-formatting rule. */
export type FormatOperator =
  | "equals"
  | "notEquals"
  | "contains"
  | "notContains"
  | "empty"
  | "notEmpty"
  | "gt"
  | "lt"
  | "gte"
  | "lte"
  | "between";

/**
 * One conditional-formatting rule. When the cell value matches `operator`/`value`
 * the cell is painted `cellColor` and/or the whole row `rowColor`, and the cell
 * text is painted `textColor` (all hex strings). Rules are evaluated in order;
 * the first match wins per field. Cell colors take precedence over row colors on
 * the same cell.
 */
export type FieldFormatRule = {
  operator: FormatOperator;
  value?: string;
  /** Upper bound for the `between` operator (inclusive). Ignored otherwise. */
  value2?: string;
  cellColor?: string;
  rowColor?: string;
  textColor?: string;
};

/**
 * One source a field can inherit conditional formatting from. Used by fields
 * whose value is COPIED from elsewhere by automations (e.g. an order's
 * "Общий статус" filled from an изделие's status fields): at read time the
 * inherited rules are resolved server-side and appended after the field's own
 * formatRulesJson, so the copied value is painted exactly like the source.
 * - kind "field": the source entity field's formatRulesJson is inherited.
 * - kind "status": each of the source entity's record statuses becomes an
 *   `equals` rule (matching any of its ru/en/he labels) painted with the
 *   status color.
 * - kind "pageField": a page-local (mirror page) field's formatRulesJson is
 *   inherited — for values copied from page fields like «Статус монтажа».
 */
export type FormatInheritSource =
  | { kind: "field"; entityId: number; fieldKey: string }
  | { kind: "status"; entityId: number }
  | { kind: "pageField"; pageId: number; fieldKey: string };

/** Comparison used by a cross-field validation (fill) rule. */
export type ValidationOperator =
  | "empty"
  | "notEmpty"
  | "equals"
  | "notEquals"
  | "gt"
  | "lt"
  | "gte"
  | "lte"
  | "between";

/**
 * One cross-field validation ("fill") rule. Distinct from conditional
 * formatting (which is purely cosmetic): this is a HARD constraint on saving.
 * Saving THIS field with a value — any non-empty value, or one of
 * `applyToValues` when that list is non-empty — is allowed only when the field
 * named `conditionFieldKey` (same entity) satisfies `operator`/`value`
 * (`value2` is the upper bound for `between`). Otherwise the record
 * create/update is rejected server-side with an auto-generated message. Rules
 * are evaluated against the FINAL merged record values.
 */
export type FieldValidationRule = {
  applyToValues?: string[];
  conditionFieldKey: string;
  operator: ValidationOperator;
  value?: string;
  value2?: string;
};

/** A field reference whose storage scope is always explicit. */
export type FormulaFieldReference =
  | { scope: "entity"; fieldKey: string }
  | { scope: "page"; pageId: number; fieldKey: string };

/** A named formula input read from a page-local value of the current record. */
export type FormulaPageReferenceSource = {
  kind: "pageLocal";
  /** Opaque expression key (without braces), e.g. `page:12.margin`. */
  key: string;
  pageId: number;
  fieldKey: string;
};

/** How an external aggregate finds records related to the current record. */
export type FormulaExternalJoin =
  | {
      kind: "relation";
      relationId: number;
      /** Which relation endpoint contains the record being evaluated. */
      baseSide: "source" | "target";
    }
  | {
      kind: "equality";
      /** All comparisons are ANDed; null values never match. */
      on: Array<{ base: FormulaFieldReference; target: FormulaFieldReference }>;
    };

export type FormulaExternalAggregate = "sum" | "average" | "min" | "max" | "count" | "uniqueJoin";

/** A named formula input aggregated from records of another entity. */
export type FormulaExternalAggregateSource = {
  kind: "aggregate";
  key: string;
  targetEntityId: number;
  /** Qualifies target page references; never inferred from the current page. */
  targetPageId?: number;
  /** Optional only for count, which counts matching records without reading a value. */
  value?: FormulaFieldReference;
  join: FormulaExternalJoin;
  aggregate: FormulaExternalAggregate;
  /** Stable target-record-id ordered cap applied after permissions. */
  limit?: number;
  /** Used only by uniqueJoin. */
  separator?: string;
};

export type FormulaFieldSource =
  | FormulaPageReferenceSource
  | FormulaExternalAggregateSource;

/**
 * Display and formula configuration stored in `formulaConfigJson` for `number`
 * and `function` fields. Expressions may reference same-record fields with flat
 * tokens (`{field_key}`) and structured sources with opaque qualified tokens.
 */
export type FormulaFieldConfig = {
  totalMode?: "sum" | "average" | "formula";
  expression?: string;
  decimals?: number | null;
  displayAffix?: string | null;
  displayAffixPosition?: "before" | "after" | null;
  sources?: FormulaFieldSource[];
  /**
   * When enabled, the formula result is emitted only on the deterministic first
   * record for each tuple of qualified field values.
   */
  groupResult?: {
    enabled: boolean;
    fields: FormulaFieldReference[];
  };
};

/**
 * Per-field configuration for a `percent`-type field. The value is stored as a
 * plain number (30 = 30%) so it can be used in formulas and averaged. `mode`
 * chooses the input: `list` = pick from numeric preset options (stored in
 * `optionsJson`, values are numeric strings), `value` = free numeric entry (like
 * a number field). `decimals` rounds the displayed value/average. Percent fields
 * always aggregate as the AVERAGE over records that have a value (in mirror-page
 * grouped rows and the records totals row), independent of `showColumnTotal`.
 */
export type PercentFieldConfig = { mode?: "list" | "value" | null; decimals?: number | null };

/**
 * Per-field configuration for a dependent ("cascading") field. When
 * `dependsOnFieldKey` is set, this field's value picker is gated on the parent
 * field: it stays disabled until the parent has a value, and its option list is
 * the distinct existing values of THIS field among records whose parent-chain
 * matches the current row. Used for Variant-A string suggestions (e.g.
 * Client → Project → Order number). Empty/unset means no dependency.
 */
export type DependencyFieldConfig = { dependsOnFieldKey?: string; relatedFilterFieldKey?: string };

/** Stable select value + multilingual label. An optional status binding causes
 * that entity record's system status to follow the selected value. */
export type SelectOption = {
  value: string;
  labelJson: { ru?: string | null; en?: string | null; he?: string | null };
  statusId?: number;
};

/**
 * Per-field configuration for a `relation`-type field. The column surfaces one
 * field (`relatedFieldKey`) of a single linked record, resolved through a
 * qualifying single-link relation (`relationId`). The value is derived from the
 * linked record (never stored in `valuesJson`); assigning/clearing the link
 * writes a row in `record_links`. Shared by entity fields and page fields.
 */
export type RelationFieldConfig = {
  showStatus?: boolean;
  countSuffixJson?: { ru?: string; en?: string; he?: string };
  allowCreate?: boolean;
  selectionMode?: "single" | "multiple";
  relationId?: number | null;
  relatedFieldKey?: string | null;
  writeThrough?: boolean;
  // Lookup-only: project a PAGE-LOCAL field (page_record_values) of the linked
  // record instead of one of its entity fields. Null/absent = project an entity
  // field. Page-source lookups are read-only (never writeThrough).
  relatedPageId?: number | null;
};

export const entityFieldsTable = pgTable(
  "entity_fields",
  {
    id: serial("id").primaryKey(),
    entityId: integer("entity_id")
      .notNull()
      .references(() => entitiesTable.id, { onDelete: "cascade" }),
    fieldKey: text("field_key").notNull(),
    nameJson: jsonb("name_json").notNull().default({}),
    descriptionJson: jsonb("description_json").default({}),
    fieldType: text("field_type").notNull().default("text"),
    isRequired: boolean("is_required").notNull().default(false),
    defaultValue: text("default_value"),
    textFormatJson: jsonb("text_format_json").$type<import("../text-format").TextFormatConfig>().notNull().default({}),
    defaultValueSource: text("default_value_source"),
    copyValueConfigJson: jsonb("copy_value_config_json").$type<{ relationFieldKey: string; sourceFieldKey: string }>(),
    numberingConfigJson: jsonb("numbering_config_json").$type<{ prefix: string; nextNumber: number; minDigits: number }>().notNull().default({ prefix: "", nextNumber: 1, minDigits: 0 }),
    // For date/datetime fields: prefill new records with the current date/time.
    // Applied at record-create time on the client; ignored for other field types.
    defaultToToday: boolean("default_to_today").notNull().default(false),
    optionsJson: jsonb("options_json").notNull().default([]),
    permissionsJson: jsonb("permissions_json").$type<FieldPermissions>().notNull().default({}),
    fileConfigJson: jsonb("file_config_json").$type<FileFieldConfig>().notNull().default({}),
    userConfigJson: jsonb("user_config_json").$type<UserFieldConfig>().notNull().default({}),
    formatRulesJson: jsonb("format_rules_json").$type<FieldFormatRule[]>().notNull().default([]),
    // Sources this field inherits conditional formatting from (resolved at read
    // time, appended after formatRulesJson). Empty [] = no inheritance.
    formatInheritJson: jsonb("format_inherit_json").$type<FormatInheritSource[]>().notNull().default([]),
    // Cross-field validation (fill) rules — hard constraint on record save,
    // distinct from the cosmetic formatRulesJson. Empty [] = no constraints.
    validationRulesJson: jsonb("validation_rules_json").$type<FieldValidationRule[]>().notNull().default([]),
    formulaConfigJson: jsonb("formula_config_json").$type<FormulaFieldConfig>().notNull().default({}),
    percentConfigJson: jsonb("percent_config_json").$type<PercentFieldConfig>().notNull().default({}),
    dependencyConfigJson: jsonb("dependency_config_json").$type<DependencyFieldConfig>().notNull().default({}),
    // Per-field config for a `relation`-type entity field (the relation it binds to
    // and which target field to display). Empty {} for non-relation fields.
    relationConfigJson: jsonb("relation_config_json").$type<RelationFieldConfig>().notNull().default({}),
    // Value must be unique within the entity (case-insensitive). Enforced server-side
    // on record create/update; meaningless for file/function types (rejected at field CRUD).
    isKey: boolean("is_key").notNull().default(false),
    // Value is immutable once a non-empty value has been saved (hard server boundary,
    // no superAdmin exception). Used e.g. to make an order's Project unchangeable.
    lockAfterCreate: boolean("lock_after_create").notNull().default(false),
    isFilterable: boolean("is_filterable").notNull().default(false),
    // Opt-in: this field may be used as a pivot (Сводная таблица) dimension/measure.
    // Restricts what appears in the pivot builder so not every field is exposed.
    pivotEnabled: boolean("pivot_enabled").notNull().default(false),
    showInTable: boolean("show_in_table").notNull().default(true),
    isPinned: boolean("is_pinned").notNull().default(false),
    showColumnTotal: boolean("show_column_total").notNull().default(false),
    // When true, long values in this column wrap onto multiple lines instead of
    // being truncated with an ellipsis. Cosmetic, table-rendering only.
    wrapText: boolean("wrap_text").notNull().default(false),
    // Data-text presentation only; null inherits page/app/locale direction.
    textDirection: textDirectionEnum("text_direction"),
    totalFillColor: text("total_fill_color"),
    totalTextColor: text("total_text_color"),
    // Base column-group membership (points at column_groups.id). Inherited
    // everywhere the field is shown, including mirror pages, where it may be
    // overridden via pages.columnGroupsJson. Plain int (no FK): a removed group
    // simply stops rendering (soft delete, no cascade).
    columnGroupId: integer("column_group_id"),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (t) => [unique("entity_field_key_unique").on(t.entityId, t.fieldKey)],
);

export const insertEntityFieldSchema = createInsertSchema(entityFieldsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertEntityField = z.infer<typeof insertEntityFieldSchema>;
export type EntityField = typeof entityFieldsTable.$inferSelect;

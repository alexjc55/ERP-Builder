import { isDateType, PAGE_CURRENT_DATE } from "@workspace/formula";
import { DateDefaultControl } from "./DateDefaultControl";
import { FormulaTotalModeSelect, type FormulaTotalMode } from "./FormulaTotalModeSelect";
import { useEffect, useMemo, useState } from "react";
import {
  useCreatePageField,
  useUpdatePageField,
  useDeletePageField,
  useListPageFields,
  getListPageFieldsQueryKey,
  useListPages,
  getListPagesQueryKey,
  useListEntities,
  useListEntityStatuses,
  getListEntitiesQueryKey,
  useGetPageRelationOptions,
  getGetPageRelationOptionsQueryKey,
  useListRoles,
  useListUserOptions,
  useListGoogleDriveFolders,
  useListLocalFolders,
  type FileSource,
  type PageField,
  type FieldType,
  type MultilingualText,
  type FieldFormatRule,
  type FormatInheritSource,
  type FieldPermissions,
  type FieldAccess,
  type Role,
  type FormulaFieldConfig,
  useGetPageFieldOptionUsage,
  getGetPageFieldOptionUsageQueryKey,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { NumericDisplayFormatControls } from "@/components/NumericDisplayFormatControls";
import { FileSourcesConfig } from "@/components/FileSourcesConfig";
import { DriveNameTemplateEditor } from "@/components/DriveNameTemplateEditor";
import { DocumentTypesEditor, documentTypesToDrafts, draftsToDocumentTypes, type DocumentTypeDraft } from "@/components/DocumentTypesEditor";
import { type DriveNameSection } from "@/lib/driveNaming";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MultilingualInput } from "@/components/MultilingualInput";
import { TextDirectionSelect, type TextDirectionOverride } from "@/components/TextDirectionSelect";
import { SelectOptionsEditor } from "@/components/SelectOptionsEditor";
import { PercentOptionsEditor } from "@/components/PercentOptionsEditor";
import { normalizeSelectOptions, type SelectOption } from "@/lib/selectOptions";
import { FieldFormatRulesEditor } from "@/components/FieldFormatRulesEditor";
import { FormatInheritEditor } from "@/components/FormatInheritEditor";
import { ColorPickerControl } from "@/components/ColorPickerControl";
import { FormulaEditor, type FormulaFieldRef } from "@/components/FormulaEditor";
import { FormulaSourceBuilder, type FormulaSource, useFormulaSourceRefs } from "@/components/FormulaSourceBuilder";
import { FormulaGroupResultEditor, type GroupResultConfig } from "@/components/FormulaGroupResultEditor";
import { normalizeDecimals } from "@workspace/formula";
import { useToast } from "@/hooks/use-toast";
import { useML, useT } from "@/lib/i18n";
import { FIELD_KEY_RE, slugifyKey, uniqueKey } from "@/lib/keys";
import { Loader2, Trash2 } from "lucide-react";
import { usePagePathLabel } from "@/lib/pagePath";

type MLValue = { ru?: string; en?: string; he?: string };

/** Flatten managed folders into a depth-ordered list for indented display. */
function flattenDriveFolders<T extends { id: number; parentId?: number | null }>(
  folders: T[],
): { folder: T; depth: number }[] {
  const byParent = new Map<number | null, T[]>();
  for (const f of folders) {
    const key = f.parentId ?? null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(f);
  }
  const out: { folder: T; depth: number }[] = [];
  const walk = (parent: number | null, depth: number) => {
    for (const f of byParent.get(parent) ?? []) {
      out.push({ folder: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: "text", label: "Текст" },
  { value: "textarea", label: "Многострочный текст" },
  { value: "number", label: "Число" },
  { value: "percent", label: "Проценты" },
  { value: "boolean", label: "Да / Нет" },
  { value: "date", label: "Дата" },
  { value: "datetime", label: "Дата и время" },
  { value: "select", label: "Список (выбор)" },
  { value: "email", label: "Email" },
  { value: "url", label: "Ссылка (URL)" },
  { value: "phone", label: "Телефон" },
  { value: "file", label: "Файл" },
  { value: "files", label: "Множественные файлы" },
  { value: "function", label: "Формула (вычисляемое)" },
  { value: "relation", label: "Связанное поле" },
  { value: "lookup", label: "Поле подстановки" },
  { value: "page_ref", label: "Поле другой страницы" },
];

// Source-field types a page_ref may display. MUST stay in lockstep with
// PAGE_REF_SOURCE_TYPES in api-server/src/routes/page-fields.ts.
const PAGE_REF_SOURCE_TYPES = new Set<FieldType>([
  "text",
  "textarea",
  "number",
  "percent",
  "boolean",
  "date",
  "datetime",
  "select",
  "email",
  "url",
  "phone",
  "user",
  "function",
]);

const FIELD_ACCESS_OPTIONS: { value: FieldAccess; label: string }[] = [
  { value: "edit", label: "Редактирование" },
  { value: "view", label: "Просмотр" },
  { value: "hidden", label: "Скрыто" },
];

// Page-local field types that can participate in the records filter bar. Limited
// to types whose filter options are deterministic on the client (select options,
// yes/no) or use a date range — so no dependent-values endpoint is needed.
// Value-backed page-local types the records query accepts on its
// pageLocalFilters channel. MUST stay in lockstep with
// PAGE_LOCAL_FILTERABLE_TYPES in api-server/src/routes/records.ts.
const PAGE_FILTERABLE_TYPES = new Set<FieldType>([
  "text",
  "textarea",
  "email",
  "url",
  "phone",
  "select",
  "number",
  "percent",
  "boolean",
  "date",
  "datetime",
  "user",
  "function",
  "relation",
  "lookup",
]);

function extractError(err: unknown): string | undefined {
  if (err && typeof err === "object") {
    const data = (err as { data?: { error?: unknown } }).data;
    if (data && typeof data.error === "string" && data.error.trim()) return data.error;
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg;
  }
  return undefined;
}

/**
 * Create/edit dialog for a page-local field (a column that lives on a mirror
 * page, not on the source entity). Mirrors {@link FieldConfigDialog} but writes
 * to the page-fields endpoints and omits entity-only options.
 */
export function PageFieldConfigDialog({
  open,
  onOpenChange,
  pageId,
  entityId,
  field,
  nextSortOrder,
  sourceFields = [],
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageId: number;
  /** The page's effective entity (drives the relation picker). */
  entityId: number;
  field: PageField | null;
  nextSortOrder: number;
  /** Source-entity fields a page formula may also reference (merged at read time). */
  sourceFields?: FormulaFieldRef[];
  onSaved: () => void;
}) {
  const ml = useML();
  const t = useT();
  const pageLabel = usePagePathLabel();
  const { toast } = useToast();
  const { data: existingFields = [] } = useListPageFields(pageId);
  const { data: relationOptionsData } = useGetPageRelationOptions(pageId, {
    query: { enabled: open, queryKey: getGetPageRelationOptionsQueryKey(pageId) },
  });
  const relationOptions = relationOptionsData?.options ?? [];
  const { data: roles = [] } = useListRoles();
  const { data: userOptions = [] } = useListUserOptions();
  const { data: statuses = [] } = useListEntityStatuses(entityId);

  const [fieldKey, setFieldKey] = useState("");
  const [nameJson, setNameJson] = useState<MLValue>({});
  const [descJson, setDescJson] = useState<MLValue>({});
  const [fieldType, setFieldType] = useState<FieldType>("text");
  const [isRequired, setIsRequired] = useState(false);
  const [isFilterable, setIsFilterable] = useState(false);
  const [defaultToToday, setDefaultToToday] = useState(false);
  const [defaultValue, setDefaultValue] = useState("");
  const [options, setOptions] = useState<SelectOption[]>([]);
  // Record counts per saved option, so deleting a used option is refused right
  // at the trash icon (with an archive offer) instead of failing on save.
  const usageFieldId = field?.id ?? 0;
  const { data: optionUsageData } = useGetPageFieldOptionUsage(usageFieldId, {
    query: {
      queryKey: getGetPageFieldOptionUsageQueryKey(usageFieldId),
      enabled: open && usageFieldId > 0 && field?.fieldType === "select",
      staleTime: 0,
    },
  });
  const optionUsage = useMemo(
    () => (optionUsageData ? new Map(optionUsageData.usage.map((u) => [u.value, u.count])) : undefined),
    [optionUsageData],
  );
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [showInTable, setShowInTable] = useState(true);
  const [isPinned, setIsPinned] = useState(false);
  const [showColumnTotal, setShowColumnTotal] = useState(false);
  const [wrapText, setWrapText] = useState(false);
  const [textDirection, setTextDirection] = useState<TextDirectionOverride>(null);
  const [totalFillColor, setTotalFillColor] = useState("");
  const [totalTextColor, setTotalTextColor] = useState("");
  const [formatRules, setFormatRules] = useState<FieldFormatRule[]>([]);
  const [formatInherit, setFormatInherit] = useState<FormatInheritSource[]>([]);
  const [formula, setFormula] = useState("");
  const [formulaTotalMode, setFormulaTotalMode] = useState<FormulaTotalMode>("sum");
  const [formulaSources, setFormulaSources] = useState<FormulaSource[]>([]);
  const [groupResult, setGroupResult] = useState<GroupResultConfig>({ enabled: false, fields: [] });
  const [formulaDecimals, setFormulaDecimals] = useState("");
  const [displayAffix, setDisplayAffix] = useState("");
  const [displayAffixPosition, setDisplayAffixPosition] = useState<"before" | "after">("after");
  const [percentMode, setPercentMode] = useState<"list" | "value">("value");
  const [percentDecimals, setPercentDecimals] = useState("");
  const [relationId, setRelationId] = useState<number | null>(null);
  const [selectionMode, setSelectionMode] = useState<"single" | "multiple">("single");
  const [showRelationStatus, setShowRelationStatus] = useState(false);
  const [allowRelationCreate, setAllowRelationCreate] = useState(true);
  const [countSuffixJson, setCountSuffixJson] = useState<MLValue>({});
  const [relatedFieldKey, setRelatedFieldKey] = useState("");
  // relation + lookup: when set, the field projects a PAGE-LOCAL field of the
  // linked record instead of one of its entity fields (value read-only; a
  // relation field's link itself stays assignable).
  const [relatedPageId, setRelatedPageId] = useState<number | null>(null);
  // page_ref: another mirror page of the SAME entity + its page-local field.
  const [refSourcePageId, setRefSourcePageId] = useState<number | null>(null);
  const [refSourceFieldKey, setRefSourceFieldKey] = useState("");
  const [permissions, setPermissions] = useState<FieldPermissions>({});
  const [allowFormulaExport, setAllowFormulaExport] = useState(false);
  const [allowedSources, setAllowedSources] = useState<FileSource[]>(["server"]);
  const [driveFolderId, setDriveFolderId] = useState<string>("");
  const [localFolderId, setLocalFolderId] = useState<number | null>(null);
  const [nameTemplate, setNameTemplate] = useState<DriveNameSection[]>([]);
  const [nameTemplateEnabled, setNameTemplateEnabled] = useState(false);
  const [documentTypes, setDocumentTypes] = useState<DocumentTypeDraft[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { data: driveFolders = [] } = useListGoogleDriveFolders();
  const { data: localFolders = [] } = useListLocalFolders();

  useEffect(() => {
    if (!open) return;
    if (field) {
      const n = field.nameJson;
      const d = field.descriptionJson;
      setFieldKey(field.fieldKey);
      setNameJson(typeof n === "object" && n ? { ru: n.ru, en: n.en, he: n.he } : {});
      setDescJson(typeof d === "object" && d ? { ru: d.ru, en: d.en, he: d.he } : {});
      setFieldType(field.fieldType);
      setIsRequired(field.isRequired);
      setIsFilterable(field.isFilterable ?? false);
      const today = isDateType(field.fieldType) && field.defaultValue === PAGE_CURRENT_DATE;
      setDefaultToToday(today);
      setDefaultValue(today ? "" : field.defaultValue ?? "");
      setOptions(normalizeSelectOptions(field.optionsJson));
      setSortOrder(field.sortOrder);
      setIsActive(field.isActive);
      setShowInTable(field.showInTable ?? true);
      setIsPinned(field.isPinned ?? false);
      setShowColumnTotal(field.showColumnTotal ?? false);
      setWrapText(field.wrapText ?? false);
      setTextDirection(field.textDirection ?? null);
      setTotalFillColor(field.totalFillColor ?? "");
      setTotalTextColor(field.totalTextColor ?? "");
      setFormatRules(Array.isArray(field.formatRulesJson) ? field.formatRulesJson : []);
      setFormatInherit(Array.isArray(field.formatInheritJson) ? [...field.formatInheritJson] : []);
      const formulaConfig = field.formulaConfigJson as FormulaFieldConfig | null | undefined;
      setFormula(formulaConfig?.expression ?? "");
      setFormulaTotalMode(formulaConfig?.totalMode ?? "sum");
      setFormulaSources(
        Array.isArray((formulaConfig as (FormulaFieldConfig & { sources?: FormulaSource[] }) | undefined)?.sources)
          ? [...((formulaConfig as FormulaFieldConfig & { sources: FormulaSource[] }).sources)]
          : [],
      );
      setGroupResult(
        formulaConfig?.groupResult ?? { enabled: false, fields: [] },
      );
      setFormulaDecimals(
        formulaConfig?.decimals != null ? String(formulaConfig.decimals) : "",
      );
      setDisplayAffix(formulaConfig?.displayAffix ?? "");
      setDisplayAffixPosition(
        formulaConfig?.displayAffix && formulaConfig.displayAffixPosition === "before" ? "before" : "after",
      );
      setPercentMode(field.percentConfigJson?.mode === "list" ? "list" : "value");
      setPercentDecimals(
        field.percentConfigJson?.decimals != null ? String(field.percentConfigJson.decimals) : "",
      );
      setRelationId(field.relationConfigJson?.relationId ?? null);
      setSelectionMode(field.relationConfigJson?.selectionMode ?? "single");
      setShowRelationStatus(field.relationConfigJson?.showStatus ?? false);
      setAllowRelationCreate(field.relationConfigJson?.allowCreate ?? true);
      setCountSuffixJson(Object.fromEntries(Object.entries(field.relationConfigJson?.countSuffixJson ?? {}).map(([key, value]) => [key, value ?? ""])));
      setRelatedFieldKey(field.relationConfigJson?.relatedFieldKey ?? "");
      setRelatedPageId(field.relationConfigJson?.relatedPageId ?? null);
      setRefSourcePageId(field.pageRefConfigJson?.sourcePageId ?? null);
      setRefSourceFieldKey(field.pageRefConfigJson?.sourceFieldKey ?? "");
      setPermissions(field.permissionsJson ? { ...field.permissionsJson } : {});
      setAllowFormulaExport(field.allowFormulaExport ?? false);
      const src = field.fileConfigJson?.allowedSources;
      setAllowedSources(Array.isArray(src) && src.length > 0 ? (src as FileSource[]) : ["server"]);
      setDriveFolderId(field.fileConfigJson?.driveFolderId ?? "");
      setLocalFolderId(field.fileConfigJson?.localFolderId ?? null);
      const tpl = (field.fileConfigJson?.nameTemplateJson ?? []) as DriveNameSection[];
      setNameTemplate(tpl);
      setNameTemplateEnabled(tpl.length > 0);
      setDocumentTypes(documentTypesToDrafts(field.fileConfigJson));
    } else {
      setFieldKey("");
      setNameJson({});
      setDescJson({});
      setFieldType("text");
      setIsRequired(false);
      setIsFilterable(false);
      setDefaultToToday(false);
      setDefaultValue("");
      setOptions([]);
      setSortOrder(nextSortOrder);
      setIsActive(true);
      setShowInTable(true);
      setIsPinned(false);
      setShowColumnTotal(false);
      setWrapText(false);
      setTextDirection(null);
      setTotalFillColor("");
      setTotalTextColor("");
      setFormatRules([]);
      setFormatInherit([]);
      setFormula("");
      setFormulaTotalMode("sum");
      setFormulaSources([]);
      setGroupResult({ enabled: false, fields: [] });
      setFormulaDecimals("");
      setDisplayAffix("");
      setDisplayAffixPosition("after");
      setPercentMode("value");
      setPercentDecimals("");
      setRelationId(null);
      setSelectionMode("single");
      setShowRelationStatus(false);
      setAllowRelationCreate(true);
      setCountSuffixJson({});
      setRelatedFieldKey("");
      setRelatedPageId(null);
      setRefSourcePageId(null);
      setRefSourceFieldKey("");
      setPermissions({});
      setAllowFormulaExport(false);
      setAllowedSources(["server"]);
      setDriveFolderId("");
      setLocalFolderId(null);
      setNameTemplate([]);
      setNameTemplateEnabled(false);
      setDocumentTypes([]);
    }
  }, [open, field, nextSortOrder]);

  const createMutation = useCreatePageField({
    mutation: {
      onSuccess: () => {
        toast({ title: t("fields.created", "Поле создано") });
        onOpenChange(false);
        onSaved();
      },
      onError: (err) =>
        toast({ title: t("fields.createError", "Ошибка создания поля"), description: extractError(err), variant: "destructive" }),
    },
  });

  const updateMutation = useUpdatePageField({
    mutation: {
      onSuccess: () => {
        toast({ title: t("fields.updated", "Поле обновлено") });
        onOpenChange(false);
        onSaved();
      },
      onError: (err) =>
        toast({ title: t("fields.updateError", "Ошибка обновления"), description: extractError(err), variant: "destructive" }),
    },
  });

  const deleteMutation = useDeletePageField({
    mutation: {
      onSuccess: () => {
        toast({ title: t("fields.deleted", "Поле удалено") });
        setConfirmDelete(false);
        onOpenChange(false);
        onSaved();
      },
      onError: () => toast({ title: t("fields.deleteError", "Ошибка удаления поля"), variant: "destructive" }),
    },
  });

  const existingKeys = new Set(
    existingFields.filter((f: PageField) => f.id !== field?.id).map((f: PageField) => f.fieldKey),
  );
  const trimmedKey = fieldKey.trim();
  const nameForKey = (nameJson.en || nameJson.ru || nameJson.he || "").toString();
  const generatedKey = uniqueKey(slugifyKey(nameForKey) || "field", existingKeys);
  const keyFormatInvalid = trimmedKey !== "" && !FIELD_KEY_RE.test(trimmedKey);
  const manualKeyTaken = trimmedKey !== "" && existingKeys.has(trimmedKey);
  const effectiveKey = trimmedKey || generatedKey;

  const formatFieldType: FieldType = fieldType;

  // A page formula can reference the mirrored entity's fields (passed in) plus
  // this page's other non-formula local fields — all merged at read time. Values
  // merge as {...source, ...page}, so a page-local field shadows a same-key source
  // field; list page fields first and de-duplicate by key to match that precedence
  // (and to avoid duplicate React keys among the chips).
  const resolvedFormulaSourceRefs = useFormulaSourceRefs(formulaSources);
  const formulaFields: FormulaFieldRef[] = (() => {
    // Page formulas may reference other page-local formulas as well as source
    // (mirrored-entity) fields passed in via sourceFields — both are offered now.
    // Guard against a page-local formula whose reference chain leads back to this
    // field; entity formulas cannot reference page-local fields, so cross-scope
    // cycles are impossible and source refs are always safe to offer.
    const pageExprByKey = new Map<string, string>(
      existingFields
        .filter((f: PageField) => f.fieldType === "function")
        .map((f: PageField) => [f.fieldKey, f.formulaConfigJson?.expression ?? ""]),
    );
    const wouldCycle = (candidateKey: string): boolean => {
      if (!field) return false;
      const selfKey = field.fieldKey;
      const seen = new Set<string>();
      const stack = [candidateKey];
      while (stack.length) {
        const cur = stack.pop()!;
        if (cur === selfKey) return true;
        if (seen.has(cur)) continue;
        seen.add(cur);
        const expr = pageExprByKey.get(cur);
        if (expr) for (const m of expr.matchAll(/\{([^}]+)\}/g)) stack.push(m[1].trim());
      }
      return false;
    };
    const pageRefs = existingFields
      .filter(
        (f: PageField) => f.id !== field?.id && !(f.fieldType === "function" && wouldCycle(f.fieldKey)),
      )
      .map((f: PageField) => ({ key: f.fieldKey, label: ml(f.nameJson) || f.fieldKey }));
    // Fields from the page currently being edited are already present in the
    // formula's native value scope. Inserting a qualified page:<id> token makes
    // the backend treat it as an external pageLocal source, which then collides
    // with this same native field.
    const currentPageRefs = pageRefs.map((ref) => ({
      ...ref,
      token: ref.key,
      sourceLabel: t("fields.formulaCurrentPage", "Текущая страница"),
      sourceKind: "page" as const,
    }));
    const qualifiedEntityRefs = sourceFields.map((ref) => ({
      ...ref,
      token: `entity:${entityId}.${ref.key}`,
      sourceLabel: t("fields.formulaCurrentEntity", "Текущая сущность"),
      sourceKind: "entity" as const,
    }));
    const structuredRefs: FormulaFieldRef[] = resolvedFormulaSourceRefs.map((ref, index) => ({
      ...ref,
      sourceLabel: formulaSources[index].kind === "aggregate"
        ? t("fields.formulaLinkedData", "Связанные данные")
        : t("fields.formulaPageData", "Поля страницы"),
    }));
    return [...currentPageRefs, ...qualifiedEntityRefs, ...structuredRefs];
  })();

  // page_ref: candidate source pages = OTHER pages showing the same records —
  // mirror pages of this entity plus the entity's own bound page.
  const { data: allPages = [] } = useListPages({ query: { enabled: open, queryKey: getListPagesQueryKey() } });
  const { data: allEntities = [] } = useListEntities({ query: { enabled: open, queryKey: getListEntitiesQueryKey() } });
  const boundPageId = allEntities.find((e) => e.id === entityId)?.pageId ?? null;
  const pageRefSourcePages = allPages.filter(
    (p) => p.id !== pageId && (p.mirrorEntityId === entityId || p.id === boundPageId),
  );
  const { data: refSourceFieldsRaw = [] } = useListPageFields(refSourcePageId ?? 0, {
    query: {
      enabled: open && refSourcePageId != null,
      queryKey: getListPageFieldsQueryKey(refSourcePageId ?? 0),
    },
  });
  const refSourceFields = refSourceFieldsRaw.filter(
    (f) =>
      f.isActive &&
      PAGE_REF_SOURCE_TYPES.has(f.fieldType) &&
      !(
        f.fieldType === "function" &&
        (f.formulaConfigJson as FormulaFieldConfig | null | undefined)?.groupResult?.enabled === true
      ),
  );
  // Effective SOURCE type of the selected page_ref target — drives which
  // filter/total toggles make sense (they aggregate the source's values).
  const refSrcType: FieldType | undefined =
    fieldType === "page_ref"
      ? (refSourceFields.find((f) => f.fieldKey === refSourceFieldKey)?.fieldType ??
        (field?.pageRefConfigJson as { resolvedFieldType?: FieldType } | undefined)?.resolvedFieldType)
      : undefined;
  const canFilter =
    PAGE_FILTERABLE_TYPES.has(fieldType) ||
    (fieldType === "page_ref" &&
      refSrcType != null &&
      PAGE_FILTERABLE_TYPES.has(refSrcType) &&
      !(
        refSrcType === "function" &&
        (refSourceFields.find((f) => f.fieldKey === refSourceFieldKey)?.formulaConfigJson as FormulaFieldConfig | null | undefined)
          ?.groupResult?.enabled === true
      ));
  const canTotal =
    fieldType === "number" ||
    fieldType === "function" ||
    fieldType === "percent" ||
    (fieldType === "page_ref" && (refSrcType === "number" || refSrcType === "percent"));
  const totalIsAvg = fieldType === "percent" || (fieldType === "page_ref" && refSrcType === "percent");

  const selectedRelation = relationOptions.find((o) => o.relationId === relationId);
  // Pages of the related entity whose page-local fields a relation/lookup can project.
  const relatedPages = selectedRelation?.pages ?? [];
  const selectedPage = relatedPages.find((p) => p.pageId === relatedPageId);
  const relatedFieldOptions =
    (relatedPageId != null ? selectedPage?.fields ?? [] : selectedRelation?.fields ?? [])
      .filter((f) => typeof f.key === "string" && f.key.trim() !== "");

  const setRoleAccess = (roleId: number, access: FieldAccess | "inherit") => {
    setPermissions((prev) => {
      const next = { ...prev };
      if (access === "inherit") delete next[String(roleId)];
      else next[String(roleId)] = access;
      return next;
    });
  };

  const handleSubmit = () => {
    // Drop degenerate template sections (empty text / no field picked).
    const cleanedNameTemplate = nameTemplate.filter((s) =>
      s.kind === "text" ? Boolean(s.text?.trim()) : s.kind === "field" ? Boolean(s.fieldKey) : true,
    );
    const payload = {
      fieldKey: effectiveKey,
      nameJson: nameJson as MultilingualText,
      descriptionJson: descJson as MultilingualText,
      fieldType,
      isRequired,
      isFilterable: canFilter ? isFilterable : false,
      defaultValue: isDateType(fieldType) && defaultToToday ? PAGE_CURRENT_DATE : defaultValue.trim() || null,
      optionsJson: options,
      sortOrder,
      isActive,
      showInTable,
      isPinned,
      showColumnTotal: canTotal ? showColumnTotal : false,
      wrapText,
      textDirection,
      totalFillColor: canTotal && showColumnTotal && totalFillColor ? totalFillColor : null,
      totalTextColor:
        canTotal && showColumnTotal && totalTextColor
          ? totalTextColor
          : null,
      formatRulesJson: formatRules,
      formatInheritJson: formatInherit.filter((s) =>
        s.kind === "status"
          ? Number.isInteger(s.entityId)
          : s.kind === "field"
            ? Number.isInteger(s.entityId) && Boolean(s.fieldKey)
            : Number.isInteger(s.pageId) && Boolean(s.fieldKey),
      ),
      formulaConfigJson:
        fieldType === "function"
          ? {
              expression: formula.trim(),
              totalMode: formulaTotalMode,
              ...(normalizeDecimals(formulaDecimals) != null
                ? { decimals: normalizeDecimals(formulaDecimals) as number }
                : {}),
              ...(displayAffix.trim()
                ? { displayAffix: displayAffix.trim(), displayAffixPosition }
                : {}),
              ...(formulaSources.length ? { sources: formulaSources } : {}),
              ...(groupResult.enabled || groupResult.fields.length > 0 ? { groupResult } : {}),
            }
          : fieldType === "number"
            ? // Number fields reuse the same decimals knob (display-only rounding
              // of cell values and the column total); no expression is stored.
              {
                ...(normalizeDecimals(formulaDecimals) != null
                  ? { decimals: normalizeDecimals(formulaDecimals) as number }
                  : {}),
                ...(displayAffix.trim()
                  ? { displayAffix: displayAffix.trim(), displayAffixPosition }
                  : {}),
              }
            : {},
      percentConfigJson:
        fieldType === "percent"
          ? {
              mode: percentMode,
              ...(normalizeDecimals(percentDecimals) != null
                ? { decimals: normalizeDecimals(percentDecimals) as number }
                : {}),
            }
          : {},
      relationConfigJson:
        fieldType === "lookup"
          ? { relationId, relatedFieldKey: relatedFieldKey || null, relatedPageId }
          : fieldType === "relation"
            ? relatedPageId != null
              ? // Page-source relation fields project a page-local field (read-only
                // display) while the link itself stays assignable.
                { relationId, relatedFieldKey: relatedFieldKey || null, relatedPageId, selectionMode, showStatus: showRelationStatus, allowCreate: allowRelationCreate, countSuffixJson }
              : { relationId, relatedFieldKey: relatedFieldKey || null, selectionMode, showStatus: showRelationStatus, allowCreate: allowRelationCreate, countSuffixJson }
            : {},
      permissionsJson: permissions,
      allowFormulaExport,
      fileConfigJson:
        fieldType === "file"
          ? {
              allowedSources: allowedSources.length > 0 ? allowedSources : (["server"] as FileSource[]),
              ...(allowedSources.includes("gdrive") && driveFolderId ? { driveFolderId } : {}),
              ...(allowedSources.includes("server") && localFolderId != null ? { localFolderId } : {}),
              ...(allowedSources.includes("gdrive") && nameTemplateEnabled && cleanedNameTemplate.length > 0
                ? { nameTemplateJson: cleanedNameTemplate }
                : {}),
            }
          : fieldType === "files"
            ? { documentTypes: draftsToDocumentTypes(documentTypes) }
            : {},
    };
    const withPageRef = {
      ...payload,
      pageRefConfigJson:
        fieldType === "page_ref" && refSourcePageId != null && refSourceFieldKey
          ? { sourcePageId: refSourcePageId, sourceFieldKey: refSourceFieldKey }
          : {},
    };
    if (field) updateMutation.mutate({ id: field.id, data: withPageRef });
    else createMutation.mutate({ pageId, data: withPageRef });
  };

  const isPending = createMutation.isPending || updateMutation.isPending;
  const groupResultValid = fieldType !== "function" || !groupResult.enabled || groupResult.fields.length > 0;
  const relationIncomplete =
    (fieldType === "relation" || fieldType === "lookup") && (relationId == null || !relatedFieldKey);
  const documentTypesInvalid =
    fieldType === "files" && (documentTypes.length === 0 || documentTypes.some((d) => d.name.trim() === ""));
  const pageRefIncomplete = fieldType === "page_ref" && (refSourcePageId == null || !refSourceFieldKey);
  const hasName = Object.values(nameJson).some((v) => typeof v === "string" && v.trim() !== "");
  const canSubmit =
    !isPending && hasName && FIELD_KEY_RE.test(effectiveKey) && !manualKeyTaken && !keyFormatInvalid && !relationIncomplete && !pageRefIncomplete && !documentTypesInvalid && groupResultValid;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{field ? t("pageFields.editTitle", "Редактировать поле страницы") : t("pageFields.newTitle", "Новое поле страницы")}</DialogTitle>
            <DialogDescription>
              {t("pageFields.dialogDesc", "Поле страницы — это дополнительный столбец, который хранится на этой странице и не изменяет исходную сущность.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <MultilingualInput label={t("fields.name", "Название")} value={nameJson} onChange={setNameJson} required />
            <MultilingualInput label={t("fields.description", "Описание")} value={descJson} onChange={setDescJson} multiline />
            <TextDirectionSelect id="page-field-text-direction" value={textDirection} onChange={setTextDirection} />
            <div className="space-y-1.5">
              <Label>{t("fields.systemKey", "Системный ключ")}</Label>
              <Input value={fieldKey} onChange={(e) => setFieldKey(e.target.value)} placeholder="title" className="font-mono" />
              {manualKeyTaken ? (
                <p className="text-xs text-red-500">{t("pageFields.keyTaken", "Такой ключ уже используется на этой странице.")}</p>
              ) : keyFormatInvalid ? (
                <p className="text-xs text-red-500">{t("fields.keyInvalid", "Только строчные латинские буквы, цифры и подчёркивания.")}</p>
              ) : (
                <p className="text-xs text-slate-400">
                  {t("fields.keyAutoHint", "Оставьте пустым — ключ создастся автоматически из названия. Можно задать вручную: ")}
                  <code>{trimmedKey || generatedKey || "field"}</code>
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>{t("fields.fieldType", "Тип поля")}</Label>
                <Select value={fieldType} onValueChange={(v) => {
                  if (v !== fieldType && (isDateType(v) || isDateType(fieldType))) {
                    setDefaultValue("");
                    setDefaultToToday(false);
                  }
                  setFieldType(v as FieldType);
                }}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {FIELD_TYPES.map((ft) => (
                      <SelectItem key={ft.value} value={ft.value}>{t(`fields.type.${ft.value}`, ft.label)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t("fields.sortOrder", "Порядок")}</Label>
                <Input type="number" value={sortOrder} onChange={(e) => setSortOrder(Number(e.target.value))} />
              </div>
            </div>
            {fieldType === "select" && (
              <SelectOptionsEditor value={options} onChange={setOptions} t={t} statuses={statuses} usage={optionUsage} />
            )}
            {fieldType === "file" && (
              <div className="space-y-2">
                <Label>{t("fields.fileSources", "Разрешённые источники файлов")}</Label>
                <p className="text-xs text-slate-400">
                  {t("fields.fileSourcesHint", "Выберите, как пользователи смогут прикреплять файлы. Должен быть выбран хотя бы один источник.")}
                </p>
                <FileSourcesConfig
                  value={allowedSources}
                  onChange={setAllowedSources}
                  t={t}
                  idPrefix="pfcd-src"
                />
                {allowedSources.includes("server") && (
                  <div className="space-y-1.5 pt-2">
                    <Label>{t("fields.localFolder", "Папка на сервере")}</Label>
                    <p className="text-xs text-slate-400">
                      {t(
                        "fields.localFolderHint",
                        "Куда сохранять загруженные файлы этого поля. По умолчанию — папка «Общая».",
                      )}
                    </p>
                    <Select
                      value={localFolderId != null ? String(localFolderId) : "__default__"}
                      onValueChange={(v) => setLocalFolderId(v === "__default__" ? null : Number(v))}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__default__">
                          {t("fields.localFolderDefault", "По умолчанию (Общая)")}
                        </SelectItem>
                        {flattenDriveFolders(localFolders).map(({ folder, depth }) => (
                          <SelectItem key={folder.id} value={String(folder.id)}>
                            {depth > 0 ? "\u00A0".repeat(depth * 3) + "└ " : ""}
                            {folder.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {allowedSources.includes("gdrive") && (
                  <div className="space-y-1.5 pt-2">
                    <Label>{t("fields.driveFolder", "Папка Google Drive")}</Label>
                    <p className="text-xs text-slate-400">
                      {t(
                        "fields.driveFolderHint",
                        "Куда загружать файлы этого поля. По умолчанию — основная папка «ERP Uploads».",
                      )}
                    </p>
                    <Select
                      value={driveFolderId || "__default__"}
                      onValueChange={(v) => setDriveFolderId(v === "__default__" ? "" : v)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__default__">
                          {t("fields.driveFolderDefault", "По умолчанию (ERP Uploads)")}
                        </SelectItem>
                        {flattenDriveFolders(driveFolders).map(({ folder, depth }) => (
                          <SelectItem key={folder.driveFolderId} value={folder.driveFolderId}>
                            {depth > 0 ? "\u00A0".repeat(depth * 3) + "└ " : ""}
                            {folder.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="space-y-1.5 pt-2">
                      <div className="flex items-center gap-2">
                        <Switch checked={nameTemplateEnabled} onCheckedChange={setNameTemplateEnabled} />
                        <Label className="cursor-pointer" onClick={() => setNameTemplateEnabled((v) => !v)}>
                          {t("fields.driveNameTemplate", "Формировать имя файла")}
                        </Label>
                      </div>
                      {nameTemplateEnabled ? (
                        <>
                          <p className="text-xs text-slate-400">
                            {t(
                              "fields.driveNameTemplateHint",
                              "Собственный шаблон имени для файлов этого поля. Секции склеиваются через «_», расширение сохраняется. Имеет приоритет над шаблоном папки.",
                            )}
                          </p>
                          <DriveNameTemplateEditor
                            sections={nameTemplate}
                            onChange={setNameTemplate}
                            t={t}
                            defaultSource={`e:${entityId}`}
                          />
                        </>
                      ) : (
                        <p className="text-xs text-slate-400">
                          {t(
                            "fields.driveNameTemplateOff",
                            "Используется шаблон имени папки Google Drive, если он настроен; иначе — исходное имя файла.",
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
            {fieldType === "percent" && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>{t("fields.percentMode", "Режим ввода")}</Label>
                  <Select value={percentMode} onValueChange={(v) => setPercentMode(v as "list" | "value")}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="value">{t("fields.percentModeValue", "Значение (ввод числа)")}</SelectItem>
                      <SelectItem value="list">{t("fields.percentModeList", "Список (выбор из вариантов)")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {percentMode === "list" && (
                  <PercentOptionsEditor value={options} onChange={setOptions} t={t} />
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="pfcd-percent-decimals">
                    {t("fields.percentDecimals", "Знаков после запятой (округление)")}
                  </Label>
                  <Input
                    id="pfcd-percent-decimals"
                    type="number"
                    min={0}
                    max={10}
                    value={percentDecimals}
                    onChange={(e) => setPercentDecimals(e.target.value)}
                    placeholder={t("fields.formulaDecimalsNone", "Без округления")}
                    className="w-48"
                  />
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "fields.percentDecimalsHint",
                      "Округление при отображении. Итог по столбцу — среднее значение.",
                    )}
                  </p>
                </div>
              </div>
            )}
            {fieldType === "number" && (
              <NumericDisplayFormatControls
                idPrefix="pfcd-number"
                decimals={formulaDecimals}
                onDecimalsChange={setFormulaDecimals}
                decimalsHint={t(
                  "fields.numberDecimalsHint",
                  "Округляет отображение значений и сумму по столбцу. Хранимое значение не меняется. Пусто — без округления.",
                )}
                displayAffix={displayAffix}
                onDisplayAffixChange={setDisplayAffix}
                displayAffixPosition={displayAffixPosition}
                onDisplayAffixPositionChange={setDisplayAffixPosition}
                t={t}
              />
            )}
            {fieldType === "function" && (
              <div className="space-y-3">
                <FormulaEditor value={formula} onChange={setFormula} fields={formulaFields}>
                  <FormulaSourceBuilder
                    currentEntityId={entityId}
                    currentFields={formulaFields.filter((ref) => ref.sourceKind !== "linked")}
                    value={formulaSources}
                    onChange={setFormulaSources}
                  />
                </FormulaEditor>
                <FormulaGroupResultEditor
                  entityId={entityId}
                  pageId={pageId}
                  value={groupResult}
                  onChange={setGroupResult}
                />
                <NumericDisplayFormatControls
                  idPrefix="pfcd-formula"
                  decimals={formulaDecimals}
                  onDecimalsChange={setFormulaDecimals}
                  decimalsHint={t(
                    "fields.formulaDecimalsHint",
                    "Применяется только к числовому результату. Пусто — без округления.",
                  )}
                  displayAffix={displayAffix}
                  onDisplayAffixChange={setDisplayAffix}
                  displayAffixPosition={displayAffixPosition}
                  onDisplayAffixPositionChange={setDisplayAffixPosition}
                  t={t}
                />
              </div>
            )}
            {(fieldType === "relation" || fieldType === "lookup") && (
              <div className="rounded-md border border-slate-100 bg-slate-50/50 p-3 space-y-3">
                <p className="text-xs text-slate-500">
                  {fieldType === "lookup"
                    ? t(
                        "pageFields.lookupHint",
                        "Поле подстановки показывает значение из единственной связанной записи (только для чтения). Источником может быть поле связанной сущности или поле страницы связанной записи.",
                      )
                    : t(
                        "pageFields.relationHint",
                        "Связанное поле показывает значение из единственной связанной записи. Доступны связи «один к одному» и «многие к одному» (а также обратная сторона «один ко многим»).",
                      )}
                </p>
                <div className="space-y-1.5">
                  <Label>{t("pageFields.relation", "Связь")}</Label>
                  <Select
                    value={relationId != null ? String(relationId) : ""}
                    onValueChange={(v) => {
                      setRelationId(Number(v));
                      setRelatedFieldKey("");
                      setRelatedPageId(null);
                    }}
                  >
                    <SelectTrigger><SelectValue placeholder={t("pageFields.relationPlaceholder", "Выберите связь")} /></SelectTrigger>
                    <SelectContent>
                      {relationOptions.length === 0 ? (
                        <div className="px-2 py-1.5 text-xs text-slate-400">
                          {t("pageFields.noRelations", "Нет подходящих связей для этой сущности.")}
                        </div>
                      ) : (
                        relationOptions.map((o) => (
                          <SelectItem key={o.relationId} value={String(o.relationId)}>
                            {ml(o.label)} → {ml(o.relatedEntityLabel)}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                </div>
                {fieldType === "relation" && <div className="space-y-1.5">
                  <Label>Выбор связанных записей</Label>
                  <Select value={selectionMode} onValueChange={v => setSelectionMode(v as "single" | "multiple")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="single">Одна запись</SelectItem>
                      <SelectItem value="multiple">Несколько записей</SelectItem>
                    </SelectContent>
                  </Select>
                  {selectionMode === "multiple" && <div className="space-y-3 pt-2">
                    <MultilingualInput label={t("relations.countSuffix", "Текст или символ после количества")} value={countSuffixJson} onChange={setCountSuffixJson} />
                    <Label className="flex items-center gap-2">
                      <Switch checked={showRelationStatus} onCheckedChange={setShowRelationStatus} />
                      {t("fields.relationShowStatus", "Показывать статус и тег в списке")}
                    </Label>
                    <Label className="flex items-center gap-2">
                      <Switch checked={allowRelationCreate} onCheckedChange={setAllowRelationCreate} />
                      {t("fields.relationAllowCreate", "Разрешить создание связанной записи")}
                    </Label>
                  </div>}
                </div>}
                {relationId != null && relatedPages.length > 0 && (
                  <div className="space-y-1.5">
                    <Label>{t("fields.lookupSource", "Источник значения")}</Label>
                    <Select
                      value={relatedPageId != null ? String(relatedPageId) : "__entity__"}
                      onValueChange={(v) => {
                        setRelatedPageId(v === "__entity__" ? null : Number(v));
                        setRelatedFieldKey("");
                      }}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__entity__">
                          {t("fields.lookupSourceEntity", "Поля связанной сущности")}
                        </SelectItem>
                        {relatedPages.map((p) => (
                          <SelectItem key={p.pageId} value={String(p.pageId)}>
                            {t("fields.lookupSourcePagePrefix", "Страница")}: {pageLabel(p.pageId, ml(p.pageLabel))}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {relationId != null && (
                  <div className="space-y-1.5">
                    <Label>
                      {relatedPageId != null
                        ? t("fields.relatedPageField", "Поле страницы")
                        : t("pageFields.relatedField", "Поле связанной сущности")}
                    </Label>
                    <Select value={relatedFieldKey} onValueChange={setRelatedFieldKey}>
                      <SelectTrigger><SelectValue placeholder={t("pageFields.relatedFieldPlaceholder", "Выберите поле")} /></SelectTrigger>
                      <SelectContent>
                        {relatedFieldOptions.map((f) => (
                          <SelectItem key={f.key} value={f.key}>{ml(f.label) || f.key}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            )}
            {fieldType === "page_ref" && (
              <div className="space-y-3 rounded-md border border-slate-200 p-3">
                <p className="text-xs text-slate-500">
                  {t(
                    "pageFields.pageRefHint",
                    "Колонка (только чтение) показывает для той же записи значение поля другой страницы этой сущности.",
                  )}
                </p>
                <div className="space-y-1.5">
                  <Label>{t("pageFields.pageRefSourcePage", "Страница-источник")}</Label>
                  <Select
                    value={refSourcePageId != null ? String(refSourcePageId) : ""}
                    onValueChange={(v) => {
                      setRefSourcePageId(Number(v));
                      setRefSourceFieldKey("");
                    }}
                  >
                    <SelectTrigger><SelectValue placeholder={t("pageFields.pageRefSourcePagePlaceholder", "Выберите страницу")} /></SelectTrigger>
                    <SelectContent>
                      {pageRefSourcePages.length === 0 ? (
                        <div className="px-2 py-1.5 text-xs text-slate-400">
                          {t("pageFields.pageRefNoPages", "Нет других страниц с теми же записями.")}
                        </div>
                      ) : (
                        pageRefSourcePages.map((p) => (
                          <SelectItem key={p.id} value={String(p.id)}>
                            {pageLabel(p.id, ml(p.nameJson))}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                </div>
                {refSourcePageId != null && (
                  <div className="space-y-1.5">
                    <Label>{t("pageFields.pageRefSourceField", "Поле страницы-источника")}</Label>
                    <Select value={refSourceFieldKey} onValueChange={setRefSourceFieldKey}>
                      <SelectTrigger><SelectValue placeholder={t("pageFields.relatedFieldPlaceholder", "Выберите поле")} /></SelectTrigger>
                      <SelectContent>
                        {refSourceFields.length === 0 ? (
                          <div className="px-2 py-1.5 text-xs text-slate-400">
                            {t("pageFields.pageRefNoFields", "На этой странице нет подходящих полей.")}
                          </div>
                        ) : (
                          refSourceFields.map((f) => (
                            <SelectItem key={f.fieldKey} value={f.fieldKey}>
                              {ml(f.nameJson) || f.fieldKey}
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            )}
            {fieldType === "files" && (
              <DocumentTypesEditor t={t} entityId={entityId} value={documentTypes} onChange={setDocumentTypes} />
            )}
            {fieldType !== "function" && fieldType !== "relation" && fieldType !== "lookup" && fieldType !== "page_ref" && fieldType !== "files" && (
              <div className="space-y-1.5">
                <Label>{t("fields.defaultValue", "Значение по умолчанию")}</Label>
                {/* Type-aware editor: the default is stored as the RAW value (a
                    select option's value, "true"/"false", a number string) — the
                    same shape record values use. */}
                {fieldType === "select" ? (
                  <Select value={defaultValue || "__none__"} onValueChange={(v) => setDefaultValue(v === "__none__" ? "" : v)}>
                    <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">{t("fields.noDefault", "— без значения —")}</SelectItem>
                      {/* New option rows intentionally have value="" until the
                          user enters a label and the server derives a stable
                          value. Radix reserves "" for clearing the Select, so
                          draft rows must not become SelectItems yet. */}
                      {options.filter((o) => o.value.trim() !== "").map((o) => (
                        <SelectItem key={o.value} value={o.value}>{ml(o.labelJson) || o.value}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : fieldType === "boolean" ? (
                  <Select value={defaultValue || "__none__"} onValueChange={(v) => setDefaultValue(v === "__none__" ? "" : v)}>
                    <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">{t("fields.noDefault", "— без значения —")}</SelectItem>
                      <SelectItem value="true">{t("common.yes", "Да")}</SelectItem>
                      <SelectItem value="false">{t("common.no", "Нет")}</SelectItem>
                    </SelectContent>
                  </Select>
                ) : fieldType === "number" || fieldType === "percent" ? (
                  <Input type="number" value={defaultValue} onChange={(e) => setDefaultValue(e.target.value)} placeholder="—" />
                ) : isDateType(fieldType) ? (
                  <DateDefaultControl kind={fieldType} value={defaultValue} today={defaultToToday}
                    onValue={setDefaultValue} onToday={setDefaultToToday} />
                ) : (
                  <Input value={defaultValue} onChange={(e) => setDefaultValue(e.target.value)} placeholder="—" />
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
              <div className="flex items-center gap-2">
                <Switch checked={isRequired} onCheckedChange={setIsRequired} id="pfcd-required" />
                <Label htmlFor="pfcd-required">{t("fields.required", "Обязательное")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={isActive} onCheckedChange={setIsActive} id="pfcd-active" />
                <Label htmlFor="pfcd-active">{t("fields.active", "Активно")}</Label>
              </div>
              {canFilter && (
                <div className="flex items-center gap-2">
                  <Switch checked={isFilterable} onCheckedChange={setIsFilterable} id="pfcd-filterable" />
                  <Label htmlFor="pfcd-filterable">{t("fields.filterable", "Участвует в фильтре")}</Label>
                </div>
              )}
              <div className="flex items-center gap-2">
                <Switch checked={showInTable} onCheckedChange={setShowInTable} id="pfcd-show-in-table" />
                <Label htmlFor="pfcd-show-in-table">{t("fields.showInTable", "Показывать в таблице")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={isPinned} onCheckedChange={setIsPinned} id="pfcd-pinned" />
                <Label htmlFor="pfcd-pinned">{t("fields.pinColumn", "Закрепить при горизонтальной прокрутке")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={wrapText} onCheckedChange={setWrapText} id="pfcd-wrap-text" />
                <Label htmlFor="pfcd-wrap-text">{t("fields.wrapText", "Переносить текст в столбце на новую строку")}</Label>
              </div>
              {canTotal && (
                <div className="flex items-center gap-2">
                  <Switch checked={showColumnTotal} onCheckedChange={setShowColumnTotal} id="pfcd-show-column-total" />
                  <Label htmlFor="pfcd-show-column-total">
                    {totalIsAvg
                      ? t("fields.showColumnAvg", "Показывать среднее по колонке")
                      : t("fields.showColumnTotal", "Показывать сумму столбца")}
                  </Label>
                </div>
              )}
            </div>

            {canTotal && showColumnTotal && (
              <div className="rounded-md border border-slate-100 bg-slate-50/50 p-3 space-y-2">
                {fieldType === "function" && <FormulaTotalModeSelect value={formulaTotalMode} onChange={setFormulaTotalMode} />}
                <p className="text-xs text-slate-500">
                  {t("fields.totalColorsHint", "Цвета ячейки итога столбца (необязательно)")}
                </p>
                <ColorPickerControl
                  label={t("fields.totalFillColor", "Цвет заливки")}
                  value={totalFillColor}
                  onChange={setTotalFillColor}
                />
                <ColorPickerControl
                  label={t("fields.totalTextColor", "Цвет текста")}
                  value={totalTextColor}
                  onChange={setTotalTextColor}
                />
              </div>
            )}

            {(
              <div className="border-t border-slate-100 pt-4 space-y-2">
                <Label>{t("fields.accessByRoles", "Доступ к полю по ролям")}</Label>
                <p className="text-xs text-slate-400">
                  {fieldType === "relation" || fieldType === "lookup"
                    ? t(
                        "pageFields.relationAccessHint",
                        "«По умолчанию» — столбец наследует права роли на связанное поле. Доступ ограничивается правами роли на связанную сущность.",
                      )
                    : t(
                        "pageFields.accessHint",
                        "«По умолчанию» — доступ по правам роли на записи этой страницы. «Скрыто» убирает столбец, «Просмотр» запрещает редактирование.",
                      )}
                </p>
                {roles.length === 0 ? (
                  <p className="text-xs text-slate-400">{t("fields.noRoles", "Нет ролей для настройки.")}</p>
                ) : (
                  <div className="space-y-2 pt-1">
                    {roles.map((role: Role) => (
                      <div key={role.id} className="rounded-md border border-slate-100 p-2">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-sm text-slate-700 truncate">{ml(role.nameJson)}</span>
                          <Select
                            value={permissions[String(role.id)] ?? "inherit"}
                            onValueChange={(v) => setRoleAccess(role.id, v as FieldAccess | "inherit")}
                          >
                            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="inherit">{t("fields.inherit", "По умолчанию")}</SelectItem>
                              {FIELD_ACCESS_OPTIONS.map((o) => (
                                <SelectItem key={o.value} value={o.value}>{t(`fields.access.${o.value}`, o.label)}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <div>
                <Label>{t(
                  "pageFields.formulaExport",
                  "Разрешить использование значения на других страницах",
                )}</Label>
                <p className="text-xs text-slate-400">
                  {t(
                    "pageFields.formulaExportHint",
                    "Только для формул. Доступ получают все роли с правом просмотра поля; исходная страница не открывается.",
                  )}
                </p>
              </div>
              <Switch checked={allowFormulaExport} onCheckedChange={setAllowFormulaExport} />
            </div>

            <div className="border-t border-slate-100 pt-4">
              <FieldFormatRulesEditor
                fieldType={formatFieldType}
                options={options}
                users={userOptions}
                rules={formatRules}
                onChange={setFormatRules}
              />
            </div>
            <div className="border-t border-slate-100 pt-4">
              <FormatInheritEditor sources={formatInherit} onChange={setFormatInherit} />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {field ? (
              <Button
                variant="ghost"
                className="text-red-500 hover:text-red-600 hover:bg-red-50 gap-1.5"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="w-4 h-4" />
                {t("fields.delete", "Удалить")}
              </Button>
            ) : <span />}
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>{t("fields.cancel", "Отмена")}</Button>
              <Button onClick={handleSubmit} disabled={!canSubmit} className="bg-blue-600 hover:bg-blue-700">
                {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : field ? t("fields.save", "Сохранить") : t("fields.create", "Создать")}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("fields.deleteTitle", "Удалить поле?")}</AlertDialogTitle>
            <AlertDialogDescription>
              "{ml(field?.nameJson)}" {t("fields.deleteSuffix", "будет удалено безвозвратно.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("fields.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => field && deleteMutation.mutate({ id: field.id })}
            >
              {t("fields.delete", "Удалить")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

import { isDateType } from "@workspace/formula";
import { DateDefaultControl } from "./DateDefaultControl";
import { useEffect, useMemo, useState } from "react";
import { FormulaTotalModeSelect, type FormulaTotalMode } from "./FormulaTotalModeSelect";
import {
  useCreateEntityField,
  useUpdateField,
  useDeleteField,
  useListRoles,
  useListEntityFields,
  useListEntityStatuses,
  useListUserOptions,
  useGetEntityRelationOptions,
  getGetEntityRelationOptionsQueryKey,
  type Field,
  type FieldType,
  type FieldAccess,
  type FieldPermissions,
  type Role,
  type MultilingualText,
  type FileSource,
  type FieldFormatRule,
  type FieldValidationRule,
  type FormatInheritSource,
  type FormulaFieldConfig,
  useGetFieldOptionUsage,
  getGetFieldOptionUsageQueryKey,
} from "@workspace/api-client-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { NumericDisplayFormatControls } from "@/components/NumericDisplayFormatControls";
import { FileDestinationSettings } from "@/components/FileDestinationSettings";
import { DocumentTypesEditor, documentTypesToDrafts, draftsToDocumentTypes, type DocumentTypeDraft } from "@/components/DocumentTypesEditor";
import { isFilesField } from "@/lib/multiFiles";
import { MULTI_FILES_TYPE_LABEL } from "@/lib/multiFilesTranslations";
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
import { FieldValidationRulesEditor, type OtherField } from "@/components/FieldValidationRulesEditor";
import { ColorPickerControl } from "@/components/ColorPickerControl";
import { useToast } from "@/hooks/use-toast";
import { FormulaEditor, type FormulaFieldRef } from "@/components/FormulaEditor";
import { FormulaSourceBuilder, type FormulaSource, useFormulaSourceRefs } from "@/components/FormulaSourceBuilder";
import { FormulaGroupResultEditor, type GroupResultConfig } from "@/components/FormulaGroupResultEditor";
import { normalizeDecimals } from "@workspace/formula";
import { useLang, useML, useT } from "@/lib/i18n";
import { FIELD_KEY_RE, slugifyKey, uniqueKey } from "@/lib/keys";
import { Loader2, Trash2 } from "lucide-react";
import { usePagePathLabel } from "@/lib/pagePath";
import { COPY_DEST_TYPES, copySourceCompatible, isCopyRelationField } from "@/lib/copyValue";
import {
  AUTO_NUMBER_TYPE,
  ERP_VAT_SOURCE,
  supportsVatSource,
  readNumberingConfig,
  formatAutoNumber,
  validateNumberingDraft,
  draftToNumberingConfig,
  numberingStrings,
} from "@/lib/numberingVat";

type MLValue = { ru?: string; en?: string; he?: string };

const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: "text", label: "Текст" },
  { value: "textarea", label: "Многострочный текст" },
  { value: "number", label: "Число" },
  { value: "percent", label: "Проценты" },
  { value: AUTO_NUMBER_TYPE as FieldType, label: "Генератор номера" },
  { value: "boolean", label: "Да / Нет" },
  { value: "date", label: "Дата" },
  { value: "datetime", label: "Дата и время" },
  { value: "select", label: "Список (выбор)" },
  { value: "email", label: "Email" },
  { value: "url", label: "Ссылка (URL)" },
  { value: "phone", label: "Телефон" },
  { value: "user", label: "Пользователь" },
  { value: "file", label: "Файл" },
  { value: "files", label: "Множественные файлы" },
  { value: "created_at", label: "Системная дата (создание записи)" },
  { value: "activity", label: "Последняя активность" },
  { value: "function", label: "Формула (вычисляемое)" },
  { value: "relation", label: "Связанное поле" },
  { value: "lookup", label: "Поле подстановки" },
];

const FIELD_ACCESS_OPTIONS: { value: FieldAccess; label: string }[] = [
  { value: "edit", label: "Редактирование" },
  { value: "view", label: "Просмотр" },
  { value: "hidden", label: "Скрыто" },
];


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
 * Shared create/edit dialog for an entity field (column). Used by the fields
 * builder and the records-page setup mode. Encapsulates the form, the per-role
 * access matrix, and the create/update/delete mutations.
 */
export function FieldConfigDialog({
  open,
  onOpenChange,
  entityId,
  field,
  nextSortOrder,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entityId: number;
  field: Field | null;
  nextSortOrder: number;
  onSaved: () => void;
}) {
  const ml = useML();
  const pageLabel = usePagePathLabel();
  const t = useT();
  const { lang } = useLang();
  const { toast } = useToast();
  const { data: roles = [] } = useListRoles();
  const { data: existingFields = [] } = useListEntityFields(entityId);
  const { data: statuses = [] } = useListEntityStatuses(entityId);
  const { data: userOptions = [] } = useListUserOptions();
  const [relationId, setRelationId] = useState<number | null>(null);
  const [selectionMode, setSelectionMode] = useState<"single" | "multiple">("single");
  const [showRelationStatus, setShowRelationStatus] = useState(false);
  const [allowRelationCreate, setAllowRelationCreate] = useState(true);
  const [countSuffixJson, setCountSuffixJson] = useState<MLValue>({});
  const [relatedFieldKey, setRelatedFieldKey] = useState("");
  // lookup-only: when on, clicking a lookup cell opens the source record's
  // full editor (gated server-side by the viewer's update perm on that entity).
  const [writeThrough, setWriteThrough] = useState(false);
  // relation + lookup: when set, the field projects a PAGE-LOCAL field of the
  // linked record (page_record_values of that page) instead of one of its
  // entity fields. The projected value is always read-only (no write-through);
  // a relation field's link itself stays assignable.
  const [relatedPageId, setRelatedPageId] = useState<number | null>(null);
  const { data: relationOptionsData } = useGetEntityRelationOptions(entityId, undefined, {
    query: { enabled: open, queryKey: getGetEntityRelationOptionsQueryKey(entityId) },
  });
  const relationOptions = relationOptionsData?.options ?? [];

  const [fieldKey, setFieldKey] = useState("");
  const [nameJson, setNameJson] = useState<MLValue>({});
  const [descJson, setDescJson] = useState<MLValue>({});
  const [fieldType, setFieldType] = useState<FieldType>("text");
  const [isRequired, setIsRequired] = useState(false);
  const [defaultValue, setDefaultValue] = useState("");
  const [defaultToToday, setDefaultToToday] = useState(false);
  const [options, setOptions] = useState<SelectOption[]>([]);
  // Record counts per saved option, so deleting a used option is refused right
  // at the trash icon (with an archive offer) instead of failing on save.
  const usageFieldId = field?.id ?? 0;
  const { data: optionUsageData } = useGetFieldOptionUsage(usageFieldId, {
    query: {
      queryKey: getGetFieldOptionUsageQueryKey(usageFieldId),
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
  const [isFilterable, setIsFilterable] = useState(false);
  const [showInTable, setShowInTable] = useState(true);
  const [isPinned, setIsPinned] = useState(false);
  const [showColumnTotal, setShowColumnTotal] = useState(false);
  const [wrapText, setWrapText] = useState(false);
  const [textDirection, setTextDirection] = useState<TextDirectionOverride>(null);
  const [totalFillColor, setTotalFillColor] = useState("");
  const [totalTextColor, setTotalTextColor] = useState("");
  const [permissions, setPermissions] = useState<FieldPermissions>({});
  const [allowedSources, setAllowedSources] = useState<FileSource[]>(["server"]);
  const [driveFolderId, setDriveFolderId] = useState<string>("");
  const [localFolderId, setLocalFolderId] = useState<number | null>(null);
  // Per-field Drive file-name template; non-empty overrides the folder's template.
  const [nameTemplate, setNameTemplate] = useState<DriveNameSection[]>([]);
  const [nameTemplateEnabled, setNameTemplateEnabled] = useState(false);
  const [documentTypes, setDocumentTypes] = useState<DocumentTypeDraft[]>([]);
  const [allowedRoleIds, setAllowedRoleIds] = useState<number[]>([]);
  const [allowCreateUser, setAllowCreateUser] = useState(false);
  const [formatRules, setFormatRules] = useState<FieldFormatRule[]>([]);
  const [formatInherit, setFormatInherit] = useState<FormatInheritSource[]>([]);
  const [textFormat, setTextFormat] = useState<NonNullable<Field["textFormatJson"]>>({});
  // For a `user` field restricted to certain roles ("Доступные роли пользователей"),
  // the format-rule value picker must offer the SAME narrowed user list — otherwise
  // an admin can pick someone the field can never hold. Uses the LIVE allowedRoleIds
  // state (not the saved field) so toggling roles narrows the picker immediately.
  // Matches filterUserOptionsByRoles: a user qualifies via ANY of their roles.
  const formatRuleUsers = useMemo(() => {
    if (fieldType !== "user" || allowedRoleIds.length === 0) return userOptions;
    const allowedSet = new Set(allowedRoleIds);
    return userOptions.filter((u) => {
      const userRoles = u.roleIds && u.roleIds.length > 0 ? u.roleIds : [u.roleId];
      return userRoles.some((rid) => allowedSet.has(rid));
    });
  }, [fieldType, allowedRoleIds, userOptions]);
  const [validationRules, setValidationRules] = useState<FieldValidationRule[]>([]);
  const [formula, setFormula] = useState("");
  const [formulaTotalMode, setFormulaTotalMode] = useState<FormulaTotalMode>("sum");
  const [formulaSources, setFormulaSources] = useState<FormulaSource[]>([]);
  const [groupResult, setGroupResult] = useState<GroupResultConfig>({ enabled: false, fields: [] });
  const [formulaDecimals, setFormulaDecimals] = useState("");
  const [displayAffix, setDisplayAffix] = useState("");
  const [displayAffixPosition, setDisplayAffixPosition] = useState<"before" | "after">("after");
  const [percentMode, setPercentMode] = useState<"list" | "value">("value");
  const [percentDecimals, setPercentDecimals] = useState("");
  const [dependsOnFieldKey, setDependsOnFieldKey] = useState("");
  const [relatedFilterFieldKey, setRelatedFilterFieldKey] = useState("");
  const [isKey, setIsKey] = useState(false);
  const [lockAfterCreate, setLockAfterCreate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // "Подстановка с сохранением": copy a value once on explicit relation selection.
  const [copyRelationKey, setCopyRelationKey] = useState("");
  const [copySourceKey, setCopySourceKey] = useState("");
  // Universal numbering (auto_number) + ERP VAT default source.
  const [numPrefix, setNumPrefix] = useState("");
  const [numNext, setNumNext] = useState("1");
  const [numDigits, setNumDigits] = useState("0");
  const [defaultSource, setDefaultSource] = useState<"none" | typeof ERP_VAT_SOURCE>("none");
  const numText = numberingStrings(lang);

  const relationFieldOptions = relationOptions;
  const canUseRelation = relationFieldOptions.length > 0;
  const selectedRelation = relationFieldOptions.find((o) => o.relationId === relationId);
  // Pages of the related entity whose page-local fields a relation/lookup can project.
  const relatedPages = selectedRelation?.pages ?? [];
  const selectedPage = relatedPages.find((p) => p.pageId === relatedPageId);
  // Field picker draws from the page's value-backed fields when a page source is
  // chosen (relation or lookup), otherwise from the related entity's own fields.
  const relatedFieldOptions =
    relatedPageId != null ? selectedPage?.fields ?? [] : selectedRelation?.fields ?? [];

  // Sync form state whenever the dialog opens for a given field (or create).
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
      setDefaultValue(field.defaultValue ?? "");
      setDefaultToToday(field.defaultToToday ?? false);
      setOptions(normalizeSelectOptions(field.optionsJson));
      setSortOrder(field.sortOrder);
      setIsActive(field.isActive);
      setIsFilterable(field.isFilterable ?? false);
      setShowInTable(field.showInTable ?? true);
      setIsPinned(field.isPinned ?? false);
      setShowColumnTotal(field.showColumnTotal ?? false);
      setWrapText(field.wrapText ?? false);
      setTextDirection(field.textDirection ?? null);
      setTotalFillColor(field.totalFillColor ?? "");
      setTotalTextColor(field.totalTextColor ?? "");
      setPermissions(field.permissionsJson ?? {});
      {
        const src = field.fileConfigJson?.allowedSources;
        setAllowedSources(Array.isArray(src) && src.length > 0 ? src : ["server"]);
        setDriveFolderId(field.fileConfigJson?.driveFolderId ?? "");
        setLocalFolderId(field.fileConfigJson?.localFolderId ?? null);
        const tpl = (field.fileConfigJson?.nameTemplateJson ?? []) as DriveNameSection[];
        setNameTemplate(tpl);
        setNameTemplateEnabled(tpl.length > 0);
        setDocumentTypes(documentTypesToDrafts(field.fileConfigJson));
      }
      setAllowedRoleIds(
        Array.isArray(field.userConfigJson?.allowedRoleIds) ? field.userConfigJson!.allowedRoleIds : [],
      );
      setAllowCreateUser(field.userConfigJson?.allowCreate === true);
      setFormatRules(Array.isArray(field.formatRulesJson) ? field.formatRulesJson : []);
      setFormatInherit(Array.isArray(field.formatInheritJson) ? [...field.formatInheritJson] : []);
      setValidationRules(Array.isArray(field.validationRulesJson) ? field.validationRulesJson : []);
      setTextFormat(field.textFormatJson ?? {});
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
      setDependsOnFieldKey(field.dependencyConfigJson?.dependsOnFieldKey ?? "");
      setRelatedFilterFieldKey(field.dependencyConfigJson?.relatedFilterFieldKey ?? "");
      setIsKey(field.isKey ?? false);
      setLockAfterCreate(field.lockAfterCreate ?? false);
      setCopyRelationKey(field.copyValueConfigJson?.relationFieldKey ?? "");
      setCopySourceKey(field.copyValueConfigJson?.sourceFieldKey ?? "");
      setRelationId(field.relationConfigJson?.relationId ?? null);
      setSelectionMode(field.relationConfigJson?.selectionMode ?? "single");
      setShowRelationStatus(field.relationConfigJson?.showStatus ?? false);
      setAllowRelationCreate(field.relationConfigJson?.allowCreate ?? true);
      setCountSuffixJson(Object.fromEntries(Object.entries(field.relationConfigJson?.countSuffixJson ?? {}).map(([key, value]) => [key, value ?? ""])));
      setRelatedFieldKey(field.relationConfigJson?.relatedFieldKey ?? "");
      setWriteThrough(field.relationConfigJson?.writeThrough ?? false);
      setRelatedPageId(field.relationConfigJson?.relatedPageId ?? null);
      {
        // nextNumber in metadata is the actual DB counter.
        const cfg = readNumberingConfig(field);
        setNumPrefix(cfg.prefix);
        setNumNext(String(cfg.nextNumber));
        setNumDigits(String(cfg.minDigits));
        setDefaultSource(
          field.defaultValueSource === ERP_VAT_SOURCE ? ERP_VAT_SOURCE : "none",
        );
      }
    } else {
      setFieldKey("");
      setNameJson({});
      setDescJson({});
      setFieldType("text");
      setIsRequired(false);
      setDefaultValue("");
      setDefaultToToday(false);
      setTextFormat({});
      setOptions([]);
      setSortOrder(nextSortOrder);
      setIsActive(true);
      setIsFilterable(false);
      setShowInTable(true);
      setIsPinned(false);
      setShowColumnTotal(false);
      setWrapText(false);
      setTextDirection(null);
      setTotalFillColor("");
      setTotalTextColor("");
      setPermissions({});
      setAllowedSources(["server"]);
      setDriveFolderId("");
      setLocalFolderId(null);
      setNameTemplate([]);
      setNameTemplateEnabled(false);
      setDocumentTypes([]);
      setAllowedRoleIds([]);
      setAllowCreateUser(false);
      setFormatRules([]);
      setFormatInherit([]);
      setValidationRules([]);
      setFormula("");
      setFormulaTotalMode("sum");
      setFormulaSources([]);
      setGroupResult({ enabled: false, fields: [] });
      setFormulaDecimals("");
      setDisplayAffix("");
      setDisplayAffixPosition("after");
      setPercentMode("value");
      setPercentDecimals("");
      setDependsOnFieldKey("");
      setRelatedFilterFieldKey("");
      setIsKey(false);
      setLockAfterCreate(false);
      setCopyRelationKey("");
      setCopySourceKey("");
      setRelationId(null);
      setSelectionMode("single");
      setShowRelationStatus(false);
      setAllowRelationCreate(true);
      setCountSuffixJson({});
      setRelatedFieldKey("");
      setWriteThrough(false);
      setRelatedPageId(null);
      setNumPrefix("");
      setNumNext("1");
      setNumDigits("0");
      setDefaultSource("none");
    }
  }, [open, field, nextSortOrder]);

  const createMutation = useCreateEntityField({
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

  const updateMutation = useUpdateField({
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

  const deleteMutation = useDeleteField({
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

  const setRoleAccess = (roleId: number, access: FieldAccess | "inherit") => {
    setPermissions((prev) => {
      const next = { ...prev };
      if (access === "inherit") delete next[String(roleId)];
      else next[String(roleId)] = access;
      return next;
    });
  };

  // Auto-generate the system key from the name when left blank (mirrors the
  // entity-fields builder), so users no longer have to type a valid key by hand.
  const existingKeys = new Set(
    existingFields.filter((f: Field) => f.id !== field?.id).map((f: Field) => f.fieldKey),
  );
  const trimmedKey = fieldKey.trim();
  const nameForKey = (nameJson.en || nameJson.ru || nameJson.he || "").toString();
  const generatedKey = uniqueKey(slugifyKey(nameForKey) || "field", existingKeys);
  const keyFormatInvalid = trimmedKey !== "" && !FIELD_KEY_RE.test(trimmedKey);
  const manualKeyTaken = trimmedKey !== "" && existingKeys.has(trimmedKey);
  const effectiveKey = trimmedKey || generatedKey;

  // Fields a formula can reference: this entity's other columns, INCLUDING other
  // formula fields (a formula may use another formula's computed result). Exclude
  // self and any formula whose reference chain leads back to this field, so the
  // picker never offers a chip that would create a cycle (cycles resolve to null
  // at read time, but there is no reason to suggest one).
  const formulaExprByKey = new Map<string, string>(
    existingFields
      .filter((f: Field) => f.fieldType === "function")
      .map((f: Field) => [f.fieldKey, f.formulaConfigJson?.expression ?? ""]),
  );
  const formulaWouldCycle = (candidateKey: string): boolean => {
    if (!field) return false;
    const selfKey = field.fieldKey;
    const seen = new Set<string>();
    const stack = [candidateKey];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === selfKey) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const expr = formulaExprByKey.get(cur);
      if (expr) for (const m of expr.matchAll(/\{([^}]+)\}/g)) stack.push(m[1].trim());
    }
    return false;
  };
  const currentFormulaFields: FormulaFieldRef[] = existingFields
    .filter(
      (f: Field) => f.id !== field?.id && !(f.fieldType === "function" && formulaWouldCycle(f.fieldKey)),
    )
    .map((f: Field) => ({
      key: f.fieldKey,
      token: `entity:${entityId}.${f.fieldKey}`,
      label: ml(f.nameJson) || f.fieldKey,
      sourceLabel: t("fields.formulaCurrentEntity", "Текущая сущность"),
      sourceKind: "entity" as const,
    }));
  const resolvedFormulaSourceRefs = useFormulaSourceRefs(formulaSources);
  const formulaFields: FormulaFieldRef[] = [
    ...currentFormulaFields,
    ...resolvedFormulaSourceRefs.map((ref, index) => {
      const source = formulaSources[index];
      return {
        ...ref,
        sourceLabel: source.kind === "aggregate"
        ? t("fields.formulaLinkedData", "Связанные данные")
        : t("fields.formulaPageData", "Поля страницы"),
      };
    }),
  ];

  // Candidate parent fields for a dependency: any OTHER field whose own
  // dependency chain does NOT already lead back to this field (cycle guard).
  const dependsByKey = new Map<string, string | undefined>(
    existingFields.map((f: Field) => [f.fieldKey, f.dependencyConfigJson?.dependsOnFieldKey]),
  );
  const wouldCycle = (candidateKey: string): boolean => {
    if (!field) return false;
    const selfKey = field.fieldKey;
    const seen = new Set<string>();
    let cur: string | undefined = candidateKey;
    while (cur && !seen.has(cur)) {
      if (cur === selfKey) return true;
      seen.add(cur);
      cur = dependsByKey.get(cur);
    }
    return false;
  };
  const dependencyCandidates = existingFields.filter(
    (f: Field) => f.id !== field?.id && f.fieldType !== "function" && !wouldCycle(f.fieldKey),
  );

  // Sibling fields that can serve as a validation rule's "condition" field:
  // any OTHER stored field. Derived/computed types (function) and link-only
  // types (relation/lookup) hold no comparable scalar in valuesJson, so exclude
  // them — the server compares against the stored fieldKey → value map.
  const validationOtherFields: OtherField[] = existingFields
    .filter(
      (f: Field) =>
        f.id !== field?.id &&
        f.fieldType !== "function" &&
        f.fieldType !== "relation" &&
        f.fieldType !== "lookup",
    )
    .map((f: Field) => ({
      fieldKey: f.fieldKey,
      name: ml(f.nameJson) || f.fieldKey,
      fieldType: f.fieldType,
      options: Array.isArray(f.optionsJson) ? f.optionsJson : [],
    }));

  const isAutoNumber = fieldType === (AUTO_NUMBER_TYPE as FieldType);
  const vatSourceActive = supportsVatSource(fieldType) && defaultSource === ERP_VAT_SOURCE;
  const numberingDraft = { prefix: numPrefix, nextNumber: numNext, minDigits: numDigits };
  const numberingErrors = isAutoNumber ? validateNumberingDraft(numberingDraft, numText) : {};
  const numberingValid = Object.keys(numberingErrors).length === 0;
  const numberingPreview = isAutoNumber && numberingValid ? formatAutoNumber(draftToNumberingConfig(numberingDraft)) : null;

  const copySupported = COPY_DEST_TYPES.has(fieldType);
  const copyRelationCandidates = existingFields.filter(
    (f: Field) => f.id !== field?.id && isCopyRelationField(f),
  );
  const copyRelationField = copyRelationCandidates.find((f: Field) => f.fieldKey === copyRelationKey);
  const copySourceOptions = (
    relationOptions.find((o) => o.relationId === copyRelationField?.relationConfigJson?.relationId)?.fields ?? []
  ).filter((sf) => copySourceCompatible(sf.fieldType, fieldType));
  const copyIncomplete =
    copySupported && copyRelationKey !== "" && (!copyRelationField || !copySourceOptions.some((o) => o.key === copySourceKey));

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
      isRequired: fieldType === "activity" || isAutoNumber ? false : isRequired,
      // VAT source: never store a static default; the DB copies the ERP rate at INSERT.
      defaultValue: !isAutoNumber && !vatSourceActive && defaultValue.trim() ? defaultValue.trim() : null,
      defaultValueSource: vatSourceActive ? ERP_VAT_SOURCE : null,
      ...(isAutoNumber ? { numberingConfigJson: draftToNumberingConfig(numberingDraft) } : {}),
      defaultToToday: fieldType === "date" || fieldType === "datetime" ? defaultToToday : false,
      textFormatJson: fieldType === "text" || fieldType === "textarea" ? textFormat : {},
      optionsJson: options,
      permissionsJson: permissions,
      sortOrder,
      isActive,
      isFilterable: fieldType === "activity" || fieldType === "files" ? false : isFilterable,
      showInTable,
      isPinned,
      showColumnTotal:
        fieldType === "number" || fieldType === "function" || fieldType === "percent" ? showColumnTotal : false,
      wrapText,
      textDirection,
      totalFillColor:
        (fieldType === "number" || fieldType === "function" || fieldType === "percent") && showColumnTotal && totalFillColor
          ? totalFillColor
          : null,
      totalTextColor:
        (fieldType === "number" || fieldType === "function" || fieldType === "percent") && showColumnTotal && totalTextColor
          ? totalTextColor
          : null,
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
          : isFilesField({ fieldType })
            ? ({ documentTypes: draftsToDocumentTypes(documentTypes) } as NonNullable<Field["fileConfigJson"]>)
            : {},
      userConfigJson: fieldType === "user" ? { allowedRoleIds, allowCreate: allowCreateUser } : {},
      formatRulesJson: formatRules,
      // Only fully-specified sources are saved (entity picked; field sources
      // also need a fieldKey) — the server rejects incomplete ones.
      formatInheritJson: formatInherit.filter((s) =>
        s.kind === "status"
          ? s.entityId != null
          : s.kind === "pageField"
            ? s.pageId != null && !!s.fieldKey
            : s.entityId != null && !!s.fieldKey,
      ),
      validationRulesJson: validationRules,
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
      dependencyConfigJson:
        fieldType === "text" && dependsOnFieldKey
          ? { dependsOnFieldKey }
          : fieldType === "relation" && dependsOnFieldKey && relatedFilterFieldKey
            ? { dependsOnFieldKey, relatedFilterFieldKey }
            : {},
      relationConfigJson:
        fieldType === "lookup"
          ? relatedPageId != null
            ? // Page-source lookups are read-only — never carry write-through.
              { relationId, relatedFieldKey: relatedFieldKey || null, relatedPageId }
            : { relationId, relatedFieldKey: relatedFieldKey || null, writeThrough }
          : fieldType === "relation"
            ? relatedPageId != null
              ? // Page-source relation fields project a page-local field (read-only
                // display) while the link itself stays assignable.
                { relationId, relatedFieldKey: relatedFieldKey || null, relatedPageId, selectionMode, showStatus: showRelationStatus, allowCreate: allowRelationCreate, countSuffixJson }
              : { relationId, relatedFieldKey: relatedFieldKey || null, selectionMode, showStatus: showRelationStatus, allowCreate: allowRelationCreate, countSuffixJson }
            : {},
      copyValueConfigJson:
        copySupported && copyRelationKey && copySourceKey
          ? { relationFieldKey: copyRelationKey, sourceFieldKey: copySourceKey }
          : null,
      isKey:
        fieldType !== "file" && !isFilesField({ fieldType }) && fieldType !== "function" && fieldType !== "relation" && fieldType !== "lookup" && fieldType !== "created_at" && fieldType !== "activity" && !isAutoNumber
          ? isKey
          : false,
      lockAfterCreate:
        fieldType !== "file" &&
        !isFilesField({ fieldType }) &&
        fieldType !== "function" &&
        fieldType !== "lookup" &&
        fieldType !== "created_at" && fieldType !== "activity" && !isAutoNumber
          ? lockAfterCreate
          : false,
    };
    if (field) updateMutation.mutate({ id: field.id, data: payload });
    else createMutation.mutate({ entityId, data: payload });
  };

  const isPending = createMutation.isPending || updateMutation.isPending;
  const groupResultValid = fieldType !== "function" || !groupResult.enabled || groupResult.fields.length > 0;
  const relationIncomplete =
    (fieldType === "relation" || fieldType === "lookup") && (relationId == null || !relatedFieldKey);
  const documentTypesValid =
    !isFilesField({ fieldType }) || (documentTypes.length > 0 && documentTypes.every((d) => d.name.trim() !== ""));
  const hasName = Object.values(nameJson).some((v) => typeof v === "string" && v.trim() !== "");
  const canSubmit =
    !isPending && hasName && FIELD_KEY_RE.test(effectiveKey) && !manualKeyTaken && !keyFormatInvalid && !relationIncomplete && !copyIncomplete && groupResultValid && documentTypesValid && numberingValid;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{field ? t("fields.editTitle", "Редактировать поле") : t("fields.newTitle", "Новое поле")}</DialogTitle>
            <DialogDescription>
              {t("fields.dialogDesc", "Поле — это столбец данных сущности с типом, обязательностью и значением по умолчанию.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <MultilingualInput label={t("fields.name", "Название")} value={nameJson} onChange={setNameJson} required />
            <MultilingualInput label={t("fields.description", "Описание")} value={descJson} onChange={setDescJson} multiline />
            <TextDirectionSelect id="field-text-direction" value={textDirection} onChange={setTextDirection} />
            <div className="space-y-1.5">
              <Label>{t("fields.systemKey", "Системный ключ")}</Label>
              <Input
                value={fieldKey}
                onChange={(e) => setFieldKey(e.target.value)}
                placeholder="title"
                className="font-mono"
              />
              {manualKeyTaken ? (
                <p className="text-xs text-red-500">{t("fields.keyTaken", "Такой ключ уже используется в этой сущности.")}</p>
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
                    {FIELD_TYPES.filter(
                      (ft) =>
                        (ft.value !== "relation" && ft.value !== "lookup") ||
                        canUseRelation ||
                        fieldType === ft.value,
                    ).map((ft) => (
                      <SelectItem key={ft.value} value={ft.value}>{t(`fields.type.${ft.value}`, ft.value === "files" ? (MULTI_FILES_TYPE_LABEL as Record<string, string>)[lang] ?? ft.label : ft.label)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t("fields.sortOrder", "Порядок")}</Label>
                <Input type="number" value={sortOrder} onChange={(e) => setSortOrder(Number(e.target.value))} />
              </div>
            </div>
            {(fieldType === "relation" || fieldType === "lookup") && (
              <div className="rounded-md border border-slate-100 bg-slate-50/50 p-3 space-y-3">
                <p className="text-xs text-slate-500">
                  {fieldType === "lookup"
                    ? t(
                        "fields.lookupHint",
                        "Поле подстановки показывает значение из уже связанной записи (только для чтения). Выберите ту же связь, что и у связанного поля, и поле, значение которого нужно подставить.",
                      )
                    : t(
                        "fields.relationHint",
                        "Связанное поле показывает значение из единственной связанной записи. Доступны связи «один к одному» и «многие к одному», где эта сущность — источник.",
                      )}
                </p>
                <div className="space-y-1.5">
                  <Label>{t("fields.relation", "Связь")}</Label>
                  <Select
                    value={relationId != null ? String(relationId) : ""}
                    onValueChange={(v) => {
                      setRelationId(Number(v));
                      setRelatedFieldKey("");
                      setRelatedPageId(null);
                      setWriteThrough(false);
                    }}
                  >
                    <SelectTrigger><SelectValue placeholder={t("fields.relationPlaceholder", "Выберите связь")} /></SelectTrigger>
                    <SelectContent>
                      {relationFieldOptions.length === 0 ? (
                        <div className="px-2 py-1.5 text-xs text-slate-400">
                          {t("fields.noRelations", "Нет подходящих связей для этой сущности.")}
                        </div>
                      ) : (
                        relationFieldOptions.map((o) => (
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
                  <p className="text-xs text-muted-foreground">Эта сторона связи должна допускать несколько записей. Каждая выбранная запись сохраняется отдельно.</p>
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
                        setWriteThrough(false);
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
                    <p className="text-xs text-slate-400">
                      {t(
                        "fields.lookupSourceHint",
                        "Подстановка может брать значение из поля связанной сущности или из поля страницы связанной записи (только для чтения).",
                      )}
                    </p>
                  </div>
                )}
                {relationId != null && (
                  <div className="space-y-1.5">
                    <Label>
                      {relatedPageId != null
                        ? t("fields.relatedPageField", "Поле страницы")
                        : t("fields.relatedField", "Поле связанной сущности")}
                    </Label>
                    <Select value={relatedFieldKey} onValueChange={setRelatedFieldKey}>
                      <SelectTrigger><SelectValue placeholder={t("fields.relatedFieldPlaceholder", "Выберите поле")} /></SelectTrigger>
                      <SelectContent>
                        {relatedFieldOptions.map((f) => (
                          <SelectItem key={f.key} value={f.key}>{ml(f.label) || f.key}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {fieldType === "lookup" && relationId != null && relatedFieldKey && relatedPageId == null && (
                  <div className="space-y-1.5 border-t border-slate-100 pt-3">
                    <div className="flex items-center gap-2">
                      <Switch checked={writeThrough} onCheckedChange={setWriteThrough} id="fcd-lookup-write-through" />
                      <Label htmlFor="fcd-lookup-write-through">
                        {t("fields.lookupWriteThrough", "Разрешить редактирование исходной записи")}
                      </Label>
                    </div>
                    <p className="text-xs text-slate-400">
                      {t(
                        "fields.lookupWriteThroughHint",
                        "При клике по ячейке откроется окно исходной записи для редактирования (если у пользователя есть права на изменение исходной сущности).",
                      )}
                    </p>
                  </div>
                )}
                {fieldType === "relation" && relationId != null && relatedFieldKey && (
                  <div className="space-y-3 border-t border-slate-100 pt-3">
                    <div className="space-y-1.5">
                      <Label>{t("fields.dependsOn", "Зависит от поля")}</Label>
                      <Select
                        value={dependsOnFieldKey || "__none__"}
                        onValueChange={(v) => {
                          const nv = v === "__none__" ? "" : v;
                          setDependsOnFieldKey(nv);
                          if (!nv) setRelatedFilterFieldKey("");
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder={t("fields.dependsOnNone", "Не зависит")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">{t("fields.dependsOnNone", "Не зависит")}</SelectItem>
                          {dependencyCandidates.map((f: Field) => (
                            <SelectItem key={f.id} value={f.fieldKey}>
                              {ml(f.nameJson) || f.fieldKey}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {dependsOnFieldKey && (
                      <div className="space-y-1.5">
                        <Label>
                          {t("fields.relatedFilterField", "Поле фильтрации в связанной сущности")}
                        </Label>
                        <Select
                          value={relatedFilterFieldKey || "__none__"}
                          onValueChange={(v) => setRelatedFilterFieldKey(v === "__none__" ? "" : v)}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder={t("fields.relatedFilterFieldPlaceholder", "Выберите поле")} />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">{t("fields.relatedFilterNone", "Без фильтра")}</SelectItem>
                            {(selectedRelation?.fields ?? []).map((f) => (
                              <SelectItem key={f.key} value={f.key}>{ml(f.label) || f.key}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">
                          {t(
                            "fields.relatedFilterHint",
                            "Список связанных записей будет сужен до тех, у кого это поле совпадает со значением родительского поля в текущей строке.",
                          )}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {fieldType === "select" && (
              <SelectOptionsEditor
                value={options}
                onChange={setOptions}
                t={t}
                statuses={statuses}
                usage={optionUsage}
              />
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
                  <Label htmlFor="fcd-percent-decimals">
                    {t("fields.percentDecimals", "Знаков после запятой (округление)")}
                  </Label>
                  <Input
                    id="fcd-percent-decimals"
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
            {fieldType === "file" && (
              <div className="space-y-2">
                <FileDestinationSettings
                  t={t}
                  entityId={entityId}
                  idPrefix="fcd-src"
                  allowedSources={allowedSources}
                  setAllowedSources={setAllowedSources}
                  localFolderId={localFolderId}
                  setLocalFolderId={setLocalFolderId}
                  driveFolderId={driveFolderId}
                  setDriveFolderId={setDriveFolderId}
                  nameTemplate={nameTemplate}
                  setNameTemplate={setNameTemplate}
                  nameTemplateEnabled={nameTemplateEnabled}
                  setNameTemplateEnabled={setNameTemplateEnabled}
                />
              </div>
            )}
            {isFilesField({ fieldType }) && (
              <DocumentTypesEditor t={t} entityId={entityId} value={documentTypes} onChange={setDocumentTypes} />
            )}
            {(fieldType === "text" || fieldType === "textarea") && (
              <div className="space-y-3 rounded-md border p-3">
                <Label>{t("fields.textFormat", "Формат значения")}</Label>
                <Select value={textFormat.mode ?? "any"} onValueChange={(mode) => setTextFormat({ ...textFormat, mode: mode as typeof textFormat.mode })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">{t("fields.textAny", "Любой текст")}</SelectItem>
                    <SelectItem value="digits">{t("fields.textDigits", "Только цифры")}</SelectItem>
                    <SelectItem value="code">{t("fields.textCode", "Номер / код")}</SelectItem>
                    <SelectItem value="mask">{t("fields.textMask", "Свой шаблон")}</SelectItem>
                  </SelectContent>
                </Select>
                {textFormat.mode === "mask" && <>
                  <Input aria-label="Шаблон значения" placeholder="AA-######" maxLength={200} value={textFormat.mask ?? ""} onChange={e => setTextFormat({ ...textFormat, mask: e.target.value })} />
                  <p className="text-xs text-muted-foreground"># — цифра, A — буква, * — буква или цифра. Остальные символы должны совпадать точно.</p>
                </>}
                {textFormat.mode === "code" && <p className="text-xs text-muted-foreground">Буквы, цифры и разделители - / _. Без пробелов и ссылок. Например: ORD-004525.</p>}
                <Label>{t("fields.textMaxLength", "Максимальное количество символов")}</Label>
                <Input type="number" min={1} max={10000} value={textFormat.maxLength ?? ""} placeholder="Без ограничения" onChange={e => setTextFormat({ ...textFormat, maxLength: e.target.value ? Number(e.target.value) : undefined })} />
                <Label>{t("fields.textExample", "Пример правильного значения для сообщения об ошибке")}</Label>
                <Input maxLength={200} value={textFormat.example ?? ""} placeholder="ORD-004525" onChange={e => setTextFormat({ ...textFormat, example: e.target.value })} />
              </div>
            )}
            {fieldType === "user" && (
              <div className="space-y-2">
                <Label>{t("fields.userRoles", "Доступные роли пользователей")}</Label>
                <p className="text-xs text-slate-400">
                  {t("fields.userRolesHint", "Ограничьте выбор пользователями указанных ролей. Если ничего не выбрано — доступны все пользователи.")}
                </p>
                {roles.length === 0 ? (
                  <p className="text-xs text-slate-400">{t("fields.noRoles", "Нет ролей для настройки.")}</p>
                ) : (
                  <div className="space-y-1.5 pt-1">
                    {roles.map((role: Role) => {
                      const checked = allowedRoleIds.includes(role.id);
                      return (
                        <div key={role.id} className="flex items-center gap-2">
                          <Switch
                            id={`fcd-role-${role.id}`}
                            checked={checked}
                            onCheckedChange={(on) =>
                              setAllowedRoleIds((prev) =>
                                on ? [...prev, role.id] : prev.filter((x) => x !== role.id),
                              )
                            }
                          />
                          <Label htmlFor={`fcd-role-${role.id}`}>{ml(role.nameJson)}</Label>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className="flex items-start gap-2 pt-2 border-t border-slate-100 mt-2">
                  <Switch
                    id="fcd-user-allow-create"
                    checked={allowCreateUser}
                    onCheckedChange={setAllowCreateUser}
                  />
                  <div className="space-y-0.5">
                    <Label htmlFor="fcd-user-allow-create">
                      {t("fields.userAllowCreate", "Разрешить создание новых пользователей")}
                    </Label>
                    <p className="text-xs text-slate-400">
                      {t("fields.userAllowCreateHint", "Добавляет в выпадающий список действие для создания нового пользователя. Создавать пользователей сможет любой, у кого есть право редактировать записи. Роль создаваемого пользователя ограничена выбранными выше ролями; назначить административную (привилегированную) роль через поле нельзя.")}
                    </p>
                  </div>
                </div>
              </div>
            )}
            {fieldType === "function" && (
              <div className="space-y-3">
                <FormulaEditor value={formula} onChange={setFormula} fields={formulaFields}>
                  <FormulaSourceBuilder
                    currentEntityId={entityId}
                    currentFields={currentFormulaFields}
                    value={formulaSources}
                    onChange={setFormulaSources}
                  />
                </FormulaEditor>
                <FormulaGroupResultEditor
                  entityId={entityId}
                  value={groupResult}
                  onChange={setGroupResult}
                />
                <NumericDisplayFormatControls
                  idPrefix="fcd-formula"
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
            {fieldType === "number" && (
              <NumericDisplayFormatControls
                idPrefix="fcd-number"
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
            {fieldType === "text" && (
              <div className="space-y-1.5">
                <Label>{t("fields.dependsOn", "Зависит от поля")}</Label>
                <Select
                  value={dependsOnFieldKey || "__none__"}
                  onValueChange={(v) => setDependsOnFieldKey(v === "__none__" ? "" : v)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t("fields.dependsOnNone", "Не зависит")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">{t("fields.dependsOnNone", "Не зависит")}</SelectItem>
                    {dependencyCandidates.map((f: Field) => (
                      <SelectItem key={f.id} value={f.fieldKey}>
                        {ml(f.nameJson) || f.fieldKey}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {t(
                    "fields.dependsOnHint",
                    "Значения этого поля будут подсказываться из существующих записей с тем же родительским значением.",
                  )}
                </p>
              </div>
            )}
            {isAutoNumber && (
              <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3 space-y-3" data-testid="section-numbering">
                <p className="text-sm font-medium text-slate-700">{t("numbering.sectionTitle", numText.sectionTitle)}</p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="fcd-num-prefix" className="text-xs">{t("numbering.prefix", numText.prefix)}</Label>
                    <Input id="fcd-num-prefix" data-testid="input-numbering-prefix" value={numPrefix} maxLength={24} onChange={(e) => setNumPrefix(e.target.value)} className="font-mono" />
                    {numberingErrors.prefix && <p className="text-xs text-red-500">{t("numbering.errPrefix", numberingErrors.prefix)}</p>}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="fcd-num-next" className="text-xs">{t("numbering.nextNumber", numText.nextNumber)}</Label>
                    <Input id="fcd-num-next" data-testid="input-numbering-next" inputMode="numeric" value={numNext} onChange={(e) => setNumNext(e.target.value)} className="font-mono" />
                    {numberingErrors.nextNumber && <p className="text-xs text-red-500">{t("numbering.errNext", numberingErrors.nextNumber)}</p>}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="fcd-num-digits" className="text-xs">{t("numbering.minDigits", numText.minDigits)}</Label>
                    <Input id="fcd-num-digits" data-testid="input-numbering-digits" inputMode="numeric" value={numDigits} onChange={(e) => setNumDigits(e.target.value)} className="font-mono" />
                    {numberingErrors.minDigits && <p className="text-xs text-red-500">{t("numbering.errDigits", numberingErrors.minDigits)}</p>}
                  </div>
                </div>
                {numberingPreview && (
                  <p className="text-xs text-slate-600" data-testid="text-numbering-preview">
                    {t("numbering.preview", numText.preview)}: <span className="font-mono">{numberingPreview}</span>
                  </p>
                )}
                <p className="text-xs text-slate-400">{t("numbering.previewHint", numText.previewHint)}</p>
              </div>
            )}
            {supportsVatSource(fieldType) && (
              <div className="space-y-1.5">
                <Label>{t("numbering.defaultSource", numText.defaultSource)}</Label>
                <Select value={defaultSource} onValueChange={(v) => setDefaultSource(v as "none" | typeof ERP_VAT_SOURCE)}>
                  <SelectTrigger data-testid="select-default-source"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("numbering.defaultSourceNone", numText.defaultSourceNone)}</SelectItem>
                    <SelectItem value={ERP_VAT_SOURCE}>{t("numbering.defaultSourceVat", numText.defaultSourceVat)}</SelectItem>
                  </SelectContent>
                </Select>
                {vatSourceActive && <p className="text-xs text-slate-400">{t("numbering.defaultSourceHint", numText.defaultSourceHint)}</p>}
              </div>
            )}
            {fieldType !== "function" && fieldType !== "relation" && fieldType !== "lookup" && !isAutoNumber && !vatSourceActive && (
              <div className="space-y-1.5">
                <Label>{t("fields.defaultValue", "Значение по умолчанию")}</Label>
                {isDateType(fieldType) ? (
                  <DateDefaultControl kind={fieldType} value={defaultValue} today={defaultToToday}
                    onValue={setDefaultValue} onToday={setDefaultToToday} />
                ) : (
                  <Input value={defaultValue} onChange={(e) => setDefaultValue(e.target.value)} placeholder="—" />
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
              <div className="flex items-center gap-2">
                <Switch checked={fieldType === "activity" || isAutoNumber ? false : isRequired} disabled={fieldType === "activity" || isAutoNumber} onCheckedChange={setIsRequired} id="fcd-required" />
                <Label htmlFor="fcd-required">{t("fields.required", "Обязательное")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={isActive} onCheckedChange={setIsActive} id="fcd-active" />
                <Label htmlFor="fcd-active">{t("fields.active", "Активно")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={fieldType === "activity" || fieldType === "files" ? false : isFilterable} disabled={fieldType === "activity" || fieldType === "files"} onCheckedChange={setIsFilterable} id="fcd-filterable" />
                <Label htmlFor="fcd-filterable">{t("fields.filterable", "Участвует в фильтре")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={showInTable} onCheckedChange={setShowInTable} id="fcd-show-in-table" />
                <Label htmlFor="fcd-show-in-table">{t("fields.showInTable", "Показывать в таблице")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={isPinned} onCheckedChange={setIsPinned} id="fcd-pinned" />
                <Label htmlFor="fcd-pinned">{t("fields.pinColumn", "Закрепить при горизонтальной прокрутке")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={wrapText} onCheckedChange={setWrapText} id="fcd-wrap-text" />
                <Label htmlFor="fcd-wrap-text">{t("fields.wrapText", "Переносить текст в столбце на новую строку")}</Label>
              </div>
              {copySupported && (
                <div className="space-y-2 rounded-md border border-sky-200 bg-sky-50/50 p-3" data-testid="section-copy-value">
                  <div className="flex items-center gap-2">
                    <Switch
                      id="fcd-copy-enabled"
                      data-testid="switch-copy-value"
                      checked={copyRelationKey !== ""}
                      disabled={copyRelationCandidates.length === 0 && copyRelationKey === ""}
                      onCheckedChange={(on) => {
                        setCopyRelationKey(on ? copyRelationCandidates[0]?.fieldKey ?? "" : "");
                        setCopySourceKey("");
                      }}
                    />
                    <Label htmlFor="fcd-copy-enabled">{t("fields.copyValue", "Подстановка с сохранением")}</Label>
                  </div>
                  <p className="text-xs text-slate-500">
                    {copyRelationCandidates.length === 0 && copyRelationKey === ""
                      ? t("fields.copyValueNoRelations", "Нет подходящих связанных полей с одиночным выбором в этой сущности.")
                      : t("fields.copyValueHint", "При выборе записи в связанном поле значение копируется один раз и далее хранится и редактируется независимо. В сохранённой записи выбор и скопированные значения сохраняются сразу, как и обычное изменение связи.")}
                  </p>
                  {copyRelationKey !== "" && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label className="text-xs">{t("fields.copyValueRelation", "Связанное поле")}</Label>
                        <Select value={copyRelationKey} onValueChange={(v) => { setCopyRelationKey(v); setCopySourceKey(""); }}>
                          <SelectTrigger data-testid="select-copy-relation"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {copyRelationCandidates.map((f: Field) => (
                              <SelectItem key={f.id} value={f.fieldKey}>{ml(f.nameJson) || f.fieldKey}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">{t("fields.copyValueSource", "Поле-источник")}</Label>
                        <Select value={copySourceKey || undefined} onValueChange={setCopySourceKey}>
                          <SelectTrigger data-testid="select-copy-source">
                            <SelectValue placeholder={t("fields.copyValuePickSource", "Выберите поле")} />
                          </SelectTrigger>
                          <SelectContent>
                            {copySourceOptions.map((o) => (
                              <SelectItem key={o.key} value={o.key}>{ml(o.label) || o.key}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      {copyIncomplete && (
                        <p className="text-xs text-amber-700 sm:col-span-2" data-testid="text-copy-incomplete">
                          {copySourceOptions.length === 0
                            ? t("fields.copyValueNoSource", "В связанной сущности нет совместимых полей для этого типа.")
                            : t("fields.copyValueChooseSource", "Выберите совместимое поле-источник.")}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
              {fieldType !== "file" && fieldType !== "function" && fieldType !== "relation" && fieldType !== "lookup" && fieldType !== "created_at" && fieldType !== "activity" && (
                <div className="flex items-center gap-2">
                  <Switch checked={isAutoNumber ? false : isKey} disabled={isAutoNumber} onCheckedChange={setIsKey} id="fcd-is-key" data-testid="switch-is-key" />
                  <Label htmlFor="fcd-is-key">{t("fields.isKey", "Ключевое поле (уникальное)")}</Label>
                </div>
              )}
              {fieldType !== "file" && fieldType !== "function" && fieldType !== "lookup" && fieldType !== "created_at" && fieldType !== "activity" && (
                <div className="flex items-center gap-2">
                  <Switch checked={lockAfterCreate} onCheckedChange={setLockAfterCreate} id="fcd-lock-after-create" />
                  <Label htmlFor="fcd-lock-after-create">{t("fields.lockAfterCreate", "Запрет изменения после создания")}</Label>
                </div>
              )}
              {(fieldType === "number" || fieldType === "function" || fieldType === "percent") && (
                <div className="flex items-center gap-2">
                  <Switch checked={showColumnTotal} onCheckedChange={setShowColumnTotal} id="fcd-show-column-total" />
                  <Label htmlFor="fcd-show-column-total">
                    {fieldType === "percent"
                      ? t("fields.showColumnAvg", "Показывать среднее по колонке")
                      : t("fields.showColumnTotal", "Показывать сумму столбца")}
                  </Label>
                </div>
              )}
            </div>

            {(fieldType === "number" || fieldType === "function" || fieldType === "percent") && showColumnTotal && (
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

            <div className="border-t border-slate-100 pt-4">
              <FieldFormatRulesEditor
                fieldType={fieldType}
                options={options}
                users={formatRuleUsers}
                rules={formatRules}
                onChange={setFormatRules}
              />
            </div>

            <div className="border-t border-slate-100 pt-4">
              <FormatInheritEditor sources={formatInherit} onChange={setFormatInherit} />
            </div>

            <div className="border-t border-slate-100 pt-4">
              <FieldValidationRulesEditor
                selfType={fieldType}
                selfName={ml(nameJson) || effectiveKey}
                selfOptions={options}
                otherFields={validationOtherFields}
                users={userOptions}
                rules={validationRules}
                onChange={setValidationRules}
              />
            </div>

            <div className="border-t border-slate-100 pt-4 space-y-2">
              <Label>{t("fields.accessByRoles", "Доступ к полю по ролям")}</Label>
              <p className="text-xs text-slate-400">
                {t("fields.accessHint", "«По умолчанию» — поле наследует права роли на записи (изменение ⇒ редактирование, иначе просмотр). Суперадмины видят и редактируют всё.")}
              </p>
              {roles.length === 0 ? (
                <p className="text-xs text-slate-400">{t("fields.noRoles", "Нет ролей для настройки.")}</p>
              ) : (
                <div className="space-y-2 pt-1">
                  {roles.map((role: Role) => (
                    <div key={role.id} className="flex items-center justify-between gap-3">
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
                  ))}
                </div>
              )}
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
              <Button onClick={handleSubmit} disabled={!canSubmit} className="bg-blue-600 hover:bg-blue-700" data-testid="button-field-submit">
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

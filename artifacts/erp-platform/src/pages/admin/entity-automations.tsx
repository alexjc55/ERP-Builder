import { normalizeDocumentTypes } from "@/lib/multiFiles";
import { AutomationRunDetails } from "@/components/AutomationRunDetails";
import { useState, useEffect, useCallback, type ReactElement } from "react";
import { useParams, useLocation } from "wouter";
import { RecordTagPicker } from "@/components/RecordTagPicker";
import { useListTags } from "@workspace/api-client-react";
import { WebhookTestButton } from "@/components/WebhookTestButton";
import { WebhookFieldSelector } from "@/components/WebhookFieldSelector";
import {
  useListEntityAutomationFolders,
  getListEntityAutomationFoldersQueryKey,
  useCreateEntityAutomationFolder,
  useUpdateAutomationFolder,
  useDeleteAutomationFolder,
  useReorderAutomationFolders,
  type AutomationFolder,
  useListEntityAutomations,
  useCreateEntityAutomation,
  useUpdateAutomation,
  useDeleteAutomation,
  useReorderAutomations,
  useListEntityAutomationRuns,
  getListEntityAutomationRunsQueryKey,
  useListEntityStatuses,
  useListEntityRelations, getListEntityRelationsQueryKey,
  getListEntityStatusesQueryKey,
  useListEntityFields,
  getListEntityFieldsQueryKey,
  useListEntities,
  useListUserOptions,
  useGetEntityRelatedCandidates,
  useListPages,
  useListPageFields,
  getListPageFieldsQueryKey,
  useListDocumentTemplates,
  getListDocumentTemplatesQueryKey,
  useListGoogleDriveFolders,
  useListLocalFolders,
  getListGoogleDriveFoldersQueryKey,
  getListLocalFoldersQueryKey,
  type Automation,
  type AutomationTrigger,
  type AutomationCondition,
  type AutomationAction,
  type AutomationMapping,
  type AutomationConditionOperator,
  type AutomationTriggerType,
  type AutomationActionType,
  type Status,
  type Field,
  type Entity,
  type Page,
  type PageField,
  type UserOption,
  type MultilingualText,
  getGetTransferPolicyQueryKey,
} from "@workspace/api-client-react";
import {
  TransferConfigEditor, EMPTY_TRANSFER_DRAFT, transferConfigFromDraft, transferDraftFromConfig, type TransferDraft,
} from "@/components/TransferConfigEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { MultilingualInput } from "@/components/MultilingualInput";
import { CreateRecordLinkOptions, type CopyLinesDraft } from "@/components/automations/CreateRecordLinkOptions";
import { CompactStatus } from "@/components/CompactStatus";
import { DriveNameTemplateEditor } from "@/components/DriveNameTemplateEditor";
import { validDocumentFilenameTemplate, type DriveNameSection } from "@/lib/driveNaming";
import { FormulaEditor } from "@/components/FormulaEditor";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  Trash2,
  ArrowLeft,
  Zap,
  X,
  ChevronUp,
  ChevronDown,
  History,
  CheckCircle2,
  XCircle,
  MinusCircle,
  ChevronsUpDown,
  AlertTriangle,
  ArrowRightLeft,
} from "lucide-react";
import { useML, useT, useLang } from "@/lib/i18n";
import { usePagePathLabel } from "@/lib/pagePath";
import { normalizeSelectOptions } from "@/lib/selectOptions";
import { filterUserOptionsByRoles } from "@/lib/userFieldRoles";
import { ActivityTriggerHint, ActivityTriggerOptions } from "@/components/automation/ActivityTriggerOptions";
import { RecipientActionEditor } from "@/components/automation/RecipientActionEditor";
import {
  applyMonitor, buildRecipientAction, emptyMonitor, emptyRecipients, isMonitorTrigger, monitorFromTrigger, recipientsFromAction,
  type MonitorDraft, type MonitorError, type RecipientDraft, type RecipientError,
} from "@/lib/activityAutomation";

type MLValue = { ru?: string; en?: string; he?: string };
type FilenameTemplate = string | { sections: DriveNameSection[] };

/** Sentinel for the record's status pseudo-field in conditions. */
const STATUS_KEY = "__status__";
/** Special update-match key: the candidate row IS the triggering record (eq/neq, no value). */
const RECORD_KEY = "__record_id__";
/** Sentinel for the "any" status wildcard in status_changed trigger selects. */
const ANY = "__any__";

/** Keep the closed control compact; show server-filtered tag captions only in its menu. */
function StatusDropdownOption({ status, ml }: {
  status: Status;
  ml: (value: MultilingualText | string | null | undefined) => string;
}) {
  const label = ml(status.nameJson);
  return (
    <SelectItem value={String(status.id)} textValue={label}>
      <CompactStatus name={label} displayTags={status.displayTags} ml={ml} nameJson={status.nameJson} />
    </SelectItem>
  );
}

type ConditionDraft = {
  fieldKey: string;
  operator: AutomationConditionOperator;
  value: string;
  /** "literal" = fixed value; "field" = read from the triggering record's field. */
  valueSource: "literal" | "field";
  valueFieldKey: string;
  /** "entity" = the triggering record's own field; "page" = a page-local field on a mirror page. */
  fieldSource: "entity" | "page";
  /** The mirror page whose page-field to read when fieldSource is "page". */
  pageId: string;
};
type MappingDraft = {
  targetFieldKey: string;
  sourceType: "literal" | "field" | "combined";
  value: string;
  sourceFieldKey: string;
  /** For sourceType "field": "entity" = triggering record's field; "page" = a page-local field. */
  sourceFieldSource: "entity" | "page";
  /** The mirror page to read from when sourceFieldSource is "page". */
  sourcePageId: string;
  /** Where the value is written (update_records_where only): "entity" field or "page" field. */
  targetFieldSource: "entity" | "page";
  /** The mirror page (of the target entity) to write to when targetFieldSource is "page". */
  targetPageId: string;
};
type ActionDraft = {
  type: AutomationActionType;
  relationId: string;
  relationDirection: "forward" | "reverse" | "";
  blockingRelationIds?: number[];
  fieldKey: string;
  value: string;
  statusId: string;
  targetEntityId: string;
  mapping: MappingDraft[];
  match: ConditionDraft[];
  url: string;
  includeRecord: boolean;
  selectedFields?: string[];
  webhookLanguage: "ru" | "en" | "he";
  /** For set_field: "entity" = triggering record's field; "page" = a page-local field on a mirror page. */
  targetFieldSource: "entity" | "page";
  /** The mirror page to write to when targetFieldSource is "page". */
  targetPageId: string;
  /** Transient (not persisted): explicit ack that an empty-match update hits ALL records. */
  confirmAllRecords: boolean;
  /** Published document-template revision used by generate_document. */
  revisionId: string;
  outputFormat: "docx" | "pdf";
  destination: "local" | "gdrive";
  localFolderId: string;
  driveFolderId: string;
  targetFileFieldKey: string;
  targetDocumentTypeId: string;
  filenameTemplate: FilenameTemplate;
  overwrite: "replace" | "error";
  /** notify / create_task: message, task template and recipients. */
  recipients: RecipientDraft;
  /** create_record: relation field of the new record linked back to the triggering record. */
  linkBackFieldKey: string;
  /** create_record: copy the triggering record's positions. */
  copyLines: CopyLinesDraft | null;
};

function extractError(err: unknown): string {
  if (err && typeof err === "object" && "response" in err) {
    const r = (err as { response?: { data?: { error?: string } } }).response;
    if (r?.data?.error) return r.data.error;
  }
  return String(err);
}

const OPERATORS: { value: AutomationConditionOperator; label: string }[] = [
  { value: "eq", label: "равно" },
  { value: "neq", label: "не равно" },
  { value: "contains", label: "содержит" },
  { value: "gt", label: ">" },
  { value: "lt", label: "<" },
  { value: "gte", label: "≥" },
  { value: "lte", label: "≤" },
  { value: "empty", label: "пусто" },
  { value: "notEmpty", label: "не пусто" },
];

const TRIGGER_TYPES: { value: AutomationTriggerType; labelKey: string; label: string }[] = [
  { value: "record_created", labelKey: "auto.trig.record_created", label: "Создание записи" },
  { value: "record_created_or_status_changed", labelKey: "auto.trig.record_created_or_status_changed", label: "Создание записи или смена статуса" },
  { value: "record_updated", labelKey: "auto.trig.record_updated", label: "Изменение записи" },
  { value: "field_changed", labelKey: "auto.trig.field_changed", label: "Изменение поля" },
  { value: "status_changed", labelKey: "auto.trig.status_changed", label: "Смена статуса" },
  { value: "date_reached", labelKey: "auto.trig.date_reached", label: "Наступление даты" },
  { value: "page_field_changed", labelKey: "auto.trig.page_field_changed", label: "Изменение поля страницы" },
  { value: "activity_logged", labelKey: "auto.trig.activity_logged", label: "Записана активность (звонок, письмо, встреча, заметка)" },
  { value: "task_completed", labelKey: "auto.trig.task_completed", label: "Задача выполнена" },
  { value: "inactivity", labelKey: "auto.trig.inactivity", label: "Нет активности N дней (по расписанию)" },
  { value: "status_age", labelKey: "auto.trig.status_age", label: "В статусе дольше N дней (по расписанию)" },
  { value: "task_due", labelKey: "auto.trig.task_due", label: "Срок задачи (по расписанию)" },
  { value: "manual_button", labelKey: "auto.trig.manual_button", label: "Нажатие кнопки в карточке записи" },
  { value: "status_transition_requested" as AutomationTriggerType, labelKey: "auto.trig.status_transition_requested", label: "Запрошена смена статуса (интерактивный перенос)" },
];

/** BEFORE-transition trigger: its only action is one interactive transfer_records. */
const INTERACTIVE_TRIGGER = "status_transition_requested" as AutomationTriggerType;
const TRANSFER_ACTION = "transfer_records" as AutomationActionType;
type TransferAction = AutomationAction & { transferConfig?: Parameters<typeof transferDraftFromConfig>[0] };

function interactiveStrings(lang: string) {
  if (lang === "en") return {
    trigger: "Status change requested (interactive transfer)",
    action: "Interactive record transfer",
    title: "Interactive transfer",
    intro: "Runs before a manual status change. When a user moves a record to the transfer status and the conditions match the record as it is before the change, a transfer dialog opens instead of a plain status update.",
    actor: "Runs as the requesting user with their permissions, not as SYSTEM.",
    oneRule: "Only one interactive transfer rule per entity is supported. It is the only action of the rule; other actions are not available for this trigger.",
    enabledNote: "The rule's active switch enables or disables the transfer.",
    duplicate: "This entity already has an interactive transfer rule. Edit that rule instead.",
    invalid: "Fill in all required transfer settings",
  };
  if (lang === "he") return {
    trigger: "התבקש שינוי סטטוס (העברה אינטראקטיבית)",
    action: "העברת רשומות אינטראקטיבית",
    title: "העברה אינטראקטיבית",
    intro: "פועל לפני שינוי סטטוס ידני. כאשר משתמש מעביר רשומה לסטטוס ההעברה והתנאים מתקיימים על הרשומה כפי שהיא לפני השינוי, נפתח חלון העברה במקום עדכון סטטוס רגיל.",
    actor: "מתבצע בשם המשתמש המבקש ובהרשאותיו, לא בשם SYSTEM.",
    oneRule: "נתמך כלל העברה אינטראקטיבי אחד בלבד לכל ישות. זו הפעולה היחידה בכלל; פעולות אחרות אינן זמינות לטריגר זה.",
    enabledNote: "מתג הפעילות של הכלל מפעיל או מכבה את ההעברה.",
    duplicate: "לישות זו כבר קיים כלל העברה אינטראקטיבי. ערכו את הכלל הקיים.",
    invalid: "יש למלא את כל הגדרות ההעברה הנדרשות",
  };
  return {
    trigger: "Запрошена смена статуса (интерактивный перенос)",
    action: "Интерактивный перенос записей",
    title: "Интерактивный перенос",
    intro: "Срабатывает до ручной смены статуса. Когда пользователь переводит запись в статус переноса и условия выполняются для записи в состоянии до смены, вместо обычной смены статуса открывается диалог переноса.",
    actor: "Выполняется от имени запросившего пользователя с его правами, а не от SYSTEM.",
    oneRule: "Поддерживается только одно правило интерактивного переноса на сущность. Это единственное действие правила; другие действия для этого триггера недоступны.",
    enabledNote: "Переключатель активности правила включает или отключает перенос.",
    duplicate: "У этой сущности уже есть правило интерактивного переноса. Отредактируйте его.",
    invalid: "Заполните все обязательные настройки переноса",
  };
}

const ACTION_TYPES: { value: AutomationActionType; labelKey: string; label: string }[] = [
  { value: "set_field", labelKey: "auto.act.set_field", label: "Установить поле" },
  { value: "add_label", labelKey: "auto.act.add_label", label: "Добавить ярлык записи" },
  { value: "remove_label", labelKey: "auto.act.remove_label", label: "Удалить ярлык записи" },
  { value: "change_status", labelKey: "auto.act.change_status", label: "Сменить статус" },
  { value: "archive_related_if_all", labelKey: "auto.act.archiveParent", label: "Архивировать родителя по статусу всех записей" },
  { value: "set_related_status", labelKey: "auto.act.set_related_status", label: "Сменить статус связанных записей" },
  { value: "create_record", labelKey: "auto.act.create_record", label: "Создать запись" },
  { value: "update_records_where", labelKey: "auto.act.update_records_where", label: "Обновить записи (по условию)" },
  { value: "webhook", labelKey: "auto.act.webhook", label: "Webhook" },
  { value: "generate_document", labelKey: "auto.act.generate_document", label: "Generate document" },
  { value: "notify", labelKey: "auto.act.notify", label: "Уведомление во входящие ERP" },
  { value: "create_task", labelKey: "auto.act.create_task", label: "Создать задачу по записи" },
];

function noValueOp(op: AutomationConditionOperator): boolean {
  return op === "empty" || op === "notEmpty";
}

function emptyAction(defaultFieldKey: string): ActionDraft {
  return {
    type: "set_field",
    relationId: "",
    relationDirection: "",
    fieldKey: defaultFieldKey,
    value: "",
    statusId: "",
    targetEntityId: "",
    mapping: [],
    match: [],
    url: "",
    includeRecord: true,
    webhookLanguage: "ru",
    targetFieldSource: "entity",
    targetPageId: "",
    confirmAllRecords: false,
    revisionId: "",
    outputFormat: "docx",
    destination: "local",
    localFolderId: "",
    driveFolderId: "",
    targetFileFieldKey: "",
    targetDocumentTypeId: "",
    filenameTemplate: { sections: [{ kind: "text", text: "document" }] },
    overwrite: "replace",
    recipients: emptyRecipients(),
    linkBackFieldKey: "",
    copyLines: null,
  };
}

/**
 * Value control for a `relation`/`lookup` condition field. A relation condition
 * compares against the LINKED record's projected value (`relatedFieldKey`) — the
 * same value the records-query relation filter matches on — not a record id. So
 * this offers a searchable dropdown of the available linked values (candidate
 * labels) for the owning entity's relation field, while still letting the admin
 * commit a free-typed value (needed for `contains`/`starts_with`-style matches).
 */
function RelationValueControl({
  entityId,
  fieldKey,
  value,
  onChange,
  t,
}: {
  entityId: number;
  fieldKey: string;
  value: string;
  onChange: (v: string) => void;
  t: (k: string, d: string) => string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<{ id: number; label: string; value?: string }[]>([]);
  const fetchCandidates = useGetEntityRelatedCandidates().mutateAsync;

  // Fetch on mount (q empty) as well as while open: a projected `user` field
  // emits the user id as the stored value, so the candidate list is also needed
  // to resolve that id back to a display name for the collapsed trigger.
  useEffect(() => {
    let cancelled = false;
    const h = setTimeout(() => {
      fetchCandidates({ entityId, data: { fieldKey, q: search.trim() || undefined, ignoreDependency: true } })
        .then((res) => {
          if (!cancelled) setCandidates(res.candidates ?? []);
        })
        .catch(() => {
          if (!cancelled) setCandidates([]);
        });
    }, open ? 200 : 0);
    return () => {
      cancelled = true;
      clearTimeout(h);
    };
  }, [open, search, entityId, fieldKey, fetchCandidates]);

  // Options carry a matching value (what the condition stores) distinct from the
  // display label; for non-user projections value === label. Dedupe by value.
  const options: { value: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const v = c.value ?? c.label;
    if (v === "" || seen.has(v)) continue;
    seen.add(v);
    options.push({ value: v, label: c.label });
  }
  const selectedLabel = options.find((o) => o.value === value)?.label ?? value;
  const trimmed = search.trim();
  const showFreeValue =
    trimmed !== "" && !options.some((o) => o.label.toLowerCase() === trimmed.toLowerCase());

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          className="flex-1 justify-between font-normal min-w-0"
        >
          <span className="truncate">{selectedLabel || t("auto.pickValue", "Выберите значение")}</span>
          <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="p-0 w-[260px]" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={t("auto.searchValue", "Поиск значения…")}
          />
          <CommandList>
            <CommandEmpty>{t("auto.noValues", "Значения не найдены")}</CommandEmpty>
            {showFreeValue && (
              <CommandGroup>
                <CommandItem
                  value={`__free__${trimmed}`}
                  onSelect={() => {
                    onChange(trimmed);
                    setOpen(false);
                  }}
                >
                  {t("auto.useTyped", "Использовать")}: «{trimmed}»
                </CommandItem>
              </CommandGroup>
            )}
            {options.length > 0 && (
              <CommandGroup>
                {options.map((o) => (
                  <CommandItem
                    key={o.value}
                    value={o.value}
                    onSelect={() => {
                      onChange(o.value);
                      setOpen(false);
                    }}
                  >
                    {o.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export default function EntityAutomationsPage() {
  const {data:globalTags=[]}=useListTags();
  const params = useParams();
  const entityId = Number(params.entityId);
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const ml = useML();
  const t = useT();
  const pageLabel = usePagePathLabel();
  const { lang } = useLang();
  const is = interactiveStrings(lang);
  const [transferDraft, setTransferDraft] = useState<TransferDraft>(EMPTY_TRANSFER_DRAFT);
  const [transferTouched, setTransferTouched] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Automation | null>(null);
  const [toDelete, setToDelete] = useState<Automation | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<AutomationFolder | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<AutomationFolder | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<number>>(new Set());

  const [nameJson, setNameJson] = useState<MLValue>({});
  const [folderIdForm, setFolderIdForm] = useState<string>("none");
  const [isActive, setIsActive] = useState(true);
  const [triggerType, setTriggerType] = useState<AutomationTriggerType>("record_created");
  const [trigFieldKey, setTrigFieldKey] = useState("");
  const [trigFrom, setTrigFrom] = useState<string>(ANY);
  const [trigTo, setTrigTo] = useState<string>(ANY);
  const [trigOffset, setTrigOffset] = useState("0");
  const [trigButtonLabel, setTrigButtonLabel] = useState<MultilingualText>({ ru: "", en: "", he: "" });
  const [trigRunOn, setTrigRunOn] = useState<"button" | "card_save">("button");
  const [trigPageId, setTrigPageId] = useState<string>("");
  const [trigPageFieldKey, setTrigPageFieldKey] = useState<string>("");
  const [conditions, setConditions] = useState<ConditionDraft[]>([]);
  const [conditionConjunction, setConditionConjunction] = useState<"and" | "or">("and");
  const [actions, setActions] = useState<ActionDraft[]>([]);
  const [monitor, setMonitor] = useState<MonitorDraft>(emptyMonitor);
  const [monitorError, setMonitorError] = useState<MonitorError | null>(null);

  const { data: entities = [] } = useListEntities();
  const entity = entities.find((e: Entity) => e.id === entityId);

  // Page-local fields exist only on MIRROR pages of THIS entity; those pages are
  // the only valid targets/sources for page-field trigger/condition/set/mapping.
  const { data: allPages = [] } = useListPages();
  const mirrorPages = (allPages as Page[]).filter((p) => p.mirrorEntityId === entityId);

  const { data: automations = [], isLoading } = useListEntityAutomations(entityId);
  const { data: folders = [], isLoading: foldersLoading } = useListEntityAutomationFolders(entityId);
  const { data: statuses = [] } = useListEntityStatuses(entityId);
  const { data: allFields = [] } = useListEntityFields(entityId);
  const { data: userOptions = [] } = useListUserOptions();
  const { data: runs = [] } = useListEntityAutomationRuns(entityId, {
    query: { enabled: historyOpen, queryKey: getListEntityAutomationRunsQueryKey(entityId) },
  });

  const fields = [...allFields]
    .filter((f: Field) => f.isActive)
    .sort((a: Field, b: Field) => a.sortOrder - b.sortOrder);
  const fieldByKey = new Map(fields.map((f: Field) => [f.fieldKey, f]));
  const statusById = new Map(statuses.map((s: Status) => [s.id, s]));
  const dateFields = fields.filter((f: Field) => f.fieldType === "date" || f.fieldType === "datetime");

  // Target entity fields are fetched per-ActionCard; cache them here so the
  // submit handler can coerce literal mapping values + match conditions by the
  // target field's type (server validates real number/boolean, not strings).
  const [targetFieldsCache, setTargetFieldsCache] = useState<Record<number, Field[]>>({});
  const cacheTargetFields = useCallback((eid: number, flds: Field[]) => {
    setTargetFieldsCache((prev) => {
      const existing = prev[eid];
      if (existing && existing.length === flds.length && existing.every((f, i) => f.fieldKey === flds[i].fieldKey && f.fieldType === flds[i].fieldType)) return prev;
      return { ...prev, [eid]: flds };
    });
  }, []);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: [`/api/entities/${entityId}/automations`] });
    // The transfer gate reads the effective policy derived from the interactive rule.
    queryClient.invalidateQueries({ queryKey: getGetTransferPolicyQueryKey(entityId) });
  };
  const invalidateFolders = () => {
    queryClient.invalidateQueries({ queryKey: getListEntityAutomationFoldersQueryKey(entityId) });
  };

  const createFolderMutation = useCreateEntityAutomationFolder({
    mutation: {
      onSuccess: () => { toast({ title: t("auto.folderCreated", "Папка создана") }); setFolderDialogOpen(false); invalidateFolders(); },
      onError: (err: unknown) => toast({ title: t("auto.createError", "Ошибка создания"), description: extractError(err), variant: "destructive" }),
    },
  });
  const updateFolderMutation = useUpdateAutomationFolder({
    mutation: {
      onSuccess: () => { toast({ title: t("auto.folderUpdated", "Папка переименована") }); setFolderDialogOpen(false); invalidateFolders(); },
      onError: (err: unknown) => toast({ title: t("auto.updateError", "Ошибка обновления"), description: extractError(err), variant: "destructive" }),
    },
  });
  const deleteFolderMutation = useDeleteAutomationFolder({
    mutation: {
      onSuccess: () => { toast({ title: t("auto.folderDeleted", "Папка удалена") }); setFolderToDelete(null); invalidateFolders(); invalidate(); },
      onError: () => toast({ title: t("auto.deleteError", "Ошибка удаления"), variant: "destructive" }),
    },
  });
  const reorderFoldersMutation = useReorderAutomationFolders({
    mutation: {
      onSuccess: () => invalidateFolders(),
      onError: () => toast({ title: t("auto.reorderError", "Ошибка изменения порядка"), variant: "destructive" }),
    },
  });

  const createMutation = useCreateEntityAutomation({
    mutation: {
      onSuccess: () => { toast({ title: t("auto.created", "Автоматизация создана") }); setDialogOpen(false); invalidate(); },
      onError: (err) => toast({ title: t("auto.createError", "Ошибка создания"), description: extractError(err), variant: "destructive" }),
    },
  });
  const updateMutation = useUpdateAutomation({
    mutation: {
      onSuccess: () => { toast({ title: t("auto.updated", "Автоматизация обновлена") }); setDialogOpen(false); invalidate(); },
      onError: (err) => toast({ title: t("auto.updateError", "Ошибка обновления"), description: extractError(err), variant: "destructive" }),
    },
  });
  const deleteMutation = useDeleteAutomation({
    mutation: {
      onSuccess: () => { toast({ title: t("auto.deleted", "Автоматизация удалена") }); setToDelete(null); invalidate(); },
      onError: () => toast({ title: t("auto.deleteError", "Ошибка удаления"), variant: "destructive" }),
    },
  });
  const reorderMutation = useReorderAutomations({
    mutation: {
      onSuccess: () => invalidate(),
      onError: () => toast({ title: t("auto.reorderError", "Ошибка изменения порядка"), variant: "destructive" }),
    },
  });

  const toggleActive = (a: Automation) => {
    updateMutation.mutate({ id: a.id, data: { isActive: !a.isActive } });
  };

  const move = (list: Automation[], index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    const a = list[index];
    const b = list[target];
    reorderMutation.mutate({
      data: { entityId, items: [{ id: a.id, sortOrder: b.sortOrder }, { id: b.id, sortOrder: a.sortOrder }] },
    });
  };

  const moveFolder = (list: AutomationFolder[], index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    const a = list[index];
    const b = list[target];
    reorderFoldersMutation.mutate({
      data: { entityId, items: [{ id: a.id, sortOrder: b.sortOrder }, { id: b.id, sortOrder: a.sortOrder }] },
    });
  };

  const toggleFolderCollapse = (folderId: number) => {
    setCollapsedFolders(prev => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const openCreateFolder = () => {
    setEditingFolder(null);
    setNameJson({});
    setFolderDialogOpen(true);
  };

  const openEditFolder = (f: AutomationFolder) => {
    setEditingFolder(f);
    const n = f.nameJson;
    setNameJson(typeof n === "object" && n ? { ru: n.ru, en: n.en, he: n.he } : {});
    setFolderDialogOpen(true);
  };

  const handleFolderSubmit = () => {
    if (!nameJson.ru?.trim() && !nameJson.en?.trim() && !nameJson.he?.trim()) {
      toast({ title: t("auto.specifyName", "Укажите название"), variant: "destructive" });
      return;
    }
    const payload = { nameJson: nameJson as MultilingualText };
    if (editingFolder) {
      updateFolderMutation.mutate({ id: editingFolder.id, data: payload });
    } else {
      createFolderMutation.mutate({ entityId, data: { ...payload, sortOrder: folders.length + 1 } });
    }
  };

  const openCreate = (prefillFolderId: string = "none") => {
    setEditing(null);
    setNameJson({});
    setFolderIdForm(prefillFolderId);
    setIsActive(true);
    setTriggerType("record_created");
    setTrigFieldKey(fields[0]?.fieldKey ?? "");
    setTrigFrom(ANY);
    setTrigTo(ANY);
    setTrigOffset("0");
    setTrigButtonLabel({ ru: "", en: "", he: "" });
    setTrigRunOn("button");
    setTrigPageId("");
    setTrigPageFieldKey("");
    setMonitor(emptyMonitor());
    setMonitorError(null);
    setConditions([]);
    setConditionConjunction("and");
    setActions([emptyAction(fields[0]?.fieldKey ?? "")]);
    setTransferDraft(EMPTY_TRANSFER_DRAFT);
    setTransferTouched(false);
    setDialogOpen(true);
  };

  const openEdit = (a: Automation) => {
    setEditing(a);
    const n = a.nameJson;
    setNameJson(typeof n === "object" && n ? { ru: n.ru, en: n.en, he: n.he } : {});
    setFolderIdForm(a.folderId != null ? String(a.folderId) : "none");
    setIsActive(a.isActive);
    const trig = a.triggerJson;
    setTriggerType(trig.type);
    setTrigFieldKey(trig.fieldKey ?? fields[0]?.fieldKey ?? "");
    setTrigFrom(trig.fromStatusId == null ? ANY : String(trig.fromStatusId));
    setTrigTo(trig.toStatusId == null ? ANY : String(trig.toStatusId));
    setTrigOffset(String(trig.offsetDays ?? 0));
    setTrigButtonLabel({ ru: trig.buttonLabel?.ru ?? "", en: trig.buttonLabel?.en ?? "", he: trig.buttonLabel?.he ?? "" });
    setTrigRunOn(trig.runOn === "card_save" ? "card_save" : "button");
    setTrigPageId(trig.type === "page_field_changed" && trig.pageId != null ? String(trig.pageId) : "");
    setTrigPageFieldKey(trig.type === "page_field_changed" ? trig.fieldKey ?? "" : "");
    setMonitor(monitorFromTrigger(trig));
    setMonitorError(null);
    setConditions((a.conditionsJson ?? []).map(conditionToDraft));
    setConditionConjunction(a.conditionConjunction === "or" ? "or" : "and");
    if (trig.type === INTERACTIVE_TRIGGER) {
      const ta = (a.actionsJson ?? []).find((x) => x.type === TRANSFER_ACTION) as TransferAction | undefined;
      setTransferDraft(transferDraftFromConfig(ta?.transferConfig));
      setActions([]);
    } else {
      setTransferDraft(EMPTY_TRANSFER_DRAFT);
      setActions((a.actionsJson ?? []).filter((x) => x.type !== TRANSFER_ACTION).map(actionToDraft));
    }
    setTransferTouched(false);
    setDialogOpen(true);
  };

  const conditionToDraft = (c: AutomationCondition): ConditionDraft => ({
    fieldKey: c.fieldKey,
    operator: c.operator,
    value: c.value == null ? "" : String(c.value),
    valueSource: c.valueSource === "field" ? "field" : "literal",
    valueFieldKey: c.valueFieldKey ?? "",
    fieldSource: c.fieldSource === "page" ? "page" : "entity",
    pageId: c.pageId == null ? "" : String(c.pageId),
  });

  const actionToDraft = (a: AutomationAction): ActionDraft => ({
    type: a.type,
    relationId: a.relationId == null ? "" : String(a.relationId),
    relationDirection: a.relationDirection ?? "",
    blockingRelationIds: a.blockingRelationIds,
    fieldKey: a.fieldKey ?? "",
    value: a.type === "add_label" || a.type === "remove_label" ? a.label ?? "" : a.value == null ? "" : String(a.value),
    statusId: a.statusId == null ? "" : String(a.statusId),
    targetEntityId: a.targetEntityId == null ? "" : String(a.targetEntityId),
    mapping: (a.mapping ?? []).map((m) => ({
      targetFieldKey: m.targetFieldKey,
      sourceType: m.sourceType,
      value: m.value == null ? "" : String(m.value),
      sourceFieldKey: m.sourceFieldKey ?? "",
      sourceFieldSource: m.sourceFieldSource === "page" ? "page" : "entity",
      sourcePageId: m.sourcePageId == null ? "" : String(m.sourcePageId),
      targetFieldSource: m.targetFieldSource === "page" ? "page" : "entity",
      targetPageId: m.targetPageId == null ? "" : String(m.targetPageId),
    })),
    match: (a.match ?? []).map(conditionToDraft),
    url: a.url ?? "",
    includeRecord: a.includeRecord ?? true,
    selectedFields: a.selectedFields,
    webhookLanguage: a.language ?? "ru",
    targetFieldSource: a.type === "set_field" && a.targetFieldSource === "page" ? "page" : "entity",
    targetPageId: a.type === "set_field" && a.targetPageId != null ? String(a.targetPageId) : "",
    confirmAllRecords: false,
    revisionId: a.type === "generate_document" && a.revisionId != null ? String(a.revisionId) : "",
    outputFormat: a.output?.outputFormat ?? "docx",
    destination: a.output?.destination ?? "local",
    localFolderId: a.output?.destination === "local" ? String(a.output.localFolderId) : "",
    driveFolderId: a.output?.destination === "gdrive" ? a.output.driveFolderId : "",
    targetFileFieldKey: a.output?.targetFileFieldKey ?? "",
    targetDocumentTypeId: a.output?.targetDocumentTypeId ?? "",
    filenameTemplate: a.output?.filenameTemplate ?? "document",
    overwrite: a.output?.overwrite ?? "replace",
    recipients: a.type === "notify" || a.type === "create_task" ? recipientsFromAction(a) : emptyRecipients(),
    linkBackFieldKey: a.type === "create_record" ? a.linkBackFieldKey ?? "" : "",
    copyLines: a.type === "create_record" && a.copyLines ? {
      sourceFieldKey: a.copyLines.sourceFieldKey,
      targetFieldKey: a.copyLines.targetFieldKey,
      mapping: Object.entries(a.copyLines.mapping ?? {}).map(([target, source]) => ({ target, source })),
      onlyStatusIds: (a.copyLines.onlyStatusIds ?? []).map(String),
      doneStatusId: a.copyLines.doneStatusId == null ? "" : String(a.copyLines.doneStatusId),
      requireLines: !!a.copyLines.requireLines,
      sourceLinkFieldKey: a.copyLines.sourceLinkFieldKey ?? "",
    } : null,
  });

  /** Coerce a string to a field's stored type for conditions/values. */
  const coerce = (key: string, raw: string, fmap: Map<string, Field>, isStatus: boolean): unknown => {
    if (raw === "") return null;
    if (isStatus) return Number(raw);
    const f = fmap.get(key);
    if (!f) return raw;
    switch (f.fieldType) {
      case "number":
      case "user":
        return Number(raw);
      case "boolean":
        return raw === "true";
      default:
        return raw;
    }
  };

  const buildConditions = (list: ConditionDraft[], fmap: Map<string, Field>): AutomationCondition[] =>
    list
      .filter((c) => c.fieldKey)
      .map((c) => {
        const isStatus = c.fieldKey === STATUS_KEY;
        // "This record": no value stored — the server compares the candidate
        // row id to the triggering record id (eq/neq only).
        if (c.fieldKey === RECORD_KEY) {
          return { fieldKey: RECORD_KEY, operator: c.operator === "neq" ? "neq" : "eq" } as AutomationCondition;
        }
        const out: AutomationCondition = { fieldKey: c.fieldKey, operator: c.operator };
        if (c.fieldKey === "__labels__" && c.fieldSource !== "page") {
          out.value = c.value.trim();
          return out;
        }
        // A page-sourced condition reads a page-local field on a mirror page; its
        // value stays a literal (the server coerces per page-field type at
        // compare time), so no entity-field coercion is applied here.
        if (c.fieldSource === "page" && c.pageId) {
          out.fieldSource = "page";
          out.pageId = Number(c.pageId);
          if (!noValueOp(c.operator)) out.value = c.value === "" ? null : c.value;
          return out;
        }
        if (!noValueOp(c.operator)) {
          if (c.valueSource === "field" && c.valueFieldKey) {
            // Dynamic: compare against the triggering record's field at run time.
            out.valueSource = "field";
            out.valueFieldKey = c.valueFieldKey;
          } else {
            out.value = coerce(c.fieldKey, c.value, fmap, isStatus);
          }
        }
        return out;
      });

  const handleSubmit = () => {
    // Name is required (at least one language) so automations are identifiable in lists/logs.
    if (!nameJson.ru?.trim() && !nameJson.en?.trim() && !nameJson.he?.trim()) {
      toast({ title: t("auto.specifyName", "Укажите название автоматизации"), variant: "destructive" });
      return;
    }
    // Build trigger.
    const trigger: AutomationTrigger = { type: triggerType };
    if (triggerType === "field_changed" || triggerType === "date_reached") {
      if (!trigFieldKey) { toast({ title: t("auto.specifyField", "Укажите поле триггера"), variant: "destructive" }); return; }
      trigger.fieldKey = trigFieldKey;
    }
    if (triggerType === "date_reached") trigger.offsetDays = Number(trigOffset) || 0;
    if (triggerType === "manual_button") {
      const label = Object.fromEntries(Object.entries(trigButtonLabel).map(([k, v]) => [k, (v ?? "").trim()]).filter(([, v]) => v));
      if (Object.keys(label).length) trigger.buttonLabel = label;
      if (trigRunOn === "card_save") trigger.runOn = "card_save";
    }
    if (triggerType === "status_changed") {
      trigger.fromStatusId = trigFrom === ANY ? null : Number(trigFrom);
      trigger.toStatusId = trigTo === ANY ? null : Number(trigTo);
    }
    if (triggerType === "page_field_changed") {
      if (!trigPageId) { toast({ title: t("auto.specifyPage", "Укажите страницу триггера"), variant: "destructive" }); return; }
      if (!trigPageFieldKey) { toast({ title: t("auto.specifyPageField", "Укажите поле страницы"), variant: "destructive" }); return; }
      trigger.pageId = Number(trigPageId);
      trigger.fieldKey = trigPageFieldKey;
    }
    // Schedule / repeats / activity options (monitoring triggers; optional for date_reached).
    const monErr = applyMonitor(trigger as AutomationTrigger & Record<string, unknown>, monitor);
    setMonitorError(monErr);
    if (monErr) { toast({ title: t("auto.err.triggerOptions", "Проверьте параметры триггера"), variant: "destructive" }); return; }

    // Build actions.
    const builtActions: AutomationAction[] = [];
    if (triggerType === INTERACTIVE_TRIGGER) {
      if (automations.some((x) => x.triggerJson.type === INTERACTIVE_TRIGGER && x.id !== editing?.id)) {
        toast({ title: is.duplicate, variant: "destructive" }); return;
      }
      setTransferTouched(true);
      const transferConfig = transferConfigFromDraft(transferDraft, isActive);
      if (!transferConfig) { toast({ title: is.invalid, variant: "destructive" }); return; }
      builtActions.push({ type: TRANSFER_ACTION, transferConfig } as TransferAction);
    }
    for (const a of (triggerType === INTERACTIVE_TRIGGER ? [] : actions)) {
      if (a.type === "set_field") {
        if (!a.fieldKey) { toast({ title: t("auto.specifyActionField", "Укажите поле действия"), variant: "destructive" }); return; }
        if (a.targetFieldSource === "page") {
          if (!a.targetPageId) { toast({ title: t("auto.specifyPage", "Укажите страницу триггера"), variant: "destructive" }); return; }
          // The server validates page values strictly by type (no coercion), so
          // yes/no and numeric page fields must be saved as real booleans/numbers.
          // The page-field list is already cached by the value control above.
          const pageFieldType = (queryClient.getQueryData(getListPageFieldsQueryKey(Number(a.targetPageId))) as PageField[] | undefined)
            ?.find((pf) => pf.fieldKey === a.fieldKey)?.fieldType;
          const pageValue: unknown = a.value === "" ? null
            : pageFieldType === "boolean" ? a.value === "true"
            : (pageFieldType === "number" || pageFieldType === "percent") && Number.isFinite(Number(a.value)) ? Number(a.value)
            : a.value;
          builtActions.push({ type: "set_field", fieldKey: a.fieldKey, value: pageValue, targetFieldSource: "page", targetPageId: Number(a.targetPageId) } as AutomationAction);
        } else {
          builtActions.push({ type: "set_field", fieldKey: a.fieldKey, value: coerce(a.fieldKey, a.value, fieldByKey, false) });
        }
      } else if (a.type === "add_label" || a.type === "remove_label") {
        if (!a.value.trim() || a.value.trim().length > 80) { toast({ title: t("auto.labelRequired", "Укажите ярлык: от 1 до 80 символов"), variant: "destructive" }); return; }
        builtActions.push({ type: a.type, label: a.value.trim() });
      } else if (a.type === "change_status") {
        if (!a.statusId) { toast({ title: t("auto.specifyStatus", "Укажите статус"), variant: "destructive" }); return; }
        builtActions.push({ type: "change_status", statusId: Number(a.statusId) });
      } else if (a.type === "archive_related_if_all") {
        if (!a.relationId || !a.statusId || !a.blockingRelationIds?.length) {
          toast({title:t("auto.archiveRequired","Выберите родителя, статус и блокирующие связи"),variant:"destructive"});return;
        }
        builtActions.push({type:a.type,relationId:Number(a.relationId),statusId:Number(a.statusId),blockingRelationIds:a.blockingRelationIds});
      } else if (a.type === "set_related_status") {
        if (!a.relationId || !a.statusId) {
          toast({ title: t("auto.relatedStatusRequired", "Выберите связь и статус связанных записей"), variant: "destructive" });
          return;
        }
        builtActions.push({ type: "set_related_status", relationId: Number(a.relationId), statusId: Number(a.statusId), ...(a.relationDirection ? { relationDirection: a.relationDirection } : {}) });
      } else if (a.type === "create_record" || a.type === "update_records_where") {
        if (!a.targetEntityId) { toast({ title: t("auto.specifyTarget", "Укажите целевую сущность"), variant: "destructive" }); return; }
        if (a.type === "update_records_where" && a.match.some((c) => c.fieldKey && c.valueSource === "field" && !c.valueFieldKey)) {
          toast({ title: t("auto.specifySourceField", "Выберите поле-источник"), description: t("auto.specifySourceFieldDesc", "Для условия со значением «Из поля записи» нужно выбрать поле-источник."), variant: "destructive" });
          return;
        }
        const targetId = Number(a.targetEntityId);
        const tMap = new Map((targetFieldsCache[targetId] ?? []).map((f) => [f.fieldKey, f] as const));
        const mapping: AutomationMapping[] = a.mapping
          .filter((m) => m.targetFieldKey)
          .map((m) => {
            // A page-target mapping (update_records_where only) writes a page-local
            // field, so its literal value is not coerced against target-entity fields.
            const toPage = a.type === "update_records_where" && m.targetFieldSource === "page" && !!m.targetPageId;
            const base: AutomationMapping =
              m.sourceType === "field"
                ? m.sourceFieldSource === "page" && m.sourcePageId
                  ? // Read the source value from a page-local field of the triggering record.
                    { targetFieldKey: m.targetFieldKey, sourceType: "field", sourceFieldKey: m.sourceFieldKey, sourceFieldSource: "page", sourcePageId: Number(m.sourcePageId) }
                  : { targetFieldKey: m.targetFieldKey, sourceType: "field", sourceFieldKey: m.sourceFieldKey }
                : m.sourceType === "combined"
                  ? { targetFieldKey: m.targetFieldKey, sourceType: "combined", value: m.value }
                  : { targetFieldKey: m.targetFieldKey, sourceType: "literal", value: toPage ? (m.value === "" ? null : m.value) : coerce(m.targetFieldKey, m.value, tMap, false) };
            return toPage ? { ...base, targetFieldSource: "page", targetPageId: Number(m.targetPageId) } : base;
          });
        if (a.type === "create_record") {
          const action: AutomationAction = { type: "create_record", targetEntityId: targetId, mapping };
          if (a.statusId) action.statusId = Number(a.statusId);
          if (a.linkBackFieldKey) action.linkBackFieldKey = a.linkBackFieldKey;
          if (a.copyLines) {
            const cl = a.copyLines;
            const pairs = cl.mapping.filter((m) => m.target && m.source);
            if (!cl.sourceFieldKey || !cl.targetFieldKey || !pairs.length) {
              toast({ title: t("auto.copyLinesIncomplete", "Укажите поля позиций для копирования"), variant: "destructive" });
              return;
            }
            action.copyLines = {
              sourceFieldKey: cl.sourceFieldKey, targetFieldKey: cl.targetFieldKey,
              mapping: Object.fromEntries(pairs.map((m) => [m.target, m.source])),
              onlyStatusIds: cl.onlyStatusIds.map(Number),
              ...(cl.doneStatusId ? { doneStatusId: Number(cl.doneStatusId) } : {}),
              requireLines: cl.requireLines,
              ...(cl.sourceLinkFieldKey ? { sourceLinkFieldKey: cl.sourceLinkFieldKey } : {}),
            };
          }
          builtActions.push(action);
        } else {
          const match = buildConditions(a.match, tMap);
          // Safety gate: an empty match updates EVERY record of the target entity.
          // Require an explicit acknowledgement before allowing such a save.
          if (match.length === 0 && !a.confirmAllRecords) {
            toast({
              title: t("auto.confirmAllNeeded", "Подтвердите изменение всех записей"),
              description: t("auto.confirmAllNeededDesc", "Действие «Обновить записи» без условий выбора изменит ВСЕ записи сущности. Отметьте подтверждение, что вы это понимаете."),
              variant: "destructive",
            });
            return;
          }
          builtActions.push({ type: "update_records_where", targetEntityId: targetId, mapping, match });
        }
      } else if (a.type === "webhook") {
        if (!a.url) { toast({ title: t("auto.specifyUrl", "Укажите URL"), variant: "destructive" }); return; }
        builtActions.push({ type: "webhook", url: a.url, includeRecord: a.includeRecord,
          selectedFields: a.selectedFields,
          language: a.webhookLanguage,
          baseUrl: window.location.origin,
        });
      } else if (a.type === "generate_document") {
        if (!a.revisionId) {
          toast({ title: t("auto.documentRevisionRequired", "Choose a published document template"), variant: "destructive" });
          return;
        }
        const filenameTemplate = validDocumentFilenameTemplate(a.filenameTemplate);
        const targetField = fields.find(f=>f.fieldKey===a.targetFileFieldKey);
        const typeRequired = targetField?.fieldType === "files";
        const typeValid = !typeRequired || normalizeDocumentTypes(targetField.fileConfigJson).some(d=>d.id===a.targetDocumentTypeId);
        if (!targetField || !typeValid || !a.targetFileFieldKey || !filenameTemplate || (a.destination === "local" ? !a.localFolderId : !a.driveFolderId)) {
          toast({ title: t("auto.documentOutputRequired", "Complete all document output settings"), variant: "destructive" });
          return;
        }
        const output = a.destination === "local"
          ? { outputFormat: a.outputFormat, destination: "local" as const, localFolderId: Number(a.localFolderId), targetFileFieldKey: a.targetFileFieldKey, ...(typeRequired ? {targetDocumentTypeId:a.targetDocumentTypeId} : {}), filenameTemplate, overwrite: a.overwrite }
          : { outputFormat: a.outputFormat, destination: "gdrive" as const, driveFolderId: a.driveFolderId, targetFileFieldKey: a.targetFileFieldKey, ...(typeRequired ? {targetDocumentTypeId:a.targetDocumentTypeId} : {}), filenameTemplate, overwrite: a.overwrite };
        builtActions.push({ type: "generate_document", revisionId: Number(a.revisionId), output });
      } else if (a.type === "notify" || a.type === "create_task") {
        const r = buildRecipientAction(a.type, a.recipients, triggerType);
        if (!r.ok) {
          const msg: Record<RecipientError, string> = {
            message: t("auto.err.notifyMessage", "Укажите текст уведомления"),
            title: t("auto.err.taskTitle", "Укажите название задачи"),
            dueInHours: t("auto.err.taskDue", "Укажите срок задачи в часах (0 или больше)"),
            recipients: t("auto.rcpt.required", "Выберите хотя бы одного получателя."),
            taskAssigneeTrigger: t("auto.rcpt.assigneeOnlyTaskDue", "«Исполнитель задачи» доступен только для триггера «Срок задачи». Уберите его или смените триггер."),
          };
          toast({ title: msg[r.error], variant: "destructive" });
          return;
        }
        builtActions.push(r.action as unknown as AutomationAction);
      }
    }
    if (builtActions.length === 0) { toast({ title: t("auto.noActions", "Добавьте хотя бы одно действие"), variant: "destructive" }); return; }

    const payload = {
      nameJson: nameJson as MultilingualText,
      folderId: folderIdForm === "none" ? null : Number(folderIdForm),
      isActive,
      triggerJson: trigger,
      conditionsJson: buildConditions(conditions, fieldByKey),
      conditionConjunction,
      actionsJson: builtActions,
    };
    if (editing) updateMutation.mutate({ id: editing.id, data: payload });
    else {
      // Find max sortOrder in the target folder
      const folderAutos = automations.filter((a) => a.folderId === payload.folderId);
      const maxSort = folderAutos.reduce((max, a) => Math.max(max, a.sortOrder), 0);
      createMutation.mutate({ entityId, data: { ...payload, sortOrder: maxSort + 1 } });
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;
  const interactiveDuplicate = triggerType === INTERACTIVE_TRIGGER
    && automations.some((x) => x.triggerJson.type === INTERACTIVE_TRIGGER && x.id !== editing?.id);
  /** Switching to/from the interactive trigger drops actions the new trigger cannot run. */
  const changeTriggerType = (next: AutomationTriggerType) => {
    const wasInteractive = triggerType === INTERACTIVE_TRIGGER;
    const nowInteractive = next === INTERACTIVE_TRIGGER;
    setTriggerType(next);
    if (nowInteractive && !wasInteractive) {
      setActions([]);
      setTransferTouched(false);
    } else if (wasInteractive && !nowInteractive) {
      setTransferDraft(EMPTY_TRANSFER_DRAFT);
      setTransferTouched(false);
      setActions([emptyAction(fields[0]?.fieldKey ?? "")]);
    }
  };
  const isFolderPending = createFolderMutation.isPending || updateFolderMutation.isPending;

  const foldersSorted = [...folders].sort((a: AutomationFolder, b: AutomationFolder) => a.sortOrder - b.sortOrder);
  const groupedAutomations = new Map<number | null, Automation[]>();
  for (const f of foldersSorted) {
    groupedAutomations.set(f.id, []);
  }
  groupedAutomations.set(null, []);
  for (const a of automations) {
    const arr = groupedAutomations.get(a.folderId ?? null) ?? groupedAutomations.get(null)!;
    arr.push(a);
  }
  for (const arr of groupedAutomations.values()) {
    arr.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  const triggerLabel = (trig: AutomationTrigger): string => {
    if (trig.type === INTERACTIVE_TRIGGER) return is.trigger;
    const base = t(TRIGGER_TYPES.find((x) => x.value === trig.type)?.labelKey ?? "", TRIGGER_TYPES.find((x) => x.value === trig.type)?.label ?? trig.type);
    if (trig.type === "field_changed" && trig.fieldKey) return `${base}: ${trig.fieldKey}`;
    if (trig.type === "date_reached" && trig.fieldKey) return `${base}: ${trig.fieldKey}${trig.offsetDays ? ` ${trig.offsetDays > 0 ? "+" : ""}${trig.offsetDays}д` : ""}`;
    if (trig.type === "page_field_changed" && trig.fieldKey) {
      const pg = mirrorPages.find((p) => p.id === trig.pageId);
      return `${base}: ${pg ? pageLabel(pg) : `#${trig.pageId}`} · ${trig.fieldKey}`;
    }
    if ((trig.type === "inactivity" || trig.type === "status_age") && trig.days != null) return `${base}: ${trig.days} ${t("auto.unit.days", "дней")}`;
    if (trig.type === "status_changed") {
      const f = trig.fromStatusId == null ? "*" : ml(statusById.get(trig.fromStatusId)?.nameJson) || `#${trig.fromStatusId}`;
      const to = trig.toStatusId == null ? "*" : ml(statusById.get(trig.toStatusId)?.nameJson) || `#${trig.toStatusId}`;
      return `${base}: ${f} → ${to}`;
    }
    return base;
  };

  const actionSummary = (a: AutomationAction): string => {
    if (a.type === TRANSFER_ACTION) {
      const st = statusById.get((a as TransferAction).transferConfig?.transferStatusId ?? -1);
      return st ? `${is.action} → ${ml(st.nameJson)}` : is.action;
    }
    const base = t(ACTION_TYPES.find((x) => x.value === a.type)?.labelKey ?? "", ACTION_TYPES.find((x) => x.value === a.type)?.label ?? a.type);
    if (a.type === "add_label" || a.type === "remove_label") return `${base}: ${ml(globalTags.find(t=>String(t.id)===a.label)?.nameJson) || "—"}`;
    if (a.type === "set_field") return `${base} ${a.fieldKey}`;
    if (a.type === "change_status") return `${base} → ${ml(statusById.get(a.statusId ?? -1)?.nameJson) || `#${a.statusId}`}`;
    if (a.type === "create_record" || a.type === "update_records_where") {
      const te = entities.find((e: Entity) => e.id === a.targetEntityId);
      return `${base} → ${te ? ml(te.nameJson) : `#${a.targetEntityId}`}`;
    }
    if (a.type === "webhook") return `${base}`;
    if (a.type === "create_task" && a.title) return `${base}: ${a.title}`;
    return base;
  };

  /** Render a type-aware value control shared by conditions and set_field. */
  const ValueControl = ({
    fieldKey,
    raw,
    onChange,
    fmap,
    sts,
    statusKey,
    ownerEntityId,
  }: {
    fieldKey: string;
    raw: string;
    onChange: (v: string) => void;
    fmap: Map<string, Field>;
    sts: Status[];
    statusKey: boolean;
    ownerEntityId?: number;
  }): ReactElement => {
    const ph = t("auto.valuePlaceholder", "значение");
    if (statusKey) {
      const selected = sts.find(s => String(s.id) === raw);
      return (
        <Select value={raw || ""} onValueChange={onChange}>
          <SelectTrigger className="flex-1"><SelectValue placeholder={t("auto.status", "Статус")}>{selected ? ml(selected.nameJson) : undefined}</SelectValue></SelectTrigger>
          <SelectContent>
            {sts.map((s) => <StatusDropdownOption key={s.id} status={s} ml={ml} />)}
          </SelectContent>
        </Select>
      );
    }
    const f = fmap.get(fieldKey);
    const type = f?.fieldType;
    if ((type === "relation" || type === "lookup") && ownerEntityId) {
      return <RelationValueControl entityId={ownerEntityId} fieldKey={fieldKey} value={raw} onChange={onChange} t={t} />;
    }
    if (type === "select") {
      const options = normalizeSelectOptions(f?.optionsJson);
      return (
        <Select value={raw || ""} onValueChange={onChange}>
          <SelectTrigger className="flex-1"><SelectValue placeholder={ph} /></SelectTrigger>
          <SelectContent>{options.map((o) => (<SelectItem key={o.value} value={o.value}>{ml(o.labelJson) || o.value}{o.archived ? ` (${t("fields.optionArchivedTag", "архив")})` : ""}</SelectItem>))}</SelectContent>
        </Select>
      );
    }
    if (type === "boolean") {
      return (
        <Select value={raw || ""} onValueChange={onChange}>
          <SelectTrigger className="flex-1"><SelectValue placeholder={ph} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="true">{t("auto.yes", "Да")}</SelectItem>
            <SelectItem value="false">{t("auto.no", "Нет")}</SelectItem>
          </SelectContent>
        </Select>
      );
    }
    if (type === "user") {
      const allowedUsers = f ? filterUserOptionsByRoles(f, userOptions) : userOptions;
      return (
        <Select value={raw || ""} onValueChange={onChange}>
          <SelectTrigger className="flex-1"><SelectValue placeholder={t("auto.selectUser", "Пользователь")} /></SelectTrigger>
          <SelectContent>{allowedUsers.map((u: UserOption) => (<SelectItem key={u.id} value={String(u.id)}>{u.name || `#${u.id}`}</SelectItem>))}</SelectContent>
        </Select>
      );
    }
    if (type === "number") return <Input type="number" className="flex-1" value={raw} onChange={(e) => onChange(e.target.value)} placeholder={ph} />;
    if (type === "date") return <Input type="date" className="flex-1" value={raw} onChange={(e) => onChange(e.target.value)} />;
    if (type === "datetime") return <Input type="datetime-local" className="flex-1" value={raw} onChange={(e) => onChange(e.target.value)} />;
    return <Input className="flex-1" value={raw} onChange={(e) => onChange(e.target.value)} placeholder={ph} />;
  };

  /** Conditions editor (used for top-level conditions and update-match). */
  const ConditionsEditor = ({
    list,
    onChange,
    fopts,
    fmap,
    sts,
    allowStatus,
    conjunction,
    onConjunctionChange,
    ownerEntityId,
    allowSelfRecord,
    fieldSourceOptions,
  }: {
    list: ConditionDraft[];
    onChange: (next: ConditionDraft[]) => void;
    fopts: Field[];
    fmap: Map<string, Field>;
    sts: Status[];
    allowStatus: boolean;
    conjunction?: "and" | "or";
    onConjunctionChange?: (next: "and" | "or") => void;
    ownerEntityId?: number;
    /** Update-match only: offer the special «Эта запись» key (row = triggering record). */
    allowSelfRecord?: boolean;
    /** When set, the value may be sourced from one of these triggering-record fields. */
    fieldSourceOptions?: Field[];
    /** When set (top-level conditions only), a condition may read a page-local field on one of these mirror pages. */
    mirrorPages?: Page[];
  }): ReactElement => {
    const upd = (i: number, patch: Partial<ConditionDraft>) => onChange(list.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
    const add = () => onChange([...list, { fieldKey: allowStatus ? STATUS_KEY : fopts[0]?.fieldKey ?? "", operator: "eq", value: "", valueSource: "literal", valueFieldKey: "", fieldSource: "entity", pageId: "" }]);
    const rm = (i: number) => onChange(list.filter((_, idx) => idx !== i));
    const allowPage = !!mirrorPages && mirrorPages.length > 0;
    return (
      <div className="space-y-2">
        {onConjunctionChange && list.length > 1 && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>{t("auto.matchLabel", "Срабатывает, когда выполняется")}</span>
            <Select value={conjunction ?? "and"} onValueChange={(v) => onConjunctionChange(v as "and" | "or")}>
              <SelectTrigger className="h-7 w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="and">{t("auto.matchAll", "все условия (И)")}</SelectItem>
                <SelectItem value="or">{t("auto.matchAny", "любое условие (ИЛИ)")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        {list.map((c, i) => (
          <div key={i} className="flex items-center gap-1.5">
            {allowPage && (
              <Select value={c.fieldSource} onValueChange={(v) => upd(i, { fieldSource: v as "entity" | "page", fieldKey: v === "page" ? "" : (allowStatus ? STATUS_KEY : fopts[0]?.fieldKey ?? ""), value: "", valueSource: "literal", valueFieldKey: "", pageId: "" })}>
                <SelectTrigger className="w-28 shrink-0"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="entity">{t("auto.sourceEntity", "Запись")}</SelectItem>
                  <SelectItem value="page">{t("auto.sourcePage", "Страница")}</SelectItem>
                </SelectContent>
              </Select>
            )}
            {c.fieldSource === "page" ? (
              <>
                <Select value={c.pageId} onValueChange={(v) => upd(i, { pageId: v, fieldKey: "" })}>
                  <SelectTrigger className="w-40"><SelectValue placeholder={t("auto.page", "Страница")} /></SelectTrigger>
                  <SelectContent>{(mirrorPages ?? []).map((p) => (<SelectItem key={p.id} value={String(p.id)}>{pageLabel(p)}</SelectItem>))}</SelectContent>
                </Select>
                {c.pageId && (
                  <PageFieldSelect pageId={Number(c.pageId)} value={c.fieldKey} onChange={(v) => upd(i, { fieldKey: v, value: "" })} ml={ml} t={t} className="w-40" placeholder={t("auto.pageField", "Поле страницы")} />
                )}
              </>
            ) : (
              <Select value={c.fieldKey} onValueChange={(v) => upd(i, v === RECORD_KEY ? { fieldKey: v, value: "", operator: "eq", valueSource: "literal", valueFieldKey: "" } : { fieldKey: v, value: "" })}>
                <SelectTrigger className="w-40"><SelectValue placeholder={t("auto.field", "Поле")} /></SelectTrigger>
                <SelectContent>
                  {allowSelfRecord && <SelectItem value={RECORD_KEY}>{t("auto.selfRecord", "Эта запись (вызвавшая)")}</SelectItem>}
                  {allowStatus && <SelectItem value={STATUS_KEY}>{t("auto.recordStatus", "Статус записи")}</SelectItem>}
                  {allowStatus && <SelectItem value="__labels__">{t("auto.recordLabels", "Ярлыки записи")}</SelectItem>}
                  {fopts.map((f) => (<SelectItem key={f.fieldKey} value={f.fieldKey}>{ml(f.nameJson) || f.fieldKey}</SelectItem>))}
                </SelectContent>
              </Select>
            )}
            <Select value={c.operator} onValueChange={(v) => upd(i, { operator: v as AutomationConditionOperator })}>
              <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
              <SelectContent>{(c.fieldKey === RECORD_KEY ? OPERATORS.filter((o) => o.value === "eq" || o.value === "neq") : c.fieldKey === "__labels__" ? OPERATORS.filter(o => ["eq","neq","contains","empty","notEmpty"].includes(o.value)) : OPERATORS).map((o) => (<SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>))}</SelectContent>
            </Select>
            {c.fieldKey === RECORD_KEY ? null : c.fieldSource === "page" ? (
              !noValueOp(c.operator) && (
                <PageValueControl pageId={Number(c.pageId) || 0} fieldKey={c.fieldKey} value={c.value} onChange={(v) => upd(i, { value: v })} ml={ml} t={t} />
              )
            ) : (
              <>
                {!noValueOp(c.operator) && fieldSourceOptions && c.fieldKey !== "__labels__" && (
                  <Select value={c.valueSource} onValueChange={(v) => upd(i, { valueSource: v as "literal" | "field", value: "", valueFieldKey: "" })}>
                    <SelectTrigger className="w-32 shrink-0"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="literal">{t("auto.literal", "Значение")}</SelectItem>
                      <SelectItem value="field">{t("auto.fromTriggerField", "Из поля записи")}</SelectItem>
                    </SelectContent>
                  </Select>
                )}
                {!noValueOp(c.operator) && (
                  fieldSourceOptions && c.valueSource === "field" ? (
                    <Select value={c.valueFieldKey} onValueChange={(v) => upd(i, { valueFieldKey: v })}>
                      <SelectTrigger className="flex-1"><SelectValue placeholder={t("auto.sourceField", "Поле-источник")} /></SelectTrigger>
                      <SelectContent>{fieldSourceOptions.map((f) => (<SelectItem key={f.fieldKey} value={f.fieldKey}>{ml(f.nameJson) || f.fieldKey}</SelectItem>))}</SelectContent>
                    </Select>
                  ) : (
                    c.fieldKey === "__labels__" ? <RecordTagPicker value={c.value} onChange={value=>upd(i,{value})}/> : <ValueControl fieldKey={c.fieldKey} raw={c.value} onChange={(v) => upd(i, { value: v })} fmap={fmap} sts={sts} statusKey={c.fieldKey === STATUS_KEY} ownerEntityId={ownerEntityId} />
                  )
                )}
              </>
            )}
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-slate-400 shrink-0" onClick={() => rm(i)}>
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={add}>
          <Plus className="w-3.5 h-3.5" />{t("auto.addCondition", "Добавить условие")}
        </Button>
      </div>
    );
  };

  const setAction = (i: number, patch: Partial<ActionDraft>) => setActions((prev) => prev.map((a, idx) => (idx === i ? { ...a, ...patch } : a)));
  const removeAction = (i: number) => setActions((prev) => prev.filter((_, idx) => idx !== i));
  const addAction = () => setActions((prev) => [...prev, emptyAction(fields[0]?.fieldKey ?? "")]);
  const moveAction = (i: number, dir: -1 | 1) => {
    const tgt = i + dir;
    if (tgt < 0 || tgt >= actions.length) return;
    setActions((prev) => {
      const next = [...prev];
      const tmp = next[i];
      next[i] = next[tgt];
      next[tgt] = tmp;
      return next;
    });
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <button
          onClick={() => { if (window.history.length > 1) window.history.back(); else navigate("/admin/entities"); }}
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700 mb-3"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {t("auto.backToEntities", "К списку сущностей")}
        </button>
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
              <Zap className="w-6 h-6 text-blue-600" />
              {t("auto.title", "Автоматизации")}{entity ? `: ${ml(entity.nameJson)}` : ""}
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">
              {t("auto.subtitle", "Триггер → условия → действия. Действия выполняются от имени системы и могут менять статус в обход «Процессов».")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" className="gap-2" onClick={() => setHistoryOpen(true)}>
              <History className="w-4 h-4" />{t("auto.history", "История")}
            </Button>
            <Button variant="outline" className="gap-2" onClick={openCreateFolder}>
              <Plus className="w-4 h-4" />{t("auto.createFolder", "Создать папку")}
            </Button>
            <Button onClick={() => openCreate("none")} className="bg-blue-600 hover:bg-blue-700 gap-2">
              <Plus className="w-4 h-4" />{t("auto.add", "Добавить автоматизацию")}
            </Button>
          </div>
        </div>
      </div>

      {isLoading || foldersLoading ? (
        <div className="p-4 space-y-2">{Array.from({ length: 3 }).map((_, i) => (<Skeleton key={i} className="h-12 w-full" />))}</div>
      ) : automations.length === 0 && foldersSorted.length === 0 ? (
        <Card className="border-slate-200 shadow-sm"><CardContent className="p-0 text-center py-16 text-slate-400">{t("auto.empty", "Автоматизаций пока нет.")}</CardContent></Card>
      ) : (
        <div className="space-y-6">
          {[...foldersSorted, null].map((folder, folderIdx) => {
            const autos = groupedAutomations.get(folder?.id ?? null) ?? [];
            if (folder === null && autos.length === 0 && foldersSorted.length > 0) return null;

            const isCollapsed = folder && collapsedFolders.has(folder.id);

            return (
              <div
                key={folder?.id ?? 'ungrouped'}
                className="space-y-2"
                data-testid={folder ? "automation-folder-section" : "automation-ungrouped-section"}
                {...(folder ? { "data-folder-id": folder.id } : {})}
              >
                {folder ? (
                  <div className="flex items-center justify-between group h-9">
                    <button onClick={() => toggleFolderCollapse(folder.id)} title={isCollapsed ? t("auto.expandFolder", "Развернуть папку") : t("auto.collapseFolder", "Свернуть папку")} aria-label={isCollapsed ? t("auto.expandFolder", "Развернуть папку") : t("auto.collapseFolder", "Свернуть папку")} className="flex items-center gap-2 text-lg font-semibold text-slate-800 hover:text-slate-600 transition-colors">
                      {isCollapsed ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronUp className="w-4 h-4 text-slate-400" />}
                      {ml(folder.nameJson)}
                      <span className="text-sm font-normal text-slate-400">({autos.length})</span>
                    </button>
                    <div className="flex items-center gap-1 opacity-100 lg:opacity-0 focus-within:opacity-100 group-hover:opacity-100 transition-opacity">
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400 hover:text-slate-600" onClick={() => moveFolder(foldersSorted, folderIdx, -1)} disabled={folderIdx === 0 || reorderFoldersMutation.isPending || reorderMutation.isPending} title={t("common.moveUp", "Вверх")} aria-label={t("common.moveUp", "Вверх")}><ChevronUp className="w-4 h-4" /></Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400 hover:text-slate-600" onClick={() => moveFolder(foldersSorted, folderIdx, 1)} disabled={folderIdx === foldersSorted.length - 1 || reorderFoldersMutation.isPending || reorderMutation.isPending} title={t("common.moveDown", "Вниз")} aria-label={t("common.moveDown", "Вниз")}><ChevronDown className="w-4 h-4" /></Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-blue-600 hover:text-blue-700 hover:bg-blue-50" onClick={() => openCreate(String(folder.id))} title={t("auto.add", "Добавить автоматизацию")} aria-label={t("auto.add", "Добавить автоматизацию")}><Plus className="w-4 h-4" /></Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400 hover:text-slate-600" onClick={() => openEditFolder(folder)} title={t("auto.renameFolder", "Переименовать папку")} aria-label={t("auto.renameFolder", "Переименовать папку")}><Pencil className="w-4 h-4" /></Button>
                      <Button data-testid="automation-folder-delete" variant="ghost" size="icon" className="h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => setFolderToDelete(folder)} title={t("auto.deleteFolder", "Удалить папку")} aria-label={t("auto.deleteFolder", "Удалить папку")}><Trash2 className="w-4 h-4" /></Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between h-9">
                    <h2 className="text-lg font-semibold text-slate-500 italic flex items-center gap-2">
                      <div className="w-4" /> {/* Spacer to align with chevron */}
                      {t("auto.ungrouped", "Без папки")}
                      <span className="text-sm font-normal text-slate-400">({autos.length})</span>
                    </h2>
                  </div>
                )}

                {!isCollapsed && (
                  <Card className="border-slate-200 shadow-sm overflow-hidden">
                    <CardContent className="p-0">
                      {autos.length === 0 ? (
                        <div className="text-center py-8 text-slate-400 text-sm">{t("auto.emptyGroup", "Папка пуста")}</div>
                      ) : (
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-slate-100 bg-slate-50">
                              <th className="text-start px-4 py-3 font-medium text-slate-600">{t("auto.colName", "Название")}</th>
                              <th className="text-start px-4 py-3 font-medium text-slate-600">{t("auto.colTrigger", "Триггер")}</th>
                              <th className="text-start px-4 py-3 font-medium text-slate-600">{t("auto.colActions", "Действия")}</th>
                              <th className="text-start px-4 py-3 font-medium text-slate-600">{t("auto.colActive", "Активна")}</th>
                              <th className="text-end px-4 py-3 font-medium text-slate-600"></th>
                            </tr>
                          </thead>
                          <tbody>
                            {autos.map((a: Automation, idx: number) => (
                              <tr key={a.id} data-testid="automation-row" data-automation-id={a.id} className="border-b border-slate-100 hover:bg-slate-50 group/tr">
                                <td className="px-4 py-3 text-slate-700 font-medium">{ml(a.nameJson) || <span className="text-slate-300">—</span>}</td>
                                <td className="px-4 py-3 text-slate-600 text-xs">{triggerLabel(a.triggerJson)}</td>
                                <td className="px-4 py-3 text-slate-500 text-xs">
                                  {(a.actionsJson?.length ?? 0) === 0 ? <span className="text-slate-300">—</span> : a.actionsJson.map(actionSummary).join("; ")}
                                </td>
                                <td className="px-4 py-3">
                                  <Switch checked={a.isActive} onCheckedChange={() => toggleActive(a)} />
                                </td>
                                <td className="px-4 py-3 text-end">
                                  <div className="flex items-center justify-end gap-1 opacity-100 lg:opacity-0 focus-within:opacity-100 group-hover/tr:opacity-100 transition-opacity">
                                    <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400" onClick={() => move(autos, idx, -1)} disabled={idx === 0 || reorderMutation.isPending || reorderFoldersMutation.isPending} title={t("common.moveUp", "Вверх")} aria-label={t("common.moveUp", "Вверх")}><ChevronUp className="w-4 h-4" /></Button>
                                    <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400" onClick={() => move(autos, idx, 1)} disabled={idx === autos.length - 1 || reorderMutation.isPending || reorderFoldersMutation.isPending} title={t("common.moveDown", "Вниз")} aria-label={t("common.moveDown", "Вниз")}><ChevronDown className="w-4 h-4" /></Button>
                                    <Button data-testid="automation-edit" variant="ghost" size="icon" className="h-8 w-8 text-slate-400 hover:text-blue-600" onClick={() => openEdit(a)} title={t("common.edit", "Редактировать")} aria-label={t("common.edit", "Редактировать")}><Pencil className="w-4 h-4" /></Button>
                                    <Button data-testid="automation-delete" variant="ghost" size="icon" className="h-8 w-8 text-slate-400 hover:text-red-600" onClick={() => setToDelete(a)} title={t("common.delete", "Удалить")} aria-label={t("common.delete", "Удалить")}><Trash2 className="w-4 h-4" /></Button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </CardContent>
                  </Card>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-4xl max-h-[88vh] overflow-y-auto [grid-template-columns:minmax(0,1fr)] [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle>{editing ? t("auto.edit", "Редактировать автоматизацию") : t("auto.new", "Новая автоматизация")}</DialogTitle>
            <DialogDescription>{t("auto.dialogDesc", "Когда срабатывает триггер и выполняются условия — по порядку запускаются действия.")}</DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">
            <MultilingualInput label={t("auto.nameRequired", "Название")} value={nameJson} onChange={setNameJson} required />

            <div className="flex flex-col gap-1.5">
              <Label>{t("auto.folder", "Папка")}</Label>
              <Select value={folderIdForm} onValueChange={setFolderIdForm}>
                <SelectTrigger data-testid="automation-folder-select" className="w-full sm:w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("auto.ungrouped", "Без папки")}</SelectItem>
                  {foldersSorted.map(f => (
                    <SelectItem key={f.id} value={String(f.id)}>{ml(f.nameJson)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <Switch checked={isActive} onCheckedChange={setIsActive} />
              <Label>{t("auto.activeLabel", "Активна")}</Label>
            </div>

            {/* Trigger */}
            <div className="space-y-2 rounded-md border border-slate-200 p-3">
              <Label className="text-sm font-semibold">{t("auto.trigger", "Триггер")}</Label>
              <div className="flex flex-wrap items-center gap-1.5">
                <Select value={triggerType} onValueChange={(v) => changeTriggerType(v as AutomationTriggerType)}>
                  <SelectTrigger className="w-full sm:w-80" data-testid="select-automation-trigger"><SelectValue /></SelectTrigger>
                  <SelectContent>{TRIGGER_TYPES.map((tt) => (<SelectItem key={tt.value} value={tt.value} data-testid={`option-automation-trigger-${tt.value}`}>{tt.value === INTERACTIVE_TRIGGER ? is.trigger : t(tt.labelKey, tt.label)}</SelectItem>))}</SelectContent>
                </Select>
                {(triggerType === "field_changed" || triggerType === "date_reached") && (
                  <Select value={trigFieldKey} onValueChange={setTrigFieldKey}>
                    <SelectTrigger className="w-44"><SelectValue placeholder={t("auto.field", "Поле")} /></SelectTrigger>
                    <SelectContent>
                      {(triggerType === "date_reached" ? dateFields : fields).map((f) => (<SelectItem key={f.fieldKey} value={f.fieldKey}>{ml(f.nameJson) || f.fieldKey}</SelectItem>))}
                    </SelectContent>
                  </Select>
                )}
                {triggerType === "date_reached" && (
                  <div className="flex items-center gap-1.5">
                    <Input type="number" className="w-20" value={trigOffset} onChange={(e) => setTrigOffset(e.target.value)} />
                    <span className="text-xs text-slate-500">{t("auto.offsetDays", "дней (− до / + после)")}</span>
                  </div>
                )}
                {triggerType === "status_changed" && (
                  <>
                    <Select value={trigFrom} onValueChange={setTrigFrom}>
                      <SelectTrigger className="w-36"><SelectValue placeholder={t("auto.fromStatus", "Из статуса")}>{trigFrom === ANY ? t("auto.anyStatus", "Любой") : ml(statusById.get(Number(trigFrom))?.nameJson)}</SelectValue></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ANY}>{t("auto.anyStatus", "Любой")}</SelectItem>
                        {statuses.map((s: Status) => <StatusDropdownOption key={s.id} status={s} ml={ml} />)}
                      </SelectContent>
                    </Select>
                    <span className="text-slate-400">→</span>
                    <Select value={trigTo} onValueChange={setTrigTo}>
                      <SelectTrigger className="w-36"><SelectValue placeholder={t("auto.toStatus", "В статус")}>{trigTo === ANY ? t("auto.anyStatus", "Любой") : ml(statusById.get(Number(trigTo))?.nameJson)}</SelectValue></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ANY}>{t("auto.anyStatus", "Любой")}</SelectItem>
                        {statuses.map((s: Status) => <StatusDropdownOption key={s.id} status={s} ml={ml} />)}
                      </SelectContent>
                    </Select>
                  </>
                )}
                {triggerType === "page_field_changed" && (
                  <>
                    <Select value={trigPageId} onValueChange={(v) => { setTrigPageId(v); setTrigPageFieldKey(""); }}>
                      <SelectTrigger className="w-52"><SelectValue placeholder={t("auto.page", "Страница")} /></SelectTrigger>
                      <SelectContent>
                        {mirrorPages.map((p) => (<SelectItem key={p.id} value={String(p.id)}>{pageLabel(p)}</SelectItem>))}
                      </SelectContent>
                    </Select>
                    {trigPageId && (
                      <PageFieldSelect pageId={Number(trigPageId)} value={trigPageFieldKey} onChange={setTrigPageFieldKey} ml={ml} t={t} className="w-44" placeholder={t("auto.pageField", "Поле страницы")} />
                    )}
                  </>
                )}
              </div>
              {triggerType === "manual_button" && (
                <div className="space-y-1.5" data-testid="section-button-label">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-slate-500">{t("auto.runOn", "Когда запускать")}</span>
                    <Select value={trigRunOn} onValueChange={(v) => setTrigRunOn(v as "button" | "card_save")}>
                      <SelectTrigger className="w-72" data-testid="select-run-on"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="button">{t("auto.runOn.button", "По кнопке в карточке")}</SelectItem>
                        <SelectItem value="card_save">{t("auto.runOn.cardSave", "Автоматически при сохранении карточки")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <MultilingualInput label={trigRunOn === "card_save" ? t("auto.runOnLabel", "Название в сообщении о результате") : t("auto.buttonLabel", "Надпись на кнопке")} value={trigButtonLabel} onChange={setTrigButtonLabel} />
                  <p className="text-[11px] text-slate-500">{trigRunOn === "card_save"
                    ? t("auto.runOnSaveHint", "Запускается после того, как пользователь с правом изменять запись сохранит её карточку. Если делать нечего (например, нет новых позиций), ничего не происходит.")
                    : t("auto.buttonHint", "Кнопка появляется в карточке записи. Запустить её может только пользователь с правом изменять запись; если надпись пустая, используется название автоматизации.")}</p>
                </div>
              )}
              <ActivityTriggerHint type={triggerType} />
              <ActivityTriggerOptions type={triggerType} value={monitor} error={monitorError}
                onChange={(patch) => { setMonitor((m) => ({ ...m, ...patch })); setMonitorError(null); }} />
              {!isMonitorTrigger(triggerType) && triggerType !== "date_reached" && triggerType !== INTERACTIVE_TRIGGER && triggerType !== "manual_button" && (
                <p className="text-[11px] text-slate-400">{t("auto.immediate", "Срабатывает сразу при событии, без расписания.")}</p>
              )}
              {triggerType === "page_field_changed" && mirrorPages.length === 0 && (
                <p className="text-xs text-amber-600">{t("auto.noMirrorPages", "Нет зеркальных страниц этой сущности с полями страницы.")}</p>
              )}
            </div>

            {/* Conditions */}
            <div className="space-y-2 rounded-md border border-slate-200 p-3">
              <Label className="text-sm font-semibold">{t("auto.conditions", "Условия")}</Label>
              <ConditionsEditor list={conditions} onChange={setConditions} fopts={fields} fmap={fieldByKey} sts={statuses} allowStatus conjunction={conditionConjunction} onConjunctionChange={setConditionConjunction} ownerEntityId={entityId} mirrorPages={mirrorPages} />
            </div>

            {triggerType === INTERACTIVE_TRIGGER && (
              <div className="space-y-3 rounded-md border border-sky-200 bg-sky-50/30 p-3" data-testid="section-interactive-transfer">
                <div className="flex items-center gap-2">
                  <ArrowRightLeft className="h-4 w-4 text-sky-600" />
                  <Label className="text-sm font-semibold">{is.title}</Label>
                  <Badge variant="outline" className="border-sky-200 text-sky-700 font-normal">{is.action}</Badge>
                </div>
                <div className="space-y-1 rounded-md border-s-2 border-sky-400 bg-white px-3 py-2 text-xs text-slate-600" data-testid="text-interactive-transfer-notes">
                  <p>{is.intro}</p>
                  <p className="font-medium text-slate-700">{is.actor}</p>
                  <p>{is.oneRule}</p>
                  <p className="text-slate-500">{is.enabledNote}</p>
                </div>
                {interactiveDuplicate && (
                  <div role="alert" className="flex gap-2 rounded-md border border-orange-200 bg-orange-50 px-3 py-2 text-xs text-orange-800" data-testid="alert-interactive-duplicate">
                    <AlertTriangle className="h-4 w-4 shrink-0" />{is.duplicate}
                  </div>
                )}
                <TransferConfigEditor entityId={entityId} value={transferDraft} onChange={setTransferDraft} touched={transferTouched} />
              </div>
            )}

            {/* Actions */}
            {triggerType !== INTERACTIVE_TRIGGER && <div className="space-y-3 rounded-md border border-slate-200 p-3">
              <Label className="text-sm font-semibold">{t("auto.actions", "Действия (по порядку)")}</Label>
              {actions.map((a, i) => (
                <ActionCard
                  key={i}
                  index={i}
                  total={actions.length}
                  draft={a}
                  currentEntityId={entityId}
                  currentFields={fields}
                  currentFieldByKey={fieldByKey}
                  currentStatuses={statuses}
                  entities={entities}
                  ml={ml}
                  t={t}
                  ValueControl={ValueControl}
                  ConditionsEditor={ConditionsEditor}
                  mirrorPages={mirrorPages}
                  allPages={allPages as Page[]}
                  onChange={(patch) => setAction(i, patch)}
                  onRemove={() => removeAction(i)}
                  onMove={(dir) => moveAction(i, dir)}
                  onTargetFieldsLoaded={cacheTargetFields}
                  triggerType={triggerType}
                  userOptions={userOptions}
                />
              ))}
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={addAction}>
                <Plus className="w-3.5 h-3.5" />{t("auto.addAction", "Добавить действие")}
              </Button>
            </div>}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>{t("common.cancel", "Отмена")}</Button>
            <Button data-testid="button-save-automation" onClick={handleSubmit} disabled={isPending} className="bg-blue-600 hover:bg-blue-700">
              {editing ? t("common.save", "Сохранить") : t("common.create", "Создать")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Run history */}
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("auto.historyTitle", "История запусков")}</DialogTitle>
            <DialogDescription>{t("auto.historyDesc", "Последние запуски автоматизаций этой сущности.")}</DialogDescription>
          </DialogHeader>
          {runs.length === 0 ? (
            <div className="text-center py-10 text-slate-400 text-sm">{t("auto.noRuns", "Запусков пока нет.")}</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-500">
                  <th className="text-start py-2 px-2">{t("auto.runTime", "Время")}</th>
                  <th className="text-start py-2 px-2">{t("auto.runAuto", "Автоматизация")}</th>
                  <th className="text-start py-2 px-2">{t("auto.runTrigger", "Триггер")}</th>
                  <th className="text-start py-2 px-2">{t("auto.runRecord", "Запись")}</th>
                  <th className="text-start py-2 px-2">{t("auto.runStatus", "Статус")}</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => {
                  const a = automations.find((x: Automation) => x.id === r.automationId);
                  return (
                    <tr key={r.id} className="border-b border-slate-50">
                      <td className="py-1.5 px-2 text-slate-500">{new Date(r.createdAt).toLocaleString()}</td>
                      <td className="py-1.5 px-2 text-slate-700">{a ? ml(a.nameJson) || `#${r.automationId}` : `#${r.automationId}`}</td>
                      <td className="py-1.5 px-2 text-slate-500">{r.triggerName ?? "—"}</td>
                      <td className="py-1.5 px-2 text-slate-500">{r.recordId == null ? "—" : `#${r.recordId}`}</td>
                      <td className="py-1.5 px-2">
                        <RunStatusBadge status={r.status} t={t} />
                        <AutomationRunDetails detail={r.detailJson} status={r.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!toDelete} onOpenChange={(open) => !open && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("auto.deleteTitle", "Удалить автоматизацию?")}</AlertDialogTitle>
            <AlertDialogDescription>{t("auto.deleteDesc", "Действие необратимо.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => toDelete && deleteMutation.mutate({ id: toDelete.id })}
            >
              {t("common.delete", "Удалить")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={folderDialogOpen} onOpenChange={setFolderDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingFolder ? t("auto.renameFolder", "Переименовать папку") : t("auto.createFolder", "Создать папку")}</DialogTitle>
            <DialogDescription>
              {t("auto.folderDialogDesc", "Папка помогает организовать список и не изменяет работу автоматизаций.")}
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <MultilingualInput label={t("auto.folderName", "Название папки")} value={nameJson} onChange={setNameJson} required />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFolderDialogOpen(false)}>{t("common.cancel", "Отмена")}</Button>
            <Button onClick={handleFolderSubmit} disabled={isFolderPending}>{t("common.save", "Сохранить")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!folderToDelete} onOpenChange={(open) => !open && setFolderToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("auto.deleteFolder", "Удалить папку?")}</AlertDialogTitle>
            <AlertDialogDescription>{t("auto.deleteFolderWarning", "Удалить папку? Автоматизации останутся без папки.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => folderToDelete && deleteFolderMutation.mutate({ id: folderToDelete.id })}
            >
              {t("common.delete", "Удалить")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function RunStatusBadge({ status, t }: { status: string; t: (k: string, d: string) => string }): ReactElement {
  if (status === "success") return <Badge className="bg-green-100 text-green-700 gap-1"><CheckCircle2 className="w-3 h-3" />{t("auto.success", "Успешно")}</Badge>;
  if (status === "error") return <Badge className="bg-red-100 text-red-700 gap-1"><XCircle className="w-3 h-3" />{t("auto.error", "Ошибка")}</Badge>;
  return <Badge className="bg-slate-100 text-slate-600 gap-1"><MinusCircle className="w-3 h-3" />{t("auto.skipped", "Пропущено")}</Badge>;
}

type ValueControlComp = (props: {
  fieldKey: string;
  raw: string;
  onChange: (v: string) => void;
  fmap: Map<string, Field>;
  sts: Status[];
  statusKey: boolean;
  ownerEntityId?: number;
}) => ReactElement;

type ConditionsEditorComp = (props: {
  allowSelfRecord?: boolean;
  list: ConditionDraft[];
  onChange: (next: ConditionDraft[]) => void;
  fopts: Field[];
  fmap: Map<string, Field>;
  sts: Status[];
  allowStatus: boolean;
  conjunction?: "and" | "or";
  onConjunctionChange?: (next: "and" | "or") => void;
  ownerEntityId?: number;
  fieldSourceOptions?: Field[];
  mirrorPages?: Page[];
}) => ReactElement;

/**
 * Type-aware value control for a PAGE-sourced condition: looks up the page
 * field's type and renders a select-options dropdown / boolean / number / date
 * control instead of a bare text input.
 */
function PageValueControl({
  pageId,
  fieldKey,
  value,
  onChange,
  ml,
  t,
}: {
  pageId: number;
  fieldKey: string;
  value: string;
  onChange: (v: string) => void;
  ml: (val: MultilingualText | string | undefined | null) => string;
  t: (k: string, d: string) => string;
}): ReactElement {
  const { data: pageFieldsRaw = [] } = useListPageFields(pageId, { query: { enabled: pageId > 0, queryKey: getListPageFieldsQueryKey(pageId) } });
  const f = (pageFieldsRaw as PageField[]).find((pf) => pf.fieldKey === fieldKey);
  const ph = t("auto.valuePlaceholder", "значение");
  if (f?.fieldType === "select") {
    const options = normalizeSelectOptions(f.optionsJson);
    return (
      <Select value={value || ""} onValueChange={onChange}>
        <SelectTrigger className="flex-1"><SelectValue placeholder={ph} /></SelectTrigger>
        <SelectContent>{options.map((o) => (<SelectItem key={o.value} value={o.value}>{ml(o.labelJson) || o.value}{o.archived ? ` (${t("fields.optionArchivedTag", "архив")})` : ""}</SelectItem>))}</SelectContent>
      </Select>
    );
  }
  if (f?.fieldType === "boolean") {
    return (
      <Select value={value || ""} onValueChange={onChange}>
        <SelectTrigger className="flex-1"><SelectValue placeholder={ph} /></SelectTrigger>
        <SelectContent>
          <SelectItem value="true">{t("auto.yes", "Да")}</SelectItem>
          <SelectItem value="false">{t("auto.no", "Нет")}</SelectItem>
        </SelectContent>
      </Select>
    );
  }
  if (f?.fieldType === "number" || f?.fieldType === "percent") {
    return <Input type="number" className="flex-1" value={value} onChange={(e) => onChange(e.target.value)} placeholder={ph} />;
  }
  if (f?.fieldType === "date") return <Input type="date" className="flex-1" value={value} onChange={(e) => onChange(e.target.value)} />;
  if (f?.fieldType === "datetime") return <Input type="datetime-local" className="flex-1" value={value} onChange={(e) => onChange(e.target.value)} />;
  return <Input className="flex-1" value={value} onChange={(e) => onChange(e.target.value)} placeholder={ph} />;
}

/**
 * Select of a mirror page's active page-local fields. When `storableOnly`, the
 * relation/lookup/function types (which have no stored scalar to read or write)
 * are excluded — used for set_field targets and field-mapping sources.
 */
function PageFieldSelect({
  pageId,
  value,
  onChange,
  ml,
  t,
  className,
  placeholder,
  storableOnly = false,
  readableOnly = false,
}: {
  pageId: number;
  value: string;
  onChange: (v: string) => void;
  ml: (val: MultilingualText | string | undefined | null) => string;
  t: (k: string, d: string) => string;
  className?: string;
  placeholder?: string;
  storableOnly?: boolean;
  /** Read-only source: excludes relation/lookup (no scalar) but ALLOWS function (computed at run time). */
  readableOnly?: boolean;
}): ReactElement {
  const { data: pageFieldsRaw = [] } = useListPageFields(pageId, { query: { enabled: pageId > 0, queryKey: getListPageFieldsQueryKey(pageId) } });
  const NON_STORABLE = new Set(["relation", "lookup", "function"]);
  const NON_READABLE = new Set(["relation", "lookup"]);
  const pageFields = (pageFieldsRaw as PageField[])
    .filter(
      (f) =>
        f.isActive &&
        f.fieldKey.trim() !== "" &&
        (!storableOnly || !NON_STORABLE.has(f.fieldType)) &&
        (!readableOnly || !NON_READABLE.has(f.fieldType)),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={className ?? "w-40"}><SelectValue placeholder={placeholder ?? t("auto.pageField", "Поле страницы")} /></SelectTrigger>
      <SelectContent>{pageFields.map((f) => (<SelectItem key={f.fieldKey} value={f.fieldKey}>{ml(f.nameJson) || f.fieldKey}</SelectItem>))}</SelectContent>
    </Select>
  );
}

/**
 * One action editor card. Rendered once per action so cross-entity hooks
 * (target entity fields/statuses) keep a stable order. Mapping and match
 * editors operate against the action's target entity.
 */
function ActionCard({
  index,
  total,
  draft,
  currentEntityId,
  currentFields,
  currentFieldByKey,
  currentStatuses,
  entities,
  ml,
  t,
  ValueControl,
  ConditionsEditor,
  mirrorPages,
  allPages,
  onChange,
  onRemove,
  onMove,
  onTargetFieldsLoaded,
  triggerType,
  userOptions,
}: {
  index: number;
  total: number;
  draft: ActionDraft;
  currentEntityId: number;
  currentFields: Field[];
  currentFieldByKey: Map<string, Field>;
  currentStatuses: Status[];
  entities: Entity[];
  ml: (val: MultilingualText | string | undefined | null) => string;
  t: (k: string, d: string) => string;
  ValueControl: ValueControlComp;
  ConditionsEditor: ConditionsEditorComp;
  mirrorPages: Page[];
  allPages: Page[];
  onChange: (patch: Partial<ActionDraft>) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  onTargetFieldsLoaded: (entityId: number, fields: Field[]) => void;
  triggerType: AutomationTriggerType;
  userOptions: UserOption[];
}): ReactElement {
  const pageLabel = usePagePathLabel();
  const { data: directRelations = [] } = useListEntityRelations(currentEntityId);
  const relationOptions = directRelations.flatMap((relation) => [
    ...(relation.sourceEntityId === currentEntityId ? [{ relation, direction: "forward" as const, targetId: relation.targetEntityId }] : []),
    ...(relation.targetEntityId === currentEntityId ? [{ relation, direction: "reverse" as const, targetId: relation.sourceEntityId }] : []),
  ]);
  const selectedRelation = relationOptions.find((option) => String(option.relation.id) === draft.relationId && (draft.relationDirection ? option.direction === draft.relationDirection : option.relation.sourceEntityId !== option.relation.targetEntityId));
  const relatedEntityId = selectedRelation?.targetId ?? 0;
  const { data: parentRelations = [] } = useListEntityRelations(relatedEntityId, {query:{enabled:draft.type==="archive_related_if_all" && relatedEntityId>0,queryKey:getListEntityRelationsQueryKey(relatedEntityId)}});
  const { data: relatedStatuses = [] } = useListEntityStatuses(relatedEntityId, { query: { enabled: draft.type === "set_related_status" && relatedEntityId > 0, queryKey: getListEntityStatusesQueryKey(relatedEntityId) } });
  const targetId = draft.targetEntityId ? Number(draft.targetEntityId) : 0;
  const crossEntity = draft.type === "create_record" || draft.type === "update_records_where";
  const { data: targetFieldsRaw = [] } = useListEntityFields(targetId, { query: { enabled: crossEntity && targetId > 0, queryKey: getListEntityFieldsQueryKey(targetId) } });
  const { data: targetStatuses = [] } = useListEntityStatuses(targetId, { query: { enabled: draft.type === "create_record" && targetId > 0, queryKey: getListEntityStatusesQueryKey(targetId) } });
  const targetFields = [...targetFieldsRaw].filter((f: Field) => f.isActive).sort((a: Field, b: Field) => a.sortOrder - b.sortOrder);
  const targetFieldByKey = new Map(targetFields.map((f: Field) => [f.fieldKey, f]));
  const targetMirrorPages = allPages.filter((p) => p.mirrorEntityId === targetId);
  const targetFieldsKey = targetFields.map((f: Field) => `${f.fieldKey}:${f.fieldType}`).join(",");
  const { data: documentTemplates = [] } = useListDocumentTemplates(
    { entityId: currentEntityId },
    {
      query: {
        enabled: draft.type === "generate_document" && currentEntityId > 0,
        queryKey: getListDocumentTemplatesQueryKey({ entityId: currentEntityId }),
      },
    },
  );
  // Revisions arrive newest first. An older action still selects the same template.
  const publishedTemplates = documentTemplates.filter(template =>
    !template.isArchived && template.revisions.some(r => r.state === "published"));
  const chosenTemplate = publishedTemplates.find(template => template.revisions.some(r =>
    r.state === "published" && String(r.id) === draft.revisionId));
  const { data: driveFolders = [] } = useListGoogleDriveFolders({
    query: { enabled: draft.type === "generate_document", retry: false, queryKey: getListGoogleDriveFoldersQueryKey() },
  });
  const { data: localFolders = [] } = useListLocalFolders({
    query: { enabled: draft.type === "generate_document", queryKey: getListLocalFoldersQueryKey() },
  });
  const fileFields = currentFields.filter((field) => field.isActive && (field.fieldType === "file" || field.fieldType === "files"));
  const outputField = fileFields.find(field => field.fieldKey === draft.targetFileFieldKey);

  useEffect(() => {
    if (targetId > 0 && targetFields.length > 0) onTargetFieldsLoaded(targetId, targetFields);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId, targetFieldsKey, onTargetFieldsLoaded]);

  const updMapping = (i: number, patch: Partial<MappingDraft>) => onChange({ mapping: draft.mapping.map((m, idx) => (idx === i ? { ...m, ...patch } : m)) });
  const addMapping = () => onChange({ mapping: [...draft.mapping, { targetFieldKey: targetFields[0]?.fieldKey ?? "", sourceType: "literal", value: "", sourceFieldKey: currentFields[0]?.fieldKey ?? "", sourceFieldSource: "entity", sourcePageId: "", targetFieldSource: "entity", targetPageId: "" }] });
  const rmMapping = (i: number) => onChange({ mapping: draft.mapping.filter((_, idx) => idx !== i) });

  return (
    <div className="rounded-md border border-slate-200 bg-slate-50/50 p-3 space-y-2">
      <div className="flex items-center gap-1.5">
        <span className="text-xs font-mono text-slate-400 w-5">{index + 1}.</span>
        <Select value={draft.type} onValueChange={(v) => onChange({ type: v as AutomationActionType })}>
          <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
          <SelectContent>{ACTION_TYPES.map((at) => (<SelectItem key={at.value} value={at.value}>{t(at.labelKey, at.label)}</SelectItem>))}</SelectContent>
        </Select>
        <div className="ml-auto flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-slate-400" disabled={index === 0} onClick={() => onMove(-1)}><ChevronUp className="w-3.5 h-3.5" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-slate-400" disabled={index === total - 1} onClick={() => onMove(1)}><ChevronDown className="w-3.5 h-3.5" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-red-500" onClick={onRemove}><Trash2 className="w-3.5 h-3.5" /></Button>
        </div>
      </div>

      {(draft.type === "add_label" || draft.type === "remove_label") && (
        <div className="pl-7"><Label>{t("auto.recordLabel", "Ярлык записи")}</Label>
          <RecordTagPicker value={draft.value} onChange={value => onChange({ value })} />
        </div>
      )}
      {draft.type === "set_field" && (
        <div className="flex items-center gap-1.5 pl-7">
          {mirrorPages.length > 0 && (
            <Select value={draft.targetFieldSource} onValueChange={(v) => onChange({ targetFieldSource: v as "entity" | "page", fieldKey: "", value: "", targetPageId: "" })}>
              <SelectTrigger className="w-28 shrink-0"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="entity">{t("auto.sourceEntity", "Запись")}</SelectItem>
                <SelectItem value="page">{t("auto.sourcePage", "Страница")}</SelectItem>
              </SelectContent>
            </Select>
          )}
          {draft.targetFieldSource === "page" ? (
            <>
              <Select value={draft.targetPageId} onValueChange={(v) => onChange({ targetPageId: v, fieldKey: "" })}>
                <SelectTrigger className="w-40"><SelectValue placeholder={t("auto.page", "Страница")} /></SelectTrigger>
                <SelectContent>{mirrorPages.map((p) => (<SelectItem key={p.id} value={String(p.id)}>{pageLabel(p)}</SelectItem>))}</SelectContent>
              </Select>
              {draft.targetPageId && (
                <PageFieldSelect pageId={Number(draft.targetPageId)} value={draft.fieldKey} onChange={(v) => onChange({ fieldKey: v, value: "" })} ml={ml} t={t} className="w-44" storableOnly />
              )}
              <span className="text-slate-400">=</span>
              {/* Same type-aware control as page-field conditions: lists and
                  yes/no fields offer their own values instead of free text. */}
              <PageValueControl pageId={Number(draft.targetPageId) || 0} fieldKey={draft.fieldKey} value={draft.value} onChange={(v) => onChange({ value: v })} ml={ml} t={t} />
            </>
          ) : (
            <>
              <Select value={draft.fieldKey} onValueChange={(v) => onChange({ fieldKey: v, value: "" })}>
                <SelectTrigger className="w-44"><SelectValue placeholder={t("auto.field", "Поле")} /></SelectTrigger>
                <SelectContent>{currentFields.map((f) => (<SelectItem key={f.fieldKey} value={f.fieldKey}>{ml(f.nameJson) || f.fieldKey}</SelectItem>))}</SelectContent>
              </Select>
              <span className="text-slate-400">=</span>
              <ValueControl fieldKey={draft.fieldKey} raw={draft.value} onChange={(v) => onChange({ value: v })} fmap={currentFieldByKey} sts={currentStatuses} statusKey={false} ownerEntityId={currentEntityId} />
            </>
          )}
        </div>
      )}

      {draft.type === "archive_related_if_all" && (
        <div className="space-y-3 ps-7 text-sm">
          <Select value={draft.relationId} onValueChange={relationId=>onChange({relationId,relationDirection:"forward",blockingRelationIds:[]})}>
            <SelectTrigger><SelectValue placeholder={t("auto.directRelation","Прямая связь")} /></SelectTrigger>
            <SelectContent>{directRelations.filter(r=>r.sourceEntityId===currentEntityId && r.targetEntityId!==currentEntityId && r.relationType==="many_to_one").map(r=><SelectItem key={r.id} value={String(r.id)}>{ml(r.nameJson)} → {ml(entities.find(e=>e.id===r.targetEntityId)?.nameJson)}</SelectItem>)}</SelectContent>
          </Select>
          <p>{t("auto.archiveAll","Архивировать, только если все записи по этой связи имеют статус:")}</p>
          <Select value={draft.statusId} onValueChange={statusId=>onChange({statusId})}>
            <SelectTrigger><SelectValue placeholder={t("auto.status","Статус")}>{ml(currentStatuses.find(s=>String(s.id)===draft.statusId)?.nameJson)||undefined}</SelectValue></SelectTrigger>
            <SelectContent>{currentStatuses.map(s=><StatusDropdownOption key={s.id} status={s} ml={ml}/>)}</SelectContent>
          </Select>
          <p>{t("auto.archiveBlock","Не архивировать при наличии хотя бы одной записи по отмеченным связям, включая архивные:")}</p>
          {parentRelations.filter(r=>String(r.id)!==draft.relationId).map(r=>{
            const forward=r.sourceEntityId===relatedEntityId;
            const ids=draft.blockingRelationIds??[];
            return <label key={r.id} className="flex items-center gap-2"><input type="checkbox" checked={ids.includes(r.id)} onChange={e=>onChange({blockingRelationIds:e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id)})}/>{ml(entities.find(e=>e.id===(forward?r.targetEntityId:r.sourceEntityId))?.nameJson)} · {ml(forward?r.nameJson:r.inverseNameJson)||r.relationKey}</label>;
          })}
        </div>
      )}
      {draft.type === "set_related_status" && (
        <div className="flex flex-wrap items-center gap-2 pl-7">
          <Select value={selectedRelation ? `${selectedRelation.relation.id}:${selectedRelation.direction}` : ""} onValueChange={(value) => {
            const [relationId, direction] = value.split(":");
            onChange({ relationId, relationDirection: direction as "forward" | "reverse", statusId: "" });
          }}>
            <SelectTrigger className="w-64"><SelectValue placeholder={t("auto.directRelation", "Прямая связь")} /></SelectTrigger>
            <SelectContent>{relationOptions.map(({ relation, direction, targetId: id }) => (
              <SelectItem key={`${relation.id}:${direction}`} value={`${relation.id}:${direction}`}>
                {ml(direction === "forward" ? relation.nameJson : relation.inverseNameJson) || relation.relationKey} → {ml(entities.find((entity) => entity.id === id)?.nameJson)} ({direction === "forward" ? "→" : "←"})
              </SelectItem>
            ))}</SelectContent>
          </Select>
          <Select value={draft.statusId} disabled={!selectedRelation} onValueChange={(statusId) => onChange({ statusId })}>
            <SelectTrigger className="w-44"><SelectValue placeholder={t("auto.status", "Статус")}>{ml(relatedStatuses.find(s => String(s.id) === draft.statusId)?.nameJson) || undefined}</SelectValue></SelectTrigger>
            <SelectContent>{relatedStatuses.map((status) => <StatusDropdownOption key={status.id} status={status} ml={ml} />)}</SelectContent>
          </Select>
          <p className="w-full text-xs text-slate-500">{t("auto.directOnly", "Только записи, напрямую связанные с записью запуска. Нет связей — нет изменений.")}</p>
        </div>
      )}
      {draft.type === "change_status" && (
        <div className="flex items-center gap-1.5 pl-7">
          <span className="text-xs text-slate-500">{t("auto.toStatus", "В статус")}</span>
          <Select value={draft.statusId} onValueChange={(v) => onChange({ statusId: v })}>
            <SelectTrigger className="w-44"><SelectValue placeholder={t("auto.status", "Статус")}>{ml(currentStatuses.find(s => String(s.id) === draft.statusId)?.nameJson) || undefined}</SelectValue></SelectTrigger>
            <SelectContent>{currentStatuses.map((s) => <StatusDropdownOption key={s.id} status={s} ml={ml} />)}</SelectContent>
          </Select>
        </div>
      )}

      {crossEntity && (
        <div className="space-y-2 pl-7">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-slate-500">{t("auto.targetEntity", "Сущность")}</span>
            <Select value={draft.targetEntityId} onValueChange={(v) => onChange({ targetEntityId: v, mapping: [], match: [] })}>
              <SelectTrigger className="w-52"><SelectValue placeholder={t("auto.selectEntity", "Выберите сущность")} /></SelectTrigger>
              <SelectContent>{entities.map((e) => (<SelectItem key={e.id} value={String(e.id)}>{ml(e.nameJson)}</SelectItem>))}</SelectContent>
            </Select>
            {draft.type === "create_record" && targetId > 0 && (
              <>
                <span className="text-xs text-slate-500">{t("auto.statusOptional", "статус")}</span>
                <Select value={draft.statusId || ANY} onValueChange={(v) => onChange({ statusId: v === ANY ? "" : v })}>
                  <SelectTrigger className="w-36"><SelectValue>{draft.statusId ? ml(targetStatuses.find(s => String(s.id) === draft.statusId)?.nameJson) : t("auto.defaultStatus", "По умолчанию")}</SelectValue></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ANY}>{t("auto.defaultStatus", "По умолчанию")}</SelectItem>
                    {targetStatuses.map((s: Status) => <StatusDropdownOption key={s.id} status={s} ml={ml} />)}
                  </SelectContent>
                </Select>
              </>
            )}
          </div>

          {draft.type === "update_records_where" && targetId > 0 && (
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500">{t("auto.matchConditions", "Условия выбора записей")}</Label>
              <ConditionsEditor list={draft.match} onChange={(next) => onChange({ match: next })} fopts={targetFields} fmap={targetFieldByKey} sts={targetStatuses} allowStatus ownerEntityId={targetId} allowSelfRecord={targetId === currentEntityId} fieldSourceOptions={currentFields} />
              {draft.match.filter((c) => c.fieldKey).length === 0 && (
                <div className="rounded-md border border-red-300 bg-red-50 p-2.5 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-red-700">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{t("auto.allRecordsWarn", "Без условий выбора это действие изменит ВСЕ записи выбранной сущности. Существующие значения будут перезаписаны без возможности отмены.")}</span>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium text-red-700 cursor-pointer">
                    <Checkbox checked={draft.confirmAllRecords} onCheckedChange={(v) => onChange({ confirmAllRecords: v === true })} />
                    {t("auto.allRecordsConfirm", "Я понимаю, что изменятся все записи")}
                  </label>
                </div>
              )}
            </div>
          )}

          {targetId > 0 && (
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500">{t("auto.fieldMapping", "Значения полей")}</Label>
              {draft.mapping.map((m, i) => {
                // Page-target mappings belong to mirror pages of the ACTION's
                // target entity, which may differ from the automation entity.
                // Existing page-target configurations remain visible even if
                // their page was later removed, so the editor never renders a
                // page field as a blank entity-field dropdown.
                const allowPageTarget =
                  draft.type === "update_records_where" &&
                  targetMirrorPages.length > 0;
                const toPage =
                  draft.type === "update_records_where" &&
                  m.targetFieldSource === "page";
                return (
                <div key={i} className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5">
                    {allowPageTarget && (
                      <Select value={m.targetFieldSource ?? "entity"} onValueChange={(v) => updMapping(i, { targetFieldSource: v as "entity" | "page", targetFieldKey: "", targetPageId: "", value: "" })}>
                        <SelectTrigger className="w-24 shrink-0"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="entity">{t("auto.sourceEntity", "Запись")}</SelectItem>
                          <SelectItem value="page">{t("auto.sourcePage", "Страница")}</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                    {toPage ? (
                      <>
                        <Select value={m.targetPageId ?? ""} onValueChange={(v) => updMapping(i, { targetPageId: v, targetFieldKey: "" })}>
                          <SelectTrigger className="w-36 shrink-0"><SelectValue placeholder={t("auto.page", "Страница")} /></SelectTrigger>
                          <SelectContent>{targetMirrorPages.map((p) => (<SelectItem key={p.id} value={String(p.id)}>{pageLabel(p)}</SelectItem>))}</SelectContent>
                        </Select>
                        {m.targetPageId && (
                          <PageFieldSelect pageId={Number(m.targetPageId)} value={m.targetFieldKey} onChange={(v) => updMapping(i, { targetFieldKey: v })} ml={ml} t={t} className="w-40" storableOnly placeholder={t("auto.targetField", "Поле")} />
                        )}
                      </>
                    ) : (
                      <Select value={m.targetFieldKey} onValueChange={(v) => updMapping(i, { targetFieldKey: v })}>
                        <SelectTrigger className="w-40"><SelectValue placeholder={t("auto.targetField", "Поле")} /></SelectTrigger>
                        <SelectContent>{targetFields.map((f) => (<SelectItem key={f.fieldKey} value={f.fieldKey}>{ml(f.nameJson) || f.fieldKey}</SelectItem>))}</SelectContent>
                      </Select>
                    )}
                    <span className="text-slate-400">=</span>
                    <Select value={m.sourceType} onValueChange={(v) => updMapping(i, { sourceType: v as "literal" | "field" | "combined" })}>
                      <SelectTrigger className="w-28 shrink-0"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="literal">{t("auto.literal", "Значение")}</SelectItem>
                        <SelectItem value="field">{t("auto.fromField", "Из поля")}</SelectItem>
                        <SelectItem value="combined">{t("auto.combined", "Комбинированное")}</SelectItem>
                      </SelectContent>
                    </Select>
                    {m.sourceType === "field" ? (
                      mirrorPages.length > 0 ? (
                        <>
                          <Select value={m.sourceFieldSource ?? "entity"} onValueChange={(v) => updMapping(i, { sourceFieldSource: v as "entity" | "page", sourceFieldKey: "", sourcePageId: "" })}>
                            <SelectTrigger className="w-24 shrink-0"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="entity">{t("auto.sourceEntity", "Запись")}</SelectItem>
                              <SelectItem value="page">{t("auto.sourcePage", "Страница")}</SelectItem>
                            </SelectContent>
                          </Select>
                          {m.sourceFieldSource === "page" ? (
                            <>
                              <Select value={m.sourcePageId ?? ""} onValueChange={(v) => updMapping(i, { sourcePageId: v, sourceFieldKey: "" })}>
                                <SelectTrigger className="w-36 shrink-0"><SelectValue placeholder={t("auto.page", "Страница")} /></SelectTrigger>
                                <SelectContent>{mirrorPages.map((p) => (<SelectItem key={p.id} value={String(p.id)}>{pageLabel(p)}</SelectItem>))}</SelectContent>
                              </Select>
                              {m.sourcePageId && (
                                <PageFieldSelect pageId={Number(m.sourcePageId)} value={m.sourceFieldKey} onChange={(v) => updMapping(i, { sourceFieldKey: v })} ml={ml} t={t} className="flex-1 min-w-0" readableOnly />
                              )}
                            </>
                          ) : (
                            <Select value={m.sourceFieldKey} onValueChange={(v) => updMapping(i, { sourceFieldKey: v })}>
                              <SelectTrigger className="flex-1 min-w-0"><SelectValue placeholder={t("auto.sourceField", "Поле-источник")} /></SelectTrigger>
                              <SelectContent>{currentFields.map((f) => (<SelectItem key={f.fieldKey} value={f.fieldKey}>{ml(f.nameJson) || f.fieldKey}</SelectItem>))}</SelectContent>
                            </Select>
                          )}
                        </>
                      ) : (
                        <Select value={m.sourceFieldKey} onValueChange={(v) => updMapping(i, { sourceFieldKey: v })}>
                          <SelectTrigger className="flex-1 min-w-0"><SelectValue placeholder={t("auto.sourceField", "Поле-источник")} /></SelectTrigger>
                          <SelectContent>{currentFields.map((f) => (<SelectItem key={f.fieldKey} value={f.fieldKey}>{ml(f.nameJson) || f.fieldKey}</SelectItem>))}</SelectContent>
                        </Select>
                      )
                    ) : m.sourceType === "combined" ? (
                      <span className="flex-1 min-w-0 truncate text-xs text-slate-400">{t("auto.combinedTemplateBelow", "Шаблон ниже")}</span>
                    ) : toPage && m.targetPageId ? (
                      <PageValueControl
                        pageId={Number(m.targetPageId)}
                        fieldKey={m.targetFieldKey}
                        value={m.value}
                        onChange={(v) => updMapping(i, { value: v })}
                        ml={ml}
                        t={t}
                      />
                    ) : (
                      <ValueControl fieldKey={m.targetFieldKey} raw={m.value} onChange={(v) => updMapping(i, { value: v })} fmap={targetFieldByKey} sts={targetStatuses} statusKey={false} ownerEntityId={targetId} />
                    )}
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-slate-400 shrink-0" onClick={() => rmMapping(i)}><X className="w-3.5 h-3.5" /></Button>
                  </div>
                  {m.sourceType === "combined" && (
                    <div className="min-w-0 rounded-md border border-slate-100 bg-slate-50/50 p-2">
                      <FormulaEditor
                        value={m.value}
                        onChange={(v) => updMapping(i, { value: v })}
                        hideFunctions
                        fields={[
                          { key: STATUS_KEY, label: t("auto.recordStatus", "Статус записи") },
                          ...currentFields.map((f) => ({ key: f.fieldKey, label: ml(f.nameJson) || f.fieldKey })),
                        ]}
                        label={t("auto.combinedTemplate", "Шаблон значения")}
                        placeholder={t("auto.combinedPlaceholder", "Доставлено в покрасочную ({painter})")}
                        insertLabel={t("auto.combinedInsert", "Вставить поле:")}
                        hint={t("auto.combinedHint", "Свободный текст + значения полей записи через {ключ_поля}. Подставляются при срабатывании автоматизации.")}
                      />
                    </div>
                  )}
                </div>
                );
              })}
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={addMapping}><Plus className="w-3.5 h-3.5" />{t("auto.addMapping", "Добавить поле")}</Button>
            </div>
          )}
          {draft.type === "create_record" && targetId > 0 && (
            <CreateRecordLinkOptions currentEntityId={currentEntityId} currentFields={currentFields} targetEntityId={targetId}
              targetFields={targetFields} linkBackFieldKey={draft.linkBackFieldKey} copyLines={draft.copyLines}
              onChange={(patch) => onChange(patch)} />
          )}
        </div>
      )}

      {(draft.type === "notify" || draft.type === "create_task") && (
        <RecipientActionEditor type={draft.type} index={index} draft={draft.recipients} triggerType={triggerType}
          userOptions={userOptions} fields={currentFields} ml={ml}
          onChange={(patch) => onChange({ recipients: { ...draft.recipients, ...patch } })} />
      )}

      {draft.type === "webhook" && (
        <div className="space-y-2 pl-7">
          <Input value={draft.url} onChange={(e) => onChange({ url: e.target.value })} placeholder="https://example.com/hook" />
          <WebhookTestButton entityId={currentEntityId} url={draft.url}
            includeRecord={draft.includeRecord} language={draft.webhookLanguage} selectedFields={draft.selectedFields} />
          <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <Checkbox checked={draft.includeRecord} onCheckedChange={(v) => onChange({ includeRecord: v === true })} />
            {t("auto.includeRecord", "Передавать данные записи")}
          </label>
          {draft.includeRecord && <>
            <WebhookFieldSelector entityId={currentEntityId} fields={currentFields} pages={mirrorPages}
              value={draft.selectedFields} onChange={selectedFields => onChange({ selectedFields })} label={ml} />
            <Label>{t("auto.webhookLanguage", "Язык отображения")}</Label>
            <Select value={draft.webhookLanguage} onValueChange={(value) => onChange({ webhookLanguage: value as "ru" | "en" | "he" })}>
              <SelectTrigger data-testid="webhook-display-language"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ru">Русский</SelectItem>
                <SelectItem value="en">English</SelectItem>
                <SelectItem value="he">עברית</SelectItem>
              </SelectContent>
            </Select>
          </>}
        </div>
      )}

      {draft.type === "generate_document" && (
        <div className="space-y-3 ps-7">
          <div className="space-y-1.5">
            <Label className="text-xs text-slate-500">{t("auto.documentTemplate", "Published template")}</Label>
            <Select value={chosenTemplate ? String(chosenTemplate.id) : ""} onValueChange={(value) => {
              const latest = publishedTemplates.find(template => String(template.id) === value)
                ?.revisions.find(r => r.state === "published");
              if (latest) onChange({ revisionId: String(latest.id) });
            }}>
              <SelectTrigger data-testid={`select-document-revision-${index}`}>
                <SelectValue placeholder={t("auto.chooseDocumentTemplate", "Choose a published template")} />
              </SelectTrigger>
              <SelectContent>
                {publishedTemplates.map(template => (
                  <SelectItem key={template.id} value={String(template.id)}>
                    {template.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-slate-500">{t("auto.latestPublishedTemplate", "При каждом запуске используется последняя опубликованная версия шаблона. Черновики не используются.")}</p>
            {publishedTemplates.length === 0 && (
              <p className="text-xs text-amber-700">
                {t("auto.noPublishedDocuments", "This entity has no published document templates. Create and publish one in Modules → Documents.")}
              </p>
            )}
          </div>
          <div className="grid gap-3 rounded-md border border-blue-100 bg-blue-50/60 p-3 sm:grid-cols-2">
            <div className="space-y-1"><Label className="text-xs">{t("auto.documentFormat", "Format")}</Label><Select value={draft.outputFormat} onValueChange={(outputFormat) => onChange({ outputFormat: outputFormat as "docx" | "pdf" })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="docx">DOCX</SelectItem><SelectItem value="pdf">PDF</SelectItem></SelectContent></Select></div>
            <div className="space-y-1"><Label className="text-xs">{t("auto.documentDestination", "Destination")}</Label><Select value={draft.destination} onValueChange={(destination) => onChange({ destination: destination as "local" | "gdrive", localFolderId: "", driveFolderId: "" })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="local">{t("auto.documentLocal", "Local managed storage")}</SelectItem><SelectItem value="gdrive">Google Drive</SelectItem></SelectContent></Select></div>
            {draft.destination === "local" ? <div className="space-y-1"><Label className="text-xs">{t("auto.localFolder", "Managed local folder")}</Label><Select value={draft.localFolderId} onValueChange={(localFolderId) => onChange({ localFolderId })}><SelectTrigger><SelectValue placeholder={t("auto.chooseFolder", "Choose folder")} /></SelectTrigger><SelectContent>{localFolders.map((folder) => <SelectItem key={folder.id} value={String(folder.id)}>{folder.name}</SelectItem>)}</SelectContent></Select>{!draft.localFolderId && <p className="text-xs text-red-600">{t("auto.folderRequired", "Folder is required")}</p>}</div> : <div className="space-y-1"><Label className="text-xs">{t("auto.driveFolder", "Managed Drive folder")}</Label><Select value={draft.driveFolderId} onValueChange={(driveFolderId) => onChange({ driveFolderId })}><SelectTrigger><SelectValue placeholder={t("auto.chooseFolder", "Choose folder")} /></SelectTrigger><SelectContent>{driveFolders.map((folder) => <SelectItem key={folder.driveFolderId} value={folder.driveFolderId}>{folder.name}</SelectItem>)}</SelectContent></Select>{!draft.driveFolderId && <p className="text-xs text-red-600">{t("auto.folderRequired", "Folder is required")}</p>}</div>}
            <div className="space-y-1"><Label className="text-xs">{t("auto.documentFileField", "Target file field")}</Label><Select value={draft.targetFileFieldKey} onValueChange={(targetFileFieldKey) => onChange({ targetFileFieldKey, targetDocumentTypeId: "" })}><SelectTrigger><SelectValue placeholder={t("auto.chooseFileField", "Choose file field")} /></SelectTrigger><SelectContent>{fileFields.map((field) => <SelectItem key={field.fieldKey} value={field.fieldKey}>{ml(field.nameJson) || field.fieldKey}</SelectItem>)}</SelectContent></Select>{!draft.targetFileFieldKey && <p className="text-xs text-red-600">{t("auto.fileFieldRequired", "File field is required")}</p>}</div>
            {outputField?.fieldType === "files" && <div className="space-y-1">
              <Label className="text-xs">{t("statuses.documentType", "Тип документа")}</Label>
              <Select value={draft.targetDocumentTypeId} onValueChange={targetDocumentTypeId=>onChange({targetDocumentTypeId})}>
                <SelectTrigger data-testid={`select-document-type-${index}`}><SelectValue placeholder={t("statuses.documentType", "Тип документа")} /></SelectTrigger>
                <SelectContent>{normalizeDocumentTypes(outputField.fileConfigJson).map(type=><SelectItem key={type.id} value={type.id}>{type.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>}
            <div className="space-y-2 sm:col-span-2"><Label className="text-xs">{t("auto.documentFilename", "Динамическое имя файла")}</Label><DriveNameTemplateEditor sections={typeof draft.filenameTemplate === "object" ? draft.filenameTemplate.sections : [{ kind: "text", text: draft.filenameTemplate }]} onChange={(sections) => onChange({ filenameTemplate: { sections } })} t={t} entityOnlyId={currentEntityId} defaultSource={`e:${currentEntityId}`} previewExtension={draft.outputFormat} />{!(typeof draft.filenameTemplate === "object" ? draft.filenameTemplate.sections.some((section) => section.kind === "text" ? Boolean(section.text?.trim()) : section.kind === "field" ? Boolean(section.fieldKey?.trim()) : true) : draft.filenameTemplate.trim()) && <p className="text-xs text-red-600">{t("auto.filenameRequired", "Добавьте хотя бы одну непустую секцию имени")}</p>}</div>
            <div className="space-y-1 sm:col-span-2"><Label className="text-xs">{t("auto.documentOverwrite", "Если в целевом поле уже есть файл")}</Label><Select value={draft.overwrite} onValueChange={(overwrite) => onChange({ overwrite: overwrite as "replace" | "error" })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="replace">{t("auto.replace", "Заменить существующий файл")}</SelectItem><SelectItem value="error">{t("auto.failIfExists", "Завершить с ошибкой без замены")}</SelectItem></SelectContent></Select><p className="text-xs text-slate-500">{outputField?.fieldType === "files" ? t("auto.documentVersionHint", "Замена сохраняет предыдущую версию этого шаблона. Другие документы не меняются.") : t("auto.documentOverwriteHint", "Проверяется значение file-поля записи в базе ERP, а не наличие файла с таким именем в папке.")}</p></div>
          </div>
        </div>
      )}
    </div>
  );
}

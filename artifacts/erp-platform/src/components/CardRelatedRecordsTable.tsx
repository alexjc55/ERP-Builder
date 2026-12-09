import { useServerColumnWidths } from "@/lib/columnWidthPrefs";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { normalizeSelectOptions, choosableSelectOptions } from "@/lib/selectOptions";
import { DataDirectionContent } from "./DataDirectionContent";
import { resolveDataDirection, type DataDirection } from "@/lib/dataDirection";
import type { ComponentProps } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getRecord,
  useGetEntity,
  useListEntityTransitions,
  getGetEntityQueryKey,
  getListEntityTransitionsQueryKey,
  deleteRecord,
  useGetSettings,
  useGetPage,
  getGetPageQueryKey,
  updateRecord,
  getEntityRelatedValues,
  useListEntityFields,
  useListEntityRelations,
  useGetRelation,
  getGetRelationQueryKey,
  useListEntityStatuses,
  getListEntityStatusesQueryKey,
  useCreateEntityRecord,
  useUpdateRecord,
  getListEntityFieldsQueryKey,
  useGetTransferPolicy,
  getGetTransferPolicyQueryKey,
  useGetRecordTransferProgress,
  getGetRecordTransferProgressQueryKey,
  type EntityRecord,
  type Field,
  type PageRelatedValue,
} from "@workspace/api-client-react";
import { Plus, Loader2, X, Check, Lock, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { useML, useT, useLang } from "@/lib/i18n";
import { useToast } from "@/hooks/use-toast";
import { isAutoNumberField } from "@/lib/numberingVat";
import { useRelationValueCopy } from "./RelationValueCopy";
import { CompactStatus } from "./CompactStatus";
import { copiedValuesToStored, isFilledValue, type CopiedFormValue } from "@/lib/copyValue";
import { buildFormulaScope, formatFormulaResult, DEFAULT_FORMULA_TIME_ZONE, DEFAULT_WORKING_DAYS } from "@workspace/formula";
import { AffixedNumericValue } from "./AffixedNumericValue";

/** Scalar types the inline grid edits with a plain input. Everything else stays read-only here. */
const TEXT_TYPES = new Set(["text", "textarea", "email", "url", "phone"]);
function FieldCell({ direction, children, ...props }: ComponentProps<"td"> & { direction: DataDirection }) {
  return <td {...props}><DataDirectionContent direction={direction}>{children}</DataDirectionContent></td>;
}
const NUMBER_TYPES = new Set(["number", "percent"]);
/** Single-choice option fields: stored value is the option's stable `value`, never its label. */
const SELECT_TYPES = new Set(["select"]);
const MIN_COL_W = 56;
const KEY_STEP = 16;

/** Former browser-only key of one related table's widths (read once for upload). */
export function relatedWidthsKey(userId: number | string | undefined, entityId: number, fieldKey: string) {
  return `erp:related-colwidths:${userId ?? "anon"}:${entityId}:${fieldKey}`;
}
function isRtlEl(el: Element | null) { return !!el && getComputedStyle(el).direction === "rtl"; }
/** System sentinel column (same key as list views): the record's own entity status. */
export const RELATED_STATUS_COLUMN = "__status__";
const TRANSFERRED_COLUMN = "__transferred__";
const REMAINING_COLUMN = "__remaining__";
const defaultColW = (key: string) => key === TRANSFERRED_COLUMN || key === REMAINING_COLUMN ? 110 : 160;

export type RelationDraftInputArgs = {
  /** The related (child) entity that owns the relation field. */
  entityId: number;
  field: Field;
  value: number | null;
  onChange: (id: number | null) => void;
};
export type RelationRowEditorArgs = {
  entityId: number;
  field: Field;
  record: EntityRecord;
  currentLinkedId: number | null;
  display: ReactNode;
  onChanged: () => void;
  /** Present when the field drives copy-on-select targets: replaces the plain link write. */
  interceptChoose?: (linkedRecordId: number | null, link: () => Promise<number | undefined>) => Promise<boolean | void>;
};

type DraftValue = string | number | null;
/** `copied` holds copy-on-select values for fields without a draft input. */
type Draft = { key: number; values: Record<string, DraftValue>; copied?: Record<string, CopiedFormValue>; error?: string };

/** Cell wrapping: also defeats `truncate`/`nowrap` on nested spans (relation picker buttons, badges). */
const WRAP = "whitespace-normal [overflow-wrap:anywhere] [&_*]:!whitespace-normal [&_*]:[overflow-wrap:anywhere] [&_.truncate]:!overflow-visible [&_.truncate]:![text-overflow:clip]";

function isEmpty(v: unknown) { return v == null || v === ""; }

// Rows typed in a NEW (not yet saved) parent card. They cannot be created
// before the parent exists, so they wait here until the parent is created.
// Only rows explicitly handed to a concrete new parent id are ever saved.
const unsavedCreateDrafts = new Map<string, Draft[]>();
const claimedCreateDrafts = new Map<string, Draft[]>();
const draftStoreKey = (entityId: number, fieldKey: string) => `${entityId}:${fieldKey}`;
export type CreateDraftSnapshot = Map<string, Draft[]>;
/** Rows currently shown in a card's related table; `complete` is false when some linked rows are not visible. */
export type LiveRelatedRows = { relationId: number; rows: Record<string, unknown>[]; complete: boolean };
/** Take the typed child rows of the new-record card before the parent is created. */
export function takeCreateDrafts(entityId: number): CreateDraftSnapshot {
  const out: CreateDraftSnapshot = new Map();
  for (const [key, rows] of [...unsavedCreateDrafts]) {
    if (!key.startsWith(`${entityId}:`)) continue;
    unsavedCreateDrafts.delete(key);
    if (rows.length) out.set(key, rows);
  }
  return out;
}
/** Parent creation failed: the card stays open, keep its rows pending. */
export function restoreCreateDrafts(snapshot: CreateDraftSnapshot) {
  for (const [key, rows] of snapshot) if (!unsavedCreateDrafts.get(key)?.length) unsavedCreateDrafts.set(key, rows);
}
/** Hand the typed child rows to the parent that was just created. */
export function claimCreateDrafts(snapshot: CreateDraftSnapshot, parentRecordId: number) {
  for (const [key, rows] of snapshot) claimedCreateDrafts.set(`${key}:${parentRecordId}`, rows);
}

/** Single-select catalog relation without dependency/page projection: the shared picker supports it as-is. */
function relationInlineSupported(f: Field) {
  const c = f.relationConfigJson;
  return f.fieldType === "relation" && c?.selectionMode !== "multiple" && !c?.relatedPageId
    && !(f.dependencyConfigJson?.dependsOnFieldKey);
}
function scalarInlineSupported(f: Field) {
  return (TEXT_TYPES.has(f.fieldType) || NUMBER_TYPES.has(f.fieldType) || SELECT_TYPES.has(f.fieldType)) && !isAutoNumberField(f);
}

/** Converts input text into the stored scalar; throws on an invalid number. */
function toStored(f: Field, raw: DraftValue): string | number | null {
  if (isEmpty(raw)) return null;
  if (NUMBER_TYPES.has(f.fieldType)) {
    const n = typeof raw === "number" ? raw : Number(String(raw).trim().replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(n)) throw new Error("NaN");
    return n;
  }
  if (SELECT_TYPES.has(f.fieldType)) {
    const v = String(raw);
    // Only a configured option value may be stored (labels are never persisted).
    if (!normalizeSelectOptions(f.optionsJson).some(o => o.value === v)) throw new Error("option");
    return v;
  }
  return String(raw);
}

function errStatus(e: unknown) { return (e as { status?: number } | null)?.status; }
function errText(e: unknown): string | undefined {
  const data = (e as { data?: { error?: unknown } } | null)?.data;
  if (data && typeof data.error === "string") return data.error;
  return e instanceof Error ? e.message : undefined;
}

/**
 * Embedded related-records table for a card "relatedTable" block. Records are
 * fetched one by one through getRecord, so the server's record-level
 * authorization decides what is shown; denied records are counted, never
 * rendered. Columns are limited to fields the viewer may see on the related
 * entity.
 *
 * When `editable` is set and a saved parent record exists, the table becomes a
 * small grid: scalar text/number cells save in place (expectedVersion CAS), and
 * draft rows create child records with the back-reference to the parent sent
 * atomically in relationSelections. Relation cells use the caller's shared
 * pickers (render props); unsupported field types remain read-only and a
 * required unsupported field disables inline adding (use the full form).
 */
export function CardRelatedRecordsTable({
  entityId, pageId, field, relatedEntityIdHint, ids, columns, renderValue, refreshKey = 0,
  editable = false, parentRecordId = null, progressRecordId = null, draftOnly = false, onLiveRows, onChanged, renderRelationDraftInput, renderRelationRowEditor,
  renderLinkedFilesCell,
}: {
  entityId: number;
  pageId?: number;
  field: Field;
  relatedEntityIdHint?: number;
  ids: number[];
  columns: string[];
  /** Bumped by the form after link changes / linked-record saves to reload values. */
  refreshKey?: number;
  renderValue: (field: Field, value: unknown) => ReactNode;
  /** The card mode allows writing (edit mode, not view-only). Permissions are still checked here. */
  editable?: boolean;
  /** Saved parent record id; inline editing is never offered without it. */
  parentRecordId?: number | null;
  /** Saved record whose transferred / remaining position quantities are shown (also in view mode). */
  progressRecordId?: number | null;
  /** New, unsaved parent: rows can be typed now and are saved right after the parent is created. */
  draftOnly?: boolean;
  /** Live rows (saved + typed, formulas evaluated) so the parent card can recompute its totals before saving. */
  onLiveRows?: (live: LiveRelatedRows | null) => void;
  /** Called after a child record was created/updated so the form reloads links. */
  onChanged?: () => void;
  renderRelationDraftInput?: (args: RelationDraftInputArgs) => ReactNode;
  renderRelationRowEditor?: (args: RelationRowEditorArgs) => ReactNode;
  /** Write-through lookup onto a file field of the linked record (e.g. the
   * catalogue product's template): shows the linked file and lets the user
   * upload one into the linked record when allowed. Saved and draft rows. */
  renderLinkedFilesCell?: (args: { field: Field; linkedRecordId: number; display: ReactNode; editable: boolean; onSaved: () => void }) => ReactNode;
}) {
  const t = useT();
  const ml = useML();
  const { lang } = useLang();
  const { data: settings } = useGetSettings();
  const { data: page } = useGetPage(pageId ?? 0, { query: { queryKey: getGetPageQueryKey(pageId ?? 0), enabled: pageId != null } });
  const contentDirection = (c: Field) => resolveDataDirection(c.textDirection, page?.textDirection, settings?.textDirection, lang);
  const { toast } = useToast();
  const { fieldAccess, canRecord, user, isSuperAdmin } = useAuth();
  const { data: relations = [] } = useListEntityRelations(entityId);
  const relationId = field.relationConfigJson?.relationId;
  const listed = relations.find(r => r.id === relationId);
  // Inverse relations (this entity is the target) may be missing from the entity's
  // relation list; fetch the relation by id. The server still authorizes the read.
  const { data: fetchedRelation } = useGetRelation(relationId ?? 0, {
    query: { enabled: relationId != null && !listed && relatedEntityIdHint == null, queryKey: getGetRelationQueryKey(relationId ?? 0), retry: false },
  });
  const relation = listed ?? fetchedRelation;
  const relatedEntityId = relatedEntityIdHint
    ?? (relation ? (relation.sourceEntityId === entityId ? relation.targetEntityId : relation.sourceEntityId) : undefined);
  const { data: relFields = [], isLoading: fieldsLoading } = useListEntityFields(relatedEntityId ?? 0, {
    query: { enabled: relatedEntityId != null, queryKey: getListEntityFieldsQueryKey(relatedEntityId ?? 0) },
  });
  const visible = relFields.filter(f => f.isActive && fieldAccess(f, relatedEntityId as number) !== "hidden");
  const cols: Field[] = (columns.length
    ? columns.map(k => visible.find(f => f.fieldKey === k)).filter((f): f is Field => !!f)
    : [...visible].sort((a, b) => a.sortOrder - b.sortOrder).slice(0, 4));
  const { data: relStatuses = [] } = useListEntityStatuses(relatedEntityId ?? 0, {
    query: { enabled: relatedEntityId != null, queryKey: getListEntityStatusesQueryKey(relatedEntityId ?? 0) },
  });
  const statusById = new Map(relStatuses.map(st => [st.id, st]));
  const { data: relatedEntity } = useGetEntity(relatedEntityId ?? 0, { query: { queryKey: getGetEntityQueryKey(relatedEntityId ?? 0), enabled: relatedEntityId != null } });
  const { data: transitions } = useListEntityTransitions(relatedEntityId ?? 0, { query: { queryKey: getListEntityTransitionsQueryKey(relatedEntityId ?? 0), enabled: relatedEntityId != null } });
  const [statusEditing, setStatusEditing] = useState<number | null>(null);
  const [statusPending, setStatusPending] = useState<number | null>(null);
  // Explicit sentinel keeps its configured position; default columns append it when the entity has statuses.
  const statusIndex = columns.length ? columns.filter(k => k === RELATED_STATUS_COLUMN || visible.some(f => f.fieldKey === k)).indexOf(RELATED_STATUS_COLUMN)
    : (relStatuses.length ? cols.length : -1);
  const showStatus = statusIndex >= 0;
  const needsProjection = cols.some(c => c.fieldType === "relation" || c.fieldType === "lookup");
  const idsKey = [...ids].sort((a, b) => a - b).join(",");
  const queryClient = useQueryClient();
  const tableQueryKey = ["card-related-table", user?.id, entityId, field.fieldKey, parentRecordId, relatedEntityId, idsKey, needsProjection] as const;

  const query = useQuery({
    queryKey: tableQueryKey,
    enabled: relatedEntityId != null && ids.length > 0,
    staleTime: 0,
    retry: false,
    queryFn: async () => {
      const settled = await Promise.allSettled(ids.map(id => getRecord(id)));
      const records: EntityRecord[] = [];
      let denied = 0;
      for (const r of settled) {
        if (r.status === "fulfilled") { records.push(r.value as EntityRecord); continue; }
        const status = (r.reason as { status?: number } | null)?.status;
        // Only authorization/absence is an expected outcome; anything else fails loudly.
        if (status === 403 || status === 404) denied += 1;
        else throw r.reason;
      }
      const projections = new Map<string, PageRelatedValue>();
      const projectedTypes = new Map<string, { type: string; options: unknown }>();
      if (needsProjection && records.length && relatedEntityId != null) {
        const res = await getEntityRelatedValues(relatedEntityId, { recordIds: records.map(r => r.id) });
        for (const c of res.columns) projectedTypes.set(c.fieldKey, { type: c.relatedFieldType ?? "text", options: c.optionsJson ?? [] });
        for (const v of res.values) projections.set(`${v.recordId}:${v.fieldKey}`, v);
      }
      return { records, denied, projections, projectedTypes };
    },
  });
  // Refresh is not a new table identity. Retain rows while refreshing the same
  // table, but never carry data across parent/user/selection boundaries.
  const refreshIdentity = JSON.stringify(tableQueryKey);
  const observedRefresh = useRef({ identity: refreshIdentity, value: refreshKey });
  useEffect(() => {
    const previous = observedRefresh.current;
    observedRefresh.current = { identity: refreshIdentity, value: refreshKey };
    if (previous.identity === refreshIdentity && previous.value !== refreshKey && ids.length) {
      void query.refetch({ cancelRefetch: false });
    }
  }, [refreshIdentity, refreshKey, ids.length, query.refetch]);

  // ---- Transfer progress (read-only): transferred / remaining per position ----
  // Shown only for the positions block of an entity with an enabled transfer
  // and only once something was transferred, so other tables stay unchanged.
  const transferPolicy = useGetTransferPolicy(entityId, {
    query: { queryKey: getGetTransferPolicyQueryKey(entityId), staleTime: 30_000, retry: false },
  });
  const progressWanted = progressRecordId != null && !!transferPolicy.data?.config?.enabled
    && transferPolicy.data.config.lineRelationFieldKey === field.fieldKey;
  const progressQuery = useGetRecordTransferProgress(progressRecordId ?? 0, {
    query: { queryKey: getGetRecordTransferProgressQueryKey(progressRecordId ?? 0), enabled: progressWanted, staleTime: 0, retry: false },
  });
  useEffect(() => {
    if (progressWanted && refreshKey) void progressQuery.refetch({ cancelRefetch: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, progressWanted]);
  const progress = progressWanted && progressQuery.data?.lineRelationFieldKey === field.fieldKey ? progressQuery.data : undefined;
  const progressByLine = new Map((progress?.lines ?? []).map(l => [l.id, l]));
  const showProgress = !!progress && cols.length > 0 && progress.lines.some(l => l.allocated > 0);
  const progressAfter = showProgress
    ? (cols.findIndex(c => c.fieldKey === progress!.quantityFieldKey) >= 0 ? cols.findIndex(c => c.fieldKey === progress!.quantityFieldKey) : cols.length - 1)
    : -1;
  const formatQty = (n: number) => n.toLocaleString(lang === "he" ? "he-IL" : lang === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: 6 });

  // ---- Inline editing capability (computed, never assumed) ----
  // The child's back-reference to the parent: the related entity's field on the same relation.
  const backField = useMemo(() => {
    if (relationId == null || relatedEntityId == null || relatedEntityId === entityId) return undefined;
    return relFields.find(f => f.isActive && f.fieldType === "relation" && f.relationConfigJson?.relationId === relationId);
  }, [relFields, relationId, relatedEntityId, entityId]);
  const parentReady = editable && parentRecordId != null && relatedEntityId != null;
  const draftMode = draftOnly && !parentReady && relatedEntityId != null;
  const draftsReady = parentReady || draftMode;
  const cellEditable = (c: Field) => fieldAccess(c, relatedEntityId as number) === "edit" && c.fieldKey !== backField?.fieldKey
    && (scalarInlineSupported(c) || (relationInlineSupported(c) && !!renderRelationDraftInput));
  const draftCols = draftsReady ? cols.filter(cellEditable) : [];
  const blockingRequired = draftsReady
    ? relFields.filter(f => f.isActive && f.isRequired && f.fieldKey !== backField?.fieldKey
        && !isAutoNumberField(f) && !["function", "lookup", "created_at", "activity"].includes(f.fieldType)
        && !draftCols.some(c => c.fieldKey === f.fieldKey))
    : [];
  // The relation field's "allow creating related records" switch also governs adding rows here.
  const canCreate = draftsReady && !!backField && field.relationConfigJson?.allowCreate !== false
    && canRecord(relatedEntityId as number, "create");
  const canAdd = canCreate && draftCols.length > 0 && blockingRequired.length === 0;
  const canUpdate = parentReady && canRecord(relatedEntityId as number, "update");
  /** Records in a status that locks them are read-only for everyone (server-enforced). */
  const rowLocked = (rec: EntityRecord) => rec.statusId != null && statusById.get(rec.statusId)?.locksRecord === true;
  const canEditStatusAll = canUpdate && !!relatedEntity && transitions != null
    && relatedEntity.statusManualEditPolicy !== "disabled_all"
    && !(relatedEntity.statusManualEditPolicy === "disabled_users" && relatedEntity.statusManualEditUserIds.includes(user?.id ?? -1));
  const statusOptions = (rec: EntityRecord) => {
    const permission = isSuperAdmin ? undefined : user?.permissions?.records?.[String(relatedEntityId)];
    const hidden = new Set([...(permission?.hiddenStatusIds ?? []), ...(permission?.hiddenRowStatusIds ?? [])]);
    const roleIds = user?.roleIds ?? (user?.roleId != null ? [user.roleId] : []);
    const workflow = !!transitions?.length && rec.statusId != null && !isSuperAdmin;
    return {
      allowEmpty: !workflow && (relatedEntity?.allowNoStatus !== false || rec.statusId == null),
      statuses: relStatuses.filter(s => s.id === rec.statusId || (!hidden.has(s.id) && (!workflow || transitions?.some(tr =>
        tr.fromStatusId === rec.statusId && tr.toStatusId === s.id &&
        (!tr.allowedRoleIds?.length || tr.allowedRoleIds.some(id => roleIds.includes(id))))))),
    };
  };
  const commitStatus = async (rec: EntityRecord, value: string) => {
    if (!canEditStatusAll || rowLocked(rec) || statusPending != null) return;
    const statusId = value === "" ? null : Number(value);
    const options = statusOptions(rec);
    if (statusId == null ? !options.allowEmpty : !options.statuses.some(s => s.id === statusId)) return;
    setStatusEditing(null);
    if (statusId === rec.statusId) return;
    setStatusPending(rec.id);
    try {
      const saved = await updateRecord(rec.id, { statusId, expectedVersion: rec.version });
      await queryClient.cancelQueries({ queryKey: tableQueryKey, exact: true });
      queryClient.setQueryData<typeof query.data>(tableQueryKey, old => old ? {
        ...old, records: old.records.map(row => row.id === saved.id && row.version <= saved.version ? saved : row),
      } : old);
      onChanged?.();
    } catch (err) {
      toast({ variant: "destructive", title: errStatus(err) === 409
        ? t("collaboration.conflict", "Данные изменились на сервере") : t("records.updateError", "Не удалось сохранить"),
        description: errText(err) });
    } finally {
      setStatusPending(null);
      void query.refetch();
    }
  };
  const canDelete = parentReady && !!backField && canRecord(relatedEntityId as number, "delete");
  const [toDelete, setToDelete] = useState<EntityRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const confirmDelete = async () => {
    if (!toDelete || deleting || !canDelete) return;
    setDeleting(true);
    try {
      await deleteRecord(toDelete.id, { expectedVersion: toDelete.version });
      await queryClient.cancelQueries({ queryKey: tableQueryKey, exact: true });
      queryClient.setQueryData<typeof query.data>(tableQueryKey, old => old
        ? { ...old, records: old.records.filter(r => r.id !== toDelete.id) } : old);
      setToDelete(null);
      onChanged?.();
      void query.refetch();
    } catch (err) {
      toast({ title: errStatus(err) === 409 ? t("collaboration.conflict", "Данные изменились на сервере") : t("records.deleteError", "Ошибка удаления записи"),
        description: errText(err), variant: "destructive" });
      void query.refetch();
      setToDelete(null);
    } finally { setDeleting(false); }
  };

  const createMutation = useCreateEntityRecord();
  const updateMutation = useUpdateRecord();
  const createRef = useRef(createMutation.mutateAsync);
  createRef.current = createMutation.mutateAsync;
  const updateRef = useRef(updateMutation.mutateAsync);
  updateRef.current = updateMutation.mutateAsync;
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [saving, setSaving] = useState(false);
  // New parent card: keep typed rows available for the moment the parent is created.
  const storeKey = draftStoreKey(entityId, field.fieldKey);
  useEffect(() => {
    if (!draftMode) return;
    unsavedCreateDrafts.set(storeKey, drafts.filter(d => Object.values(d.values).some(v => v != null && v !== "")));
  }, [draftMode, storeKey, drafts]);
  useEffect(() => {
    // A fresh new-record card never inherits rows from an earlier, cancelled one.
    if (draftMode) unsavedCreateDrafts.delete(storeKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftMode, storeKey]);
  // Saved parent that was just created from a card with typed rows: take them over and save.
  const autoSaveRef = useRef(false);
  useEffect(() => {
    if (parentRecordId == null) return;
    const claimedKey = `${storeKey}:${parentRecordId}`;
    const rows = claimedCreateDrafts.get(claimedKey);
    if (!rows) return;
    claimedCreateDrafts.delete(claimedKey);
    setDrafts(rows);
    autoSaveRef.current = true;
  }, [parentRecordId, storeKey]);
  const draftSeq = useRef(0);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [cellEdit, setCellEdit] = useState<{ recordId: number; fieldKey: string; value: string } | null>(null);
  const [cellPending, setCellPending] = useState<string | null>(null);

  // ---- Viewer-local column widths (per user / parent entity / block field) ----
  // Saved on the server for the signed-in user; the old browser key is uploaded once.
  const { widths, setWidths, persist: persistWidths } = useServerColumnWidths(
    `related:${entityId}:${field.fieldKey}`,
    relatedWidthsKey(user?.id, entityId, field.fieldKey),
  );
  const widthsRef = useRef(widths);
  widthsRef.current = widths;
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanup.current?.(), []);
  const setColWidth = (key: string, w: number | null, persist: boolean) => {
    const next = { ...widthsRef.current };
    if (w == null) delete next[key]; else next[key] = Math.max(MIN_COL_W, Math.round(w));
    widthsRef.current = next;
    setWidths(next);
    if (persist) persistWidths(next);
  };
  const colStyle = (key: string): CSSProperties | undefined => {
    const w = widths[key];
    return w ? { width: w, minWidth: w, maxWidth: w } : undefined;
  };
  const startResize = (key: string) => (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault(); e.stopPropagation();
    dragCleanup.current?.();
    const th = e.currentTarget.closest("th");
    const rtl = isRtlEl(th);
    const startW = widthsRef.current[key] ?? th?.getBoundingClientRect().width ?? 160;
    const startX = e.clientX;
    const onMove = (ev: PointerEvent) => setColWidth(key, startW + (rtl ? startX - ev.clientX : ev.clientX - startX), false);
    const cleanup = (persist: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("blur", onUp);
      document.body.style.userSelect = ""; document.body.style.cursor = "";
      dragCleanup.current = null;
      if (persist) persistWidths(widthsRef.current);
    };
    const onUp = () => cleanup(true);
    dragCleanup.current = () => cleanup(false);
    document.body.style.userSelect = "none"; document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("blur", onUp);
  };
  const resizeHandle = (key: string, label: string) => (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`${t("cards.resizeColumn", "Ширина столбца")}: ${label}`}
      aria-valuenow={widths[key]}
      tabIndex={0}
      className="absolute inset-y-0 end-0 z-10 w-2 cursor-col-resize touch-none select-none after:absolute after:inset-y-1 after:end-0 after:w-px after:bg-slate-300 hover:after:w-0.5 hover:after:bg-blue-500 focus-visible:outline-none focus-visible:after:w-0.5 focus-visible:after:bg-blue-600"
      data-testid={`resize-related-${field.fieldKey}-${key}`}
      onPointerDown={startResize(key)}
      onDoubleClick={() => setColWidth(key, null, true)}
      onKeyDown={e => {
        const th = e.currentTarget.closest("th");
        const cur = widthsRef.current[key] ?? th?.getBoundingClientRect().width ?? 160;
        // Arrow keys follow visual direction: in RTL the column's end edge is on the left.
        const grow = isRtlEl(th) ? "ArrowLeft" : "ArrowRight";
        const shrink = isRtlEl(th) ? "ArrowRight" : "ArrowLeft";
        const step = e.shiftKey ? KEY_STEP * 4 : KEY_STEP;
        if (e.key === grow) { e.preventDefault(); setColWidth(key, cur + step, true); }
        else if (e.key === shrink) { e.preventDefault(); setColWidth(key, cur - step, true); }
        else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); setColWidth(key, null, true); }
      }}
    />
  );

  const addDraft = () => {
    const key = ++draftSeq.current;
    setDrafts(d => [...d, { key, values: {} }]);
    const first = draftCols.find(c => c.fieldType !== "relation");
    if (first) setFocusKey(`${key}:${first.fieldKey}`);
  };
  const setDraftValue = (key: number, fieldKey: string, v: DraftValue) =>
    setDrafts(d => d.map(x => x.key === key ? { ...x, error: undefined, values: { ...x.values, [fieldKey]: v } } : x));
  const removeDraft = (key: number) => setDrafts(d => d.filter(x => x.key !== key));
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  // Copy-on-select for the child entity's own copy-configured fields.
  const lockCtx = useRef<Record<string, unknown>>({});
  const valueCopy = useRelationValueCopy({
    fields: relFields,
    canWrite: f => relatedEntityId != null && f.isActive && fieldAccess(f, relatedEntityId) === "edit"
      && f.fieldKey !== backField?.fieldKey && !isAutoNumberField(f)
      && !(f.lockAfterCreate && isFilledValue(lockCtx.current[f.fieldKey])),
  });
  const draftCurrent = (key: number): Record<string, unknown> => {
    const d = draftsRef.current.find(x => x.key === key);
    return d ? { ...(d.copied ?? {}), ...d.values } : {};
  };
  const selectDraftRelation = (key: number, c: Field, id: number | null) => {
    lockCtx.current = {};
    void valueCopy.run({
      relationFieldKey: c.fieldKey, linkedId: id, getCurrent: () => draftCurrent(key),
      commit: updates => setDrafts(ds => ds.map(x => {
        if (x.key !== key) return x;
        const values = { ...x.values, [c.fieldKey]: id };
        const copied = { ...(x.copied ?? {}) };
        for (const [k, v] of Object.entries(updates)) {
          // Text/number cells with a draft input hold the copy directly (editable).
          if (draftCols.some(dc => dc.fieldKey === k) && typeof v !== "boolean") values[k] = v;
          else copied[k] = v;
        }
        return { ...x, error: undefined, values, copied };
      })),
    });
  };
  const rowInterceptFor = (rec: EntityRecord, c: Field): RelationRowEditorArgs["interceptChoose"] => {
    lockCtx.current = (rec.valuesJson as Record<string, unknown>) ?? {};
    if (!valueCopy.hasTargets(c.fieldKey)) return undefined;
    return async (linkedId, link) => {
      lockCtx.current = (rec.valuesJson as Record<string, unknown>) ?? {};
      return valueCopy.run({
        relationFieldKey: c.fieldKey, linkedId,
        getCurrent: () => (rec.valuesJson as Record<string, unknown>) ?? {},
        commit: async updates => {
          if (linkedId == null || Object.keys(updates).length === 0) { await link(); return; }
          // Values and the relation replacement in ONE CAS-guarded update.
          await updateRecord(rec.id, {
            valuesJson: copiedValuesToStored(relFields, updates),
            relationSelections: [{ fieldKey: c.fieldKey, linkedRecordIds: [linkedId] }],
            expectedVersion: rec.version,
          });
          onChangedRef.current?.();
          void query.refetch();
        },
      });
    };
  };

  const saveDrafts = async () => {
    if (!canAdd || !backField || parentRecordId == null || relatedEntityId == null || valueCopy.copying) return;
    setSaving(true);
    let created = 0;
    const remaining: Draft[] = [];
    for (const d of drafts) {
      if (draftCols.every(c => isEmpty(d.values[c.fieldKey]))) continue; // untouched rows are dropped
      try {
        const valuesJson: Record<string, unknown> = {};
        const relationSelections = [{ fieldKey: backField.fieldKey, linkedRecordIds: [parentRecordId] }];
        for (const c of draftCols) {
          const v = d.values[c.fieldKey];
          if (c.fieldType === "relation") { if (typeof v === "number") relationSelections.push({ fieldKey: c.fieldKey, linkedRecordIds: [v] }); continue; }
          let stored: string | number | null;
          try { stored = toStored(c, v ?? null); } catch {
            throw new Error(`${ml(c.nameJson)}: ${SELECT_TYPES.has(c.fieldType) ? t("records.updateError", "Не удалось сохранить") : t("cards.inlineBadNumber", "введите число")}`);
          }
          if (stored != null) valuesJson[c.fieldKey] = stored;
        }
        // Copied snapshots for fields without a draft input (date, boolean, ...).
        Object.assign(valuesJson, Object.fromEntries(Object.entries(copiedValuesToStored(relFields, d.copied ?? {}))
          .filter(([k, v]) => v != null && !draftCols.some(dc => dc.fieldKey === k))));
        const missing = draftCols.filter(c => c.isRequired && isEmpty(d.values[c.fieldKey]));
        if (missing.length) throw new Error(`${t("cards.inlineRequired", "Заполните")}: ${missing.map(c => ml(c.nameJson)).join(", ")}`);
        // Creation and the parent link are one atomic request: no create-then-link.
        await createRef.current({ entityId: relatedEntityId, data: { valuesJson, relationSelections } });
        created += 1;
      } catch (e) {
        remaining.push({ ...d, error: errText(e) || t("records.relatedCreateFailed", "Не удалось создать запись") });
      }
    }
    setDrafts(remaining);
    setSaving(false);
    if (created) {
      toast({ title: `${t("cards.inlineCreated", "Добавлено строк")}: ${created}` });
      onChangedRef.current?.();
      void query.refetch();
    }
  };

  useEffect(() => {
    if (!autoSaveRef.current || !canAdd || saving || drafts.length === 0) return;
    autoSaveRef.current = false;
    void saveDrafts();
  });

  const commitCell = async (rec: EntityRecord, c: Field, override?: string) => {
    if (!cellEdit || cellEdit.recordId !== rec.id || cellEdit.fieldKey !== c.fieldKey) return;
    const prev = (rec.valuesJson as Record<string, unknown>)?.[c.fieldKey];
    let stored: string | number | null;
    try { stored = toStored(c, override ?? cellEdit.value); } catch {
      toast({ variant: "destructive", title: SELECT_TYPES.has(c.fieldType) ? t("records.updateError", "Не удалось сохранить") : t("cards.inlineBadNumber", "введите число") });
      setCellEdit(null);
      return;
    }
    setCellEdit(null);
    if ((prev ?? null) === stored || (isEmpty(prev) && stored == null)) return;
    const k = `${rec.id}:${c.fieldKey}`;
    setCellPending(k);
    try {
      const saved = await updateRef.current({ id: rec.id, data: { valuesJson: { [c.fieldKey]: stored }, expectedVersion: rec.version } });
      await queryClient.cancelQueries({ queryKey: tableQueryKey, exact: true });
      queryClient.setQueryData<typeof query.data>(tableQueryKey, old => old ? {
        ...old, records: old.records.map(row => row.id === saved.id && row.version <= saved.version ? saved : row),
      } : old);
      onChangedRef.current?.();
    } catch (e) {
      toast({
        variant: "destructive",
        title: errStatus(e) === 409
          ? t("collaboration.conflict", "Данные изменились на сервере")
          : t("records.updateError", "Не удалось сохранить"),
        description: errStatus(e) === 409 ? t("cards.inlineConflictReloaded", "Строка перезагружена, повторите изменение.") : errText(e),
      });
    } finally {
      setCellPending(null);
      void query.refetch();
    }
  };

  // Report saved + typed rows (with their formulas evaluated) to the parent card.
  const onLiveRowsRef = useRef(onLiveRows);
  onLiveRowsRef.current = onLiveRows;
  const lastLiveRef = useRef<string | null>(null);
  useEffect(() => {
    const send = onLiveRowsRef.current;
    if (!send) return;
    // Only report real changes: the parent re-renders on every report.
    const report = (live: LiveRelatedRows | null) => {
      const sig = JSON.stringify(live);
      if (sig === lastLiveRef.current) return;
      lastLiveRef.current = sig;
      send(live);
    };
    const loaded = ids.length === 0 ? { records: [] as EntityRecord[], denied: 0 } : query.data;
    if (relationId == null || relatedEntityId == null || !loaded) { report(null); return; }
    const defs = visible.filter(f => f.fieldType === "function").map(f => ({
      key: f.fieldKey, expression: f.formulaConfigJson?.expression ?? "", decimals: f.formulaConfigJson?.decimals,
    }));
    const options = { timeZone: settings?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE, workingDays: settings?.workingDays ?? DEFAULT_WORKING_DAYS };
    const resolve = (base: Record<string, unknown>) => {
      const scope = buildFormulaScope(base, defs, options);
      return Object.fromEntries(visible.map(f => [f.fieldKey, scope[f.fieldKey]]));
    };
    const saved = loaded.records.map(rec => resolve({ ...((rec.valuesJson as Record<string, unknown>) ?? {}) }));
    const typed = drafts.map(d => {
      const values: Record<string, unknown> = { ...copiedValuesToStored(visible, d.copied ?? {}) };
      for (const f of visible) {
        if (f.fieldType === "function" || f.fieldType === "relation" || f.fieldType === "lookup") continue;
        if (Object.prototype.hasOwnProperty.call(d.values, f.fieldKey)) {
          try { values[f.fieldKey] = toStored(f, d.values[f.fieldKey]); } catch { values[f.fieldKey] = null; }
        }
      }
      return resolve(values);
    });
    report({ relationId, rows: [...saved, ...typed], complete: !loaded.denied });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data, ids.length, drafts, visible, relationId, relatedEntityId, settings?.timeZone, settings?.workingDays]);
  useEffect(() => () => onLiveRowsRef.current?.(null), []);

  if (relatedEntityId == null) return null;
  const loading = fieldsLoading || (ids.length > 0 && query.isLoading);
  const projected = (rec: EntityRecord, c: Field) => query.data?.projections.get(`${rec.id}:${c.fieldKey}`);
  // Preview only: formulas never enter the create payload. Use the same numeric
  // normalization and formula engine as saved records, including chained formulas.
  const draftFormula = (d: Draft, c: Field): ReactNode => {
    const values: Record<string, unknown> = { ...copiedValuesToStored(visible, d.copied ?? {}) };
    for (const f of visible) {
      if (f.fieldType === "function" || f.fieldType === "relation" || f.fieldType === "lookup") continue;
      if (Object.prototype.hasOwnProperty.call(d.values, f.fieldKey)) {
        try { values[f.fieldKey] = toStored(f, d.values[f.fieldKey]); }
        catch { values[f.fieldKey] = null; }
      }
      values[`entity:${relatedEntityId}.${f.fieldKey}`] = values[f.fieldKey];
    }
    const defs = visible.filter(f => f.fieldType === "function").flatMap(f => {
      const def = { key: f.fieldKey, expression: f.formulaConfigJson?.expression ?? "", decimals: f.formulaConfigJson?.decimals };
      return [def, { ...def, key: `entity:${relatedEntityId}.${f.fieldKey}` }];
    });
    const options = { timeZone: settings?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE, workingDays: settings?.workingDays ?? DEFAULT_WORKING_DAYS };
    const scope = buildFormulaScope(values, defs, options);
    const result = formatFormulaResult(`{${c.fieldKey}}`, scope, c.formulaConfigJson?.decimals, options);
    if (result.error) return <span className="text-red-400">#ОШИБКА</span>;
    if (!result.text) return <span className="text-slate-300">—</span>;
    return result.numeric ? <AffixedNumericValue config={c.formulaConfigJson}>{result.text}</AffixedNumericValue>
      : result.bool !== undefined ? t(result.bool ? "common.yes" : "common.no", result.bool ? "Да" : "Нет") : result.text;
  };

  const cell = (rec: EntityRecord, c: Field): ReactNode => {
    if (c.fieldType === "relation" || c.fieldType === "lookup") {
      const p = projected(rec, c);
      const meta = query.data?.projectedTypes.get(c.fieldKey);
      if (!p || (p.linkedRecordId == null && !p.linkedRecordIds?.length)) return renderValue(c, null);
      if (p.linkedRecordIds && p.linkedRecordIds.length > 1) return String(p.linkedRecordIds.length);
      return renderValue({ ...c, fieldType: (meta?.type ?? "text") as Field["fieldType"], optionsJson: meta?.options ?? [] } as Field, p.value);
    }
    return renderValue(c, (rec.valuesJson as Record<string, unknown> | undefined)?.[c.fieldKey]);
  };

  /** Native single-select over stable option values with localized labels. */
  const renderOptionSelect = (c: Field, value: string, onPick: (v: string) => void,
    o: { autoFocus?: boolean; testId: string; onBlur?: () => void; onEscape?: () => void }) => {
    const opts = choosableSelectOptions(c.optionsJson, value);
    const archivedTag = t("fields.optionArchivedTag", "архив");
    return (
      <select
        autoFocus={o.autoFocus}
        value={value}
        aria-label={ml(c.nameJson)}
        data-testid={o.testId}
        className={`h-8 w-full min-w-0 rounded-md border border-slate-300 bg-white px-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400`}
        onChange={e => onPick(e.target.value)}
        onBlur={o.onBlur}
        onKeyDown={e => { if (e.key === "Escape" && o.onEscape) { e.preventDefault(); e.stopPropagation(); o.onEscape(); } }}
      >
        <option value="">{c.isRequired ? `— ${ml(c.nameJson)} —` : "—"}</option>
        {opts.map(x => <option key={x.value} value={x.value}>{ml(x.labelJson) || x.value}{x.unavailable ? ` (${archivedTag})` : ""}</option>)}
      </select>
    );
  };

  /** Local single-link relation that drives a lookup column. */
  const lookupRelationField = (c: Field) => c.fieldType === "lookup"
    ? relFields.find(f => f.isActive && f.fieldType === "relation" && f.relationConfigJson?.relationId === c.relationConfigJson?.relationId
      && f.relationConfigJson?.selectionMode !== "multiple")
    : undefined;
  const writeThroughLookup = (c: Field) => c.fieldType === "lookup" && c.relationConfigJson?.writeThrough === true && !!renderLinkedFilesCell;
  const editableCell = (rec: EntityRecord, c: Field): ReactNode => {
    const display = cell(rec, c);
    if (rowLocked(rec)) return display;
    if (writeThroughLookup(c)) {
      const linked = projected(rec, c)?.linkedRecordId ?? null;
      if (linked == null) return display;
      return <>{renderLinkedFilesCell!({ field: c, linkedRecordId: linked, display, editable: editable && fieldAccess(c, relatedEntityId as number) !== "hidden",
        onSaved: () => { void query.refetch(); } })}</>;
    }
    if (!canUpdate || !cellEditable(c)) return display;
    const raw = (rec.valuesJson as Record<string, unknown> | undefined)?.[c.fieldKey];
    if (c.fieldType === "relation") {
      const p = projected(rec, c);
      const linked = p?.linkedRecordId ?? null;
      if (!renderRelationRowEditor || (c.lockAfterCreate && linked != null)) return display;
      return renderRelationRowEditor({ entityId: relatedEntityId, field: c, record: rec, currentLinkedId: linked, display,
        interceptChoose: rowInterceptFor(rec, c),
        onChanged: () => { onChangedRef.current?.(); void query.refetch(); } });
    }
    if (c.lockAfterCreate && !isEmpty(raw)) return display;
    const k = `${rec.id}:${c.fieldKey}`;
    if (cellPending === k) return <span className="inline-flex items-center gap-1.5 text-slate-400"><Loader2 className="h-3 w-3 animate-spin" />{display}</span>;
    if (cellEdit?.recordId === rec.id && cellEdit.fieldKey === c.fieldKey && SELECT_TYPES.has(c.fieldType)) {
      return renderOptionSelect(c, cellEdit.value, v => void commitCell(rec, c, v), {
        autoFocus: true,
        testId: `select-related-cell-${field.fieldKey}-${rec.id}-${c.fieldKey}`,
        onBlur: () => setCellEdit(cur => (cur?.recordId === rec.id && cur.fieldKey === c.fieldKey ? null : cur)),
        onEscape: () => setCellEdit(null),
      });
    }
    if (cellEdit?.recordId === rec.id && cellEdit.fieldKey === c.fieldKey) {
      return (
        <Input
          autoFocus
          value={cellEdit.value}
          inputMode={NUMBER_TYPES.has(c.fieldType) ? "decimal" : undefined}
          className={`h-8 px-2 text-sm ${NUMBER_TYPES.has(c.fieldType) ? "text-end tabular-nums" : ""}`}
          aria-label={ml(c.nameJson)}
          data-testid={`input-related-cell-${field.fieldKey}-${rec.id}-${c.fieldKey}`}
          onChange={e => setCellEdit({ recordId: rec.id, fieldKey: c.fieldKey, value: e.target.value })}
          onBlur={() => void commitCell(rec, c)}
          onKeyDown={e => {
            if (e.key === "Enter") { e.preventDefault(); void commitCell(rec, c); }
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setCellEdit(null); }
          }}
        />
      );
    }
    return (
      <button
        type="button"
        className="-mx-1 block w-[calc(100%+0.5rem)] min-h-[1.5rem] whitespace-normal rounded px-1 text-start [overflow-wrap:anywhere] hover:bg-blue-50/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400"
        title={t("records.clickToEdit", "Нажмите, чтобы изменить")}
        data-testid={`button-edit-related-cell-${field.fieldKey}-${rec.id}-${c.fieldKey}`}
        onClick={() => setCellEdit({ recordId: rec.id, fieldKey: c.fieldKey, value: raw == null ? "" : String(raw) })}
      >
        {isEmpty(raw) ? <span className="text-slate-300">—</span> : display}
      </button>
    );
  };

  const onDraftKey = (e: KeyboardEvent<HTMLInputElement>, d: Draft) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    // Enter in the last draft row starts the next row: fast multi-line entry.
    if (drafts[drafts.length - 1]?.key === d.key) addDraft();
  };

  const showActions = canDelete || drafts.length > 0;
  const colCount = Math.max(1, cols.length + (showStatus ? 1 : 0) + (showProgress ? 2 : 0)) + (showActions ? 1 : 0);
  const progressTh = (key: string, label: string) => (
    <th key={key} className="relative px-3 py-2 align-bottom text-end text-xs font-semibold text-slate-500 [overflow-wrap:anywhere]"
      style={colStyle(key)} data-testid={`header-related-${field.fieldKey}-${key}`}>
      {label}
      {resizeHandle(key, label)}
    </th>
  );
  const progressHeaders = showProgress ? [
    progressTh(TRANSFERRED_COLUMN, t("cards.transferredQty", "Передано")),
    progressTh(REMAINING_COLUMN, t("cards.remainingQty", "Осталось")),
  ] : [];
  const progressCells = (rec: EntityRecord) => {
    if (!showProgress) return [];
    const line = progressByLine.get(rec.id);
    const cell = (key: string, value: number | undefined, tone: string) => (
      <td key={key} className={`px-3 py-2 align-top text-end tabular-nums ${tone}`} style={colStyle(key)}
        data-testid={`cell-related-${field.fieldKey}-${rec.id}-${key}`}>
        {value == null ? <span className="text-slate-300">—</span> : formatQty(value)}
      </td>
    );
    return [
      cell(TRANSFERRED_COLUMN, line?.allocated, line && line.allocated > 0 ? "font-medium text-emerald-700" : "text-slate-400"),
      cell(REMAINING_COLUMN, line?.remaining, line && line.remaining > 0 && line.allocated > 0 ? "font-medium text-amber-700" : "text-slate-400"),
    ];
  };
  const progressDraftCells = () => showProgress ? [TRANSFERRED_COLUMN, REMAINING_COLUMN].map(key =>
    <td key={key} className="px-3 py-1.5 text-xs text-slate-300">—</td>) : [];
  const progressSummary = (() => {
    if (!showProgress || !progress) return null;
    const visibleLines = progress.lines;
    const fully = visibleLines.filter(l => l.quantity > 0 && l.remaining === 0).length;
    const left = visibleLines.filter(l => l.remaining > 0).length;
    const numbers = progress.transfers.map(x => x.targetNumber).filter((n): n is string => !!n);
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 bg-amber-50/50 px-3 py-1.5 text-xs" data-testid={`text-transfer-progress-${field.fieldKey}`}>
        <span className="font-medium text-slate-700">
          {left > 0 ? t("cards.transferPartial", "Передано частично") : t("cards.transferFull", "Передано полностью")}
        </span>
        <span className="text-slate-600">{t("cards.transferFullyLines", "Полностью передано позиций")}: {fully} / {visibleLines.length}</span>
        {left > 0 && <span className="text-amber-700">{t("cards.transferLeftLines", "Осталось передать позиций")}: {left}</span>}
        {numbers.length > 0 && <span className="text-slate-600">{t("cards.transferOrders", "Заказы")}: {numbers.join(", ")}</span>}
      </div>
    );
  })();
  const statusTh = (
    <th key="__status__" className="relative px-3 py-2 align-bottom text-start text-xs font-semibold text-slate-500 [overflow-wrap:anywhere]" style={colStyle(RELATED_STATUS_COLUMN)} data-testid={`header-related-status-${field.fieldKey}`}>
      {t("records.auditStatus", "Статус")}
      {resizeHandle(RELATED_STATUS_COLUMN, t("records.auditStatus", "Статус"))}
    </th>
  );
  const withStatusSlot = (cells: ReactNode[], slot: ReactNode): ReactNode[] => {
    if (!showStatus) return cells;
    const out = [...cells];
    out.splice(Math.min(statusIndex, out.length), 0, slot);
    return out;
  };
  const withProgressSlot = (cells: ReactNode[]): ReactNode[] => {
    if (!showProgress) return cells;
    const at = progressAfter + 1 + (showStatus && statusIndex <= progressAfter ? 1 : 0);
    const out = [...cells];
    out.splice(Math.min(at, out.length), 0, ...progressDraftCells());
    return out;
  };
  const statusTd = (rec: EntityRecord) => {
    const st = rec.statusId != null ? statusById.get(rec.statusId) : undefined;
    const options = statusOptions(rec);
    const locked = rowLocked(rec);
    const canEditStatus = canEditStatusAll && !locked;
    const display = st ? <span className="inline-flex items-center gap-1">
        {st.locksRecord && <Lock className="h-3 w-3 shrink-0 text-slate-400" aria-label={t("records.lockedByStatus", "Запись в этом статусе нельзя изменять")} data-testid={`icon-related-locked-${field.fieldKey}-${rec.id}`} />}
        <CompactStatus name={ml(st.nameJson)} nameJson={st.nameJson} color={st.color} displayTags={st.displayTags} ml={ml} className="text-xs font-medium" />
      </span>
      : <span className="text-slate-300">—</span>;
    return (
      <td key="__status__" className={`px-3 py-2 align-top ${WRAP}`} style={colStyle(RELATED_STATUS_COLUMN)} data-testid={`status-related-${field.fieldKey}-${rec.id}`}>
        {canEditStatus && statusEditing === rec.id ? (
          <select autoFocus value={rec.statusId ?? ""} aria-label={t("records.status", "Статус")}
            className="h-8 w-full min-w-0 rounded border bg-white text-sm" data-testid={`select-related-status-${field.fieldKey}-${rec.id}`}
            onChange={e => void commitStatus(rec, e.target.value)} onBlur={() => setStatusEditing(null)}
            onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setStatusEditing(null); } }}>
            {options.allowEmpty && <option value="">{t("records.noStatus", "Без статуса")}</option>}
            {options.statuses.map(s => <option key={s.id} value={s.id}>{ml(s.nameJson)}</option>)}
          </select>
        ) : canEditStatus ? (
          <button type="button" disabled={statusPending != null} className="w-full rounded px-1 text-start hover:bg-blue-50 disabled:opacity-50"
            title={t("records.clickToEdit", "Нажмите, чтобы изменить")} data-testid={`button-edit-related-status-${field.fieldKey}-${rec.id}`}
            onClick={() => setStatusEditing(rec.id)}>
            {statusPending === rec.id && <Loader2 className="inline h-3 w-3 animate-spin" />} {display}
          </button>
        ) : display}
      </td>
    );
  };
  const showEmpty = !loading && !query.isError && (query.data?.records.length ?? 0) === 0 && drafts.length === 0;
  const tableColumns = cols.map(c => c.fieldKey);
  if (showStatus) tableColumns.splice(Math.min(statusIndex, cols.length), 0, RELATED_STATUS_COLUMN);
  if (showProgress) tableColumns.splice(tableColumns.indexOf(cols[progressAfter].fieldKey) + 1, 0, TRANSFERRED_COLUMN, REMAINING_COLUMN);
  // Write-through file cells hold a source picker + input: give them room by default.
  const fileColKeys = new Set(cols.filter(c => writeThroughLookup(c)).map(c => c.fieldKey));
  const colW = (key: string) => widths[key] ?? (fileColKeys.has(key) ? 300 : defaultColW(key));
  const tableWidth = tableColumns.reduce((sum, key) => sum + colW(key), 0) + (showActions ? 40 : 0);

  return (
    <div className="w-full min-w-0 max-w-full overflow-hidden rounded-md border border-slate-200" data-testid={`table-related-${field.fieldKey}`}>
      {valueCopy.dialog}
      {progressSummary}
      <div className="w-full min-w-0 overflow-x-auto" data-testid={`scroll-related-${field.fieldKey}`}>
        <table className="table-fixed text-sm" style={{ width: tableWidth, minWidth: tableWidth }}>
          <colgroup>
            {tableColumns.map(key => <col key={key} style={{ width: colW(key) }} />)}
            {showActions && <col style={{ width: 40 }} />}
          </colgroup>
          <thead className="bg-slate-50">
            <tr>
              {cols.map((c, ci) => (<Fragment key={c.id}>
                {showStatus && statusIndex === ci && statusTh}
                <th className={`relative px-3 py-2 align-bottom text-start text-xs font-semibold text-slate-500 [overflow-wrap:anywhere] ${NUMBER_TYPES.has(c.fieldType) ? "text-end" : ""}`}
                  style={colStyle(c.fieldKey)} data-testid={`header-related-${field.fieldKey}-${c.fieldKey}`}>
                  {ml(c.nameJson)}
                  {draftsReady && c.isRequired && draftCols.includes(c) && <span className="ms-0.5 text-red-500">*</span>}
                  {resizeHandle(c.fieldKey, ml(c.nameJson))}
                </th>
                {ci === progressAfter && progressHeaders}
              </Fragment>))}
              {showStatus && statusIndex >= cols.length && statusTh}
              {showActions && <th className="w-10" />}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              [0, 1].map(i => (
                <tr key={i} className="border-t border-slate-100">
                  {cols.map(c => <td key={c.id} className="px-3 py-2"><Skeleton className="h-4 w-full" /></td>)}
                  {showStatus && <td className="px-3 py-2"><Skeleton className="h-4 w-16" /></td>}
                  {showProgress && progressDraftCells()}
                </tr>
              ))
            ) : query.isError ? (
              <tr><td colSpan={colCount} className="px-3 py-3 text-sm text-red-600">
                {t("cards.relatedLoadError", "Не удалось загрузить связанные записи.")}{" "}
                {query.error instanceof Error ? <span className="text-xs text-red-500">{query.error.message} </span> : null}
                <button type="button" className="underline" onClick={() => void query.refetch()} data-testid={`button-retry-related-${field.fieldKey}`}>
                  {t("common.retry", "Повторить")}
                </button>
              </td></tr>
            ) : showEmpty ? (
              <tr><td colSpan={colCount} className="px-3 py-4 text-center text-xs text-slate-400">
                {t("cards.relatedEmpty", "Связанных записей нет")}
              </td></tr>
            ) : (
              (query.data?.records ?? []).map(rec => (
                <tr key={rec.id} className="border-t border-slate-100" data-testid={`row-related-${field.fieldKey}-${rec.id}`}>
                  {cols.map((c, ci) => (<Fragment key={c.id}>
                    {showStatus && statusIndex === ci && statusTd(rec)}
                    <FieldCell direction={contentDirection(c)} className={`px-3 py-2 align-top ${WRAP} ${NUMBER_TYPES.has(c.fieldType) ? "text-end tabular-nums" : ""}`}
                      style={colStyle(c.fieldKey)} data-testid={`cell-related-${field.fieldKey}-${rec.id}-${c.fieldKey}`}>
                      {editableCell(rec, c)}
                    </FieldCell>
                    {ci === progressAfter && progressCells(rec)}
                  </Fragment>))}
                  {showStatus && statusIndex >= cols.length && statusTd(rec)}
                  {showActions && <td className="px-1 py-2 align-top">
                    {canDelete && !rowLocked(rec) && <button type="button" disabled={deleting}
                      className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                      title={t("records.delete", "Удалить")} aria-label={t("records.delete", "Удалить")}
                      data-testid={`button-delete-related-${field.fieldKey}-${rec.id}`} onClick={() => setToDelete(rec)}>
                      <Trash2 className="h-4 w-4" />
                    </button>}
                  </td>}
                </tr>
              ))
            )}
            {drafts.map(d => (
              <tr key={d.key} className="border-t border-dashed border-blue-200 bg-blue-50/40" data-testid={`row-related-draft-${field.fieldKey}-${d.key}`}>
                {withProgressSlot(withStatusSlot(cols.map(c => {
                  const inDraft = draftCols.includes(c);
                  if (c.fieldType === "function") return (
                    <FieldCell direction={contentDirection(c)} key={c.id} className={`px-3 py-1.5 align-top ${WRAP}`} style={colStyle(c.fieldKey)}
                      data-testid={`formula-related-draft-${field.fieldKey}-${d.key}-${c.fieldKey}`}>
                      {draftFormula(d, c)}
                    </FieldCell>
                  );
                  if (!inDraft && writeThroughLookup(c)) {
                    const rf = lookupRelationField(c);
                    const linked = rf ? d.values[rf.fieldKey] : null;
                    return (
                      <FieldCell direction={contentDirection(c)} key={c.id} className={`px-2 py-1.5 align-top ${WRAP}`} style={colStyle(c.fieldKey)}
                        data-testid={`cell-related-draft-${field.fieldKey}-${d.key}-${c.fieldKey}`}>
                        {typeof linked === "number"
                          ? renderLinkedFilesCell!({ field: c, linkedRecordId: linked, display: <span className="text-xs text-slate-300">—</span>, editable: true, onSaved: () => {} })
                          : <span className="text-xs text-slate-300">—</span>}
                      </FieldCell>
                    );
                  }
                  if (!inDraft) return <td key={c.id} className="px-3 py-1.5 text-xs text-slate-300">—</td>;
                  if (c.fieldType === "relation") {
                    const v = d.values[c.fieldKey];
                    return (
                      <FieldCell direction={contentDirection(c)} key={c.id} className="min-w-[140px] px-2 py-1.5 align-top" style={colStyle(c.fieldKey)} data-testid={`cell-related-draft-${field.fieldKey}-${d.key}-${c.fieldKey}`}>
                        {renderRelationDraftInput?.({ entityId: relatedEntityId, field: c, value: typeof v === "number" ? v : null,
                          onChange: id => selectDraftRelation(d.key, c, id) })}
                      </FieldCell>
                    );
                  }
                  if (SELECT_TYPES.has(c.fieldType)) {
                    const v = d.values[c.fieldKey];
                    return (
                      <FieldCell direction={contentDirection(c)} key={c.id} className="px-2 py-1.5 align-top" style={colStyle(c.fieldKey)}>
                        {renderOptionSelect(c, v == null ? "" : String(v), nv => setDraftValue(d.key, c.fieldKey, nv), {
                          autoFocus: focusKey === `${d.key}:${c.fieldKey}`,
                          testId: `select-related-draft-${field.fieldKey}-${d.key}-${c.fieldKey}`,
                        })}
                      </FieldCell>
                    );
                  }
                  const numeric = NUMBER_TYPES.has(c.fieldType);
                  return (
                    <FieldCell direction={contentDirection(c)} key={c.id} className="min-w-[90px] px-2 py-1.5 align-top" style={colStyle(c.fieldKey)}>
                      <Input
                        autoFocus={focusKey === `${d.key}:${c.fieldKey}`}
                        value={d.values[c.fieldKey] == null ? "" : String(d.values[c.fieldKey])}
                        inputMode={numeric ? "decimal" : undefined}
                        placeholder={ml(c.nameJson)}
                        aria-label={ml(c.nameJson)}
                        className={`h-8 bg-white px-2 text-sm ${numeric ? "text-end tabular-nums" : ""}`}
                        data-testid={`input-related-draft-${field.fieldKey}-${d.key}-${c.fieldKey}`}
                        onFocus={() => setFocusKey(null)}
                        onChange={e => setDraftValue(d.key, c.fieldKey, e.target.value)}
                        onKeyDown={e => onDraftKey(e, d)}
                      />
                    </FieldCell>
                  );
                }), <td key="__status__" className="px-3 py-1.5 text-xs text-slate-300">—</td>))}
                <td className="px-1 py-1.5 align-top">
                  <button type="button" className="rounded p-1.5 text-slate-400 hover:bg-white hover:text-red-500"
                    aria-label={t("cards.inlineRemoveRow", "Убрать строку")} data-testid={`button-remove-draft-${field.fieldKey}-${d.key}`}
                    onClick={() => removeDraft(d.key)}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
            {drafts.filter(d => d.error).map(d => (
              <tr key={`e${d.key}`} className="bg-red-50/60">
                <td colSpan={colCount} className="px-3 py-1 text-xs text-red-600" role="alert" data-testid={`text-draft-error-${field.fieldKey}-${d.key}`}>{d.error}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!query.data?.denied && (
        <p className="border-t border-slate-100 px-3 py-1.5 text-xs text-slate-400" data-testid={`text-related-denied-${field.fieldKey}`}>
          {t("cards.relatedDenied", "Записей без доступа")}: {query.data.denied}
        </p>
      )}
      {canAdd && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50/60 px-2 py-1.5">
          <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 text-blue-700 hover:bg-blue-50"
            onClick={addDraft} disabled={saving} data-testid={`button-add-related-row-${field.fieldKey}`}>
            <Plus className="h-3.5 w-3.5" />{t("cards.inlineAddRow", "Добавить строку")}
          </Button>
          {drafts.length > 0 && (
            <>
              <span className="text-xs text-slate-400">{t("cards.inlineEnterHint", "Enter — следующая строка")}</span>
              {draftMode ? (
                <span className="ms-auto text-xs text-slate-500" data-testid={`text-rows-saved-with-record-${field.fieldKey}`}>
                  {t("cards.rowsSavedWithRecord", "Строки сохранятся вместе с записью после нажатия «Создать»")}
                </span>
              ) : <Button type="button" size="sm" className="ms-auto h-7 gap-1.5 bg-blue-600 hover:bg-blue-700"
                onClick={() => void saveDrafts()} disabled={saving || valueCopy.copying} data-testid={`button-save-related-rows-${field.fieldKey}`}>
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                {t("cards.inlineSaveRows", "Сохранить строки")} ({drafts.length})
              </Button>}
            </>
          )}
        </div>
      )}
      <AlertDialog open={!!toDelete} onOpenChange={open => { if (!open && !deleting) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("records.deleteTitle", "Удалить запись?")}</AlertDialogTitle>
            <AlertDialogDescription>{t("cards.inlineDeleteConfirm", "Эта строка будет удалена безвозвратно из связанной сущности. Выбранные в ней записи справочников не удаляются.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t("records.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} className="bg-red-600 hover:bg-red-700" data-testid="confirm-delete-related"
              onClick={e => { e.preventDefault(); void confirmDelete(); }}>
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : t("records.delete", "Удалить")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {canCreate && !canAdd && blockingRequired.length > 0 && (
        <p className="flex items-center gap-1.5 border-t border-slate-100 px-3 py-1.5 text-xs text-slate-500" data-testid={`text-inline-limited-${field.fieldKey}`}>
          <Lock className="h-3 w-3" />
          {t("cards.inlineRequiresForm", "Быстрое добавление недоступно: обязательные поля заполняются в полной форме")}: {blockingRequired.map(f => ml(f.nameJson)).join(", ")}
        </p>
      )}
    </div>
  );
}

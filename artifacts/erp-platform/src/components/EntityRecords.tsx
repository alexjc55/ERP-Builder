import { FieldRequestTrigger } from "./FieldRequest";
import { dateEditorValue, fileEditorSource } from "@/lib/recordInputDisplay";
import { isDateType, dateInputNow, PAGE_CURRENT_DATE } from "@workspace/formula";
import { useServerColumnWidths } from "@/lib/columnWidthPrefs";
import { memo, useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, useId, useContext, createContext, Fragment, cloneElement, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { resolveDataDirection, type DataDirection } from "@/lib/dataDirection";
import { DataDirectionContext, DataDirectionContent } from "./DataDirectionContent";
import { LatestActivityValue } from "./activity/LatestActivityValue";
import { RecordLabels } from "./RecordLabels";
import { RecordAutomationButtons, useCardSaveAutomations } from "./RecordAutomationButtons";
import { CellCollabTooltip } from "./CellCollabTooltip";
import { ACTION_ICON_MASKS } from "@/lib/actionIconMasks";
import { sameAggregateTopology } from "@/lib/aggregateSnapshot";
import { isGroupExpanded, toggleGroupException, groupedQueryOptions } from "@/lib/groupAccordion";
import { MultipleRelationPicker } from "./MultipleRelationPicker";
import { draftRelationSelections, relationDraftIds } from "@/lib/relationSelections";
import { CardLayoutView, CardTextBlock, CardDividerBlock, CardSnapshotGate } from "./CardLayoutView";
import { CardRelatedRecordsTable, takeCreateDrafts, restoreCreateDrafts, claimCreateDrafts, type LiveRelatedRows } from "./CardRelatedRecordsTable";
import { useRelationValueCopy } from "./RelationValueCopy";
import { copiedValuesToStored, copyTargetsFor } from "@/lib/copyValue";
import { CardTemplateSnapshot } from "@/components/CardTemplateSnapshot";
import { DialogStateBoundary, type DialogStateHandle } from "./DialogStateBoundary";
import { CardDialogShell } from "./CardDialogShell";
import { layoutHasActivity, layoutIsWide, layoutPresentation, type CardBlock, type CardLayout } from "@/lib/cardLayout";
import { ActivityPanel } from "@/components/activity/ActivityPanel";
import { ProjectDocumentsPanel } from "@/components/ProjectDocumentsPanel";
import { columnGroupBodyStyle, resolveColumnGroupCellStyle } from "@/lib/columnGroupStyles";
import { InlineListPicker } from "@/components/InlineListPicker";
import { InlineStatusPicker } from "@/components/InlineStatusPicker";
import { CompactStatus } from "@/components/CompactStatus";
import { textFormatError } from "@workspace/db/text-format";
import { orderMirrorColumns, moveMirrorColumn } from "@/lib/mirrorColumnOrder";
import { bulkErrorLabel } from "@/lib/bulkErrorLabel";
import {
  useListEntityRecords,
  useGetRecord,
  getRecord,
  updateRecord,
  getEntityRelatedValues,
  getGetRecordQueryKey,
  useCreateEntityRecord,
  useUpdateRecord,
  useDeleteRecord,
  useListEntityFields,
  useReorderFields,
  useListEntityStatuses,
  useListEntityTransitions,
  useListEntityRelations,
  useListMainEntityViews,
  useListPageViews,
  getListMainEntityViewsQueryKey,
  getListPageViewsQueryKey,
  useGetEntity,
  useQueryEntityRecords,
  useGetEntityFilterValues,
  useGetPageFilterValues,
  useGetFieldDependentValues,
  useRenameFieldValue,
  useArchiveRecord,
  useUnarchiveRecord,
  useBulkRecordsAction,
  useBulkUpdateRecordField,
  useBulkSetPageRecordFieldValues,
  useMergeRecords,
  useListUserOptions,
  useListRecordAuditLogs,
  useListRoles,
  getListRolesQueryKey,
  useUpdatePage,
  getListPagesQueryKey,
  useListPageFields,
  useQueryPageRecordValues,
  getListPageFieldsQueryKey,
  useSetPageRecordValues,
  useReorderPageFields,
  useListColumnGroups,
  useUpdateField,
  useUpdatePageField,
  getListEntityFieldsQueryKey,
  useGetSettings,
  type ColumnGroup,
  useGetPageRelatedValues,
  useGetPageRelatedCandidates,
  useSetPageRelatedLink,
  useGetEntityRelatedValues,
  useGetEntityRelatedCandidates,
  useSetEntityRelatedLink,
  type PageField,
  type PageRecordValue,
  type PageRelatedColumn,
  type PageRelatedValue,
  type PageRelatedCandidate,
  type ArchiveFilter,
  type AuditLogEntry,
  type BulkRecordsAction,
  useListEntityCustomFilters,
  getListEntityCustomFiltersQueryKey,
  useListPageCustomFilters,
  getListPageCustomFiltersQueryKey,
  useListEntities,
  useUpdateEntity,
  getGetEntityQueryKey,
  getListEntitiesQueryKey,
  type Entity,
  type EntityRecord,
  type Field,
  type Status,
  type Relation,
  type View,
  type ViewConfig,
  type ViewFilterCondition,
  type Transition,
  type RecordQuery,
  type RecordQueryResult,
  type RecordGroup,
  type PivotQuery,
  type PivotConfig,
  type SortSpec,
  type FilterCondition,
  type UserOption,
  type Role,
  type FieldAccess,
  type MultilingualText,
  useGetGoogleDriveNameTemplate,
  getGetGoogleDriveNameTemplateQueryKey,
} from "@workspace/api-client-react";
import { PivotView } from "./PivotView";
import { CalendarView, defaultCalendarMode, type CalendarMode, type CalendarBaseQuery } from "./CalendarView";
import { KanbanView } from "./KanbanView";
import { useRecordTransferGate } from "./RecordTransferDialog";
import { transferStrings } from "@/lib/recordTransfer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { mergeFormulaInputValues } from "@/lib/formulaInputValues";
import {
  canWritePageValues,
  idlePageValuesHydration,
  pageValuesHydrationKey,
  runPageValueWrite,
  projectionSnapshotState,
  type PageValuesHydrationState,
  type ProjectionSnapshotState,
} from "@/lib/pageValuesHydration";
import {
  directEntityFormulaResultType,
  directFormulaDisplayValue,
  directFormulaPresentation,
} from "@/lib/directFormulaProvenance";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Checkbox } from "@/components/ui/checkbox";
import { ValueChecklistPicker } from "@/components/FilterValuePicker";
import {
  uploadFile,
  openObjectInNewTab,
  openGDriveInNewTab,
  fetchObjectBlobUrl,
  fetchGDriveBlobUrl,
  fetchGDriveThumbnailBlobUrl,
  detectUrlPreview,
  contentTypeKind,
  isFileValue,
  isGDriveFile,
  isLinkFile,
  fileAllowedSources,
  uploadToGoogleDrive,
  type FileValue,
  type FileSource,
} from "@/lib/storage";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { useML, useT, useLang } from "@/lib/i18n";
import { normalizeSelectOptions, getOptionLabel, choosableSelectOptions } from "@/lib/selectOptions";
import { isAutoNumberField, usesErpVat, readNumberingConfig, formatAutoNumber, numberingStrings, stripAutoNumberValues } from "@/lib/numberingVat";
import { useGoogleDriveReady } from "@/lib/googleDrive";
import { composeDriveFileNameDetailed, type DriveNameSection } from "@/lib/driveNaming";
import { maybeRenameDriveFiles } from "@/lib/driveRename";
import { MultiFilesDisplay, MultiFilesFieldInput, useFilesText } from "@/components/MultiFilesField";
import { useStatusDocumentsGate } from "@/components/StatusDocumentsGate";
import { isFilesField, normalizeDocumentTypes, type AnyFileValue } from "@/lib/multiFiles";
import { FieldConfigDialog } from "@/components/FieldConfigDialog";
import { MultilingualInput } from "@/components/MultilingualInput";
import { CreateUserDialog } from "@/components/CreateUserDialog";
import { PageFieldConfigDialog } from "@/components/PageFieldConfigDialog";
import { AffixedNumericValue } from "@/components/AffixedNumericValue";
import {
  DEFAULT_FORMULA_TIME_ZONE,
  DEFAULT_WORKING_DAYS,
  formatFormulaFieldResult,
  formatFormulaResult,
  evaluateFormula,
  buildFormulaScope,
  type FormulaEvaluationOptions,
  type FormulaFieldDef,
} from "@workspace/formula";
import { operatorLabel, filterValueToText } from "@/components/ViewConfigEditors";
import { computeRowFormatting, orderedFormatRules, resolveFormattingValue, ruleMatches, type FormatField, type FormatValueField } from "@/lib/formatRules";
import type { FieldFormatRule, CustomFilterPick, CustomFilter, CustomFilterInput, RecordQueryProjectionResult } from "@workspace/api-client-react";

/** A projection computed inside the records query, or the standalone read when it is absent or failed. */
function projectionOrFetch<T>(
  prefetched: RecordQueryProjectionResult | undefined,
  fetchStandalone: () => Promise<T>,
): Promise<T> {
  return prefetched?.status === 200 && prefetched.body !== undefined
    ? Promise.resolve(prefetched.body as T)
    : fetchStandalone();
}
import { filterUserOptionsByRoles } from "@/lib/userFieldRoles";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCollaboration, type CollaborationPresence } from "@/lib/useCollaboration";
import { invalidateEntityActivity } from "@/lib/activityQueries";
import { CollaborationNotice } from "@/components/CollaborationNotice";
import { useManualDataRefresh } from "@/lib/manualDataRefresh";
import { Plus, Pencil, Trash2, Loader2, Inbox, X, Search, LayoutList, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ChevronDown, Star, ShieldAlert, Archive, ArchiveRestore, History, Settings2, Check, Filter, Upload, FileText, FileQuestion, Columns3, CircleDot, Share2, Workflow, Calendar as CalendarIcon, Cloud, ExternalLink, UserPlus, Zap, ChevronsUpDown, ChevronsDownUp, ArrowUp, ArrowDown, ArrowUpDown, ListChecks, Merge, RefreshCw, Eye } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Link, useLocation, useSearch } from "wouter";
import { Calendar } from "@/components/ui/calendar";
import { attemptInlineCommit } from "./inlineCommit.ts";
import type { DateRange } from "react-day-picker";
import {
  format as formatDate,
  parseISO,
  addDays,
  subDays,
  startOfMonth,
  endOfMonth,
  subMonths,
  startOfYear,
  endOfYear,
} from "date-fns";

const NO_STATUS = "__none__";
const STATUS_COLUMN_KEY = "__status__";
const NO_VIEW = "__all__";
const CLEAR_SELECT_VALUE = "__erp_not_selected__";
/** Allowed rows-per-page values; the server caps pageSize at 500. Configured in
 * the view settings (configJson.pageSize) or the entity's default-view settings
 * (entity.defaultPageSize); falls back to 50. */
const PAGE_SIZE_OPTIONS = [50, 100, 200, 300, 500];
const DEFAULT_PAGE_SIZE = 50;
/**
 * Client sentinel for the "no value" group bucket of a grouped mirror page
 * (the server's group key is `null`, which can't be a React state string).
 * NUL-prefixed so it can never collide with a real stored value.
 */
const NULL_GROUP_KEY = "\u0000__null__";
const INITIAL_ROW_MOUNT = 40;
const ROW_MOUNT_STEP = 60;
const EMPTY_ROW_VALUES: Record<string, unknown> = {};
const EMPTY_FIELDS: Field[] = [];
const EMPTY_PAGE_FIELDS: PageField[] = [];
const EMPTY_STATUSES: Status[] = [];
const EMPTY_TRANSITIONS: Transition[] = [];
const EMPTY_USER_OPTIONS: UserOption[] = [];

// Context survives React portals, unlike inherited DOM direction. The direction
// belongs to content only: never place it on td/th (logical sticky offsets).

// Only commands may use the latest committed closure. Render inputs (including
// permissions, projections and translations) are ordinary compared props below.
function useCommittedCommand<Args extends unknown[], Result>(command: (...args: Args) => Result) {
  const committed = useRef(command);
  useLayoutEffect(() => { committed.current = command; }, [command]);
  return useCallback((...args: Args) => committed.current(...args), []);
}

type RecordRowCell = { recordId: number; fieldKey: string } | null;
type RecordRowColumn =
  | { kind: "entity"; token: string; pinKey: string; field: Field }
  | { kind: "page"; token: string; pinKey: string; field: PageField }
  | { kind: "status"; token: typeof STATUS_COLUMN_KEY; pinKey: typeof STATUS_COLUMN_KEY };
type RecordRowContext = {
  cellDirection: (field: Pick<Field | PageField, "textDirection">) => DataDirection;
  orderedColumns: RecordRowColumn[];
  fields: Field[];
  t: ReturnType<typeof useT>;
  ml: ReturnType<typeof useML>;
  userOptions: UserOption[];
  userNames: Map<number, string>;
  stripedRows: boolean;
  stripeColor: string | null;
  showBulk: boolean;
  showActionsColumn: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  inlineEditEnabled: boolean;
  statusManualEditable: boolean;
  allowNoStatus: boolean;
  statusById: Map<number, Status>;
  entityId: number;
  pageId: number | undefined;
  permPageId: number | undefined;
  formulaOptions: FormulaEvaluationOptions;
  directEntityFormulaTypes: Map<string, string>;
  directPageFormulaTypes: Map<string, string>;
  entityRelatedColMeta: Map<string, PageRelatedColumn>;
  relatedColMeta: Map<string, PageRelatedColumn>;
  entityRelationsPending: boolean;
  entityRelationsUnavailable: boolean;
  entityRelationsProjectionState: string;
  pageRelationsPending: boolean;
  pageRelationsUnavailable: boolean;
  pageRelationsProjectionState: string;
  rowProjectionsPending: boolean;
  rowProjectionsUnavailable: boolean;
  pageValuesPending: boolean;
  pageValuesUnavailable: boolean;
  pageLocalWritesReady: boolean;
  archivePending: boolean;
  unarchivePending: boolean;
  canRecord: ReturnType<typeof useAuth>["canRecord"];
  effFieldAccess: (field: Field) => FieldAccess;
  workflowActiveForRecord: (record: EntityRecord) => boolean;
  allowedStatusesForRecord: (record: EntityRecord) => Status[];
  pageFieldReadOnly: (field: PageField) => boolean;
  pageRefEditable: (field: PageField) => boolean;
  pageRefAsField: (field: PageField) => Field;
  relationAsField: (field: PageField, meta?: PageRelatedColumn) => Field;
  renderProjectionState: (state: "pending" | "unavailable") => React.ReactNode;
  getCellEditors: (recordId: number, fieldKey: string) => CollaborationPresence[];
  bulkColStyle: (bg: string, isHeader?: boolean) => CSSProperties;
  colWidthStyle: (key: string) => CSSProperties | undefined;
  pinStyle: (key: string, bg: string, isHeader?: boolean) => CSSProperties | undefined;
  columnBodyStyles: Map<string, { backgroundColor?: string; color?: string }>;
  setHighlightedRowId: React.Dispatch<React.SetStateAction<number | null>>;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<number>>>;
  setEditingCell: React.Dispatch<React.SetStateAction<RecordRowCell>>;
  setRefreshTick: React.Dispatch<React.SetStateAction<number>>;
  setWriteThroughEdit: React.Dispatch<React.SetStateAction<{ entityId: number; recordId: number } | null>>;
  setHistoryFor: React.Dispatch<React.SetStateAction<EntityRecord | null>>;
  setToDelete: React.Dispatch<React.SetStateAction<EntityRecord | null>>;
  markCellDirty: () => void;
  commitCell: (record: EntityRecord, field: Field, raw: CellValue) => boolean;
  commitPageCell: (record: EntityRecord, field: PageField, raw: CellValue) => boolean;
  commitStatus: (record: EntityRecord, value: string) => boolean;
  openEdit: (record: EntityRecord, viewing?: boolean, relatedField?: string) => void;
  openView: (record: EntityRecord) => void;
  archiveRecord: (record: EntityRecord) => void;
  unarchiveRecord: (record: EntityRecord) => void;
  /** Copy-on-select: true when this relation field has writable copy targets. */
  relationHasCopy: (fieldKey: string) => boolean;
  relationCopyChoose: (record: EntityRecord, field: Field, linkedId: number | null,
    link: () => Promise<number | undefined>) => Promise<boolean>;
};
type RecordTableRowProps = {
  context: RecordRowContext;
  record: EntityRecord;
  rowIndex: number;
  rowDisplay: {
    formulaValues: Record<string, unknown>;
    pageValues: Record<string, unknown>;
    formatting: ReturnType<typeof computeRowFormatting>;
  };
  entityRelatedValues: Map<string, PageRelatedValue> | undefined;
  relatedValues: Map<string, PageRelatedValue> | undefined;
  editingCell: RecordRowCell;
  conflictCell: RecordRowCell;
  highlighted: boolean;
  selected: boolean;
  pendingInlineWriteKey: string | null;
  pendingInlineDraft: CellValue | null;
  inlineCommitResetKey: number;
};

// Default shallow comparison includes EVERY prop, including the complete shared
// render context and command identities. No comparator exceptions or ref reads.
// Group headers are siblings owned by the parent, never part of this boundary.
const ACTION_ICON_STYLES = Object.fromEntries(
  Object.entries(ACTION_ICON_MASKS).map(([name, mask]) => [name, {
    maskImage: mask, WebkitMaskImage: mask,
    maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat",
    maskSize: "100% 100%", WebkitMaskSize: "100% 100%",
  } satisfies CSSProperties]),
) as Record<keyof typeof ACTION_ICON_MASKS, CSSProperties>;

// Row action icons: one element each (same outline, colour = currentColor).
function ActionIcon({ icon }: { icon: keyof typeof ACTION_ICON_MASKS }) {
  return <span aria-hidden="true" className="inline-block h-4 w-4 shrink-0 bg-current" style={ACTION_ICON_STYLES[icon]} />;
}

const EntityRecordTableRow = memo(function EntityRecordTableRow({
  context, record, rowIndex, rowDisplay, entityRelatedValues, relatedValues,
  editingCell, conflictCell, highlighted, selected, pendingInlineWriteKey,
  pendingInlineDraft, inlineCommitResetKey,
}: RecordTableRowProps) {
  const {
    orderedColumns, fields, t, ml, userOptions, userNames, stripedRows, stripeColor,
    showBulk, showActionsColumn, canUpdate, canDelete, inlineEditEnabled,
    statusManualEditable, allowNoStatus, statusById, entityId, pageId, permPageId,
    formulaOptions, directEntityFormulaTypes, directPageFormulaTypes,
    entityRelatedColMeta, relatedColMeta, entityRelationsPending,
    entityRelationsUnavailable, entityRelationsProjectionState, pageRelationsPending,
    pageRelationsUnavailable, pageRelationsProjectionState, rowProjectionsPending,
    rowProjectionsUnavailable, pageValuesPending, pageValuesUnavailable,
    pageLocalWritesReady, archivePending, unarchivePending, canRecord, effFieldAccess,
    workflowActiveForRecord, allowedStatusesForRecord, pageFieldReadOnly,
    pageRefEditable, pageRefAsField, relationAsField, renderProjectionState,
    getCellEditors, bulkColStyle, colWidthStyle, pinStyle, columnBodyStyles, setHighlightedRowId,
    setSelectedIds, setEditingCell, setRefreshTick, setWriteThroughEdit, setHistoryFor,
    setToDelete, markCellDirty, commitCell, commitPageCell, commitStatus, openEdit, openView,
    archiveRecord, unarchiveRecord, cellDirection, relationHasCopy, relationCopyChoose,
  } = context;
  const { formulaValues, formatting, pageValues } = rowDisplay;
  const values = (record.valuesJson ?? {}) as Record<string, unknown>;
  const status = record.statusId != null ? statusById.get(record.statusId) : undefined;
  const isStripedRow = stripedRows && rowIndex % 2 === 1;
  const rowBgConcrete = formatting.rowColor || (isStripedRow ? (stripeColor ?? "#f8fafc") : "#ffffff");
  const rowBgForTr = rowBgConcrete === "#ffffff" ? undefined : rowBgConcrete;
  const collabIdPrefix = `collab-${useId()}`;
  const withCollab = (td: React.ReactElement<any>, fieldKey: string) => {
    if (!td) return td;
    const editors = getCellEditors(record.id, fieldKey);
    const isConflict = conflictCell?.recordId === record.id && conflictCell?.fieldKey === fieldKey;
    const hasCollabState = editors.length > 0 || isConflict;
    // The cell itself is the collaboration anchor: idle cells get no wrapper
    // elements at all. Content stays the unconditional first child, so an
    // open editor is never remounted when a colleague's outline appears.
    const tooltipId = hasCollabState ? `${collabIdPrefix}-${fieldKey}` : undefined;
    return cloneElement(td, {
      "data-testid": "record-cell",
      "data-record-id": record.id,
      "data-field-key": fieldKey,
      className: cn(td.props.className, "relative", hasCollabState && "group overflow-visible"),
      tabIndex: hasCollabState ? 0 : td.props.tabIndex,
      "aria-describedby": tooltipId,
      children: (
        <>
          {td.props.children}
          {hasCollabState && tooltipId && (
            <CellCollabDecoration
              recordId={record.id}
              fieldKey={fieldKey}
              tooltipId={tooltipId}
              isConflict={isConflict}
              editorNames={editors.map(e => e.name).join(", ")}
              editorColor={editors[0]?.color}
              conflictLabel={isConflict ? t("collaboration.conflict", "Данные изменились на сервере") : ""}
              editingLabel={editors.length > 0 ? t("collaboration.isEditing", "редактирует") : ""}
            />
          )}
        </>
      ),
    });
  };
  return (
    <tr
      className={`border-b border-slate-100 hover:bg-slate-50 ${highlighted ? "erp-row-selected" : ""}`}
      data-clickable
      style={rowBgForTr ? { backgroundColor: rowBgForTr } : undefined}
      onClick={() => setHighlightedRowId(prev => prev === record.id ? null : record.id)}
    >
      {showBulk && (
        <td className="px-2 py-3 text-center align-middle" style={bulkColStyle(rowBgConcrete)}>
          <Checkbox checked={selected} onCheckedChange={v => setSelectedIds(prev => {
            const next = new Set(prev);
            if (v === true) next.add(record.id); else next.delete(record.id);
            return next;
          })} />
        </td>
      )}
      {orderedColumns.map(col => {
        if (col.kind === "status") {
          return withCollab((
            <td key={STATUS_COLUMN_KEY} className="px-4 py-3" style={{
              ...colWidthStyle(STATUS_COLUMN_KEY),
              ...(status && !(editingCell?.recordId === record.id && editingCell?.fieldKey === STATUS_COLUMN_KEY)
                // Use an opaque tint: alpha colors reveal the alternating row
                // backgrounds and make the same status appear different.
                ? { backgroundColor: `color-mix(in srgb, ${status.color} 12.55%, white)` } : {}),
            }}>
              <RecordLabels labels={record.labels} />
              {statusManualEditable && editingCell?.recordId === record.id && editingCell?.fieldKey === STATUS_COLUMN_KEY ? (
                <>
                  <InlineStatusPicker
                    value={pendingInlineWriteKey === `entity:${record.id}:${STATUS_COLUMN_KEY}` && pendingInlineDraft != null
                      ? String(pendingInlineDraft) : record.statusId != null ? String(record.statusId) : NO_STATUS}
                    placeholder={t("records.noStatus", "Без статуса")}
                    label={t("records.status", "Статус")}
                    textDirection={cellDirection({})}
                    options={[
                      ...(!workflowActiveForRecord(record) && (allowNoStatus || record.statusId == null)
                        ? [{ value: NO_STATUS, label: t("records.noStatus", "Без статуса") }] : []),
                      ...allowedStatusesForRecord(record).map(s => ({
                        value: String(s.id), label: ml(s.nameJson),
                        content: <CompactStatus name={ml(s.nameJson)} nameJson={s.nameJson} displayTags={s.displayTags} ml={ml} />,
                      })),
                    ]}
                    pending={pendingInlineWriteKey === `entity:${record.id}:${STATUS_COLUMN_KEY}`}
                    onCommit={v => commitStatus(record, v)}
                    onCancel={() => setEditingCell(null)}
                  />
                  {pendingInlineWriteKey === `entity:${record.id}:${STATUS_COLUMN_KEY}` && (
                    <InlineSavingIndicator label={t("records.saving", "Сохранение…")} />
                  )}
                </>
              ) : (
                <div
                  className={`flex min-w-0 ${record.archivedAt ? "flex-col items-start gap-1" : "items-center gap-2"} ${inlineEditEnabled && statusManualEditable ? "cursor-pointer rounded hover:bg-blue-50/60 -mx-1 px-1" : ""}`}
                  onClick={inlineEditEnabled && statusManualEditable ? () => setEditingCell({ recordId: record.id, fieldKey: STATUS_COLUMN_KEY }) : undefined}
                  title={inlineEditEnabled && statusManualEditable ? t("records.clickToEdit", "Нажмите, чтобы изменить") : undefined}
                >
                  {status ? <CompactStatus className="w-full" name={ml(status.nameJson)} nameJson={status.nameJson} color={readableStatusTextColor(status.color)} displayTags={status.displayTags} ml={ml} /> : <span className="text-slate-300">—</span>}
                  {record.archivedAt && <span className="inline-flex max-w-full items-center gap-1 whitespace-nowrap text-xs text-indigo-500"><Archive className="h-3 w-3 shrink-0" /> {t("records.inArchive", "В архиве")}</span>}
                </div>
              )}
            </td>
          ), STATUS_COLUMN_KEY);
        }
        const groupBodyStyle = columnBodyStyles.get(col.pinKey);
        const cellNode = (() => {
          if (col.kind === "entity") {
            const f = col.field;
            const access = effFieldAccess(f);
            const isFunction = f.fieldType === "function";
            const relationIsEditingThis = editingCell?.recordId === record.id && editingCell?.fieldKey === f.fieldKey;
            const cellEditable = inlineEditEnabled && access === "edit" && !isFunction && !isFilesField(f) && !scalarFieldLocked(f, values[f.fieldKey]);
            const resolvedBodyStyle = resolveColumnGroupCellStyle(groupBodyStyle, {
              cellColor: formatting.cellColors[f.fieldKey],
              rowColor: formatting.rowColor,
              textColor: formatting.cellTextColors[f.fieldKey],
            });
            const cellBg = resolvedBodyStyle?.backgroundColor;
            const cellText = resolvedBodyStyle?.color;
            const cellStyle = cellBg || cellText ? { backgroundColor: cellBg || undefined, color: cellText || undefined } : undefined;
            if (f.fieldType === "relation" || f.fieldType === "lookup") {
              if ((entityRelationsPending || entityRelationsUnavailable) && !relationIsEditingThis) {
                return (
                  <td key={f.id} className={`px-4 py-3 max-w-[240px] ${f.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`f:${f.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`f:${f.id}`) }}>
                    {renderProjectionState(entityRelationsPending ? "pending" : "unavailable")}
                  </td>
                );
              }
              const meta = entityRelatedColMeta.get(f.fieldKey);
              const rel = entityRelatedValues?.get(f.fieldKey);
              const relField = { ...f, fieldType: (meta?.relatedFieldType ?? "text") as Field["fieldType"], optionsJson: meta?.optionsJson ?? [] } as unknown as Field;
              const relAssignable = inlineEditEnabled && entityRelationsProjectionState === "ready" && !!meta?.editableColumn && !!rel?.editable && !relationFieldLocked(f, rel?.linkedRecordId ?? rel?.linkedRecordIds?.[0]);
              // A retained authorized snapshot keeps the picker subtree alive
              // through ACK/background refresh; writes remain disabled unless ready.
              const keepRelationPickerMounted = inlineEditEnabled && !!meta?.editableColumn && !!rel?.editable;
              const relDep = f.dependencyConfigJson;
              const relDepParentKey = relDep?.dependsOnFieldKey;
              const relIsDependent = !!(relDepParentKey && relDep?.relatedFilterFieldKey);
              let relParentValue: string | null = null;
              if (relIsDependent && relDepParentKey) {
                const parentField = fields.find(x => x.fieldKey === relDepParentKey);
                if (parentField?.fieldType === "relation") {
                  const pid = entityRelatedValues?.get(relDepParentKey)?.linkedRecordId;
                  relParentValue = pid == null ? null : String(pid);
                } else {
                  const raw = values[relDepParentKey];
                  relParentValue = raw == null || raw === "" ? null : String(raw);
                }
              }
              const display = rel?.linkedRecordId == null ? <span className="text-slate-300" style={cellText ? { color: cellText } : undefined}>—</span> : renderCellValue(relField, rel?.value, t, userNames, cellText, ml);
              return (
                <td key={f.id} className={`px-4 py-3 max-w-[240px] ${f.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`f:${f.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`f:${f.id}`) }}>
                  {f.fieldType === "relation" && f.relationConfigJson?.selectionMode === "multiple" ? (
                    <MultipleRelationPicker entityId={entityId} fieldKey={f.fieldKey} recordId={record.id}
                      cardTarget={{ pageId, mode: canUpdate && !record.archivedAt && effFieldAccess(f) === "edit" ? "edit" : "view",
                        open: mode => openEdit(record, mode === "view", f.fieldKey) }}
                      textDirection={cellDirection(f)}
                      showStatus={f.relationConfigJson?.showStatus} allowCreate={f.relationConfigJson?.allowCreate}
                      countSuffixJson={f.relationConfigJson?.countSuffixJson}
                      expectedVersion={record.version} ids={rel?.linkedRecordIds} members={rel?.members}
                      disabled={!relAssignable} dependent={relIsDependent} parentValue={relParentValue}
                      renderQuickCreate={f.relationConfigJson?.relatedPageId ? undefined : props => <QuickCreateRelatedRecordDialog {...props} pageId={pageId}
                        lockedFieldKey={relDep?.relatedFilterFieldKey} lockedValue={relParentValue} labelFieldKey={f.relationConfigJson?.relatedFieldKey} />}
                      onChanged={() => setRefreshTick(x => x + 1)}
                      onEditingChange={open => setEditingCell(open ? { recordId: record.id, fieldKey: f.fieldKey } : null)} />
                  ) : canUpdate && access === "edit" && !record.archivedAt && f.fieldType === "relation" && relationFieldLocked(f,rel?.linkedRecordId) ? (
                    <FieldRequestTrigger field={f} recordId={record.id}>{display}</FieldRequestTrigger>
                  ) : relAssignable || keepRelationPickerMounted ? (
                    <EntityRelationLinkPicker
                      entityId={entityId} fieldKey={f.fieldKey} recordId={record.id}
                      expectedVersion={record.version} currentLinkedId={rel?.linkedRecordId ?? null}
                      display={display} onChanged={() => setRefreshTick(x => x + 1)}
                      onEditingChange={open => setEditingCell(open ? { recordId: record.id, fieldKey: f.fieldKey } : null)}
                      dependent={relIsDependent} parentValue={relParentValue}
                      relatedFilterFieldKey={relDep?.relatedFilterFieldKey ?? null}
                      pageId={pageId} pageSource={!!f.relationConfigJson?.relatedPageId}
                      wrap={!!f.wrapText} disabled={!relAssignable}
                      interceptChoose={relationHasCopy(f.fieldKey) ? (id, link) => relationCopyChoose(record, f, id, link) : undefined}
                    />
                  ) : f.fieldType === "lookup" && entityRelationsProjectionState === "ready" && meta?.writeThrough && meta?.relatedEntityId != null && rel?.linkedRecordId != null && canRecord(meta.relatedEntityId, "update") ? (
                    relField.fieldType === "file" || relField.fieldType === "files" || relField.fieldType === "url" ? (
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className={f.wrapText ? "whitespace-normal break-words" : "truncate"}>{display}</span>
                        <button type="button" onClick={() => setWriteThroughEdit({ entityId: meta.relatedEntityId as number, recordId: rel.linkedRecordId as number })}
                          className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-blue-50/60 hover:text-slate-600"
                          title={t("records.openLinkedRecord", "Открыть связанную запись")}>
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button type="button" onClick={() => setWriteThroughEdit({ entityId: meta.relatedEntityId as number, recordId: rel.linkedRecordId as number })}
                        className="flex w-full items-center -mx-1 rounded px-1 text-start hover:bg-blue-50/60"
                        title={t("records.openLinkedRecord", "Открыть связанную запись")}>
                        <span className={f.wrapText ? "whitespace-normal break-words" : "truncate"}>{display}</span>
                      </button>
                    )
                  ) : <div className={f.wrapText ? "whitespace-normal break-words" : "truncate"}>{display}</div>}
                </td>
              );
            }
            const isEditingThis = editingCell?.recordId === record.id && editingCell?.fieldKey === f.fieldKey;
            if (isEditingThis) {
              return (
                <td data-testid="record-cell" data-record-id={record.id} data-field-key={f.fieldKey} key={f.id} className="px-4 py-3 max-w-[240px]" style={{ ...pinStyle(`f:${f.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`f:${f.id}`) }}>
                  <div className="relative">
                    <InlineCellEditor field={f} initial={valueToForm(f, values[f.fieldKey])}
                      userOptions={userOptions} commitResetKey={inlineCommitResetKey} onDirty={markCellDirty}
                      onCommit={raw => commitCell(record, f, raw)} onCancel={() => setEditingCell(null)}
                      allFields={fields} rowValues={values} entityId={entityId} pageId={permPageId}
                    />
                    {pendingInlineWriteKey === `entity:${record.id}:${f.fieldKey}` && <InlineSavingIndicator label={t("records.saving", "Сохранение…")} />}
                  </div>
                </td>
              );
            }
            if (f.fieldType === "boolean" && cellEditable) {
              return (
                <td key={f.id} className="px-4 py-3 max-w-[240px]" style={{ ...pinStyle(`f:${f.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`f:${f.id}`) }}>
                  <Switch checked={values[f.fieldKey] === true} onCheckedChange={v => commitCell(record, f, v)} />
                </td>
              );
            }
            if (isFunction) {
              if (rowProjectionsPending || rowProjectionsUnavailable) {
                return (
                  <td key={f.id} className={`px-4 py-3 max-w-[240px] ${f.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`f:${f.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`f:${f.id}`) }}>
                    {renderProjectionState(rowProjectionsPending ? "pending" : "unavailable")}
                  </td>
                );
              }
              const computed = formatFormulaFieldResult(f.fieldKey, f.formulaConfigJson?.expression ?? "", formulaValues, f.formulaConfigJson?.decimals, formulaOptions);
              return (
                <td key={f.id} className={`px-4 py-3 max-w-[240px] ${f.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`f:${f.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`f:${f.id}`) }}>
                  {computed.error ? <span className="text-red-400 text-xs" title={t("fields.formulaError", "Ошибка формулы")}>{t("fields.formulaError", "Ошибка формулы")}</span>
                    : computed.text === "" ? <span className="text-slate-300" style={cellText ? { color: cellText } : undefined}>—</span>
                    : <span className="text-slate-700" style={cellText ? { color: cellText } : undefined}>
                      {directEntityFormulaTypes.get(f.fieldKey) === "user" ? String(directFormulaDisplayValue(computed.text, "user", userNames))
                        : computed.bool !== undefined ? t(computed.bool ? "fields.yes" : "fields.no", computed.bool ? "Да" : "Нет")
                        : computed.numeric ? <AffixedNumericValue config={f.formulaConfigJson}>{computed.text}</AffixedNumericValue> : computed.text}
                    </span>}
                </td>
              );
            }
            return (
              <td key={f.id} onClick={cellEditable ? () => setEditingCell({ recordId: record.id, fieldKey: f.fieldKey }) : undefined}
                className={`px-4 py-3 max-w-[240px] ${f.wrapText ? "whitespace-normal break-words align-top" : "truncate"} ${cellEditable ? "cursor-pointer hover:bg-blue-50/60 rounded" : ""}`}
                style={{ ...pinStyle(`f:${f.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`f:${f.id}`) }}
                title={cellEditable ? t("records.clickToEdit", "Нажмите, чтобы изменить") : undefined}>
                {canUpdate && access === "edit" && !record.archivedAt && scalarFieldLocked(f,values[f.fieldKey]) && !isAutoNumberField(f) ? <FieldRequestTrigger field={f} recordId={record.id}>{renderCellValue(f, values[f.fieldKey], t, userNames, cellText, ml)}</FieldRequestTrigger> : renderCellValue(f, values[f.fieldKey], t, userNames, cellText, ml)}
              </td>
            );
          }
          const pf = col.field;
          const isFunction = pf.fieldType === "function";
          const resolvedBodyStyle = resolveColumnGroupCellStyle(groupBodyStyle, {
            cellColor: formatting.cellColors[pf.fieldKey],
            rowColor: formatting.rowColor,
            textColor: formatting.cellTextColors[pf.fieldKey],
          });
          const cellBg = resolvedBodyStyle?.backgroundColor;
          const cellText = resolvedBodyStyle?.color;
          const cellStyle = cellBg || cellText ? { backgroundColor: cellBg || undefined, color: cellText || undefined } : undefined;
          const pfKey = `pf:${pf.fieldKey}`;
          const isEditingThis = editingCell?.recordId === record.id && editingCell?.fieldKey === pfKey;
          if (pf.fieldType === "relation") {
            if ((pageRelationsPending || pageRelationsUnavailable) && !isEditingThis) {
              return (
                <td key={`pf-${pf.id}`} className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                  {renderProjectionState(pageRelationsPending ? "pending" : "unavailable")}
                </td>
              );
            }
            const meta = relatedColMeta.get(pf.fieldKey);
            const rel = relatedValues?.get(pf.fieldKey);
            const relField = relationAsField(pf, meta);
            const relAssignable = inlineEditEnabled && pageRelationsProjectionState === "ready" && !!meta?.editableColumn && !!rel?.editable;
            const keepRelationPickerMounted = inlineEditEnabled && !!meta?.editableColumn && !!rel?.editable;
            const display = rel?.linkedRecordId == null ? <span className="text-slate-300" style={cellText ? { color: cellText } : undefined}>—</span> : renderCellValue(relField, rel?.value, t, userNames, cellText, ml);
            return (
              <td key={`pf-${pf.id}`} className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                {pf.relationConfigJson?.selectionMode === "multiple" && pageId != null ? (
                  <MultipleRelationPicker entityId={entityId} pageId={pageId} pageField fieldKey={pf.fieldKey}
                    textDirection={cellDirection(pf)}
                    showStatus={pf.relationConfigJson?.showStatus} allowCreate={pf.relationConfigJson?.allowCreate}
                    countSuffixJson={pf.relationConfigJson?.countSuffixJson}
                    recordId={record.id} expectedVersion={record.version} ids={rel?.linkedRecordIds} members={rel?.members}
                    disabled={!relAssignable} onChanged={() => setRefreshTick(x => x + 1)}
                    onEditingChange={open => setEditingCell(open ? { recordId: record.id, fieldKey: pfKey } : null)} />
                ) : (relAssignable || keepRelationPickerMounted) && pageId != null ? (
                  <RelationLinkPicker pageId={pageId} fieldKey={pf.fieldKey} recordId={record.id} expectedVersion={record.version}
                    currentLinkedId={rel?.linkedRecordId ?? null} display={display} onChanged={() => setRefreshTick(x => x + 1)}
                    onEditingChange={open => setEditingCell(open ? { recordId: record.id, fieldKey: pfKey } : null)} disabled={!relAssignable} />
                ) : <div className={pf.wrapText ? "whitespace-normal break-words" : "truncate"}>{display}</div>}
              </td>
            );
          }
          if (pf.fieldType === "lookup") {
            if (pageRelationsPending || pageRelationsUnavailable) {
              return (
                <td key={`pf-${pf.id}`} className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                  {renderProjectionState(pageRelationsPending ? "pending" : "unavailable")}
                </td>
              );
            }
            const meta = relatedColMeta.get(pf.fieldKey);
            const rel = relatedValues?.get(pf.fieldKey);
            const relField = relationAsField(pf, meta);
            const display = rel?.linkedRecordId == null || rel?.value == null ? <span className="text-slate-300" style={cellText ? { color: cellText } : undefined}>—</span> : renderCellValue(relField, rel?.value, t, userNames, cellText, ml);
            return (
              <td key={`pf-${pf.id}`} className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                <div className={pf.wrapText ? "whitespace-normal break-words" : "truncate"}>{display}</div>
              </td>
            );
          }
          if (pf.fieldType === "page_ref") {
            const refField = pageRefAsField(pf);
            const v = pageValues[pf.fieldKey];
            const refEditable = pageLocalWritesReady && inlineEditEnabled && pageRefEditable(pf);
            if (isEditingThis) {
              return (
                <td key={`pf-${pf.id}`} className="px-4 py-3 max-w-[240px]" style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                  <div className="relative">
                    <InlineCellEditor field={refField} initial={valueToForm(refField, v)} userOptions={userOptions}
                      commitResetKey={inlineCommitResetKey} onDirty={markCellDirty} rowValues={{ ...values, ...pageValues }}
                      onCommit={(raw) => commitPageCell(record, pf, raw)} onCancel={() => setEditingCell(null)} />
                    {pendingInlineWriteKey === `page:${pageId}:${record.id}:${pf.fieldKey}` && <InlineSavingIndicator label={t("records.saving", "Сохранение…")} />}
                  </div>
                </td>
              );
            }
            // Dirty editors stay mounted through hydration and CAS retries.
            if (pageValuesPending || pageValuesUnavailable) {
              return (
                <td key={`pf-${pf.id}`} className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                  {renderProjectionState(pageValuesPending ? "pending" : "unavailable")}
                </td>
              );
            }
            if (refField.fieldType === "boolean" && refEditable) {
              return (
                <td key={`pf-${pf.id}`} className="px-4 py-3 max-w-[240px]" style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                  <Switch checked={v === true} onCheckedChange={next => commitPageCell(record, pf, next)} />
                </td>
              );
            }
            return (
              <td key={`pf-${pf.id}`} onClick={refEditable ? () => setEditingCell({ recordId: record.id, fieldKey: pfKey }) : undefined}
                className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"} ${refEditable ? "cursor-pointer hover:bg-blue-50/60 rounded" : ""}`}
                style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}
                title={refEditable ? t("records.clickToEdit", "Нажмите, чтобы изменить") : undefined}>
                {v == null || v === "" ? <span className="text-slate-300" style={cellText ? { color: cellText } : undefined}>—</span> : renderCellValue(refField, v, t, userNames, cellText, ml)}
              </td>
            );
          }
          if (isFunction && (rowProjectionsPending || rowProjectionsUnavailable)) {
            return (
              <td key={`pf-${pf.id}`} className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                {renderProjectionState(rowProjectionsPending ? "pending" : "unavailable")}
              </td>
            );
          }
          const cellEditable = pageLocalWritesReady && inlineEditEnabled && !isFunction && !isFilesField(pf) && !pageFieldReadOnly(pf);
          const pageFieldAsField = { ...pf, permissionsJson: {}, entityId: 0 } as unknown as Field;
          if (isEditingThis) {
            return (
              <td key={`pf-${pf.id}`} className="px-4 py-3 max-w-[240px]" style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                <div className="relative">
                  <InlineCellEditor field={pageFieldAsField} initial={valueToForm(pageFieldAsField, pageValues[pf.fieldKey])}
                    userOptions={userOptions} commitResetKey={inlineCommitResetKey} onDirty={markCellDirty}
                    rowValues={{ ...values, ...pageValues }} onCommit={(raw) => commitPageCell(record, pf, raw)} onCancel={() => setEditingCell(null)} />
                  {pendingInlineWriteKey === `page:${pageId}:${record.id}:${pf.fieldKey}` && <InlineSavingIndicator label={t("records.saving", "Сохранение…")} />}
                </div>
              </td>
            );
          }
          if (pageValuesPending || pageValuesUnavailable) {
            return (
              <td key={`pf-${pf.id}`} className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                {renderProjectionState(pageValuesPending ? "pending" : "unavailable")}
              </td>
            );
          }
          if (pf.fieldType === "boolean" && cellEditable) {
            return (
              <td key={`pf-${pf.id}`} className="px-4 py-3 max-w-[240px]" style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                <Switch checked={pageValues[pf.fieldKey] === true} onCheckedChange={v => commitPageCell(record, pf, v)} />
              </td>
            );
          }
          if (isFunction) {
            const computed = formatFormulaFieldResult(pf.fieldKey, pf.formulaConfigJson?.expression ?? "", formulaValues, pf.formulaConfigJson?.decimals, formulaOptions);
            return (
              <td key={`pf-${pf.id}`} className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"}`} style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}>
                {computed.error ? <span className="text-red-400 text-xs" title={t("fields.formulaError", "Ошибка формулы")}>{t("fields.formulaError", "Ошибка формулы")}</span>
                  : computed.text === "" ? <span className="text-slate-300" style={cellText ? { color: cellText } : undefined}>—</span>
                  : <span className="text-slate-700" style={cellText ? { color: cellText } : undefined}>
                    {directPageFormulaTypes.get(pf.fieldKey) === "user" ? String(directFormulaDisplayValue(computed.text, "user", userNames))
                      : computed.bool !== undefined ? t(computed.bool ? "fields.yes" : "fields.no", computed.bool ? "Да" : "Нет")
                      : computed.numeric ? <AffixedNumericValue config={pf.formulaConfigJson}>{computed.text}</AffixedNumericValue> : computed.text}
                  </span>}
              </td>
            );
          }
          return (
            <td key={`pf-${pf.id}`} onClick={cellEditable ? () => setEditingCell({ recordId: record.id, fieldKey: pfKey }) : undefined}
              className={`px-4 py-3 max-w-[240px] ${pf.wrapText ? "whitespace-normal break-words align-top" : "truncate"} ${cellEditable ? "cursor-pointer hover:bg-blue-50/60 rounded" : ""}`}
              style={{ ...pinStyle(`pf:${pf.id}`, rowBgConcrete), ...cellStyle, ...colWidthStyle(`pf:${pf.id}`) }}
              title={cellEditable ? t("records.clickToEdit", "Нажмите, чтобы изменить") : undefined}>
              {renderCellValue(pageFieldAsField, pageValues[pf.fieldKey], t, userNames, cellText, ml)}
            </td>
          );
        })();
        if (!cellNode) return null;
        const td = cellNode as React.ReactElement<any>;
        return withCollab(cloneElement(td, {
          children: (
            <DataDirectionContent direction={cellDirection(col.field)} className={td.props.className?.includes("truncate") ? "truncate cursor-text" : "cursor-text"}>
              {td.props.children}
            </DataDirectionContent>
          ),
        }), col.field.fieldKey);
      })}
      {showActionsColumn && (
        <td className="px-4 py-3">
          <div className="flex items-center justify-end gap-1">
            <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-500" data-testid="record-view-button" data-record-id={record.id} title={t("records.view", "Просмотр")} onClick={() => openView(record)}><ActionIcon icon="eye" /></Button>
            {canUpdate && <Button variant="ghost" size="icon" className="h-8 w-8" data-testid="record-edit-button" data-record-id={record.id} onClick={() => openEdit(record)}><ActionIcon icon="pencil" /></Button>}
            <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-500" title={t("records.history", "История изменений")} onClick={() => setHistoryFor(record)}><ActionIcon icon="history" /></Button>
            {canUpdate && (record.archivedAt
              ? <Button variant="ghost" size="icon" className="h-8 w-8 text-indigo-500" title={t("records.restoreFromArchive", "Восстановить из архива")} disabled={unarchivePending} onClick={() => unarchiveRecord(record)}><ActionIcon icon="archiveRestore" /></Button>
              : <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-500" title={t("records.toArchive", "В архив")} disabled={archivePending} onClick={() => archiveRecord(record)}><ActionIcon icon="archive" /></Button>
            )}
            {canDelete && <Button variant="ghost" size="icon" className="h-8 w-8 text-red-500" onClick={() => setToDelete(record)}><ActionIcon icon="trash" /></Button>}
            {!canUpdate && !canDelete && <span className="text-slate-300 text-xs">—</span>}
          </div>
        </td>
      )}
    </tr>
  );
});

// The status cell background is the status color at ~12% over white (very light),
// so light-colored statuses (yellow, light green) become unreadable if the text
// uses the raw color. Clamp the color's lightness so the text stays dark enough
// to read on that near-white fill, while preserving the hue. Dark colors pass
// through unchanged. The dot keeps the full-strength color.
function readableStatusTextColor(hex: string): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return hex;
  const num = parseInt(m[1], 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case r:
        h = ((g - b) / d) % 6;
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  const cl = Math.min(l, 0.38);
  const c = (1 - Math.abs(2 * cl - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const mm = cl - c / 2;
  let rr = 0;
  let gg = 0;
  let bb = 0;
  if (h < 60) { rr = c; gg = x; }
  else if (h < 120) { rr = x; gg = c; }
  else if (h < 180) { gg = c; bb = x; }
  else if (h < 240) { gg = x; bb = c; }
  else if (h < 300) { rr = x; bb = c; }
  else { rr = c; bb = x; }
  const toHex = (v: number) => Math.round((v + mm) * 255).toString(16).padStart(2, "0");
  return `#${toHex(rr)}${toHex(gg)}${toHex(bb)}`;
}
// Reserved sort keys mapping to the record's system columns (creation date / id).
// Never rendered as table columns; kept in lockstep with the server sort builder.
const SYSTEM_SORT_CREATED_AT = "__created_at__";
const SYSTEM_SORT_RECORD_ID = "__record_id__";
const SYSTEM_SORT_KEYS = new Set<string>([SYSTEM_SORT_CREATED_AT, SYSTEM_SORT_RECORD_ID]);
// Column types that cannot be sorted server-side (computed client-side only, or
// no comparable value). relation/lookup ARE sortable: the server orders by the
// single linked record's projected value.
const NON_SORTABLE_FIELD_TYPES = new Set<string>(["function", "formula", "file", "files"]);
// Page-local field types the server accepts on the pageLocalFilters channel
// (value-backed types stored in page_record_values). MUST stay in lockstep with
// PAGE_LOCAL_FILTERABLE_TYPES in api-server/src/routes/records.ts.
const PAGE_LOCAL_FILTERABLE_TYPES = new Set<string>([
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
// Stored scalar types for which page setup can hide rows with no value. Entity
// fields use the same set so the client never offers computed/relation/file
// fields whose "empty" semantics are ambiguous.
// Default "exclude empty" remains a stored-scalar-only feature. Derived values
// are intentionally restricted to the live filter channel.
const EMPTY_EXCLUDABLE_FIELD_TYPES = new Set(
  [...PAGE_LOCAL_FILTERABLE_TYPES].filter(
    (type) => type !== "function" && type !== "relation" && type !== "lookup",
  ),
);
const LINKED_FILTER_VALUE_PREFIX = "__linked__:";

function linkedFilterValueLabel(value: string): string | null {
  if (!value.startsWith(LINKED_FILTER_VALUE_PREFIX)) return null;
  const separator = value.indexOf(":", LINKED_FILTER_VALUE_PREFIX.length);
  if (separator < 0) return null;
  try {
    return decodeURIComponent(value.slice(separator + 1));
  } catch {
    return value.slice(separator + 1);
  }
}

function linkedFilterValueIdentity(value: string): string {
  if (!value.startsWith(LINKED_FILTER_VALUE_PREFIX)) return value;
  const separator = value.indexOf(":", LINKED_FILTER_VALUE_PREFIX.length);
  return separator < 0 ? value : value.slice(0, separator);
}

function extractError(err: unknown): string | undefined {
  if (err && typeof err === "object") {
    const data = (err as { data?: { error?: unknown } }).data;
    if (data && typeof data.error === "string" && data.error.trim()) return data.error;
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg;
  }
  return undefined;
}

function canManuallyEditStatus(entity: Entity | undefined, userId: number | undefined): boolean {
  if (!entity) return true;
  if (entity.statusManualEditPolicy === "disabled_all") return false;
  if (entity.statusManualEditPolicy === "disabled_users") {
    return userId == null || !entity.statusManualEditUserIds.includes(userId);
  }
  return true;
}

type CellValue = string | number | boolean | FileValue;
type FormState = Record<string, CellValue>;
type RecordDialogState = {
  dialogOpen: boolean;
  editing: EntityRecord | null;
  form: FormState;
  statusId: string;
  statusDirty: boolean;
  dialogRelationEditing: boolean;
  viewing: boolean;
  relatedField?: string;
};
const emptyRecordDialog: RecordDialogState = {
  dialogOpen: false, editing: null, form: {}, statusId: NO_STATUS,
  statusDirty: false, dialogRelationEditing: false, viewing: false,
};
type BulkEditableField = {
  token: string;
  kind: "entity" | "page";
  field: Field;
  pageField?: PageField;
};

function supportsBulkFieldValue(field: Field): boolean {
  return (
    field.fieldType !== "function" &&
    field.fieldType !== "relation" &&
    field.fieldType !== "lookup" &&
    field.fieldType !== "created_at" &&
    field.fieldType !== "activity" &&
    field.fieldType !== "file" &&
    field.fieldType !== "files" &&
    !isAutoNumberField(field) &&
    !field.lockAfterCreate &&
    !field.dependencyConfigJson?.dependsOnFieldKey
  );
}

function emptyForField(field: Field): CellValue {
  if (field.fieldType === "boolean") return false;
  if (field.fieldType === "number") return "";
  return "";
}

/** Only seed new records, never substitute today's date while reading existing rows. */
function initialForField(field: Field, timeZone = DEFAULT_FORMULA_TIME_ZONE, pageLocal = false): CellValue {
  if (isDateType(field.fieldType)) {
    if (pageLocal ? field.defaultValue === PAGE_CURRENT_DATE : field.defaultToToday) {
      return dateInputNow(field.fieldType, timeZone);
    }
    if (field.defaultValue) return field.defaultValue;
  }
  return emptyForField(field);
}

/** True when a value counts as "set" (mirrors the server's isEmpty boundary). */
function valueIsSet(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "string" && v.trim() === "") return false;
  if (Array.isArray(v) && v.length === 0) return false;
  return true;
}

function valueToForm(field: Field, value: unknown): CellValue {
  if (field.fieldType === "boolean") return value === true;
  if (field.fieldType === "number") return typeof value === "number" ? value : "";
  // Percent stores a NUMBER; the list-mode Select needs the option's string value
  // and the value-mode number input accepts a string, so stringify uniformly.
  if (field.fieldType === "percent") return value == null || value === "" ? "" : String(value);
  if (field.fieldType === "file") return isFileValue(value) ? value : "";
  if (isFilesField(field)) return (Array.isArray(value) ? value : "") as unknown as CellValue;
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

/**
 * Format a numeric column total/average for display (percent columns get a % suffix).
 * Respects the field's configured "знаков после запятой": percent fields keep
 * decimals in percentConfigJson, number/function fields in formulaConfigJson.
 */
function formatTotalValue(
  field: {
    fieldType: string;
    formulaConfigJson?: { decimals?: number | null } | null;
    percentConfigJson?: { decimals?: number | null } | null;
    pageRefConfigJson?: { resolvedFieldType?: string; resolvedPercentConfigJson?: { decimals?: number | null } } | null;
  },
  n: number,
): React.ReactNode {
  // page_ref totals aggregate the SOURCE field's values — format by its
  // resolved type/decimals, not the page_ref shell.
  const effType =
    field.fieldType === "page_ref"
      ? (field.pageRefConfigJson?.resolvedFieldType ?? "number")
      : field.fieldType;
  const d =
    effType === "percent"
      ? field.fieldType === "page_ref"
        ? field.pageRefConfigJson?.resolvedPercentConfigJson?.decimals
        : field.percentConfigJson?.decimals
      : field.formulaConfigJson?.decimals;
  const s =
    d != null
      ? n.toLocaleString("ru-RU", { minimumFractionDigits: d, maximumFractionDigits: d })
      : n.toLocaleString("ru-RU");
  if (effType === "percent") return `${s}%`;
  if (effType !== "number" && effType !== "function") return s;
  return <AffixedNumericValue config={field.formulaConfigJson}>{s}</AffixedNumericValue>;
}

/** Creates omit blanks; updates must explicitly clear blanks (omission preserves stored values). */
function formToValues(fields: Field[], form: FormState, clearEmpty = false): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    // Field metadata includes inactive definitions, but record writes accept
    // active keys only. Never send even a null/false for inactive fields.
    if (!field.isActive) continue;
    // Derived/read-only field types never carry a stored value in valuesJson:
    // function (computed), relation (linked record) and lookup (projected from a
    // linked record). The server drops them anyway, but we must not let the UI
    // even attempt to send them.
    if (
      field.fieldType === "function" ||
      field.fieldType === "relation" ||
      field.fieldType === "lookup" ||
      field.fieldType === "activity" ||
      field.fieldType === "created_at" ||
      // DB-allocated, immutable counter: never send (not even a stale value).
      field.fieldType === "auto_number"
    ) {
      continue;
    }
    const raw = form[field.fieldKey];
    if (field.fieldType === "boolean") {
      out[field.fieldKey] = Boolean(raw);
      continue;
    }
    if (raw === undefined) continue;
    if (raw === "" || raw === null) {
      if (clearEmpty) out[field.fieldKey] = null;
      continue;
    }
    if (field.fieldType === "number" || field.fieldType === "percent") {
      out[field.fieldKey] = Number(raw);
    } else {
      out[field.fieldKey] = raw;
    }
  }
  return out;
}

function renderCellValue(field: Field, value: unknown, t: (key: string, def: string) => string, userNames?: Map<number, string>, textColor?: string, ml?: (val: MultilingualText | string | undefined | null) => string): React.ReactNode {
  const colorStyle = textColor ? { color: textColor } : undefined;
  if (value === undefined || value === null || value === "")
    return <span className="text-slate-300" style={colorStyle}>—</span>;
  if (field.fieldType === "select") {
    // Show the option's multilingual label, but the stored value stays the stable
    // key. ml may be absent at some call sites — getOptionLabel then falls back to
    // the raw value (which is the legacy ru text for migrated options).
    const label = getOptionLabel(field.optionsJson, String(value), ml ?? (() => ""));
    return <span className="text-slate-700" style={colorStyle}>{label}</span>;
  }
  if (field.fieldType === "boolean") {
    return value ? (
      <Badge className="bg-emerald-100 text-emerald-700 border-0 font-normal">{t("fields.yes", "Да")}</Badge>
    ) : (
      <Badge className="bg-slate-100 text-slate-500 border-0 font-normal">{t("fields.no", "Нет")}</Badge>
    );
  }
  if (field.fieldType === "user") {
    const id = typeof value === "number" ? value : Number(value);
    const name = userNames?.get(id);
    return <span className="text-slate-700" style={colorStyle}>{name ?? `#${value}`}</span>;
  }
  if (field.fieldType === "url") {
    // URLs are inherently LTR; force LTR + left align so in an RTL (Hebrew) UI the
    // link reads from its start and truncates at the end, not the other way round.
    return (
      <span dir="ltr" className="block max-w-full truncate text-left">
        <UrlPreviewCell url={String(value)} />
      </span>
    );
  }
  if (isFilesField(field)) {
    return (
      <MultiFilesDisplay
        value={value}
        compact
        documentTypes={normalizeDocumentTypes(field.fileConfigJson)}
        renderFile={(file) => (isFileValue(file) ? <FileCell value={file} /> : null)}
      />
    );
  }
  if (field.fieldType === "file") {
    if (!isFileValue(value)) return <span className="text-slate-300" style={colorStyle}>—</span>;
    return (
      <span dir="ltr" className="block max-w-full truncate text-left">
        <FileCell value={value} />
      </span>
    );
  }
  if (field.fieldType === "percent") {
    // Stored as a number (30 → "30%"); round to the field's configured decimals.
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num)) return <span className="text-slate-700" style={colorStyle}>{String(value)}</span>;
    const d = field.percentConfigJson?.decimals;
    const shown = d != null ? num.toFixed(d) : String(num);
    return <span className="text-slate-700" style={colorStyle}>{shown}%</span>;
  }
  if (field.fieldType === "number") {
    // Display-only rounding to the field's configured decimals (the stored
    // value stays untouched — same contract as percent/function fields).
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num)) return <span className="text-slate-700" style={colorStyle}>{String(value)}</span>;
    const d = field.formulaConfigJson?.decimals;
    const shown = d != null ? num.toFixed(d) : String(num);
    return (
      <span className="text-slate-700" style={colorStyle}>
        <AffixedNumericValue config={field.formulaConfigJson}>{shown}</AffixedNumericValue>
      </span>
    );
  }
  if (field.fieldType === "activity") {
    return <LatestActivityValue value={value} />;
  }
  if (field.fieldType === "date" || field.fieldType === "datetime" || field.fieldType === "created_at") {
    // Stored value is ISO (yyyy-MM-dd or full ISO datetime). Display it in the
    // same day-first format the native <input type="date"> shows in a ru locale
    // (dd.MM.yyyy), so the saved value matches what the user typed.
    // created_at (системная дата) is the record's creation timestamp (ISO),
    // injected server-side — shown date+time like a datetime field.
    const raw = String(value);
    const parsed = parseISO(raw);
    if (!Number.isNaN(parsed.getTime())) {
      const fmt = field.fieldType === "date" ? "dd.MM.yyyy" : "dd.MM.yyyy HH:mm";
      return <span className="text-slate-700" style={colorStyle}>{formatDate(parsed, fmt)}</span>;
    }
    return <span className="text-slate-700" style={colorStyle}>{raw}</span>;
  }
  return <span className="text-slate-700" style={colorStyle}>{String(value)}</span>;
}

/**
 * Live preview of a lookup field's projected value during a CREATE flow, before
 * the base record (and thus its relation link) exists. We already know which
 * related record the user picked, so we fetch that record directly and project
 * its `relatedFieldKey`. The fetch re-applies the related entity's view / own /
 * hidden-status / field-hidden boundary server-side (GET /records/:id), so the
 * value shown here matches what the saved row will resolve via related-values.
 */
function LookupCreatePreview({
  linkedRecordId,
  relatedFieldKey,
  fallbackField,
  userNames,
  projectionFieldKey,
  onProjectedValueChange,
}: {
  linkedRecordId: number;
  relatedFieldKey: string;
  fallbackField: Field;
  userNames: Map<number, string>;
  /** Formula-only field key for a create-row projection; never a linked id. */
  projectionFieldKey?: string;
  onProjectedValueChange?: (update: { fieldKey: string; value?: unknown } | { fieldKey: string; clear: true }) => void;
}): React.ReactNode {
  const t = useT();
  const ml = useML();
  const { data: record } = useGetRecord(linkedRecordId, {
    query: {
      enabled: linkedRecordId > 0 && relatedFieldKey !== "",
      queryKey: getGetRecordQueryKey(linkedRecordId),
    },
  });
  const { data: projected } = useQuery({
    queryKey: ["create-preview-projection", record?.entityId, linkedRecordId],
    enabled: record != null,
    queryFn: () => getEntityRelatedValues(record!.entityId, { recordIds: [linkedRecordId] }),
  });
  // Read schema only to format an already permission-filtered record value.
  // Do not infer a user field from a numeric value (ordinary numbers are valid).
  const { data: sourceFields = [] } = useListEntityFields(record?.entityId ?? 0, {
    query: { enabled: record != null, queryKey: getListEntityFieldsQueryKey(record?.entityId ?? 0) },
  });
  const projection = projected?.values.find(v => v.fieldKey === relatedFieldKey);
  const projectionMeta = projected?.columns.find(c => c.fieldKey === relatedFieldKey);
  const sourceField = sourceFields.find(f => f.fieldKey === relatedFieldKey);
  const value = projection ? projection.value : record
    ? ((record.valuesJson ?? {}) as Record<string, unknown>)[relatedFieldKey]
    : undefined;
  // A create row has no related-values endpoint result yet. Report only the
  // already permission-filtered GET-record projection to its formula scope.
  // Cleanup prevents a prior lookup selection from surviving a relink, config
  // change, or unmount. This runs in an effect, never during render.
  useEffect(() => {
    if (!projectionFieldKey || !onProjectedValueChange) return;
    onProjectedValueChange({ fieldKey: projectionFieldKey, value });
    return () => onProjectedValueChange({ fieldKey: projectionFieldKey, clear: true });
  }, [linkedRecordId, relatedFieldKey, projectionFieldKey, onProjectedValueChange, value]);
  if (!record) return <span className="text-slate-300 text-xs">—</span>;
  // A new record has no column projection metadata yet. Use the source schema
  // for direct scalars and permission-filtered terminal metadata for chained
  // lookups. Schema supplies formatting only, never values or authorization.
  if (!projection && !sourceField) return <span className="text-slate-300 text-xs">—</span>;
  const relField = isFileValue(value)
    ? ({ ...fallbackField, fieldType: "file" } as Field)
    : projectionMeta?.relatedFieldType
      ? { ...fallbackField, fieldType: projectionMeta.relatedFieldType as Field["fieldType"], optionsJson: projectionMeta.optionsJson ?? [] }
      : sourceField ?? fallbackField;
  return renderCellValue(relField, value, t, userNames, undefined, ml);
}

/**
 * Write-through lookup onto a file / multi-file field of the linked record:
 * the documents are managed right here and every change is saved immediately
 * into the LINKED record (e.g. shared project documents from a quote card).
 * The server's records write path stays the boundary (entity update, field
 * access, upload sources, version CAS); a rejected write reloads the source.
 */
function LinkedFilesLookupEditor({
  linkedRecordId,
  relatedFieldKey,
  disabled,
  fallback,
  onSaved,
  compact = false,
}: {
  linkedRecordId: number;
  relatedFieldKey: string;
  disabled: boolean;
  fallback: React.ReactNode;
  onSaved?: () => void;
  /** Table cell: no explanatory hint under the control. */
  compact?: boolean;
}): React.ReactNode {
  const t = useT();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { canRecord, fieldAccess } = useAuth();
  const recordKey = getGetRecordQueryKey(linkedRecordId);
  const { data: record, refetch } = useGetRecord(linkedRecordId, {
    query: { enabled: linkedRecordId > 0, queryKey: recordKey },
  });
  const { data: sourceFields = [] } = useListEntityFields(record?.entityId ?? 0, {
    query: { enabled: record != null, queryKey: getListEntityFieldsQueryKey(record?.entityId ?? 0) },
  });
  const update = useUpdateRecord();
  const [saving, setSaving] = useState(false);
  const sourceField = sourceFields.find(f => f.fieldKey === relatedFieldKey) as Field | undefined;
  if (!record || !sourceField) return fallback;
  if (!isFilesField(sourceField) && sourceField.fieldType !== "file") return fallback;
  const writable = !disabled && sourceField.isActive !== false && canRecord(record.entityId, "update")
    && fieldAccess(sourceField, record.entityId) === "edit";
  if (!writable) return fallback;
  const values = (record.valuesJson ?? {}) as Record<string, unknown>;
  const save = async (next: CellValue) => {
    setSaving(true);
    try {
      const saved = await update.mutateAsync({
        id: record.id,
        data: { valuesJson: { [relatedFieldKey]: next }, expectedVersion: record.version },
      });
      queryClient.setQueryData(recordKey, saved);
      onSaved?.();
    } catch (e) {
      const status = (e as { status?: number } | null)?.status;
      toast({
        variant: "destructive",
        title: status === 409
          ? t("collaboration.conflict", "Данные изменились на сервере")
          : t("records.linkedFilesSaveError", "Не удалось сохранить файлы в связанной записи"),
        description: status === 409 ? t("records.linkedFilesReloaded", "Файлы перезагружены, повторите изменение.") : undefined,
      });
      await refetch();
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-1" data-testid={`linked-files-${relatedFieldKey}`}>
      <FieldInput
        field={sourceField}
        value={values[relatedFieldKey] as CellValue | undefined}
        onChange={v => { void save(v); }}
        disabled={saving}
        allFields={sourceFields as Field[]}
        rowValues={values as FormState}
        entityId={record.entityId}
      />
      {compact ? null : <p className="text-xs text-slate-500">
        {t("records.linkedFilesSavedToSource", "Изменения сразу сохраняются в связанной записи и видны во всех её документах")}
      </p>}
    </div>
  );
}

/**
 * Auth-gated preview of a file fetched as a blob (image inline, pdf in an
 * iframe). `load` fetches a blob object URL (server object or proxied Drive
 * file); the loaded URL is revoked on cleanup.
 */
function BlobPreview({
  load,
  loadKey,
  contentType,
  name,
}: {
  load: () => Promise<string>;
  loadKey: string;
  contentType?: string;
  name: string;
}) {
  const t = useT();
  const kind = contentTypeKind(contentType, name);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (kind === "other") return;
    let active = true;
    let made: string | null = null;
    setUrl(null);
    setError(false);
    load()
      .then((u) => {
        if (active) {
          made = u;
          setUrl(u);
        } else {
          URL.revokeObjectURL(u);
        }
      })
      .catch(() => active && setError(true));
    return () => {
      active = false;
      if (made) URL.revokeObjectURL(made);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey, kind]);

  if (kind === "other") {
    return (
      <div className="flex items-center gap-2 py-3 text-sm text-slate-600">
        <FileQuestion className="h-4 w-4 shrink-0 text-slate-400" />
        <span className="truncate">{name}</span>
      </div>
    );
  }
  if (error) {
    return <div className="py-3 text-sm text-red-500">{t("records.filePreviewError", "Не удалось загрузить предпросмотр")}</div>;
  }
  if (!url) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
      </div>
    );
  }
  if (kind === "image") {
    return <img src={url} alt={name} className="max-h-64 w-full rounded object-contain" />;
  }
  return <iframe src={`${url}#toolbar=0&navpanes=0&view=FitH`} title={name} className="h-80 w-full rounded border-0" />;
}

/**
 * Hover preview for a managed Google Drive file. Loads Google's fast thumbnail
 * first (a small rendered image, even for PDFs); if the file has no thumbnail,
 * falls back to the full-content proxy preview (image inline / pdf iframe).
 */
function GDrivePreview({ fileId, contentType, name }: { fileId: string; contentType?: string; name: string }) {
  const kind = contentTypeKind(contentType, name);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);

  useEffect(() => {
    if (kind === "other") return;
    let active = true;
    let made: string | null = null;
    setThumbUrl(null);
    setThumbFailed(false);
    fetchGDriveThumbnailBlobUrl(fileId)
      .then((u) => {
        if (active) {
          made = u;
          setThumbUrl(u);
        } else {
          URL.revokeObjectURL(u);
        }
      })
      .catch(() => active && setThumbFailed(true));
    return () => {
      active = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [fileId, kind]);

  if (kind === "other" || thumbFailed) {
    return (
      <BlobPreview
        load={() => fetchGDriveBlobUrl(fileId)}
        loadKey={`gdrive-full:${fileId}`}
        contentType={contentType}
        name={name}
      />
    );
  }
  if (!thumbUrl) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
      </div>
    );
  }
  return (
    <img
      src={thumbUrl}
      alt={name}
      className="max-h-64 w-full rounded object-contain"
      onError={() => {
        URL.revokeObjectURL(thumbUrl);
        setThumbUrl(null);
        setThumbFailed(true);
      }}
    />
  );
}

type PreviewSide = "top" | "bottom";

/**
 * Keep a tall file preview out of the sticky table header. Near the first
 * visible rows there is not enough unobstructed room above the trigger, even
 * when the viewport itself is tall enough, because Radix does not treat sticky
 * headers as collision boundaries.
 */
function previewSideForTrigger(trigger: HTMLElement): PreviewSide {
  const triggerRect = trigger.getBoundingClientRect();
  const table = trigger.closest("table");
  const header = table?.querySelector<HTMLElement>(".erp-main-header");
  const headerBottom = header?.getBoundingClientRect().bottom ?? 8;
  const estimatedPreviewHeight = 350;
  return triggerRect.top - headerBottom >= estimatedPreviewHeight ? "top" : "bottom";
}

/** A filled file cell, rendered per source (server / Google Drive / link). */
function FileCell({ value }: { value: FileValue }) {
  const t = useT();
  const [previewSide, setPreviewSide] = useState<PreviewSide>("top");
  if (isLinkFile(value)) {
    return <UrlPreviewCell url={value.url} label={value.name && value.name.trim() ? value.name : value.url} />;
  }

  const isGDrive = isGDriveFile(value);
  const open = () =>
    isGDrive ? openGDriveInNewTab(value.fileId) : openObjectInNewTab(value.path);
  const driveLink = isGDrive ? value.webViewLink : undefined;

  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <HoverCard openDelay={200}>
        <HoverCardTrigger asChild>
          <button
            type="button"
            onPointerEnter={(e) => setPreviewSide(previewSideForTrigger(e.currentTarget))}
            onClick={(e) => {
              e.stopPropagation();
              void open();
            }}
            className="inline-flex max-w-full items-center gap-1.5 text-blue-600 hover:underline"
          >
            {isGDrive ? (
              <Cloud className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : (
              <FileText className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">{value.name}</span>
          </button>
        </HoverCardTrigger>
        <HoverCardContent
          side={previewSide}
          align="start"
          sideOffset={2}
          className="w-80 p-2"
          onClick={(e) => e.stopPropagation()}
        >
          {isGDrive && (
            <div className="mb-1.5 inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
              <Cloud className="h-3 w-3" />
              Google Drive
            </div>
          )}
          {isGDrive ? (
            <GDrivePreview fileId={value.fileId} contentType={value.contentType} name={value.name} />
          ) : (
            <BlobPreview
              load={() => fetchObjectBlobUrl(value.path)}
              loadKey={`server:${value.path}`}
              contentType={value.contentType}
              name={value.name}
            />
          )}
        </HoverCardContent>
      </HoverCard>
      {driveLink && (
        <a
          href={driveLink}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 text-slate-400 hover:text-emerald-600"
          title={t("records.openInDrive", "Открыть в Google Drive")}
        >
          <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </span>
  );
}

/** A url cell: a link, plus a hover preview when it points to an image, pdf, or Google Drive file. */
function UrlPreviewCell({ url, label }: { url: string; label?: string }) {
  const t = useT();
  const preview = detectUrlPreview(url);
  const [previewSide, setPreviewSide] = useState<PreviewSide>("top");
  const link = (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="text-blue-600 hover:underline"
      onClick={(e) => e.stopPropagation()}
    >
      {label ?? url}
    </a>
  );
  if (preview.kind === null) return link;
  return (
    <HoverCard openDelay={200}>
      <HoverCardTrigger asChild>
        <span
          className="inline-block max-w-full truncate align-bottom"
          onPointerEnter={(e) => setPreviewSide(previewSideForTrigger(e.currentTarget))}
        >
          {link}
        </span>
      </HoverCardTrigger>
      <HoverCardContent
        side={previewSide}
        align="start"
        sideOffset={2}
        className="relative w-80 p-2"
        onClick={(e) => e.stopPropagation()}
      >
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="absolute right-3 top-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-md bg-slate-900/80 text-white shadow hover:bg-slate-900"
          title={t("records.openFile", "Открыть файл")}
          aria-label={t("records.openFile", "Открыть файл")}
          onClick={(e) => e.stopPropagation()}
        >
          <ExternalLink className="h-4 w-4" />
        </a>
        {preview.kind === "image" ? (
          <img src={preview.src} alt={url} className="max-h-64 w-full rounded object-contain" />
        ) : (
          <iframe
            src={preview.kind === "pdf" ? `${preview.src}#toolbar=0&navpanes=0&view=FitH` : preview.src}
            title={url}
            className="h-80 w-full rounded border-0"
          />
        )}
      </HoverCardContent>
    </HoverCard>
  );
}

/**
 * Collaboration decoration for a table cell.
 *
 * This deliberately stays free of Radix roots/contexts and React state. There
 * can be thousands of these wrappers in a wide table, while normally only one
 * or two have collaboration state. Keeping the cell content in the first,
 * unconditional child also means adding/removing presence decoration never
 * replaces an inline editor's DOM subtree (and therefore never loses its draft
 * or selection).
 */
function InlineSavingIndicator({ label }: { label: string }) {
  return (
    <span
      data-testid="inline-saving"
      role="status"
      aria-label={label}
      className="absolute top-0 end-0 z-10 pointer-events-none text-blue-600"
    >
      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function CellCollabDecoration({
  recordId,
  fieldKey,
  tooltipId,
  isConflict,
  editorNames,
  editorColor,
  conflictLabel,
  editingLabel,
}: {
  recordId: number;
  fieldKey: string;
  tooltipId: string;
  isConflict: boolean;
  editorNames: string;
  editorColor?: string;
  conflictLabel: string;
  editingLabel: string;
}) {
  const outlineColor = isConflict ? "#f59e0b" : (editorColor ?? "#3b82f6");
  // The anchor is the table cell that owns this outline. The callback ref is
  // attached before the sibling tooltip's layout effect runs.
  const anchorRef = useRef<HTMLElement | null>(null);
  const attachAnchor = useCallback((node: HTMLDivElement | null) => {
    anchorRef.current = node?.parentElement ?? null;
  }, []);

  return (
    <>
      <div
        ref={attachAnchor}
        data-testid="cell-collab-outline"
        data-record-id={recordId}
        data-field-key={fieldKey}
        data-state={isConflict ? "conflict" : "editing"}
        className="absolute inset-y-[6px] inset-x-[8px] pointer-events-none rounded-[4px] border-[2px] z-10"
        style={{ borderColor: outlineColor }}
      />
      <CellCollabTooltip
        anchorRef={anchorRef}
        id={tooltipId}
        isConflict={isConflict}
        editorNames={editorNames}
        editorColor={editorColor}
        conflictLabel={conflictLabel}
        editingLabel={editingLabel}
      />
    </>
  );
}

const EMPTY_CELL_EDITORS: CollaborationPresence[] = [];

function collaborationCellKey(recordId: number, fieldKey: string): string {
  return `${recordId}\u0000${fieldKey}`;
}

// A dependent-filter dropdown for one opt-in field. Options are fetched lazily on open
// (so the list reflects the records matching the OTHER active filters) and picked as an `in` set.
function FieldFilterPopover({
  field,
  selected,
  onChange,
  getOptions,
  ml,
  t,
  userNames,
  effectiveType,
  triggerClassName,
}: {
  field: Field;
  selected: string[];
  onChange: (values: string[]) => void;
  getOptions: (fieldKey: string) => Promise<string[]>;
  ml: (v: unknown) => string;
  t: (key: string, def: string) => string;
  userNames: Map<number, string>;
  // For relation/lookup fields the filter values are the LINKED record's
  // projected field, so labels must resolve by that field's render type
  // (e.g. a projected `user` field stores ids → show names), not the
  // relation/lookup type itself.
  effectiveType?: Field["fieldType"];
  triggerClassName?: string;
}) {
  const ft = effectiveType ?? field.fieldType;
  const labelFor = (v: string): string => {
    const linkedLabel = linkedFilterValueLabel(v);
    if (linkedLabel != null) return linkedLabel;
    if (ft === "user") return userNames.get(Number(v)) ?? `#${v}`;
    if (ft === "boolean") return v === "true" ? t("common.yes", "Да") : t("common.no", "Нет");
    if (ft === "select") return getOptionLabel(field.optionsJson, v, ml);
    return v;
  };

  return (
    <ValueChecklistPicker
      fieldKey={field.fieldKey}
      selected={selected}
      onChange={onChange}
      getOptions={getOptions}
      labelFor={labelFor}
      identityFor={linkedFilterValueIdentity}
      // Server-side search matches the RAW stored value, so it only helps when
      // the label IS the value (text/number/date/…). user/select/boolean render
      // labels that differ from the stored value — those search client-side.
      serverSearch={ft !== "user" && ft !== "select" && ft !== "boolean"}
      t={t}
      trigger={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={`h-9 gap-1.5 text-sm ${triggerClassName ?? ""} ${selected.length > 0 ? "border-blue-400 text-blue-700" : ""}`}
        >
          <span className="truncate">{ml(field.nameJson)}</span>
          {selected.length > 0 && (
            <Badge variant="secondary" className="ml-0.5 px-1.5">{selected.length}</Badge>
          )}
          <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0 sm:ml-0 ml-auto" />
        </Button>
      }
    />
  );
}

/** Inclusive day-string range stored per date field: { from, to } as "yyyy-MM-dd". */
export interface DateRangeFilter {
  from: string;
  to: string;
}

const DAY_FMT = "yyyy-MM-dd";

/**
 * Normalize a raw runtime custom-filter input value into the shape the server
 * apply-engine expects, or `undefined` when the input is still unfilled (the
 * server then skips the whole filter). Date ranges are converted to the same
 * half-open [from, day-AFTER-to) convention used by the date field filters, so a
 * period picked as e.g. 01–31 matches rows on the 31st.
 */
function normalizeCustomFilterInputValue(
  input: { type: string },
  raw: unknown,
): unknown {
  if (raw === undefined || raw === null) return undefined;
  switch (input.type) {
    case "text":
    case "select":
    case "date":
    case "datetime": {
      const s = typeof raw === "string" ? raw.trim() : String(raw);
      return s === "" ? undefined : s;
    }
    case "number": {
      if (raw === "") return undefined;
      const n = typeof raw === "number" ? raw : Number(raw);
      return Number.isFinite(n) ? n : undefined;
    }
    case "boolean":
      return typeof raw === "boolean" ? raw : undefined;
    case "dateRange": {
      const r = raw as Partial<DateRangeFilter> | undefined;
      if (!r || !r.from || !r.to) return undefined;
      return { from: r.from, to: formatDate(addDays(parseISO(r.to), 1), DAY_FMT) };
    }
    case "numberRange": {
      const r = raw as { from?: unknown; to?: unknown } | undefined;
      if (!r) return undefined;
      const numOrUndef = (x: unknown): number | undefined => {
        if (x === "" || x == null) return undefined;
        const n = Number(x);
        return Number.isFinite(n) ? n : undefined;
      };
      const from = numOrUndef(r.from);
      const to = numOrUndef(r.to);
      if (from === undefined && to === undefined) return undefined;
      return { from, to };
    }
    default:
      return undefined;
  }
}

/**
 * Range calendar + quick presets for a custom-filter runtime `dateRange` input.
 * Mirrors {@link DateFilterPopover}'s calendar UX (Сегодня / 7 дней / … / Этот
 * год / Максимум), but is embedded INLINE inside the chip's popover (the chip is
 * already a popover) and is field-agnostic: it just reads/writes a raw
 * `{ from, to }` in `yyyy-MM-dd`. The server-side +1-day half-open conversion is
 * applied later by {@link normalizeCustomFilterInputValue}.
 */
function CustomFilterDateRangeInput({
  label,
  value,
  onChange,
  t,
}: {
  label: string;
  value: DateRangeFilter | undefined;
  onChange: (value: DateRangeFilter | undefined) => void;
  t: (key: string, def: string) => string;
}) {
  const [draft, setDraft] = useState<DateRange | undefined>(
    value?.from && value?.to ? { from: parseISO(value.from), to: parseISO(value.to) } : undefined,
  );

  const commit = (from: Date, to: Date) => {
    setDraft({ from, to });
    onChange({ from: formatDate(from, DAY_FMT), to: formatDate(to, DAY_FMT) });
  };
  const clear = () => {
    setDraft(undefined);
    onChange(undefined);
  };
  const onSelect = (range: DateRange | undefined) => {
    setDraft(range);
    if (range?.from && range?.to) {
      onChange({ from: formatDate(range.from, DAY_FMT), to: formatDate(range.to, DAY_FMT) });
    }
  };

  const presets: { label: string; run: () => void }[] = (() => {
    const today = new Date();
    return [
      { label: t("records.dateFilterToday", "Сегодня"), run: () => commit(today, today) },
      { label: t("records.dateFilter7days", "7 дней"), run: () => commit(subDays(today, 6), today) },
      { label: t("records.dateFilter30days", "30 дней"), run: () => commit(subDays(today, 29), today) },
      { label: t("records.dateFilterThisMonth", "Этот месяц"), run: () => commit(startOfMonth(today), endOfMonth(today)) },
      {
        label: t("records.dateFilterLastMonth", "Прошлый месяц"),
        run: () => {
          const prev = subMonths(today, 1);
          commit(startOfMonth(prev), endOfMonth(prev));
        },
      },
      { label: t("records.dateFilterThisYear", "Этот год"), run: () => commit(startOfYear(today), endOfYear(today)) },
      { label: t("records.dateFilterMax", "Максимум"), run: clear },
    ];
  })();

  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-slate-500">{label}</Label>
      <div className="flex flex-col sm:flex-row rounded-md border border-slate-200">
        <div className="flex flex-col gap-1 border-b border-slate-100 p-2 sm:border-b-0 sm:border-r">
          {presets.map((p) => (
            <Button
              key={p.label}
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 justify-start text-sm font-normal"
              onClick={p.run}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <Calendar
          mode="range"
          numberOfMonths={1}
          defaultMonth={draft?.from}
          selected={draft}
          onSelect={onSelect}
        />
      </div>
    </div>
  );
}

/**
 * ONE filter-bar chip for a per-entity CUSTOM filter. A filter WITHOUT declared
 * inputs is a plain on/off toggle button; a filter WITH inputs opens a popover
 * that prompts for each runtime value (the flagship «Работы за период» picks a
 * date range once and the server feeds it to several date conditions).
 */
function CustomFilterChip({
  def,
  inputs,
  active,
  onToggle,
  onSetInput,
  onClear,
  ml,
  t,
}: {
  def: CustomFilter;
  /** Raw (pre-normalization) runtime input values, keyed by inputId. */
  inputs: Record<string, unknown>;
  /** For a no-input filter: whether the chip is toggled on. */
  active: boolean;
  onToggle: () => void;
  onSetInput: (inputId: string, value: unknown) => void;
  onClear: () => void;
  ml: (val: MultilingualText | string | undefined | null) => string;
  t: (key: string, def: string) => string;
}) {
  const declared = (def.inputsJson ?? []) as CustomFilterInput[];
  const name = ml(def.nameJson as MultilingualText) || t("cf.untitled", "Фильтр");

  // No-input filter → simple toggle chip.
  if (declared.length === 0) {
    return (
      <Button
        type="button"
        variant={active ? "default" : "outline"}
        size="sm"
        onClick={onToggle}
        className="w-full justify-start sm:w-auto sm:justify-center gap-1.5"
      >
        <Filter className="w-3.5 h-3.5" />
        {name}
      </Button>
    );
  }

  // Input filter → is at least one input filled (chip "active")?
  const isFilled = declared.some((inp) => {
    const v = inputs[inp.id];
    if (v === undefined || v === null || v === "") return false;
    if (typeof v === "object" && !Array.isArray(v)) {
      return Object.values(v as Record<string, unknown>).some((x) => x !== undefined && x !== null && x !== "");
    }
    return true;
  });

  const renderInput = (inp: CustomFilterInput) => {
    const raw = inputs[inp.id];
    const label = ml(inp.labelJson as MultilingualText) || name;
    switch (inp.type) {
      case "dateRange": {
        const r = raw as Partial<DateRangeFilter> | undefined;
        const current = r?.from && r?.to ? { from: r.from, to: r.to } : undefined;
        return (
          <CustomFilterDateRangeInput
            key={inp.id}
            label={label}
            value={current}
            onChange={(v) => onSetInput(inp.id, v)}
            t={t}
          />
        );
      }
      case "numberRange": {
        const r = (raw as { from?: unknown; to?: unknown } | undefined) ?? {};
        return (
          <div key={inp.id} className="space-y-1.5">
            <Label className="text-xs text-slate-500">{label}</Label>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                value={(r.from as string | number | undefined) ?? ""}
                onChange={(e) => onSetInput(inp.id, { ...r, from: e.target.value })}
                className="h-8"
              />
              <span className="text-slate-400 text-sm">—</span>
              <Input
                type="number"
                value={(r.to as string | number | undefined) ?? ""}
                onChange={(e) => onSetInput(inp.id, { ...r, to: e.target.value })}
                className="h-8"
              />
            </div>
          </div>
        );
      }
      case "boolean":
        return (
          <label key={inp.id} className="flex items-center gap-2 cursor-pointer">
            <Checkbox
              checked={raw === true}
              onCheckedChange={(c) => onSetInput(inp.id, c === true ? true : "")}
            />
            <span className="text-sm">{label}</span>
          </label>
        );
      default: {
        // text / number / date / datetime / select → single input.
        const inputType =
          inp.type === "number"
            ? "number"
            : inp.type === "date"
              ? "date"
              : inp.type === "datetime"
                ? "datetime-local"
                : "text";
        return (
          <div key={inp.id} className="space-y-1.5">
            <Label className="text-xs text-slate-500">{label}</Label>
            <Input
              type={inputType}
              value={(raw as string | number | undefined) ?? ""}
              onChange={(e) => onSetInput(inp.id, e.target.value)}
              className="h-8"
            />
          </div>
        );
      }
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={isFilled ? "default" : "outline"}
          size="sm"
          className="w-full justify-start sm:w-auto sm:justify-center gap-1.5"
        >
          <Filter className="w-3.5 h-3.5" />
          {name}
          {isFilled && (
            <span
              role="button"
              tabIndex={0}
              aria-label={t("cf.clear", "Очистить")}
              className="ml-0.5 rounded-sm hover:bg-black/10 p-0.5"
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.stopPropagation();
                  onClear();
                }
              }}
            >
              <X className="w-3 h-3" />
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-72 max-w-[95vw] space-y-3">
        {declared.map(renderInput)}
        <div className="flex justify-end">
          <Button type="button" variant="ghost" size="sm" onClick={onClear} disabled={!isFilled}>
            {t("cf.clear", "Очистить")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Filter popover for date/datetime fields: a range calendar plus quick presets. */
function DateFilterPopover({
  field,
  value,
  onChange,
  ml,
  t,
  triggerClassName,
  getAvailableDays,
}: {
  field: Field;
  value: DateRangeFilter | undefined;
  onChange: (value: DateRangeFilter | undefined) => void;
  ml: (v: unknown) => string;
  t: (key: string, def: string) => string;
  triggerClassName?: string;
  /**
   * Returns the distinct stored values of THIS date field among records matching the OTHER
   * active filters (the field self-excludes its own pick). Used to highlight, in the calendar,
   * the days that actually have records so the user never picks an empty day. Must be a STABLE
   * reference (e.g. a useCallback) — the popover refetches whenever it changes while open.
   */
  getAvailableDays?: (fieldKey: string) => Promise<string[]>;
}) {
  const [open, setOpen] = useState(false);
  // Local in-progress range so the user can build a range across two calendar clicks before it
  // commits to the parent (and triggers a query). Synced from the committed value on open.
  const [draft, setDraft] = useState<DateRange | undefined>(undefined);
  // Days (at local midnight) that have at least one record under the other active filters.
  const [availableDays, setAvailableDays] = useState<Date[]>([]);

  useEffect(() => {
    if (open) {
      setDraft(value ? { from: parseISO(value.from), to: parseISO(value.to) } : undefined);
    }
  }, [open, value]);

  // When the popover opens (or the other filters change while it's open), fetch the days that
  // have records and bucket them to local-day granularity for calendar highlighting.
  useEffect(() => {
    if (!open || !getAvailableDays) return;
    let cancelled = false;
    getAvailableDays(field.fieldKey)
      .then((vals) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const days: Date[] = [];
        for (const v of vals) {
          if (!v) continue;
          const parsed = parseISO(v);
          if (Number.isNaN(parsed.getTime())) continue;
          const key = formatDate(parsed, DAY_FMT);
          if (seen.has(key)) continue;
          seen.add(key);
          days.push(parseISO(key));
        }
        setAvailableDays(days);
      })
      .catch(() => {
        if (!cancelled) setAvailableDays([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, field.fieldKey, getAvailableDays]);

  const commit = (from: Date, to: Date) => {
    setDraft({ from, to });
    onChange({ from: formatDate(from, DAY_FMT), to: formatDate(to, DAY_FMT) });
  };

  const clear = () => {
    setDraft(undefined);
    onChange(undefined);
  };

  const onSelect = (range: DateRange | undefined) => {
    setDraft(range);
    // Only commit (and run the query) once both ends are picked — clicking the same day twice
    // yields from===to (a single-day filter).
    if (range?.from && range?.to) {
      onChange({ from: formatDate(range.from, DAY_FMT), to: formatDate(range.to, DAY_FMT) });
    }
  };

  const presets: { label: string; run: () => void }[] = (() => {
    const today = new Date();
    return [
      { label: t("records.dateFilterToday", "Сегодня"), run: () => commit(today, today) },
      { label: t("records.dateFilter7days", "7 дней"), run: () => commit(subDays(today, 6), today) },
      { label: t("records.dateFilter30days", "30 дней"), run: () => commit(subDays(today, 29), today) },
      { label: t("records.dateFilterThisMonth", "Этот месяц"), run: () => commit(startOfMonth(today), endOfMonth(today)) },
      {
        label: t("records.dateFilterLastMonth", "Прошлый месяц"),
        run: () => {
          const prev = subMonths(today, 1);
          commit(startOfMonth(prev), endOfMonth(prev));
        },
      },
      { label: t("records.dateFilterThisYear", "Этот год"), run: () => commit(startOfYear(today), endOfYear(today)) },
      { label: t("records.dateFilterMax", "Максимум"), run: clear },
    ];
  })();

  const buttonLabel = (() => {
    if (!value) return null;
    const from = formatDate(parseISO(value.from), "dd.MM.yyyy");
    if (value.from === value.to) return from;
    return `${from} – ${formatDate(parseISO(value.to), "dd.MM.yyyy")}`;
  })();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={`h-9 gap-1.5 text-sm ${triggerClassName ?? ""} ${value ? "border-blue-400 text-blue-700" : ""}`}
        >
          <CalendarIcon className="w-3.5 h-3.5 opacity-70 shrink-0" />
          <span className="truncate">{ml(field.nameJson)}</span>
          {buttonLabel && (
            <Badge variant="secondary" className="ml-0.5 px-1.5 font-normal">{buttonLabel}</Badge>
          )}
          <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0 sm:ml-0 ml-auto" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <div className="flex flex-col sm:flex-row">
          <div className="flex flex-col gap-1 border-b border-slate-100 p-2 sm:border-b-0 sm:border-r">
            {presets.map((p) => (
              <Button
                key={p.label}
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 justify-start text-sm font-normal"
                onClick={p.run}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <Calendar
            mode="range"
            numberOfMonths={1}
            defaultMonth={draft?.from}
            selected={draft}
            onSelect={onSelect}
            modifiers={{ hasRecords: availableDays }}
            modifiersClassNames={{
              hasRecords:
                "relative after:absolute after:bottom-1 after:left-1/2 after:-translate-x-1/2 after:h-1 after:w-1 after:rounded-full after:bg-blue-500 after:content-['']",
            }}
          />
        </div>
        {getAvailableDays && availableDays.length > 0 && (
          <div className="flex items-center gap-1.5 border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-blue-500" />
            {t("records.dateHasRecords", "Есть записи")}
          </div>
        )}
        {value && (
          <div className="border-t border-slate-100 p-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 w-full text-xs text-slate-500"
              onClick={clear}
            >
              {t("records.filterClearField", "Очистить")}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Apply per-mirror-page display-only label overrides to a field list. When an
 * override for a field's `fieldKey` carries any non-empty localized value, the
 * field's `nameJson` is REPLACED by the override object (so `ml()` falls back
 * ru→en→he WITHIN the override and never leaks the source name in any language).
 * Fields with no/empty override are returned untouched. No-op when `overrides`
 * is undefined (regular non-mirror pages).
 */
function applyFieldLabelOverrides(
  fields: Field[],
  overrides: Record<string, Field["nameJson"]> | undefined,
): Field[] {
  if (!overrides) return fields;
  return fields.map((f) => {
    const ov = overrides[f.fieldKey];
    if (ov && (ov.ru?.trim() || ov.en?.trim() || ov.he?.trim())) {
      return { ...f, nameJson: ov };
    }
    return f;
  });
}

export function EntityRecords({
  entityId,
  visibleFieldKeys,
  pageId,
  isMirror = false,
  fieldLabelOverrides,
  mirrorColumnOrder,
  columnGroups,
  mirrorPinned,
  defaultQuickFilter,
  pageDefaultSorts,
  pageDefaultPageSize,
  groupByFieldKey,
  groupDefaultExpanded,
  filtersCollapsedDefault,
  pageHideStatusColumn,
  pageDisableCreate,
  pageTextDirection,
  pageStatusScope,
}: {
  entityId: number;
  pageStatusScope?: { statusIds: number[]; includeNoStatus: boolean; allowAllChanges: boolean } | null;
  /**
   * Display-level projection (used by mirror pages): when provided, only these
   * field keys are shown in the table and record dialog. This is purely cosmetic
   * — real per-field/per-row security is still enforced server-side by RBAC on
   * this entity. Null/empty means "all visible fields".
   */
  visibleFieldKeys?: string[];
  /**
   * Page id. When set, this records table is rendered inside a page (regular or
   * mirror) and may carry page-local fields and related columns: extra columns
   * whose definitions live on the page (not on the source entity). Adding a
   * column via "+ Поле страницы" in setup mode here creates a page field.
   */
  pageId?: number;
  /**
   * Whether this is a true mirror page (showing another entity's live records).
   * Mirror pages suppress entity-column management (the columns belong to the
   * source entity); regular entity pages keep it. Decoupled from {@link pageId}
   * so a regular entity page can still own page fields and related columns.
   */
  isMirror?: boolean;
  /**
   * Per-mirror-page display-only label overrides, keyed by source-entity
   * `fieldKey`. When an override yields a non-empty localized string it REPLACES
   * the field's displayed name everywhere on this view (table header, filter bar,
   * sort/view config, record form). This is cosmetic only — it does NOT hide the
   * field or change any security boundary (real hiding stays via field-permission
   * "hidden" RBAC on the source entity). Only supplied on mirror pages, where
   * entity-column setup is suppressed, so the raw source field is never edited
   * through the (replaced) label.
   */
  fieldLabelOverrides?: Record<string, Field["nameJson"]>;
  /**
   * Per-mirror-page UNIFIED column order across entity + page-local columns.
   * Ordered tokens: `e:<fieldKey>` (source-entity field) or `p:<fieldKey>`
   * (page-local field). When present (mirror pages only) it drives the column
   * order, letting page-local columns be interleaved between entity columns and
   * the whole order differ from the source entity's field sortOrder. Empty/absent
   * ⇒ default order (entity columns by sortOrder, then page columns). Columns not
   * listed fall back to the default order, appended after the listed ones.
   * Display-only — never a security boundary.
   */
  mirrorColumnOrder?: string[];
  /**
   * Per-page column-group OVERRIDE map: token (`e:<fieldKey>` / `p:<fieldKey>`)
   * → groupId. A value of `0` forces "no group" (suppresses the inherited base
   * group); an absent token inherits the column's base group (which lives on the
   * field — `entity_fields.columnGroupId` / `page_fields.columnGroupId`). Sourced
   * from `page.columnGroupsJson` and supplied on EVERY page (mirror and normal).
   * On a normal page this map is normally empty (assignments are written to the
   * field base); on a mirror page it carries per-column overrides so the source
   * entity's base group is never mutated from a mirror. Display-only.
   */
  columnGroups?: Record<string, number>;
  /**
   * Per-mirror-page PIN (sticky column) OVERRIDE map for ENTITY columns, keyed by
   * the unified token `e:<fieldKey>` → boolean. When a token is present it
   * overrides the source field's base `isPinned` for this mirror page only
   * (pin/unpin independently of the entity page); absent ⇒ inherit the field's
   * base. Sourced from `page.mirrorPinnedJson`. Page-local columns are never
   * stored here — their own `page_fields.isPinned` is already per-page editable.
   * Display-only.
   */
  mirrorPinned?: Record<string, boolean>;
  /**
   * Per-page SOFT default quick-filter (from `page.defaultQuickFilterJson`).
   * Seeds the user-adjustable filter bar (field dropdowns + status quick-filter)
   * when the page opens. Unlike a view's/entity's hard filter it can be changed
   * or cleared by the viewer, and it can NEVER reveal rows the view hides (it
   * AND-combines on top of the hard base filters). Authored from setup mode
   * (gated by the "pages" admin cap). Stored per-page, so a normal page and a
   * mirror page onto the same entity keep independent defaults.
   */
  defaultQuickFilter?: {
    fieldFilters?: Record<string, string[]>;
    statusIds?: number[];
    pageFieldFilters?: Record<string, string[]>;
    excludeFieldFilters?: Record<string, string[]>;
    excludeEmptyFieldKeys?: string[];
    excludeStatusIds?: number[];
    excludePageFieldFilters?: Record<string, string[]>;
    excludeEmptyPageFieldKeys?: string[];
  } | null;
  /**
   * Per-page default sort (from `page.defaultSortJson`). When non-empty it
   * overrides the entity/view default sort for THIS page's table (display-only).
   * The viewer's own header-click sort always wins over it.
   */
  pageDefaultSorts?: SortSpec[] | null;
  /**
   * Per-page rows-per-page override (from `page.defaultPageSize`). When set it
   * wins over the view's pageSize and the entity default. Display-only.
   */
  pageDefaultPageSize?: number | null;
  /**
   * Mirror-page grouping (from `page.groupByFieldKey`): when set, records are
   * visually grouped within the normal record page with independent local
   * expand/collapse toggles. The query always loads page rows and membership. The
   * groups themselves are computed server-side over the FULL filtered set with
   * the same raw-values invariant as numericTotals; per-row/field security still
   * applies to the expanded rows. Display falls back to the flat table when the
   * server does not return groups (e.g. the group field became hidden for this
   * viewer).
   */
  groupByFieldKey?: string;
  /**
   * Default accordion state for a grouped page (from `page.groupDefaultExpanded`):
   * true = start with all groups expanded, false = all collapsed. Seeds the
   * `expandAll` state; the viewer can still toggle it manually.
   */
  groupDefaultExpanded?: boolean;
  /**
   * Default collapsed state of the quick-filter bar (from
   * `page.filtersCollapsedDefault`): true = start collapsed. The viewer's own
   * toggle is remembered per page in localStorage and wins over this default.
   */
  filtersCollapsedDefault?: boolean;
  /**
   * Per-page display-only hide of the Status column (from
   * `page.hideStatusColumn`): hides the column for EVERYONE, including
   * admins/superAdmin. Never a security boundary — the server still returns
   * statuses; this only removes the column from this page's table.
   */
  pageHideStatusColumn?: boolean;
  /**
   * Per-page create ban (`page.disableCreate`): hides every add-record entry
   * point on this page for everyone. Mirrored by a hard server check on create.
   */
  pageDisableCreate?: boolean;
  pageTextDirection?: DataDirection | null;
}) {
  const ml = useML();
  const t = useT();
  const { lang } = useLang();
  // Hebrew renders the whole table right-to-left, which flips the geometry of
  // column resizing: the handle's logical "end" edge is on the LEFT, and a
  // rightward pointer move must SHRINK (not grow) the column.
  const isRtl = lang === "he";
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { canRecord, canAdmin, fieldAccess, user } = useAuth();
  const userRoleIds = useMemo<number[]>(() =>
    user?.roleIds && user.roleIds.length > 0
      ? user.roleIds
      : user?.roleId != null
        ? [user.roleId]
        : [], [user?.roleIds, user?.roleId]);

  // On a mirror page, record permissions and field access are resolved against
  // the mirror page's override (key `mirror:<pageId>`); on a regular entity page
  // there is no override so this stays undefined and entity rights apply. The
  // same id is sent in every record write/query payload so the server applies
  // the matching boundary.
  const permPageId = isMirror ? pageId : undefined;

  const canView = canRecord(entityId, "view", permPageId);
  const canCreate = canRecord(entityId, "create", permPageId) && !pageDisableCreate;
  const canUpdate = canRecord(entityId, "update", permPageId);
  const canDelete = canRecord(entityId, "delete", permPageId);
  // Field/column management (setup mode) is gated exactly like the fields builder.
  const canConfigureColumns = canAdmin("entities");
  // Mirror pages let a "pages" admin rename a field's DISPLAYED label for this
  // page only (display-only override, NOT a security boundary — real hiding stays
  // via field "hidden" RBAC). Saving writes page.mirrorFieldLabelsJson via the
  // page update endpoint, which itself requires the "pages" cap server-side.
  const canEditMirrorLabels = isMirror && pageId != null && canAdmin("pages");
  const updateMirrorLabelsMutation = useUpdatePage({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListPagesQueryKey() });
        toast({ title: t("records.mirrorColSaved", "Настройки колонки обновлены") });
      },
      onError: () =>
        toast({
          title: t("records.mirrorLabelSaveError", "Не удалось сохранить настройки колонки"),
          variant: "destructive",
        }),
    },
  });
  // Save a mirror-page ENTITY column's per-page settings in ONE request: the
  // display-only label override (page.mirrorFieldLabelsJson) AND the pin/sticky
  // override (page.mirrorPinnedJson, token `e:<fieldKey>`). Each map drops the
  // field's key when the chosen value equals the source-field base (empty label /
  // base isPinned) so the column re-inherits from the shared source field.
  const saveMirrorColumnSettings = (
    field: Field,
    value: { ru?: string; en?: string; he?: string },
    pinned: boolean,
  ) => {
    if (pageId == null) return;
    const fieldKey = field.fieldKey;
    const ru = value.ru?.trim() || undefined;
    const en = value.en?.trim() || undefined;
    const he = value.he?.trim() || undefined;
    const labels: Record<string, { ru?: string; en?: string; he?: string }> = {
      ...(fieldLabelOverrides ?? {}),
    };
    if (ru || en || he) labels[fieldKey] = { ru, en, he };
    else delete labels[fieldKey];
    const token = `e:${fieldKey}`;
    const pins: Record<string, boolean> = { ...(mirrorPinned ?? {}) };
    if (pinned === Boolean(field.isPinned)) delete pins[token];
    else pins[token] = pinned;
    updateMirrorLabelsMutation.mutate({
      id: pageId,
      data: {
        mirrorFieldLabelsJson: (Object.keys(labels).length > 0 ? labels : null) as
          | Record<string, Field["nameJson"]>
          | null,
        mirrorPinnedJson: Object.keys(pins).length > 0 ? pins : null,
      },
    });
    setMirrorLabelField(null);
  };

  // Mirror pages let a "pages" admin reorder columns (both source-entity and
  // page-local and status) into ONE unified order, independent of the source entity's field
  // sortOrder. Saved as page.mirrorColumnOrderJson (ordered tokens) via the page
  // update endpoint (which requires the "pages" cap server-side). On a regular
  // entity page this stays false and the existing per-group sortOrder reorder
  // (reorderFields / reorderPageFields) applies instead.
  const canReorderMirrorColumns = isMirror && pageId != null && canAdmin("pages");
  const updateMirrorOrderMutation = useUpdatePage({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListPagesQueryKey() });
      },
      onError: () =>
        toast({
          title: t("records.mirrorOrderSaveError", "Не удалось сохранить порядок колонок"),
          variant: "destructive",
        }),
    },
  });
  const saveMirrorColumnOrder = (tokens: string[]) => {
    if (pageId == null) return;
    updateMirrorOrderMutation.mutate({
      id: pageId,
      data: { mirrorColumnOrderJson: tokens.length > 0 ? tokens : null },
    });
  };

  // ── Column groups (metadata-driven header decoration) ──────────────────────
  // Global, entity-independent group definitions (name + color + display mode).
  // A column's EFFECTIVE group is resolved per token: the page's override map
  // (`columnGroups` prop, from page.columnGroupsJson) wins when present (0 ⇒
  // force "no group"), otherwise the base group on the field is inherited. The
  // base lives on the field so it shows everywhere (incl. mirror) without per-
  // page config; the override lets a mirror page re-skin a column without
  // mutating the shared source-entity field.
  const { data: columnGroupDefs = [] } = useListColumnGroups();
  const columnGroupById = useMemo(() => {
    const m = new Map<number, ColumnGroup>();
    for (const g of columnGroupDefs) m.set(g.id, g);
    return m;
  }, [columnGroupDefs]);
  const resolveColumnGroup = (token: string, baseGroupId: number | null | undefined): ColumnGroup | null => {
    const override = columnGroups?.[token];
    let effectiveId: number | null;
    if (override !== undefined) {
      effectiveId = override === 0 ? null : override;
    } else {
      effectiveId = baseGroupId ?? null;
    }
    if (effectiveId == null) return null;
    return columnGroupById.get(effectiveId) ?? null;
  };
  // Setup-mode group assignment. On a NORMAL page the assignment is written to
  // the column's field base (entity field → updateField, page-local field →
  // updatePageField). On a MIRROR page it is written as a per-column override in
  // page.columnGroupsJson (0 ⇒ force no group) so the shared source field stays
  // untouched. A `null` target clears: base ⇒ columnGroupId null; override ⇒
  // remove the token entirely (fall back to inheriting the base).
  const updateFieldGroupMutation = useUpdateField({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListEntityFieldsQueryKey(entityId) });
        toast({ title: t("colGroups.assigned", "Группа колонки обновлена") });
      },
      onError: () => toast({ title: t("colGroups.assignError", "Не удалось обновить группу колонки"), variant: "destructive" }),
    },
  });
  const updatePageFieldGroupMutation = useUpdatePageField({
    mutation: {
      onSuccess: () => {
        if (pageId != null) queryClient.invalidateQueries({ queryKey: getListPageFieldsQueryKey(pageId) });
        toast({ title: t("colGroups.assigned", "Группа колонки обновлена") });
      },
      onError: () => toast({ title: t("colGroups.assignError", "Не удалось обновить группу колонки"), variant: "destructive" }),
    },
  });
  const updatePageGroupsMutation = useUpdatePage({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListPagesQueryKey() });
        toast({ title: t("colGroups.assigned", "Группа колонки обновлена") });
      },
      onError: () => toast({ title: t("colGroups.assignError", "Не удалось обновить группу колонки"), variant: "destructive" }),
    },
  });
  // target: a groupId, `null` (= "no group": clears the base on a normal page,
  // forces 0 on a mirror), or `"inherit"` (mirror only — drops the override so
  // the field's base group shows through again).
  const assignColumnGroup = (col: UnifiedCol, target: number | null | "inherit") => {
    if (isMirror) {
      // Mirror page → per-column override in page.columnGroupsJson.
      if (pageId == null) return;
      const next: Record<string, number> = { ...(columnGroups ?? {}) };
      if (target === "inherit") {
        delete next[col.token];
      } else if (target === null) {
        // Force "no group" so the inherited base is hidden on this page only.
        next[col.token] = 0;
      } else {
        next[col.token] = target;
      }
      updatePageGroupsMutation.mutate({
        id: pageId,
        data: { columnGroupsJson: Object.keys(next).length > 0 ? next : null },
      });
    } else if (col.kind === "entity") {
      updateFieldGroupMutation.mutate({
        id: col.field.id,
        data: { columnGroupId: target === "inherit" ? null : target },
      });
    } else if (col.kind === "page") {
      updatePageFieldGroupMutation.mutate({
        id: col.field.id,
        data: { columnGroupId: target === "inherit" ? null : target },
      });
    }
  };
  const canAssignGroup = (col: UnifiedCol): boolean =>
    col.kind !== "status" &&
    (isMirror ? canAdmin("pages") : col.kind === "entity" ? canConfigureColumns : canAdmin("pages"));

  const {
    data: rawAllFields = EMPTY_FIELDS,
    isLoading: fieldsLoading,
    isError: fieldsError,
    error: fieldsLoadError,
    refetch: refetchFields,
  } = useListEntityFields(entityId);
  // On a mirror page, apply display-only per-field label overrides at the source
  // so every downstream consumer (table header, filter bar, sort/view config,
  // record form, dependent pickers) shows the renamed label automatically. No-op
  // on regular pages (no overrides supplied). The raw source field is never
  // mutated server-side; this only rewrites the displayed `nameJson`.
  const allFields = useMemo(
    () => applyFieldLabelOverrides(rawAllFields, fieldLabelOverrides),
    [rawAllFields, fieldLabelOverrides],
  );
  const { data: statuses = EMPTY_STATUSES } = useListEntityStatuses(entityId);
  const { data: transitions = EMPTY_TRANSITIONS } = useListEntityTransitions(entityId);
  const {
    data: mainViews = [],
    isLoading: mainViewsLoading,
    isError: mainViewsError,
    error: mainViewsLoadError,
    refetch: refetchMainViews,
  } = useListMainEntityViews(entityId, { query: { enabled: !isMirror, queryKey: getListMainEntityViewsQueryKey(entityId) } });
  const {
    data: pageViews = [],
    isLoading: pageViewsLoading,
    isError: pageViewsError,
    error: pageViewsLoadError,
    refetch: refetchPageViews,
  } = useListPageViews(pageId ?? 0, { query: { enabled: isMirror && !!pageId, queryKey: getListPageViewsQueryKey(pageId ?? 0) } });
  const views = isMirror ? pageViews : mainViews;
  const viewsLoading = isMirror ? pageViewsLoading : mainViewsLoading;
  const viewsError = isMirror ? pageViewsError : mainViewsError;
  const viewsLoadError = isMirror ? pageViewsLoadError : mainViewsLoadError;
  const refetchViews = isMirror ? refetchPageViews : refetchMainViews;
  const {
    data: entity,
    isLoading: entityLoading,
    isError: entityError,
    error: entityLoadError,
    refetch: refetchEntity,
  } = useGetEntity(entityId);
  const statusManualEditable = canManuallyEditStatus(entity, user?.id);
  const statusColumnName = ml(entity?.statusNameJson) || t("records.status", "Статус");
  const collabPageId = pageId ?? entity?.pageId;
  const collab = useCollaboration(collabPageId, () => {
    void queryClient.invalidateQueries({ queryKey: getListPagesQueryKey() });
  });
  const otherCollabSessions = useMemo(
    () => {
      const others = collab.users.filter((u) => u.userId !== user?.id);
      return others.length > 0 ? others : EMPTY_CELL_EDITORS;
    },
    [collab.users, user?.id],
  );
  const activeCollabUsers = useMemo(
    () => {
      const byUser = new Map<number, (typeof otherCollabSessions)[number]>();
      for (const presence of otherCollabSessions) {
        const current = byUser.get(presence.userId);
        if (!current || (!current.editing && presence.editing)) {
          byUser.set(presence.userId, presence);
        }
      }
      return [...byUser.values()];
    },
    [otherCollabSessions],
  );
  const visibleCollabUsers = activeCollabUsers.slice(0, activeCollabUsers.length > 4 ? 3 : 4);
  const extraCollabUsers = Math.max(0, activeCollabUsers.length - visibleCollabUsers.length);

  const cellEditorsByKey = useMemo(() => {
    const cells = new Map<string, Map<number, CollaborationPresence>>();
    for (const presence of otherCollabSessions) {
      if (!presence.editing) continue;
      const key = collaborationCellKey(presence.editing.recordId, presence.editing.fieldKey);
      let byUser = cells.get(key);
      if (!byUser) {
        byUser = new Map();
        cells.set(key, byUser);
      }
      byUser.set(presence.userId, presence);
    }
    return new Map([...cells].map(([key, byUser]) => [key, [...byUser.values()]]));
  }, [otherCollabSessions]);
  const getCellEditors = useCallback(
    (recordId: number, fieldKey: string) =>
      cellEditorsByKey.get(collaborationCellKey(recordId, fieldKey)) ?? EMPTY_CELL_EDITORS,
    [cellEditorsByKey],
  );

  const [realtimeTick, setRealtimeTick] = useState(0);
  const [collabReconnectRefreshes, setCollabReconnectRefreshes] = useState(0);
  const [conflictCell, setConflictCell] = useState<{ recordId: number; fieldKey: string } | null>(null);

  // Global records-table display style (cosmetic): plain | striped | striped_bold.
  const { data: appSettings } = useGetSettings();
  const cellDirection = useCallback(
    (field: Pick<Field | PageField, "textDirection">) => resolveDataDirection(field.textDirection, pageTextDirection, appSettings?.textDirection, lang),
    [pageTextDirection, appSettings?.textDirection, lang],
  );
  const formulaOptions = useMemo<FormulaEvaluationOptions>(
    () => ({
      timeZone: appSettings?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE,
      workingDays: appSettings?.workingDays ?? DEFAULT_WORKING_DAYS,
    }),
    [appSettings?.timeZone, appSettings?.workingDays],
  );
  const tableStyle = appSettings?.tableStyle ?? "plain";
  const stripedRows = tableStyle === "striped" || tableStyle === "striped_bold";
  const boldHeader = tableStyle === "striped_bold";
  // Optional admin-chosen custom colours; null falls back to the Tailwind classes.
  const stripeColor = appSettings?.tableStripeColor ?? null;
  const headerColor = appSettings?.tableHeaderColor ?? null;
  // Optional custom colour for the table divider/grid lines. Set as a CSS var on
  // the table so the global `td/th` separator rule (index.css) picks it up;
  // null leaves the built-in light border.
  const borderColor = appSettings?.tableBorderColor ?? null;
  // Concrete header background used for sticky (pinned) header cells, which need
  // an opaque colour and cannot rely on the row's Tailwind class. Custom colour
  // wins; otherwise mirror the bold/plain header default.
  const headerBg = headerColor ?? (boldHeader ? "#e2e8f0" : "#f8fafc");
  const {
    data: userOptions = EMPTY_USER_OPTIONS,
    isPending: userOptionsPending,
    isError: userOptionsError,
    refetch: refetchUserOptions,
  } = useListUserOptions({ includeServiceAccounts: true });
  // Roles are only needed to label per-field permission overrides in setup mode.
  const { data: rolesList = [] } = useListRoles({
    query: { enabled: canConfigureColumns, queryKey: getListRolesQueryKey() },
  });

  const userNames = useMemo(
    () => new Map(userOptions.map((u: UserOption) => [u.id, u.name])),
    [userOptions],
  );

  const roleNameById = useMemo(
    () => new Map(rolesList.map((r: Role) => [String(r.id), ml(r.nameJson) || `#${r.id}`])),
    [rolesList, ml],
  );
  const fieldAccessLabel = (a: FieldAccess) =>
    a === "edit"
      ? t("fields.access.edit", "Редактирование")
      : a === "view"
        ? t("fields.access.view", "Просмотр")
        : t("fields.access.hidden", "Скрыто");
  // Explicit per-role overrides set on a field (anything other than the default
  // "inherit from the role's record perms"). Empty ⇒ the column uses defaults.
  const fieldRoleOverrides = (f: Field) =>
    Object.entries((f.permissionsJson ?? {}) as Record<string, FieldAccess>).map(
      ([roleId, access]) => ({
        roleId,
        name: roleNameById.get(roleId) ?? `#${roleId}`,
        access,
        label: fieldAccessLabel(access),
      }),
    );

  // Page fields: extra columns that live on a page rather than on the source
  // entity. Available on any page (regular or mirror), loaded only when this
  // table is rendered inside a page (pageId set).
  const hasPage = pageId != null;
  const {
    data: allPageFields = EMPTY_PAGE_FIELDS,
    isLoading: pageFieldsLoading,
    isError: pageFieldsError,
    error: pageFieldsLoadError,
    refetch: refetchPageFields,
  } = useListPageFields(pageId ?? 0, {
    query: { enabled: hasPage, queryKey: getListPageFieldsQueryKey(pageId ?? 0) },
  });
  const queryPageValuesMutation = useQueryPageRecordValues();
  const runPageValuesQuery = queryPageValuesMutation.mutateAsync;
  const [pageRecordValues, setPageRecordValues] = useState<PageRecordValue[]>([]);
  const pageValuesRequestIdRef = useRef(0);
  // The key includes the field/permission schema as well as the visible rows.
  // A matching key may be displayed while its replacement request is pending;
  // a different key must be blanked before paint so values cannot cross scopes.
  const pageValuesSnapshotKeyRef = useRef<string | null>(null);
  // The last acknowledged inline page-value patch wins over an in-flight
  // projection response for the same snapshot. This is one bounded descriptor,
  // not a per-row queue.
  const acknowledgedPageValuesRef = useRef<{
    snapshotKey: string | null;
    recordId: number;
    valuesJson: Record<string, unknown>;
    version: number;
    fieldVersions?: Record<string, number>;
  } | null>(null);
  // Projection reads are launched from the records response, before that response
  // mounts the wide table. These refs de-duplicate the follow-up effects for the
  // same exact row/config generation without turning a newer scope into a cache.
  const pageValuesStartedRequestRef = useRef<string | null>(null);
  const [pageValuesHydration, setPageValuesHydration] = useState<PageValuesHydrationState>(
    idlePageValuesHydration,
  );
  const [pageValuesRetryTick, setPageValuesRetryTick] = useState(0);
  const pageFields = useMemo(
    () =>
      [...allPageFields]
        .filter((f: PageField) => f.isActive)
        .sort((a: PageField, b: PageField) => a.sortOrder - b.sortOrder),
    [allPageFields],
  );
  const pageRefSourcePageIds = useMemo(
    () =>
      [
        ...new Set(
          pageFields
            .filter((pf: PageField) => pf.fieldType === "page_ref")
            .map((pf: PageField) => pf.pageRefConfigJson?.sourcePageId)
            .filter((id): id is number => typeof id === "number"),
        ),
      ],
    [pageFields],
  );

  // Formula (`function`) fields can reference OTHER formula fields by key. Their
  // value is never stored, so we describe every formula field here and wrap each
  // record's values in `buildFormulaScope` (below) so a `{other_formula}` ref
  // resolves lazily (with cycle protection) instead of coming back empty. Uses
  // ALL fields (entity + page-local), not just displayed ones, so a formula may
  // reference a formula column that is hidden or not shown in the table.
  const formulaFieldDefs = useMemo<FormulaFieldDef[]>(
    () => {
      const entityFormulaDefs = allFields
        .filter((f: Field) => f.fieldType === "function")
        .map((f: Field) => ({
          key: f.fieldKey,
          expression: f.formulaConfigJson?.expression ?? "",
          decimals: f.formulaConfigJson?.decimals ?? null,
        }));
      const pageFormulaDefs = pageFields
        .filter((pf: PageField) => pf.fieldType === "function")
        .map((pf: PageField) => ({
          key: pf.fieldKey,
          expression: pf.formulaConfigJson?.expression ?? "",
          decimals: pf.formulaConfigJson?.decimals ?? null,
        }));
      return [
        ...entityFormulaDefs,
        ...pageFormulaDefs,
        ...entityFormulaDefs.map((formula) => ({ ...formula, key: `entity:${entityId}.${formula.key}` })),
        ...(pageId == null
          ? []
          : pageFormulaDefs.map((formula) => ({ ...formula, key: `page:${pageId}.${formula.key}` }))),
      ];
    },
    [allFields, pageFields, entityId, pageId],
  );
  const pageValuesByRecord = useMemo(() => {
    const m = new Map<
      number,
      {
        values: Record<string, unknown>;
        version?: number;
        fieldVersions: Record<string, number>;
      }
    >();
    for (const row of pageRecordValues) {
      m.set(row.recordId, {
        values: (row.valuesJson ?? {}) as Record<string, unknown>,
        version: row.version,
        fieldVersions: row.fieldVersions ?? {},
      });
    }
    return m;
  }, [pageRecordValues]);
  // buckets/totals) to re-run. Declared here (above the page-values mutation)
  // so the page-local edit path can trigger a group-header refresh too.
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => { setRefreshTick(x => x + 1); }, [pageStatusScope]);
  // Inline editors guard against duplicate blur/Enter submits. A version
  // conflict releases that one-shot guard without remounting the editor, so its
  // local draft remains intact and can be retried against the refreshed version.
  const [inlineCommitResetKey, setInlineCommitResetKey] = useState(0);
  // Automations are dispatched asynchronously after a record/page-value write
  // responds. An immediate refetch can race them and return the pre-automation
  // value. Revalidate both storage channels after short bounded delays so an
  // automation may update either an entity field or a page-local field.
  const automationRefreshTimersRef = useRef<number[]>([]);
  useEffect(
    () => () => {
      for (const timerId of automationRefreshTimersRef.current) window.clearTimeout(timerId);
      automationRefreshTimersRef.current = [];
    },
    [entityId, pageId],
  );
  const refreshAutomationResults = () => {
    queryClient.invalidateQueries({ queryKey: [`/api/entities/${entityId}/records`] });
    if (pageId != null) {
      queryClient.invalidateQueries({ queryKey: [`/api/pages/${pageId}/record-values`] });
    }
    for (const sourcePageId of pageRefSourcePageIds) {
      queryClient.invalidateQueries({ queryKey: [`/api/pages/${sourcePageId}/record-values`] });
    }
    setRefreshTick((x) => x + 1);
  };
  const scheduleAutomationRefresh = () => {
    // When realtime is healthy, automation writes arrive through SSE. Keep the
    // legacy delayed refresh only as a disconnect fallback to avoid redundant
    // full-table queries after every local edit.
    if (collab.connected) return;
    // Keep each write's refresh pair independent. A second rapid edit must not
    // cancel the first edit's chance to observe its own automation result.
    for (const delay of [400, 1_200]) {
      const timerId = window.setTimeout(() => {
        automationRefreshTimersRef.current = automationRefreshTimersRef.current.filter((id) => id !== timerId);
        refreshAutomationResults();
      }, delay);
      automationRefreshTimersRef.current.push(timerId);
    }
  };
  const setPageValuesMutation = useSetPageRecordValues({
    // Inline callbacks use mutateAsync with a captured descriptor, so a
    // remount/navigation cannot route another request's error into this scope.
  });

  // Storable page-local fields (function/relation/lookup are derived, never stored)
  // and, among them, the required ones. Required page fields must not be left
  // empty; because page values are filled one cell at a time, editing a single
  // cell on a record whose other required page fields are still empty is handled
  // by a dialog (below) that forces all required fields to be filled at once.
  const storablePageFields = useMemo(
    () =>
      pageFields.filter(
        (pf: PageField) =>
          pf.fieldType !== "function" &&
          pf.fieldType !== "relation" &&
          pf.fieldType !== "lookup" &&
          // page_ref writes through to ANOTHER page and is never stored in this
          // page's own map, so it is not a direct required/default field here.
          pf.fieldType !== "page_ref",
      ),
    [pageFields],
  );
  const requiredPageFields = useMemo(
    () => storablePageFields.filter((pf: PageField) => pf.isRequired),
    [storablePageFields],
  );
  const isPageValueEmpty = (v: unknown) => v === "" || v === undefined || v === null || (Array.isArray(v) && v.length === 0);
  // When set, the "fill all required page fields" dialog is open for this record,
  // seeded with the record's current page values (including the edit that opened it).
  const [pageRequiredDialog, setPageRequiredDialog] = useState<{
    recordId: number;
    form: FormState;
    expectedVersion: number;
  } | null>(null);
  // Relation page-fields surface one field of a single linked record. Their
  // values are NOT stored on the page (unlike page-local fields) — they are
  // resolved live from the linked record via a dedicated endpoint that re-applies
  // the related entity's field/row boundary plus this page's per-field role perms.
  const hasRelationFields = pageFields.some(
    (pf: PageField) => pf.fieldType === "relation" || pf.fieldType === "lookup",
  );
  const [relatedColumns, setRelatedColumns] = useState<PageRelatedColumn[]>([]);
  const [relatedByRecord, setRelatedByRecord] = useState<Map<number, Map<string, PageRelatedValue>>>(
    new Map(),
  );
  const pageRelatedSnapshotKeyRef = useRef<string | null>(null);
  const [pageRelatedHydrationKey, setPageRelatedHydrationKey] = useState<string | null>(null);
  const [pageRelatedLoadingKey, setPageRelatedLoadingKey] = useState<string | null>(null);
  const [pageRelatedHydrationErrorKey, setPageRelatedHydrationErrorKey] = useState<string | null>(null);
  const pageRelatedRequestIdRef = useRef(0);
  const pageRelatedStartedRequestRef = useRef<string | null>(null);
  const relatedColMeta = useMemo(() => {
    const m = new Map<string, PageRelatedColumn>();
    for (const c of relatedColumns) m.set(c.fieldKey, c);
    return m;
  }, [relatedColumns]);
  const relatedValuesMutation = useGetPageRelatedValues();
  const fetchRelatedValues = relatedValuesMutation.mutateAsync;

  // Entity-level relation FIELDS mirror the page-field relation mechanism, but the
  // config lives on the entity field (relationConfigJson) and values resolve via
  // the entity-keyed related-values endpoint (the relation field's OWN field perms
  // apply — there is no page-field role-visibility layer here).
  const hasEntityRelationFields = allFields.some(
    (f: Field) => f.fieldType === "relation" || f.fieldType === "lookup",
  );
  const [entityRelatedColumns, setEntityRelatedColumns] = useState<PageRelatedColumn[]>([]);
  const [entityRelatedByRecord, setEntityRelatedByRecord] = useState<
    Map<number, Map<string, PageRelatedValue>>
  >(new Map());
  const entityRelatedSnapshotKeyRef = useRef<string | null>(null);
  const [entityRelatedHydrationKey, setEntityRelatedHydrationKey] = useState<string | null>(null);
  const [entityRelatedLoadingKey, setEntityRelatedLoadingKey] = useState<string | null>(null);
  const [entityRelatedHydrationErrorKey, setEntityRelatedHydrationErrorKey] = useState<string | null>(null);
  const entityRelatedRequestIdRef = useRef(0);
  const entityRelatedStartedRequestRef = useRef<string | null>(null);
  const entityRelatedColMeta = useMemo(() => {
    const m = new Map<string, PageRelatedColumn>();
    for (const c of entityRelatedColumns) m.set(c.fieldKey, c);
    return m;
  }, [entityRelatedColumns]);
  // Sticky cache of a relation/lookup field's PROJECTED type, keyed by fieldKey. The related-values
  // fetch clears `entityRelatedColumns` whenever the current filter yields zero rows (see the fetch
  // effect below), which would otherwise make a lookup-of-date field flip back to the checklist UI
  // once you filter to an empty day/period. We accumulate the type here so the calendar-vs-checklist
  // routing stays stable across empty results. Reset on entity switch (field keys are entity-scoped).
  const [knownRelatedFieldTypes, setKnownRelatedFieldTypes] = useState<Map<string, string>>(
    new Map(),
  );
  useEffect(() => {
    setKnownRelatedFieldTypes(new Map());
  }, [entityId]);
  useEffect(() => {
    if (entityRelatedColumns.length === 0) return;
    setKnownRelatedFieldTypes((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const c of entityRelatedColumns) {
        const rt = c.relatedFieldType;
        if (rt && next.get(c.fieldKey) !== rt) {
          next.set(c.fieldKey, rt);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [entityRelatedColumns]);
  const fetchEntityRelatedValues = useGetEntityRelatedValues().mutateAsync;
  const pageValuesSchemaKey = useMemo(
    () =>
      JSON.stringify(
        pageFields.map((field: PageField) => [
          field.id,
          field.fieldKey,
          field.fieldType,
          field.isActive,
          field.pageRefConfigJson,
          field.formulaConfigJson,
          field.permissionsJson,
        ]),
      ),
    [pageFields],
  );
  const relationFieldsKey = useMemo(
    () =>
      JSON.stringify(
        pageFields
          .filter((pf: PageField) => pf.fieldType === "relation" || pf.fieldType === "lookup")
          .map((pf: PageField) => [
            pf.fieldType,
            pf.fieldKey,
            pf.relationConfigJson?.relationId,
            pf.relationConfigJson?.relatedFieldKey,
            pf.relationConfigJson?.relatedPageId,
            pf.relationConfigJson?.selectionMode,
            pf.relationConfigJson?.showStatus,
            pf.relationConfigJson?.allowCreate,
          ]),
      ),
    [pageFields],
  );
  const entityRelationFieldsKey = useMemo(
    () =>
      JSON.stringify(
        allFields
          .filter((f: Field) => f.fieldType === "relation" || f.fieldType === "lookup")
          .map((f: Field) => [
            f.fieldKey,
            f.isActive,
            f.permissionsJson,
            f.relationConfigJson?.relationId,
            f.relationConfigJson?.relatedFieldKey,
            f.relationConfigJson?.selectionMode,
            f.relationConfigJson?.showStatus,
            f.relationConfigJson?.allowCreate,
            f.dependencyConfigJson,
          ]),
      ),
    [allFields],
  );

  // A field-config or permission change changes the meaning of every
  // projection value.  Invalidate the old snapshots in a layout effect so a
  // restricted value cannot be painted for one frame while the new request is
  // starting.  Ordinary refreshes keep their matching snapshot instead.
  useLayoutEffect(() => {
    pageValuesRequestIdRef.current += 1;
    pageRelatedRequestIdRef.current += 1;
    entityRelatedRequestIdRef.current += 1;
    pageValuesSnapshotKeyRef.current = null;
    pageRelatedSnapshotKeyRef.current = null;
    entityRelatedSnapshotKeyRef.current = null;
    pageValuesStartedRequestRef.current = null;
    pageRelatedStartedRequestRef.current = null;
    entityRelatedStartedRequestRef.current = null;
    setPageRecordValues([]);
    setPageValuesHydration(idlePageValuesHydration());
    setRelatedColumns([]);
    setRelatedByRecord(new Map());
    setPageRelatedHydrationKey(null);
    setPageRelatedLoadingKey(null);
    setPageRelatedHydrationErrorKey(null);
    setEntityRelatedColumns([]);
    setEntityRelatedByRecord(new Map());
    setEntityRelatedHydrationKey(null);
    setEntityRelatedLoadingKey(null);
    setEntityRelatedHydrationErrorKey(null);
  }, [entityRelationFieldsKey, pageValuesSchemaKey, relationFieldsKey]);

  // Optional mirror-page projection: restrict to a chosen subset of field keys.
  const mirrorKeySet = useMemo(() =>
    visibleFieldKeys && visibleFieldKeys.length > 0 ? new Set(visibleFieldKeys) : null,
    [visibleFieldKeys],
  );
  const fields = useMemo(() => [...allFields]
    .filter((f: Field) => f.isActive)
    .filter((f: Field) => !mirrorKeySet || mirrorKeySet.has(f.fieldKey))
    .sort((a: Field, b: Field) => a.sortOrder - b.sortOrder), [allFields, mirrorKeySet]);
  // Fields the current user is allowed to see (not hidden by field-level perms).
  // Per-role display-only hide: a field explicitly marked "hidden" for EVERY
  // assigned role disappears for that user everywhere in the UI — including
  // superAdmin and including create/edit forms (user preference, 2026-08).
  // The server boundary is unchanged: for super this remains cosmetic.
  const roleDisplayVisible = useCallback((f: Field) => {
    if (userRoleIds.length === 0) return true;
    return userRoleIds.some((rid) => f.permissionsJson?.[String(rid)] !== "hidden");
  }, [userRoleIds]);
  const visibleFormFields = useMemo(() => fields.filter(
    (f: Field) => fieldAccess(f, entityId, permPageId) !== "hidden" && roleDisplayVisible(f),
  ), [fields, fieldAccess, entityId, permPageId, roleDisplayVisible]);
  // Per-role display-only "view": when EVERY assigned role explicitly limits the
  // field to view/hidden, treat it as read-only in the UI even for superAdmin
  // (same philosophy as the display-only hide; server access for super unchanged).
  const roleDisplayView = useCallback((f: Field) =>
    userRoleIds.length > 0 &&
    userRoleIds.every((rid) => {
      const e = f.permissionsJson?.[String(rid)];
      return e === "view" || e === "hidden";
    }), [userRoleIds]);
  // Effective field access for editability decisions on this page (inline cells,
  // add-row, relation persist) — fieldAccess capped by the display-only view rule.
  const effFieldAccess = useCallback((f: Field) => {
    const a = fieldAccess(f, entityId, permPageId);
    return a === "edit" && roleDisplayView(f) ? "view" : a;
  }, [fieldAccess, entityId, permPageId, roleDisplayView]);
  // Cosmetic mirror of a PAGE-LOCAL field's per-role access: when every assigned
  // role limits the page field to view/hidden, its cells are read-only in the UI.
  // The hard boundary lives on the server (PUT page values rejects the change).
  const pageFieldReadOnly = useCallback((pf: PageField) =>
    userRoleIds.length > 0 &&
    userRoleIds.every((rid) => {
      const e = (pf.permissionsJson as Record<string, string> | null | undefined)?.[String(rid)];
      return e === "view" || e === "hidden";
    }), [userRoleIds]);
  const pageRefAsField = useCallback((pf: PageField): Field => {
    const cfg = pf.pageRefConfigJson;
    return {
      ...pf,
      fieldType: (cfg?.resolvedFieldType ?? "text") as Field["fieldType"],
      optionsJson: cfg?.resolvedOptionsJson ?? [],
      percentConfigJson: cfg?.resolvedPercentConfigJson ?? {},
      permissionsJson: {},
      entityId: 0,
    } as unknown as Field;
  }, []);
  const pageRefEditable = useCallback((pf: PageField) =>
    pf.fieldType === "page_ref" &&
    pf.pageRefConfigJson?.resolvedEditable === true &&
    !pageFieldReadOnly(pf), [pageFieldReadOnly]);
  const pageFieldAsInputField = (pf: PageField): Field =>
    pf.fieldType === "page_ref"
      ? pageRefAsField(pf)
      : ({ ...pf, entityId: 0 } as unknown as Field);
  const bulkEditableFields: BulkEditableField[] = [
    ...fields
      .filter((field: Field) => effFieldAccess(field) === "edit")
      .filter(roleDisplayVisible)
      .filter(supportsBulkFieldValue)
      .map((field: Field) => ({
        token: `entity:${field.fieldKey}`,
        kind: "entity" as const,
        field,
      })),
    ...pageFields
      .map((pageField: PageField) => ({
        pageField,
        field: pageFieldAsInputField(pageField),
      }))
      .filter(({ pageField, field }) =>
        supportsBulkFieldValue(field) &&
        (pageField.fieldType === "page_ref"
          ? pageRefEditable(pageField)
          : !pageFieldReadOnly(pageField)),
      )
      .map(({ pageField, field }) => ({
        token: `page:${pageField.fieldKey}`,
        kind: "page" as const,
        field,
        pageField,
      })),
  ];
  // Map relationId → the relation FIELD key that carries the chosen linked record.
  // A lookup field projects from the SAME relation, so during a CREATE flow (no
  // base record yet) we resolve which linked record id was picked to preview its
  // value before the record is saved.
  // ALL relation field keys per relationId — an entity may surface the SAME
  // relation through several relation fields (different display projections);
  // whichever one the user picked in holds the linked id during a create.
  const relationFieldKeysByRelationId = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const f of fields) {
      const rid = f.relationConfigJson?.relationId;
      if (f.fieldType === "relation" && rid != null) {
        const list = m.get(rid) ?? [];
        list.push(f.fieldKey);
        m.set(rid, list);
      }
    }
    return m;
  }, [fields]);
  // Resolve the linked record id feeding a lookup field from the current form
  // state (inline add-row or create modal). Null when the relation isn't picked.
  const lookupLinkedId = (f: Field, rowValues: FormState): number | null => {
    const rid = f.relationConfigJson?.relationId;
    if (rid == null) return null;
    // record_links are stored per relationId (not per field), so all relation
    // fields of one relation share a single link. If drafts disagree (two
    // pickers hold DIFFERENT ids), the preview is ambiguous — show nothing.
    let id: number | null = null;
    for (const relKey of relationFieldKeysByRelationId.get(rid) ?? []) {
      const v = rowValues[relKey];
      if (typeof v === "number" && v > 0) {
        if (id != null && id !== v) return null;
        id = v;
      }
    }
    return id;
  };
  // Columns shown in the records table. A field is dropped from the table only
  // when EVERY assigned role hides it (most-permissive multi-role union). A role
  // with no explicit per-field entry inherits view/edit (i.e. not hidden), so its
  // presence keeps the column — matching `fieldAccess`'s effective decision. This
  // display-only hide still applies even to superAdmin because it reads the
  // per-role config directly (not `fieldAccess`, which gives super a pass) — the
  // field stays editable in the record dialog and the server bypass is unchanged.
  const tableFields = visibleFormFields;
  // Fields opted-in to filtering (the "участвует в фильтре" flag), restricted to fields the
  // role may see — a hidden field must never surface as a filter.
  const filterableFields = visibleFormFields.filter((f: Field) => f.isFilterable && f.fieldType !== "files");
  // Page-local fields opted into filtering — all value-backed types the server
  // accepts (select/boolean/date get self-contained pickers; text/number/user
  // load distinct existing values via getPageFilterOptions). Also drop any field
  // hidden for every assigned role (same per-role display-only hide as
  // `tableFields`, applied even to admins): the /query endpoint rejects a hidden
  // page-local filter as a hard boundary, so never offer one the server would 400 on.
  const filterablePageFields = useMemo(
    () =>
      pageFields
        .filter(
          (pf: PageField) =>
            pf.isFilterable &&
            (PAGE_LOCAL_FILTERABLE_TYPES.has(pf.fieldType) ||
              // page_ref filters by the SOURCE field's values; the server only
              // accepts it when the resolved source type is filterable (and
              // enrichment already applied the source-side access boundary).
              (pf.fieldType === "page_ref" &&
                PAGE_LOCAL_FILTERABLE_TYPES.has(
                  String((pf.pageRefConfigJson as { resolvedFieldType?: string } | undefined)?.resolvedFieldType ?? ""),
                ))) &&
            !(
              pf.fieldType === "function" &&
              (pf.formulaConfigJson as { groupResult?: { enabled?: unknown } } | null | undefined)?.groupResult?.enabled === true
            ) &&
            (userRoleIds.length === 0 ||
              userRoleIds.some((rid) => pf.permissionsJson?.[String(rid)] !== "hidden")),
        )
        .map((pf: PageField) => {
          if (pf.fieldType !== "page_ref") return pf;
          // Present the filter widget as the SOURCE type (same fieldKey — the
          // server resolves it back to the source page/key).
          const cfg = pf.pageRefConfigJson as
            | { resolvedFieldType?: string; resolvedOptionsJson?: unknown[]; resolvedPercentConfigJson?: Record<string, unknown> }
            | undefined;
          return {
            ...pf,
            fieldType: (cfg?.resolvedFieldType ?? "text") as PageField["fieldType"],
            optionsJson: (cfg?.resolvedOptionsJson ?? []) as PageField["optionsJson"],
            percentConfigJson: (cfg?.resolvedPercentConfigJson ?? {}) as PageField["percentConfigJson"],
          };
        }),
    [pageFields, userRoleIds],
  );
  const statusById = useMemo(() => new Map(statuses.map((s: Status) => [s.id, s])), [statuses]);
  const isSuperAdmin = user?.permissions?.superAdmin === true;

  // Cosmetic mirror of the server's per-role status visibility (entity-level, like
  // row scope). superAdmin sees everything. `hidden` = not offered in picker/quick
  // filter; `hiddenRows` = rows never shown (also drops the quick-filter chip).
  // Badge rendering still uses the full `statuses` list so labels always resolve.
  const toIdSet = (v: unknown): Set<number> =>
    new Set<number>(Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)) : []);
  const statusEntityPerm = isSuperAdmin ? undefined : user?.permissions?.records?.[String(entityId)];
  const hiddenStatusIds = useMemo(() => new Set([
    ...toIdSet(statusEntityPerm?.hiddenStatusIds),
    ...(pageStatusScope && !pageStatusScope.allowAllChanges ? statuses.filter(s => !pageStatusScope.statusIds.includes(s.id)).map(s => s.id) : []),
  ]), [statusEntityPerm?.hiddenStatusIds, pageStatusScope, statuses]);
  const hiddenRowStatusIds = toIdSet(statusEntityPerm?.hiddenRowStatusIds);
  // Cosmetic per-role column hide. Read from the CURRENT context key (mirror
  // override when on a mirror page, else the entity) so it matches canRecord's
  // resolution. superAdmin bypasses (sees every column).
  const ctxRecordPerm = isSuperAdmin
    ? undefined
    : user?.permissions?.records?.[isMirror ? `mirror:${pageId}` : String(entityId)];
  const hideStatusColumn = ctxRecordPerm?.hideStatusColumn === true;
  const hideActionsColumn = ctxRecordPerm?.hideActionsColumn === true;
  const showStatusColumn = statuses.length > 0 && !hideStatusColumn && !pageHideStatusColumn;
  const showActionsColumn = !hideActionsColumn;
  // Drop hidden-picker statuses but always keep `keepId` (a record's current
  // status) so its Select still renders the value it's actually set to.
  const dropHidden = useCallback((list: Status[], keepId?: number | null): Status[] =>
    list.filter((s: Status) => !hiddenStatusIds.has(s.id) || s.id === keepId), [hiddenStatusIds]);
  // Quick-filter chips: a role can neither filter by hidden-picker statuses nor by
  // hidden-row statuses (the latter have no rows to surface anyway). When the
  // status column is hidden entirely (role flag or page-level), the status
  // quick-filter disappears with it — filtering by an invisible column only
  // confuses users (and cosmetically re-surfaces a hidden concept).
  const filterableStatuses =
    hideStatusColumn || pageHideStatusColumn
      ? []
      : statuses.filter((s: Status) => !hiddenStatusIds.has(s.id) && !hiddenRowStatusIds.has(s.id) && (!pageStatusScope || pageStatusScope.statusIds.includes(s.id)));
  // When the entity's default status is hidden from this role's picker, the create
  // form falls back to NO_STATUS. The server only assigns the (hidden) default
  // when statusId is OMITTED — a null value is stored as an explicit no-status —
  // so in that case the create payload must drop statusId entirely.
  const defaultStatusObj = statuses.find((s: Status) => s.isDefault);
  const defaultStatusHidden = defaultStatusObj != null && hiddenStatusIds.has(defaultStatusObj.id);
  const buildCreateData = (
    valuesJson: Record<string, unknown>,
    statusValue: number | null,
    statusWasSelected: boolean,
  ): { valuesJson: Record<string, unknown>; statusId?: number | null; pageId?: number } =>
    !pageStatusScope && (!statusWasSelected || (statusValue === null && defaultStatusHidden))
      ? { valuesJson, pageId: permPageId }
      : { valuesJson, statusId: statusValue, pageId: permPageId };

  const recordDialogRef = useRef<DialogStateHandle<RecordDialogState>>(null);
  const closeRecordDialog = () => recordDialogRef.current?.setState(current => ({
    ...current, dialogOpen: false, dialogRelationEditing: false,
  }));
  const [toDelete, setToDelete] = useState<EntityRecord | null>(null);
  // Bulk actions: selection mode with per-row checkboxes + a mass
  // archive/unarchive/delete over the selected rows.
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState<null | "archive" | "unarchive" | "delete">(null);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkEditFieldToken, setBulkEditFieldToken] = useState("");
  const [bulkEditValue, setBulkEditValue] = useState<CellValue>("");
  const [bulkEditClear, setBulkEditClear] = useState(false);
  // Merge duplicates (superAdmin): pick the surviving record among the selected.
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState<number | null>(null);
  // Click-to-highlight: the row whose top/bottom borders are accented. Any
  // click inside the row (including a cell that opens an inline editor) selects
  // it — handlers don't stop propagation, so editing keeps working. Clicking
  // the same row again clears the highlight.
  const [highlightedRowId, setHighlightedRowId] = useState<number | null>(null);
  const [historyFor, setHistoryFor] = useState<EntityRecord | null>(null);
  const editingVersionRef = useRef<number | undefined>(undefined);
  // A child-row change in the card (e.g. an inline-added related row linked to
  // this record) bumps this record's version without reporting it; re-read it
  // so the next save does not hit a false "changed on the server" conflict.
  const editingVersionSyncRef = useRef<Promise<void> | null>(null);

  // Google-Sheets-style inline editing: which cell is currently being edited.
  const [editingCell, setEditingCell] = useState<{ recordId: number; fieldKey: string | "__status__" } | null>(null);
  const collaborationFieldKey = (fieldKey: string) =>
    fieldKey.startsWith("pf:") ? fieldKey.slice(3) : fieldKey;
  const editingCellRef = useRef(editingCell);
  const activeCellDirtyRef = useRef(false);
  const deferredRemoteRefreshRef = useRef(false);
  type InlinePendingWrite = {
    key: string;
    scopeKey: string;
    requestId: number;
    recordId: number;
    editorEpoch: number;
  };
  // Inline writes are deliberately serialized. Editors may be opened while a
  // write is pending, but a second commit waits for the acknowledged CAS
  // version instead of maintaining an optimistic queue.
  const pendingInlineWriteRef = useRef<InlinePendingWrite | null>(null);
  const inlineEditorEpochRef = useRef(0);
  const [pendingInlineWriteKey, setPendingInlineWriteKey] = useState<string | null>(null);
  const [pendingInlineDraft, setPendingInlineDraft] = useState<CellValue | null>(null);
  // Write-through lookup: the linked record (in the related entity) currently open
  // for full editing from a lookup cell.
  const [writeThroughEdit, setWriteThroughEdit] = useState<{ entityId: number; recordId: number } | null>(null);
  // Inline "add row" draft state (an alternative to the modal create dialog).
  const [addingRow, setAddingRow] = useState(false);
  // Floating "add row" affordance: the inline add-row link lives at the TOP of
  // the table, so once the user scrolls down it disappears. The page can scroll
  // at EITHER level (the table's own overflow container OR the window), so we
  // watch the add-row row's actual visibility with an IntersectionObserver
  // (viewport root covers both cases) and surface a fixed floating button that
  // jumps back up + starts a row.
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const [newRow, setNewRow] = useState<FormState>({});
  const [newPageRow, setNewPageRow] = useState<FormState>({});
  // Create-time lookup projections are formula-only. The draft retains raw
  // relation ids for relation/dependency pickers.
  const [newRowProjectedValues, setNewRowProjectedValues] = useState<
    Map<string, { fieldKey: string; value?: unknown }>
  >(new Map());
  const [newRowStatus, setNewRowStatus] = useState<string>(NO_STATUS);
  const [newRowStatusDirty, setNewRowStatusDirty] = useState(false);
  // Admin-only setup mode: clicking a column header configures it; "+" adds a column.
  const [setupMode, setSetupMode] = useState(false);
  const [statusConfigName, setStatusConfigName] = useState<MultilingualText>({});
  const [statusConfigPolicy, setStatusConfigPolicy] = useState<"allowed" | "disabled_all" | "disabled_users">("allowed");
  const [statusConfigUserIds, setStatusConfigUserIds] = useState<number[]>([]);
  const [statusUsersOpen, setStatusUsersOpen] = useState(false);
  const [columnDialogOpen, setColumnDialogOpen] = useState(false);
  const [columnField, setColumnField] = useState<Field | null>(null);
  // Page-local field config (mirror pages only).
  const [pageColumnDialogOpen, setPageColumnDialogOpen] = useState(false);
  const [pageColumnField, setPageColumnField] = useState<PageField | null>(null);
  // Mirror-page display-only label override editor: in setup mode, clicking a
  // column header on a mirror page opens this dialog to rename just that field's
  // displayed label for this page (writes page.mirrorFieldLabelsJson). Editing
  // never touches the source entity field.
  const [mirrorLabelField, setMirrorLabelField] = useState<Field | null>(null);

  // Leaving an entity resets the transient table-editing UI so it can't leak across entities.
  useEffect(() => {
    setEditingCell(null);
    setAddingRow(false);
    setNewRowProjectedValues(new Map());
    setSetupMode(false);
  }, [entityId]);

  useEffect(() => {
    if (!entity) return;
    setStatusConfigName(entity.statusNameJson ?? {});
    setStatusConfigPolicy(entity.statusManualEditPolicy);
    setStatusConfigUserIds(entity.statusManualEditUserIds ?? []);
  }, [entity]);

  // ── Resizable table columns ──────────────────────────────────────────────
  // Per-column widths are a personal preference saved on the server for the
  // signed-in user (per entity+page), so they follow the user to any browser.
  // The old browser-only key is uploaded once. Columns without a stored width
  // keep their natural auto width.
  const {
    widths: columnWidths,
    setWidths: setColumnWidths,
    persist: persistColumnWidths,
  } = useServerColumnWidths(`records:${entityId}:${pageId ?? 0}`, `erp:colwidths:${entityId}:${pageId ?? 0}`);
  // A fixed width on a cell must also clamp min/max so an auto-layout table
  // actually honours it (the widest unconstrained cell would otherwise win).
  const colWidthStyle = useCallback((key: string): CSSProperties | undefined => {
    // In setup mode the headers carry extra controls (move arrows, sort number,
    // permission badge, config button). Honoring the manually-saved widths there
    // squeezes those controls and makes columns overlap, so we ignore the saved
    // widths and let the table auto-size to fit one line. The saved widths stay
    // in state/localStorage and reapply automatically once setup mode is off.
    if (setupMode) return undefined;
    const w = columnWidths[key];
    return w ? { width: w, minWidth: w, maxWidth: w } : undefined;
  }, [setupMode, columnWidths]);
  // Holds the teardown for an in-flight drag so it can be forcibly run on
  // unmount / entity switch (a drag that never sees pointerup must not leak
  // window listeners or leave body cursor/userSelect stuck).
  const dragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanupRef.current?.(), []);
  const startResize = (key: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    // A previous drag should never still be live, but be defensive.
    dragCleanupRef.current?.();
    const th = (e.currentTarget.closest("th") as HTMLElement | null) ?? null;
    const startW = columnWidths[key] ?? th?.offsetWidth ?? 160;
    const startX = e.clientX;
    let latest: Record<string, number> = columnWidths;
    const onMove = (ev: PointerEvent) => {
      // In RTL the resize handle is on the column's left edge, so a leftward
      // (decreasing clientX) move must grow the column — invert the delta.
      const delta = isRtl ? startX - ev.clientX : ev.clientX - startX;
      const w = Math.max(60, Math.round(startW + delta));
      latest = { ...columnWidths, [key]: w };
      setColumnWidths(latest);
    };
    // Idempotent teardown: removes listeners and restores body styles. Persists
    // only on a real pointerup (persist=true), not on an unmount-forced abort.
    const cleanup = (persist: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("blur", onAbort);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      dragCleanupRef.current = null;
      if (persist) persistColumnWidths(latest);
    };
    const onUp = () => cleanup(true);
    const onAbort = () => cleanup(true);
    dragCleanupRef.current = () => cleanup(false);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    // Fail-safe: if focus leaves the window mid-drag we may never get pointerup.
    window.addEventListener("blur", onAbort);
  };
  // Drag handle pinned to a header cell's right edge. Double-click resets the
  // column back to its natural (auto) width.
  const ResizeHandle = ({ colKey }: { colKey: string }) => (
    <div
      onPointerDown={startResize(colKey)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const next = { ...columnWidths };
        delete next[colKey];
        persistColumnWidths(next);
      }}
      title={t("records.resizeColumn", "Потяните, чтобы изменить ширину (двойной клик — сбросить)")}
      className={`absolute top-0 ${isRtl ? "left-0" : "right-0"} z-10 h-full w-1.5 cursor-col-resize touch-none select-none bg-transparent hover:bg-blue-400/60`}
    />
  );

  // Statuses the user may move the record to, mirroring the server's workflow boundary.
  // Free choice when: creating, no transitions defined, current status is null, or superAdmin.
  // Otherwise: current status + targets of transitions allowed for the user's role.
  const dialogStatusOptions = (editing: EntityRecord | null) => {
    const currentEditStatusId = editing?.statusId ?? null;
    const workflowActive =
      !!editing && transitions.length > 0 && currentEditStatusId != null && !isSuperAdmin;
    const allowedStatusIds: Set<number> | null = workflowActive
      ? new Set<number>([
          currentEditStatusId as number,
          ...transitions
            .filter(
              (t: Transition) =>
                t.fromStatusId === currentEditStatusId &&
                ((t.allowedRoleIds?.length ?? 0) === 0 ||
                  t.allowedRoleIds.some((rid) => userRoleIds.includes(rid))),
            )
            .map((t: Transition) => t.toStatusId),
        ])
      : null;
    const selectableStatuses = dropHidden(
      allowedStatusIds ? statuses.filter((s: Status) => allowedStatusIds.has(s.id)) : statuses,
      currentEditStatusId,
    );
    return { currentEditStatusId, workflowActive, selectableStatuses };
  };

  // View / filter / search / pagination state for the server-side query endpoint.
  const [selectedViewId, setSelectedViewId] = useState<string>(NO_VIEW);

  const [search, setSearch] = useState("");
  // Debounced copy of `search` used by the server query: on a large database a
  // per-keystroke query takes seconds, so firing one request per letter makes
  // the search look frozen. The query fires once, 400ms after typing pauses.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    if (search === debouncedSearch) return;
    // Commit the search AND the page reset together (one React batch → one
    // query): resetting the page on every keystroke would fire an immediate
    // query with the OLD search text whenever the user was past page 1.
    const id = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 400);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, debouncedSearch]);
  const [archived, setArchived] = useState<ArchiveFilter>("active");
  const [statusFilter, setStatusFilter] = useState<number[]>([]);
  const [fieldFilters, setFieldFilters] = useState<Record<string, string[]>>({});
  const [dateFilters, setDateFilters] = useState<Record<string, DateRangeFilter>>({});
  // Per-ENTITY custom filters (managed at /admin/entities/:id/custom-filters,
  // structured like Automations). Each active filter becomes ONE chip on the bar
  // and is sent as a CustomFilterPick on the dedicated `customFilters` channel of
  // the records/pivot/calendar query. Two pieces of client state:
  //   - which filters are toggled on (for filters WITHOUT runtime inputs), and
  //   - the runtime input VALUES the viewer supplies (keyed by filterId→inputId).
  // A filter with declared inputs is "active" once at least one referenced input
  // is filled; a filter without inputs is active when toggled on.
  const [customFilterActive, setCustomFilterActive] = useState<Record<number, boolean>>({});
  const [customFilterInputs, setCustomFilterInputs] = useState<Record<number, Record<string, unknown>>>({});
  // SOFT exclusion default ("показывать всё, КРОМЕ …"): when the page carries an
  // exclusion default, rows matching it are hidden until the viewer flips this on.
  // Reset on entity/page switch so each page's default governs from a clean slate.
  const [showHidden, setShowHidden] = useState(false);
  const [pageFilterSettingsOpen, setPageFilterSettingsOpen] = useState(false);
  /** Single collapsed-by-default container for ALL per-page setup panels in setup mode. */
  const [pageSetupPanelsOpen, setPageSetupPanelsOpen] = useState(false);
  // Setup-mode exclusion editor drafts (admins only). Synced from the page's
  // stored default; saved together with the inclusion filters from the bar.
  const [excludeFieldDraft, setExcludeFieldDraft] = useState<Record<string, string[]>>({});
  const [excludeEmptyFieldDraft, setExcludeEmptyFieldDraft] = useState<string[]>([]);
  const [excludeStatusDraft, setExcludeStatusDraft] = useState<number[]>([]);
  // Same exclusion draft for PAGE-LOCAL select fields (mirror pages). Empty
  // selections are stored separately so they never become a fake select value.
  const [excludePageFieldDraft, setExcludePageFieldDraft] = useState<Record<string, string[]>>({});
  const [excludeEmptyPageFieldDraft, setExcludeEmptyPageFieldDraft] = useState<string[]>([]);
  // Page-local field filters (separate from entity-field filters: their keys live in
  // page_record_values, not the record's own valuesJson, so they ride a dedicated
  // pageLocalFilters channel on the query).
  const [pageFieldFilters, setPageFieldFilters] = useState<Record<string, string[]>>({});
  const [pageDateFilters, setPageDateFilters] = useState<Record<string, DateRangeFilter>>({});
  const [page, setPage] = useState(1);
  // The table body is its own persistent scroll container. React replaces its
  // rows on pagination but reuses the container, so without an explicit reset
  // the next page opens at the previous page's bottom position.
  useLayoutEffect(() => {
    if (tableScrollRef.current) tableScrollRef.current.scrollTop = 0;
  }, [page]);
  const [records, setRecords] = useState<EntityRecord[]>([]);
  const recordsSnapshotRef = useRef<EntityRecord[]>([]);
  recordsSnapshotRef.current = records;
  const [pendingRecordsPublicationId, setPendingRecordsPublicationId] = useState<number | null>(null);
  const pendingRecordsPublicationRef = useRef<{
    requestId: number;
    response: RecordQueryResult;
    sigForFetch: string;
    subscriptionKey: string | null;
    projectionGeneration: string;
    pageValuesKey: string | null;
    pageRelatedKey: string;
    entityRelatedKey: string;
    staged: {
      pageValues?: PageRecordValue[];
      pageRelated?: { columns: PageRelatedColumn[]; values: PageRelatedValue[] };
      entityRelated?: { columns: PageRelatedColumn[]; values: PageRelatedValue[] };
    };
  } | null>(null);
  const [pendingProjectionRevision, setPendingProjectionRevision] = useState(0);
  const stagePendingProjection = useCallback((
    generation: string,
    projection:
      | { pageValues: PageRecordValue[] }
      | { pageRelated: { columns: PageRelatedColumn[]; values: PageRelatedValue[] } }
      | { entityRelated: { columns: PageRelatedColumn[]; values: PageRelatedValue[] } },
  ): boolean => {
    if (pendingInlineWriteRef.current) return false;
    const pending = pendingRecordsPublicationRef.current;
    if (!pending || pending.projectionGeneration !== generation) return false;
    Object.assign(pending.staged, projection);
    setPendingProjectionRevision((revision) => revision + 1);
    return true;
  }, []);
  const abandonPendingProjection = useCallback((
    generation: string,
    failed:
      | "pageValues"
      | "pageRelated"
      | "entityRelated",
  ): boolean => {
    const pending = pendingRecordsPublicationRef.current;
    if (!pending || pending.projectionGeneration !== generation) return false;
    pendingRecordsPublicationRef.current = null;
    setPendingRecordsPublicationId(null);
    setPendingProjectionRevision((revision) => revision + 1);
    // Abort the other replacement reads. Their late successes must not escape
    // the failed bundle and overwrite the retained complete snapshot.
    pageValuesRequestIdRef.current += 1;
    pageRelatedRequestIdRef.current += 1;
    entityRelatedRequestIdRef.current += 1;
    setPageRelatedLoadingKey(null);
    setEntityRelatedLoadingKey(null);
    setPageValuesHydration((state) =>
      state.status === "loading"
        ? { status: "ready", key: state.key, error: null }
        : state,
    );
    if (failed === "pageValues") {
      setPageValuesHydration({
        status: "error",
        key: pending.pageValuesKey!,
        error: t("records.pageValuesLoadError", "Не удалось загрузить значения полей страницы"),
      });
    } else if (failed === "pageRelated") {
      setPageRelatedHydrationErrorKey(pending.pageRelatedKey);
    } else {
      setEntityRelatedHydrationErrorKey(pending.entityRelatedKey);
    }
    return true;
  }, [t]);
  const [total, setTotal] = useState(0);
  const [numericTotals, setNumericTotals] = useState<Record<string, number>>({});
  // Totals are only rendered for the exact query whose response supplied them.
  // Keeping an old total visible during a newer filter/page request is worse
  // than a pending indicator: it looks authoritative while belonging to a
  // different row universe.
  const [totalsResultKey, setTotalsResultKey] = useState<string | null>(null);
  const [recordsLoadError, setRecordsLoadError] = useState<string | null>(null);
  // Changes only when a records response wins the scoped request race. Projection
  // effects use it to reconcile metadata/manual changes, never a merely-started
  // records request that still shows the previous rows.
  const [recordsProjectionGeneration, setRecordsProjectionGeneration] = useState(0);
  const [pageFormulaValues, setPageFormulaValues] = useState<Record<string, Record<string, unknown>>>({});
  const [recordsLoading, setRecordsLoading] = useState(true);
  // Mirror-page grouping: server-computed group buckets + which group is
  // expanded (accordion — at most one). NULL_GROUP_KEY is the client sentinel
  // for the "no value" bucket (server key = null). `null` = the server did NOT
  // return groups (grouping off, or it silently degraded because the group
  // field is hidden/unavailable for this viewer) → render the flat table.
  const [groups, setGroups] = useState<RecordGroup[] | null>(null);
  // Group visibility is purely local. Exceptions invert the default for each
  // group, allowing independent toggles from either open-all or closed-all.
  const [expandAll, setExpandAll] = useState(Boolean(groupDefaultExpanded));
  const [groupExceptions, setGroupExceptions] = useState<Set<string>>(() => new Set());
  const [rowGroupMap, setRowGroupMap] = useState<Record<string, string | null>>({});
  const aggregateTopologyRef = useRef({ groups, rowGroupMap });
  aggregateTopologyRef.current = { groups, rowGroupMap };
  // Rows and membership must belong to the current page/filter query. Local
  // expansion never changes this signature or launches another request.
  const [loadedGroupSig, setLoadedGroupSig] = useState<string | undefined>(undefined);
  // First successful load only: the skeleton replaces the table on the INITIAL
  // fetch; later refetches (inline edit, filter change)
  // keep the previous table on screen so it never blinks out from under the user.
  const [hasLoadedRecords, setHasLoadedRecords] = useState(false);

  // A route can switch between the entity's data page and a mirror page without
  // unmounting this component when both render the same entity. Clear the prior
  // permission-scoped result in a layout effect so rows/related projections from
  // the previous page scope are never painted while the replacement request runs.
  useLayoutEffect(() => {
    // Invalidate unresolved reads before clearing the old scope. Mutation
    // requests cannot be aborted, so their completion handlers compare this
    // token and cannot repopulate values from the previous mirror page.
    pageValuesRequestIdRef.current += 1;
    pageRelatedRequestIdRef.current += 1;
    entityRelatedRequestIdRef.current += 1;
    pageValuesSnapshotKeyRef.current = null;
    pageRelatedSnapshotKeyRef.current = null;
    entityRelatedSnapshotKeyRef.current = null;
    pageValuesStartedRequestRef.current = null;
    pageRelatedStartedRequestRef.current = null;
    entityRelatedStartedRequestRef.current = null;
    pendingRecordsPublicationRef.current = null;
    setPendingRecordsPublicationId(null);
    setRecords([]);
    setEditingCell(null);
    editingCellRef.current = null;
    activeCellDirtyRef.current = false;
    deferredRemoteRefreshRef.current = false;
    setConflictCell(null);
    setPageRecordValues([]);
    setPageValuesHydration(idlePageValuesHydration());
    setPageRequiredDialog(null);
    setTotal(0);
    setNumericTotals({});
    setTotalsResultKey(null);
    setRecordsLoadError(null);
    setRecordsProjectionGeneration(0);
    setPageFormulaValues({});
    setGroups(null);
    setRowGroupMap({});
    setLoadedGroupSig(undefined);
    setHasLoadedRecords(false);
    setRowMountLimit(INITIAL_ROW_MOUNT);
    setRecordsLoading(true);
    setRelatedColumns([]);
    setRelatedByRecord(new Map());
    setPageRelatedHydrationKey(null);
    setPageRelatedLoadingKey(null);
    setPageRelatedHydrationErrorKey(null);
    setEntityRelatedColumns([]);
    setEntityRelatedByRecord(new Map());
    setEntityRelatedHydrationKey(null);
    setEntityRelatedLoadingKey(null);
    setEntityRelatedHydrationErrorKey(null);
  }, [entityId, pageId, permPageId]);

  // Dynamic table height: cap the scroll container so the horizontal scrollbar
  // and the pagination below it stay inside the viewport without scrolling the
  // PAGE. The old fixed `100vh - 12rem` broke whenever content above the table
  // (title, widgets, expanded filters) was taller/shorter than assumed, so we
  // measure the container's actual top offset and subtract room for pagination.
  const [tableMaxHeight, setTableMaxHeight] = useState<string>("calc(100vh - 12rem)");
  // First paint of a newly opened table mounts only the rows that fill the
  // screen; the rest follow in small batches after each paint. Mounting a
  // wide 400-row table at once blocked the browser for seconds behind the
  // loading skeleton. Data, totals, selection and filters always use the full
  // record set; only DOM mounting is staged, and only on initial/scope loads.
  const [rowMountLimit, setRowMountLimit] = useState(INITIAL_ROW_MOUNT);
  useEffect(() => {
    if (!hasLoadedRecords || rowMountLimit === Number.POSITIVE_INFINITY) return;
    if (rowMountLimit >= records.length) {
      if (records.length > 0) setRowMountLimit(Number.POSITIVE_INFINITY);
      return;
    }
    if (typeof document !== "undefined" && document.hidden) {
      setRowMountLimit(Number.POSITIVE_INFINITY);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => setRowMountLimit((limit) => limit + ROW_MOUNT_STEP), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [hasLoadedRecords, records.length, rowMountLimit]);
  useLayoutEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const RESERVED_BELOW = 64; // pagination row + margins
    const MIN_HEIGHT = 240; // never squeeze the table into a sliver
    // The app shell scrolls inside <main class="overflow-y-auto">, NOT the
    // window — so both the offset and the "size changed" signal must come from
    // that scroller, and the offset must be scroll-position independent
    // (content-relative), or an already-scrolled page inflates the height.
    const findScroller = (node: HTMLElement | null): HTMLElement | null => {
      for (let p = node?.parentElement ?? null; p; p = p.parentElement) {
        const oy = getComputedStyle(p).overflowY;
        if (oy === "auto" || oy === "scroll") return p;
      }
      return null;
    };
    const scroller = findScroller(el);
    const measure = () => {
      let topInContent: number;
      let viewportH: number;
      if (scroller) {
        topInContent =
          el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
        viewportH = scroller.clientHeight;
      } else {
        topInContent = el.getBoundingClientRect().top + window.scrollY;
        viewportH = window.innerHeight;
      }
      const h = Math.max(viewportH - topInContent - RESERVED_BELOW, MIN_HEIGHT);
      setTableMaxHeight(`${h}px`);
    };
    measure();
    // Content above the table changes height (filters expand/collapse, widgets
    // load): observe the scroller's CONTENT (its child grows even when the
    // scroller box itself stays the same size).
    const ro = new ResizeObserver(measure);
    const contentEl = scroller?.firstElementChild instanceof HTMLElement ? scroller.firstElementChild : null;
    ro.observe(contentEl ?? document.body);
    if (scroller) ro.observe(scroller);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
    // Re-attach once the real table container mounts (it's absent while the
    // first-load skeleton renders). Same-value setState is a React no-op, so
    // the body observer can't loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordsLoading, hasLoadedRecords]);

  const fallbackView = views.find((v: View) => v.isDefault)
    ?? [...views].sort((a: View, b: View) => a.sortOrder - b.sortOrder)[0];
  // A configured view always applies, even while reconciling a removed or
  // newly available selection. Unconfigured tables alone use the base view.
  const selectedView: View | undefined =
    views.find((v: View) => String(v.id) === selectedViewId) ?? fallbackView;
  const selectedConfig = (selectedView?.configJson ?? {}) as ViewConfig;

  // Rows per page: the PAGE's own override wins, then the selected view's
  // setting, then the entity's default-view setting, then 50.
  const cfgPageSize = selectedConfig.pageSize;
  const entityDefaultPageSize = entity?.defaultPageSize;
  const pageSize =
    (typeof pageDefaultPageSize === "number" && PAGE_SIZE_OPTIONS.includes(pageDefaultPageSize)
      ? pageDefaultPageSize
      : null) ??
    (typeof cfgPageSize === "number" && PAGE_SIZE_OPTIONS.includes(cfgPageSize) ? cfgPageSize : null) ??
    (typeof entityDefaultPageSize === "number" && PAGE_SIZE_OPTIONS.includes(entityDefaultPageSize)
      ? entityDefaultPageSize
      : null) ??
    DEFAULT_PAGE_SIZE;
  // When the effective page size changes (view switch / settings edit), go back
  // to page 1 so the current page index can't point past the new page count.
  useEffect(() => {
    setPage(1);
  }, [pageSize]);

  // Reset all view/query state when switching entities so prior state never leaks.
  const initializationScopeKey = `${entityId}:${pageId ?? "none"}`;
  const [viewInitializedScope, setViewInitializedScope] = useState<string | null>(null);
  const viewInitialized = viewInitializedScope === initializationScopeKey;
  useEffect(() => {
    setSelectedViewId(NO_VIEW);
    setSearch("");
    setDebouncedSearch("");
    setArchived("active");
    setStatusFilter([]);
    setFieldFilters({});
    setDateFilters({});
    setCustomFilterActive({});
    setCustomFilterInputs({});
    setPageFieldFilters({});
    setPageDateFilters({});
    setPage(1);
    setGroupExceptions(new Set());
  }, [entityId, pageId]);

  // Re-apply page defaults on navigation or grouping configuration changes.
  useEffect(() => {
    setExpandAll(Boolean(groupDefaultExpanded));
    setGroupExceptions(new Set());
  }, [entityId, pageId, groupByFieldKey, groupDefaultExpanded]);

  // Apply the default (or first) configured view for both main and mirror pages.
  // Reconcile refetched lists too: deleted/inaccessible views cannot leave an
  // invisible "all records" selection behind.
  useEffect(() => {
    if (viewsLoading || viewsError) return;
    if (viewInitialized && views.some((v: View) => String(v.id) === selectedViewId)) return;
    const nextId = fallbackView ? String(fallbackView.id) : NO_VIEW;
    setSelectedViewId(nextId);
    if (nextId !== selectedViewId) setPage(1);
    setViewInitializedScope(initializationScopeKey);
  }, [views, viewsLoading, viewsError, viewInitialized, initializationScopeKey, selectedViewId, fallbackView]);

  const queryMutation = useQueryEntityRecords();
  const runQuery = queryMutation.mutateAsync;

  // Ad-hoc per-field filters (the opt-in "участвует в фильтре" dropdowns) combine with the
  // view's saved filters as AND. Each picked field becomes an `in` condition.
  const adHocFilters = useMemo(
    () =>
      Object.entries(fieldFilters)
        .filter(([, vals]) => vals.length > 0)
        .map(([field, vals]) => ({ field, operator: "in" as const, value: vals })),
    [fieldFilters],
  );
  const adHocKey = JSON.stringify(adHocFilters);
  const statusKey = JSON.stringify(statusFilter);

  // Date-field filters become a single half-open `between` interval: [from, day AFTER to).
  // Using one condition (internally AND) keeps the range correct regardless of the view's
  // filterConjunction. The server casts both the stored value and the bounds to timestamptz in
  // the same session tz, so day-level comparison stays consistent for date and datetime fields.
  const dateFilterConditions = useMemo(
    () =>
      Object.entries(dateFilters).map(([field, range]) => ({
        field,
        operator: "between" as const,
        value: [range.from, formatDate(addDays(parseISO(range.to), 1), DAY_FMT)],
      })),
    [dateFilters],
  );
  const dateKey = JSON.stringify(dateFilters);

  // Per-ENTITY custom filters: read is gated by entity-level record `view`, so the
  // chip bar renders for every viewer WHO CAN VIEW THIS ENTITY (the predicate is
  // admin-authored + applied server-side; returned rows still obey the viewer's
  // row/field boundary). Only ACTIVE filters become chips.
  const { data: entityCustomFilterList } = useListEntityCustomFilters(entityId, {
    // This endpoint is entity-scoped: a mirror-only permission does not grant
    // access to the source entity's filter definitions.
    query: {
      queryKey: getListEntityCustomFiltersQueryKey(entityId),
      enabled: !isMirror && canRecord(entityId, "view"),
      retry: false,
    },
  });
  const { data: pageCustomFilterList } = useListPageCustomFilters(pageId ?? 0, {
    query: {
      queryKey: getListPageCustomFiltersQueryKey(pageId ?? 0),
      enabled: isMirror && pageId != null && canView,
      retry: false,
    },
  });
  const customFilterList = canView
    ? (isMirror ? pageCustomFilterList : entityCustomFilterList)
    : undefined;
  const customFilterDefs = useMemo<CustomFilter[]>(
    () => (Array.isArray(customFilterList) ? customFilterList.filter((d) => d.isActive) : []),
    [customFilterList],
  );
  // Turn the toggled/filled filters into CustomFilterPick[]. A filter WITH declared
  // inputs is sent once at least one referenced input is filled (the server skips
  // the whole filter while a referenced input is empty); a filter WITHOUT inputs is
  // sent when the viewer toggles it on. Runtime input values are normalized per
  // input type; date ranges use the same half-open convention as the date filters
  // above ([from, day AFTER to)).
  const customFilterPicks = useMemo<CustomFilterPick[]>(() => {
    const picks: CustomFilterPick[] = [];
    for (const def of customFilterDefs) {
      const inputs = (def.inputsJson ?? []) as CustomFilterInput[];
      if (inputs.length > 0) {
        const vals = customFilterInputs[def.id] ?? {};
        const filled: { inputId: string; value: unknown }[] = [];
        for (const inp of inputs) {
          const v = normalizeCustomFilterInputValue(inp, vals[inp.id]);
          if (v !== undefined) filled.push({ inputId: inp.id, value: v });
        }
        if (filled.length > 0) picks.push({ id: def.id, inputs: filled });
      } else if (customFilterActive[def.id]) {
        picks.push({ id: def.id });
      }
    }
    return picks;
  }, [customFilterDefs, customFilterInputs, customFilterActive]);
  // Query dep-key derived from the ACTUAL picks: when the entity's custom filters
  // change (e.g. after an admin edit + invalidate) stale/removed ids drop out and
  // the key changes so recordQuery recomputes.
  const customFilterKey = JSON.stringify(customFilterPicks);

  // Page-local filters mirror the entity ad-hoc/date filters but are sent on the
  // separate pageLocalFilters channel (validated against page_record_values
  // server-side), since their keys aren't entity fields.
  // Drop conditions whose page field no longer qualifies (deleted, deactivated,
  // isFilterable off, type changed, or newly hidden for the role) so a stale
  // seeded/kept filter can't 400 the whole query — the server hard-rejects
  // unknown or non-filterable page-local filter keys.
  const filterablePageFieldKeys = useMemo(
    () => new Set(filterablePageFields.map((pf: PageField) => pf.fieldKey)),
    [filterablePageFields],
  );
  const pageAdHocFilters = useMemo(
    () =>
      Object.entries(pageFieldFilters)
        .filter(([field, vals]) => vals.length > 0 && filterablePageFieldKeys.has(field))
        .map(([field, vals]) => ({ field, operator: "in" as const, value: vals })),
    [pageFieldFilters, filterablePageFieldKeys],
  );
  const pageDateFilterConditions = useMemo(
    () =>
      Object.entries(pageDateFilters)
        .filter(([field]) => filterablePageFieldKeys.has(field))
        .map(([field, range]) => ({
          field,
          operator: "between" as const,
          value: [range.from, formatDate(addDays(parseISO(range.to), 1), DAY_FMT)],
        })),
    [pageDateFilters, filterablePageFieldKeys],
  );
  const pageAdHocKey = JSON.stringify(pageFieldFilters);
  const pageDateKey = JSON.stringify(pageDateFilters);

  // With no view selected, fall back to the entity's configured default sort
  // (set in the views screen). A selected view's own sorts always take priority.
  // Drop any sort whose field no longer exists on the entity so a deleted field
  // can't break the default table with a server "Unknown sort field" error.
  const entityDefaultSorts = useMemo(() => {
    const raw = Array.isArray(entity?.defaultSortJson) ? (entity.defaultSortJson as SortSpec[]) : [];
    const known = new Set(allFields.filter((f: Field) => f.isActive).map((f: Field) => f.fieldKey));
    return raw.filter((s) => known.has(s.field) || SYSTEM_SORT_KEYS.has(s.field));
  }, [entity?.defaultSortJson, allFields]);
  // Per-page default sort (page.defaultSortJson) overrides the view/entity
  // default; a header-click sort by the viewer (userSorts) wins over everything.
  const [userSorts, setUserSorts] = useState<SortSpec[] | null>(null);
  // Mobile-only: the whole toolbar (search/filters/etc.) collapses to a single
  // toggle row to leave room for the table.
  const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false);
  const pageDefaultSortsClean = useMemo(() => {
    const raw = Array.isArray(pageDefaultSorts) ? pageDefaultSorts : [];
    const known = new Set(allFields.filter((f: Field) => f.isActive).map((f: Field) => f.fieldKey));
    return raw.filter((s) => known.has(s.field) || SYSTEM_SORT_KEYS.has(s.field));
  }, [pageDefaultSorts, allFields]);
  const defaultEffectiveSorts =
    pageDefaultSortsClean.length > 0
      ? pageDefaultSortsClean
      : selectedView
        ? (selectedConfig.sorts ?? [])
        : entityDefaultSorts;
  const effectiveSorts = userSorts ?? defaultEffectiveSorts;
  const sortsKey = JSON.stringify(effectiveSorts);
  // "Сначала новые": quick toggle sorting by the record's system creation date
  // (reserved __created_at__ key), newest on top. Off → back to the default sort.
  const newestFirst =
    effectiveSorts[0]?.field === SYSTEM_SORT_CREATED_AT && (effectiveSorts[0].direction ?? "asc") === "desc";
  const toggleNewestFirst = useCallback(() => {
    setPage(1);
    setUserSorts((prev) => {
      const cur = prev ?? defaultEffectiveSorts;
      const active = cur[0]?.field === SYSTEM_SORT_CREATED_AT && (cur[0].direction ?? "asc") === "desc";
      return active ? null : [{ field: SYSTEM_SORT_CREATED_AT, direction: "desc" }];
    });
  }, [defaultEffectiveSorts]);
  // Header-click sorting: asc → desc → back to the default sort.
  const toggleHeaderSort = useCallback(
    (fieldKey: string) => {
      setPage(1);
      setUserSorts((prev) => {
        const cur = (prev ?? defaultEffectiveSorts)[0];
        if (cur?.field === fieldKey && (cur.direction ?? "asc") === "asc") {
          return [{ field: fieldKey, direction: "desc" }];
        }
        if (cur?.field === fieldKey && prev != null) return null;
        return [{ field: fieldKey, direction: "asc" }];
      });
    },
    [defaultEffectiveSorts],
  );

  // When no view is selected, the entity's default filters act as the base filters.
  // When a view is selected, we send its viewId instead of copying its filters.
  const entityDefaultFilters = useMemo(() => {
    const raw = Array.isArray(entity?.defaultFilterJson) ? (entity.defaultFilterJson as FilterCondition[]) : [];
    const known = new Set(allFields.filter((f: Field) => f.isActive).map((f: Field) => f.fieldKey));
    return raw.filter((c) => known.has(c.field));
  }, [entity?.defaultFilterJson, allFields]);
  const baseFilters = selectedView ? [] : entityDefaultFilters;
  const baseFiltersKey = JSON.stringify(baseFilters);

  // SOFT exclusion default: hide rows matching the page's stored exclusion until
  // the viewer toggles "Показать скрытые". The exclusion always AND-narrows the
  // query server-side (independent of the view conjunction), so it can never
  // reveal rows the view's hard filter hides. Drop entries for fields that no
  // longer exist on the entity so a deleted field can't break the query.
  const excludeFieldFilters = useMemo(() => {
    const raw = defaultQuickFilter?.excludeFieldFilters ?? {};
    const known = new Set(allFields.filter((f: Field) => f.isActive).map((f: Field) => f.fieldKey));
    const emptyEligible = new Set(
      allFields
        .filter((f: Field) => f.isActive && EMPTY_EXCLUDABLE_FIELD_TYPES.has(f.fieldType))
        .map((f: Field) => f.fieldKey),
    );
    const empty = new Set(
      (defaultQuickFilter?.excludeEmptyFieldKeys ?? []).filter((field) => emptyEligible.has(field)),
    );
    const keys = new Set([
      ...Object.entries(raw)
        .filter(([field, vals]) => known.has(field) && Array.isArray(vals) && vals.length > 0)
        .map(([field]) => field),
      ...empty,
    ]);
    return [...keys].map((field) => ({
      field,
      values: Array.isArray(raw[field]) && raw[field].length > 0 ? raw[field] : undefined,
      excludeEmpty: empty.has(field) || undefined,
    }));
  }, [defaultQuickFilter?.excludeFieldFilters, defaultQuickFilter?.excludeEmptyFieldKeys, allFields]);
  const excludeStatusIds = useMemo(
    () => (defaultQuickFilter?.excludeStatusIds ?? []).filter((n) => Number.isInteger(n)),
    [defaultQuickFilter?.excludeStatusIds],
  );
  // PAGE-LOCAL exclusions: drop entries whose page field no longer exists (or is
  // no longer a value-backed type) so a deleted field can't 400 the query.
  const excludePageFieldFilters = useMemo(() => {
    const raw = defaultQuickFilter?.excludePageFieldFilters ?? {};
    const known = new Set(
      pageFields
        .filter((pf: PageField) => pf.isActive && PAGE_LOCAL_FILTERABLE_TYPES.has(pf.fieldType))
        .map((pf: PageField) => pf.fieldKey),
    );
    const empty = new Set(
      (defaultQuickFilter?.excludeEmptyPageFieldKeys ?? []).filter((field) => known.has(field)),
    );
    const keys = new Set([
      ...Object.entries(raw)
        .filter(([field, vals]) => known.has(field) && Array.isArray(vals) && vals.length > 0)
        .map(([field]) => field),
      ...empty,
    ]);
    return [...keys].map((field) => ({
      field,
      values: Array.isArray(raw[field]) && raw[field].length > 0 ? raw[field] : undefined,
      excludeEmpty: empty.has(field) || undefined,
    }));
  }, [
    defaultQuickFilter?.excludePageFieldFilters,
    defaultQuickFilter?.excludeEmptyPageFieldKeys,
    pageFields,
  ]);
  const hasExclusion =
    excludeFieldFilters.length > 0 || excludeStatusIds.length > 0 || excludePageFieldFilters.length > 0;
  // Only send exclusions when they exist AND the viewer hasn't asked to see
  // hidden rows. Setup mode always shows everything so admins can review.
  const applyExclusion = hasExclusion && !showHidden && !setupMode;
  const activeExcludeFilters = applyExclusion && excludeFieldFilters.length > 0 ? excludeFieldFilters : undefined;
  // An explicit status selection overrides only its presentation-level hiding.
  // Other exclusions and the server's page/RBAC boundaries remain unchanged.
  const unselectedExcludedStatuses = excludeStatusIds.filter(id => !statusFilter.includes(id));
  const activeExcludeStatusIds = applyExclusion && unselectedExcludedStatuses.length > 0 ? unselectedExcludedStatuses : undefined;
  const activeExcludePageFilters =
    applyExclusion && excludePageFieldFilters.length > 0 && permPageId != null ? excludePageFieldFilters : undefined;
  const excludeKey = JSON.stringify([activeExcludeFilters, activeExcludeStatusIds, activeExcludePageFilters]);

  // Mirror-page grouping is active whenever the page carries groupByFieldKey.
  // Setup mode keeps the flat table (admins need the full column/row toolkit).
  // The server may still decline to group (hidden/unavailable group field) — it
  // then simply omits `groups` and the client falls back to the flat table.
  const groupingActive = Boolean(groupByFieldKey) && !setupMode;

  const recordQuery: RecordQuery = useMemo(
    () => ({
      viewId: selectedView ? selectedView.id : undefined,
      filters: [...baseFilters, ...adHocFilters, ...dateFilterConditions],
      filterConjunction: "and",
      pageLocalFilters: [...pageAdHocFilters, ...pageDateFilterConditions],
      customFilters: customFilterPicks.length > 0 ? customFilterPicks : undefined,
      statusIds: statusFilter.length > 0 ? statusFilter : undefined,
      excludeFilters: activeExcludeFilters,
      excludeStatusIds: activeExcludeStatusIds,
      excludePageLocalFilters: activeExcludePageFilters,
      showHiddenStatuses: showHidden || setupMode || statusFilter.length > 0,
      sorts: effectiveSorts,
      search: debouncedSearch.trim() || undefined,
      archived,
      page,
      pageSize,
      // Fetch this normal page and its membership regardless of local visibility.
      ...groupedQueryOptions(groupingActive),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseFiltersKey, selectedView?.id, sortsKey, adHocKey, dateKey, customFilterKey, pageAdHocKey, pageDateKey, statusKey, excludeKey, debouncedSearch, archived, page, pageSize, groupingActive, showHidden, setupMode],
  );

  // Pivot (Сводная таблица): a view whose configJson.viewType is "pivot" carries a
  // pivot config. It renders as a cross-tab instead of the row table, fed by the
  // SAME live filter/search/status/archive state (so users slice interactively).
  // When a named view is selected, its config drives the pivot. With no view (the
  // default view), fall back to the entity's default pivot config so a pivot can be
  // shown without creating a named view.
  const pivotConfig: PivotConfig | undefined = selectedView
    ? (selectedConfig.viewType === "pivot" && selectedConfig.pivot ? selectedConfig.pivot : undefined)
    : ((entity?.defaultPivotJson ?? undefined) as PivotConfig | undefined);
  // Default-pivot role visibility (cosmetic mirror of the server boundary): when
  // no named view is selected, the entity's default pivot may restrict the
  // Таблица/Сводная toggle to certain roles. Named-view pivots are gated by the
  // view's own visibility (the view itself is hidden upstream when not allowed).
  const defaultPivotVisible =
    selectedView != null ||
    isSuperAdmin ||
    !pivotConfig?.visibleRoleIds?.length ||
    pivotConfig.visibleRoleIds.some((rid) => userRoleIds.includes(rid));
  const pivotAvailable = !!entity?.pivotEnabled && pivotConfig != null && defaultPivotVisible;
  const [pivotMode, setPivotMode] = useState(false);
  // Default to pivot rendering whenever a pivot view is selected; reset on switch.
  useEffect(() => {
    setPivotMode(selectedConfig.viewType === "pivot" && !!selectedConfig.pivot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedViewId]);
  const showPivot = pivotAvailable && pivotMode && !setupMode;

  const pivotQuery: PivotQuery = useMemo(
    () => ({
      filters: [...baseFilters, ...adHocFilters, ...dateFilterConditions],
      filterConjunction: "and",
      pageLocalFilters: [...pageAdHocFilters, ...pageDateFilterConditions],
      statusIds: statusFilter.length > 0 ? statusFilter : undefined,
      search: debouncedSearch.trim() || undefined,
      archived,
      pageId: permPageId,
      viewId: selectedView?.id,
      customFilters: customFilterPicks.length > 0 ? customFilterPicks : undefined,
      pivot: (pivotConfig ?? { rows: { source: "status" }, measure: { agg: "count" } }) as PivotConfig,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseFiltersKey, adHocKey, dateKey, customFilterKey, pageAdHocKey, pageDateKey, statusKey, debouncedSearch, archived, selectedView?.id, JSON.stringify(pivotConfig)],
  );

  // Calendar (Календарь): a view whose configJson.viewType is "calendar" carries a
  // calendar config. Like pivot, it's a different render of the SAME viewer-scoped
  // records query (no entity opt-in, no admin-authoritative path). Only available
  // for a selected calendar view (no entity-default calendar).
  const calendarConfig =
    selectedView && selectedConfig.viewType === "calendar" ? selectedConfig.calendar : undefined;
  const calendarAvailable = calendarConfig != null && !!calendarConfig.dateFieldKey;
  const [calendarMode, setCalendarMode] = useState<CalendarMode>("month");
  // Render the calendar by default whenever a calendar view is selected; a
  // Таблица/Календарь toggle lets the viewer drop back to the row table.
  const [calendarActive, setCalendarActive] = useState(false);
  useEffect(() => {
    setCalendarMode(defaultCalendarMode(calendarConfig));
    setCalendarActive(selectedConfig.viewType === "calendar" && !!selectedConfig.calendar);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedViewId]);
  const showCalendar = calendarAvailable && calendarActive && !setupMode;
  const kanbanConfig = selectedView && selectedConfig.viewType === "kanban" ? selectedConfig.kanban : undefined;
  const [kanbanTableMode, setKanbanTableMode] = useState(false);
  useEffect(() => { setKanbanTableMode(false); }, [selectedViewId]);
  const kanbanAvailable = !!kanbanConfig && !hideStatusColumn && !pageHideStatusColumn;
  const showKanban = kanbanAvailable && !kanbanTableMode && !setupMode;
  const kanbanBaseQuery = useMemo(() => ({
    ...recordQuery, pageId: permPageId, grouped: false, withRowGroups: false, groupValue: undefined,
  }), [recordQuery, permPageId]);

  const calendarBaseQuery: CalendarBaseQuery = useMemo(
    () => ({
      viewId: selectedView?.id,
      filters: [...baseFilters, ...adHocFilters, ...dateFilterConditions],
      filterConjunction: "and",
      pageLocalFilters: [...pageAdHocFilters, ...pageDateFilterConditions],
      statusIds: statusFilter.length > 0 ? statusFilter : undefined,
      search: debouncedSearch.trim() || undefined,
      archived,
      pageId: permPageId,
      customFilters: customFilterPicks.length > 0 ? customFilterPicks : undefined,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseFiltersKey, selectedView?.id, adHocKey, dateKey, customFilterKey, pageAdHocKey, pageDateKey, statusKey, debouncedSearch, archived, permPageId],
  );

  // Dependent filters: when fetching the option list for a field, we run a query against the
  // records matching the OTHER active filters (this field's own picks excluded) so co-occurring
  // values narrow each other (e.g. pick «Отдел» ⇒ «Сотрудник» lists only that department's staff).
  const filterValuesMutation = useGetEntityFilterValues();
  const fetchFilterOptions = filterValuesMutation.mutateAsync;
  const getFilterOptions = useCallback(
    async (fieldKey: string, valueSearch?: string): Promise<string[]> => {
      // Self-exclude the target field from BOTH the value filters and the date filters so the
      // option list reflects what the OTHER active filters (incl. date ranges) narrow to.
      const others = adHocFilters.filter((c) => c.field !== fieldKey);
      const dateOthers = dateFilterConditions.filter((c) => c.field !== fieldKey);
      const res = await fetchFilterOptions({
        entityId,
        data: {
          viewId: selectedView?.id,
          pageId: permPageId,
          field: fieldKey,
          // The view's HARD filters are resolved on the server via viewId.
          // Entity defaults (when no view is selected) still pass via baseFilters.
          baseFilters,
          filters: [...others, ...dateOthers],
          // Viewer filters are always AND-narrowing. The selected view's own
          // conjunction is resolved independently on the server.
          filterConjunction: "and",
          statusIds: statusFilter.length > 0 ? statusFilter : undefined,
          // Co-narrow the option list by the active exclusions (the server skips
          // the target field's own exclusion so its dropdown still lists every
          // selectable value). Omitted while "show hidden" is on / setup mode.
          excludeFilters: activeExcludeFilters,
          excludeStatusIds: activeExcludeStatusIds,
          search: debouncedSearch.trim() || undefined,
          // Picker search box → server-side narrowing BEFORE the 500-value
          // limit, so values outside the first 500 are still findable.
          valueSearch: valueSearch || undefined,
          archived,
        },
      });
      return res.values ?? [];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entityId, selectedView?.id, adHocKey, dateKey, statusKey, excludeKey, debouncedSearch, archived, baseFiltersKey, fetchFilterOptions],
  );

  const setFieldFilter = useCallback((fieldKey: string, values: string[]) => {
    setFieldFilters((prev) => {
      const next = { ...prev };
      if (values.length === 0) delete next[fieldKey];
      else next[fieldKey] = values;
      return next;
    });
    setPage(1);
  }, []);

  const setDateFilter = useCallback((fieldKey: string, range: DateRangeFilter | undefined) => {
    setDateFilters((prev) => {
      const next = { ...prev };
      if (!range) delete next[fieldKey];
      else next[fieldKey] = range;
      return next;
    });
    setPage(1);
  }, []);

  const setPageFieldFilter = useCallback((fieldKey: string, values: string[]) => {
    setPageFieldFilters((prev) => {
      const next = { ...prev };
      if (values.length === 0) delete next[fieldKey];
      else next[fieldKey] = values;
      return next;
    });
    setPage(1);
  }, []);

  const setPageDateFilter = useCallback((fieldKey: string, range: DateRangeFilter | undefined) => {
    setPageDateFilters((prev) => {
      const next = { ...prev };
      if (!range) delete next[fieldKey];
      else next[fieldKey] = range;
      return next;
    });
    setPage(1);
  }, []);

  // Toggle a no-input custom filter on/off (a chip that either applies or not).
  const toggleCustomFilter = useCallback((filterId: number) => {
    setCustomFilterActive((prev) => ({ ...prev, [filterId]: !prev[filterId] }));
    setPage(1);
  }, []);
  // Set a single runtime input value for a custom filter; clears the whole filter
  // (removes its input bag) when the value is cleared, so the chip goes inactive.
  const setCustomFilterInput = useCallback((filterId: number, inputId: string, value: unknown) => {
    setCustomFilterInputs((prev) => {
      const bag = { ...(prev[filterId] ?? {}) };
      const empty =
        value === undefined ||
        value === null ||
        value === "" ||
        (typeof value === "object" &&
          value !== null &&
          !Array.isArray(value) &&
          Object.values(value as Record<string, unknown>).every(
            (v) => v === undefined || v === null || v === "",
          ));
      if (empty) delete bag[inputId];
      else bag[inputId] = value;
      return { ...prev, [filterId]: bag };
    });
    setPage(1);
  }, []);
  // Clear ALL runtime inputs + toggle for one custom filter (chip "×").
  const clearCustomFilter = useCallback((filterId: number) => {
    setCustomFilterInputs((prev) => {
      const next = { ...prev };
      delete next[filterId];
      return next;
    });
    setCustomFilterActive((prev) => {
      const next = { ...prev };
      delete next[filterId];
      return next;
    });
    setPage(1);
  }, []);

  // Page-local filter options reflect the values actually present in the table:
  // boolean is a fixed yes/no pair; everything else asks the server for the
  // distinct EXISTING values (so a select option no record uses is never offered).
  const pageFilterValuesMutation = useGetPageFilterValues();
  const fetchPageFilterOptions = pageFilterValuesMutation.mutateAsync;
  const getPageFilterOptions = useCallback(
    async (fieldKey: string, valueSearch?: string): Promise<string[]> => {
      const pf = filterablePageFields.find((f: PageField) => f.fieldKey === fieldKey);
      if (!pf) return [];
      if (pf.fieldType === "boolean") return ["true", "false"];
      // Page-local fields only exist in a mirror-page context, so permPageId is set here.
      if (permPageId == null) return [];
      const res = await fetchPageFilterOptions({
        entityId,
        data: { viewId: selectedView?.id, pageId: permPageId, field: fieldKey, valueSearch: valueSearch || undefined, archived },
      });
      return res.values ?? [];
    },
    [filterablePageFields, fetchPageFilterOptions, entityId, permPageId, archived, selectedView?.id],
  );

  const toggleStatus = useCallback((id: number) => {
    setStatusFilter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setPage(1);
  }, []);

  const hasActiveFilters =
    adHocFilters.length > 0 ||
    statusFilter.length > 0 ||
    Object.keys(dateFilters).length > 0 ||
    customFilterPicks.length > 0 ||
    Object.keys(pageFieldFilters).length > 0 ||
    Object.keys(pageDateFilters).length > 0;
  const resetFilters = useCallback(() => {
    setFieldFilters({});
    setDateFilters({});
    setCustomFilterActive({});
    setCustomFilterInputs({});
    setPageFieldFilters({});
    setPageDateFilters({});
    setStatusFilter([]);
    setPage(1);
  }, []);

  // ── Per-page SOFT default quick-filter ────────────────────────────────────
  // Seed the filter bar from `page.defaultQuickFilterJson` when the page opens.
  // This only pre-fills the user-adjustable ad-hoc filters (field dropdowns +
  // status quick-filter): the viewer may then change or clear them (revealing
  // rows the default hid), but they can NEVER reveal rows the view's hard filter
  // hides — ad-hoc filters AND on top of `baseFilters`. Re-seed on entity/page
  // switch so a normal page and a mirror page onto the same entity keep separate
  // defaults. Seeding runs once per (entity, page); after saving from setup mode
  // the invalidation refreshes the prop but the flag stays set, so the admin's
  // current selection is not clobbered.
  const [quickFilterSeededScope, setQuickFilterSeededScope] = useState<string | null>(null);
  const quickFilterSeeded = quickFilterSeededScope === initializationScopeKey;
  useEffect(() => {
    // Each page's exclusion default governs from a clean slate: don't carry a
    // prior page's "show hidden" choice across an entity/page switch.
    setShowHidden(false);
    // The page default-filter settings panel is collapsed by default (it's not
    // needed on most pages); re-collapse on every entity/page switch.
    setPageFilterSettingsOpen(false);
  }, [entityId, pageId]);
  useEffect(() => {
    if (quickFilterSeeded || fieldsError || (hasPage && pageFieldsError)) return;
    const dq = defaultQuickFilter;
    // Drop default-filter conditions the VIEWER cannot express: the server
    // whitelists query filters to fields visible for the role, so seeding a
    // condition on a field hidden for this role (e.g. an admin saved a default
    // on «Покрасчик» which the role can't see) would make every query fail
    // with "Unknown filter field" and show an empty table. The rows such a
    // condition was narrowing are typically already bounded by the role's own
    // hard scope; visibility here follows the SERVER rule (fieldAccess), not
    // the cosmetic display-only hide.
    const rawSeedFields = dq?.fieldFilters && Object.keys(dq.fieldFilters).length > 0 ? dq.fieldFilters : null;
    // Wait only while metadata is actually loading. A successful empty field
    // list means every saved key is stale/hidden and must be discarded rather
    // than leaving bootstrap permanently unseeded.
    if (rawSeedFields && fieldsLoading) return;
    // PAGE-LOCAL default filter: same deal — wait for the page-field list when
    // a page-local seed is stored, then keep only conditions the viewer may
    // actually send (filterablePageFields already applies the isFilterable +
    // type + visibility gates the server enforces).
    const rawSeedPageFields =
      dq?.pageFieldFilters && Object.keys(dq.pageFieldFilters).length > 0 ? dq.pageFieldFilters : null;
    if (rawSeedPageFields && hasPage && pageFieldsLoading) return;
    const seedPageFields = rawSeedPageFields
      ? Object.fromEntries(
          Object.entries(rawSeedPageFields).filter(([k]) =>
            filterablePageFields.some((pf: PageField) => pf.fieldKey === k),
          ),
        )
      : null;
    const visibleSeedFields = rawSeedFields
      ? Object.fromEntries(
          Object.entries(rawSeedFields).filter(([k]) => {
            const f = fields.find((ff: Field) => ff.fieldKey === k);
            return f != null && fieldAccess(f, entityId, permPageId) !== "hidden";
          }),
        )
      : null;
    const seedFields = visibleSeedFields && Object.keys(visibleSeedFields).length > 0 ? visibleSeedFields : null;
    const seedStatuses = dq?.statusIds && dq.statusIds.length > 0 ? dq.statusIds : null;
    // Seeding is AUTHORITATIVE for the two quick-filter dimensions it owns: set
    // them to this page's default, or CLEAR them when the page has none. The
    // existing filter-reset effect is keyed on [entityId] only, so on a same-
    // entity page switch (a normal page ⇆ its mirror) it would leave the prior
    // page's picks in place; clearing here keeps each page's default independent.
    setFieldFilters(seedFields ? { ...seedFields } : {});
    setStatusFilter(seedStatuses ? [...seedStatuses] : []);
    setPageFieldFilters(seedPageFields && Object.keys(seedPageFields).length > 0 ? { ...seedPageFields } : {});
    // Sync the setup-mode exclusion editor drafts from the stored default so an
    // admin opening setup mode sees (and can amend) the current exclusion.
    setExcludeFieldDraft(dq?.excludeFieldFilters ? { ...dq.excludeFieldFilters } : {});
    setExcludeEmptyFieldDraft(dq?.excludeEmptyFieldKeys ? [...dq.excludeEmptyFieldKeys] : []);
    setExcludeStatusDraft(dq?.excludeStatusIds ? [...dq.excludeStatusIds] : []);
    setExcludePageFieldDraft(dq?.excludePageFieldFilters ? { ...dq.excludePageFieldFilters } : {});
    setExcludeEmptyPageFieldDraft(dq?.excludeEmptyPageFieldKeys ? [...dq.excludeEmptyPageFieldKeys] : []);
    setPage(1);
    setQuickFilterSeededScope(initializationScopeKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    quickFilterSeeded,
    defaultQuickFilter,
    fields.length,
    pageFields.length,
    fieldsLoading,
    pageFieldsLoading,
    fieldsError,
    pageFieldsError,
    hasPage,
    initializationScopeKey,
  ]);

  const savePageDefaultFilterMutation = useUpdatePage({
    mutation: {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getListPagesQueryKey() }),
    },
  });
  const savePageGroupDefaultMutation = useUpdatePage({
    mutation: {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getListPagesQueryKey() }),
    },
  });
  // Collapse/expand for the quick-filter bar. null = no stored user preference
  // yet → fall back to the page's admin default (filtersCollapsedDefault).
  const filtersCollapseKey = `erp.filters.collapsed.${pageId ?? `e${entityId}`}`;
  const [filtersCollapsed, setFiltersCollapsed] = useState<boolean | null>(() => {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(`erp.filters.collapsed.${pageId ?? `e${entityId}`}`);
    return raw === "1" ? true : raw === "0" ? false : null;
  });
  useEffect(() => {
    if (typeof window === "undefined") return;
    const raw = window.localStorage.getItem(filtersCollapseKey);
    setFiltersCollapsed(raw === "1" ? true : raw === "0" ? false : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersCollapseKey]);
  const filtersBarCollapsed = (filtersCollapsed ?? Boolean(filtersCollapsedDefault)) === true;
  const toggleFiltersCollapsed = useCallback(() => {
    setFiltersCollapsed((prev) => {
      const base = prev ?? Boolean(filtersCollapsedDefault);
      const next = !base;
      try {
        window.localStorage.setItem(filtersCollapseKey, next ? "1" : "0");
      } catch {
        /* localStorage unavailable */
      }
      return next;
    });
  }, [filtersCollapseKey, filtersCollapsedDefault]);
  const saveFiltersCollapsedDefault = useCallback(
    (collapsedByDefault: boolean) => {
      if (pageId == null) return;
      savePageGroupDefaultMutation.mutate(
        { id: pageId, data: { filtersCollapsedDefault: collapsedByDefault } },
        {
          onSuccess: () =>
            toast({
              title: collapsedByDefault
                ? t("records.filtersDefaultCollapsedSaved", "По умолчанию: фильтры свёрнуты")
                : t("records.filtersDefaultExpandedSaved", "По умолчанию: фильтры развёрнуты"),
            }),
        },
      );
    },
    [pageId, savePageGroupDefaultMutation, toast, t],
  );
  // Fields offered in the per-page default-sort picker (setup mode).
  const sortableFields = useMemo(
    () => allFields.filter((f: Field) => f.isActive && !NON_SORTABLE_FIELD_TYPES.has(f.fieldType)),
    [allFields],
  );
  const savePageDefaultSort = useCallback(
    (field: string | null, direction: "asc" | "desc") => {
      if (pageId == null) return;
      savePageGroupDefaultMutation.mutate(
        { id: pageId, data: { defaultSortJson: field ? [{ field, direction }] : null } },
        {
          onSuccess: () => {
            setUserSorts(null);
            toast({
              title: field
                ? t("records.pageDefaultSortSaved", "Сортировка страницы по умолчанию сохранена")
                : t("records.pageDefaultSortCleared", "Сортировка страницы по умолчанию очищена"),
            });
          },
        },
      );
    },
    [pageId, savePageGroupDefaultMutation, toast, t],
  );
  const saveDisableCreate = useCallback(
    (disable: boolean) => {
      if (pageId == null) return;
      savePageGroupDefaultMutation.mutate(
        { id: pageId, data: { disableCreate: disable } },
        {
          onSuccess: () =>
            toast({
              title: disable
                ? t("records.pageCreateDisabledSaved", "Добавление записей на этой странице запрещено")
                : t("records.pageCreateEnabledSaved", "Добавление записей на этой странице разрешено"),
            }),
        },
      );
    },
    [pageId, savePageGroupDefaultMutation, toast, t],
  );
  const saveHideStatusColumn = useCallback(
    (hide: boolean) => {
      if (pageId == null) return;
      savePageGroupDefaultMutation.mutate(
        { id: pageId, data: { hideStatusColumn: hide } },
        {
          onSuccess: () =>
            toast({
              title: hide
                ? t("records.hideStatusColumnSaved", "Столбец «Статус» скрыт на этой странице")
                : t("records.showStatusColumnSaved", "Столбец «Статус» показан на этой странице"),
            }),
        },
      );
    },
    [pageId, savePageGroupDefaultMutation, toast, t],
  );
  // Normalize the exclusion drafts: drop empty value lists so they don't persist.
  const cleanExcludeFieldDraft = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const [key, vals] of Object.entries(excludeFieldDraft)) {
      if (Array.isArray(vals) && vals.length > 0) out[key] = vals;
    }
    return out;
  }, [excludeFieldDraft]);
  // Select-type fields whose CONFIGURED options can be excluded (offered even if
  // no data row uses them yet — the exclusion default is authored, not sampled).
  const excludableSelectFields = useMemo(
    () =>
      allFields.filter(
        (f: Field) => f.isActive && f.fieldType === "select" && normalizeSelectOptions(f.optionsJson).length > 0,
      ),
    [allFields],
  );
  // Same for PAGE-LOCAL select fields (mirror pages): authored from the page
  // field's configured options.
  const excludablePageSelectFields = useMemo(
    () =>
      pageFields.filter(
        (pf: PageField) => pf.isActive && pf.fieldType === "select" && normalizeSelectOptions(pf.optionsJson).length > 0,
      ),
    [pageFields],
  );
  const cleanExcludePageFieldDraft = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const [key, vals] of Object.entries(excludePageFieldDraft)) {
      if (Array.isArray(vals) && vals.length > 0) out[key] = vals;
    }
    return out;
  }, [excludePageFieldDraft]);
  const toggleExcludePageFieldValue = useCallback((fieldKey: string, value: string) => {
    setExcludePageFieldDraft((prev) => {
      const cur = prev[fieldKey] ?? [];
      const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
      const out = { ...prev };
      if (next.length === 0) delete out[fieldKey];
      else out[fieldKey] = next;
      return out;
    });
  }, []);
  const toggleExcludeStatus = useCallback((id: number) => {
    setExcludeStatusDraft((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);
  const toggleExcludeFieldValue = useCallback((fieldKey: string, value: string) => {
    setExcludeFieldDraft((prev) => {
      const cur = prev[fieldKey] ?? [];
      const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
      const out = { ...prev };
      if (next.length === 0) delete out[fieldKey];
      else out[fieldKey] = next;
      return out;
    });
  }, []);
  const toggleExcludeEmptyField = useCallback((fieldKey: string) => {
    setExcludeEmptyFieldDraft((prev) =>
      prev.includes(fieldKey) ? prev.filter((key) => key !== fieldKey) : [...prev, fieldKey],
    );
  }, []);
  const toggleExcludeEmptyPageField = useCallback((fieldKey: string) => {
    setExcludeEmptyPageFieldDraft((prev) =>
      prev.includes(fieldKey) ? prev.filter((key) => key !== fieldKey) : [...prev, fieldKey],
    );
  }, []);
  const cleanExcludeEmptyFieldDraft = useMemo(() => {
    const known = new Set(excludableSelectFields.map((f: Field) => f.fieldKey));
    return [...new Set(excludeEmptyFieldDraft.filter((key) => known.has(key)))];
  }, [excludeEmptyFieldDraft, excludableSelectFields]);
  const cleanExcludeEmptyPageFieldDraft = useMemo(() => {
    const known = new Set(excludablePageSelectFields.map((pf: PageField) => pf.fieldKey));
    return [...new Set(excludeEmptyPageFieldDraft.filter((key) => known.has(key)))];
  }, [excludeEmptyPageFieldDraft, excludablePageSelectFields]);
  const hasExclusionDraft =
    Object.keys(cleanExcludeFieldDraft).length > 0 ||
    cleanExcludeEmptyFieldDraft.length > 0 ||
    excludeStatusDraft.length > 0 ||
    Object.keys(cleanExcludePageFieldDraft).length > 0 ||
    cleanExcludeEmptyPageFieldDraft.length > 0;
  const saveDefaultQuickFilter = useCallback(() => {
    if (pageId == null) return;
    const hasExcludeFields = Object.keys(cleanExcludeFieldDraft).length > 0;
    const hasExcludePageFields = Object.keys(cleanExcludePageFieldDraft).length > 0;
    savePageDefaultFilterMutation.mutate(
      {
        id: pageId,
        data: {
          defaultQuickFilterJson: {
            fieldFilters: Object.keys(fieldFilters).length > 0 ? fieldFilters : undefined,
            statusIds: statusFilter.length > 0 ? statusFilter : undefined,
            pageFieldFilters: Object.keys(pageFieldFilters).length > 0 ? pageFieldFilters : undefined,
            excludeFieldFilters: hasExcludeFields ? cleanExcludeFieldDraft : undefined,
            excludeEmptyFieldKeys:
              cleanExcludeEmptyFieldDraft.length > 0 ? cleanExcludeEmptyFieldDraft : undefined,
            excludeStatusIds: excludeStatusDraft.length > 0 ? excludeStatusDraft : undefined,
            excludePageFieldFilters: hasExcludePageFields ? cleanExcludePageFieldDraft : undefined,
            excludeEmptyPageFieldKeys:
              cleanExcludeEmptyPageFieldDraft.length > 0 ? cleanExcludeEmptyPageFieldDraft : undefined,
          },
        },
      },
      { onSuccess: () => toast({ title: t("records.pageDefaultFilterSaved", "Фильтр по умолчанию сохранён") }) },
    );
  }, [pageId, fieldFilters, statusFilter, pageFieldFilters, cleanExcludeFieldDraft, cleanExcludeEmptyFieldDraft, excludeStatusDraft, cleanExcludePageFieldDraft, cleanExcludeEmptyPageFieldDraft, savePageDefaultFilterMutation, toast, t]);
  const clearDefaultQuickFilter = useCallback(() => {
    if (pageId == null) return;
    savePageDefaultFilterMutation.mutate(
      { id: pageId, data: { defaultQuickFilterJson: null } },
      { onSuccess: () => toast({ title: t("records.pageDefaultFilterCleared", "Фильтр по умолчанию очищен") }) },
    );
  }, [pageId, savePageDefaultFilterMutation, toast, t]);
  const saveGroupDefaultExpanded = useCallback(
    (expanded: boolean) => {
      if (pageId == null) return;
      savePageGroupDefaultMutation.mutate(
        { id: pageId, data: { groupDefaultExpanded: expanded } },
        {
          onSuccess: () =>
            toast({
              title: expanded
                ? t("records.groupDefaultExpandedSaved", "По умолчанию: все группы развёрнуты")
                : t("records.groupDefaultCollapsedSaved", "По умолчанию: все группы свёрнуты"),
            }),
        },
      );
    },
    [pageId, savePageGroupDefaultMutation, toast, t],
  );


  const hasStoredDefaultQuickFilter = Boolean(
    (defaultQuickFilter?.fieldFilters && Object.keys(defaultQuickFilter.fieldFilters).length > 0) ||
      (defaultQuickFilter?.statusIds && defaultQuickFilter.statusIds.length > 0) ||
      (defaultQuickFilter?.pageFieldFilters && Object.keys(defaultQuickFilter.pageFieldFilters).length > 0) ||
      (defaultQuickFilter?.excludeFieldFilters && Object.keys(defaultQuickFilter.excludeFieldFilters).length > 0) ||
      (defaultQuickFilter?.excludeEmptyFieldKeys && defaultQuickFilter.excludeEmptyFieldKeys.length > 0) ||
      (defaultQuickFilter?.excludeStatusIds && defaultQuickFilter.excludeStatusIds.length > 0) ||
      (defaultQuickFilter?.excludePageFieldFilters &&
        Object.keys(defaultQuickFilter.excludePageFieldFilters).length > 0) ||
      (defaultQuickFilter?.excludeEmptyPageFieldKeys &&
        defaultQuickFilter.excludeEmptyPageFieldKeys.length > 0),
  );
  // Human-readable labels for the field filters that WOULD be saved (status is
  // summarized separately). Values are omitted on purpose — user/relation values
  // are ids, so listing the field names alone keeps the summary clean.
  const activeQuickFilterFieldLabels = useMemo(() => {
    const out: string[] = [];
    for (const [key, vals] of Object.entries(fieldFilters)) {
      if (!vals || vals.length === 0) continue;
      const f = allFields.find((x: Field) => x.fieldKey === key);
      const override = fieldLabelOverrides?.[key];
      out.push((override && ml(override)) || (f ? ml(f.nameJson) : key));
    }
    for (const [key, vals] of Object.entries(pageFieldFilters)) {
      if (!vals || vals.length === 0) continue;
      const pf = pageFields.find((x: PageField) => x.fieldKey === key);
      out.push(pf ? ml(pf.nameJson) || key : key);
    }
    return out;
  }, [fieldFilters, pageFieldFilters, allFields, pageFields, fieldLabelOverrides, ml]);

  const queryKey = JSON.stringify(recordQuery);
  const recordsScopeKey = `${entityId}:${pageId ?? "none"}:${permPageId ?? "none"}:${groupByFieldKey ?? "none"}:${JSON.stringify(pageStatusScope ?? null)}`;
  const recordsRequestIdRef = useRef(0);
  const recordsStartedScopeRef = useRef<string | null>(null);
  const recordsLoadSubscriptionKeyRef = useRef<string | null>(null);
  const recordsLoadedSubscriptionKeyRef = useRef<string | null>(null);
  const subscriptionRefreshKeyRef = useRef<string | null>(null);
  const recordsResultKey = `${recordsScopeKey}:${queryKey}`;
  const projectionGeneration = `${recordsProjectionGeneration}`;
  const recordsPermissionScopeKey = useMemo(
    () =>
      JSON.stringify([
        ...allFields.map((field: Field) => [field.fieldKey, field.isActive, field.permissionsJson]),
        ...pageFields.map((field: PageField) => [field.fieldKey, field.isActive, field.permissionsJson]),
      ]),
    [allFields, pageFields],
  );
  const recordsRenderKey = `${recordsResultKey}:${recordsPermissionScopeKey}`;
  const recordsRenderKeyRef = useRef<string | null>(null);
  const recordsPermissionKeyRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (recordsRenderKeyRef.current == null) {
      recordsRenderKeyRef.current = recordsRenderKey;
      recordsPermissionKeyRef.current = recordsPermissionScopeKey;
      return;
    }
    if (recordsRenderKeyRef.current === recordsRenderKey) return;
    const permissionsChanged =
      recordsPermissionKeyRef.current != null &&
      recordsPermissionKeyRef.current !== recordsPermissionScopeKey;
    recordsRenderKeyRef.current = recordsRenderKey;
    recordsPermissionKeyRef.current = recordsPermissionScopeKey;
    if (pendingInlineWriteRef.current && pendingInlineWriteRef.current.scopeKey !== recordsRenderKey) {
      // The mutation cannot be aborted, but its response is no longer allowed
      // to touch the new page/filter/permission scope.
      pendingInlineWriteRef.current = null;
      setPendingInlineWriteKey(null);
      setPendingInlineDraft(null);
    }
    // Filter, pagination, sort, and view changes define a new row universe.
    // Unlike a same-query background refresh, the old rows must be withheld
    // before paint so a click cannot target a cell from the previous query.
    recordsRequestIdRef.current += 1;
    pageValuesRequestIdRef.current += 1;
    pageRelatedRequestIdRef.current += 1;
    entityRelatedRequestIdRef.current += 1;
    recordsStartedScopeRef.current = null;
    pendingRecordsPublicationRef.current = null;
    setPendingRecordsPublicationId(null);
    pageValuesStartedRequestRef.current = null;
    pageRelatedStartedRequestRef.current = null;
    entityRelatedStartedRequestRef.current = null;
    pageValuesSnapshotKeyRef.current = null;
    pageRelatedSnapshotKeyRef.current = null;
    entityRelatedSnapshotKeyRef.current = null;
    setRecords([]);
    setEditingCell(null);
    editingCellRef.current = null;
    activeCellDirtyRef.current = false;
    deferredRemoteRefreshRef.current = false;
    setConflictCell(null);
    setPageRecordValues([]);
    setPageValuesHydration(idlePageValuesHydration());
    setPageFormulaValues({});
    setRelatedColumns([]);
    setRelatedByRecord(new Map());
    setPageRelatedHydrationKey(null);
    setPageRelatedLoadingKey(null);
    setPageRelatedHydrationErrorKey(null);
    setEntityRelatedColumns([]);
    setEntityRelatedByRecord(new Map());
    setEntityRelatedHydrationKey(null);
    setEntityRelatedLoadingKey(null);
    setEntityRelatedHydrationErrorKey(null);
    setTotalsResultKey(null);
    setRecordsLoadError(null);
    // Group common values and sums belong to the query just as rows do.
    // Retention is only valid for a background refresh of that same scope.
    setGroups(null);
    setRowGroupMap({});
    setLoadedGroupSig(undefined);
    if (permissionsChanged) setRefreshTick((tick) => tick + 1);
  }, [recordsPermissionScopeKey, recordsRenderKey]);

  // Start each row-dependent read as soon as the authoritative records response
  // arrives. Calling the generated mutations here starts network work before
  // setRecords can mount the expensive table; the effects below only reconcile a
  // changed projection schema/generation that did not require a records query.
  const launchPageValuesHydration = useCallback(
    (rows: readonly EntityRecord[], generation: string, prefetched?: RecordQueryProjectionResult) => {
      const recordIds = rows.map((record) => record.id);
      const requestScopeKey = pageId == null ? null : pageValuesHydrationKey(pageId, recordIds);
      const requestKey = `${requestScopeKey ?? "none"}:${pageValuesSchemaKey}:${generation}:${pageValuesRetryTick}`;
      if (pageValuesStartedRequestRef.current === requestKey) return;
      pageValuesStartedRequestRef.current = requestKey;
      const requestId = ++pageValuesRequestIdRef.current;
      const snapshotKey = requestScopeKey == null ? null : `${requestScopeKey}:${pageValuesSchemaKey}`;
      const keepSnapshot = snapshotKey != null && pageValuesSnapshotKeyRef.current === snapshotKey;
      if (pageId == null || requestScopeKey == null) {
        setPageRecordValues([]);
        setPageValuesHydration(idlePageValuesHydration());
        pageValuesSnapshotKeyRef.current = null;
        return;
      }
      if (!keepSnapshot) {
        setPageRecordValues([]);
        pageValuesSnapshotKeyRef.current = null;
      }
      setPageRequiredDialog(null);
      setPageValuesHydration({ status: "loading", key: requestScopeKey, error: null });
      void projectionOrFetch(prefetched, () => runPageValuesQuery({ pageId, data: { recordIds } }))
        .then((result) => {
          if (requestId !== pageValuesRequestIdRef.current || pendingInlineWriteRef.current) return;
          const acknowledged = acknowledgedPageValuesRef.current;
          let authoritative = result;
          if (acknowledged?.snapshotKey === snapshotKey) {
            const incoming = result.find((row) => row.recordId === acknowledged.recordId);
            if (incoming && acknowledged.version >= incoming.version) {
              authoritative = result.map((row) =>
                row.recordId === acknowledged.recordId
                  ? {
                      ...row,
                      valuesJson: { ...(row.valuesJson ?? {}), ...acknowledged.valuesJson },
                      version: acknowledged.version,
                      fieldVersions: { ...row.fieldVersions, ...(acknowledged.fieldVersions ?? {}) },
                    }
                  : row,
              );
            } else if (incoming && incoming.version > acknowledged.version) {
              acknowledgedPageValuesRef.current = null;
            }
          }
          if (stagePendingProjection(generation, { pageValues: authoritative })) return;
          setPageRecordValues(authoritative);
          setPageValuesHydration({ status: "ready", key: requestScopeKey, error: null });
          pageValuesSnapshotKeyRef.current = snapshotKey;
        })
        .catch((error: unknown) => {
          if (requestId !== pageValuesRequestIdRef.current || pendingInlineWriteRef.current) return;
          if (abandonPendingProjection(generation, "pageValues")) return;
          // Keep the last successful same-scope values visible. The error
          // state remains explicit and blocks writes until a retry succeeds.
          if (!keepSnapshot) {
            setPageRecordValues([]);
            pageValuesSnapshotKeyRef.current = null;
          }
          setPageValuesHydration({
            status: "error",
            key: requestScopeKey,
            error: extractError(error) ?? t("records.pageValuesLoadError", "Не удалось загрузить значения полей страницы"),
          });
        });
    },
    [abandonPendingProjection, pageId, pageValuesSchemaKey, pageValuesRetryTick, runPageValuesQuery, stagePendingProjection, t],
  );
  const launchPageRelatedHydration = useCallback(
    (rows: readonly EntityRecord[], generation: string, prefetched?: RecordQueryProjectionResult) => {
      const recordIds = rows.map((record) => record.id);
      const hydrationKey = `${pageId ?? "none"}:${recordIds.join(",")}:${relationFieldsKey}`;
      const requestKey = `${hydrationKey}:${generation}`;
      if (pageRelatedStartedRequestRef.current === requestKey) return;
      pageRelatedStartedRequestRef.current = requestKey;
      const requestId = ++pageRelatedRequestIdRef.current;
      const keepSnapshot = pageRelatedSnapshotKeyRef.current === hydrationKey;
      if (pageId == null || !hasRelationFields || recordIds.length === 0) {
        setRelatedColumns([]);
        setRelatedByRecord(new Map());
        pageRelatedSnapshotKeyRef.current = hydrationKey;
        setPageRelatedLoadingKey(null);
        setPageRelatedHydrationErrorKey(null);
        setPageRelatedHydrationKey(hydrationKey);
        return;
      }
      if (!keepSnapshot) {
        setRelatedColumns([]);
        setRelatedByRecord(new Map());
        pageRelatedSnapshotKeyRef.current = null;
        setPageRelatedHydrationKey(null);
      }
      setPageRelatedLoadingKey(hydrationKey);
      setPageRelatedHydrationErrorKey(null);
      void projectionOrFetch(prefetched, () => fetchRelatedValues({ pageId, data: { recordIds } }))
        .then((res) => {
          if (requestId !== pageRelatedRequestIdRef.current || pendingInlineWriteRef.current) return;
          if (
            stagePendingProjection(generation, {
              pageRelated: { columns: res.columns, values: res.values },
            })
          ) {
            return;
          }
          setRelatedColumns(res.columns);
          const valuesByRecord = new Map<number, Map<string, PageRelatedValue>>();
          for (const value of res.values) {
            let values = valuesByRecord.get(value.recordId);
            if (!values) {
              values = new Map();
              valuesByRecord.set(value.recordId, values);
            }
            values.set(value.fieldKey, value);
          }
          setRelatedByRecord(valuesByRecord);
          pageRelatedSnapshotKeyRef.current = hydrationKey;
          setPageRelatedLoadingKey(null);
          setPageRelatedHydrationKey(hydrationKey);
        })
        .catch(() => {
          if (requestId !== pageRelatedRequestIdRef.current || pendingInlineWriteRef.current) return;
          if (abandonPendingProjection(generation, "pageRelated")) return;
          if (!keepSnapshot) {
            setRelatedColumns([]);
            setRelatedByRecord(new Map());
            pageRelatedSnapshotKeyRef.current = null;
          }
          setPageRelatedLoadingKey(null);
          setPageRelatedHydrationErrorKey(hydrationKey);
          setPageRelatedHydrationKey(hydrationKey);
        });
    },
    [abandonPendingProjection, fetchRelatedValues, hasRelationFields, pageId, relationFieldsKey, stagePendingProjection],
  );
  const launchEntityRelatedHydration = useCallback(
    (rows: readonly EntityRecord[], generation: string, prefetched?: RecordQueryProjectionResult) => {
      const recordIds = rows.map((record) => record.id);
      const hydrationKey = `${entityId}:${permPageId ?? "none"}:${recordIds.join(",")}:${entityRelationFieldsKey}`;
      const requestKey = `${hydrationKey}:${generation}`;
      if (entityRelatedStartedRequestRef.current === requestKey) return;
      entityRelatedStartedRequestRef.current = requestKey;
      const requestId = ++entityRelatedRequestIdRef.current;
      const keepSnapshot = entityRelatedSnapshotKeyRef.current === hydrationKey;
      if (!hasEntityRelationFields || recordIds.length === 0) {
        setEntityRelatedColumns([]);
        setEntityRelatedByRecord(new Map());
        entityRelatedSnapshotKeyRef.current = hydrationKey;
        setEntityRelatedLoadingKey(null);
        setEntityRelatedHydrationErrorKey(null);
        setEntityRelatedHydrationKey(hydrationKey);
        return;
      }
      if (!keepSnapshot) {
        setEntityRelatedColumns([]);
        setEntityRelatedByRecord(new Map());
        entityRelatedSnapshotKeyRef.current = null;
        setEntityRelatedHydrationKey(null);
      }
      setEntityRelatedLoadingKey(hydrationKey);
      setEntityRelatedHydrationErrorKey(null);
      void projectionOrFetch(prefetched, () => fetchEntityRelatedValues({ entityId, data: { recordIds, pageId: permPageId } }))
        .then((res) => {
          if (requestId !== entityRelatedRequestIdRef.current || pendingInlineWriteRef.current) return;
          if (
            stagePendingProjection(generation, {
              entityRelated: { columns: res.columns, values: res.values },
            })
          ) {
            return;
          }
          setEntityRelatedColumns(res.columns);
          const valuesByRecord = new Map<number, Map<string, PageRelatedValue>>();
          for (const value of res.values) {
            let values = valuesByRecord.get(value.recordId);
            if (!values) {
              values = new Map();
              valuesByRecord.set(value.recordId, values);
            }
            values.set(value.fieldKey, value);
          }
          setEntityRelatedByRecord(valuesByRecord);
          entityRelatedSnapshotKeyRef.current = hydrationKey;
          setEntityRelatedLoadingKey(null);
          setEntityRelatedHydrationKey(hydrationKey);
        })
        .catch(() => {
          if (requestId !== entityRelatedRequestIdRef.current || pendingInlineWriteRef.current) return;
          if (abandonPendingProjection(generation, "entityRelated")) return;
          if (!keepSnapshot) {
            setEntityRelatedColumns([]);
            setEntityRelatedByRecord(new Map());
            entityRelatedSnapshotKeyRef.current = null;
          }
          setEntityRelatedLoadingKey(null);
          setEntityRelatedHydrationErrorKey(hydrationKey);
          setEntityRelatedHydrationKey(hydrationKey);
        });
    },
    [abandonPendingProjection, entityId, entityRelationFieldsKey, fetchEntityRelatedValues, hasEntityRelationFields, permPageId, stagePendingProjection],
  );
  useEffect(
    () => () => {
      recordsRequestIdRef.current += 1;
      pageValuesRequestIdRef.current += 1;
      pageRelatedRequestIdRef.current += 1;
      entityRelatedRequestIdRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    if (!realtimeTick) return;
    const t = setTimeout(() => {
      setRefreshTick((t) => t + 1);
    }, 500);
    return () => clearTimeout(t);
  }, [realtimeTick]);

  useEffect(() => {
    const subscriptionKey = collab.subscriptionKey;
    if (!subscriptionKey) return;
    // A request that STARTED after this exact subscription became readable is
    // already an authoritative post-gap snapshot. If the current-scope request
    // started offline or under an older subscription, supersede it once. This
    // closes both the initial subscribe gap and reconnect gaps without adding a
    // duplicate query on the normal subscription-before-query path.
    if (recordsStartedScopeRef.current !== recordsScopeKey) return;
    if (
      recordsLoadSubscriptionKeyRef.current === subscriptionKey ||
      recordsLoadedSubscriptionKeyRef.current === subscriptionKey ||
      subscriptionRefreshKeyRef.current === subscriptionKey
    ) {
      return;
    }
    subscriptionRefreshKeyRef.current = subscriptionKey;
    setRefreshTick((tick) => tick + 1);
    setCollabReconnectRefreshes((count) => count + 1);
  }, [collab.subscriptionKey, recordsScopeKey]);

  // Prefer starting the first query after the live subscription is readable
  // (no reconciliation query needed), but never let a slow stream handshake
  // delay the table by more than a short bound. A query started without the
  // subscription is reconciled once by the subscription effect above.
  const [subscriptionWaitElapsedScope, setSubscriptionWaitElapsedScope] = useState<string | null>(null);
  useEffect(() => {
    if (hasLoadedRecords || !collab.subscriptionPending) return;
    const scope = recordsScopeKey;
    const timer = window.setTimeout(() => setSubscriptionWaitElapsedScope(scope), 300);
    return () => window.clearTimeout(timer);
  }, [collab.subscriptionPending, hasLoadedRecords, recordsScopeKey]);

  // Views, page fields, entity defaults, and the page's soft quick-filter all
  // contribute to recordQuery. Wait for that local metadata bootstrap instead
  // of issuing a throwaway broad query that is immediately superseded.
  const recordMetadataError =
    fieldsError || viewsError || entityError || (hasPage && pageFieldsError);
  const recordMetadataErrorDetail =
    fieldsLoadError ??
    viewsLoadError ??
    entityLoadError ??
    (hasPage ? pageFieldsLoadError : null);
  const recordsBootstrapReady =
    !recordMetadataError &&
    viewInitialized &&
    quickFilterSeeded &&
    !viewsLoading &&
    !fieldsLoading &&
    !pageFieldsLoading &&
    !entityLoading &&
    (hasLoadedRecords || !collab.subscriptionPending || subscriptionWaitElapsedScope === recordsScopeKey);

  const loadRecords = useCallback(async (manual = false) => {
    // A refresh triggered by the editor blur may race with the write start.
    // Let that read begin so its projection requests can be observed, but do
    // not advance any generation while a write owns the current snapshot.
    const writePendingAtStart = pendingInlineWriteRef.current != null;
    const requestId = writePendingAtStart
      ? recordsRequestIdRef.current
      : ++recordsRequestIdRef.current;
    // A newer records response supersedes any staged bundle and all of its
    // dependent reads. Retained snapshots stay mounted until the replacement
    // bundle settles; late responses from the superseded generation are ignored.
    if (!writePendingAtStart) {
      pendingRecordsPublicationRef.current = null;
      setPendingRecordsPublicationId(null);
      pageValuesRequestIdRef.current += 1;
      pageRelatedRequestIdRef.current += 1;
      entityRelatedRequestIdRef.current += 1;
    }
    if (!recordsBootstrapReady) return false;
    if (!canView) {
      if (requestId === recordsRequestIdRef.current) setRecordsLoading(false);
      return false;
    }
    const requestSubscriptionKey = collab.subscriptionKey;
    recordsStartedScopeRef.current = recordsScopeKey;
    recordsLoadSubscriptionKeyRef.current = requestSubscriptionKey;
    if (requestId === recordsRequestIdRef.current) {
      setRecordsLoading(true);
      // Keep the last successful same-query totals mounted. Scope changes
      // clear their key before paint; a refresh changes freshness, not layout.
      setRecordsLoadError(null);
    }
    const sigForFetch = queryKey;
    try {
      // Row-dependent reads are computed in the same request (same handlers and
      // permission boundary); each launcher falls back to its standalone read.
      const projections = {
        ...(pageId != null ? { pageValuesPageId: pageId } : {}),
        ...(pageId != null && hasRelationFields ? { pageRelatedPageId: pageId } : {}),
        ...(hasEntityRelationFields ? { entityRelated: permPageId == null ? {} : { pageId: permPageId } } : {}),
      };
      const res = await runQuery({
        entityId,
        data: {
          ...recordQuery,
          pageId: permPageId,
          ...(Object.keys(projections).length > 0 ? { projections } : {}),
        },
      });
      if (requestId !== recordsRequestIdRef.current) return false;
      if (!writePendingAtStart && pendingInlineWriteRef.current) return false;
      // Launch dependent page/relation reads before publishing rows. This preserves
      // progressive rendering without making passive effects wait behind a costly
      // first paint of a wide table.
      // The records response itself dispatches every dependent projection read.
      // Do not schedule a second manual generation after it resolves.
      const generationForFetch = `${requestId}`;
      const nextRecordIdsKey = res.data.map((record) => record.id).join(",");
      const currentRecordIdsKey = recordsSnapshotRef.current.map((record) => record.id).join(",");
      const sameRecordScope =
        recordsSnapshotRef.current.length > 0 &&
        nextRecordIdsKey === currentRecordIdsKey;
      const pageValuesSnapshotRetained =
        pageId == null ||
        pageValuesSnapshotKeyRef.current === `${pageId}:${nextRecordIdsKey}:${pageValuesSchemaKey}`;
      const pageRelationsSnapshotRetained =
        !hasRelationFields ||
        pageRelatedSnapshotKeyRef.current === `${pageId ?? "none"}:${nextRecordIdsKey}:${relationFieldsKey}`;
      const entityRelationsSnapshotRetained =
        !hasEntityRelationFields ||
        entityRelatedSnapshotKeyRef.current ===
          `${entityId}:${permPageId ?? "none"}:${nextRecordIdsKey}:${entityRelationFieldsKey}`;
      // If this is the same visible row universe and every configured
      // projection has a retained snapshot, keep the old row/formula bundle
      // mounted until all replacement projections resolve. This prevents a
      // new record value from being combined with an old relation/lookup value.
      const deferPublication =
        !writePendingAtStart &&
        sameRecordScope &&
        (pageId != null || hasRelationFields || hasEntityRelationFields) &&
        pageValuesSnapshotRetained &&
        pageRelationsSnapshotRetained &&
        entityRelationsSnapshotRetained;
      if (deferPublication) {
        pendingRecordsPublicationRef.current = {
          requestId,
          response: res,
          sigForFetch,
          subscriptionKey: requestSubscriptionKey,
          projectionGeneration: generationForFetch,
          pageValuesKey:
            pageId == null
              ? null
              : pageValuesHydrationKey(pageId, res.data.map((record) => record.id)),
          pageRelatedKey: `${pageId ?? "none"}:${nextRecordIdsKey}:${relationFieldsKey}`,
          entityRelatedKey: `${entityId}:${permPageId ?? "none"}:${nextRecordIdsKey}:${entityRelationFieldsKey}`,
          staged: {},
        };
        setPendingRecordsPublicationId(requestId);
      }
      launchPageValuesHydration(res.data, generationForFetch, res.projections?.pageValues);
      launchPageRelatedHydration(res.data, generationForFetch, res.projections?.pageRelated);
      launchEntityRelatedHydration(res.data, generationForFetch, res.projections?.entityRelated);
      if (writePendingAtStart || pendingInlineWriteRef.current) return false;
      if (deferPublication) {
        const previous = aggregateTopologyRef.current;
        const nextAssignments = (res as { rowGroups?: Record<string, string | null> }).rowGroups ?? {};
        if (sameAggregateTopology(previous.groups, res.groups ?? null, previous.rowGroupMap, nextAssignments)) {
          // These are complete server aggregates, not calculations over visible
          // rows. They do not depend on the pending cell-projection requests.
          // Group membership changes still wait for the atomic row bundle.
          setTotal(res.total);
          setNumericTotals(res.numericTotals ?? {});
          setGroups(res.groups ?? null);
          setTotalsResultKey(recordsResultKey);
        }
        return true;
      }
      pendingRecordsPublicationRef.current = null;
      setPendingRecordsPublicationId(null);
      setRecords(res.data);
      setRecordsProjectionGeneration(requestId);
      setTotal(res.total);
      setNumericTotals(res.numericTotals ?? {});
      setTotalsResultKey(recordsResultKey);
      setRecordsLoadError(null);
      setPageFormulaValues(res.pageFormulaValues ?? {});
      setGroups(res.groups ?? null);
      setRowGroupMap((res as { rowGroups?: Record<string, string | null> }).rowGroups ?? {});
      setLoadedGroupSig(sigForFetch);
      recordsLoadedSubscriptionKeyRef.current = requestSubscriptionKey;
      return true;
    } catch (err) {
      if (requestId !== recordsRequestIdRef.current) return false;
      // A failed same-query background refresh must not erase the last
      // successful table snapshot. The alert below makes the stale state
      // explicit while the rows remain stable and non-click-shifting.
      const errorMessage = extractError(err) ?? t("records.loadError", "Ошибка загрузки записей");
      setRecordsLoadError(errorMessage);
      toast({ title: t("records.loadError", "Ошибка загрузки записей"), description: errorMessage, variant: "destructive" });
      return false;
    } finally {
      if (requestId === recordsRequestIdRef.current) {
        setRecordsLoading(false);
        setHasLoadedRecords(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    canView,
    collab.subscriptionKey,
    entityId,
    entityRelationFieldsKey,
    hasEntityRelationFields,
    hasRelationFields,
    launchEntityRelatedHydration,
    launchPageRelatedHydration,
    launchPageValuesHydration,
    pageId,
    pageValuesSchemaKey,
    queryKey,
    permPageId,
    relationFieldsKey,
    recordsBootstrapReady,
    recordsResultKey,
    recordsScopeKey,
    runQuery,
  ]);

  useManualDataRefresh(async () => {
    // loadRecords dispatches the records response and every dependent projection
    // as one generation; scheduling a second manual projection tick here would
    // supersede the still-settling bundle and reintroduce mixed snapshots.
    await loadRecords(true);
  });

  useEffect(() => {
    void loadRecords();
    return () => {
      // Generated mutation requests cannot be aborted, so invalidate their
      // response token when query inputs change or this table unmounts.
      recordsRequestIdRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityId, queryKey, refreshTick, permPageId, recordsBootstrapReady]);

  const invalidate = () => {
    void invalidateEntityActivity(queryClient, entityId);
    queryClient.invalidateQueries({ queryKey: [`/api/entities/${entityId}/records`] });
    setRefreshTick((t) => t + 1);
  };
  const renderStatusFilesInput = (fieldKey: string, value: unknown, onChange: (v: unknown) => void, record: EntityRecord) => {
    const field = fields.find(f => f.fieldKey === fieldKey);
    if (!field) return null;
    if (isFilesField(field)) {
      return <FieldInput field={field} value={value as CellValue} onChange={onChange} allFields={fields}
        rowValues={record.valuesJson ?? {}} entityId={entityId} pageId={pageId ?? undefined} />;
    }
    // Required status fields: edit in form shape, hand the API shape back to the gate.
    return <FieldInput field={field} value={valueToForm(field, value)} userOptions={userOptions} allFields={fields}
      rowValues={record.valuesJson ?? {}} entityId={entityId} pageId={pageId ?? undefined}
      onChange={raw => onChange(field.fieldType === "boolean" ? Boolean(raw)
        : raw === "" || raw === undefined || raw === null ? null
        : ["number", "user", "percent"].includes(field.fieldType) ? Number(raw) : raw)} />;
  };
  const transferGate = useRecordTransferGate(entityId, permPageId, () => {
    invalidate();
    // The source record's version/status changed server-side: close a stale editor.
    recordDialogRef.current?.setState(current => current.dialogOpen && current.editing ? { ...current, dialogOpen: false, dialogRelationEditing: false } : current);
  }, renderStatusFilesInput);
  const docsGate = useStatusDocumentsGate({
    statuses,
    pageId: permPageId,
    renderFilesInput: renderStatusFilesInput,
    onSaved: () => { invalidate(); scheduleAutomationRefresh(); },
  });
  const invalidateFields = () => {
    queryClient.invalidateQueries({ queryKey: [`/api/entities/${entityId}/fields`] });
  };
  const invalidatePageFields = () => {
    if (pageId != null) {
      queryClient.invalidateQueries({ queryKey: [`/api/pages/${pageId}/fields`] });
    }
  };

  // Resolve related-column values for the currently visible records. Re-runs when
  // the visible record set, the relation field config, or a write (refreshTick)
  // changes. The server applies the full RBAC boundary, so values here are safe
  // to render as-is.
  const recordIdsKey = records.map((r: EntityRecord) => r.id).join(",");
  const pageValuesScopeKey = pageId == null
    ? null
    : pageValuesHydrationKey(pageId, records.map((record: EntityRecord) => record.id));
  // A same-scope refresh keeps the last successful page-value snapshot mounted.
  // It remains a valid CAS base while the replacement request is loading; only
  // an initial/unknown scope or an explicit failure blocks scalar writes.
  const retainedPageValuesSnapshotReady =
    pageValuesScopeKey != null &&
    pageValuesHydration.status === "loading" &&
    pageValuesHydration.key === pageValuesScopeKey &&
    pageValuesSnapshotKeyRef.current === `${pageValuesScopeKey}:${pageValuesSchemaKey}`;
  const pageLocalWritesReady =
    canWritePageValues(pageValuesHydration, pageValuesScopeKey) || retainedPageValuesSnapshotReady;
  const guardPageLocalWrite = (write: () => void): boolean => {
    if (retainedPageValuesSnapshotReady) {
      write();
      return true;
    }
    const written = runPageValueWrite(pageValuesHydration, pageValuesScopeKey, write);
    if (!written) {
      toast({
        title: t("records.pageValuesNotReady", "Поля страницы ещё не загружены"),
        description:
          pageValuesHydration.status === "error"
            ? pageValuesHydration.error
            : t("records.pageValuesWait", "Дождитесь загрузки значений страницы и повторите попытку."),
        variant: "destructive",
      });
    }
    return written;
  };
  const hasWritablePageValueFields = pageFields.some((field: PageField) =>
    field.fieldType !== "function" &&
    field.fieldType !== "relation" &&
    field.fieldType !== "lookup" &&
    !pageFieldReadOnly(field) &&
    (field.fieldType !== "page_ref" || pageRefEditable(field)));
  useEffect(() => {
    if (!hasLoadedRecords) return;
    launchPageValuesHydration(records, projectionGeneration);
  }, [
    hasLoadedRecords,
    launchPageValuesHydration,
    pageValuesSchemaKey,
    pageValuesRetryTick,
    projectionGeneration,
    recordIdsKey,
  ]);
  const expectedPageRelatedHydrationKey = `${pageId ?? "none"}:${recordIdsKey}:${relationFieldsKey}`;
  useEffect(() => {
    if (!hasLoadedRecords) return;
    launchPageRelatedHydration(records, projectionGeneration);
  }, [
    hasLoadedRecords,
    launchPageRelatedHydration,
    projectionGeneration,
    recordIdsKey,
    relationFieldsKey,
  ]);

  // Entity relation FIELDS: resolve their live values via the entity-keyed
  // endpoint (independent of the page-field relation fetch above).
  const expectedEntityRelatedHydrationKey =
    `${entityId}:${permPageId ?? "none"}:${recordIdsKey}:${entityRelationFieldsKey}`;
  useEffect(() => {
    if (!hasLoadedRecords) return;
    launchEntityRelatedHydration(records, projectionGeneration);
  }, [
    entityRelationFieldsKey,
    hasLoadedRecords,
    launchEntityRelatedHydration,
    projectionGeneration,
    recordIdsKey,
  ]);

  const pageValuesProjectionState: ProjectionSnapshotState = projectionSnapshotState(
    pageValuesSnapshotKeyRef.current,
    pageValuesScopeKey == null ? null : `${pageValuesScopeKey}:${pageValuesSchemaKey}`,
    pageValuesHydration.status === "loading",
    pageValuesHydration.status === "error",
  );
  const pageRelationsProjectionState: ProjectionSnapshotState = projectionSnapshotState(
    pageRelatedSnapshotKeyRef.current,
    expectedPageRelatedHydrationKey,
    pageRelatedLoadingKey === expectedPageRelatedHydrationKey,
    pageRelatedHydrationErrorKey === expectedPageRelatedHydrationKey,
  );
  const entityRelationsProjectionState: ProjectionSnapshotState = projectionSnapshotState(
    entityRelatedSnapshotKeyRef.current,
    expectedEntityRelatedHydrationKey,
    entityRelatedLoadingKey === expectedEntityRelatedHydrationKey,
    entityRelatedHydrationErrorKey === expectedEntityRelatedHydrationKey,
  );
  // A matching snapshot stays visible during a background request. Only a
  // missing snapshot renders a loading/unavailable cell; stale snapshots get
  // an explicit banner but never replace known values with a spinner.
  const pageValuesPending = pageId != null && pageValuesProjectionState === "missing";
  const pageValuesUnavailable =
    pageId != null &&
    pageValuesProjectionState === "missing" &&
    pageValuesHydration.status === "error";
  const pageValuesStale = pageId != null && pageValuesProjectionState === "stale";
  const pageRelationsPending =
    hasRelationFields && records.length > 0 && pageRelationsProjectionState === "missing";
  const pageRelationsUnavailable =
    records.length > 0 &&
    pageRelationsProjectionState === "missing" &&
    pageRelatedHydrationErrorKey === expectedPageRelatedHydrationKey;
  const pageRelationsStale =
    hasRelationFields && records.length > 0 && pageRelationsProjectionState === "stale";
  const entityRelationsPending =
    hasEntityRelationFields && records.length > 0 && entityRelationsProjectionState === "missing";
  const entityRelationsUnavailable =
    records.length > 0 &&
    entityRelationsProjectionState === "missing" &&
    entityRelatedHydrationErrorKey === expectedEntityRelatedHydrationKey;
  const entityRelationsStale =
    hasEntityRelationFields && records.length > 0 && entityRelationsProjectionState === "stale";
  // Type metadata is a permission-scoped projection too. Compare the exact
  // scope synchronously, rather than trusting old columns until an effect runs.
  const directEntityFormulaTypes = useMemo(() => {
    const result = new Map<string, string>();
    for (const formula of allFields) {
      if (formula.fieldType !== "function") continue;
      const type = directEntityFormulaResultType({
        formula, entityId, entityFields: allFields, pageFields,
        entityRelatedColumns: entityRelatedHydrationKey === expectedEntityRelatedHydrationKey
          ? entityRelatedColumns : [],
      });
      if (type) result.set(formula.fieldKey, type);
    }
    return result;
  }, [allFields, entityId, pageFields, entityRelatedColumns, entityRelatedHydrationKey, expectedEntityRelatedHydrationKey]);
  const directPageFormulaTypes = useMemo(() => {
    const result = new Map<string, string>();
    for (const formula of pageFields) {
      if (formula.fieldType !== "function") continue;
      const type = directEntityFormulaResultType({
        formula, entityId, entityFields: allFields, pageFields,
        entityRelatedColumns: entityRelatedHydrationKey === expectedEntityRelatedHydrationKey
          ? entityRelatedColumns : [],
      });
      if (type) result.set(formula.fieldKey, type);
    }
    return result;
  }, [allFields, entityId, pageFields, entityRelatedColumns, entityRelatedHydrationKey, expectedEntityRelatedHydrationKey]);
  // Do not evaluate a formula from a partial page/relation snapshot. A formula
  // can reference any projected field (including indirectly through another
  // formula), so it is safer and faster to show its explicit pending state.
  const rowProjectionsPending = pageValuesPending || pageRelationsPending || entityRelationsPending;
  const rowProjectionsUnavailable =
    pageValuesUnavailable || pageRelationsUnavailable || entityRelationsUnavailable;
  const rowProjectionsStale = pageValuesStale || pageRelationsStale || entityRelationsStale;
  const rowProjectionsReady = !rowProjectionsPending && !rowProjectionsUnavailable;
  const pendingProjectionBundle = pendingRecordsPublicationRef.current;
  const projectionBundleReady =
    pendingProjectionBundle != null
      ? (pageId == null || pendingProjectionBundle.staged.pageValues != null) &&
        (!hasRelationFields || pendingProjectionBundle.staged.pageRelated != null) &&
        (!hasEntityRelationFields || pendingProjectionBundle.staged.entityRelated != null)
      : (pageId == null || pageValuesProjectionState === "ready") &&
        (!hasRelationFields || pageRelationsProjectionState === "ready") &&
        (!hasEntityRelationFields || entityRelationsProjectionState === "ready");

  // Background records responses that share the current row universe are
  // published atomically with their replacement projections. Initial rows
  // still publish immediately above so their dependent cells can show the
  // normal progressive loading state.
  useEffect(() => {
    const pending = pendingRecordsPublicationRef.current;
    if (pendingInlineWriteRef.current) return;
    if (!pending || pendingRecordsPublicationId !== pending.requestId) return;
    if (pending.requestId !== recordsRequestIdRef.current || !projectionBundleReady) return;
    pendingRecordsPublicationRef.current = null;
    setPendingRecordsPublicationId(null);
    const { response } = pending;
    if (pending.staged.pageValues != null) {
      setPageRecordValues(pending.staged.pageValues);
      pageValuesSnapshotKeyRef.current =
        pageId == null
          ? null
          : `${pageId}:${response.data.map((record) => record.id).join(",")}:${pageValuesSchemaKey}`;
      setPageValuesHydration({
        status: "ready",
        key: pageValuesHydrationKey(pageId!, response.data.map((record) => record.id)),
        error: null,
      });
    }
    if (pending.staged.pageRelated != null) {
      const valuesByRecord = new Map<number, Map<string, PageRelatedValue>>();
      for (const value of pending.staged.pageRelated.values) {
        let values = valuesByRecord.get(value.recordId);
        if (!values) {
          values = new Map();
          valuesByRecord.set(value.recordId, values);
        }
        values.set(value.fieldKey, value);
      }
      setRelatedColumns(pending.staged.pageRelated.columns);
      setRelatedByRecord(valuesByRecord);
      pageRelatedSnapshotKeyRef.current =
        `${pageId ?? "none"}:${response.data.map((record) => record.id).join(",")}:${relationFieldsKey}`;
      setPageRelatedLoadingKey(null);
      setPageRelatedHydrationErrorKey(null);
      setPageRelatedHydrationKey(pageRelatedSnapshotKeyRef.current);
    }
    if (pending.staged.entityRelated != null) {
      const valuesByRecord = new Map<number, Map<string, PageRelatedValue>>();
      for (const value of pending.staged.entityRelated.values) {
        let values = valuesByRecord.get(value.recordId);
        if (!values) {
          values = new Map();
          valuesByRecord.set(value.recordId, values);
        }
        values.set(value.fieldKey, value);
      }
      setEntityRelatedColumns(pending.staged.entityRelated.columns);
      setEntityRelatedByRecord(valuesByRecord);
      entityRelatedSnapshotKeyRef.current =
        `${entityId}:${permPageId ?? "none"}:${response.data.map((record) => record.id).join(",")}:${entityRelationFieldsKey}`;
      setEntityRelatedLoadingKey(null);
      setEntityRelatedHydrationErrorKey(null);
      setEntityRelatedHydrationKey(entityRelatedSnapshotKeyRef.current);
    }
    setRecords(response.data);
    setRecordsProjectionGeneration(pending.requestId);
    setTotal(response.total);
    setNumericTotals(response.numericTotals ?? {});
    setTotalsResultKey(recordsResultKey);
    setRecordsLoadError(null);
    setPageFormulaValues(response.pageFormulaValues ?? {});
    setGroups(response.groups ?? null);
    setRowGroupMap((response as { rowGroups?: Record<string, string | null> }).rowGroups ?? {});
    setLoadedGroupSig(pending.sigForFetch);
    recordsLoadedSubscriptionKeyRef.current = pending.subscriptionKey;
  }, [
    entityId,
    entityRelationFieldsKey,
    pageId,
    pageValuesSchemaKey,
    pendingProjectionRevision,
    pendingRecordsPublicationId,
    permPageId,
    projectionBundleReady,
    recordsResultKey,
    relationFieldsKey,
  ]);

  const totalsAuthoritative = totalsResultKey === recordsResultKey;
  const renderProjectionState = useCallback((state: "pending" | "unavailable") => (
    <span
      data-testid="record-projection-state"
      data-state={state}
      className={cn(
        "inline-flex items-center gap-1 text-xs",
        state === "pending" ? "text-slate-400" : "text-amber-600",
      )}
      title={
        state === "pending"
          ? t("records.projectionLoading", "Загрузка…")
          : t("records.projectionUnavailable", "Значение недоступно")
      }
    >
      {state === "pending" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
      {state === "pending"
        ? t("records.projectionLoading", "Загрузка…")
        : t("records.projectionUnavailable", "Значение недоступно")}
    </span>
  ), [t]);

  const reorderFieldsMutation = useReorderFields({
    mutation: {
      onSuccess: () => {
        invalidateFields();
        queryClient.invalidateQueries({ queryKey: getGetEntityQueryKey(entityId) });
        queryClient.invalidateQueries({ queryKey: getListEntitiesQueryKey() });
      },
      onError: () => toast({ title: t("records.reorderColumnError", "Ошибка изменения порядка колонок"), variant: "destructive" }),
    },
  });

  const updateStatusConfigMutation = useUpdateEntity({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetEntityQueryKey(entityId) });
        queryClient.invalidateQueries({ queryKey: getListEntitiesQueryKey() });
        toast({ title: t("records.statusConfigSaved", "Настройки статуса сохранены") });
      },
      onError: (err) =>
        toast({
          title: t("records.statusConfigSaveError", "Не удалось сохранить настройки статуса"),
          description: extractError(err),
          variant: "destructive",
        }),
    },
  });

  const saveStatusConfig = () => {
    updateStatusConfigMutation.mutate({
      id: entityId,
      data: {
        statusNameJson: statusConfigName,
        statusManualEditPolicy: statusConfigPolicy,
        statusManualEditUserIds: statusConfigPolicy === "disabled_users" ? statusConfigUserIds : [],
      },
    });
  };

  const moveColumn = (list: Field[], index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    const reordered = [...list];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    reorderFieldsMutation.mutate({
      data: {
        entityId,
        items: reordered.map((f, i) => ({ id: f.id, sortOrder: i + 1 })),
      },
    });
  };

  const moveEntityColumn = (
    list: Array<{ kind: "entity"; field: Field } | { kind: "status" }>,
    index: number,
    direction: -1 | 1,
  ) => {
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    const reordered = [...list];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    reorderFieldsMutation.mutate({
      data: {
        entityId,
        items: reordered.map((col, i) => ({
          id: col.kind === "status" ? STATUS_COLUMN_KEY : col.field.id,
          sortOrder: i + 1,
        })),
      },
    });
  };

  const reorderPageFieldsMutation = useReorderPageFields({
    mutation: {
      onSuccess: () => {
        if (pageId != null) queryClient.invalidateQueries({ queryKey: getListPageFieldsQueryKey(pageId) });
      },
      onError: () => toast({ title: t("records.reorderColumnError", "Ошибка изменения порядка колонок"), variant: "destructive" }),
    },
  });

  const movePageColumn = (list: PageField[], index: number, direction: -1 | 1) => {
    if (pageId == null) return;
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    const reordered = [...list];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    reorderPageFieldsMutation.mutate({
      data: {
        pageId,
        items: reordered.map((f, i) => ({ id: f.id, sortOrder: i + 1 })),
      },
    });
  };

  const handleViewChange = (value: string) => {
    setSelectedViewId(value);
    setPage(1);
  };

  const createMutation = useCreateEntityRecord({
    mutation: {
      onSuccess: (created) => { const assigned = assignedAutoNumbers(created, allFields); toast({ title: t("records.created", "Запись создана"), description: assigned ? `${t("numbering.assigned", numberingStrings(lang).assigned)}: ${assigned}` : undefined }); closeRecordDialog(); setAddingRow(false); setNewRowProjectedValues(new Map()); invalidate(); },
      onError: (err) => toast({ title: t("records.createError", "Ошибка создания записи"), description: extractError(err), variant: "destructive" }),
    },
  });
  // Dedicated mutation for inline cell/status edits — quietly refreshes (no success toast spam).
  const cellUpdateMutation = useUpdateRecord();
  // Status changes can trigger background automations that write additional
  // fields. Keep their mutation separate so ordinary inline edits do not incur
  // the delayed refetches needed to observe those automation results.
  const statusUpdateMutation = useUpdateRecord();
  const viewStatusMutation = useUpdateRecord();
  const updateMutation = useUpdateRecord({
    mutation: {
      onSuccess: () => { toast({ title: t("records.updated", "Запись обновлена") }); closeRecordDialog(); invalidate(); },
      onError: (err) => toast({
        title: (err as { status?: number })?.status === 409
          ? t("collaboration.conflict", "Данные изменились на сервере")
          : t("records.updateError", "Ошибка обновления"),
        description: extractError(err),
        variant: "destructive",
      }),
    },
  });
  const deleteMutation = useDeleteRecord({
    mutation: {
      onSuccess: () => { toast({ title: t("records.deleted", "Запись удалена") }); setToDelete(null); invalidate(); },
      onError: (err) => toast({
        title: (err as { status?: number })?.status === 409
          ? t("collaboration.conflict", "Данные изменились на сервере")
          : t("records.deleteError", "Ошибка удаления записи"),
        description: extractError(err),
        variant: "destructive",
      }),
    },
  });
  const archiveMutation = useArchiveRecord({
    mutation: {
      onSuccess: () => { toast({ title: t("records.archived", "Запись отправлена в архив") }); invalidate(); },
      onError: (err) => toast({
        title: (err as { status?: number })?.status === 409
          ? t("collaboration.conflict", "Данные изменились на сервере")
          : t("records.archiveError", "Ошибка архивации"),
        description: extractError(err),
        variant: "destructive",
      }),
    },
  });
  const unarchiveMutation = useUnarchiveRecord({
    mutation: {
      onSuccess: () => { toast({ title: t("records.unarchived", "Запись восстановлена из архива") }); invalidate(); },
      onError: (err) => toast({
        title: (err as { status?: number })?.status === 409
          ? t("collaboration.conflict", "Данные изменились на сервере")
          : t("records.unarchiveError", "Ошибка восстановления"),
        description: extractError(err),
        variant: "destructive",
      }),
    },
  });
  const bulkMutation = useBulkRecordsAction({
    mutation: {
      onSuccess: (resp) => {
        const ok = resp.successIds?.length ?? 0;
        const failed = resp.failedIds?.length ?? 0;
        toast({
          title: `${t("records.bulkDone", "Обработано записей")}: ${ok}`,
          ...(failed > 0
            ? { description: `${t("records.bulkFailed", "Не удалось (нет прав или запись не найдена)")}: ${failed}`, variant: "destructive" as const }
            : {}),
        });
        setSelectedIds(new Set());
        setBulkConfirm(null);
        invalidate();
      },
      onError: (err) => {
        setBulkConfirm(null);
        toast({
          title: (err as { status?: number })?.status === 409
            ? t("collaboration.conflict", "Данные изменились на сервере")
            : t("records.bulkError", "Ошибка массового действия"),
          description: extractError(err),
          variant: "destructive",
        });
      },
    },
  });
  const finishBulkFieldUpdate = (updatedCount: number) => {
    toast({
      title: t("records.bulkFieldUpdated", "Поле изменено"),
      description: `${t("records.bulkDone", "Обработано записей")}: ${updatedCount}`,
    });
    setBulkEditOpen(false);
    setBulkEditFieldToken("");
    setBulkEditValue("");
    setBulkEditClear(false);
    setSelectedIds(new Set());
    invalidate();
    if (pageId != null) {
      queryClient.invalidateQueries({ queryKey: [`/api/pages/${pageId}/record-values`] });
    }
    for (const sourcePageId of pageRefSourcePageIds) {
      queryClient.invalidateQueries({ queryKey: [`/api/pages/${sourcePageId}/record-values`] });
    }
    scheduleAutomationRefresh();
  };
  const bulkFieldError = (err: unknown) =>
    toast({
      title: (err as { status?: number })?.status === 409
        ? t("collaboration.conflict", "Данные изменились на сервере")
        : t("records.bulkFieldError", "Не удалось изменить выбранные записи"),
      description: bulkErrorLabel(
        err, extractError(err), records, selectedIds,
        displayFields.filter(field => effFieldAccess(field) !== "hidden"),
        t("records.row", "Строка"),
      ),
      variant: "destructive",
    });
  const bulkEntityFieldMutation = useBulkUpdateRecordField({
    mutation: {
      onSuccess: (resp) => finishBulkFieldUpdate(resp.updatedIds.length),
      onError: bulkFieldError,
    },
  });
  const bulkPageFieldMutation = useBulkSetPageRecordFieldValues({
    mutation: {
      onSuccess: (resp) => finishBulkFieldUpdate(resp.updatedIds.length),
      onError: bulkFieldError,
    },
  });
  const mergeMutation = useMergeRecords({
    mutation: {
      onSuccess: (resp) => {
        toast({
          title: t("records.mergeDone", "Записи объединены"),
          description: `${t("records.mergeMovedLinks", "Перенесено связей")}: ${resp.movedLinks}, ${t("records.mergeFilledFields", "заполнено полей")}: ${resp.filledFields}`,
        });
        setMergeOpen(false);
        setMergeTargetId(null);
        setSelectedIds(new Set());
        invalidate();
      },
      onError: (err) => {
        toast({ title: t("records.mergeError", "Ошибка объединения"), description: extractError(err), variant: "destructive" });
      },
    },
  });
  const openCreate = () => {
    editingVersionRef.current = undefined;
    const initial: FormState = {};
    for (const f of fields) initial[f.fieldKey] = initialForField(f, appSettings?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE);
    // Preselect the default status — but if it is hidden from this role's picker,
    // leave it unset so the server assigns the (hidden) default itself instead of
    // rejecting an explicit forbidden statusId.
    const def = pageStatusScope
      ? statuses.find(s => s.isDefault && !hiddenStatusIds.has(s.id)) ?? statuses.find(s => !hiddenStatusIds.has(s.id))
      : statuses.find((s: Status) => s.isDefault);
    recordDialogRef.current?.setState({ ...emptyRecordDialog, dialogOpen: true, form: initial,
      statusId: def && !hiddenStatusIds.has(def.id) ? String(def.id) : NO_STATUS });
  };

  const openView = (record: EntityRecord) => {
    openEdit(record, true);
  };

  const openEdit = (record: EntityRecord, viewing = false, relatedField?: string) => {
    editingVersionRef.current = record.version;
    const initial: FormState = {};
    const values = (record.valuesJson ?? {}) as Record<string, unknown>;
    for (const f of fields) initial[f.fieldKey] = valueToForm(f, values[f.fieldKey]);
    recordDialogRef.current?.setState({ ...emptyRecordDialog, dialogOpen: true, editing: record,
      viewing, relatedField, form: initial, statusId: record.statusId != null ? String(record.statusId) : NO_STATUS });
  };

  // Deep-link support: a `?record=<id>` query param (e.g. from a dashboard
  // table widget) opens that record's edit dialog, then is stripped so a
  // refresh/back doesn't reopen it.
  const deepLinkSearch = useSearch();
  const [location, navigate] = useLocation();
  const deepLinkId = useMemo(() => {
    const raw = new URLSearchParams(deepLinkSearch).get("record") ?? new URLSearchParams(deepLinkSearch).get("recordId");
    const n = raw ? Number(raw) : NaN;
    return Number.isInteger(n) && n > 0 ? n : null;
  }, [deepLinkSearch]);
  const { data: deepLinkRecord } = useGetRecord(deepLinkId ?? 0, {
    query: { enabled: deepLinkId != null && canView, queryKey: getGetRecordQueryKey(deepLinkId ?? 0) },
  });
  const handledDeepLinkRef = useRef<number | null>(null);
  useEffect(() => {
    if (deepLinkId == null) {
      handledDeepLinkRef.current = null;
      return;
    }
    if (handledDeepLinkRef.current === deepLinkId) return;
    // Wait for field metadata before opening: openEdit() seeds the form from
    // `fields`, so opening too early would produce an empty/mis-initialized form.
    if (fieldsLoading || fields.length === 0) return;
    if (deepLinkRecord && deepLinkRecord.id === deepLinkId) {
      handledDeepLinkRef.current = deepLinkId;
      openEdit(deepLinkRecord);
      // Strip only the deep-link params (`record` and server-style `recordId`).
      const params = new URLSearchParams(deepLinkSearch);
      params.delete("record");
      params.delete("recordId");
      const qs = params.toString();
      navigate(qs ? `${location}?${qs}` : location, { replace: true });
    }
  }, [deepLinkId, deepLinkRecord, deepLinkSearch, fieldsLoading, fields, location, navigate]);

  // Resolve a relation field's dependent (cascading) gating from a draft form
  // (modal `form` or inline `newRow`): a relation parent contributes its selected
  // linked record id, any other parent its scalar value (both as a string).
  const relCreateDepInfo = (
    field: Field,
    src: FormState,
    recordId?: number,
  ): { dependent: boolean; parentValue: string | null; relatedFilterFieldKey: string | null } => {
    const dep = field.dependencyConfigJson;
    const dependent = !!(dep?.dependsOnFieldKey && dep?.relatedFilterFieldKey);
    let parentValue: string | null = null;
    if (dependent && dep?.dependsOnFieldKey) {
      const raw = src[dep.dependsOnFieldKey];
      if (raw != null && raw !== "") {
        // CREATE flow keeps a relation parent's picked id (and scalar parents) in
        // the form snapshot.
        parentValue = String(raw);
      } else {
        // EDIT flow: a relation parent's link is not part of valuesJson/form — read
        // it from the loaded per-record relation links.
        const parentField = fields.find((x) => x.fieldKey === dep.dependsOnFieldKey);
        if (parentField?.fieldType === "relation" && recordId != null) {
          const pid = entityRelatedByRecord.get(recordId)?.get(dep.dependsOnFieldKey)?.linkedRecordId;
          parentValue = pid == null ? null : String(pid);
        }
      }
    }
    return { dependent, parentValue, relatedFilterFieldKey: dep?.relatedFilterFieldKey ?? null };
  };

  const runCardSaveAutomations = useCardSaveAutomations(entityId);
  const handleSubmit = ({ dialogRelationEditing, form, statusId, editing, statusDirty }: RecordDialogState) => {
    if (dialogRelationEditing) return;
    // Only send fields the user can see; hidden/view-only are preserved server-side.
    const valuesJson = formToValues(
      visibleFormFields.filter((f: Field) => effFieldAccess(f) === "edit"),
      form,
      !!editing,
    );
    const statusValue = statusId === NO_STATUS ? null : Number(statusId);
    if (editing) {
      void (async () => {
        try {
          if (editingVersionSyncRef.current) await editingVersionSyncRef.current;
          await updateMutation.mutateAsync({
            id: editing.id,
            data: {
              valuesJson,
              ...(statusManualEditable && statusDirty ? { statusId: statusValue } : {}),
              pageId: permPageId,
              expectedVersion: editingVersionRef.current ?? editing.version,
            },
          });
          // Re-check Drive file names against the FINAL saved values (best-effort).
          if (await maybeRenameDriveFiles({ recordId: editing.id, fields, values: valuesJson, uploaderEmail: user?.email, pageId: permPageId })) invalidate();
          if (await runCardSaveAutomations(editing.id)) invalidate();
        } catch {
          // errors surfaced via mutation onError toasts
        }
      })();
    } else {
      void (async () => {
        // Child rows typed in the new card (e.g. quote products) are saved
        // right after the parent exists, in the reopened card.
        const childDrafts = takeCreateDrafts(entityId);
        try {
          const created = await createMutation.mutateAsync({
            entityId,
            data: { ...buildCreateData(valuesJson, statusValue, statusManualEditable && statusDirty),
              relationSelections: draftRelationSelections(fields.filter(f => effFieldAccess(f) === "edit"), form) },
          });
          if (created?.id != null) {
            setRefreshTick(x => x + 1);
            if (await maybeRenameDriveFiles({ recordId: created.id, fields, values: valuesJson, uploaderEmail: user?.email, pageId: permPageId })) invalidate();
            // Child rows (e.g. quote products) can only be created once the
            // parent exists. Keep working in the same card: reopen the new
            // record for editing so "Добавить строку" is available at once.
            const hasChildRows = canUpdate && fields.some((f: Field) => f.isActive && f.fieldType === "relation"
              && f.relationConfigJson?.selectionMode === "multiple" && f.relationConfigJson?.allowCreate !== false
              && effFieldAccess(f) !== "hidden");
            if (hasChildRows) {
              claimCreateDrafts(childDrafts, created.id);
              try {
                const fresh = await getRecord(created.id);
                openEdit(fresh as EntityRecord);
                toast({ title: t("records.createdAddChildren", "Запись создана — теперь можно добавить строки (например, товары)") });
              } catch { /* the record list still shows the new record */ }
            }
          }
        } catch {
          // errors surfaced via mutation onError toasts; the card stays open with its rows
          restoreCreateDrafts(childDrafts);
        }
      })();
    }
  };

  // Inline editing is available outside setup mode for users who can update records.
  const inlineEditEnabled = canUpdate && !setupMode;

  // Coerce a raw form value into the JSON shape the API expects for one field.
  // Empty string is sent verbatim to clear an optional field (server drops empties).
  const cellValueForPayload = (field: Field, raw: CellValue): unknown => {
    if (field.fieldType === "boolean") return Boolean(raw);
    if (raw === "" || raw === undefined || raw === null) return "";
    if (field.fieldType === "number") return Number(raw);
    if (field.fieldType === "user") return Number(raw);
    return raw;
  };
  const selectedBulkEditableField =
    bulkEditableFields.find((candidate) => candidate.token === bulkEditFieldToken) ?? null;
  const selectedBulkPageWriteBlocked =
    selectedBulkEditableField?.kind === "page" && !pageLocalWritesReady;
  const bulkFieldMutationPending =
    bulkEntityFieldMutation.isPending || bulkPageFieldMutation.isPending;
  const bulkFieldValueMissing =
    !bulkEditClear &&
    (bulkEditValue === "" || bulkEditValue === undefined || bulkEditValue === null);
  const submitBulkFieldUpdate = () => {
    if (bulkEditFieldToken === "system:status") {
      if (!statusManualEditable || !canUpdate || !bulkStatusOptions.some(status => status.id === Number(bulkEditValue))) return;
      bulkEntityFieldMutation.mutate({
        data: {
          entityId, statusId: Number(bulkEditValue), recordIds: [...selectedIds],
          ...(permPageId != null ? { pageId: permPageId } : {}),
          expectedVersions: Object.fromEntries(records.filter(record => selectedIds.has(record.id)).map(record => [record.id, record.version])),
        },
      });
      return;
    }
    if (!selectedBulkEditableField) return;
    if (
      selectedBulkEditableField.kind === "page" &&
      !guardPageLocalWrite(() => {})
    ) return;
    const nextValue = bulkEditClear
      ? null
      : cellValueForPayload(selectedBulkEditableField.field, bulkEditValue);
    if (selectedBulkEditableField.kind === "entity") {
      bulkEntityFieldMutation.mutate({
        data: {
          entityId,
          fieldKey: selectedBulkEditableField.field.fieldKey,
          value: nextValue,
          recordIds: [...selectedIds],
          ...(permPageId != null ? { pageId: permPageId } : {}),
          expectedVersions: Object.fromEntries(
            records.filter((record) => selectedIds.has(record.id)).map((record) => [record.id, record.version]),
          ),
        },
      });
      return;
    }
    if (pageId == null) return;
    const expectedVersions = Object.fromEntries(
      [...selectedIds].flatMap((recordId) => {
        const pageState = pageValuesByRecord.get(recordId);
        const fieldKey =
          selectedBulkEditableField.pageField?.fieldKey ??
          selectedBulkEditableField.field.fieldKey;
        const version =
          selectedBulkEditableField.pageField?.fieldType === "page_ref"
            ? pageState?.fieldVersions[fieldKey]
            : pageState?.version;
        return version == null ? [] : [[recordId, version]];
      }),
    );
    if (Object.keys(expectedVersions).length !== selectedIds.size) {
      toast({
        title: t("records.pageValuesNotReady", "Поля страницы ещё не загружены"),
        description: t("records.pageValuesMissingVersion", "Не удалось получить актуальную версию значений. Повторите загрузку."),
        variant: "destructive",
      });
      return;
    }
    bulkPageFieldMutation.mutate({
      pageId,
      data: {
        fieldKey: selectedBulkEditableField.pageField?.fieldKey ?? selectedBulkEditableField.field.fieldKey,
        value: nextValue,
        recordIds: [...selectedIds],
        expectedVersions,
      },
    });
  };

  const beginInlineWrite = (key: string, recordId: number): InlinePendingWrite | null => {
    if (pendingInlineWriteRef.current) {
      toast({
        title: t("records.saveInProgress", "Сохранение ещё выполняется"),
        description: t("records.saveInProgressWait", "Дождитесь ответа сервера перед следующим изменением."),
        variant: "destructive",
      });
      return null;
    }
    // Supersede every pre-write records/projection request. Its response must
    // not publish an old row over the value currently being acknowledged.
    recordsRequestIdRef.current += 1;
    pageValuesRequestIdRef.current += 1;
    pageRelatedRequestIdRef.current += 1;
    entityRelatedRequestIdRef.current += 1;
    pendingRecordsPublicationRef.current = null;
    setPendingRecordsPublicationId(null);
    const pending: InlinePendingWrite = {
      key,
      scopeKey: recordsRenderKey,
      requestId: recordsRequestIdRef.current,
      recordId,
      editorEpoch: inlineEditorEpochRef.current,
    };
    pendingInlineWriteRef.current = pending;
    setPendingInlineWriteKey(key);
    return pending;
  };
  const isCurrentInlineWrite = (pending: InlinePendingWrite): boolean =>
    pendingInlineWriteRef.current === pending &&
    pending.requestId === recordsRequestIdRef.current &&
    pending.scopeKey === recordsRenderKey;
  const isPendingEditor = (pending: InlinePendingWrite): boolean =>
    isCurrentInlineWrite(pending) &&
    pending.editorEpoch === inlineEditorEpochRef.current &&
    editingCellRef.current?.recordId === pending.recordId;
  const finishInlineWrite = (pending: InlinePendingWrite): boolean => {
    if (pendingInlineWriteRef.current !== pending) return false;
    const sameScope = isCurrentInlineWrite(pending);
    pendingInlineWriteRef.current = null;
    setPendingInlineWriteKey(null);
    setPendingInlineDraft(null);
    return sameScope;
  };
  const refreshAfterInlineWrite = (pending: InlinePendingWrite) => {
    if (finishInlineWrite(pending)) setRefreshTick((tick) => tick + 1);
  };
  const handleEntityInlineSuccess = (pending: InlinePendingWrite, saved: EntityRecord) => {
    if (!isCurrentInlineWrite(pending)) {
      if (pendingInlineWriteRef.current === pending) finishInlineWrite(pending);
      return;
    }
    const editorIsCurrent = isPendingEditor(pending);
    setRecords((current) => current.map((row) => row.id === pending.recordId ? saved : row));
    if (pending.key.endsWith(`:${STATUS_COLUMN_KEY}`)) scheduleAutomationRefresh();
    refreshAfterInlineWrite(pending);
    if (editorIsCurrent) setEditingCell(null);
  };
  const handleEntityInlineError = (pending: InlinePendingWrite, err: unknown) => {
    if (!isCurrentInlineWrite(pending)) {
      if (pendingInlineWriteRef.current === pending) finishInlineWrite(pending);
      return;
    }
    const conflict = (err as { status?: number })?.status === 409;
    const editorIsCurrent = isPendingEditor(pending);
    finishInlineWrite(pending);
    if (conflict && editorIsCurrent) setInlineCommitResetKey((key) => key + 1);
    else if (editorIsCurrent) setEditingCell(null);
    setRefreshTick((tick) => tick + 1);
    toast({
      title: conflict
        ? t("collaboration.conflict", "Данные изменились на сервере")
        : t("records.updateError", "Ошибка обновления"),
      description: extractError(err),
      variant: "destructive",
    });
  };
  const handlePageInlineError = (pending: InlinePendingWrite, err: unknown) => {
    if (!isCurrentInlineWrite(pending)) {
      if (pendingInlineWriteRef.current === pending) finishInlineWrite(pending);
      return;
    }
    const conflict = (err as { status?: number })?.status === 409;
    const editorIsCurrent = isPendingEditor(pending);
    finishInlineWrite(pending);
    if (editorIsCurrent) {
      if (conflict) setInlineCommitResetKey((key) => key + 1);
      else setEditingCell(null);
    }
    setRefreshTick((tick) => tick + 1);
    toast({
      title: conflict
        ? t("collaboration.conflict", "Данные изменились на сервере")
        : t("records.saveError", "Не удалось сохранить значение"),
      description: extractError(err),
      variant: "destructive",
    });
  };
  const finishPageInlineAck = (pending: InlinePendingWrite): boolean => {
    if (!isCurrentInlineWrite(pending)) {
      if (pendingInlineWriteRef.current === pending) finishInlineWrite(pending);
      return false;
    }
    if (pageId != null) {
      queryClient.invalidateQueries({ queryKey: [`/api/pages/${pageId}/record-values`] });
    }
    for (const sourcePageId of pageRefSourcePageIds) {
      queryClient.invalidateQueries({ queryKey: [`/api/pages/${sourcePageId}/record-values`] });
    }
    scheduleAutomationRefresh();
    refreshAfterInlineWrite(pending);
    return true;
  };

  const commitCell = (record: EntityRecord, field: Field, raw: CellValue): boolean => {
    if (isAutoNumberField(field)) { setEditingCell(null); return true; }
    const stored = (record.valuesJson ?? {})[field.fieldKey];
    const next = cellValueForPayload(field, raw);
    const normalizedStored =
      field.fieldType === "boolean" ? Boolean(stored) : stored === undefined || stored === null ? "" : stored;
    if (next === normalizedStored) { setEditingCell(null); return true; }
    const current = (record.valuesJson ?? {}) as Record<string, unknown>;
    const cleared = clearDependentDescendants({ ...current, [field.fieldKey]: next }, field.fieldKey, fields);
    const payload: Record<string, unknown> = stripAutoNumberValues({ [field.fieldKey]: next }, fields);
    for (const f of fields) {
      if (isDependentField(f) && !isAutoNumberField(f) && current[f.fieldKey] !== cleared[f.fieldKey]) payload[f.fieldKey] = "";
    }
    // Cell-level conflict base: only a change to THESE cells since this row
    // was read is a conflict; other cells of the row may have moved on.
    const baseValues: Record<string, unknown> = {};
    for (const key of Object.keys(payload)) baseValues[key] = current[key] ?? null;
    const pending = beginInlineWrite(`entity:${record.id}:${field.fieldKey}`, record.id);
    if (!pending) return false;
    void cellUpdateMutation.mutateAsync({
      id: record.id,
      data: { valuesJson: payload, pageId: permPageId, expectedVersion: record.version, baseValues },
    }).then(
      (saved) => handleEntityInlineSuccess(pending, saved),
      (err) => handleEntityInlineError(pending, err),
    );
    return true;
  };

  const commitStatus = (record: EntityRecord, value: string): boolean => {
    const next = value === NO_STATUS ? null : Number(value);
    if (next === (record.statusId ?? null)) { setEditingCell(null); return true; }
    if (transferGate.intercepts(next)) {
      // Transfer status: open the transfer dialog; no status write from here.
      setEditingCell(null);
      transferGate.openTransfer(record.id, `#${record.id}`);
      return true;
    }
    if (docsGate.requires(next)) {
      // Required documents: the gate checks, asks for uploads/skips and writes the status.
      setEditingCell(null);
      void docsGate.open(record, next!);
      return true;
    }
    const pending = beginInlineWrite(`entity:${record.id}:${STATUS_COLUMN_KEY}`, record.id);
    if (!pending) return false;
    setPendingInlineDraft(value);
    void statusUpdateMutation.mutateAsync({
      id: record.id,
      data: {
        statusId: next,
        pageId: permPageId,
        expectedVersion: record.version,
        baseValues: {},
        baseStatusId: record.statusId ?? null,
      },
    }).then(
      (saved) => handleEntityInlineSuccess(pending, saved),
      (err) => handleEntityInlineError(pending, err),
    );
    return true;
  };

  // Inline commit for a page-local field value. Direct page values merge into
  // the page map; page_ref uses an explicit single-alias source patch.
  // Returns false only when the editor must remain eligible to retry (the page
  // value scope/CAS token is not authoritative yet). InlineCellEditor's latch
  // uses this acknowledgement so a pending attempt never consumes the draft.
  const commitPageCell = (record: EntityRecord, field: PageField, raw: CellValue): boolean => {
    if (pageId == null) {
      setEditingCell(null);
      return true;
    }
    if (!guardPageLocalWrite(() => {})) return false;
    const pageState = pageValuesByRecord.get(record.id);
    const existingVersion =
      field.fieldType === "page_ref"
        ? pageState?.fieldVersions[field.fieldKey]
        : pageState?.version;
    const existing = pageState?.values ?? {};
    if (pageState == null || existingVersion == null) {
      toast({
        title: t("records.pageValuesNotReady", "Поля страницы ещё не загружены"),
        description: t("records.pageValuesMissingVersion", "Не удалось получить актуальную версию значений. Повторите загрузку."),
        variant: "destructive",
      });
      return false;
    }
    const stored = existing[field.fieldKey];
    const effectiveField = field.fieldType === "page_ref" ? pageRefAsField(field) : field as unknown as Field;
    const next = cellValueForPayload(effectiveField, raw);
    const normalizedStored =
      effectiveField.fieldType === "boolean" ? Boolean(stored) : stored === undefined || stored === null ? "" : stored;
    if (next === normalizedStored) {
      setEditingCell(null);
      return true;
    }
    // A page_ref edits exactly one source alias. Sending the complete merged
    // map would resubmit unrelated aliases from a potentially stale render.
    // Keep the key present for clears because omission means "no change".
    if (field.fieldType === "page_ref") {
      const sourcePageId = (field.pageRefConfigJson as { sourcePageId?: number } | undefined)?.sourcePageId;
      if (sourcePageId == null) {
        toast({
          title: t("records.pageValuesNotReady", "Поля страницы ещё не загружены"),
          description: t("records.pageRefSourceMissing", "Источник поля страницы недоступен."),
          variant: "destructive",
        });
        return false;
      }
      const pageCommitKey = `page:${pageId}:${record.id}:${field.fieldKey}`;
      const pending = beginInlineWrite(pageCommitKey, record.id);
      if (!pending) return false;
      void setPageValuesMutation.mutateAsync({
        pageId,
        recordId: record.id,
        data: {
          valuesJson: { [field.fieldKey]: next === "" ? null : next },
          expectedVersions: { [String(sourcePageId)]: existingVersion },
        },
      }).then(
        (saved) => {
          if (!isCurrentInlineWrite(pending)) {
            if (pendingInlineWriteRef.current === pending) finishInlineWrite(pending);
            return;
          }
          const editorIsCurrent = isPendingEditor(pending);
          acknowledgedPageValuesRef.current = {
            snapshotKey: pageValuesSnapshotKeyRef.current,
            recordId: record.id,
            valuesJson: { [field.fieldKey]: next },
            version: saved.version,
            fieldVersions: saved.fieldVersions,
          };
          setPageRecordValues((rows) =>
            rows.map((row) => {
              if (row.recordId !== record.id) return row;
              const valuesJson = { ...(row.valuesJson ?? {}) };
              if (next === "" || next === undefined || next === null) delete valuesJson[field.fieldKey];
              else valuesJson[field.fieldKey] = next;
              return {
                ...row,
                valuesJson,
                version: saved.version,
                fieldVersions: { ...row.fieldVersions, ...(saved.fieldVersions ?? {}) },
              };
            }),
          );
          finishPageInlineAck(pending);
          if (editorIsCurrent) setEditingCell(null);
        },
        (err) => handlePageInlineError(pending, err),
      );
      return true;
    }
    // Local saves must not resubmit page_ref aliases: each alias belongs to a
    // different source row with its own CAS version.
    const merged: Record<string, unknown> = Object.fromEntries(
      Object.entries(existing).filter(([key]) =>
        !pageFields.some((candidate) => candidate.fieldKey === key && candidate.fieldType === "page_ref")),
    );
    if (next === "" || next === undefined || next === null) delete merged[field.fieldKey];
    else merged[field.fieldKey] = next;
    // Auto-substitute the configured default for any empty REQUIRED page field so
    // a field with a "value by default" is pre-filled (the user can still change it
    // in the dialog below). Defaults are coerced to the field's payload type.
    for (const pf of requiredPageFields) {
      if (!isPageValueEmpty(merged[pf.fieldKey])) continue;
      if (pf.defaultValue == null || pf.defaultValue === "") continue;
      const raw = isDateType(pf.fieldType) && pf.defaultValue === PAGE_CURRENT_DATE
        ? dateInputNow(pf.fieldType, formulaOptions.timeZone ?? DEFAULT_FORMULA_TIME_ZONE) : pf.defaultValue;
      const dv = cellValueForPayload(pf as unknown as Field, raw as CellValue);
      if (!isPageValueEmpty(dv)) merged[pf.fieldKey] = dv;
    }
    // Required page fields must not be left empty. If, after this single-cell edit,
    // any required page field would still be empty, don't save the partial map —
    // open a dialog seeded with the record's page values (including this edit) that
    // requires all required fields to be filled before saving them together.
    const missingRequired = requiredPageFields.filter((pf) => isPageValueEmpty(merged[pf.fieldKey]));
    if (missingRequired.length > 0) {
      const form: FormState = {};
      for (const pf of storablePageFields) {
        form[pf.fieldKey] = valueToForm(pf as unknown as Field, merged[pf.fieldKey]);
      }
      setEditingCell(null);
      setPageRequiredDialog({ recordId: record.id, form, expectedVersion: existingVersion });
      return true;
    }
    const pageCommitKey = `page:${pageId}:${record.id}:${field.fieldKey}`;
    const pending = beginInlineWrite(pageCommitKey, record.id);
    if (!pending) return false;
    void setPageValuesMutation.mutateAsync(
      {
        pageId,
        recordId: record.id,
        data: {
          valuesJson: merged,
          expectedVersions: { [String(pageId)]: existingVersion },
        },
      },
    ).then(
      (saved) => {
        if (!isCurrentInlineWrite(pending)) {
          if (pendingInlineWriteRef.current === pending) finishInlineWrite(pending);
          return;
        }
        const editorIsCurrent = isPendingEditor(pending);
        acknowledgedPageValuesRef.current = {
          snapshotKey: pageValuesSnapshotKeyRef.current,
          recordId: record.id,
          valuesJson: saved.valuesJson,
          version: saved.version,
          fieldVersions: saved.fieldVersions,
        };
        setPageRecordValues((rows) =>
          rows.map((row) =>
            row.recordId === record.id
              ? {
                  ...row,
                  valuesJson: saved.valuesJson,
                  version: saved.version,
                  fieldVersions: { ...row.fieldVersions, ...(saved.fieldVersions ?? {}) },
                }
              : row,
          ),
        );
        finishPageInlineAck(pending);
        if (editorIsCurrent) setEditingCell(null);
      },
      (err) => handlePageInlineError(pending, err),
    );
    return true;
  };

  // Commit the "fill all required page fields" dialog: rebuild the full page-value
  // map from the dialog form and save it in one write (so no required field is left
  // empty). Save is only reachable when every required field is filled.
  const commitPageRequiredDialog = () => {
    if (pageId == null || pageRequiredDialog == null) return;
    if (!guardPageLocalWrite(() => {})) return;
    const { recordId, form, expectedVersion } = pageRequiredDialog;
    const writeScopeKey = recordsRenderKey;
    const valuesJson: Record<string, unknown> = {};
    for (const pf of storablePageFields) {
      const val = cellValueForPayload(pf as unknown as Field, form[pf.fieldKey]);
      if (val === "" || val === undefined || val === null) continue;
      valuesJson[pf.fieldKey] = val;
    }
    void setPageValuesMutation.mutateAsync({
      pageId,
      recordId,
      data: {
        valuesJson,
        expectedVersions: { [String(pageId)]: expectedVersion },
      },
    }).then(
      () => {
        setPageRequiredDialog(null);
        queryClient.invalidateQueries({ queryKey: [`/api/pages/${pageId}/record-values`] });
        for (const sourcePageId of pageRefSourcePageIds) {
          queryClient.invalidateQueries({ queryKey: [`/api/pages/${sourcePageId}/record-values`] });
        }
        scheduleAutomationRefresh();
        setRefreshTick((tick) => tick + 1);
      },
      (err) => {
        if (recordsRenderKey !== writeScopeKey) return;
        toast({
          title: (err as { status?: number })?.status === 409
            ? t("collaboration.conflict", "Данные изменились на сервере")
            : t("records.saveError", "Не удалось сохранить значение"),
          description: extractError(err),
          variant: "destructive",
        });
      },
    );
  };

  // Build a synthetic Field for a relation page-field so it can reuse the same
  // cell renderers/editors. The render type and select options come from the
  // related entity field (resolved server-side); a hidden related field reports
  // a null type and renders as plain (uneditable) text.
  const relationAsField = useCallback((pf: PageField, meta?: PageRelatedColumn): Field =>
    ({
      ...pf,
      fieldType: (meta?.relatedFieldType ?? "text") as Field["fieldType"],
      optionsJson: meta?.optionsJson ?? [],
      permissionsJson: {},
      entityId: 0,
    }) as unknown as Field, []);

  // Synthetic Field wrapper so a page-local field can reuse the entity filter
  // popovers. The render type and select options come straight from the page field.
  const pageFieldAsFilterField = (pf: PageField): Field =>
    ({ ...pf, permissionsJson: {}, entityId: 0 }) as unknown as Field;

  // Whether workflow enforcement applies to a given row (mirrors the server boundary).
  // When active the status cannot be cleared and only allowed transitions are offered.
  const workflowActiveForRecord = useCallback((record: EntityRecord): boolean =>
    transitions.length > 0 && record.statusId != null && !isSuperAdmin, [transitions, isSuperAdmin]);

  // When the entity disables it, the "Без статуса" option is hidden from status
  // pickers. Still shown when the current value is already null, so the Select
  // isn't left in a broken (value-with-no-matching-item) state.
  const allowNoStatus = (entity?.allowNoStatus ?? true) && (!pageStatusScope || pageStatusScope.allowAllChanges || pageStatusScope.includeNoStatus);

  // Statuses a given row may move to, mirroring the server workflow boundary (per-row).
  const allowedStatusesForRecord = useCallback((record: EntityRecord): Status[] => {
    const cur = record.statusId ?? null;
    if (!workflowActiveForRecord(record)) return dropHidden(statuses, cur);
    const ids = new Set<number>([
      cur as number,
      ...transitions
        .filter(
          (tr: Transition) =>
            tr.fromStatusId === cur &&
            ((tr.allowedRoleIds?.length ?? 0) === 0 ||
              tr.allowedRoleIds.some((rid) => userRoleIds.includes(rid))),
        )
        .map((tr: Transition) => tr.toStatusId),
    ]);
    return dropHidden(statuses.filter((s: Status) => ids.has(s.id)), cur);
  }, [workflowActiveForRecord, dropHidden, statuses, transitions, userRoleIds]);

  // Intersect each selected row's transitions, including wildcard fallback.
  // The server repeats these checks while locking the complete batch.
  const bulkStatusOptions = statuses.filter(status =>
    !hiddenStatusIds.has(status.id) && !hiddenRowStatusIds.has(status.id) &&
    records.filter(record => selectedIds.has(record.id)).every(record => {
      if (!workflowActiveForRecord(record) || record.statusId === status.id) return true;
      const transition = transitions.find(tr => tr.fromStatusId === record.statusId && tr.toStatusId === status.id)
        ?? transitions.find(tr => tr.fromStatusId == null && tr.toStatusId === status.id);
      return transition != null && (!transition.allowedRoleIds?.length || transition.allowedRoleIds.some(id => userRoleIds.includes(id)));
    }),
  );
  const canBulkEditStatus = statusManualEditable && showStatusColumn && canUpdate;

  const startAddRow = () => {
    if (hasWritablePageValueFields && !guardPageLocalWrite(() => {})) return;
    const initial: FormState = {};
    for (const f of fields) initial[f.fieldKey] = initialForField(f, appSettings?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE);
    setNewRow(initial);
    const pageInitial: FormState = {};
    for (const pf of pageFields) {
      if (pf.fieldType === "relation" || pf.fieldType === "lookup") continue;
      const inputField = pf.fieldType === "page_ref"
        ? pageRefAsField(pf)
        : { ...pf, permissionsJson: {}, entityId: 0 } as unknown as Field;
      if (!pageFieldReadOnly(pf)) pageInitial[pf.fieldKey] = initialForField(inputField, appSettings?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE, pf.fieldType !== "page_ref");
    }
    setNewPageRow(pageInitial);
    setNewRowProjectedValues(new Map());
    // Preselect the default status — but if it is hidden from this role's picker,
    // leave it unset so the server assigns the (hidden) default itself instead of
    // rejecting an explicit forbidden statusId.
    const def = pageStatusScope
      ? statuses.find(s => s.isDefault && !hiddenStatusIds.has(s.id)) ?? statuses.find(s => !hiddenStatusIds.has(s.id))
      : statuses.find((s: Status) => s.isDefault);
    setNewRowStatus(def && !hiddenStatusIds.has(def.id) ? String(def.id) : NO_STATUS);
    setNewRowStatusDirty(false);
    setEditingCell(null);
    setAddingRow(true);
  };

  const cancelAddRow = () => {
    setAddingRow(false);
    setNewRow({});
    setNewPageRow({});
    setNewRowProjectedValues(new Map());
  };

  const onNewRowLookupProjection = useCallback((
    update: { fieldKey: string; value?: unknown } | { fieldKey: string; clear: true },
  ) => {
    setNewRowProjectedValues((previous) => {
      const next = new Map(previous);
      if ("clear" in update) {
        if (!next.delete(update.fieldKey)) return previous;
      } else {
        const current = next.get(update.fieldKey);
        if (current?.value === update.value) return previous;
        next.set(update.fieldKey, { fieldKey: update.fieldKey, value: update.value });
      }
      return next;
    });
  }, []);

  const commitNewRow = () => {
    if (hasWritablePageValueFields && !guardPageLocalWrite(() => {})) return;
    const valuesJson = formToValues(
      visibleFormFields.filter((f: Field) => effFieldAccess(f) === "edit"),
      newRow,
    );
    const statusValue = newRowStatus === NO_STATUS ? null : Number(newRowStatus);
    const pageValuesJson: Record<string, unknown> = {};
    const writeScopeKey = recordsRenderKey;
    if (hasPage && pageId != null) {
      for (const pf of pageFields) {
        if (pf.fieldType === "function" || pf.fieldType === "relation" || pf.fieldType === "lookup") continue;
        if (pf.fieldType === "page_ref" && !pageRefEditable(pf)) continue;
        const inputField = pf.fieldType === "page_ref"
          ? pageRefAsField(pf)
          : { ...pf, permissionsJson: {}, entityId: 0 } as unknown as Field;
        const val = cellValueForPayload(inputField, newPageRow[pf.fieldKey] as CellValue);
        if (val !== "" && val !== undefined && val !== null) pageValuesJson[pf.fieldKey] = val;
      }
    }
    void (async () => {
      try {
        const created = await createMutation.mutateAsync({
          entityId,
          data: { ...buildCreateData(valuesJson, statusValue, newRowStatusDirty),
            relationSelections: draftRelationSelections(fields.filter(f => effFieldAccess(f) === "edit"), newRow) },
        });
        if (created?.id != null) {
          if (hasPage && pageId != null && Object.keys(pageValuesJson).length > 0) {
            try {
              await setPageValuesMutation.mutateAsync({ pageId, recordId: created.id, data: { valuesJson: pageValuesJson } });
              queryClient.invalidateQueries({ queryKey: [`/api/pages/${pageId}/record-values`] });
              for (const sourcePageId of pageRefSourcePageIds) {
                queryClient.invalidateQueries({ queryKey: [`/api/pages/${sourcePageId}/record-values`] });
              }
              scheduleAutomationRefresh();
            } catch (err) {
              if (recordsRenderKey !== writeScopeKey) return;
              toast({
                title: (err as { status?: number })?.status === 409
                  ? t("collaboration.conflict", "Данные изменились на сервере")
                  : t("records.saveError", "Не удалось сохранить значение"),
                description: extractError(err),
                variant: "destructive",
              });
              return;
            }
          }
          setNewPageRow({});
          setRefreshTick(x => x + 1);
          // Final-values rename pass (page-local values merged for template resolution).
          if (await maybeRenameDriveFiles({ recordId: created.id, fields, values: { ...pageValuesJson, ...valuesJson }, uploaderEmail: user?.email })) invalidate();
        }
      } catch {
        // errors surfaced via mutation onError toasts
      }
    })();
  };

  const openColumnConfig = (field: Field | null) => {
    setColumnField(field);
    setColumnDialogOpen(true);
  };
  const openPageColumnConfig = (field: PageField | null) => {
    setPageColumnField(field);
    setPageColumnDialogOpen(true);
  };

  // Raw value of a field for one record: evaluated for formula fields, stored
  // otherwise. Used both for rendering and for conditional-format matching.
  const fieldRawValue = (
    field: { fieldKey: string; fieldType: string; formulaConfigJson?: { expression?: string } | null },
    allValues: Record<string, unknown>,
  ): unknown => {
    if (field.fieldType === "function") {
      // Structured linked sources are server-only capabilities and are stripped
      // from record responses. When the API materializes a visible formula under
      // its ordinary field key, prefer that authoritative scalar. Draft rows and
      // legacy formula responses have no such key, so they retain the live
      // browser preview below.
      if (Object.prototype.hasOwnProperty.call(allValues, field.fieldKey)) {
        return allValues[field.fieldKey];
      }
      return evaluateFormula(field.formulaConfigJson?.expression ?? "", allValues, formulaOptions);
    }
    return allValues[field.fieldKey];
  };

  const isPending = createMutation.isPending || updateMutation.isPending;
  // Columns start from each field's per-page "Показывать в таблице" flag (and
  // field-level role perms, already applied in `tableFields`). A selected table
  // view MAY further NARROW this set via its `visibleFields` override, but it can
  // never reveal a column the field settings / role perms hide — the override is
  // intersected with the already-permitted set, never unioned. Empty override (or
  // no view / non-table view) = no narrowing. Column order always follows field
  // sortOrder. Setup mode ignores view overrides so the admin manages every column.
  const viewVisibleFieldKeys: string[] | null =
    !setupMode &&
    selectedView &&
    selectedConfig.viewType !== "pivot" &&
    selectedConfig.viewType !== "calendar" &&
    selectedConfig.viewType !== "kanban" &&
    Array.isArray(selectedConfig.visibleFields) &&
    selectedConfig.visibleFields.length > 0
      ? selectedConfig.visibleFields
      : null;
  // On a mirror page the admin explicitly picked which entity fields to show
  // (mirrorFieldKeys). That explicit selection overrides the entity-level
  // "Показывать в таблице" flag: a field hidden on the source entity's own
  // pages can still be surfaced on a mirror page that opted it in. RBAC field
  // perms still apply (tableFields is already permission-filtered above).
  const displayFields = useMemo(() => setupMode
    ? tableFields
    : tableFields
        .filter((f: Field) => (mirrorKeySet ? mirrorKeySet.has(f.fieldKey) : f.showInTable !== false))
        .filter((f: Field) => !viewVisibleFieldKeys || viewVisibleFieldKeys.includes(f.fieldKey)),
    [setupMode, tableFields, mirrorKeySet, viewVisibleFieldKeys]);
  // Page-local columns are appended after the entity columns. In setup mode the
  // admin sees them all; otherwise only those opted-in via "Показывать в таблице".
  const displayedPageFields = useMemo(() => setupMode
    ? pageFields
    : pageFields.filter((f: PageField) => f.showInTable !== false), [setupMode, pageFields]);
  const extraColCount = displayedPageFields.length;

  useEffect(() => {
    const previous = editingCellRef.current;
    if (
      previous?.recordId !== editingCell?.recordId ||
      previous?.fieldKey !== editingCell?.fieldKey
    ) {
      inlineEditorEpochRef.current += 1;
    }
    editingCellRef.current = editingCell;
    activeCellDirtyRef.current = false;
    if (!editingCell && deferredRemoteRefreshRef.current) {
      deferredRemoteRefreshRef.current = false;
      setRealtimeTick((tick) => tick + 1);
    }
  }, [editingCell]);

  useEffect(() => {
    const msg = collab.lastMessage;
    if (!msg || msg.type === "snapshot" || msg.type === "presence") return;
    // Independent of table editor deferral: don't reset forms or wait for polling.
    void invalidateEntityActivity(queryClient, entityId);
    if (msg.type === "table_changed") {
      setRealtimeTick((tick) => tick + 1);
      return;
    }
    const activeCell = editingCellRef.current;
    const overlaps =
      activeCell != null &&
      activeCellDirtyRef.current &&
      activeCell.recordId === msg.recordId &&
      (msg.type === "delete" ||
        ((msg.type === "record_changed" || msg.type === "page_changed") &&
          (msg.changedFieldKeys?.includes(collaborationFieldKey(activeCell.fieldKey)) ?? false)));
    if (overlaps && activeCell) {
      deferredRemoteRefreshRef.current = true;
      setConflictCell({
        recordId: activeCell.recordId,
        fieldKey: collaborationFieldKey(activeCell.fieldKey),
      });
      return;
    }
    setRealtimeTick((tick) => tick + 1);
  }, [collab.lastMessage, queryClient, entityId]);

  useEffect(() => {
    if (collab.subscriptionKey) void invalidateEntityActivity(queryClient, entityId);
  }, [collab.subscriptionKey, queryClient, entityId]);

  useEffect(() => {
    if (editingCell) {
      if (editingCell.fieldKey === "__status__") {
        collab.publishPresence({ recordId: editingCell.recordId, fieldKey: "__status__", source: "entity", entityId });
      } else {
        const isPage = editingCell.fieldKey.startsWith("pf:");
        collab.publishPresence({
          recordId: editingCell.recordId,
          fieldKey: collaborationFieldKey(editingCell.fieldKey),
          source: isPage ? "page" : "entity",
          entityId,
        });
      }
    } else {
      collab.publishPresence(null);
      setConflictCell(null);
    }
  }, [editingCell, collab.publishPresence, entityId, pageFields]);

  // ── Unified column model ───────────────────────────────────────────────────
  // The table renders ONE ordered list of columns mixing source-entity fields and
  // page-local fields. On a regular page (or a mirror page with no saved order)
  // the order is the historical default: entity columns (by sortOrder) first,
  // then page columns. On a mirror page with a saved `mirrorColumnOrder`, columns
  // are ordered by their token position so page-local columns can be interleaved
  // between entity columns; tokens not present fall back to the end in default
  // order (stable). Each column carries the `pinKey` used everywhere else for
  // pinning / width / styling so those keep working unchanged.
  type UnifiedCol =
    | { kind: "entity"; token: string; pinKey: string; field: Field }
    | { kind: "page"; token: string; pinKey: string; field: PageField }
    | { kind: "status"; token: typeof STATUS_COLUMN_KEY; pinKey: typeof STATUS_COLUMN_KEY };
  const orderedColumns = useMemo<UnifiedCol[]>(() => {
    const entityColumns: UnifiedCol[] = displayFields.map(
      (f: Field): UnifiedCol => ({ kind: "entity", token: `e:${f.fieldKey}`, pinKey: `f:${f.id}`, field: f }),
    );
    if (showStatusColumn) {
      const statusOrder = entity?.statusSortOrder ?? Number.MAX_SAFE_INTEGER;
      const insertAt = entityColumns.findIndex(
        (col) => col.kind === "entity" && col.field.sortOrder > statusOrder,
      );
      entityColumns.splice(insertAt < 0 ? entityColumns.length : insertAt, 0, {
        kind: "status",
        token: STATUS_COLUMN_KEY,
        pinKey: STATUS_COLUMN_KEY,
      });
    }
    const base: UnifiedCol[] = [
      ...entityColumns,
      ...displayedPageFields.map(
        (pf: PageField): UnifiedCol => ({ kind: "page", token: `p:${pf.fieldKey}`, pinKey: `pf:${pf.id}`, field: pf }),
      ),
    ];
    if (isMirror && mirrorColumnOrder && mirrorColumnOrder.length > 0) {
      return orderMirrorColumns(base, mirrorColumnOrder, entity?.statusSortOrder ?? Number.MAX_SAFE_INTEGER);
    }
    return base;
  }, [displayFields, displayedPageFields, showStatusColumn, entity?.statusSortOrder, isMirror, mirrorColumnOrder]);
  const columnBodyStyles = useMemo(() => {
    const styles = new Map<string, { backgroundColor?: string; color?: string }>();
    for (const col of orderedColumns) {
      if (col.kind === "status") continue;
      const override = columnGroups?.[col.token];
      const effectiveId =
        override !== undefined
          ? override === 0 ? null : override
          : col.field.columnGroupId ?? null;
      const group = effectiveId == null ? undefined : columnGroupById.get(effectiveId);
      const style = columnGroupBodyStyle(group);
      if (style) styles.set(col.pinKey, style);
    }
    return styles;
  }, [orderedColumns, columnGroups, columnGroupById]);
  // Format metadata is identical for every row. Memoizing it keeps the first
  // progressive table paint focused on ordinary stored cells.
  const rowFormatFields = useMemo<FormatField[]>(
    () => [
      ...displayFields.map((field: Field) => ({
        fieldKey: field.fieldKey,
        formatRulesJson: field.formatRulesJson,
        inheritedFormatRulesJson: field.inheritedFormatRulesJson,
      })),
      ...displayedPageFields.map((field: PageField) => ({
        fieldKey: field.fieldKey,
        formatRulesJson: field.formatRulesJson,
        inheritedFormatRulesJson: field.inheritedFormatRulesJson,
      })),
    ],
    [displayFields, displayedPageFields],
  );
  const rowFormatFieldByKey = useMemo(
    () =>
      new Map<string, FormatValueField & { formulaConfigJson?: { expression?: string } | null }>([
        ...displayFields.map(
          (field: Field) =>
            [
              field.fieldKey,
              {
                fieldKey: field.fieldKey,
                fieldType: field.fieldType,
                formulaConfigJson: field.formulaConfigJson,
              },
            ] as const,
        ),
        ...displayedPageFields.map(
          (field: PageField) =>
            [
              field.fieldKey,
              {
                fieldKey: field.fieldKey,
                fieldType: field.fieldType,
                formulaConfigJson: field.formulaConfigJson,
              },
            ] as const,
        ),
      ]),
    [displayFields, displayedPageFields],
  );
  // Editing one cell changes this component's selection state. Keep the
  // expensive per-row formula/formatting work out of that render: record and
  // projection objects are immutable snapshots, so their identities are safe
  // cache keys. A records/projection response replaces the relevant object and
  // naturally invalidates only the affected rows.
  const rowDisplayCacheRef = useRef(
    new Map<
      number,
      {
        record: EntityRecord;
        basePageValues: Record<string, unknown>;
        pageValues: Record<string, unknown>;
        pageFormulaValues: Record<string, unknown> | undefined;
        related: Map<string, PageRelatedValue> | undefined;
        entityRelated: Map<string, PageRelatedValue> | undefined;
        projectionsReady: boolean;
        formulaFieldDefs: FormulaFieldDef[];
        formulaOptions: FormulaEvaluationOptions;
        rowFormatFields: FormatField[];
        rowFormatFieldByKey: Map<string, FormatValueField & { formulaConfigJson?: { expression?: string } | null }>;
        allValues: Record<string, unknown>;
        formulaValues: Record<string, unknown>;
        formatting: ReturnType<typeof computeRowFormatting>;
      }
    >(),
  );
  const cachedRowDisplay = (
    record: EntityRecord,
    pageValues: Record<string, unknown>,
    pageFormulaValues: Record<string, unknown> | undefined,
    related: Map<string, PageRelatedValue> | undefined,
    entityRelated: Map<string, PageRelatedValue> | undefined,
    rowProjectionsReady: boolean,
  ) => {
    const cached = rowDisplayCacheRef.current.get(record.id);
    if (
      cached &&
      cached.record === record &&
      cached.basePageValues === pageValues &&
      cached.pageFormulaValues === pageFormulaValues &&
      cached.related === related &&
      cached.entityRelated === entityRelated &&
      cached.projectionsReady === rowProjectionsReady &&
      cached.formulaFieldDefs === formulaFieldDefs &&
      cached.formulaOptions === formulaOptions &&
      cached.rowFormatFields === rowFormatFields &&
      cached.rowFormatFieldByKey === rowFormatFieldByKey
    ) {
      return cached;
    }
    const values = (record.valuesJson ?? {}) as Record<string, unknown>;
    const displayedPageValues =
      pageFormulaValues == null || Object.keys(pageFormulaValues).length === 0
        ? pageValues
        : { ...pageValues, ...pageFormulaValues };
    const allValues = mergeFormulaInputValues(
      values,
      displayedPageValues,
      entityRelated,
      related,
      { entityId, pageId },
    );
    const formulaValues = rowProjectionsReady ? buildFormulaScope(allValues, formulaFieldDefs, formulaOptions) : allValues;
    const formatting = rowProjectionsReady
      ? computeRowFormatting(rowFormatFields, (key) => {
          const def = rowFormatFieldByKey.get(key);
          return resolveFormattingValue(def, {
            rawValues: allValues,
            displayedPageValues,
            entityRelatedValues: entityRelated,
            pageRelatedValues: related,
            resolveDefault: () => (def ? fieldRawValue(def, formulaValues) : formulaValues[key]),
          });
        })
      : { cellColors: {}, cellTextColors: {} };
    const next = {
      record,
      basePageValues: pageValues,
      pageValues: displayedPageValues,
      pageFormulaValues,
      related,
      entityRelated,
      projectionsReady: rowProjectionsReady,
      formulaFieldDefs,
      formulaOptions,
      rowFormatFields,
      rowFormatFieldByKey,
      allValues,
      formulaValues,
      formatting,
    };
    rowDisplayCacheRef.current.set(record.id, next);
    return next;
  };
  useEffect(() => {
    const visibleIds = new Set(records.map((record) => record.id));
    for (const recordId of rowDisplayCacheRef.current.keys()) {
      if (!visibleIds.has(recordId)) rowDisplayCacheRef.current.delete(recordId);
    }
  }, [records]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  // ── Pinned (frozen-left) columns ──────────────────────────────────────────
  // Fields/page-fields flagged isPinned stay stuck to the inline start while the rest of
  // the table scrolls horizontally. A column's sticky offset is the cumulative
  // measured width of preceding pinned columns, in DOM order (entity
  // fields, then page fields) — measurement is required because columns can be
  // auto-width. Pinning is suppressed in setup mode where headers carry extra
  // controls and saved widths are already ignored (see colWidthStyle).
  const pinnedKeys = useMemo(() => {
    const s = new Set<string>();
    if (!setupMode) {
      for (const col of orderedColumns) {
        const pinned =
          isMirror && col.kind === "entity" && mirrorPinned?.[col.token] !== undefined
            ? Boolean(mirrorPinned[col.token])
            : col.kind !== "status" && Boolean(col.field.isPinned);
        if (pinned) s.add(col.pinKey);
      }
    }
    return s;
  }, [orderedColumns, setupMode, isMirror, mirrorPinned]);
  const pinnedOrder = useMemo(() => {
    const keys: string[] = [];
    for (const col of orderedColumns) if (pinnedKeys.has(col.pinKey)) keys.push(col.pinKey);
    return keys;
  }, [orderedColumns, pinnedKeys]);
  const lastPinnedKey = pinnedOrder[pinnedOrder.length - 1];
  const pinHeaderRefs = useRef<Record<string, HTMLTableCellElement | null>>({});
  const [pinnedLeft, setPinnedLeft] = useState<Record<string, number>>({});
  // Field editing is deliberately independent from destructive bulk actions:
  // a user who can update records and has at least one editable field can
  // select rows for the atomic "Edit fields" operation even when the role hides
  // the actions column. Archive/delete/merge retain their existing gate.
  const bulkFieldEditAvailable =
    !setupMode && !showPivot && canUpdate && (bulkEditableFields.length > 0 || canBulkEditStatus);
  const bulkRecordActionsAvailable =
    !setupMode && !showPivot && showActionsColumn && (canUpdate || canDelete);
  const bulkAvailable = bulkFieldEditAvailable || bulkRecordActionsAvailable;
  const showBulk = bulkMode && bulkAvailable;
  const BULK_COL_W = 40;
  // Sticky style for the checkbox column: pinned to the inline start (left in
  // LTR, right in RTL) independent of horizontal scroll.
  const bulkColStyle = useCallback((bg: string, isHeader = false): CSSProperties => ({
    position: "sticky",
    insetInlineStart: 0,
    zIndex: isHeader ? 3 : 2,
    backgroundColor: bg,
    width: BULK_COL_W,
    minWidth: BULK_COL_W,
    maxWidth: BULK_COL_W,
  }), []);
  // Keep the selection limited to rows that are still in the current result
  // set (filters/page/tab changes drop stale ids so a bulk action never hits
  // rows the user no longer sees).
  useEffect(() => {
    if (!bulkMode) return;
    setSelectedIds((prev) => {
      const visible = new Set(records.map((r: EntityRecord) => r.id));
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [records, bulkMode]);
  useLayoutEffect(() => {
    if (pinnedOrder.length === 0) {
      setPinnedLeft((prev) => (Object.keys(prev).length ? {} : prev));
      return;
    }
    const measure = () => {
      const next: Record<string, number> = {};
      // Selection and pinned data columns share the inline start in both
      // directions, so reserve the checkbox width in RTL as well as LTR.
      let acc = showBulk ? BULK_COL_W : 0;
      for (const key of pinnedOrder) {
        next[key] = acc;
        acc += pinHeaderRefs.current[key]?.offsetWidth ?? 0;
      }
      setPinnedLeft((prev) => {
        const same =
          Object.keys(prev).length === pinnedOrder.length &&
          pinnedOrder.every((k) => prev[k] === next[k]);
        return same ? prev : next;
      });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [pinnedOrder, columnWidths, records, recordsLoading, numericTotals, showBulk, isRtl]);
  // Sticky is only applied once every pinned column's offset has been measured;
  // until then we render columns normally rather than risk several collapsing to
  // inline-start:0 and overlapping during a transient render before refs resolve.
  const pinReady = pinnedOrder.every((k) => k in pinnedLeft);
  // Sticky style for a pinned cell. The background must be opaque so scrolling
  // cells don't show through; a caller-supplied conditional-format/row colour
  // takes precedence, otherwise the given base colour. The last pinned column
  // gets a divider shadow to mark the frozen boundary.
  const pinStyle = useCallback((key: string, bg: string, isHeader = false): CSSProperties | undefined => {
    if (!pinnedKeys.has(key) || !pinReady) return undefined;
    return {
      position: "sticky",
      insetInlineStart: pinnedLeft[key] ?? 0,
      zIndex: isHeader ? 3 : 2,
      backgroundColor: bg,
      ...(key === lastPinnedKey ? { boxShadow: `${isRtl ? "-2px" : "2px"} 0 5px -2px rgba(15,23,42,0.15)` } : undefined),
    };
  }, [pinnedKeys, pinReady, pinnedLeft, lastPinnedKey, isRtl]);

  const rowCommitCell = useCommittedCommand(commitCell);
  const rowCommitPageCell = useCommittedCommand(commitPageCell);
  const rowCommitStatus = useCommittedCommand(commitStatus);
  const rowOpenEdit = useCommittedCommand(openEdit);
  const rowOpenView = useCommittedCommand(openView);
  const rowArchiveRecord = useCommittedCommand((record: EntityRecord) => {
    archiveMutation.mutate({ id: record.id, data: { expectedVersion: record.version } });
  });
  const rowUnarchiveRecord = useCommittedCommand((record: EntityRecord) => {
    unarchiveMutation.mutate({ id: record.id, data: { expectedVersion: record.version } });
  });
  const markCellDirty = useCallback(() => { activeCellDirtyRef.current = true; }, []);
  // Copy-on-select for inline relation cells: ONE atomic CAS updateRecord with
  // the relation replacement and the copied values (no separate link write).
  const copyRowValues = useRef<Record<string, unknown>>({});
  const tableValueCopy = useRelationValueCopy({
    fields,
    canWrite: f => inlineEditEnabled && effFieldAccess(f) === "edit" && !scalarFieldLocked(f, copyRowValues.current[f.fieldKey]),
  });
  const relationHasCopy = useCallback((fieldKey: string) =>
    inlineEditEnabled && copyTargetsFor(fields, fieldKey).some(f => effFieldAccess(f) === "edit"),
  [fields, effFieldAccess, inlineEditEnabled]);
  const tableCopyRun = tableValueCopy.run;
  const relationCopyChoose = useCommittedCommand((record: EntityRecord, field: Field, linkedId: number | null,
    link: () => Promise<number | undefined>) => {
    copyRowValues.current = (record.valuesJson ?? {}) as Record<string, unknown>;
    return tableCopyRun({
      relationFieldKey: field.fieldKey,
      linkedId,
      getCurrent: () => copyRowValues.current,
      commit: async (updates) => {
        if (linkedId == null || Object.keys(updates).length === 0) { await link(); return; }
        await updateRecord(record.id, {
          valuesJson: copiedValuesToStored(fields, updates),
          relationSelections: [{ fieldKey: field.fieldKey, linkedRecordIds: [linkedId] }],
          expectedVersion: record.version,
          ...(permPageId != null ? { pageId: permPageId } : {}),
        });
        setEditingCell(null);
        setRefreshTick(x => x + 1);
      },
    });
  });
  const archivePending = archiveMutation.isPending;
  const unarchivePending = unarchiveMutation.isPending;
  // Shared render inputs are immutable snapshots, not an event/ref facade.
  // Every captured value is a dependency; local cell/selection/pending state is
  // passed separately to just the affected row. Changes in permissions, locale,
  // columns, formulas, projection readiness or styles invalidate the context.
  const recordRowContext = useMemo<RecordRowContext>(() => ({
    cellDirection,
    orderedColumns, fields, t, ml, userOptions, userNames, stripedRows, stripeColor,
    showBulk, showActionsColumn, canUpdate, canDelete, inlineEditEnabled,
    statusManualEditable, allowNoStatus, statusById, entityId, pageId, permPageId,
    formulaOptions, directEntityFormulaTypes, directPageFormulaTypes,
    entityRelatedColMeta, relatedColMeta, entityRelationsPending,
    entityRelationsUnavailable, entityRelationsProjectionState, pageRelationsPending,
    pageRelationsUnavailable, pageRelationsProjectionState, rowProjectionsPending,
    rowProjectionsUnavailable, pageValuesPending, pageValuesUnavailable,
    pageLocalWritesReady, archivePending, unarchivePending, canRecord, effFieldAccess,
    workflowActiveForRecord, allowedStatusesForRecord, pageFieldReadOnly,
    pageRefEditable, pageRefAsField, relationAsField, renderProjectionState,
    getCellEditors, bulkColStyle, colWidthStyle, pinStyle, columnBodyStyles, setHighlightedRowId,
    setSelectedIds, setEditingCell, setRefreshTick, setWriteThroughEdit, setHistoryFor,
    setToDelete, markCellDirty, commitCell: rowCommitCell, commitPageCell: rowCommitPageCell,
    commitStatus: rowCommitStatus, openEdit: rowOpenEdit, openView: rowOpenView,
    archiveRecord: rowArchiveRecord, unarchiveRecord: rowUnarchiveRecord,
    relationHasCopy, relationCopyChoose,
  }), [
    relationHasCopy, relationCopyChoose,
    cellDirection,
    orderedColumns, fields, t, ml, userOptions, userNames, stripedRows, stripeColor,
    showBulk, showActionsColumn, canUpdate, canDelete, inlineEditEnabled,
    statusManualEditable, allowNoStatus, statusById, entityId, pageId, permPageId,
    formulaOptions, directEntityFormulaTypes, directPageFormulaTypes,
    entityRelatedColMeta, relatedColMeta, entityRelationsPending,
    entityRelationsUnavailable, entityRelationsProjectionState, pageRelationsPending,
    pageRelationsUnavailable, pageRelationsProjectionState, rowProjectionsPending,
    rowProjectionsUnavailable, pageValuesPending, pageValuesUnavailable,
    pageLocalWritesReady, archivePending, unarchivePending, canRecord, effFieldAccess,
    workflowActiveForRecord, allowedStatusesForRecord, pageFieldReadOnly,
    pageRefEditable, pageRefAsField, relationAsField, renderProjectionState,
    getCellEditors, bulkColStyle, colWidthStyle, pinStyle, columnBodyStyles, setHighlightedRowId,
    setSelectedIds, setEditingCell, setRefreshTick, setWriteThroughEdit, setHistoryFor,
    setToDelete, markCellDirty, rowCommitCell, rowCommitPageCell,
    rowCommitStatus, rowOpenEdit, rowArchiveRecord, rowUnarchiveRecord,
  ]);

  if (!canView || collab.failureReason === "access_denied" || collab.failureReason === "session_expired") {
    return (
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="flex flex-col items-center justify-center text-center py-16 gap-3">
          <div className="w-12 h-12 rounded-full bg-red-50 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6 text-red-500" />
          </div>
          <CollaborationNotice reason={collab.failureReason} />
          <span className="sr-only" data-testid="collab-connection-status"
            data-state={collab.connected ? "connected" : "disconnected"}
            data-reason={collab.failureReason ?? undefined}
            data-reconnect-refreshes={collabReconnectRefreshes} />
          <p className="text-slate-700 font-medium">{t("records.noAccess", "Нет доступа к записям")}</p>
          <p className="text-sm text-slate-400 max-w-md">
            {t("records.noAccessDesc", "У вашей роли нет прав на просмотр данных этой сущности.")}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (recordMetadataError) {
    return (
      <Card className="border-red-200 shadow-sm" role="alert" data-testid="records-metadata-error">
        <CardContent className="flex flex-col items-center justify-center text-center py-16 gap-3">
          <div className="w-12 h-12 rounded-full bg-red-50 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6 text-red-500" />
          </div>
          <p className="text-slate-700 font-medium">
            {t("records.metadataLoadError", "Не удалось загрузить настройки таблицы")}
          </p>
          <p className="text-sm text-slate-500 max-w-md">
            {extractError(recordMetadataErrorDetail)}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (fieldsError) void refetchFields();
              if (viewsError) void refetchViews();
              if (entityError) void refetchEntity();
              if (hasPage && pageFieldsError) void refetchPageFields();
            }}
          >
            <RefreshCw className="w-4 h-4 mr-2" />
            {t("common.retry", "Повторить")}
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (fieldsLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
      </div>
    );
  }

  if (fields.length === 0) {
    return (
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="flex flex-col items-center justify-center text-center py-16 gap-3">
          <div className="w-12 h-12 rounded-full bg-amber-50 flex items-center justify-center">
            <Inbox className="w-6 h-6 text-amber-500" />
          </div>
          <p className="text-slate-700 font-medium">{t("records.noFields", "У этой сущности ещё нет полей")}</p>
          <p className="text-sm text-slate-400 max-w-md">
            {t("records.noFieldsDesc", "Сначала настройте поля в конструкторе полей — без них нельзя создавать записи.")}
          </p>
        </CardContent>
      </Card>
    );
  }

  // Visual grouping of the current normally-paginated row snapshot.
  const showGroups = groupingActive && groups !== null;
  const groupRowsReady = !showGroups || loadedGroupSig === queryKey;
  const groupKeyOf = (g: RecordGroup) => (g.key == null ? NULL_GROUP_KEY : g.key);
  const groupList = showGroups ? (groups as RecordGroup[]) : [];
  const groupByKey = (() => {
    const m = new Map<string, RecordGroup>();
    for (const g of groupList) m.set(groupKeyOf(g), g);
    return m;
  })();

  const renderGroupRow = (g: RecordGroup) => {
    const gk = groupKeyOf(g);
    const groupField = groupByFieldKey?.startsWith("pf:")
      ? pageFields.find(f => `pf:${f.id}` === groupByFieldKey)
      : fields.find(f => f.fieldKey === groupByFieldKey) ?? pageFields.find(f => f.fieldKey === groupByFieldKey);
    const groupLabelDirection = resolveDataDirection(groupField?.textDirection, pageTextDirection, appSettings?.textDirection, lang);
    const expanded = isGroupExpanded(expandAll, groupExceptions, gk);
    // Every group header carries a strong top border (border-t-2) so the start
    // of each group block is a clear line — this is what visually separates an
    // expanded group's data rows from the NEXT group's header. Expanded headers
    // additionally get a saturated fill + indigo left accent; collapsed headers
    // stay the pale neutral band.
    const groupBg = expanded ? "#e0e7ff" : "#f8fafc";
    return (
      <tr
        key={`grp-${gk}`}
        data-group-key={gk}
        aria-expanded={expanded}
        className={`cursor-pointer select-none border-b border-t-2 border-t-slate-400 transition-colors hover:brightness-95 ${
          expanded ? "border-b-indigo-300 shadow-[inset_3px_0_0_0_#6366f1]" : "border-b-slate-200"
        }`}
        style={{ backgroundColor: groupBg }}
        onClick={() => {
          setGroupExceptions(previous => toggleGroupException(previous, gk));
        }}
      >
        {showBulk && <td style={bulkColStyle(groupBg)} onClick={(e) => e.stopPropagation()} />}
        {orderedColumns.map((col, idx) => {
          if (col.kind === "status") {
            const rawStatus = (g.values as Record<string, unknown> | undefined)?.[STATUS_COLUMN_KEY];
            const commonStatus =
              rawStatus !== undefined && rawStatus !== null ? statusById.get(Number(rawStatus)) : undefined;
            return (
              <td
                key={STATUS_COLUMN_KEY}
                className="px-4 py-2.5 align-middle"
                style={{
                  ...colWidthStyle(STATUS_COLUMN_KEY),
                  ...(commonStatus ? { backgroundColor: `${commonStatus.color}20` } : {}),
                }}
              >
                {idx === 0 ? (
                  <span className={`inline-flex items-center gap-1.5 ${expanded ? "font-bold text-slate-900" : "font-normal text-slate-800"}`}>
                    {expanded ? (
                      <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-500 shrink-0 rtl:rotate-180" />
                    )}
                    <span dir={groupLabelDirection} className="whitespace-nowrap max-w-[220px] truncate text-start">
                      {g.label ?? g.key ?? t("records.groupEmpty", "Без значения")}
                    </span>
                    <span className="text-xs font-normal text-slate-400">({g.count})</span>
                    {commonStatus && (
                      <CompactStatus className="ms-2" name={ml(commonStatus.nameJson)} nameJson={commonStatus.nameJson} color={readableStatusTextColor(commonStatus.color)} displayTags={commonStatus.displayTags} ml={ml} />
                    )}
                  </span>
                ) : commonStatus ? (
                    <CompactStatus className="w-full" name={ml(commonStatus.nameJson)} nameJson={commonStatus.nameJson} color={readableStatusTextColor(commonStatus.color)} displayTags={commonStatus.displayTags} ml={ml} />
                  ) : null}
              </td>
            );
          }
          const totalKey = col.kind === "entity" ? col.field.fieldKey : col.pinKey;
          const sum = g.sums?.[totalKey];
          const groupBodyStyle = columnBodyStyles.get(col.pinKey);
          if (idx === 0) {
            const firstCellBg = groupBodyStyle?.backgroundColor ?? groupBg;
            return (
              <td
                key={col.pinKey}
                className="px-3 py-2.5 align-middle"
                style={{ ...pinStyle(col.pinKey, firstCellBg), ...colWidthStyle(col.pinKey), backgroundColor: firstCellBg, color: groupBodyStyle?.color }}
              >
                <span className={`inline-flex items-center gap-1.5 ${expanded ? "font-bold text-slate-900" : "font-normal text-slate-800"}`} style={groupBodyStyle?.color ? { color: groupBodyStyle.color } : undefined}>
                  {expanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0 rtl:rotate-180" />
                  )}
                  <span dir={groupLabelDirection} className="whitespace-nowrap max-w-[320px] truncate text-start">
                    {g.label ?? g.key ?? t("records.groupEmpty", "Без значения")}
                  </span>
                  <span className="text-xs font-normal text-slate-400">({g.count})</span>
                  {sum !== undefined && (
                    <span dir={cellDirection(col.field)} className={`ml-2 text-start text-emerald-700 whitespace-nowrap ${expanded ? "font-bold" : "font-semibold"}`} style={groupBodyStyle?.color ? { color: groupBodyStyle.color } : undefined}>
                      {formatTotalValue(col.field, sum)}
                    </span>
                  )}
                </span>
              </td>
            );
          }
          const common = (g.values as Record<string, unknown> | undefined)?.[totalKey];
          const hasCommon = sum === undefined && common !== undefined && common !== null;
          let commonContent: React.ReactNode = null;
          let commonCellColor: string | undefined;
          let commonTextColor: string | undefined;
          if (hasCommon) {
            // Resolve the field + value to render. Relation/lookup columns
            // carry the projected value as raw text from the server; render
            // them through the same synthetic relField the normal cells use
            // (projected type + options).
            let renderField: Field;
            let renderValue: unknown;
            if (
              col.kind === "entity" &&
              (col.field.fieldType === "relation" || col.field.fieldType === "lookup")
            ) {
              let relVal: unknown = common;
              if (typeof relVal === "string" && relVal.startsWith("{")) {
                try {
                  relVal = JSON.parse(relVal);
                } catch {
                  /* keep the raw string */
                }
              }
              const meta = entityRelatedColMeta.get(col.field.fieldKey);
              const rt = isFileValue(relVal)
                ? "file"
                : (meta?.relatedFieldType ??
                  knownRelatedFieldTypes.get(col.field.fieldKey) ??
                  "text");
              // The server projects the related value as raw TEXT
              // (`->>`), so a boolean arrives as "true"/"false" — coerce
              // it back or renderCellValue treats "false" as truthy.
              if (rt === "boolean" && typeof relVal === "string") {
                relVal = relVal === "true";
              }
              renderField = {
                ...col.field,
                fieldType: rt as Field["fieldType"],
                optionsJson: meta?.optionsJson ?? [],
              } as unknown as Field;
              renderValue = relVal;
            } else if (col.kind !== "entity" && (col.field as PageField).fieldType === "page_ref") {
              // page_ref group-common values come from the SOURCE field — render
              // them with its resolved type/options (like the body cells do).
              const cfg = ((col.field as PageField).pageRefConfigJson ?? {}) as {
                resolvedFieldType?: string;
                resolvedOptionsJson?: unknown[];
              };
              let v: unknown = common;
              if (cfg.resolvedFieldType === "boolean" && typeof v === "string") v = v === "true";
              renderField = {
                ...col.field,
                fieldType: (cfg.resolvedFieldType ?? "text") as Field["fieldType"],
                optionsJson: cfg.resolvedOptionsJson ?? [],
                permissionsJson: {},
                entityId: 0,
              } as unknown as Field;
              renderValue = v;
            } else {
              renderField =
                col.kind === "entity"
                  ? col.field
                  : ({ ...col.field, permissionsJson: {}, entityId: 0 } as unknown as Field);
              renderValue = common;
            }
            const directType =
              col.kind === "entity"
                ? directEntityFormulaTypes.get(col.field.fieldKey)
                : col.kind === "page"
                  ? directPageFormulaTypes.get(col.field.fieldKey)
                  : undefined;
            if (directType === "user") {
              renderField = { ...renderField, fieldType: "user" } as Field;
            }
            // Conditional formatting: since every row in the group shares this
            // value, the first matching rule colours the group cell exactly
            // like it colours the individual cells (cell fill + text colour).
            const rules = orderedFormatRules(col.field);
            for (const rule of rules) {
              if (ruleMatches(rule, renderValue)) {
                if (rule.cellColor) commonCellColor = rule.cellColor;
                if (rule.textColor) commonTextColor = rule.textColor;
                break;
              }
            }
            // textColor is passed INTO renderCellValue (like normal cells do) —
            // inner elements carry their own colour classes, so an inherited
            // wrapper colour would not reach them.
            commonTextColor = commonTextColor ?? groupBodyStyle?.color;
            const presentation = directFormulaPresentation(renderValue, directType, userNames, {
              metadata: entityRelationsUnavailable ? "unavailable" : entityRelationsPending ? "pending" : "ready",
              users: userOptionsPending ? "pending" : userOptionsError ? "unavailable" : "ready",
            });
            if (presentation.state !== "value") {
              commonContent = (
                <span data-testid="group-formula-state" data-state={presentation.state} className="inline-flex items-center gap-2">
                  {renderProjectionState(presentation.state)}
                  {presentation.state === "unavailable" && (
                    <button
                      type="button"
                      data-testid={`retry-group-formula-${col.pinKey}`}
                      className="text-xs underline"
                      onClick={(event) => {
                        event.stopPropagation();
                        if (directType === "user") void refetchUserOptions();
                        else setRefreshTick((tick) => tick + 1);
                      }}
                    >{t("records.retry", "Повторить")}</button>
                  )}
                </span>
              );
            } else if (directType === "user") {
              commonContent = <span className="text-slate-700" style={{ color: commonTextColor }}>{String(presentation.value)}</span>;
            } else {
              commonContent = renderCellValue(renderField, renderValue, t, userNames, commonTextColor, ml);
            }
          }
          const groupCellBg = commonCellColor ?? groupBodyStyle?.backgroundColor ?? groupBg;
          return (
            <td
              key={col.pinKey}
              className="px-4 py-2.5 align-middle"
              style={{
                ...pinStyle(col.pinKey, groupCellBg),
                ...colWidthStyle(col.pinKey),
                backgroundColor: groupCellBg,
                color: commonTextColor ?? groupBodyStyle?.color,
              }}
            >
              <DataDirectionContent direction={cellDirection(col.field)}>
              {sum !== undefined ? (
                <span className={`text-emerald-700 whitespace-nowrap ${expanded ? "font-bold" : "font-semibold"}`} style={groupBodyStyle?.color ? { color: groupBodyStyle.color } : undefined}>
                  {formatTotalValue(col.field, sum)}
                </span>
              ) : hasCommon ? (
                <span className={`block max-w-[240px] truncate ${expanded ? "font-bold text-slate-900" : "text-slate-500"}`}>{commonContent}</span>
              ) : null}
              </DataDirectionContent>
            </td>
          );
        })}
        {showActionsColumn && <td />}
      </tr>
    );
  };

  return (
    <div className="space-y-2">
      {/* Mobile-only: collapse the whole toolbar behind a single toggle row so
          the table gets the screen space. Desktop (sm+) always shows it. */}
      <div className="flex sm:hidden items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 flex-1 justify-between gap-1.5 text-xs text-slate-600"
          onClick={() => setMobileToolbarOpen((v) => !v)}
        >
          <span className="inline-flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {t("records.mobileToolbarToggle", "Поиск, фильтры и настройки")}
            {(statusFilter.length > 0 || Object.keys(fieldFilters).length > 0 || search.trim() !== "") && (
              <Badge variant="secondary" className="ml-0.5 px-1.5">
                {statusFilter.length + Object.keys(fieldFilters).length + (search.trim() !== "" ? 1 : 0)}
              </Badge>
            )}
          </span>
          <ChevronDown className={cn("w-4 h-4 shrink-0 transition-transform", mobileToolbarOpen && "rotate-180")} />
        </Button>
        {canCreate && (
          <Button size="sm" className="h-8 gap-1 shrink-0 bg-blue-600 hover:bg-blue-700" onClick={openCreate}>
            <Plus className="w-4 h-4" />
          </Button>
        )}
      </div>
      <CollaborationNotice reason={collab.failureReason} />
      <div className={cn("space-y-2", !mobileToolbarOpen && "max-sm:hidden")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {views.length > 1 && (
            <div className="flex items-center gap-1.5 w-full sm:w-auto">
              <LayoutList className="w-4 h-4 text-slate-400 shrink-0" />
              <Select value={selectedView ? String(selectedView.id) : selectedViewId} onValueChange={handleViewChange}>
                <SelectTrigger data-testid="records-view-select" className="h-9 w-full sm:w-56 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {views.map((v: View) => (
                    <SelectItem key={v.id} value={String(v.id)}>
                      <span className="inline-flex items-center gap-1.5">
                        {v.isDefault && <Star className="w-3 h-3 text-amber-500 fill-amber-400" />}
                        {ml(v.nameJson)}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="relative w-full sm:w-auto">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("records.searchPlaceholder", "Поиск…")}
              className="h-9 w-full sm:w-56 pl-8 pr-8 text-sm"
            />
            {(search !== debouncedSearch || (recordsLoading && search.trim() !== "")) && (
              <Loader2 className="w-4 h-4 text-slate-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
            )}
          </div>
          <div className="flex items-center justify-center w-full sm:w-auto rounded-md border border-slate-200 p-0.5 bg-white">
            {([
              ["active", t("records.filterActive", "Активные")],
              ["archived", t("records.filterArchived", "Архив")],
              ["all", t("records.filterAll", "Все")],
            ] as [ArchiveFilter, string][]).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => { setArchived(value); setPage(1); }}
                className={`px-2.5 h-8 text-xs rounded-[5px] transition ${
                  archived === value
                    ? "bg-slate-800 text-white"
                    : "text-slate-500 hover:text-slate-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {/* Collapsed filters toggle lives INLINE in the toolbar row so the
              header stays one row tall on desktop instead of adding a row. */}
          {!setupMode && filtersBarCollapsed && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 text-xs text-slate-600 w-full sm:w-auto"
              onClick={toggleFiltersCollapsed}
            >
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              {t("records.filtersShow", "Показать фильтры")}
              {(statusFilter.length > 0 || Object.keys(fieldFilters).length > 0) && (
                <Badge variant="secondary" className="ml-0.5 px-1.5">
                  {statusFilter.length + Object.keys(fieldFilters).length}
                </Badge>
              )}
              <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
            </Button>
          )}
          {bulkAvailable && (
            <Button
              type="button"
              variant={bulkMode ? "default" : "outline"}
              size="sm"
              className="h-9 gap-1.5 text-xs w-full sm:w-auto"
              onClick={() => {
                setBulkMode((m) => !m);
                setSelectedIds(new Set());
              }}
            >
              <ListChecks className="w-3.5 h-3.5 shrink-0" />
              {t("records.bulkToggle", "Выбрать")}
            </Button>
          )}
          {showBulk && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 gap-1.5 text-xs w-full sm:w-auto border-blue-300 text-blue-700"
                   disabled={selectedIds.size === 0 || bulkMutation.isPending || bulkFieldMutationPending}
                >
                  {t("records.bulkActions", "Действия")}
                  <Badge variant="secondary" className="px-1.5">{selectedIds.size}</Badge>
                  <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                 {bulkFieldEditAvailable && (
                   <DropdownMenuItem
                     onClick={() => {
                       setBulkEditFieldToken("");
                       setBulkEditValue("");
                       setBulkEditClear(false);
                       setBulkEditOpen(true);
                     }}
                   >
                     <Pencil className="w-3.5 h-3.5 mr-2" />
                     {t("records.bulkEditFields", "Изменить поля")}
                   </DropdownMenuItem>
                 )}
                {bulkRecordActionsAvailable && canUpdate && (
                  <DropdownMenuItem onClick={() => setBulkConfirm("archive")}>
                    <Archive className="w-3.5 h-3.5 mr-2" />
                    {t("records.toArchive", "В архив")}
                  </DropdownMenuItem>
                )}
                {bulkRecordActionsAvailable && canUpdate && archived !== "active" && (
                  <DropdownMenuItem onClick={() => setBulkConfirm("unarchive")}>
                    <ArchiveRestore className="w-3.5 h-3.5 mr-2" />
                    {t("records.restoreFromArchive", "Восстановить из архива")}
                  </DropdownMenuItem>
                )}
                {bulkRecordActionsAvailable && canDelete && (
                  <DropdownMenuItem className="text-red-600 focus:text-red-600" onClick={() => setBulkConfirm("delete")}>
                    <Trash2 className="w-3.5 h-3.5 mr-2" />
                    {t("records.delete", "Удалить")}
                  </DropdownMenuItem>
                )}
                {bulkRecordActionsAvailable && isSuperAdmin && (
                  <DropdownMenuItem
                    disabled={selectedIds.size < 2}
                    onClick={() => {
                      setMergeTargetId(null);
                      setMergeOpen(true);
                    }}
                  >
                    <Merge className="w-3.5 h-3.5 mr-2" />
                    {t("records.mergeAction", "Объединить записи")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
          <span
            className="sr-only"
            data-testid="collab-connection-status"
            data-reason={collab.failureReason ?? undefined}
            data-state={collab.connected ? "connected" : "disconnected"}
            data-reconnect-refreshes={collabReconnectRefreshes}
          >
            {collab.connected ? "connected" : "disconnected"}
          </span>
          {activeCollabUsers.length > 0 && (
            <div data-testid="collab-avatar-list" className="flex items-center mr-2 relative" style={{ height: "28px" }}>
              {visibleCollabUsers.map((u, i) => (
                <HoverCard key={`${u.userId}:${u.clientId ?? i}`} openDelay={200}>
                  <HoverCardTrigger asChild>
                    <div
                      data-testid="collab-avatar"
                      data-user-id={u.userId}
                      className="w-7 h-7 rounded-full border-2 border-white flex items-center justify-center text-[10px] font-bold text-white relative shadow-sm cursor-default"
                      style={{
                        backgroundColor: u.color,
                        marginLeft: i > 0 ? "-8px" : "0",
                        zIndex: visibleCollabUsers.length - i
                      }}
                    >
                      {u.name.substring(0, 2).toUpperCase()}
                    </div>
                  </HoverCardTrigger>
                  <HoverCardContent data-testid="collab-avatar-popover" className="w-auto py-1.5 px-2.5 text-xs z-50">
                    <div className="font-medium text-slate-800">{u.name}</div>
                    <div className="text-slate-500 mt-0.5">{u.editing ? t("collaboration.statusEditing", "Редактирует...") : t("collaboration.statusViewing", "Просматривает")}</div>
                  </HoverCardContent>
                </HoverCard>
              ))}
              {extraCollabUsers > 0 && (
                <HoverCard openDelay={200}>
                  <HoverCardTrigger asChild>
                    <div
                      data-testid="collab-avatar-overflow"
                      className="w-7 h-7 rounded-full border-2 border-white flex items-center justify-center text-[10px] font-bold text-slate-600 bg-slate-100 shadow-sm relative cursor-default"
                      style={{ marginLeft: "-8px", zIndex: 0 }}
                    >
                      +{extraCollabUsers}
                    </div>
                  </HoverCardTrigger>
                  <HoverCardContent data-testid="collab-avatar-overflow-list" className="w-auto py-1.5 px-2.5 text-xs z-50">
                    {activeCollabUsers.slice(visibleCollabUsers.length).map((u, i) => (
                      <div data-testid="collab-avatar-overflow-user" data-user-id={u.userId} key={`${u.userId}:${u.clientId ?? i}`} className="flex items-center gap-2 py-0.5">
                        <div className="w-2 h-2 rounded-full" style={{ backgroundColor: u.color }} />
                        <span>{u.name}</span>
                      </div>
                    ))}
                  </HoverCardContent>
                </HoverCard>
              )}
            </div>
          )}
          {pivotAvailable && !setupMode && (
            <div className="flex items-center justify-center w-full sm:w-auto rounded-md border border-slate-200 p-0.5 bg-white">
              {([
                [false, t("pivot.modeTable", "Таблица")],
                [true, t("pivot.modePivot", "Сводная")],
              ] as [boolean, string][]).map(([value, label]) => (
                <button
                  key={String(value)}
                  type="button"
                  onClick={() => setPivotMode(value)}
                  className={`px-2.5 h-8 text-xs rounded-[5px] transition ${
                    pivotMode === value ? "bg-slate-800 text-white" : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {showGroups && !setupMode && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setExpandAll(!(expandAll && groupExceptions.size === 0));
                setGroupExceptions(new Set());
              }}
              className="w-full sm:w-auto justify-center gap-2"
            >
              {expandAll && groupExceptions.size === 0 ? (
                <ChevronsDownUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronsUpDown className="w-4 h-4 shrink-0" />
              )}
              {expandAll && groupExceptions.size === 0
                ? t("records.collapseAllGroups", "Свернуть все группы")
                : t("records.expandAllGroups", "Развернуть все группы")}
            </Button>
          )}
          {kanbanAvailable && !setupMode && (
            <div className="flex items-center justify-center w-full sm:w-auto rounded-md border border-slate-200 p-0.5 bg-white">
              {([[true, t("pivot.modeTable", "Таблица")], [false, t("kanban.modeKanban", "Канбан")]] as [boolean, string][]).map(([value, label]) => (
                <button key={String(value)} type="button" onClick={() => setKanbanTableMode(value)}
                  className={`px-2.5 h-8 text-xs rounded-[5px] transition ${kanbanTableMode === value ? "bg-slate-800 text-white" : "text-slate-500 hover:text-slate-700"}`}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {calendarAvailable && !setupMode && (
            <div className="flex items-center justify-center w-full sm:w-auto rounded-md border border-slate-200 p-0.5 bg-white">
              {([
                [false, t("pivot.modeTable", "Таблица")],
                [true, t("calendar.modeCalendar", "Календарь")],
              ] as [boolean, string][]).map(([value, label]) => (
                <button
                  key={String(value)}
                  type="button"
                  onClick={() => setCalendarActive(value)}
                  className={`px-2.5 h-8 text-xs rounded-[5px] transition ${
                    calendarActive === value ? "bg-slate-800 text-white" : "text-slate-500 hover:text-slate-700"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {(canConfigureColumns || canEditMirrorLabels) && (
            <Button
              type="button"
              variant={setupMode ? "default" : "outline"}
              onClick={() => { setSetupMode((s) => !s); setEditingCell(null); setAddingRow(false); }}
              className={`w-full sm:w-auto justify-center gap-2 ${setupMode ? "bg-amber-500 hover:bg-amber-600" : ""}`}
            >
              <Settings2 className="w-4 h-4 shrink-0" />
              {t("records.setupMode", "Режим настройки")}
            </Button>
          )}
          {canCreate && !setupMode && (
            <Button onClick={openCreate} className="w-full sm:w-auto justify-center gap-2 bg-blue-600 hover:bg-blue-700">
              <Plus className="w-4 h-4 shrink-0" />
              {t("records.add", "Добавить запись")}
            </Button>
          )}
        </div>
      </div>

      {!setupMode && !filtersBarCollapsed && (
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={toggleFiltersCollapsed}
            className="col-span-2 sm:col-span-1 flex items-center justify-start shrink-0 text-slate-400 hover:text-slate-600"
            title={t("records.filtersHide", "Свернуть фильтры")}
          >
            <Filter className="w-4 h-4 shrink-0" />
            <ChevronDown className="w-3.5 h-3.5 rotate-180" />
          </button>
          {selectedView && ((selectedConfig.filters?.length ?? 0) > 0 || !!selectedConfig.search?.trim()) && (
            <div className="col-span-2 sm:col-span-1 flex flex-wrap items-center gap-1.5 border-r border-slate-200 pr-3 mr-1">
              {(selectedConfig.filters ?? []).map((f: ViewFilterCondition, i: number) => {
                const isPage = f.source === "page";
                const field = isPage
                  ? pageFields.find((pf: PageField) => pf.fieldKey === f.field)
                  : allFields.find((af: Field) => af.fieldKey === f.field);
                const fieldName = field ? ml(field.nameJson) : f.field;
                const opLabel = t(`views.op_${f.operator}`, operatorLabel(f.operator));
                const valText = filterValueToText(f.value);
                const text = valText ? `${opLabel} ${valText}` : opLabel;
                return (
                  <Badge key={i} variant="secondary" className="bg-slate-100 text-slate-600 font-normal h-7 flex items-center gap-1">
                    <span className="font-medium">{fieldName}:</span>
                    <span>{text}</span>
                  </Badge>
                );
              })}
              {selectedConfig.search?.trim() && (
                <Badge variant="secondary" className="bg-slate-100 text-slate-600 font-normal h-7 flex items-center gap-1">
                  <span className="font-medium">{t("views.textSearch", "Поиск")}:</span>
                  <span>{selectedConfig.search.trim()}</span>
                </Badge>
              )}
            </div>
          )}

          {filterableStatuses.length > 0 && (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={`h-9 gap-1.5 text-sm w-full justify-between sm:w-auto sm:justify-center ${statusFilter.length > 0 ? "border-blue-400 text-blue-700" : ""}`}
                >
                  <span className="truncate">{t("records.status", "Статус")}</span>
                  {statusFilter.length > 0 && (
                    <Badge variant="secondary" className="ml-0.5 px-1.5">{statusFilter.length}</Badge>
                  )}
                  <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0 ml-auto sm:ml-0" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] p-0">
                {/* Plain overflow div, NOT Radix ScrollArea (h-full viewport
                    breaks under max-height-only parent — list clips, no scroll). */}
                <div className="max-h-64 overflow-y-auto">
                  <div className="p-1">
                    {filterableStatuses.map((s: Status) => (
                      <label
                        key={s.id}
                        className="flex min-w-0 items-center gap-2 px-2 py-1.5 rounded hover:bg-slate-50 cursor-pointer text-sm"
                      >
                        <Checkbox className="shrink-0" checked={statusFilter.includes(s.id)} onCheckedChange={() => toggleStatus(s.id)} />
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: s.color }} />
                        <CompactStatus className="min-w-0 [overflow-wrap:anywhere]" name={ml(s.nameJson)} nameJson={s.nameJson} displayTags={s.displayTags} ml={ml} />
                      </label>
                    ))}
                  </div>
                </div>
                {statusFilter.length > 0 && (
                  <div className="p-1.5 border-t border-slate-100">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="w-full h-7 text-xs text-slate-500"
                      onClick={() => { setStatusFilter([]); setPage(1); }}
                    >
                      {t("records.filterClearField", "Очистить")}
                    </Button>
                  </div>
                )}
              </PopoverContent>
            </Popover>
          )}
          {filterableFields.map((f: Field) => {
            // A relation/lookup field projects another entity's field; route it by its EFFECTIVE
            // (projected) type so a lookup pointing at a date gets the calendar, not the checklist.
            const effType =
              f.fieldType === "relation" || f.fieldType === "lookup"
                ? ((entityRelatedColMeta.get(f.fieldKey)?.relatedFieldType ??
                    knownRelatedFieldTypes.get(f.fieldKey) ??
                    "text") as Field["fieldType"])
                : f.fieldType;
            return effType === "date" || effType === "datetime" || effType === "created_at" ? (
              <DateFilterPopover
                key={f.id}
                field={f}
                value={dateFilters[f.fieldKey]}
                onChange={(range) => setDateFilter(f.fieldKey, range)}
                ml={ml}
                t={t}
                getAvailableDays={getFilterOptions}
                triggerClassName="w-full justify-start sm:w-auto sm:justify-center"
              />
            ) : (
              <FieldFilterPopover
                key={f.id}
                field={f}
                selected={fieldFilters[f.fieldKey] ?? []}
                onChange={(vals) => setFieldFilter(f.fieldKey, vals)}
                getOptions={getFilterOptions}
                ml={ml}
                t={t}
                userNames={userNames}
                effectiveType={effType}
                triggerClassName="w-full justify-between sm:w-auto sm:justify-center"
              />
            );
          })}
          {customFilterDefs.map((def) => (
            <CustomFilterChip
              key={`cf-${def.id}`}
              def={def}
              inputs={customFilterInputs[def.id] ?? {}}
              active={!!customFilterActive[def.id]}
              onToggle={() => toggleCustomFilter(def.id)}
              onSetInput={(inputId, value) => setCustomFilterInput(def.id, inputId, value)}
              onClear={() => clearCustomFilter(def.id)}
              ml={ml}
              t={t}
            />
          ))}
          {filterablePageFields.map((pf: PageField) =>
            pf.fieldType === "date" || pf.fieldType === "datetime" ? (
              <DateFilterPopover
                key={`pf-${pf.id}`}
                field={pageFieldAsFilterField(pf)}
                value={pageDateFilters[pf.fieldKey]}
                onChange={(range) => setPageDateFilter(pf.fieldKey, range)}
                ml={ml}
                t={t}
                getAvailableDays={getPageFilterOptions}
                triggerClassName="w-full justify-start sm:w-auto sm:justify-center"
              />
            ) : (
              <FieldFilterPopover
                key={`pf-${pf.id}`}
                field={pageFieldAsFilterField(pf)}
                selected={pageFieldFilters[pf.fieldKey] ?? []}
                onChange={(vals) => setPageFieldFilter(pf.fieldKey, vals)}
                getOptions={getPageFilterOptions}
                ml={ml}
                t={t}
                userNames={userNames}
                effectiveType={pf.fieldType}
                triggerClassName="w-full justify-between sm:w-auto sm:justify-center"
              />
            ),
          )}
          {/* Quick sort toggle: newest records (by system creation date) first.
              Uses the reserved __created_at__ sort key — a userSorts override, so
              a header click or the default sort takes back over when turned off. */}
          <Button
            type="button"
            variant={newestFirst ? "secondary" : "outline"}
            size="sm"
            className={`h-9 gap-1.5 col-span-2 w-full justify-center sm:col-span-1 sm:w-auto ${newestFirst ? "border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100" : "text-slate-600"}`}
            onClick={toggleNewestFirst}
            title={t("records.newestFirstHint", "Показать последние добавленные записи сверху")}
          >
            {newestFirst ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUpDown className="w-3.5 h-3.5 opacity-60" />}
            {t("records.newestFirst", "Сначала новые")}
          </Button>
          {(hasExclusion || statuses.some(s => s.hideByDefault)) && (
            <label className="flex items-center gap-2 h-9 px-2.5 rounded-md border border-slate-200 bg-white text-sm text-slate-600 cursor-pointer col-span-2 w-full justify-center sm:col-span-1 sm:w-auto">
              <Checkbox checked={showHidden} onCheckedChange={(v) => { setShowHidden(v === true); setPage(1); }} />
              <span className="truncate">{t("records.showHidden", "Показать скрытые")}</span>
            </label>
          )}
          {hasActiveFilters && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 gap-1 text-slate-500 col-span-2 w-full justify-center sm:col-span-1 sm:w-auto"
              onClick={resetFilters}
            >
              <X className="w-3.5 h-3.5" />
              {t("records.filterReset", "Сбросить фильтры")}
            </Button>
          )}
        </div>
      )}
      </div>

      {setupMode && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
            <Settings2 className="w-4 h-4" />
            {t("records.setupHint", "Режим настройки включён. Нажмите на заголовок колонки, чтобы изменить её свойства и права, или «+», чтобы добавить новую колонку.")}
          </div>
          {pageId != null && canAdmin("pages") && (
            <div className="rounded-md border border-slate-200 bg-white">
              <button
                type="button"
                onClick={() => setPageSetupPanelsOpen((v) => !v)}
                className="flex w-full items-center gap-2 px-3 py-2.5 text-sm font-medium text-slate-700"
                aria-expanded={pageSetupPanelsOpen}
              >
                <Settings2 className="w-4 h-4 text-slate-400 shrink-0" />
                <span className="text-left">{t("records.pageSetupPanelsTitle", "Настройки страницы")}</span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 shrink-0 ml-auto transition-transform ${pageSetupPanelsOpen ? "rotate-180" : ""}`}
                />
              </button>
              {pageSetupPanelsOpen && (
                <div className="space-y-2 px-2 pb-2">
          {pageId != null && canAdmin("pages") && (
            <div className="rounded-md border border-slate-200 bg-white px-3 py-3 space-y-2">
              <button
                type="button"
                onClick={() => setPageFilterSettingsOpen((v) => !v)}
                className="flex w-full items-center gap-2 text-sm font-medium text-slate-700"
                aria-expanded={pageFilterSettingsOpen}
              >
                <Filter className="w-4 h-4 text-slate-400 shrink-0" />
                <span className="text-left">{t("records.pageDefaultFilterTitle", "Фильтр по умолчанию для этой страницы")}</span>
                {(hasStoredDefaultQuickFilter || hasExclusion) && (
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                )}
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 shrink-0 ml-auto transition-transform ${pageFilterSettingsOpen ? "rotate-180" : ""}`}
                />
              </button>
              {pageFilterSettingsOpen && (
              <>
              <p className="text-xs text-slate-500 leading-relaxed">
                {t(
                  "records.pageDefaultFilterHint",
                  "Выставьте нужные фильтры в панели над таблицей (в обычном режиме), затем сохраните их здесь. При открытии страницы они применятся автоматически, но пользователь сможет их изменить или очистить. Фильтр по умолчанию не может показать строки, скрытые фильтром вида.",
                )}
              </p>
              <div className="text-xs text-slate-600">
                {activeQuickFilterFieldLabels.length > 0 || statusFilter.length > 0 ? (
                  <span>
                    <span className="text-slate-400">{t("records.pageDefaultFilterCurrent", "Будет сохранено")}: </span>
                    {[
                      ...activeQuickFilterFieldLabels,
                      ...(statusFilter.length > 0 ? [`${t("records.status", "Статус")} (${statusFilter.length})`] : []),
                    ].join(", ")}
                  </span>
                ) : (
                  <span className="text-slate-400">
                    {t("records.pageDefaultFilterEmpty", "Сейчас фильтры не выбраны — сохранять нечего.")}
                  </span>
                )}
              </div>
              {hasStoredDefaultQuickFilter && (
                <div className="text-xs text-emerald-600">
                  {t("records.pageDefaultFilterStored", "Для страницы уже задан фильтр по умолчанию.")}
                </div>
              )}

              {/* SOFT exclusion default: hide rows matching these values until the
                  viewer flips «Показать скрытые» in the bar. Authored from the
                  field's CONFIGURED options + the full status list (not sampled
                  from existing rows). Never widens beyond the view's hard filter. */}
              <div className="rounded-md border border-slate-100 bg-slate-50/60 px-3 py-2.5 space-y-2">
                <div className="text-sm font-medium text-slate-600">
                  {t("records.pageExcludeTitle", "Скрывать строки по умолчанию (кроме…)")}
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {t(
                    "records.pageExcludeHint",
                    "Отметьте значения, строки с которыми нужно скрыть при открытии страницы. Пользователь сможет показать их галочкой «Показать скрытые». Скрытие не может показать строки, запрещённые фильтром вида.",
                  )}
                </p>
                {statuses.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-slate-400">{t("records.status", "Статус")}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {statuses.map((s: Status) => {
                        const on = excludeStatusDraft.includes(s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => toggleExcludeStatus(s.id)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                              on
                                ? "border-rose-300 bg-rose-50 text-rose-700"
                                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                            }`}
                          >
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: s.color }} />
                            <span className="truncate max-w-[10rem]">{ml(s.nameJson)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {excludableSelectFields.map((f: Field) => {
                  const opts = normalizeSelectOptions(f.optionsJson);
                  const picked = excludeFieldDraft[f.fieldKey] ?? [];
                  const emptyOn = excludeEmptyFieldDraft.includes(f.fieldKey);
                  return (
                    <div key={f.fieldKey} className="space-y-1">
                      <div className="text-xs font-medium text-slate-400">{ml(f.nameJson)}</div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleExcludeEmptyField(f.fieldKey)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                            emptyOn
                              ? "border-rose-300 bg-rose-50 text-rose-700"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {t("records.filterEmptyValue", "(Пусто)")}
                        </button>
                        {opts.map((o) => {
                          const on = picked.includes(o.value);
                          return (
                            <button
                              key={o.value}
                              type="button"
                              onClick={() => toggleExcludeFieldValue(f.fieldKey, o.value)}
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                                on
                                  ? "border-rose-300 bg-rose-50 text-rose-700"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              <span className="truncate max-w-[10rem]">{ml(o.labelJson) || o.value}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {excludablePageSelectFields.map((pf: PageField) => {
                  const opts = normalizeSelectOptions(pf.optionsJson);
                  const picked = excludePageFieldDraft[pf.fieldKey] ?? [];
                  const emptyOn = excludeEmptyPageFieldDraft.includes(pf.fieldKey);
                  return (
                    <div key={`pf-${pf.id}`} className="space-y-1">
                      <div className="text-xs font-medium text-slate-400">
                        {ml(pf.nameJson)}{" "}
                        <span className="text-slate-300">· {t("records.pageLocalFieldTag", "поле страницы")}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleExcludeEmptyPageField(pf.fieldKey)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                            emptyOn
                              ? "border-rose-300 bg-rose-50 text-rose-700"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {t("records.filterEmptyValue", "(Пусто)")}
                        </button>
                        {opts.map((o) => {
                          const on = picked.includes(o.value);
                          return (
                            <button
                              key={o.value}
                              type="button"
                              onClick={() => toggleExcludePageFieldValue(pf.fieldKey, o.value)}
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                                on
                                  ? "border-rose-300 bg-rose-50 text-rose-700"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              <span className="truncate max-w-[10rem]">{ml(o.labelJson) || o.value}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {hasExclusionDraft && (
                  <div className="text-xs text-rose-600">
                    {t("records.pageExcludeSelected", "Будет скрыто значений")}:{" "}
                    {Object.values(cleanExcludeFieldDraft).reduce((n, v) => n + v.length, 0) +
                      Object.values(cleanExcludePageFieldDraft).reduce((n, v) => n + v.length, 0) +
                      cleanExcludeEmptyFieldDraft.length +
                      cleanExcludeEmptyPageFieldDraft.length +
                      excludeStatusDraft.length}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-0.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={saveDefaultQuickFilter}
                  disabled={
                    savePageDefaultFilterMutation.isPending ||
                    (activeQuickFilterFieldLabels.length === 0 && statusFilter.length === 0 && !hasExclusionDraft)
                  }
                  className="gap-1.5"
                >
                  {t("records.pageDefaultFilterSave", "Сохранить текущие фильтры как фильтр по умолчанию")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={clearDefaultQuickFilter}
                  disabled={savePageDefaultFilterMutation.isPending || !hasStoredDefaultQuickFilter}
                  className="gap-1.5 text-slate-500"
                >
                  {t("records.pageDefaultFilterClear", "Очистить фильтр по умолчанию")}
                </Button>
              </div>
              </>
              )}
            </div>
          )}
          {pageId != null && canAdmin("pages") && (
            <div className="rounded-md border border-slate-200 bg-white px-3 py-3 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <Filter className="w-4 h-4 text-slate-400 shrink-0" />
                <span>{t("records.filtersDefaultStateTitle", "Панель фильтров по умолчанию")}</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {t(
                  "records.filtersDefaultStateHint",
                  "Как панель фильтров будет показана при открытии этой страницы. Пользователь сможет свернуть или развернуть её вручную.",
                )}
              </p>
              <Select
                value={filtersCollapsedDefault ? "collapsed" : "expanded"}
                onValueChange={(v) => saveFiltersCollapsedDefault(v === "collapsed")}
                disabled={savePageGroupDefaultMutation.isPending}
              >
                <SelectTrigger className="h-9 w-full sm:w-72 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="expanded">
                    {t("records.filtersDefaultExpanded", "Развёрнута (показывать фильтры)")}
                  </SelectItem>
                  <SelectItem value="collapsed">
                    {t("records.filtersDefaultCollapsed", "Свёрнута (скрывать фильтры)")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {pageId != null && canAdmin("pages") && (
            <div className="rounded-md border border-slate-200 bg-white px-3 py-3 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <ArrowUpDown className="w-4 h-4 text-slate-400 shrink-0" />
                <span>{t("records.pageDefaultSortTitle", "Сортировка по умолчанию для этой страницы")}</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {t(
                  "records.pageDefaultSortHint",
                  "Записи на этой странице будут открываться отсортированными по выбранному полю — независимо от сортировки в настройках видов сущности. Пользователь всё равно сможет пересортировать таблицу, нажав на заголовок колонки.",
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={pageDefaultSortsClean[0]?.field ?? "__none__"}
                  onValueChange={(v) =>
                    savePageDefaultSort(
                      v === "__none__" ? null : v,
                      pageDefaultSortsClean[0]?.direction ?? "asc",
                    )
                  }
                  disabled={savePageGroupDefaultMutation.isPending}
                >
                  <SelectTrigger className="h-9 w-full sm:w-72 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">
                      {t("records.pageDefaultSortInherit", "Наследовать (как в виде/сущности)")}
                    </SelectItem>
                    <SelectItem value={SYSTEM_SORT_CREATED_AT}>
                      {t("records.sortCreatedAt", "Дата создания (системная)")}
                    </SelectItem>
                    {sortableFields.map((f: Field) => (
                      <SelectItem key={f.fieldKey} value={f.fieldKey}>
                        {ml(f.nameJson)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={pageDefaultSortsClean[0]?.direction ?? "asc"}
                  onValueChange={(v) => {
                    const f = pageDefaultSortsClean[0]?.field;
                    if (f) savePageDefaultSort(f, v as "asc" | "desc");
                  }}
                  disabled={savePageGroupDefaultMutation.isPending || !pageDefaultSortsClean[0]}
                >
                  <SelectTrigger className="h-9 w-full sm:w-48 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="asc">{t("records.sortAsc", "По возрастанию")}</SelectItem>
                    <SelectItem value="desc">{t("records.sortDesc", "По убыванию")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          {pageId != null && canAdmin("pages") && (
            <div className="rounded-md border border-slate-200 bg-white px-3 py-3 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <LayoutList className="w-4 h-4 text-slate-400 shrink-0" />
                <span>{t("records.pagePageSizeTitle", "Записей на странице (для этой страницы)")}</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {t(
                  "records.pagePageSizeHint",
                  "Сколько строк показывать в таблице на этой странице. «Наследовать» — как задано в настройках вида/сущности (или 50).",
                )}
              </p>
              <Select
                value={
                  typeof pageDefaultPageSize === "number" && PAGE_SIZE_OPTIONS.includes(pageDefaultPageSize)
                    ? String(pageDefaultPageSize)
                    : "__inherit__"
                }
                onValueChange={(v) => {
                  savePageGroupDefaultMutation.mutate(
                    {
                      id: pageId,
                      data: {
                        defaultPageSize:
                          v === "__inherit__" ? null : (Number(v) as 50 | 100 | 200 | 300 | 500),
                      },
                    },
                    {
                      onSuccess: () =>
                        toast({ title: t("records.pagePageSizeSaved", "Число записей на странице сохранено") }),
                    },
                  );
                }}
                disabled={savePageGroupDefaultMutation.isPending}
              >
                <SelectTrigger className="h-9 w-full sm:w-72 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__inherit__">
                    {t("records.pagePageSizeInherit", "Наследовать (как в виде/сущности)")}
                  </SelectItem>
                  {PAGE_SIZE_OPTIONS.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {pageId != null && canAdmin("pages") && (
            <div className="rounded-md border border-slate-200 bg-white px-3 py-3 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <Plus className="w-4 h-4 text-slate-400 shrink-0" />
                <span>{t("records.pageCreateTitle", "Создание записей на этой странице")}</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {t(
                  "records.pageCreateHint",
                  "Запретить добавление новых записей с этой страницы для всех, включая администраторов. Запрет проверяется и на сервере. На других страницах этой сущности создание работает как обычно.",
                )}
              </p>
              <Select
                value={pageDisableCreate ? "disabled" : "enabled"}
                onValueChange={(v) => saveDisableCreate(v === "disabled")}
                disabled={savePageGroupDefaultMutation.isPending}
              >
                <SelectTrigger className="h-9 w-full sm:w-72 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="enabled">
                    {t("records.pageCreateEnabled", "Разрешить добавление записей")}
                  </SelectItem>
                  <SelectItem value="disabled">
                    {t("records.pageCreateDisabled", "Запретить добавление записей")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {pageId != null && canAdmin("pages") && statuses.length > 0 && (
            <div className="rounded-md border border-slate-200 bg-white px-3 py-3 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <Filter className="w-4 h-4 text-slate-400 shrink-0" />
                <span>{t("records.statusColumnTitle", "Столбец «Статус»")}</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {t(
                  "records.statusColumnHint",
                  "Скрыть столбец статуса в таблице на этой странице для всех, включая администраторов. Это только отображение — статусы и рабочий процесс продолжают работать.",
                )}
              </p>
              <Select
                value={pageHideStatusColumn ? "hidden" : "visible"}
                onValueChange={(v) => saveHideStatusColumn(v === "hidden")}
                disabled={savePageGroupDefaultMutation.isPending}
              >
                <SelectTrigger className="h-9 w-full sm:w-72 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="visible">
                    {t("records.statusColumnVisible", "Показывать столбец «Статус»")}
                  </SelectItem>
                  <SelectItem value="hidden">
                    {t("records.statusColumnHidden", "Скрывать столбец «Статус»")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {canConfigureColumns && statuses.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-white px-3 py-3 space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <CircleDot className="w-4 h-4 text-amber-500 shrink-0" />
                <span>{t("records.statusConfigTitle", "Настройка системного статуса")}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(["ru", "en", "he"] as const).map((language) => (
                  <div key={language} className="space-y-1">
                    <Label className="text-xs uppercase">{language}</Label>
                    <Input
                      data-testid={`input-status-name-${language}`}
                      value={statusConfigName[language] ?? ""}
                      onChange={(event) =>
                        setStatusConfigName((current) => ({ ...current, [language]: event.target.value }))
                      }
                      placeholder={t("records.status", "Статус")}
                      className="h-8"
                    />
                  </div>
                ))}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <Select
                  value={statusConfigPolicy}
                  onValueChange={(value) =>
                    setStatusConfigPolicy(value as "allowed" | "disabled_all" | "disabled_users")
                  }
                >
                  <SelectTrigger data-testid="select-status-manual-policy" className="h-8 sm:w-72">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="allowed">{t("records.statusManualAllowed", "Разрешено всем")}</SelectItem>
                    <SelectItem value="disabled_all">{t("records.statusManualDisabledAll", "Запрещено всем")}</SelectItem>
                    <SelectItem value="disabled_users">{t("records.statusManualDisabledUsers", "Запрещено выбранным пользователям")}</SelectItem>
                  </SelectContent>
                </Select>
                {statusConfigPolicy === "disabled_users" && (
                  <Popover open={statusUsersOpen} onOpenChange={setStatusUsersOpen}>
                    <PopoverTrigger asChild>
                      <Button data-testid="button-select-status-users" type="button" variant="outline" size="sm" className="h-8 justify-between sm:w-72">
                        {statusConfigUserIds.length > 0
                          ? `${t("records.statusUsersSelected", "Выбрано пользователей")}: ${statusConfigUserIds.length}`
                          : t("records.statusSelectUsers", "Выберите пользователей")}
                        <ChevronsUpDown className="w-3.5 h-3.5" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-72 p-0" align="start">
                      <Command>
                        <CommandInput placeholder={t("records.userSearch", "Поиск пользователя...")} />
                        <CommandList>
                          <CommandEmpty>{t("records.userNotFound", "Пользователь не найден")}</CommandEmpty>
                          <CommandGroup>
                            {userOptions.filter(option => !option.isServiceAccount).map((option: UserOption) => {
                              const checked = statusConfigUserIds.includes(option.id);
                              return (
                                <CommandItem
                                  key={option.id}
                                  value={`${option.name} ${option.id}`}
                                  onSelect={() =>
                                    setStatusConfigUserIds((current) =>
                                      checked ? current.filter((id) => id !== option.id) : [...current, option.id],
                                    )
                                  }
                                >
                                  <Check className={cn("mr-2 h-4 w-4", checked ? "opacity-100" : "opacity-0")} />
                                  {option.name}
                                </CommandItem>
                              );
                            })}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                )}
                <Button
                  data-testid="button-save-status-config"
                  type="button"
                  size="sm"
                  className="h-8"
                  disabled={updateStatusConfigMutation.isPending}
                  onClick={saveStatusConfig}
                >
                  {updateStatusConfigMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : t("common.save", "Сохранить")}
                </Button>
              </div>
            </div>
          )}
          {pageId != null && canAdmin("pages") && Boolean(groupByFieldKey) && (
            <div className="rounded-md border border-slate-200 bg-white px-3 py-3 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <ChevronsUpDown className="w-4 h-4 text-slate-400 shrink-0" />
                <span>{t("records.groupDefaultStateTitle", "Состояние групп по умолчанию")}</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {t(
                  "records.groupDefaultStateHint",
                  "Как группы будут показаны при открытии этой страницы. Пользователь сможет переключить вручную.",
                )}
              </p>
              <Select
                value={groupDefaultExpanded ? "expanded" : "collapsed"}
                onValueChange={(v) => saveGroupDefaultExpanded(v === "expanded")}
                disabled={savePageGroupDefaultMutation.isPending}
              >
                <SelectTrigger className="h-9 w-full sm:w-72 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="collapsed">
                    {t("records.groupCollapseAll", "Свернуть все группы")}
                  </SelectItem>
                  <SelectItem value="expanded">
                    {t("records.groupExpandAll", "Развернуть все группы")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-400 mr-1">{t("records.manageEntity", "Управление сущностью")}:</span>
            {[
              { to: `/admin/entities/${entityId}/fields`, icon: Columns3, label: t("records.manageFields", "Поля") },
              { to: `/admin/entities/${entityId}/statuses`, icon: CircleDot, label: t("records.manageStatuses", "Статусы") },
              { to: `/admin/entities/${entityId}/relations`, icon: Share2, label: t("records.manageRelations", "Связи") },
              { to: `/admin/entities/${entityId}/views`, icon: LayoutList, label: t("records.manageViews", "Виды") },
              { to: `/admin/entities/${entityId}/workflow`, icon: Workflow, label: t("records.manageProcesses", "Процессы") },
              { to: `/admin/entities/${entityId}/automations`, icon: Zap, label: t("records.manageAutomations", "Автоматизации") },
              { to: `/admin/entities/${entityId}/custom-filters`, icon: Filter, label: t("records.manageCustomFilters", "Кастомные фильтры") },
            ].map(({ to, icon: Icon, label }) => (
              <Button key={to} asChild variant="outline" size="sm" className="h-8 gap-1.5">
                <Link href={to}>
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </Link>
              </Button>
            ))}
          </div>
        </div>
      )}

      {showKanban && kanbanConfig ? (
        recordsBootstrapReady ? (
          <KanbanView
            statusScope={pageStatusScope}
            key={`${entityId}:${permPageId ?? ""}:${selectedViewId ?? ""}`}
            entityId={entityId}
            config={kanbanConfig}
            baseQuery={kanbanBaseQuery}
            fields={visibleFormFields}
            pageFields={pageFields}
            statuses={statuses.filter(s => !hiddenRowStatusIds.has(s.id))}
            userNames={userNames}
            renderCellValue={renderCellValue}
            onEdit={openEdit}
            onView={openView}
            canEdit={canUpdate}
            canArchive={record => canUpdate && !record.archivedAt}
            onDataChanged={invalidate}
            interceptMove={(record, next) => {
              if (transferGate.intercepts(next)) {
                transferGate.openTransfer(record.id, `#${record.id}`);
                return true;
              }
              if (docsGate.requires(next)) {
                void docsGate.open(record, next!);
                return true;
              }
              return false;
            }}
            canMove={record => canUpdate && statusManualEditable && !record.archivedAt}
            allowedStatuses={record => statuses.filter(status => {
              if (hiddenStatusIds.has(status.id) || hiddenRowStatusIds.has(status.id)) return false;
              if (!workflowActiveForRecord(record) || record.statusId === status.id) return true;
              const transition = transitions.find(tr => tr.fromStatusId === record.statusId && tr.toStatusId === status.id)
                ?? transitions.find(tr => tr.fromStatusId == null && tr.toStatusId === status.id);
              return !!transition && (!transition.allowedRoleIds?.length || transition.allowedRoleIds.some(id => userRoleIds.includes(id)));
            })}
            allowNoStatus={entity?.allowNoStatus === true && allowNoStatus}
            refreshTick={refreshTick}
            ml={ml}
            pageTextDirection={pageTextDirection}
            appTextDirection={appSettings?.textDirection}
          />
        ) : <div className="p-8 text-center text-slate-500">{t("common.loading", "Загрузка…")}</div>
      ) : showCalendar && calendarConfig ? (
        <Card className="border-slate-200 shadow-sm">
          <CardContent className="p-3 sm:p-4">
            <CalendarView
              entityId={entityId}
              config={calendarConfig}
              baseQuery={calendarBaseQuery}
              fields={visibleFormFields}
              statuses={statuses}
              userNames={userNames}
              renderCellValue={renderCellValue}
              onRecordClick={openEdit}
              mode={calendarMode}
              onModeChange={setCalendarMode}
              refreshTick={refreshTick}
              firstDayOfWeek={appSettings?.firstDayOfWeek ?? 7}
              ml={ml}
            />
          </CardContent>
        </Card>
      ) : showPivot ? (
        <Card className="border-0 rounded-none shadow-none">
          <CardContent className="p-0">
            <PivotView entityId={entityId} query={pivotQuery} refreshTick={refreshTick} fields={allFields} pageFields={pageFields} pageTextDirection={pageTextDirection} />
          </CardContent>
        </Card>
      ) : (
      <>
      {recordsLoadError && (
        <div
          role="alert"
          data-testid="records-load-error"
          className="mb-2 flex items-center justify-between gap-3 border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          <span>
            {hasLoadedRecords && records.length > 0 && (
              <>
                {t("records.staleSnapshot", "Показаны последние успешно загруженные записи")}:{" "}
              </>
            )}
            {t("records.loadError", "Ошибка загрузки записей")}: {recordsLoadError}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 border-red-300 bg-white text-red-700 hover:bg-red-100"
            onClick={() => setRefreshTick((tick) => tick + 1)}
          >
            {t("records.retry", "Повторить")}
          </Button>
        </div>
      )}
      {rowProjectionsStale && (
        <div
          role="status"
          data-testid="record-projection-stale"
          className="mb-2 flex items-center justify-between gap-3 border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
        >
          <span>
            {t(
              "records.projectionStale",
              "Показаны последние успешно загруженные значения; обновление проекций недоступно.",
            )}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 border-amber-300 bg-white text-amber-700 hover:bg-amber-100"
            onClick={() => setRefreshTick((tick) => tick + 1)}
          >
            {t("records.retry", "Повторить")}
          </Button>
        </div>
      )}
      {pageValuesHydration.status === "error" && pageValuesHydration.key === pageValuesScopeKey && (
        <div role="alert" className="mb-2 flex items-center justify-between gap-3 border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>
            {t("records.pageValuesLoadError", "Не удалось загрузить значения полей страницы")}:{" "}
            {pageValuesHydration.error}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 border-red-300 bg-white text-red-700 hover:bg-red-100"
            onClick={() => setPageValuesRetryTick((tick) => tick + 1)}
          >
            {t("records.retry", "Повторить")}
          </Button>
        </div>
      )}
      <Card className="border-0 rounded-none shadow-none">
        <CardContent className="p-0">
          {!hasLoadedRecords ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          ) : (
            <div ref={tableScrollRef} className="erp-table-scroll overflow-auto pb-3" style={{ maxHeight: tableMaxHeight }}>
              <table
                className="w-full text-sm"
                style={borderColor ? ({ "--erp-table-border": borderColor } as CSSProperties) : undefined}
              >
                <thead className="sticky top-0 z-20">
                  {totalsAuthoritative && Object.keys(numericTotals).length > 0 && (
                    <tr style={{ backgroundColor: "#F8FAFC" }}>
                      {showBulk && (
                        <th style={{ ...bulkColStyle("#F8FAFC", true), borderTop: "1px solid #F8FAFC", borderBottom: "none" }} />
                      )}
                      {orderedColumns.map((col, idx) => {
                        if (col.kind === "status") {
                          return (
                            <th
                              key={`tot-${STATUS_COLUMN_KEY}`}
                              className="px-4 py-2"
                              style={{ ...colWidthStyle(STATUS_COLUMN_KEY), backgroundColor: "#F8FAFC", borderTop: "1px solid #F8FAFC", borderBottom: "none", borderRight: "1px solid #F8FAFC" }}
                            />
                          );
                        }
                        const totalKey = col.kind === "entity" ? col.field.fieldKey : col.pinKey;
                        const hasTotal = numericTotals[totalKey] !== undefined;
                        const fld = col.field;
                        const nextCol = orderedColumns[idx + 1];
                        const nextHasTotal = nextCol
                          ? numericTotals[nextCol.kind === "entity" ? nextCol.field.fieldKey : nextCol.pinKey] !== undefined
                          : false;
                        const prevCol = orderedColumns[idx - 1];
                        const prevHasTotal = prevCol
                          ? numericTotals[prevCol.kind === "entity" ? prevCol.field.fieldKey : prevCol.pinKey] !== undefined
                          : false;
                        // Totals strip (the row above the header): background and the
                        // "empty" vertical separators are #F8FAFC, so the empty part
                        // reads as one uniform light band. The top edge is also #F8FAFC
                        // (a 1px line, not "none") so it doesn't read as white. The
                        // aggregate cell keeps the table's REAL grey column separators on
                        // BOTH sides, drawn as actual collapsed `border-right` (NOT
                        // box-shadow) so they land exactly on the column boundaries and
                        // line up with the body grid. The total draws its own grey
                        // border-right (one physical edge); the OTHER edge is the grey
                        // border-right of the cell sitting physically LEFT of the total.
                        // In LTR that neighbour is the PREVIOUS column (idx-1); under RTL
                        // (Hebrew) the visual order is mirrored, so the physically-left
                        // neighbour is the NEXT column (idx+1) — greying the wrong one
                        // pushes the line onto an unrelated cell, so the side is chosen
                        // by direction.
                        const gridLine = "var(--erp-table-border, hsl(var(--border) / 0.7))";
                        const leftNeighbourHasTotal = isRtl ? prevHasTotal : nextHasTotal;
                        const sepColor = hasTotal || leftNeighbourHasTotal ? gridLine : "#F8FAFC";
                        const groupBodyStyle = columnBodyStyles.get(col.pinKey);
                        const fillColor = hasTotal ? (fld.totalFillColor || groupBodyStyle?.backgroundColor || "#d1fae5") : "#F8FAFC";
                        const textColor = fld.totalTextColor || groupBodyStyle?.color || "#047857";
                        return (
                          <th
                            key={`tot-${col.pinKey}`}
                            className="px-4 py-2 text-left"
                            style={{
                              ...colWidthStyle(col.pinKey),
                              ...pinStyle(col.pinKey, fillColor, true),
                              backgroundColor: fillColor,
                              borderTop: hasTotal ? `1px solid ${gridLine}` : "1px solid #F8FAFC",
                              borderBottom: "none",
                              borderRight: `1px solid ${sepColor}`,
                            }}
                          >
                            {hasTotal ? (
                              <DataDirectionContent direction={cellDirection(fld)}>
                              <span className="font-bold whitespace-nowrap" style={{ color: textColor }}>
                                {formatTotalValue(fld, numericTotals[totalKey])}
                              </span>
                              </DataDirectionContent>
                            ) : null}
                          </th>
                        );
                      })}
                      {showActionsColumn && (
                        <th className="px-4 py-2" style={{ backgroundColor: "#F8FAFC", borderTop: "1px solid #F8FAFC", borderBottom: "none" }} />
                      )}
                    </tr>
                  )}
                  <tr
                    className={cn("erp-main-header border-b border-slate-100 bg-slate-50 text-xs leading-snug", boldHeader && "bg-slate-200 text-slate-800 font-semibold border-b-2 border-slate-300")}
                    style={headerColor ? { backgroundColor: headerColor } : undefined}
                  >
                    {showBulk && (
                      <th
                        className="px-2 py-3 text-center align-middle"
                        style={bulkColStyle(headerColor ?? (boldHeader ? "#E2E8F0" : "#F8FAFC"), true)}
                      >
                        <Checkbox
                          aria-label={t("records.bulkSelectAll", "Выбрать все")}
                          checked={records.length > 0 && records.every((r: EntityRecord) => selectedIds.has(r.id))
                            ? true
                            : selectedIds.size > 0
                              ? "indeterminate"
                              : false}
                          onCheckedChange={(v) => {
                            setSelectedIds(v === true ? new Set(records.map((r: EntityRecord) => r.id)) : new Set());
                          }}
                        />
                      </th>
                    )}
                    {orderedColumns.map((col) => {
                      if (col.kind === "status") {
                        const entityOrder: Array<{ kind: "entity"; field: Field } | { kind: "status" }> =
                          displayFields.map((field) => ({ kind: "entity", field }));
                        const configuredOrder = entity?.statusSortOrder ?? Number.MAX_SAFE_INTEGER;
                        const configuredIndex = entityOrder.findIndex(
                          (candidate) => candidate.kind === "entity" && candidate.field.sortOrder > configuredOrder,
                        );
                        entityOrder.splice(
                          configuredIndex < 0 ? entityOrder.length : configuredIndex,
                          0,
                          { kind: "status" },
                        );
                        const statusIndex = entityOrder.findIndex((candidate) => candidate.kind === "status");
                        const mirrorStatusIndex = orderedColumns.findIndex((candidate) => candidate.kind === "status");
                        return (
                          <th
                            key={STATUS_COLUMN_KEY}
                            className="relative align-top text-center px-4 py-3 font-medium text-slate-600"
                            style={colWidthStyle(STATUS_COLUMN_KEY)}
                          >
                            <div className="flex items-center justify-center gap-1">
                              {setupMode && (isMirror ? canReorderMirrorColumns : canConfigureColumns) && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-slate-400"
                                    disabled={isMirror ? mirrorStatusIndex === 0 || updateMirrorOrderMutation.isPending : statusIndex === 0 || reorderFieldsMutation.isPending}
                                    onClick={() => isMirror
                                      ? saveMirrorColumnOrder(moveMirrorColumn(orderedColumns, mirrorStatusIndex, -1))
                                      : moveEntityColumn(entityOrder, statusIndex, -1)}
                                    title={t("records.moveColumnLeft", "Левее")}
                                  >
                                    <ChevronLeft className="w-3.5 h-3.5" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-slate-400"
                                    disabled={isMirror ? mirrorStatusIndex === orderedColumns.length - 1 || updateMirrorOrderMutation.isPending : statusIndex === entityOrder.length - 1 || reorderFieldsMutation.isPending}
                                    onClick={() => isMirror
                                      ? saveMirrorColumnOrder(moveMirrorColumn(orderedColumns, mirrorStatusIndex, 1))
                                      : moveEntityColumn(entityOrder, statusIndex, 1)}
                                    title={t("records.moveColumnRight", "Правее")}
                                  >
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  </Button>
                                </>
                              )}
                              <span>{statusColumnName}</span>
                            </div>
                            <ResizeHandle colKey={STATUS_COLUMN_KEY} />
                          </th>
                        );
                      }
                      const fld = col.field;
                      const pinKey = col.pinKey;
                      const isPageCol = col.kind === "page";
                      const ci = displayFields.findIndex((x: Field) => x.id === fld.id);
                      const pi = displayedPageFields.findIndex((x: PageField) => x.id === fld.id);
                      const mirrorMovableColumns = orderedColumns;
                      const mirrorIndex = mirrorMovableColumns.findIndex((candidate) => candidate.token === col.token);
                      // Setup-mode reorder arrows. On a mirror page columns reorder
                      // across the UNIFIED order (entity + page-local interleaved),
                      // persisted to mirrorColumnOrderJson; on a regular page each
                      // group keeps its own sortOrder reorder.
                      const reorderArrows = isMirror ? (
                        canReorderMirrorColumns ? (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-400"
                              disabled={mirrorIndex === 0 || updateMirrorOrderMutation.isPending}
                              onClick={() => {
                                saveMirrorColumnOrder(moveMirrorColumn(mirrorMovableColumns, mirrorIndex, -1));
                              }}
                              title={t("records.moveColumnLeft", "Левее")}
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-400"
                              disabled={mirrorIndex === mirrorMovableColumns.length - 1 || updateMirrorOrderMutation.isPending}
                              onClick={() => {
                                saveMirrorColumnOrder(moveMirrorColumn(mirrorMovableColumns, mirrorIndex, 1));
                              }}
                              title={t("records.moveColumnRight", "Правее")}
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </Button>
                          </>
                        ) : null
                      ) : isPageCol ? (
                        <>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-slate-400"
                            disabled={pi === 0 || reorderPageFieldsMutation.isPending}
                            onClick={() => movePageColumn(displayedPageFields, pi, -1)}
                            title={t("records.moveColumnLeft", "Левее")}
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-slate-400"
                            disabled={pi === displayedPageFields.length - 1 || reorderPageFieldsMutation.isPending}
                            onClick={() => movePageColumn(displayedPageFields, pi, 1)}
                            title={t("records.moveColumnRight", "Правее")}
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-slate-400"
                            disabled={ci === 0 || reorderFieldsMutation.isPending}
                            onClick={() => moveColumn(displayFields, ci, -1)}
                            title={t("records.moveColumnLeft", "Левее")}
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-slate-400"
                            disabled={ci === displayFields.length - 1 || reorderFieldsMutation.isPending}
                            onClick={() => moveColumn(displayFields, ci, 1)}
                            title={t("records.moveColumnRight", "Правее")}
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </Button>
                        </>
                      );
                      // Effective column group (base on the field, overridable per
                      // page). Visuals show in NORMAL view for everyone; setup mode
                      // shows the group picker instead.
                      const colGroup = resolveColumnGroup(
                        col.token,
                        (fld as { columnGroupId?: number | null }).columnGroupId,
                      );
                      const groupName = colGroup ? ml(colGroup.nameJson) : "";
                      const fillActive = !setupMode && colGroup?.displayMode === "fill";
                      const barActive = !setupMode && colGroup?.displayMode === "bar";
                      return (
                      <th
                        key={pinKey}
                        ref={(el) => { pinHeaderRefs.current[pinKey] = el; }}
                        title={!setupMode && groupName ? groupName : undefined}
                        className={cn(
                          "relative align-top text-center px-4 py-2 font-medium text-slate-600 break-words",
                          // Setup-mode ONLY: tint page-local headers on a mirror page so
                          // admins can tell them apart from source-entity columns. Normal
                          // view stays byte-for-byte identical (page-local invariant).
                          setupMode && isMirror && isPageCol && "bg-violet-50",
                        )}
                        style={{
                          ...pinStyle(
                            pinKey,
                            fillActive
                              ? (colGroup?.color ?? headerBg)
                              : setupMode && isMirror && isPageCol
                                ? "#f5f3ff"
                                : headerBg,
                            true,
                          ),
                          ...colWidthStyle(pinKey),
                          ...(fillActive
                            ? { backgroundColor: colGroup?.color, color: colGroup?.textColor ?? "#ffffff" }
                            : undefined),
                        }}
                      >
                        {barActive && colGroup && (
                          <div
                            aria-hidden
                            className="absolute top-0 left-0 right-0 h-[3px] rounded-t-sm"
                            style={{ backgroundColor: colGroup.color }}
                          />
                        )}
                        {isPageCol ? (
                          setupMode ? (
                            <div className="inline-flex items-center gap-1">
                              {reorderArrows}
                              <button
                                type="button"
                                onClick={() => openPageColumnConfig(fld as PageField)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 bg-white px-2 py-1 text-blue-700 hover:bg-blue-100 transition"
                                title={t("pageFields.configureColumn", "Настроить поле страницы")}
                              >
                                {ml(fld.nameJson)}
                                <span className="text-slate-400 font-normal">({fld.sortOrder})</span>
                                <Settings2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            ml(fld.nameJson)
                          )
                        ) : setupMode && !isMirror ? (
                          <div className="flex flex-col items-center gap-1">
                            <div className="inline-flex items-center gap-1">
                              {reorderArrows}
                              <button
                                type="button"
                                onClick={() => openColumnConfig(fld as Field)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2 py-1 text-amber-700 hover:bg-amber-100 transition"
                                title={t("records.configureColumn", "Настроить колонку")}
                              >
                                {ml(fld.nameJson)}
                                <span className="text-slate-400 font-normal">({fld.sortOrder})</span>
                                <Settings2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {(() => {
                              const overrides = fieldRoleOverrides(fld as Field);
                              if (overrides.length === 0) return null;
                              return (
                                <HoverCard openDelay={100}>
                                  <HoverCardTrigger asChild>
                                    <button
                                      type="button"
                                      onClick={() => openColumnConfig(fld as Field)}
                                      className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-100 transition"
                                    >
                                      <ShieldAlert className="w-3 h-3" />
                                      {t("records.colPermsBadge", "Особые права")}: {overrides.length}
                                    </button>
                                  </HoverCardTrigger>
                                  <HoverCardContent align="center" className="w-64 p-3">
                                    <p className="text-xs font-semibold text-slate-700 mb-2">
                                      {t("records.colPermsTitle", "Права доступа по ролям")}
                                    </p>
                                    <ul className="space-y-1">
                                      {overrides.map((o) => (
                                        <li
                                          key={o.roleId}
                                          className="flex items-center justify-between gap-2 text-xs"
                                        >
                                          <span className="text-slate-600 truncate text-left">{o.name}</span>
                                          <span
                                            className={cn(
                                              "px-1.5 py-0.5 rounded text-[10px] leading-none shrink-0",
                                              o.access === "hidden"
                                                ? "bg-red-100 text-red-700"
                                                : o.access === "view"
                                                  ? "bg-slate-100 text-slate-600"
                                                  : "bg-emerald-100 text-emerald-700",
                                            )}
                                          >
                                            {o.label}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  </HoverCardContent>
                                </HoverCard>
                              );
                            })()}
                          </div>
                        ) : setupMode && isMirror ? (
                          <div className="inline-flex items-center gap-1">
                            {reorderArrows}
                            {canEditMirrorLabels ? (
                              <button
                                type="button"
                                onClick={() => setMirrorLabelField(fld as Field)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2 py-1 text-amber-700 hover:bg-amber-100 transition"
                                title={t("records.mirrorLabelEdit", "Настроить колонку на этой странице")}
                              >
                                {ml(fld.nameJson)}
                                <Settings2 className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <span>{ml(fld.nameJson)}</span>
                            )}
                          </div>
                        ) : !NON_SORTABLE_FIELD_TYPES.has((fld as Field).fieldType) ? (
                          <button
                            type="button"
                            onClick={() => toggleHeaderSort((fld as Field).fieldKey)}
                            className="relative inline-block max-w-full pe-4 hover:text-slate-900 transition"
                            title={t("records.sortByColumn", "Сортировать по этой колонке")}
                          >
                            {/* The label wraps freely (column can stay narrow), while the
                                sort icon is absolutely pinned to the inline-end edge of
                                the header — it never jumps to another line. */}
                            {ml(fld.nameJson)}
                            <span className="absolute end-0 top-1/2 -translate-y-1/2">
                              {effectiveSorts[0]?.field === (fld as Field).fieldKey ? (
                                (effectiveSorts[0].direction ?? "asc") === "asc" ? (
                                  <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                                ) : (
                                  <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                                )
                              ) : (
                                <ArrowUpDown className="w-3 h-3 opacity-40" />
                              )}
                            </span>
                          </button>
                        ) : (
                          ml(fld.nameJson)
                        )}
                        {setupMode && canAssignGroup(col) && (
                          <div className="mt-1.5 flex justify-center">
                            <Select
                              value={
                                isMirror
                                  ? columnGroups?.[col.token] === undefined
                                    ? "__inherit__"
                                    : columnGroups[col.token] === 0
                                      ? "__none__"
                                      : String(columnGroups[col.token])
                                  : colGroup
                                    ? String(colGroup.id)
                                    : "__none__"
                              }
                              onValueChange={(v) => {
                                if (v === "__inherit__") assignColumnGroup(col, "inherit");
                                else if (v === "__none__") assignColumnGroup(col, null);
                                else assignColumnGroup(col, Number(v));
                              }}
                            >
                              <SelectTrigger className="h-7 w-[150px] text-xs font-normal">
                                <SelectValue placeholder={t("colGroups.pick", "Группа колонки")} />
                              </SelectTrigger>
                              <SelectContent>
                                {isMirror && (
                                  <SelectItem value="__inherit__">
                                    {t("colGroups.inherit", "Наследовать")}
                                  </SelectItem>
                                )}
                                <SelectItem value="__none__">
                                  {t("colGroups.noGroup", "Без группы")}
                                </SelectItem>
                                {columnGroupDefs.map((g) => (
                                  <SelectItem key={g.id} value={String(g.id)}>
                                    <span className="inline-flex items-center gap-2">
                                      <span
                                        className="inline-block w-3 h-3 rounded-sm shrink-0"
                                        style={{ backgroundColor: g.color }}
                                      />
                                      {ml(g.nameJson) || `#${g.id}`}
                                    </span>
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                        <ResizeHandle colKey={pinKey} />
                      </th>
                      );
                    })}
                    {showActionsColumn && (setupMode ? (
                      <th className="align-top text-center px-4 py-2 font-medium text-slate-600">
                        <div className="inline-flex items-center gap-2">
                          {!isMirror && (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => openColumnConfig(null)}
                              className="gap-1.5 h-8 bg-amber-500 hover:bg-amber-600"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              {t("records.addColumn", "Колонка")}
                            </Button>
                          )}
                          {hasPage && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openPageColumnConfig(null)}
                              className="gap-1.5 h-8 border-amber-300 text-amber-700 hover:bg-amber-50"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              {t("pageFields.addColumn", "Поле страницы")}
                            </Button>
                          )}
                        </div>
                      </th>
                    ) : (
                      <th className="align-top text-center px-4 py-2 font-medium text-slate-600">{t("records.actions", "Действия")}</th>
                    ))}
                  </tr>
                  {/* The "add row" link lives INSIDE the sticky thead, so it is
                      pinned right under the header and never scrolls away —
                      the link's position doesn't affect where the row is added. */}
                  {canCreate && !setupMode && !showGroups && !addingRow && (
                    <tr>
                      <td
                        colSpan={orderedColumns.length + (showBulk ? 1 : 0) + (showActionsColumn ? 1 : 0)}
                        className="bg-white border-b border-slate-200 px-2 py-1.5"
                      >
                        <button
                          type="button"
                          disabled={hasWritablePageValueFields && !pageLocalWritesReady}
                          onClick={() => {
                            // The edit row appears at the top of tbody — bring
                            // it into view if the table was scrolled down.
                            tableScrollRef.current?.scrollTo({ top: 0 });
                            startAddRow();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-blue-600 hover:bg-blue-50 transition disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Plus className="w-4 h-4" />
                          {t("records.addRow", "Добавить строку")}
                        </button>
                      </td>
                    </tr>
                  )}
                </thead>
                <tbody>
                  {(showGroups ? groupList.length === 0 : records.length === 0) && (
                    <tr>
                      <td
                        colSpan={orderedColumns.length + (showBulk ? 1 : 0) + (showActionsColumn ? 1 : 0)}
                        className="text-center py-12 text-slate-400"
                      >
                        {recordsLoadError ? (
                          t("records.loadError", "Ошибка загрузки записей")
                        ) : !totalsAuthoritative ? (
                          <span className="inline-flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            {t("records.loading", "Загрузка…")}
                          </span>
                        ) : total === 0 && (search.trim() || (selectedConfig.filters?.length ?? 0) > 0) ? (
                          t("records.emptyFiltered", "Нет записей, удовлетворяющих условиям.")
                        ) : (
                          t("records.emptyNone", "Записей пока нет. Нажмите «Добавить запись», чтобы создать первую.")
                        )}
                      </td>
                    </tr>
                  )}
                  {canCreate && !setupMode && !showGroups && addingRow && (
                    <>
                    <tr data-testid="row-inline-create-draft" className="border-b border-blue-100 bg-blue-50/40">
                      {showBulk && <td style={bulkColStyle("#EFF6FF")} />}
                      {orderedColumns.map((col) => {
                        if (col.kind === "status") {
                          const selectedStatus =
                            newRowStatus === NO_STATUS ? undefined : statusById.get(Number(newRowStatus));
                          return (
                            <td key={STATUS_COLUMN_KEY} className="px-2 py-1.5 align-top" style={colWidthStyle(STATUS_COLUMN_KEY)}>
                              {statusManualEditable ? (
                                <Select
                                  value={newRowStatus}
                                  onValueChange={(next) => {
                                    setNewRowStatus(next);
                                    setNewRowStatusDirty(true);
                                  }}
                                >
                                  <SelectTrigger className="min-h-8 h-auto w-44 whitespace-normal text-sm [&>span]:line-clamp-none [&>span]:whitespace-normal"><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    {(allowNoStatus || newRowStatus === NO_STATUS) && (
                                      <SelectItem value={NO_STATUS}>{t("records.noStatus", "Без статуса")}</SelectItem>
                                    )}
                                    {dropHidden(statuses).map((s: Status) => (
                                      <SelectItem key={s.id} value={String(s.id)}><CompactStatus name={ml(s.nameJson)} nameJson={s.nameJson} displayTags={s.displayTags} ml={ml} /></SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              ) : selectedStatus ? (
                                <CompactStatus className="w-full" name={ml(selectedStatus.nameJson)} nameJson={selectedStatus.nameJson} color={readableStatusTextColor(selectedStatus.color)} displayTags={selectedStatus.displayTags} ml={ml} />
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                          );
                        }
                        if (col.kind === "page") {
                          const pf = col.field;
                          const pageFieldAsField = pf.fieldType === "page_ref"
                            ? pageRefAsField(pf)
                            : { ...pf, permissionsJson: {}, entityId: 0 } as unknown as Field;
                          const editable =
                            pageLocalWritesReady &&
                            pf.fieldType !== "function" &&
                            pf.fieldType !== "relation" &&
                            pf.fieldType !== "lookup" &&
                            !pageFieldReadOnly(pf) &&
                            (pf.fieldType !== "page_ref" || pageRefEditable(pf));
                          return (
                            <td key={col.pinKey} className="px-2 py-1.5 align-top max-w-[260px]" style={{ ...pinStyle(col.pinKey, "#eff6ff"), ...colWidthStyle(col.pinKey) }}>
                              <DataDirectionContent direction={cellDirection(pf)}>
                              {editable ? (
                                <FieldInput
                                  field={pageFieldAsField}
                                  value={newPageRow[pf.fieldKey]}
                                  onChange={(v) => setNewPageRow((prev) => ({ ...prev, [pf.fieldKey]: v }))}
                                  userOptions={userOptions}
                                  rowValues={{ ...newRow, ...newPageRow }}
                                />
                              ) : pf.fieldType === "function" ? (
                                // Live formula preview in the add-row (page-local).
                                (() => {
                                  const computed = formatFormulaResult(
                                    pf.formulaConfigJson?.expression ?? "",
                                    buildFormulaScope(
                                      mergeFormulaInputValues(newRow, newPageRow, newRowProjectedValues, undefined, { entityId, pageId }),
                                      formulaFieldDefs,
                                      formulaOptions,
                                    ),
                                    pf.formulaConfigJson?.decimals,
                                    formulaOptions,
                                  );
                                  return computed.error ? (
                                    <span className="text-red-400 text-xs">#ОШИБКА</span>
                                  ) : computed.text === "" ? (
                                    <span className="text-slate-300 text-xs">—</span>
                                  ) : (
                                    <span className="text-sm">
                                      {directPageFormulaTypes.get(pf.fieldKey) === "user"
                                        ? String(directFormulaDisplayValue(computed.text, "user", userNames))
                                        : computed.bool !== undefined
                                        ? (computed.bool ? "Да" : "Нет")
                                        : computed.numeric
                                          ? <AffixedNumericValue config={pf.formulaConfigJson}>{computed.text}</AffixedNumericValue>
                                          : computed.text}
                                    </span>
                                  );
                                })()
                              ) : (
                                <span className="text-slate-300 text-xs">—</span>
                              )}
                              </DataDirectionContent>
                            </td>
                          );
                        }
                        const f = col.field;
                        const editable =
                          effFieldAccess(f) === "edit" &&
                          f.fieldType !== "function" &&
                          f.fieldType !== "lookup" &&
                          f.fieldType !== "created_at" && f.fieldType !== "activity" &&
                          !isAutoNumberField(f);
                        const addRowRelInfo = relCreateDepInfo(f, newRow);
                        return (
                          <td key={col.pinKey} className="px-2 py-1.5 align-top max-w-[260px]" style={{ ...pinStyle(col.pinKey, "#eff6ff"), ...colWidthStyle(col.pinKey) }}>
                            <DataDirectionContent direction={cellDirection(f)}>
                            {editable && f.fieldType === "relation" && f.relationConfigJson?.selectionMode === "multiple" ? (
                              <MultipleRelationPicker entityId={entityId} fieldKey={f.fieldKey}
                                textDirection={cellDirection(f)}
                                showStatus={f.relationConfigJson?.showStatus} allowCreate={f.relationConfigJson?.allowCreate}
                                countSuffixJson={f.relationConfigJson?.countSuffixJson}
                                value={newRow[f.fieldKey]} dependent={addRowRelInfo.dependent} parentValue={addRowRelInfo.parentValue}
                                renderQuickCreate={f.relationConfigJson?.relatedPageId ? undefined : props => <QuickCreateRelatedRecordDialog {...props} pageId={permPageId}
                                  lockedFieldKey={addRowRelInfo.relatedFilterFieldKey} lockedValue={addRowRelInfo.parentValue} labelFieldKey={f.relationConfigJson?.relatedFieldKey} />}
                                onChange={value => setNewRow(prev => clearDependentDescendants({ ...prev, [f.fieldKey]: value }, f.fieldKey, fields))} />
                            ) : editable && f.fieldType === "relation" ? (
                              <RelationCreatePicker
                                entityId={entityId}
                                fieldKey={f.fieldKey}
                                pageId={permPageId}
                                pageSource={!!f.relationConfigJson?.relatedPageId}
                                value={typeof newRow[f.fieldKey] === "number" ? (newRow[f.fieldKey] as number) : null}
                                onChange={(id) =>
                                  setNewRow((prev) =>
                                    clearDependentDescendants({ ...prev, [f.fieldKey]: id ?? "" }, f.fieldKey, fields),
                                  )
                                }
                                dependent={addRowRelInfo.dependent}
                                parentValue={addRowRelInfo.parentValue}
                                relatedFilterFieldKey={addRowRelInfo.relatedFilterFieldKey}
                              />
                            ) : editable ? (
                              <FieldInput
                                field={f}
                                value={newRow[f.fieldKey]}
                                onChange={(v) =>
                                  setNewRow((prev) =>
                                    clearDependentDescendants({ ...prev, [f.fieldKey]: v }, f.fieldKey, fields),
                                  )
                                }
                                userOptions={userOptions}
                                allFields={fields}
                                rowValues={{ ...newPageRow, ...newRow }}
                                entityId={entityId}
                                pageId={permPageId}
                              />
                            ) : f.fieldType === "function" ? (
                              // Live formula preview in the add-row (entity field).
                              (() => {
                                const computed = formatFormulaResult(
                                  f.formulaConfigJson?.expression ?? "",
                                  buildFormulaScope(
                                    mergeFormulaInputValues(newRow, newPageRow, newRowProjectedValues, undefined, { entityId, pageId }),
                                    formulaFieldDefs,
                                    formulaOptions,
                                  ),
                                  f.formulaConfigJson?.decimals,
                                    formulaOptions,
                                );
                                return computed.error ? (
                                  <span className="text-red-400 text-xs">#ОШИБКА</span>
                                ) : computed.text === "" ? (
                                  <span className="text-slate-300 text-xs">—</span>
                                ) : (
                                  <span className="text-sm">
                                    {directEntityFormulaTypes.get(f.fieldKey) === "user"
                                      ? String(directFormulaDisplayValue(computed.text, "user", userNames))
                                      : computed.bool !== undefined
                                      ? (computed.bool ? "Да" : "Нет")
                                      : computed.numeric
                                        ? <AffixedNumericValue config={f.formulaConfigJson}>{computed.text}</AffixedNumericValue>
                                        : computed.text}
                                  </span>
                                );
                              })()
                            ) : f.fieldType === "lookup" ? (
                              (() => {
                                const linkedId = lookupLinkedId(f, newRow);
                                if (linkedId == null)
                                  return <span className="text-slate-300 text-xs">—</span>;
                                const meta = entityRelatedColMeta.get(f.fieldKey);
                                const fallbackField = {
                                  ...f,
                                  fieldType: (meta?.relatedFieldType ?? "text") as Field["fieldType"],
                                  optionsJson: meta?.optionsJson ?? [],
                                } as unknown as Field;
                                return (
                                  <LookupCreatePreview
                                    linkedRecordId={linkedId}
                                    relatedFieldKey={f.relationConfigJson?.relatedFieldKey ?? ""}
                                    fallbackField={fallbackField}
                                    userNames={userNames}
                                    projectionFieldKey={f.fieldKey}
                                    onProjectedValueChange={onNewRowLookupProjection}
                                  />
                                );
                              })()
                            ) : (
                              <span className="text-slate-300 text-xs">—</span>
                            )}
                            </DataDirectionContent>
                          </td>
                        );
                      })}
                      {showActionsColumn && <td />}
                    </tr>
                    <tr data-testid="row-inline-create-controls" className="border-b border-blue-100 bg-blue-50/40">
                      <td
                        colSpan={orderedColumns.length + (showBulk ? 1 : 0) + (showActionsColumn ? 1 : 0)}
                        className="px-2 py-1.5"
                      >
                        <div className="sticky [inset-inline-start:0.5rem] z-10 flex w-max max-w-full items-center gap-2 rounded-md bg-blue-50 px-2 py-1">
                          <Button
                            data-testid="button-save-inline-row"
                            type="button"
                            size="sm"
                            className="h-8 gap-1.5 bg-blue-600 hover:bg-blue-700"
                            disabled={
                              createMutation.isPending ||
                              setPageValuesMutation.isPending ||
                              (hasWritablePageValueFields && !pageLocalWritesReady)
                            }
                            onClick={commitNewRow}
                          >
                            {createMutation.isPending || setPageValuesMutation.isPending ? <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" /> : <Check aria-hidden="true" className="w-3.5 h-3.5" />}
                            {t("records.saveRow", "Сохранить строку")}
                          </Button>
                          <Button
                            data-testid="button-cancel-inline-row"
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1.5"
                            disabled={createMutation.isPending || setPageValuesMutation.isPending}
                            onClick={cancelAddRow}
                          >
                            <X aria-hidden="true" className="w-3.5 h-3.5" />
                            {t("records.cancel", "Отмена")}
                          </Button>
                        </div>
                      </td>
                    </tr>
                    </>
                  )}
                  {groupRowsReady && records.map((record: EntityRecord, rowIndex: number) => {
                    if (rowIndex >= rowMountLimit) return null;
                    // Emit the group header row whenever this record's
                    // group differs from the previous record's (rows arrive
                    // ordered by group from the server, so each header shows once
                    // per contiguous run).
                    let interleavedHeader: RecordGroup | undefined;
                    if (showGroups) {
                      const gkOf = (rec: EntityRecord | undefined) => {
                        if (!rec) return undefined;
                        const v = rowGroupMap[String(rec.id)];
                        return v == null ? NULL_GROUP_KEY : v;
                      };
                      const curGk = gkOf(record);
                      const prevGk = gkOf(records[rowIndex - 1]);
                      if (curGk !== undefined && curGk !== prevGk) interleavedHeader = groupByKey.get(curGk);
                    }

                    // Collapsed rows need no formatting/formula work or row component.
                    const visible = !showGroups || isGroupExpanded(expandAll, groupExceptions, rowGroupMap[String(record.id)] ?? NULL_GROUP_KEY);
                    if (!visible) return interleavedHeader ? <Fragment key={record.id}>{renderGroupRow(interleavedHeader)}</Fragment> : null;
                    const rowDisplay = cachedRowDisplay(
                      record,
                      pageValuesByRecord.get(record.id)?.values ?? EMPTY_ROW_VALUES,
                      pageFormulaValues[String(record.id)],
                      entityRelatedByRecord.get(record.id),
                      relatedByRecord.get(record.id),
                      rowProjectionsReady,
                    );
                    return (
                      <Fragment key={record.id}>
                      {interleavedHeader && renderGroupRow(interleavedHeader)}
                      <EntityRecordTableRow
                        context={recordRowContext}
                        record={record}
                        rowIndex={rowIndex}
                        rowDisplay={rowDisplay}
                        entityRelatedValues={entityRelatedByRecord.get(record.id)}
                        relatedValues={relatedByRecord.get(record.id)}
                        editingCell={editingCell?.recordId === record.id ? editingCell : null}
                        conflictCell={conflictCell?.recordId === record.id ? conflictCell : null}
                        highlighted={highlightedRowId === record.id}
                        selected={selectedIds.has(record.id)}
                        pendingInlineWriteKey={pendingInlineWriteKey?.startsWith(`entity:${record.id}:`) || pendingInlineWriteKey?.startsWith(`page:${pageId}:${record.id}:`) ? pendingInlineWriteKey : null}
                        pendingInlineDraft={pendingInlineWriteKey?.startsWith(`entity:${record.id}:`) ? pendingInlineDraft : null}
                        inlineCommitResetKey={editingCell?.recordId === record.id ? inlineCommitResetKey : 0}
                      />
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {totalsAuthoritative && total > 0 && groupRowsReady && (
        <div className="flex flex-col-reverse items-center gap-1.5 pb-4 sm:pb-0 sm:flex-row sm:justify-between text-sm text-slate-500">
          {/* Mobile: controls first, counter as a small line below; the counter
              text stays on ONE line instead of wrapping into a tall column. */}
          <span className="whitespace-nowrap text-xs sm:text-sm">
            {t("records.shown", "Показано")} {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} {t("records.of", "из")} {total}
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2"
                disabled={page <= 1 || recordsLoading}
                onClick={() => setPage(1)}
                title={t("records.firstPage", "На первую страницу")}
              >
                <ChevronsLeft className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1"
                disabled={page <= 1 || recordsLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t("records.prev", "Назад")}</span>
              </Button>
              <span className="text-xs text-slate-400 whitespace-nowrap">
                {t("records.page", "Стр.")} {page} {t("records.of", "из")} {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1"
                disabled={page >= totalPages || recordsLoading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <span className="hidden sm:inline">{t("records.next", "Вперёд")}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2"
                disabled={page >= totalPages || recordsLoading}
                onClick={() => setPage(totalPages)}
                title={t("records.lastPage", "На последнюю страницу")}
              >
                <ChevronsRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          )}
        </div>
      )}
      </>
      )}

      <DialogStateBoundary key={`${entityId}:${pageId ?? ""}`} controlRef={recordDialogRef} initialState={emptyRecordDialog}>
      {(dialog, setDialog, setters) => {
        const { dialogOpen, editing, viewing, form, statusId, dialogRelationEditing } = dialog;
        const setDialogOpen = (open: boolean) => setDialog(current => ({
          ...current, dialogOpen: open, ...(!open ? { dialogRelationEditing: false } : {}),
        }));
        const { viewing: setViewing, statusId: setStatusId, statusDirty: setStatusDirty,
          dialogRelationEditing: setDialogRelationEditing, form: setForm, editing: setEditing } = setters;
        const { currentEditStatusId, workflowActive, selectableStatuses } = dialogStatusOptions(editing);
        return <CardTemplateSnapshot open={dialogOpen} entityId={entityId} pageId={pageId} mode={viewing ? "view" : editing ? "edit" : "create"}>
      {cardSnapshot => <CardDialogShell
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setDialogRelationEditing(false);
        }}
        presentation={cardSnapshot.layout ? layoutPresentation(cardSnapshot.layout) : null}
        wide={layoutIsWide(cardSnapshot.layout)} testId="record-dialog"
        pending={cardSnapshot.status === "idle" || cardSnapshot.status === "loading"}
        header={<>
            <DialogTitle>{viewing ? t("records.viewTitle", "Просмотр записи") : editing ? t("records.editTitle", "Редактировать запись") : t("records.newTitle", "Новая запись")}</DialogTitle>
            <DialogDescription>
              {viewing ? statusManualEditable && canUpdate && !editing?.archivedAt
                ? t("records.viewStatusEditable", "Поля доступны для просмотра. Изменение статуса сохраняется сразу.")
                : t("records.viewDesc", "Запись открыта только для чтения.")
                : t("records.dialogDesc", "Заполните поля записи. Обязательные поля помечены звёздочкой.")}
            </DialogDescription>
          </>}
        footer={<>
            {viewing ? (
              <>
                <Button variant="outline" data-testid="record-dialog-close" onClick={() => setDialogOpen(false)}>{t("common.close", "Закрыть")}</Button>
                {canUpdate && editing && (
                  <Button data-testid="record-dialog-to-edit" disabled={viewStatusMutation.isPending} className="bg-blue-600 hover:bg-blue-700" onClick={() => setViewing(false)}>
                    <Pencil className="w-3.5 h-3.5 me-1.5" />{t("records.edit", "Редактировать")}
                  </Button>
                )}
              </>
            ) : (<>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>{t("records.cancel", "Отмена")}</Button>
            <Button
              data-testid="record-dialog-save"
              onClick={() => handleSubmit(dialog)}
              disabled={isPending || dialogRelationEditing || cardSnapshot.status !== "ready"}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : editing ? t("records.save", "Сохранить") : t("records.create", "Создать")}
            </Button>
            </>)}
          </>}>
          <div className="space-y-4 py-2 min-w-0">
            {statuses.length > 0 && (
              <div className="space-y-1.5" data-testid="record-dialog-status">
                <Label>{statusColumnName}</Label>
                {statusManualEditable && (editing ? canUpdate && !editing.archivedAt : canCreate) ? <Select
                  value={statusId}
                  disabled={viewStatusMutation.isPending || dialogRelationEditing}
                  onValueChange={(next) => {
                    if (editing && next !== statusId && transferGate.intercepts(next === NO_STATUS ? null : Number(next))) {
                      // Transfer status: never written directly. In edit mode,
                      // unsaved form changes must be saved first (form is kept).
                      if (!viewing) {
                        const baseline: FormState = {};
                        for (const f of fields) baseline[f.fieldKey] = valueToForm(f, editing.valuesJson?.[f.fieldKey]);
                        const dirty = dialog.statusDirty || fields.some(f => JSON.stringify(form[f.fieldKey] ?? null) !== JSON.stringify(baseline[f.fieldKey] ?? null));
                        if (dirty) {
                          toast({ title: transferStrings(lang).saveFirst, variant: "destructive" });
                          return;
                        }
                      }
                      transferGate.openTransfer(editing.id, `#${editing.id}`);
                      return;
                    }
                    const nextDocsStatus = next === NO_STATUS ? null : Number(next);
                    if (editing && next !== statusId && docsGate.requires(nextDocsStatus)) {
                      if (!viewing) {
                        const baseline: FormState = {};
                        for (const f of fields) baseline[f.fieldKey] = valueToForm(f, editing.valuesJson?.[f.fieldKey]);
                        const dirty = dialog.statusDirty || fields.some(f => JSON.stringify(form[f.fieldKey] ?? null) !== JSON.stringify(baseline[f.fieldKey] ?? null));
                        if (dirty) {
                          toast({ title: transferStrings(lang).saveFirst, variant: "destructive" });
                          return;
                        }
                      }
                      void docsGate.open({ ...editing, version: editingVersionRef.current ?? editing.version }, nextDocsStatus!, saved => {
                        setDialog(current => {
                          if (current !== dialog) return current;
                          editingVersionRef.current = saved.version;
                          const refreshed: FormState = {};
                          for (const f of fields) refreshed[f.fieldKey] = valueToForm(f, saved.valuesJson?.[f.fieldKey]);
                          return { ...current, editing: saved, form: refreshed,
                            statusId: saved.statusId == null ? NO_STATUS : String(saved.statusId), statusDirty: false };
                        });
                      });
                      return;
                    }
                    if (viewing && editing) {
                      if (next === statusId || viewStatusMutation.isPending) return;
                      viewStatusMutation.mutate({
                        id: editing.id,
                        data: { statusId: next === NO_STATUS ? null : Number(next),
                          expectedVersion: editingVersionRef.current ?? editing.version, pageId: permPageId },
                      }, {
                        onSuccess: saved => {
                          setDialog(current => {
                            if (current !== dialog) return current;
                            editingVersionRef.current = saved.version;
                            const refreshed: FormState = {};
                            for (const f of fields) refreshed[f.fieldKey] = valueToForm(f, saved.valuesJson?.[f.fieldKey]);
                            return { ...current, editing: saved, form: refreshed,
                              statusId: saved.statusId == null ? NO_STATUS : String(saved.statusId), statusDirty: false };
                          });
                          invalidate();
                          scheduleAutomationRefresh();
                        },
                        onError: err => toast({
                          title: (err as { status?: number })?.status === 409
                            ? t("collaboration.conflict", "Данные изменились на сервере")
                            : t("records.updateError", "Ошибка обновления"),
                          description: extractError(err), variant: "destructive",
                        }),
                      });
                      return;
                    }
                    setStatusId(next);
                    setStatusDirty(true);
                  }}
                >
                  <SelectTrigger className="min-h-9 h-auto whitespace-normal [&>span]:line-clamp-none [&>span]:whitespace-normal">
                    <SelectValue placeholder={t("records.noStatus", "Без статуса")} />
                  </SelectTrigger>
                  <SelectContent>
                    {!workflowActive && (allowNoStatus || statusId === NO_STATUS) && <SelectItem value={NO_STATUS}>{t("records.noStatus", "Без статуса")}</SelectItem>}
                    {selectableStatuses.map((s: Status) => (
                      <SelectItem key={s.id} value={String(s.id)}>
                        <CompactStatus name={ml(s.nameJson)} nameJson={s.nameJson} displayTags={s.displayTags} ml={ml} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select> : (
                  <div data-testid="text-status-readonly" className="min-h-9 rounded-md border bg-slate-50 px-3 py-2 text-sm text-slate-600">
                    {statusId === NO_STATUS
                      ? t("records.noStatus", "Без статуса")
                      : (() => { const s = statusById.get(Number(statusId)); return s && <CompactStatus name={ml(s.nameJson)} nameJson={s.nameJson} displayTags={s.displayTags} ml={ml} />; })()}
                  </div>
                )}
                {statusManualEditable && workflowActive && (
                  <p className="text-xs text-slate-400">
                    {t("records.workflowHint", "Доступны только разрешённые процессом переходы из текущего статуса.")}
                  </p>
                )}
                {(() => {
                  if (!statusManualEditable || !workflowActive) return null;
                  const targetId = statusId === NO_STATUS ? null : Number(statusId);
                  if (targetId == null || targetId === currentEditStatusId) return null;
                  const matchedTransition = transitions.find(
                    (tr: Transition) =>
                      tr.fromStatusId === currentEditStatusId && tr.toStatusId === targetId,
                  );
                  const req = matchedTransition?.requiredFieldKeys ?? [];
                  if (req.length === 0) return null;
                  return (
                    <p className="text-xs text-amber-600">
                      {t("records.transitionRequired", "Для перехода нужно заполнить:")}{" "}
                      {req
                        .map((k) => ml(fields.find((f: Field) => f.fieldKey === k)?.nameJson) || k)
                        .join(", ")}
                    </p>
                  );
                })()}
              </div>
            )}

            <RecordLabels labels={editing?.labels} />
            {editing && (
              <RecordAutomationButtons entityId={entityId} recordId={editing.id} disabled={dialogRelationEditing}
                onDone={(version) => {
                  if (version != null) {
                    editingVersionRef.current = version;
                    setEditing((current) => current ? { ...current, version } : current);
                  }
                  void queryClient.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string" && ((q.queryKey[0] as string).startsWith("/api/entities/") || q.queryKey[0] === "card-related-table") });
                  invalidate();
                }} />
            )}
            <CardSnapshotGate snapshot={cardSnapshot}>{cardLayout => (
            <RecordFormBody
              cardLayout={cardLayout}
              initialRelatedField={dialog.relatedField}
              entityId={entityId}
              pageId={permPageId}
              mode={viewing ? "view" : editing ? "edit" : "create"}
              recordId={editing?.id ?? null}
              expectedVersion={editing?.version}
              allFields={fields}
              formulaPageFields={pageFields}
              formFields={visibleFormFields}
              form={form}
              setForm={setForm}
              userOptions={userOptions}
              formulaOptions={formulaOptions}
              onRelationChanged={(version) => {
                if (version != null) {
                  editingVersionRef.current = version;
                  setEditing((current) =>
                    current ? { ...current, version } : current,
                  );
                } else if (editing) {
                  const id = editing.id;
                  const sync = getRecord(id).then((fresh) => {
                    if ((editingVersionRef.current ?? 0) < fresh.version) {
                      editingVersionRef.current = fresh.version;
                      setEditing((current) => current && current.id === id ? { ...current, version: fresh.version } : current);
                    }
                  }).catch(() => {}).finally(() => {
                    if (editingVersionSyncRef.current === sync) editingVersionSyncRef.current = null;
                  });
                  editingVersionSyncRef.current = sync;
                }
                setRefreshTick((x) => x + 1);
              }}
              onRelationEditingChange={setDialogRelationEditing}
            />
            )}</CardSnapshotGate>
          </div>
      </CardDialogShell>}
      </CardTemplateSnapshot>;
      }}
      </DialogStateBoundary>

      {writeThroughEdit && (
        <RecordEditModal
          entityId={writeThroughEdit.entityId}
          recordId={writeThroughEdit.recordId}
          open={true}
          onOpenChange={(o) => { if (!o) setWriteThroughEdit(null); }}
          onSaved={() => setRefreshTick((x) => x + 1)}
        />
      )}

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("records.deleteTitle", "Удалить запись?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("records.deleteConfirm", "Запись будет удалена безвозвратно.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("records.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => toDelete && deleteMutation.mutate({
                id: toDelete.id,
                data: { pageId: permPageId, expectedVersion: toDelete.version },
              })}
            >
              {t("records.delete", "Удалить")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={bulkEditOpen}
        onOpenChange={(open) => {
          if (bulkFieldMutationPending) return;
          setBulkEditOpen(open);
          if (!open) {
            setBulkEditFieldToken("");
            setBulkEditValue("");
            setBulkEditClear(false);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("records.bulkEditTitle", "Изменить поле выбранных записей")}</DialogTitle>
            <DialogDescription>
              {t(
                "records.bulkEditDescription",
                "Одно новое значение будет применено ко всем выбранным записям атомарно.",
              )}{" "}
              {`${t("records.selectedCount", "Выбрано")}: ${selectedIds.size}.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label>{t("records.bulkEditField", "Поле")}</Label>
              <Select
                value={bulkEditFieldToken}
                onValueChange={(token) => {
                  const target = bulkEditableFields.find((candidate) => candidate.token === token);
                  setBulkEditFieldToken(token);
                  setBulkEditValue(target?.field.fieldType === "boolean" ? false : "");
                  setBulkEditClear(false);
                }}
                disabled={bulkFieldMutationPending}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t("records.bulkEditChooseField", "Выберите поле")} />
                </SelectTrigger>
                <SelectContent>
                  {canBulkEditStatus && <SelectItem value="system:status">{t("records.status", "Статус")}</SelectItem>}
                  {bulkEditableFields.map((candidate) => (
                    <SelectItem key={candidate.token} value={candidate.token}>
                      {candidate.kind === "page"
                        ? `${t("records.pageFieldPrefix", "Поле страницы")} · `
                        : ""}
                      {ml(candidate.field.nameJson) || candidate.field.fieldKey}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {bulkEditFieldToken === "system:status" && (
              <div className="space-y-1.5">
                <Label>{t("records.bulkEditValue", "Новое значение")}</Label>
                <Select value={String(bulkEditValue || "")} onValueChange={setBulkEditValue} disabled={bulkFieldMutationPending}>
                  <SelectTrigger><SelectValue placeholder={t("records.selectStatus", "Выберите статус")}>
                    {(() => {
                      const status = statuses.find(status => String(status.id) === String(bulkEditValue));
                      return status ? <CompactStatus name={ml(status.nameJson)} nameJson={status.nameJson} displayTags={status.displayTags} ml={ml} /> : undefined;
                    })()}
                  </SelectValue></SelectTrigger>
                  <SelectContent>
                    {bulkStatusOptions.map(status => (
                      <SelectItem key={status.id} value={String(status.id)} textValue={ml(status.nameJson)}>
                        <CompactStatus name={ml(status.nameJson)} nameJson={status.nameJson} displayTags={status.displayTags} ml={ml} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {bulkStatusOptions.length === 0 && <p className="text-sm text-muted-foreground">{t("records.noCommonStatus", "Нет общего доступного статуса для выбранных записей")}</p>}
              </div>
            )}
            {selectedBulkEditableField && (
              <>
                <div className="space-y-1.5">
                  <Label>{t("records.bulkEditValue", "Новое значение")}</Label>
                  <FieldInput
                    field={selectedBulkEditableField.field}
                    value={bulkEditValue}
                    onChange={(next) => {
                      setBulkEditValue(next);
                      setBulkEditClear(false);
                    }}
                    disabled={bulkEditClear || bulkFieldMutationPending || selectedBulkPageWriteBlocked}
                    userOptions={userOptions}
                    entityId={entityId}
                    pageId={permPageId}
                  />
                </div>
                {!selectedBulkEditableField.field.isRequired && (
                  <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200 px-3 py-2.5">
                    <Checkbox
                      checked={bulkEditClear}
                      onCheckedChange={(checked) => setBulkEditClear(checked === true)}
                      disabled={bulkFieldMutationPending || selectedBulkPageWriteBlocked}
                    />
                    <span className="text-sm leading-4">
                      {t("records.bulkEditClear", "Очистить значение во всех выбранных записях")}
                    </span>
                  </label>
                )}
              </>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setBulkEditOpen(false)}
              disabled={bulkFieldMutationPending}
            >
              {t("records.cancel", "Отмена")}
            </Button>
            <Button
              onClick={submitBulkFieldUpdate}
              disabled={
                (!selectedBulkEditableField && (bulkEditFieldToken !== "system:status" || !canBulkEditStatus)) ||
                (bulkEditFieldToken === "system:status" && !bulkStatusOptions.some(status => status.id === Number(bulkEditValue))) ||
                bulkFieldValueMissing ||
                bulkFieldMutationPending ||
                selectedBulkPageWriteBlocked ||
                selectedIds.size === 0
              }
              className="bg-blue-600 hover:bg-blue-700"
            >
              {bulkFieldMutationPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                t("records.apply", "Применить")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!bulkConfirm} onOpenChange={(o) => !o && setBulkConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {bulkConfirm === "delete"
                ? t("records.bulkDeleteTitle", "Удалить выбранные записи?")
                : bulkConfirm === "unarchive"
                  ? t("records.bulkUnarchiveTitle", "Восстановить выбранные записи из архива?")
                  : t("records.bulkArchiveTitle", "Отправить выбранные записи в архив?")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(bulkConfirm === "delete"
                ? t("records.bulkDeleteConfirm", "Записи ({n} шт.) будут удалены безвозвратно.")
                : bulkConfirm === "unarchive"
                  ? t("records.bulkUnarchiveConfirm", "Записи ({n} шт.) будут восстановлены из архива.")
                  : t("records.bulkArchiveConfirm", "Записи ({n} шт.) будут отправлены в архив.")
              ).replace("{n}", String(selectedIds.size))}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("records.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction
              className={bulkConfirm === "delete" ? "bg-red-600 hover:bg-red-700" : undefined}
              disabled={bulkMutation.isPending}
              onClick={() =>
                bulkConfirm &&
                bulkMutation.mutate({
                  data: {
                    entityId,
                    action: bulkConfirm,
                    recordIds: [...selectedIds],
                    ...(permPageId != null ? { pageId: permPageId } : {}),
                    expectedVersions: Object.fromEntries(
                      records
                        .filter((record) => selectedIds.has(record.id))
                        .map((record) => [record.id, record.version]),
                    ),
                  } as BulkRecordsAction & { expectedVersions: Record<string, number> },
                })
              }
            >
              {bulkConfirm === "delete"
                ? t("records.delete", "Удалить")
                : bulkConfirm === "unarchive"
                  ? t("records.restoreFromArchive", "Восстановить из архива")
                  : t("records.toArchive", "В архив")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {transferGate.element}
      {docsGate.element}
      <Dialog open={mergeOpen} onOpenChange={(o) => { if (!o) { setMergeOpen(false); setMergeTargetId(null); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("records.mergeTitle", "Объединить записи")}</DialogTitle>
            <DialogDescription>
              {t(
                "records.mergeDesc",
                "Выберите главную запись. Все связи остальных записей перейдут к ней, её пустые поля дозаполнятся из дубликатов, после чего дубликаты будут удалены безвозвратно.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[45vh] space-y-1 overflow-y-auto">
            {records
              .filter((r: EntityRecord) => selectedIds.has(r.id))
              .map((r: EntityRecord) => (
                <label
                  key={r.id}
                  className={`flex cursor-pointer items-center gap-2.5 rounded border px-3 py-2 text-sm ${
                    mergeTargetId === r.id ? "border-blue-400 bg-blue-50/60" : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <input
                    type="radio"
                    name="merge-target"
                    className="accent-blue-600"
                    checked={mergeTargetId === r.id}
                    onChange={() => setMergeTargetId(r.id)}
                  />
                  <span className="min-w-0 truncate">{recordLabel(r)}</span>
                  <span className="ml-auto shrink-0 text-xs text-slate-400">#{r.id}</span>
                </label>
              ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setMergeOpen(false); setMergeTargetId(null); }}>
              {t("records.cancel", "Отмена")}
            </Button>
            <Button
              className="bg-blue-600 hover:bg-blue-700"
              disabled={mergeTargetId == null || mergeMutation.isPending}
              onClick={() =>
                mergeTargetId != null &&
                mergeMutation.mutate({
                  data: {
                    entityId,
                    targetRecordId: mergeTargetId,
                    sourceRecordIds: [...selectedIds].filter((id) => id !== mergeTargetId),
                  },
                })
              }
            >
              {mergeMutation.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {t("records.mergeConfirm", "Объединить")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RecordHistoryDialog
        record={historyFor}
        onClose={() => setHistoryFor(null)}
        fieldNameByKey={new Map(allFields.map((f: Field) => [f.fieldKey, ml(f.nameJson)]))}
        statusById={statusById}
      />

      {tableValueCopy.dialog}

      {canConfigureColumns && (
        <FieldConfigDialog
          open={columnDialogOpen}
          onOpenChange={setColumnDialogOpen}
          entityId={entityId}
          field={columnField}
          nextSortOrder={allFields.length + 1}
          onSaved={() => { invalidateFields(); }}
        />
      )}
      {canConfigureColumns && hasPage && pageId != null && (
        <PageFieldConfigDialog
          open={pageColumnDialogOpen}
          onOpenChange={setPageColumnDialogOpen}
          pageId={pageId}
          entityId={entityId}
          field={pageColumnField}
          nextSortOrder={allPageFields.length + 1}
          sourceFields={allFields.map((f: Field) => ({
            key: f.fieldKey,
            label: ml(f.nameJson) || f.fieldKey,
          }))}
          onSaved={() => { invalidatePageFields(); }}
        />
      )}
      <Dialog open={pageRequiredDialog != null} onOpenChange={(o) => { if (!o) setPageRequiredDialog(null); }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("records.pageRequiredTitle", "Заполните обязательные поля")}</DialogTitle>
            <DialogDescription>
              {t(
                "records.pageRequiredDesc",
                "Все обязательные поля должны быть заполнены. Заполните их и сохраните.",
              )}
            </DialogDescription>
          </DialogHeader>
          {pageRequiredDialog != null && (
            <div className="space-y-4 py-2">
              {storablePageFields
                .filter((pf) => pf.isRequired || !isPageValueEmpty(pageRequiredDialog.form[pf.fieldKey]))
                .map((pf) => {
                  const pfField = { ...pf, permissionsJson: {}, entityId: 0 } as unknown as Field;
                  const missing = pf.isRequired && isPageValueEmpty(pageRequiredDialog.form[pf.fieldKey]);
                  return (
                    <div key={pf.id} className="space-y-1.5">
                      <Label className="text-sm">
                        {ml(pf.nameJson) || pf.fieldKey}
                        {pf.isRequired && <span className="ml-1 text-red-500">*</span>}
                      </Label>
                      <FieldInput
                        field={pfField}
                        value={pageRequiredDialog.form[pf.fieldKey]}
                        userOptions={userOptions}
                        rowValues={pageRequiredDialog.form}
                        disabled={!pageLocalWritesReady}
                        onChange={(v) =>
                          setPageRequiredDialog((prev) =>
                            prev == null ? prev : { ...prev, form: { ...prev.form, [pf.fieldKey]: v } },
                          )
                        }
                      />
                      {missing && (
                        <p className="text-xs text-red-500">
                          {t("records.pageRequiredField", "Обязательное поле")}
                        </p>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPageRequiredDialog(null)}>
              {t("records.cancel", "Отмена")}
            </Button>
            <Button
              onClick={commitPageRequiredDialog}
              disabled={
                setPageValuesMutation.isPending ||
                !pageLocalWritesReady ||
                pageRequiredDialog == null ||
                requiredPageFields.some((pf) => isPageValueEmpty(pageRequiredDialog.form[pf.fieldKey]))
              }
            >
              {setPageValuesMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                t("records.save", "Сохранить")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {canEditMirrorLabels && (
        <MirrorFieldLabelDialog
          field={mirrorLabelField}
          sourceNameJson={
            (mirrorLabelField
              ? rawAllFields.find((rf: Field) => rf.fieldKey === mirrorLabelField.fieldKey)?.nameJson
              : undefined) ?? {}
          }
          current={
            (mirrorLabelField ? fieldLabelOverrides?.[mirrorLabelField.fieldKey] : undefined) ?? {}
          }
          pinned={
            mirrorLabelField
              ? (mirrorPinned?.[`e:${mirrorLabelField.fieldKey}`] ?? Boolean(mirrorLabelField.isPinned))
              : false
          }
          saving={updateMirrorLabelsMutation.isPending}
          onClose={() => setMirrorLabelField(null)}
          onSave={(value, pinned) => {
            if (mirrorLabelField) saveMirrorColumnSettings(mirrorLabelField, value, pinned);
          }}
        />
      )}
    </div>
  );
}

function MirrorFieldLabelDialog({
  field,
  sourceNameJson,
  current,
  pinned,
  saving,
  onClose,
  onSave,
}: {
  field: Field | null;
  sourceNameJson: { ru?: string; en?: string; he?: string };
  current: { ru?: string; en?: string; he?: string };
  pinned: boolean;
  saving: boolean;
  onClose: () => void;
  onSave: (value: { ru?: string; en?: string; he?: string }, pinned: boolean) => void;
}) {
  const t = useT();
  const [value, setValue] = useState<{ ru?: string; en?: string; he?: string }>(current);
  const [pinnedState, setPinnedState] = useState<boolean>(pinned);
  const [activeLang, setActiveLang] = useState<"ru" | "en" | "he" | null>(null);
  // Reload the inputs each time a different field's dialog opens.
  useEffect(() => {
    setValue(current);
    setPinnedState(pinned);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field]);
  const sourceForLang = activeLang ? sourceNameJson?.[activeLang]?.trim() : undefined;
  return (
    <Dialog open={!!field} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("records.mirrorLabelTitle", "Настройка колонки на этой странице")}</DialogTitle>
          <DialogDescription>
            {t(
              "records.mirrorLabelDesc",
              "Настройки действуют только на этой зеркальной странице. Исходное поле сущности не меняется.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="py-1">
          <MultilingualInput
            label={t("records.mirrorLabelInput", "Новый заголовок (пусто = как в источнике)")}
            value={value}
            onChange={setValue}
            onActiveLangChange={(lang) => setActiveLang(lang as "ru" | "en" | "he")}
          />
          {sourceForLang && (
            <p className="mt-2 text-xs text-slate-400">
              {t("records.mirrorLabelSource", "В источнике")}: {sourceForLang}
            </p>
          )}
          <div className="mt-4 flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex flex-col pr-3">
              <span className="text-sm font-medium text-slate-700">
                {t("records.pinColumn", "Закрепить колонку")}
              </span>
              <span className="text-xs text-slate-400">
                {t("records.pinColumnHint", "Колонка не будет прокручиваться по горизонтали")}
              </span>
            </div>
            <Switch checked={pinnedState} onCheckedChange={setPinnedState} disabled={saving} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("records.cancel", "Отмена")}
          </Button>
          <Button
            onClick={() => onSave(value, pinnedState)}
            disabled={saving}
            className="bg-amber-500 hover:bg-amber-600"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t("records.save", "Сохранить")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const AUDIT_RESERVED: Record<string, { key: string; def: string }> = {
  __status__: { key: "records.auditStatus", def: "Статус" },
  __archived__: { key: "records.auditArchived", def: "Архив" },
  __created__: { key: "records.auditCreated", def: "Запись создана" },
  __deleted__: { key: "records.auditDeleted", def: "Запись удалена" },
  __documents_skipped__: { key: "records.auditDocumentsSkipped", def: "Статус без документов" },
};

function RecordHistoryDialog({
  record,
  onClose,
  fieldNameByKey,
  statusById,
}: {
  record: EntityRecord | null;
  onClose: () => void;
  fieldNameByKey: Map<string, string>;
  statusById: Map<number, Status>;
}) {
  const t = useT();
  return (
    <Dialog open={!!record} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("records.history", "История изменений")}</DialogTitle>
          <DialogDescription>{t("records.historyDesc", "Кто, когда и что изменил: прежнее значение → новое.")}</DialogDescription>
        </DialogHeader>
        {record && (
          <RecordHistoryList recordId={record.id} fieldNameByKey={fieldNameByKey} statusById={statusById} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RecordHistoryList({
  recordId,
  fieldNameByKey,
  statusById,
}: {
  recordId: number;
  fieldNameByKey: Map<string, string>;
  statusById: Map<number, Status>;
}) {
  const ml = useML();
  const t = useT();
  const { data: entries = [], isLoading } = useListRecordAuditLogs(recordId);

  const fieldLabel = (key: string | null): string => {
    if (!key) return "—";
    if (AUDIT_RESERVED[key]) return t(AUDIT_RESERVED[key].key, AUDIT_RESERVED[key].def);
    return fieldNameByKey.get(key) || key;
  };

  const renderValue = (key: string | null, value: string | null): string => {
    if (value === null) return "∅";
    if (key === "__status__") {
      const s = statusById.get(Number(value));
      return s ? ml(s.nameJson) : value;
    }
    if (key === "__archived__") return value === "true" ? t("records.yes", "Да") : t("records.no", "Нет");
    return value;
  };

  if (isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-slate-400 gap-2">
        <Inbox className="w-8 h-8" />
        <p className="text-sm">{t("records.historyEmpty", "Изменений пока нет")}</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-400 border-b">
            <th className="px-3 py-2 font-medium">{t("records.when", "Когда")}</th>
            <th className="px-3 py-2 font-medium">{t("records.who", "Кто")}</th>
            <th className="px-3 py-2 font-medium">{t("records.field", "Поле")}</th>
            <th className="px-3 py-2 font-medium">{t("records.change", "Изменение")}</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e: AuditLogEntry) => (
            <tr key={e.id} className="border-b last:border-0 align-top">
              <td className="px-3 py-2 whitespace-nowrap text-slate-500">
                {new Date(e.createdAt).toLocaleString("ru-RU")}
              </td>
              <td className="px-3 py-2 whitespace-nowrap">{e.userName || "—"}</td>
              <td className="px-3 py-2">{fieldLabel(e.fieldKey)}</td>
              <td className="px-3 py-2">
                {e.fieldKey === "__created__" || e.fieldKey === "__deleted__" ? (
                  <span className="text-slate-500">
                    {e.fieldKey === "__deleted__" && e.oldValue ? e.oldValue : "—"}
                  </span>
                ) : (
                  <span className="flex items-center gap-2 flex-wrap">
                    <span className="text-slate-400 line-through">{renderValue(e.fieldKey, e.oldValue)}</span>
                    <span className="text-slate-300">→</span>
                    <span className="text-slate-700 font-medium">{renderValue(e.fieldKey, e.newValue)}</span>
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Searchable picker that ASSIGNS / CHANGES / CLEARS the single link backing a
 * relation page-field cell. Opening it lazily fetches RBAC-filtered candidates
 * from the related entity (server-side, debounced search); selecting one calls
 * the related-link endpoint and bumps the caller's refresh tick. Server-side
 * filtering means the cmdk client filter is disabled (`shouldFilter={false}`).
 */
function RelationLinkPicker({
  pageId,
  fieldKey,
  recordId,
  expectedVersion,
  currentLinkedId,
  display,
  onChanged,
  onEditingChange,
  disabled = false,
}: {
  pageId: number;
  fieldKey: string;
  recordId: number;
  expectedVersion?: number;
  currentLinkedId: number | null;
  display: React.ReactNode;
  onChanged: (version?: number) => void;
  onEditingChange: (open: boolean) => void;
  disabled?: boolean;
}) {
  const textDirection = useContext(DataDirectionContext);
  const t = useT();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<PageRelatedCandidate[]>([]);
  const fetchCandidates = useGetPageRelatedCandidates().mutateAsync;
  const linkMutation = useSetPageRelatedLink();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const handle = setTimeout(() => {
      fetchCandidates({ pageId, data: { fieldKey, q: search.trim() || undefined } })
        .then((res) => {
          if (!cancelled) setCandidates(res.candidates);
        })
        .catch(() => {
          if (!cancelled) setCandidates([]);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [open, search, pageId, fieldKey, fetchCandidates]);

  const choose = async (linkedRecordId: number | null) => {
    if (disabled) return;
    if (currentLinkedId != null && currentLinkedId !== linkedRecordId &&
      !window.confirm("При смене родительской записи выбор зависимых записей будет очищен. Продолжить?")) return;
    try {
      const result = await linkMutation.mutateAsync({
        pageId,
        data: { fieldKey, recordId, linkedRecordId, expectedVersion },
      });
      setOpen(false);
      setSearch("");
      onEditingChange(false);
      onChanged(result.version);
    } catch (e) {
      toast({
        variant: "destructive",
        title: (e as { status?: number })?.status === 409
          ? t("collaboration.conflict", "Данные изменились на сервере")
          : t("records.linkFailed", "Не удалось изменить связь"),
        description: e instanceof Error ? e.message : undefined,
      });
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        onEditingChange(o);
        if (!o) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="flex w-full items-center justify-between gap-2 -mx-1 rounded px-1 text-start hover:bg-blue-50/60"
          title={t("records.clickToAssign", "Нажмите, чтобы назначить связь")}
        >
          <span className="truncate">{display}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-40" />
        </button>
      </PopoverTrigger>
      <PopoverContent dir={textDirection} style={{ textAlign: "start" }} align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={t("records.relatedSearch", "Поиск записи...")}
          />
          <CommandList>
            <CommandEmpty>{t("records.relatedNotFound", "Записи не найдены")}</CommandEmpty>
            {currentLinkedId != null && (
              <CommandGroup>
                <CommandItem value="__clear__" onSelect={() => choose(null)} className="text-rose-600">
                  <X className="mr-2 h-4 w-4" />
                  {t("records.clearLink", "Очистить связь")}
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup>
              {candidates.map((c) => (
                <CommandItem key={c.id} value={`${c.label} #${c.id}`} onSelect={() => choose(c.id)}>
                  <Check
                    className={cn("mr-2 h-4 w-4", currentLinkedId === c.id ? "opacity-100" : "opacity-0")}
                  />
                  <span className="truncate">{c.label || `#${c.id}`}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Entity-keyed twin of RelationLinkPicker: assigns / changes / clears the single
 * link backing a relation ENTITY-field cell. Identical UX, but candidates and the
 * link write go through the entity-keyed endpoints (the relation field's own
 * field/row boundary applies — no page-field role-visibility layer).
 */
function EntityRelationLinkPicker({
  entityId,
  fieldKey,
  recordId,
  expectedVersion,
  currentLinkedId,
  display,
  onChanged,
  onEditingChange,
  disabled = false,
  dependent = false,
  parentValue = null,
  relatedFilterFieldKey = null,
  pageId,
  pageSource = false,
  wrap = false,
  interceptChoose,
}: {
  /** Copy-on-select hook: runs before the link write and decides whether (and
   * when) `link` runs. Not calling `link` leaves the link untouched. */
  interceptChoose?: (linkedRecordId: number | null, link: () => Promise<number | undefined>) => Promise<boolean | void>;
  entityId: number;
  fieldKey: string;
  recordId: number;
  expectedVersion?: number;
  currentLinkedId: number | null;
  display: React.ReactNode;
  onChanged: (version?: number) => void;
  onEditingChange: (open: boolean) => void;
  disabled?: boolean;
  /** True when this relation field is a dependent (cascading) field. */
  dependent?: boolean;
  /** The parent field's value used to narrow candidates (scalar, or a linked
   * record id for a relation parent). Null/empty disables the picker. */
  parentValue?: string | null;
  /** For a dependent relation field: the field key (in the related entity) used
   * to filter candidates. Used to prefill+lock that field when quick-creating a
   * related record so the new record satisfies the dependency filter. */
  relatedFilterFieldKey?: string | null;
  /** The page the records table is rendered under (RBAC scope for create). */
  pageId?: number;
  /** True when this relation field projects a page-local value (relatedPageId set):
   * suppress the "create record" affordance — a freshly created linked record has
   * no value on that page, so creating from here is meaningless. */
  pageSource?: boolean;
  /** True when the field has wrapText enabled — the trigger label wraps instead of truncating. */
  wrap?: boolean;
}) {
  const textDirection = useContext(DataDirectionContext);
  const t = useT();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<PageRelatedCandidate[]>([]);
  // The related entity id + create permission are surfaced by the entity-keyed
  // candidates endpoint; they drive the in-place "add record" affordance.
  const [relatedEntityId, setRelatedEntityId] = useState<number | null>(null);
  const [canCreateRelated, setCanCreateRelated] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const fetchCandidates = useGetEntityRelatedCandidates().mutateAsync;
  const linkMutation = useSetEntityRelatedLink();
  // A dependent relation field is gated until its parent has a value.
  const gated = dependent && (parentValue == null || parentValue === "");
  // When gated we block assigning a new link, but a previously-set ("stale")
  // link must still be clearable — relation children are not auto-cleared when a
  // parent changes — so the picker stays openable while a link exists.
  const triggerDisabled = gated && currentLinkedId == null;
  const allowOpen = !gated || currentLinkedId != null;

  useEffect(() => {
    if (!open) return;
    if (gated) {
      setCandidates([]);
      return;
    }
    let cancelled = false;
    const handle = setTimeout(() => {
      fetchCandidates({
        entityId,
        data: {
          fieldKey,
          q: search.trim() || undefined,
          ...(dependent ? { parentValue: parentValue ?? undefined } : {}),
        },
      })
        .then((res) => {
          if (cancelled) return;
          setCandidates(res.candidates);
          setRelatedEntityId(res.relatedEntityId ?? null);
          setCanCreateRelated(res.canCreate === true);
        })
        .catch(() => {
          if (!cancelled) setCandidates([]);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [open, search, entityId, fieldKey, fetchCandidates, gated, dependent, parentValue]);

  const choose = async (linkedRecordId: number | null) => {
    if (disabled) return;
    try {
      if (currentLinkedId != null && currentLinkedId !== linkedRecordId &&
        !window.confirm(t("records.relinkConfirm", "При смене родительской записи выбор зависимых записей будет очищен. Продолжить?"))) return;
      const link = async () => {
        const result = await linkMutation.mutateAsync({
          entityId,
          data: { fieldKey, recordId, linkedRecordId, expectedVersion },
        });
        setOpen(false);
        setSearch("");
        onEditingChange(false);
        onChanged(result.version);
        return result.version;
      };
      if (interceptChoose) {
        if ((await interceptChoose(linkedRecordId, link)) === true) {
          setOpen(false);
          setSearch("");
          onEditingChange(false);
        }
      } else await link();
    } catch (e) {
      toast({
        variant: "destructive",
        title: (e as { status?: number })?.status === 409
          ? t("collaboration.conflict", "Данные изменились на сервере")
          : t("records.linkFailed", "Не удалось изменить связь"),
        description: e instanceof Error ? e.message : undefined,
      });
    }
  };

  return (
    <Popover
      open={open && allowOpen}
      onOpenChange={(o) => {
        if (!allowOpen) return;
        setOpen(o);
        onEditingChange(o);
        if (!o) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={`entity-relation-picker-${fieldKey}`}
          disabled={triggerDisabled || disabled}
          className="flex w-full items-center justify-between gap-2 -mx-1 rounded px-1 text-start hover:bg-blue-50/60 disabled:cursor-not-allowed disabled:hover:bg-transparent"
          title={
            gated
              ? t("records.relatedPickParentFirst", "Сначала заполните родительское поле")
              : t("records.clickToAssign", "Нажмите, чтобы назначить связь")
          }
        >
          <span className={wrap ? "whitespace-normal break-words" : "truncate"}>{display}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-40" />
        </button>
      </PopoverTrigger>
      <PopoverContent dir={textDirection} style={{ textAlign: "start" }} align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={t("records.relatedSearch", "Поиск записи...")}
          />
          <CommandList>
            <CommandEmpty>{t("records.relatedNotFound", "Записи не найдены")}</CommandEmpty>
            {currentLinkedId != null && (
              <CommandGroup>
                <CommandItem value="__clear__" onSelect={() => choose(null)} className="text-rose-600">
                  <X className="mr-2 h-4 w-4" />
                  {t("records.clearLink", "Очистить связь")}
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup>
              {candidates.map((c) => (
                <CommandItem key={c.id} value={`${c.label} #${c.id}`} onSelect={() => choose(c.id)}>
                  <Check
                    className={cn("mr-2 h-4 w-4", currentLinkedId === c.id ? "opacity-100" : "opacity-0")}
                  />
                  <span className="truncate">{c.label || `#${c.id}`}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
          {canCreateRelated && relatedEntityId != null && !gated && !pageSource && (
            // Fixed footer (outside the scrollable CommandList) so "Add record"
            // stays reachable no matter how long the candidate list is.
            <div className="border-t border-slate-200 p-1">
              <button
                type="button"
                data-testid={`entity-relation-quick-create-${fieldKey}`}
                onClick={() => {
                  setOpen(false);
                  setCreateOpen(true);
                }}
                className="flex w-full items-center rounded-sm px-2 py-1.5 text-sm text-blue-600 hover:bg-blue-50"
              >
                <Plus className="mr-2 h-4 w-4" />
                {t("records.relatedCreate", "Добавить запись")}
              </button>
            </div>
          )}
        </Command>
      </PopoverContent>
      {createOpen && relatedEntityId != null && (
        <QuickCreateRelatedRecordDialog
          open={createOpen}
          onOpenChange={(nextOpen) => {
            setCreateOpen(nextOpen);
            if (!nextOpen) onEditingChange(false);
          }}
          relatedEntityId={relatedEntityId}
          pageId={pageId}
          lockedFieldKey={dependent ? relatedFilterFieldKey : null}
          lockedValue={dependent ? parentValue : null}
          onCreated={(newId) => {
            setCreateOpen(false);
            void choose(newId).finally(() => onEditingChange(false));
          }}
        />
      )}
    </Popover>
  );
}

/**
 * Deferred relation picker for CREATE flows (new-record modal + inline add-row).
 * A relation link can only be written once the base record exists, so this picker
 * does not mutate: it just SELECTS (or quick-creates) a related record and reports
 * the chosen id via onChange. The caller persists the link after the base record
 * is created atomically via relationSelections. Mirrors EntityRelationLinkPicker's
 * candidate search + quick-create, including dependent (cascading) parent gating.
 */
function RelationCreatePicker({
  entityId,
  fieldKey,
  pageId,
  value,
  onChange,
  dependent = false,
  parentValue = null,
  relatedFilterFieldKey = null,
  pageSource = false,
}: {
  entityId: number;
  fieldKey: string;
  pageId?: number;
  /** True when this relation field projects a page-local value (relatedPageId set):
   * suppress the "create record" affordance (a new linked record has no page value). */
  pageSource?: boolean;
  /** The selected linked record id (numeric) or null when nothing is chosen. */
  value: number | null;
  onChange: (id: number | null) => void;
  dependent?: boolean;
  parentValue?: string | null;
  relatedFilterFieldKey?: string | null;
}) {
  const textDirection = useContext(DataDirectionContext);
  const t = useT();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<PageRelatedCandidate[]>([]);
  const [relatedEntityId, setRelatedEntityId] = useState<number | null>(null);
  const [relatedLabelFieldKey, setRelatedLabelFieldKey] = useState<string | null>(null);
  const [canCreateRelated, setCanCreateRelated] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  // Label of the current selection, remembered when chosen (create mode starts
  // empty, so there is no pre-existing label to resolve). Display always gates on
  // `value` so an external clear (dependent parent change) cannot show a stale label.
  const [selfLabel, setSelfLabel] = useState<string | null>(null);
  const fetchCandidates = useGetEntityRelatedCandidates().mutateAsync;
  const gated = dependent && (parentValue == null || parentValue === "");

  useEffect(() => {
    if (!open) return;
    if (gated) {
      setCandidates([]);
      return;
    }
    let cancelled = false;
    const handle = setTimeout(() => {
      fetchCandidates({
        entityId,
        data: {
          fieldKey,
          q: search.trim() || undefined,
          ...(dependent ? { parentValue: parentValue ?? undefined } : {}),
        },
      })
        .then((res) => {
          if (cancelled) return;
          setCandidates(res.candidates);
          setRelatedEntityId(res.relatedEntityId ?? null);
          setRelatedLabelFieldKey(res.relatedFieldKey ?? null);
          setCanCreateRelated(res.canCreate === true);
        })
        .catch(() => {
          if (!cancelled) setCandidates([]);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [open, search, entityId, fieldKey, fetchCandidates, gated, dependent, parentValue]);

  const choose = (id: number | null, label: string | null) => {
    if (value != null && value !== id &&
      !window.confirm("При смене родительской записи выбор зависимых записей будет очищен. Продолжить?")) return;
    setSelfLabel(label);
    onChange(id);
    setOpen(false);
    setSearch("");
  };

  const display =
    value == null ? (
      <span className="text-slate-400">{t("records.relatedSelect", "Выберите запись")}</span>
    ) : (
      <span className="truncate">{selfLabel || `#${value}`}</span>
    );

  return (
    <Popover
      open={open && !gated}
      onOpenChange={(o) => {
        if (gated) return;
        setOpen(o);
        if (!o) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={gated}
          className="flex w-full items-center justify-between gap-2 rounded border border-slate-200 px-2 py-1.5 text-start text-sm hover:bg-blue-50/60 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
          title={
            gated
              ? t("records.relatedPickParentFirst", "Сначала заполните родительское поле")
              : t("records.clickToAssign", "Нажмите, чтобы назначить связь")
          }
        >
          {display}
          <ChevronDown className="h-4 w-4 shrink-0 opacity-40" />
        </button>
      </PopoverTrigger>
      <PopoverContent dir={textDirection} style={{ textAlign: "start" }} align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={t("records.relatedSearch", "Поиск записи...")}
          />
          <CommandList>
            <CommandEmpty>{t("records.relatedNotFound", "Записи не найдены")}</CommandEmpty>
            {value != null && (
              <CommandGroup>
                <CommandItem value="__clear__" onSelect={() => choose(null, null)} className="text-rose-600">
                  <X className="mr-2 h-4 w-4" />
                  {t("records.clearLink", "Очистить связь")}
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup>
              {candidates.map((c) => (
                <CommandItem key={c.id} value={`${c.label} #${c.id}`} onSelect={() => choose(c.id, c.label)}>
                  <Check className={cn("mr-2 h-4 w-4", value === c.id ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">{c.label || `#${c.id}`}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
          {canCreateRelated && relatedEntityId != null && !gated && !pageSource && (
            // Fixed footer (outside the scrollable CommandList) so "Add record"
            // stays reachable no matter how long the candidate list is.
            <div className="border-t border-slate-200 p-1">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setCreateOpen(true);
                }}
                className="flex w-full items-center rounded-sm px-2 py-1.5 text-sm text-blue-600 hover:bg-blue-50"
              >
                <Plus className="mr-2 h-4 w-4" />
                {t("records.relatedCreate", "Добавить запись")}
              </button>
            </div>
          )}
        </Command>
      </PopoverContent>
      {createOpen && relatedEntityId != null && (
        <QuickCreateRelatedRecordDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          relatedEntityId={relatedEntityId}
          pageId={pageId}
          lockedFieldKey={dependent ? relatedFilterFieldKey : null}
          lockedValue={dependent ? parentValue : null}
          labelFieldKey={relatedLabelFieldKey}
          onCreated={(newId, label) => {
            setCreateOpen(false);
            choose(newId, label);
          }}
        />
      )}
    </Popover>
  );
}

/**
 * Reusable full-record editor for ONE record in ANY entity. Used by write-through
 * lookup cells: clicking the cell opens the LINKED record's editor in the related
 * entity. Loads that entity's fields/statuses, mirrors the per-field read-only
 * boundary cosmetically (the server PUT remains the real boundary), and saves via
 * the standard records update path. Relation fields render an in-place link picker
 * (like the main editor); the generic RecordLinkManager handles ad-hoc links.
 */
// Single source of truth for field immutability, shared by the inline grid AND
// the shared record-form body so a lockAfterCreate field can never be editable in
// one surface but locked in another (mirrors the hard server boundary).
function assignedAutoNumbers(record: EntityRecord | undefined, fields: Field[]): string | null {
  const vals = (record?.valuesJson ?? {}) as Record<string, unknown>;
  const out = fields
    .filter(f => isAutoNumberField(f))
    .map(f => vals[f.fieldKey])
    .filter(v => v != null && v !== "")
    .map(String);
  return out.length ? out.join(", ") : null;
}
function valueIsBlankForPolicy(v: unknown): boolean {
  return v === undefined || v === null || v === "";
}
function scalarFieldLocked(field: Field, value: unknown): boolean {
  // auto_number is always read-only everywhere (inline, bulk, kanban, cards, forms).
  if (isAutoNumberField(field)) return true;
  return !!(field.lockAfterCreate && valueIsSet(value));
}
function relationFieldLocked(field: Field, linkedRecordId: number | null | undefined): boolean {
  return !!(field.lockAfterCreate && linkedRecordId != null);
}

/**
 * The ONE shared body of both record-edit dialogs (the main add/edit dialog and
 * the write-through RecordEditModal). It owns ALL per-field rendering, locking,
 * dependent-field resolution and relation/lookup display so the two dialogs can no
 * longer drift apart. In edit mode it self-fetches THIS record's relation/lookup
 * values, so relation pickers show the current link and relation/lookup read-only
 * displays show their value (matching the inline grid).
 */
function RecordFormBody({
  entityId,
  pageId,
  mode: requestedMode,
  recordId,
  expectedVersion,
  allFields,
  formulaPageFields,
  formFields,
  form,
  setForm,
  userOptions,
  onRelationChanged,
  onRelationEditingChange,
  lockedFieldKeys,
  formulaOptions: providedFormulaOptions,
  cardLayout,
  initialRelatedField,
}: {
  entityId: number;
  pageId?: number;
  /** "view" renders the same controls strictly read-only over an existing record. */
  mode: "create" | "edit" | "view";
  recordId: number | null;
  expectedVersion?: number;
  /** Full field list — needed for dependency-chain resolution. */
  allFields: Field[];
  /** Page fields used only to apply safe legacy-reference shadowing. */
  formulaPageFields?: PageField[];
  /** The fields actually rendered (caller applies its own visibility filter). */
  formFields: Field[];
  form: FormState;
  setForm: React.Dispatch<React.SetStateAction<FormState>>;
  userOptions: UserOption[];
  /** Bubbled when a relation link changes, so the parent table can refresh. */
  onRelationChanged?: (version?: number) => void;
  /** Blocks the parent Save action while an edit-mode relation picker is open. */
  onRelationEditingChange?: (editing: boolean) => void;
  /** Field keys forced read-only by the caller (e.g. the quick-create dialog's
   * prefilled dependency-filter field). Values still submit; inputs are locked. */
  lockedFieldKeys?: ReadonlySet<string>;
  /** Parent-provided app time zone; standalone forms fetch the shared settings query. */
  formulaOptions?: FormulaEvaluationOptions;
  /** Card-template layout snapshot taken when the form opened. Null/undefined =
   * the standard field list (unchanged legacy behavior). */
  cardLayout?: CardLayout | null;
  initialRelatedField?: string;
}) {
  // View is an existing record shown read-only: data loading follows edit.
  const mode: "create" | "edit" = requestedMode === "view" ? "edit" : requestedMode;
  const viewOnly = requestedMode === "view";
  const t = useT();
  const ml = useML();
  const { fieldAccess, canRecord, user: formUser } = useAuth();
  const { data: formSettings } = useGetSettings();
  const formulaOptions = useMemo<FormulaEvaluationOptions>(
    () =>
      providedFormulaOptions ?? {
        timeZone: formSettings?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE,
        workingDays: formSettings?.workingDays ?? DEFAULT_WORKING_DAYS,
      },
    [providedFormulaOptions, formSettings?.timeZone, formSettings?.workingDays],
  );
  // Per-role display-only restriction (applies even to superAdmin, mirroring the
  // display-only "hidden" rule): when EVERY assigned role explicitly limits the
  // field to view/hidden, render it read-only. Server access for super unchanged.
  const formUserRoleIds: number[] =
    formUser?.roleIds && formUser.roleIds.length > 0
      ? formUser.roleIds
      : formUser?.roleId != null
        ? [formUser.roleId]
        : [];
  const roleDisplayView = (f: Field) =>
    formUserRoleIds.length > 0 &&
    formUserRoleIds.every((rid) => {
      const e = f.permissionsJson?.[String(rid)];
      return e === "view" || e === "hidden";
    });
  const userNames = useMemo(
    () => new Map<number, string>(userOptions.map((u: UserOption) => [u.id, u.name])),
    [userOptions],
  );

  // THIS record's relation/lookup values (edit mode only — a create has no record
  // yet). Self-fetched so relation fields render a live picker with the current
  // selection and relation/lookup read-only displays show their value.
  const fetchEntityRelatedValues = useGetEntityRelatedValues().mutateAsync;
  const [relCols, setRelCols] = useState<PageRelatedColumn[]>([]);
  const [relByField, setRelByField] = useState<Map<string, PageRelatedValue>>(new Map());
  const [relTick, setRelTick] = useState(0);
  // Open the linked record's full editor for a write-through lookup (mirrors the
  // inline grid's "Открыть связанную запись" affordance).
  const [writeThroughEdit, setWriteThroughEdit] = useState<{ entityId: number; recordId: number } | null>(null);
  const relColMetaMap = useMemo(() => {
    const m = new Map<string, PageRelatedColumn>();
    for (const c of relCols) m.set(c.fieldKey, c);
    return m;
  }, [relCols]);
  const directFormFormulaTypes = useMemo(() => {
    const result = new Map<string, string>();
    for (const formula of allFields) {
      if (formula.fieldType !== "function") continue;
      const type = directEntityFormulaResultType({
        formula,
        entityId,
        entityFields: allFields,
        // Standalone nested forms do not receive page-field metadata. In that
        // case conservatively reject legacy flat refs on a page; qualified
        // entity refs remain safe and continue to resolve.
        pageFields: formulaPageFields ?? (pageId == null ? [] : allFields),
        entityRelatedColumns: relCols,
      });
      if (type) result.set(formula.fieldKey, type);
    }
    return result;
  }, [allFields, entityId, formulaPageFields, pageId, relCols]);

  // Clear stale relation values the instant the edited record changes, so the
  // previous record's links never flash on the new one before the fetch resolves.
  useEffect(() => {
    setRelCols([]);
    setRelByField(new Map());
  }, [recordId, pageId]);

  // Load this record's relation/lookup values. relTick re-fetches after a link
  // change so the display stays in sync without closing the dialog.
  useEffect(() => {
    if (mode !== "edit" || recordId == null || recordId <= 0) return;
    let cancelled = false;
    fetchEntityRelatedValues({ entityId, data: { recordIds: [recordId], pageId } })
      .then((res) => {
        if (cancelled) return;
        setRelCols(res.columns);
        const m = new Map<string, PageRelatedValue>();
        for (const v of res.values) m.set(v.fieldKey, v);
        setRelByField(m);
      })
      .catch(() => {
        if (cancelled) return;
        setRelCols([]);
        setRelByField(new Map());
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, recordId, entityId, pageId, relTick]);

  // Merge each relation field's linked record id into the form values so dependent
  // (cascading) fields whose parent is a relation field — and lookups projecting
  // from a relation — can resolve their parent in both create and edit modes.
  const formWithRelationParents = useMemo<FormState>(() => {
    const merged: FormState = { ...form };
    for (const [fieldKey, v] of relByField.entries()) {
      if (v.linkedRecordId != null) merged[fieldKey] = v.linkedRecordId;
    }
    return merged;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, relByField]);

  // ALL relation field keys per relationId — an entity may surface the SAME
  // relation through several relation fields (different display projections);
  // whichever one the user picked in holds the linked id during a create.
  const relationFieldKeysByRelationId = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const f of allFields) {
      const rid = f.fieldType === "relation" ? f.relationConfigJson?.relationId : undefined;
      if (rid != null) {
        const list = m.get(rid) ?? [];
        list.push(f.fieldKey);
        m.set(rid, list);
      }
    }
    return m;
  }, [allFields]);

  // A lookup projects a value from the record linked by its underlying relation
  // field; resolve that relation field's selected id from the merged form snapshot.
  const lookupLinkedId = (f: Field): number | null => {
    const rid = f.relationConfigJson?.relationId;
    if (rid == null) return null;
    // record_links are stored per relationId (not per field), so all relation
    // fields of one relation share a single link. If drafts disagree (two
    // pickers hold DIFFERENT ids), the preview is ambiguous — show nothing.
    let id: number | null = null;
    for (const relKey of relationFieldKeysByRelationId.get(rid) ?? []) {
      const v = formWithRelationParents[relKey];
      if (typeof v === "number" && v > 0) {
        if (id != null && id !== v) return null;
        id = v;
      }
    }
    return id;
  };

  // ONE dependent-field resolver: the parent value comes from the relation-merged
  // form snapshot, covering scalar parents AND relation parents in BOTH modes.
  const depInfo = (field: Field) => {
    const dep = field.dependencyConfigJson;
    const dependsOn = dep?.dependsOnFieldKey?.trim();
    const filterKey = dep?.relatedFilterFieldKey?.trim();
    if (!dependsOn || !filterKey)
      return { dependent: false, parentValue: null as string | null, relatedFilterFieldKey: null as string | null };
    const raw = formWithRelationParents[dependsOn];
    const parentValue = raw == null || raw === "" ? null : String(raw);
    return { dependent: true, parentValue, relatedFilterFieldKey: filterKey };
  };

  const handleRelationChanged = (version?: number) => {
    setRelTick((x) => x + 1);
    onRelationChanged?.(version);
  };

  // Live formula preview: compute `function` fields from the CURRENT raw form
  // values (create and edit alike). Formula-to-formula refs go through
  // buildFormulaScope (lazy + cycle-guarded).
  const formFormulaDefs = useMemo<FormulaFieldDef[]>(
    () => {
      const formulas = allFields
        .filter((f: Field) => f.fieldType === "function")
        .map((f: Field) => ({
          key: f.fieldKey,
          expression: f.formulaConfigJson?.expression ?? "",
          decimals: f.formulaConfigJson?.decimals ?? null,
        }));
      return [...formulas, ...formulas.map((formula) => ({ ...formula, key: `entity:${entityId}.${formula.key}` }))];
    },
    [allFields, entityId],
  );
  const { data: vatSettingsForFormulas } = useGetSettings();
  const erpVatRateForFormulas = vatSettingsForFormulas?.defaultVatRate ?? null;
  // A new record shows the ERP VAT rate in its VAT fields right away (still editable).
  const vatPrefilledRef = useRef(new Set<string>());
  useEffect(() => {
    if (mode !== "create" || erpVatRateForFormulas == null) return;
    const targets = (allFields as Field[]).filter(f => usesErpVat(f) && !vatPrefilledRef.current.has(f.fieldKey)
      && fieldAccess(f, entityId, pageId) === "edit");
    if (!targets.length) return;
    for (const f of targets) vatPrefilledRef.current.add(f.fieldKey);
    setForm(prev => {
      const next = { ...prev };
      for (const f of targets) if (valueIsBlankForPolicy(next[f.fieldKey])) next[f.fieldKey] = String(erpVatRateForFormulas);
      return next;
    });
  }, [mode, erpVatRateForFormulas, allFields, entityId, pageId, setForm]);
  // Rows of the card's related tables (saved + typed but unsaved), reported live.
  const [liveRelated, setLiveRelated] = useState<Record<string, LiveRelatedRows>>({});
  const reportLiveRows = useCallback((fieldKey: string, live: LiveRelatedRows | null) => {
    setLiveRelated(prev => {
      if (!live) { if (!(fieldKey in prev)) return prev; const next = { ...prev }; delete next[fieldKey]; return next; }
      return { ...prev, [fieldKey]: live };
    });
  }, []);
  const formFormulaScope = useMemo(() => {
    // Keep formWithRelationParents intact for dependency pickers; only formula
    // evaluation replaces raw relation ids with visible, permission-filtered
    // related-values projections.
    const vals = mergeFormulaInputValues(
      formWithRelationParents,
      undefined,
      relByField,
      undefined,
      { entityId, pageId },
    );
    // Totals over related rows (e.g. "Итого" = sum of quote positions) follow
    // the rows in the card as they are typed. Only when every source is an
    // aggregate over a relation whose rows are ALL visible in the card; any
    // other case keeps the authoritative server value.
    const liveByRelation = new Map(Object.values(liveRelated).map(l => [l.relationId, l]));
    let liveInputsChanged = false;
    if (liveByRelation.size) {
      for (const f of allFields as Field[]) {
        const cfg = f.fieldType === "function" ? f.formulaConfigJson : null;
        const sources = cfg?.sources ?? [];
        if (!cfg?.expression || !sources.length) continue;
        const inputs: Record<string, unknown> = {};
        const ok = sources.every(src => {
          if (src.kind !== "aggregate" || src.join.kind !== "relation" || src.limit != null || src.targetPageId != null) return false;
          const live = liveByRelation.get(src.join.relationId);
          if (!live?.complete) return false;
          if (src.aggregate === "count") { inputs[src.key] = live.rows.length; return true; }
          if (src.value?.scope !== "entity") return false;
          const nums = live.rows.map(r => r[src.value!.fieldKey]).filter(v => v !== null && v !== "" && v !== undefined)
            .map(Number).filter(Number.isFinite).map(n => Number(n.toPrecision(12)));
          if (src.aggregate === "sum") inputs[src.key] = Number(nums.reduce((a, b) => a + b, 0).toPrecision(12));
          else if (src.aggregate === "average") inputs[src.key] = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
          else if (src.aggregate === "min") inputs[src.key] = nums.length ? Math.min(...nums) : null;
          else if (src.aggregate === "max") inputs[src.key] = nums.length ? Math.max(...nums) : null;
          else return false;
          return true;
        });
        if (!ok) continue;
        let result: unknown = null;
        try { result = evaluateFormula(cfg.expression, { ...vals, ...inputs }, formulaOptions); } catch { result = null; }
        vals[f.fieldKey] = result;
        vals[`entity:${entityId}.${f.fieldKey}`] = result;
        liveInputsChanged = true;
      }
    }
    // ERP VAT default: a blank VAT field on a new record will receive the ERP
    // rate on save, so totals already use that rate.
    if (mode === "create" && erpVatRateForFormulas != null) {
      for (const f of allFields as Field[]) {
        if (usesErpVat(f) && valueIsBlankForPolicy(vals[f.fieldKey])) {
          vals[f.fieldKey] = erpVatRateForFormulas;
          vals[`entity:${entityId}.${f.fieldKey}`] = erpVatRateForFormulas;
          liveInputsChanged = true;
        }
      }
    }
    // Plain same-record formulas (e.g. VAT amount, total) are then recomputed
    // from those live inputs instead of showing their last saved value.
    if (liveInputsChanged) {
      for (const f of allFields as Field[]) {
        if (f.fieldType !== "function" || f.formulaConfigJson?.sources?.length) continue;
        delete vals[f.fieldKey];
        delete vals[`entity:${entityId}.${f.fieldKey}`];
      }
    }
    return buildFormulaScope(vals, formFormulaDefs, formulaOptions);
  }, [formWithRelationParents, relByField, formFormulaDefs, formulaOptions, entityId, pageId, liveRelated, allFields, mode, erpVatRateForFormulas]);

  // Read-only display node for a relation/lookup field's current value (its
  // configured display field), or an em dash when nothing is linked.
  const relDisplayFor = (field: Field): React.ReactNode => {
    const relColMeta = relColMetaMap.get(field.fieldKey);
    const relVal = relByField.get(field.fieldKey);
    if (relVal?.linkedRecordId == null) return <span className="text-slate-300">—</span>;
    return renderCellValue(
      {
        ...field,
        fieldType: (relColMeta?.relatedFieldType ?? "text") as Field["fieldType"],
        optionsJson: relColMeta?.optionsJson ?? [],
      } as unknown as Field,
      relVal?.value,
      t,
      userNames,
      undefined,
      ml,
    );
  };

  const roBox = (children: React.ReactNode) => (
    <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm break-all">{children}</div>
  );

  // Edit-mode display for a lookup field. When the lookup is write-through and the
  // viewer can update the linked record, the value doubles as an "open linked
  // record" action (mirrors the inline grid). A file/url projection renders as a
  // clickable <a> (opens the file), so it gets a dedicated pencil button; every
  // other type makes the whole box clickable.
  const lookupEditNode = (field: Field): React.ReactNode => {
    const meta = relColMetaMap.get(field.fieldKey);
    const relVal = relByField.get(field.fieldKey);
    // View mode never opens an editable linked record.
    const canOpen =
      !viewOnly &&
      !!meta?.writeThrough &&
      meta?.relatedEntityId != null &&
      relVal?.linkedRecordId != null &&
      canRecord(meta.relatedEntityId, "update");
    if (!canOpen) return roBox(relDisplayFor(field));
    if (meta?.relatedFieldType === "file" || meta?.relatedFieldType === "files") {
      return (
        <LinkedFilesLookupEditor
          linkedRecordId={relVal!.linkedRecordId as number}
          relatedFieldKey={field.relationConfigJson?.relatedFieldKey ?? ""}
          disabled={!!viewOnly}
          fallback={roBox(relDisplayFor(field))}
          onSaved={() => setRelTick(x => x + 1)}
        />
      );
    }
    const open = () =>
      setWriteThroughEdit({
        entityId: meta!.relatedEntityId as number,
        recordId: relVal!.linkedRecordId as number,
      });
    const relatedType = meta?.relatedFieldType;
    if (relatedType === "file" || relatedType === "url") {
      return (
        <div className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm">
          <span className="min-w-0 break-all">{relDisplayFor(field)}</span>
          <button
            type="button"
            onClick={open}
            className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-blue-50/60 hover:text-slate-600"
            title={t("records.openLinkedRecord", "Открыть связанную запись")}
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        </div>
      );
    }
    return (
      <button
        type="button"
        onClick={open}
        className="flex w-full items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-left text-sm hover:bg-blue-50/60"
        title={t("records.openLinkedRecord", "Открыть связанную запись")}
      >
        <span className="min-w-0 break-all">{relDisplayFor(field)}</span>
        <Pencil className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      </button>
    );
  };

  const fieldByKey = new Map(formFields.map((f: Field) => [f.fieldKey, f]));

  // "Подстановка с сохранением": copy-on-select into ordinary fields. Only an
  // explicit picker selection triggers it (never open/reopen or refetches).
  const formRef = useRef(form);
  formRef.current = form;
  const copyDestWritable = (f: Field) => {
    if (viewOnly || !f.isActive) return false;
    if (fieldAccess(f, entityId, pageId) !== "edit" || roleDisplayView(f)) return false;
    if (lockedFieldKeys?.has(f.fieldKey)) return false;
    if (mode === "edit" && scalarFieldLocked(f, formRef.current[f.fieldKey])) return false;
    return true;
  };
  const valueCopy = useRelationValueCopy({ fields: allFields, canWrite: copyDestWritable });
  const copyRun = valueCopy.run;
  // Picker-open and copy-in-flight both block the parent's Save.
  const [pickerEditing, setPickerEditing] = useState(false);
  const relEditingRef = useRef(onRelationEditingChange);
  relEditingRef.current = onRelationEditingChange;
  const reportedBusy = useRef(false);
  useEffect(() => {
    const busy = pickerEditing || valueCopy.copying;
    if (busy === reportedBusy.current) return;
    reportedBusy.current = busy;
    relEditingRef.current?.(busy);
  }, [pickerEditing, valueCopy.copying]);

  // Universal numbering: auto_number fields are DB-assigned (read-only in create
  // and edit). ERP VAT source: a blank value on create is omitted so the DB copies
  // the current global rate at INSERT; the client never snapshots it.
  const { data: appSettingsForVat } = useGetSettings();
  const erpVatRate = appSettingsForVat?.defaultVatRate;
  const { lang: policyLang } = useLang();
  const policyText = numberingStrings(policyLang);
  const renderField = (field: Field, opts: { label?: string; suppressQuickCreate?: boolean; pickerTrigger?: React.ReactNode } = {}) => {
    const rawAccess = fieldAccess(field, entityId, pageId);
    const access = rawAccess === "edit" && (viewOnly || roleDisplayView(field)) ? "view" : rawAccess;
    const relVal = relByField.get(field.fieldKey);
    const callerLocked = lockedFieldKeys?.has(field.fieldKey) === true;
    const isAutoNumber = isAutoNumberField(field);
    const isVatDefault = mode === "create" && usesErpVat(field);
    const relLocked =
      (mode === "edit" && relationFieldLocked(field, relVal?.linkedRecordId ?? relVal?.linkedRecordIds?.[0])) ||
      (callerLocked && field.fieldType === "relation");
    // A lookup is always read-only (it projects a linked record's value); a
    // lockAfterCreate scalar becomes read-only in edit mode once it has a value.
    const readOnly =
      access === "view" ||
      field.fieldType === "lookup" ||
      (callerLocked && field.fieldType !== "relation") ||
      (mode === "edit" && scalarFieldLocked(field, form[field.fieldKey])) ||
      isAutoNumber;
    const dep = depInfo(field);
    return (
      <div key={field.id} className="min-w-0 space-y-1.5" data-testid={`form-field-${field.fieldKey}`}>
        {isFilesField(field) ? null : (
        <Label style={cardLayout?.style === "custom" ? { color: cardLayout.customStyle.textColor } : undefined}>
          {opts.label || ml(field.nameJson)}
          {field.isRequired && <span className="text-red-500 ml-0.5">*</span>}
          {(readOnly || relLocked) && !(field.fieldType === "lookup" && access !== "view" && !viewOnly && field.relationConfigJson?.writeThrough) && (
            <span className="ml-1.5 text-xs font-normal text-slate-400">
              {t("records.readOnly", "(только чтение)")}
            </span>
          )}
        </Label>
        )}
        {mode === "edit" && recordId && !callerLocked && access === "edit" && !isAutoNumber && field.relationConfigJson?.selectionMode !== "multiple" && (relLocked || scalarFieldLocked(field,form[field.fieldKey])) ? (
          <FieldRequestTrigger field={field} recordId={recordId}>{roBox(field.fieldType === "relation" ? relDisplayFor(field) : renderCellValue(field,form[field.fieldKey],t,userNames,undefined,ml))}</FieldRequestTrigger>
        ) : field.fieldType === "relation" && field.relationConfigJson?.selectionMode === "multiple" ? (
          <MultipleRelationPicker entityId={entityId} fieldKey={field.fieldKey}
            trigger={opts.pickerTrigger}
            showStatus={field.relationConfigJson?.showStatus} allowCreate={field.relationConfigJson?.allowCreate}
            countSuffixJson={field.relationConfigJson?.countSuffixJson}
            recordId={mode === "edit" ? recordId ?? undefined : undefined} expectedVersion={expectedVersion}
            value={form[field.fieldKey]} ids={relVal?.linkedRecordIds} members={relVal?.members}
            disabled={access !== "edit" || relLocked || (mode === "edit" && !relVal?.editable)} dependent={dep.dependent} parentValue={dep.parentValue}
            renderQuickCreate={field.relationConfigJson?.relatedPageId || opts.suppressQuickCreate ? undefined : props => <QuickCreateRelatedRecordDialog {...props} pageId={pageId}
              lockedFieldKey={dep.relatedFilterFieldKey} lockedValue={dep.parentValue} labelFieldKey={field.relationConfigJson?.relatedFieldKey} />}
            onChange={value => setForm(prev => clearDependentDescendants({ ...prev, [field.fieldKey]: value }, field.fieldKey, allFields))}
            onChanged={handleRelationChanged} onEditingChange={open => setPickerEditing(open)} />
        ) : field.fieldType === "relation" ? (
          access === "edit" && !relLocked ? (
            mode === "edit" && recordId != null ? (
              <EntityRelationLinkPicker
                entityId={entityId}
                fieldKey={field.fieldKey}
                recordId={recordId}
                expectedVersion={expectedVersion}
                currentLinkedId={relVal?.linkedRecordId ?? null}
                display={relDisplayFor(field)}
                onChanged={handleRelationChanged}
                onEditingChange={(open) => setPickerEditing(open)}
                interceptChoose={valueCopy.hasTargets(field.fieldKey) ? async (linkedId, link) => {
                  // Saved record: the link is written only after the source was
                  // read and any overwrite confirmed; copied values become an
                  // unsaved draft persisted by Save (expectedVersion follows the link).
                  return copyRun({
                    relationFieldKey: field.fieldKey,
                    linkedId,
                    getCurrent: () => formRef.current,
                    commit: async (updates) => {
                      if (linkedId == null || Object.keys(updates).length === 0) { await link(); return; }
                      // Saved record: copied values + relation replacement in ONE
                      // CAS-guarded update (no separate link write).
                      const saved = await updateRecord(recordId, {
                        valuesJson: copiedValuesToStored(allFields, updates),
                        relationSelections: [{ fieldKey: field.fieldKey, linkedRecordIds: [linkedId] }],
                        expectedVersion,
                        ...(pageId != null ? { pageId } : {}),
                      });
                      setForm((prev) => ({ ...prev, ...updates }));
                      setPickerEditing(false);
                      handleRelationChanged(saved.version);
                    },
                  });
                } : undefined}
                dependent={dep.dependent}
                parentValue={dep.parentValue}
                relatedFilterFieldKey={dep.relatedFilterFieldKey}
                pageId={pageId}
                pageSource={!!field.relationConfigJson?.relatedPageId}
              />
            ) : (
              <RelationCreatePicker
                entityId={entityId}
                fieldKey={field.fieldKey}
                pageId={pageId}
                value={typeof form[field.fieldKey] === "number" ? (form[field.fieldKey] as number) : null}
                onChange={(id) =>
                  void copyRun({
                    relationFieldKey: field.fieldKey,
                    linkedId: id,
                    getCurrent: () => formRef.current,
                    commit: (updates) =>
                      setForm((prev) =>
                        clearDependentDescendants({ ...prev, ...updates, [field.fieldKey]: id ?? "" }, field.fieldKey, allFields),
                      ),
                  })
                }
                dependent={dep.dependent}
                parentValue={dep.parentValue}
                relatedFilterFieldKey={dep.relatedFilterFieldKey}
                pageSource={!!field.relationConfigJson?.relatedPageId}
              />
            )
          ) : mode === "create" && callerLocked ? (
            // Caller-locked relation in a create flow: the link doesn't exist
            // yet (committed atomically on create), so preview the prefilled target record's
            // display field (not its raw #id).
            roBox(
              typeof form[field.fieldKey] === "number" ? (
                (() => {
                  const meta = relColMetaMap.get(field.fieldKey);
                  const fallbackField = {
                    ...field,
                    fieldType: (meta?.relatedFieldType ?? "text") as Field["fieldType"],
                    optionsJson: meta?.optionsJson ?? [],
                  } as unknown as Field;
                  return (
                    <LookupCreatePreview
                      linkedRecordId={form[field.fieldKey] as number}
                      relatedFieldKey={field.relationConfigJson?.relatedFieldKey ?? ""}
                      fallbackField={fallbackField}
                      userNames={userNames}
                    />
                  );
                })()
              ) : (
                <span className="text-slate-300">—</span>
              ),
            )
          ) : (
            roBox(relDisplayFor(field))
          )
        ) : field.fieldType === "lookup" ? (
          mode === "edit" ? (
            lookupEditNode(field)
          ) : lookupLinkedId(field) != null ? (
            (() => {
              const meta = relColMetaMap.get(field.fieldKey);
              const fallbackField = {
                ...field,
                fieldType: (meta?.relatedFieldType ?? "text") as Field["fieldType"],
                optionsJson: meta?.optionsJson ?? [],
              } as unknown as Field;
              const preview = roBox(
                <LookupCreatePreview
                  linkedRecordId={lookupLinkedId(field) as number}
                  relatedFieldKey={field.relationConfigJson?.relatedFieldKey ?? ""}
                  fallbackField={fallbackField}
                  userNames={userNames}
                />,
              );
              if (!field.relationConfigJson?.writeThrough || viewOnly) return preview;
              return (
                <LinkedFilesLookupEditor
                  linkedRecordId={lookupLinkedId(field) as number}
                  relatedFieldKey={field.relationConfigJson?.relatedFieldKey ?? ""}
                  disabled={false}
                  fallback={preview}
                />
              );
            })()
          ) : (
            roBox(<span className="text-slate-300">—</span>)
          )
        ) : field.fieldType === "user" && readOnly ? (
          // A disabled UserCombobox may fall back to the raw numeric id when
          // its option list is still loading. Read-only user fields are
          // presentation-only, so render them through the same id→name map
          // used by table cells instead of showing an implementation id.
          roBox(renderCellValue(field, form[field.fieldKey], t, userNames, undefined, ml))
        ) : field.fieldType === "created_at" || field.fieldType === "activity" ? (
          // Системная дата создания записи — read-only. On edit it shows the
          // server-injected timestamp; on create the value doesn't exist yet.
          roBox(
            form[field.fieldKey] ? (
              renderCellValue(field, form[field.fieldKey], t, userNames, undefined, ml)
            ) : (
              <span className="text-slate-300">—</span>
            ),
          )
        ) : field.fieldType === "function" ? (
          // Read-only live-computed formula preview from the current form
          // values — updates as the user types, not only after saving.
          roBox(
            (() => {
              const computed = formatFormulaResult(
                // Resolve the field through the shared scope: protected linked
                // sources have an authoritative server value, not browser inputs.
                `{${field.fieldKey}}`,
                formFormulaScope,
                field.formulaConfigJson?.decimals,
                formulaOptions,
              );
              return computed.error ? (
                <span className="text-red-400">#ОШИБКА</span>
              ) : computed.text === "" ? (
                <span className="text-slate-300">—</span>
              ) : directFormFormulaTypes.get(field.fieldKey) === "user" ? (
                String(directFormulaDisplayValue(computed.text, "user", userNames))
              ) : computed.bool !== undefined ? (
                computed.bool ? "Да" : "Нет"
              ) : computed.numeric ? (
                <AffixedNumericValue config={field.formulaConfigJson}>{computed.text}</AffixedNumericValue>
              ) : (
                computed.text
              );
            })(),
          )
        ) : (
          <FieldInput
            field={field}
            value={form[field.fieldKey]}
            onChange={(v) =>
              setForm((prev) =>
                clearDependentDescendants({ ...prev, [field.fieldKey]: v }, field.fieldKey, allFields),
              )
            }
            disabled={readOnly}
            filesTitle={opts.label || ml(field.nameJson)}
            filesTitleStyle={cardLayout?.style === "custom" ? { color: cardLayout.customStyle.textColor } : undefined}
            userOptions={userOptions}
            allFields={allFields}
            rowValues={formWithRelationParents}
            entityId={entityId}
            pageId={pageId}
          />
        )}
        {isAutoNumber && mode === "create" && (
          <p className="text-xs text-slate-500" data-testid={`text-auto-number-${field.fieldKey}`}>
            {t("numbering.assignedOnSave", policyText.assignedOnSave)} <span className="font-mono">({formatAutoNumber(readNumberingConfig(field))})</span>. {t("numbering.readOnlyHint", policyText.readOnlyHint)}
          </p>
        )}
        {isVatDefault && valueIsBlankForPolicy(form[field.fieldKey]) && (
          <p className="text-xs text-slate-500" data-testid={`text-vat-default-${field.fieldKey}`}>
            {t("numbering.vatHint", policyText.vatHint)}{erpVatRate != null ? `: ${erpVatRate}%` : ""}
          </p>
        )}
        {ml(field.descriptionJson) && (
          <p className="text-xs text-slate-400">{ml(field.descriptionJson)}</p>
        )}
      </div>
    );
  };

  // Required fields the layout does not place for this mode (e.g. a field made
  // required after publication) are appended so a create never becomes unusable.
  const placedForMode = new Set<string>();
  if (cardLayout) for (const tab of cardLayout.tabs) for (const sec of tab.sections) for (const b of sec.blocks)
    if (b.fieldKey && b.modes.includes(requestedMode)) placedForMode.add(b.fieldKey);
  const fallbackRequired = cardLayout && requestedMode === "create"
    ? formFields.filter((f: Field) => f.isRequired && !placedForMode.has(f.fieldKey)) : [];

  // Only the first activity block renders the panel; duplicates stay empty.
  let firstActivityBlockId: string | null = null;
  if (cardLayout) for (const tab of cardLayout.tabs) for (const sec of tab.sections) for (const b of sec.blocks)
    if (!firstActivityBlockId && b.kind === "activity" && b.modes.includes(requestedMode)) firstActivityBlockId = b.id;
  const renderCardBlock = (block: CardBlock): React.ReactNode => {
    if (block.kind === "activity") return block.id === firstActivityBlockId
      ? <ActivityPanel entityId={entityId} recordId={mode === "edit" ? recordId : null} pageId={pageId ?? null} variant="block" />
      : null;
    if (block.kind === "text") return <CardTextBlock block={block} />;
    if (block.kind === "divider") return <CardDividerBlock block={block} />;
    // Unbound slots and fields this viewer may not see render nothing: the
    // template can never widen field permissions.
    const field = block.fieldKey ? fieldByKey.get(block.fieldKey) : undefined;
    if (!field) return null;
    const label = ml(block.label) || undefined;
    if (block.kind === "field" || field.fieldType !== "relation") return renderField(field, { label });
    const relVal = relByField.get(field.fieldKey);
    const multiple = field.relationConfigJson?.selectionMode === "multiple";
    const sectionTitle = cardLayout?.tabs.flatMap(tab => tab.sections)
      .find(section => section.blocks.some(b => b.id === block.id))?.title;
    const duplicateSectionLabel = !!sectionTitle &&
      ml(sectionTitle).trim() === (label ?? ml(field.nameJson)).trim();
    const ids = mode === "edit"
      ? relVal?.linkedRecordIds ?? (relVal?.linkedRecordId != null ? [relVal.linkedRecordId] : [])
      : multiple ? relationDraftIds(form[field.fieldKey])
        : typeof form[field.fieldKey] === "number" ? [form[field.fieldKey] as number] : [];
    return (
      <div className="min-w-0 space-y-2" data-testid={`card-related-${field.fieldKey}`}>
        {/* Existing record: the table below is the relation's editor (rows carry
            the back-reference), so the parent-side Add/link picker is redundant.
            Create mode keeps it: linking existing rows before the first save. */}
        {mode === "edit" || (mode === "create" && multiple && field.relationConfigJson?.allowCreate !== false) ? (duplicateSectionLabel ? null : (
          <div className="text-sm font-medium text-slate-700" data-testid={`label-related-${field.fieldKey}`}>
            {label ?? ml(field.nameJson)}
          </div>
        )) : renderField(field, {
          label,
          suppressQuickCreate: mode === "create",
          pickerTrigger: multiple ? (
            <>
              {viewOnly ? <Search className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {viewOnly
                ? t("cards.relatedShow", "Показать список")
                : mode === "create"
                  ? t("cards.relatedLinkExisting", "Выбрать существующие")
                  : t("cards.relatedAddLink", "Добавить / связать")}
              <span className="text-slate-400">({ids.length})</span>
            </>
          ) : undefined,
        })}
        <CardRelatedRecordsTable
          entityId={entityId}
          pageId={pageId}
          field={field}
          relatedEntityIdHint={relColMetaMap.get(field.fieldKey)?.relatedEntityId}
          ids={ids}
          columns={block.columns}
          refreshKey={relTick}
          renderValue={(f, v) => renderCellValue(f, v, t, userNames, undefined, ml)}
          editable={mode === "edit" && !viewOnly}
          draftOnly={mode === "create" && !viewOnly && multiple && field.relationConfigJson?.allowCreate !== false}
          parentRecordId={mode === "edit" ? recordId ?? null : null}
          onLiveRows={live => reportLiveRows(field.fieldKey, live)}
          progressRecordId={mode !== "create" ? recordId ?? null : null}
          onChanged={() => handleRelationChanged()}
          renderRelationDraftInput={({ entityId: childEntityId, field: rf, value, onChange }) => (
            <RelationCreatePicker entityId={childEntityId} fieldKey={rf.fieldKey} value={value} onChange={onChange} />
          )}
          renderRelationRowEditor={({ entityId: childEntityId, field: rf, record: child, currentLinkedId, display, onChanged, interceptChoose }) => (
            <EntityRelationLinkPicker entityId={childEntityId} fieldKey={rf.fieldKey} recordId={child.id}
              expectedVersion={child.version} currentLinkedId={currentLinkedId} display={display}
              interceptChoose={interceptChoose}
              onChanged={() => onChanged()} onEditingChange={() => {}} />
          )}
          renderLinkedFilesCell={({ field: lf, linkedRecordId, display, editable: cellWritable, onSaved }) => (
            <LinkedFilesLookupEditor key={linkedRecordId} linkedRecordId={linkedRecordId} relatedFieldKey={lf.relationConfigJson?.relatedFieldKey ?? ""}
              disabled={viewOnly || !cellWritable} fallback={display} onSaved={onSaved} compact />
          )}
        />
      </div>
    );
  };

  return (
    <>
      {valueCopy.dialog}
      {valueCopy.copying && (
        <p className="flex items-center gap-1.5 text-xs text-slate-500" role="status" data-testid="status-copying-values">
          <Loader2 className="h-3 w-3 animate-spin" />
          {t("records.copyingValues", "Подстановка значений…")}
        </p>
      )}
      {cardLayout ? (
        <>
          <CardLayoutView layout={cardLayout} initialRelatedField={initialRelatedField} mode={requestedMode} renderBlock={renderCardBlock} />
          {fallbackRequired.length > 0 && (
            <div className="space-y-4 border-t border-amber-200 pt-4" data-testid="card-fallback-required">
              <p className="text-xs text-amber-700">{t("cards.fallbackRequired", "Обязательные поля, отсутствующие в карточке:")}</p>
              {fallbackRequired.map((f: Field) => renderField(f))}
            </div>
          )}
        </>
      ) : formFields.map((field: Field) => renderField(field))}
      {/* Standard card (or a template without an activity block): append the
          panel for saved records; it renders nothing when the module is off. */}
      {mode === "edit" && recordId != null && !layoutHasActivity(cardLayout) && (
        <div className="pt-2" data-testid="card-activity-standard">
          <ActivityPanel entityId={entityId} recordId={recordId} pageId={pageId ?? null} />
        </div>
      )}
      {/* Project document hub: saved records only; renders nothing when disabled. */}
      {mode === "edit" && recordId != null && (
        <div className="pt-2" data-testid="card-project-documents">
          <ProjectDocumentsPanel recordId={recordId} />
        </div>
      )}
      {writeThroughEdit && (
        <RecordEditModal
          entityId={writeThroughEdit.entityId}
          recordId={writeThroughEdit.recordId}
          open={true}
          onOpenChange={(o) => {
            if (!o) setWriteThroughEdit(null);
          }}
          onSaved={handleRelationChanged}
        />
      )}
    </>
  );
}

function RecordEditModal({
  entityId,
  recordId,
  open,
  onOpenChange,
  onSaved,
}: {
  entityId: number;
  recordId: number;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
}) {
  const t = useT();
  const ml = useML();
  const { toast } = useToast();
  const { fieldAccess, user } = useAuth();
  // An editor needs one fresh, consistent values/version snapshot per opening.
  // Cached data followed by a background refetch must not seed a stale draft.
  const [record, setRecord] = useState<Awaited<ReturnType<typeof getRecord>>>();
  const [recordError, setRecordError] = useState<string>();
  useLayoutEffect(() => {
    setRecord(undefined);
    setRecordError(undefined);
    if (!open) return;
    const controller = new AbortController();
    void getRecord(recordId, { signal: controller.signal }).then(
      (fresh) => { if (!controller.signal.aborted) setRecord(fresh); },
      (error: unknown) => {
        if (!controller.signal.aborted) setRecordError(error instanceof Error ? error.message : String(error));
      },
    );
    return () => controller.abort();
  }, [open, entityId, recordId]);
  const recordLoading = open && !record && !recordError;
  const { data: fields = [], isLoading: fieldsLoading } = useListEntityFields(entityId);
  const { data: statuses = [] } = useListEntityStatuses(entityId);
  const { data: entities = [] } = useListEntities();
  const linkedEntity = entities.find((e: Entity) => e.id === entityId);
  const allowNoStatus = linkedEntity?.allowNoStatus ?? true;
  const statusManualEditable = canManuallyEditStatus(linkedEntity, user?.id);
  const statusColumnName = ml(linkedEntity?.statusNameJson) || t("records.status", "Статус");
  const updateMutation = useUpdateRecord();
  const [form, setForm] = useState<FormState>({});
  const [statusId, setStatusId] = useState<string>(NO_STATUS);
  const [statusDirty, setStatusDirty] = useState(false);
  const [draftVersion, setDraftVersion] = useState<number | undefined>(undefined);
  const draftVersionRef = useRef<number | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [relationEditing, setRelationEditing] = useState(false);

  // User options for `user` field selects; without them a `user` field's dropdown
  // is empty and cannot be selected. Relation/lookup values are now fetched inside
  // RecordFormBody (the shared editor body), not here.
  const { data: userOptions = [] } = useListUserOptions({ includeServiceAccounts: true });

  const visibleFields = fields.filter((f: Field) => f.isActive && fieldAccess(f, entityId) !== "hidden");

  // Cosmetic mirror of the related entity's per-role status visibility (same rule
  // as the main editor). superAdmin sees everything; the record's CURRENT status is
  // always kept so its Select renders the value it is actually set to. The server
  // PUT remains the real boundary.
  const isSuperAdmin = user?.permissions?.superAdmin === true;
  const hiddenStatusIds = new Set<number>(
    isSuperAdmin
      ? []
      : ((user?.permissions?.records?.[String(entityId)]?.hiddenStatusIds ?? []).filter(
          (n): n is number => Number.isInteger(n),
        )),
  );
  const currentStatusId = record?.statusId ?? null;
  const visibleStatuses = statuses.filter(
    (s: Status) => !hiddenStatusIds.has(s.id) || s.id === currentStatusId,
  );

  useEffect(() => {
    if (!open || !record || fieldsLoading) return;
    const values = (record.valuesJson ?? {}) as Record<string, unknown>;
    const initial: FormState = {};
    for (const f of fields) initial[f.fieldKey] = valueToForm(f, values[f.fieldKey]);
    setForm(initial);
    setStatusId(record.statusId != null ? String(record.statusId) : NO_STATUS);
    setStatusDirty(false);
    setDraftVersion(record.version);
    draftVersionRef.current = record.version;
    setRelationEditing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, record, fieldsLoading, fields.length]);

  const submit = async () => {
    if (relationEditing || !record || recordError || fieldsLoading || submitting) return;
    setSubmitting(true);
    const valuesJson = formToValues(
      visibleFields.filter((f: Field) => fieldAccess(f, entityId) === "edit"),
      form,
      true,
    );
    const statusValue = statusId === NO_STATUS ? null : Number(statusId);
    try {
      if (!record) return;
      await updateMutation.mutateAsync({
        id: recordId,
        data: {
          valuesJson,
          ...(statusManualEditable && statusDirty ? { statusId: statusValue } : {}),
          expectedVersion: draftVersionRef.current ?? draftVersion ?? record.version,
        },
      });
      await maybeRenameDriveFiles({ recordId, fields, values: valuesJson, uploaderEmail: user?.email });
      setSubmitting(false);
      toast({ title: t("records.updated", "Запись обновлена") });
      onOpenChange(false);
      onSaved();
    } catch (e) {
      setSubmitting(false);
      toast({
        variant: "destructive",
        title: (e as { status?: number })?.status === 409
          ? t("collaboration.conflict", "Данные изменились на сервере")
          : t("records.updateError", "Ошибка обновления"),
        description: e instanceof Error ? e.message : undefined,
      });
    }
  };

  const loading = recordLoading || fieldsLoading;

  return (
    <CardTemplateSnapshot open={open} entityId={entityId} mode="edit">
    {cardSnapshot => <CardDialogShell open={open} onOpenChange={onOpenChange}
        presentation={cardSnapshot.layout ? layoutPresentation(cardSnapshot.layout) : null}
        wide={layoutIsWide(cardSnapshot.layout)} testId="record-edit-modal"
        pending={cardSnapshot.status === "idle" || cardSnapshot.status === "loading"}
        header={<>
          <DialogTitle>{t("records.editLinkedTitle", "Редактировать связанную запись")}</DialogTitle>
          <DialogDescription>
            {t("records.dialogDesc", "Заполните поля записи. Обязательные поля помечены звёздочкой.")}
          </DialogDescription>
        </>}
        footer={<>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t("records.cancel", "Отмена")}
          </Button>
          <Button onClick={submit} disabled={submitting || loading || !record || !!recordError || relationEditing || cardSnapshot.status !== "ready"} className="bg-blue-600 hover:bg-blue-700">
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : t("records.save", "Сохранить")}
          </Button>
        </>}>
        {recordError ? (
          <div role="alert" className="py-8 text-sm text-red-600">{recordError}</div>
        ) : loading ? (
          <div className="py-8 text-center text-sm text-slate-400">{t("common.loading", "Загрузка...")}</div>
        ) : (
          <div className="space-y-4 py-2 min-w-0">
            <CardSnapshotGate snapshot={cardSnapshot}>{cardLayout => (
            <RecordFormBody
              cardLayout={cardLayout}
              entityId={entityId}
              mode="edit"
              recordId={recordId}
              expectedVersion={draftVersion ?? record?.version}
              allFields={fields}
              formFields={visibleFields}
              form={form}
              setForm={setForm}
              userOptions={userOptions}
              onRelationChanged={(version) => {
                if (version != null) {
                  draftVersionRef.current = version;
                  setDraftVersion(version);
                }
              }}
              onRelationEditingChange={setRelationEditing}
            />
            )}</CardSnapshotGate>
            {statuses.length > 0 && (
              <div className="space-y-1.5">
                <Label>{statusColumnName}</Label>
                {statusManualEditable ? <Select
                  value={statusId}
                  onValueChange={(next) => {
                    setStatusId(next);
                    setStatusDirty(true);
                  }}
                >
                  <SelectTrigger className="min-h-9 h-auto whitespace-normal [&>span]:line-clamp-none [&>span]:whitespace-normal">
                    <SelectValue placeholder={t("records.noStatus", "Без статуса")} />
                  </SelectTrigger>
                  <SelectContent>
                    {(allowNoStatus || statusId === NO_STATUS) && (
                      <SelectItem value={NO_STATUS}>{t("records.noStatus", "Без статуса")}</SelectItem>
                    )}
                    {visibleStatuses.map((s: Status) => (
                      <SelectItem key={s.id} value={String(s.id)}><CompactStatus name={ml(s.nameJson)} nameJson={s.nameJson} displayTags={s.displayTags} ml={ml} /></SelectItem>
                    ))}
                  </SelectContent>
                </Select> : (
                  <div data-testid="text-linked-status-readonly" className="min-h-9 rounded-md border bg-slate-50 px-3 py-2 text-sm text-slate-600">
                    {statusId === NO_STATUS
                      ? t("records.noStatus", "Без статуса")
                      : (() => { const s = statuses.find((status: Status) => status.id === Number(statusId)); return s && <CompactStatus name={ml(s.nameJson)} nameJson={s.nameJson} displayTags={s.displayTags} ml={ml} />; })()}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </CardDialogShell>}
    </CardTemplateSnapshot>
  );
}

/**
 * Quick-create modal: create a record in the RELATED entity from inside the
 * relation picker, then link it to the base record. For a dependent (cascading)
 * relation field the dependency filter field is prefilled and locked to the
 * parent's value so the new record satisfies the filter:
 *  - scalar filter field → the value is written into valuesJson at create time;
 *  - relation filter field → after create, the link is set on the new record.
 * Only valuesJson-backed field types are offered in the form; pure relation
 * fields on the related entity cannot be filled here (the dependency filter
 * relation field is the exception, set via the link path above).
 */
function QuickCreateRelatedRecordDialog({
  open,
  onOpenChange,
  relatedEntityId,
  pageId,
  lockedFieldKey,
  lockedValue,
  labelFieldKey,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  relatedEntityId: number;
  pageId?: number;
  lockedFieldKey?: string | null;
  lockedValue?: string | null;
  /** The related entity field used as the display label, so the caller can show
   * the new record's name instead of its id right after a quick-create. */
  labelFieldKey?: string | null;
  onCreated: (newId: number, label: string | null) => void;
}) {
  const t = useT();
  const ml = useML();
  const { toast } = useToast();
  const { data: relFieldsRaw = [], isLoading: fieldsLoading } = useListEntityFields(relatedEntityId);
  const { data: relStatuses = [] } = useListEntityStatuses(relatedEntityId);
  const { data: entities = [] } = useListEntities();
  const relatedEntity = entities.find((e: Entity) => e.id === relatedEntityId);
  const allowNoStatus = relatedEntity?.allowNoStatus ?? true;
  const { data: userOptions = [] } = useListUserOptions({ includeServiceAccounts: true });
  const createMutation = useCreateEntityRecord();
  const [form, setForm] = useState<FormState>({});
  const [statusId, setStatusId] = useState<string>(NO_STATUS);
  const [statusDirty, setStatusDirty] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Is the locked dependency filter field a relation field on the related entity?
  // If so it cannot live in valuesJson; include it in atomic relationSelections.
  const relFields = useMemo(
    () => [...relFieldsRaw].filter((f: Field) => f.isActive).sort((a: Field, b: Field) => a.sortOrder - b.sortOrder),
    [relFieldsRaw],
  );
  const lockedField = lockedFieldKey ? relFields.find((f: Field) => f.fieldKey === lockedFieldKey) : undefined;
  const lockedIsRelation = lockedField?.fieldType === "relation";
  const [lockedFieldKeys, setLockedFieldKeys] = useState<Set<string>>(new Set());
  const [quickRelationBusy, setQuickRelationBusy] = useState(false);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState("");
  // The caller's page may belong to the PARENT entity. Use the same related
  // context for card resolution, creation and file operations, never the
  // parent's page when writing a different entity.
  const relatedPageId = pageId != null && relatedEntity?.pageId === pageId ? pageId : undefined;

  // The form's field set is computed EXACTLY like the main record form's
  // visibleFormFields (isActive + sortOrder above, field perms + per-role
  // display-only hide here) — the rendering itself is the shared RecordFormBody,
  // so the quick dialog can no longer drift from the entity-page form.
  const { fieldAccess: quickFieldAccess, user: quickUser } = useAuth();
  const statusManualEditable = canManuallyEditStatus(relatedEntity, quickUser?.id);
  const statusColumnName = ml(relatedEntity?.statusNameJson) || t("records.status", "Статус");
  const quickRoleIds: number[] =
    quickUser?.roleIds && quickUser.roleIds.length > 0
      ? quickUser.roleIds
      : quickUser?.roleId != null
        ? [quickUser.roleId]
        : [];
  const formFields = relFields.filter(
    (f: Field) =>
      quickFieldAccess(f, relatedEntityId) !== "hidden" &&
      (quickRoleIds.length === 0 ||
        quickRoleIds.some((rid) => f.permissionsJson?.[String(rid)] !== "hidden")),
  );

  // Cosmetic mirror of the related entity's per-role status visibility, same as
  // the main create form: hidden-picker statuses are not offered; if the default
  // status is hidden, the create payload omits statusId so the server assigns it.
  const isSuperAdmin = quickUser?.permissions?.superAdmin === true;
  const hiddenStatusIds = new Set<number>(
    isSuperAdmin
      ? []
      : ((quickUser?.permissions?.records?.[String(relatedEntityId)]?.hiddenStatusIds ?? []).filter(
          (n): n is number => Number.isInteger(n),
        )),
  );
  const selectableStatuses = relStatuses.filter((s: Status) => !hiddenStatusIds.has(s.id));
  const { data: quickSettings } = useGetSettings();
  const defaultStatusObj = relStatuses.find((s: Status) => s.isDefault);
  const defaultStatusHidden = defaultStatusObj != null && hiddenStatusIds.has(defaultStatusObj.id);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // Same seeding as the main form's openCreate (incl. defaultToToday), plus the
    // locked dependency-filter prefill. A locked RELATION field keeps its linked
    // record id in the form so dependent children can resolve their parent; the
    // link itself is committed with create (relations never live in valuesJson).
    const initial: FormState = {};
    for (const f of relFields) initial[f.fieldKey] = initialForField(f, quickSettings?.timeZone ?? DEFAULT_FORMULA_TIME_ZONE);
    if (lockedFieldKey && lockedField && lockedValue != null) {
      initial[lockedFieldKey] = lockedIsRelation
        ? Number.isFinite(Number(lockedValue))
          ? Number(lockedValue)
          : ""
        : valueToForm(lockedField, lockedValue);
    }
    setForm(initial);
    setLockedFieldKeys(new Set(lockedFieldKey ? [lockedFieldKey] : []));
    setContextError("");
    setContextLoading(true);
    void (async () => {
      const locked = new Set<string>(lockedFieldKey ? [lockedFieldKey] : []);
      let child = lockedField;
      // Follow authored dependency mappings, never entity names or field labels.
      while (child?.dependencyConfigJson?.dependsOnFieldKey) {
        const parentKey = child.dependencyConfigJson.dependsOnFieldKey;
        const sourceKey = child.dependencyConfigJson.relatedFilterFieldKey;
        if (locked.has(parentKey)) throw new Error("Циклическая зависимость полей");
        const parent = relFields.find(f => f.fieldKey === parentKey);
        const childValue = initial[child.fieldKey];
        if (!parent || !sourceKey || child.fieldType !== "relation" || !Number(childValue)) {
          throw new Error("Не удалось определить родительские поля связанной записи");
        }
        const source = await getRecord(Number(childValue));
        const relations = await getEntityRelatedValues(source.entityId, { recordIds: [source.id] });
        const related = relations.values.find(v => v.fieldKey === sourceKey);
        const value = parent.fieldType === "relation"
          ? related?.linkedRecordId
          : (source.valuesJson as Record<string, unknown>)[sourceKey] ?? related?.value;
        if (value == null || value === "") throw new Error("Родительская запись недоступна или не заполнена");
        initial[parentKey] = parent.fieldType === "relation" ? Number(value) : valueToForm(parent, value);
        locked.add(parentKey);
        child = parent;
      }
      if (!cancelled) { setForm(initial); setLockedFieldKeys(locked); }
    })().catch(e => { if (!cancelled) setContextError(extractError(e) || "Не удалось загрузить зависимости"); })
      .finally(() => { if (!cancelled) setContextLoading(false); });
    const def = relStatuses.find((s: Status) => s.isDefault);
    setStatusId(def && !hiddenStatusIds.has(def.id) ? String(def.id) : NO_STATUS);
    setStatusDirty(false);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, relatedEntityId, relFieldsRaw.length, relStatuses.length, lockedFieldKey, lockedValue]);

  const submit = async () => {
    if (contextLoading || contextError || quickRelationBusy) return;
    setSubmitting(true);
    // Step 1 — create. A failure here means nothing was written.
    let newId: number;
    try {
      const valuesJson = formToValues(formFields, form);
      const statusValue = statusId === NO_STATUS ? null : Number(statusId);
      // When the default status is hidden from this role's picker, omit statusId
      // entirely so the server assigns the (hidden) default itself.
      const statusPart =
        !statusManualEditable || !statusDirty || (statusValue === null && defaultStatusHidden)
          ? {}
          : { statusId: statusValue };
      const created = await createMutation.mutateAsync({
        entityId: relatedEntityId,
        data: { valuesJson, ...statusPart, ...(relatedPageId != null ? { pageId: relatedPageId } : {}),
          relationSelections: draftRelationSelections(formFields.filter(f => quickFieldAccess(f, relatedEntityId) === "edit" || lockedFieldKeys.has(f.fieldKey)), form) },
      });
      newId = created.id;
      await maybeRenameDriveFiles({ recordId: newId, fields: formFields, values: valuesJson, uploaderEmail: quickUser?.email, pageId: relatedPageId });
    } catch (e) {
      setSubmitting(false);
      // A 409 here means the typed value duplicates an existing record's unique
      // (isKey) field. Guide the user to pick the existing record from the list
      // instead of surfacing the raw "HTTP 409 …" technical message.
      if ((e as { status?: number }).status === 409) {
        toast({
          variant: "destructive",
          title: t("records.relatedDuplicateTitle", "Такая запись уже существует"),
          description: t(
            "records.relatedDuplicateDesc",
            "Запись с таким значением уже есть. Закройте это окно и выберите её из списка, а не создавайте новую.",
          ),
        });
        return;
      }
      toast({
        variant: "destructive",
        title: t("records.relatedCreateFailed", "Не удалось создать запись"),
        description: extractError(e),
      });
      return;
    }
    // All relation selections, including the locked parent, were committed atomically.
    setSubmitting(false);
    // Derive the new record's display label from the label field the caller named,
    // so the picker can show the name immediately (the record is not yet in the
    // candidate list). Falls back to null → the caller renders `#id`.
    const labelRaw = labelFieldKey ? form[labelFieldKey] : undefined;
    const label = labelRaw == null || labelRaw === "" ? null : String(labelRaw);
    onCreated(newId, label);
  };

  return (
    <CardTemplateSnapshot open={open} entityId={relatedEntityId} mode="create"
      pageId={relatedPageId}>
    {cardSnapshot => <CardDialogShell open={open} onOpenChange={onOpenChange}
        presentation={cardSnapshot.layout ? layoutPresentation(cardSnapshot.layout) : null}
        wide={layoutIsWide(cardSnapshot.layout)} testId="quick-create-related-dialog"
        pending={cardSnapshot.status === "idle" || cardSnapshot.status === "loading"}
        header={<>
          <DialogTitle>{t("records.relatedCreateTitle", "Новая связанная запись")}</DialogTitle>
          <DialogDescription>
            {t("records.dialogDesc", "Заполните поля записи. Обязательные поля помечены звёздочкой.")}
          </DialogDescription>
        </>}
        footer={<>
          <Button data-testid="quick-create-related-cancel" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t("common.cancel", "Отмена")}
          </Button>
          {contextError && <p role="alert" className="text-sm text-red-600">{contextError}</p>}
          <Button onClick={submit} disabled={submitting || quickRelationBusy || fieldsLoading || contextLoading || !!contextError || cardSnapshot.status !== "ready"}>
            {t("common.create", "Создать")}
          </Button>
        </>}>
        {fieldsLoading || contextLoading ? (
          <div className="py-8 text-center text-sm text-slate-400">{t("common.loading", "Загрузка...")}</div>
        ) : (
          <div className="space-y-4 py-2 min-w-0">
            {formFields.length === 0 && (
              <p className="text-sm text-slate-400">{t("records.relatedCreateNoFields", "Нет полей для заполнения")}</p>
            )}
            <CardSnapshotGate snapshot={cardSnapshot}>{cardLayout => (
            <RecordFormBody
              cardLayout={cardLayout}
              entityId={relatedEntityId}
              mode="create"
              recordId={null}
              allFields={relFields}
              formFields={formFields}
              form={form}
              setForm={setForm}
              userOptions={userOptions}
              lockedFieldKeys={lockedFieldKeys}
              onRelationEditingChange={setQuickRelationBusy}
            />
            )}</CardSnapshotGate>
            {relStatuses.length > 0 && (
              <div className="space-y-1.5">
                <Label>{statusColumnName}</Label>
                {statusManualEditable ? <Select
                  value={statusId}
                  onValueChange={(next) => {
                    setStatusId(next);
                    setStatusDirty(true);
                  }}
                >
                  <SelectTrigger className="min-h-9 h-auto whitespace-normal [&>span]:line-clamp-none [&>span]:whitespace-normal">
                    <SelectValue placeholder={t("records.noStatus", "Без статуса")} />
                  </SelectTrigger>
                  <SelectContent>
                    {(allowNoStatus || statusId === NO_STATUS) && (
                      <SelectItem value={NO_STATUS}>{t("records.noStatus", "Без статуса")}</SelectItem>
                    )}
                    {selectableStatuses.map((s: Status) => (
                      <SelectItem key={s.id} value={String(s.id)}><CompactStatus name={ml(s.nameJson)} nameJson={s.nameJson} displayTags={s.displayTags} ml={ml} /></SelectItem>
                    ))}
                  </SelectContent>
                </Select> : (
                  <div data-testid="text-quick-status-readonly" className="min-h-9 rounded-md border bg-slate-50 px-3 py-2 text-sm text-slate-600">
                    {statusId === NO_STATUS
                      ? t("records.noStatus", "Без статуса")
                      : (() => { const s = relStatuses.find((status: Status) => status.id === Number(statusId)); return s && <CompactStatus name={ml(s.nameJson)} nameJson={s.nameJson} displayTags={s.displayTags} ml={ml} />; })()}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
    </CardDialogShell>}
    </CardTemplateSnapshot>
  );
}

/** Searchable single-select for `user`-type field values (Command + Popover).
 * When `allowCreate` is set (the field opted in via `userConfigJson.allowCreate`)
 * the dropdown gains an "add new user" action that opens a create-user dialog
 * restricted to `allowedRoleIds`; the new user is selected on success. */
/**
 * Walk a dependent field's parent chain (closest parent first), cycle-guarded.
 * Mirrors the server's `dependencyAncestorKeys` so the option list / rename /
 * dedupe scope is computed identically on both sides.
 */
function dependencyChainKeys(field: Field, allFields: Field[]): string[] {
  const byKey = new Map(allFields.map((f) => [f.fieldKey, f] as const));
  const out: string[] = [];
  const seen = new Set<string>([field.fieldKey]);
  let cur = field.dependencyConfigJson?.dependsOnFieldKey;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    out.push(cur);
    cur = byKey.get(cur)?.dependencyConfigJson?.dependsOnFieldKey;
  }
  return out;
}

/** True if `field` is a dependent (cascading) text field. */
function isDependentField(field: Field): boolean {
  return field.fieldType === "text" && !!field.dependencyConfigJson?.dependsOnFieldKey;
}

/**
 * Clear the values of every field whose dependency chain leads back to
 * `changedKey`, so changing a parent invalidates its (now mismatched) children.
 */
function clearDependentDescendants<T extends Record<string, unknown>>(
  values: T,
  changedKey: string,
  allFields: Field[],
): T {
  let next = values;
  for (const f of allFields) {
    if (!isDependentField(f) && !(f.fieldType === "relation" && f.dependencyConfigJson?.dependsOnFieldKey)) continue;
    if (dependencyChainKeys(f, allFields).includes(changedKey) && f.fieldKey in next && next[f.fieldKey] !== "") {
      if (next === values) next = { ...values };
      (next as Record<string, unknown>)[f.fieldKey] = "";
    }
  }
  return next;
}

/**
 * Picker for a dependent ("cascading") text field. Disabled until the immediate
 * parent has a value; otherwise lists the distinct existing values of this field
 * scoped to the row's parent-chain values, with inline "add new" (client-side
 * dedupe) and per-option rename (scoped merge via the rename endpoint).
 */
function DependentFieldCombobox({
  field,
  allFields,
  rowValues,
  entityId,
  pageId,
  value,
  onChange,
  disabled = false,
  autoOpen = false,
  onClose,
  triggerClassName,
}: {
  field: Field;
  allFields: Field[];
  rowValues: Record<string, unknown>;
  entityId: number;
  pageId?: number;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  autoOpen?: boolean;
  onClose?: (committed: boolean) => void;
  triggerClassName?: string;
}) {
  const textDirection = useContext(DataDirectionContext);
  const t = useT();
  const ml = useML();
  const { toast } = useToast();
  const [open, setOpen] = useState(autoOpen);
  const [options, setOptions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const committedRef = useRef(false);

  const depValues = useGetFieldDependentValues();
  const renameMutation = useRenameFieldValue();

  const parentChain = useMemo(() => dependencyChainKeys(field, allFields), [field, allFields]);
  const parentValues = parentChain
    .map((key) => ({ field: key, value: rowValues[key] == null ? "" : String(rowValues[key]) }))
    .filter((p) => p.value !== "");
  const immediateParentKey = field.dependencyConfigJson?.dependsOnFieldKey ?? "";
  const parentSet = parentValues.some((p) => p.field === immediateParentKey);
  const parentKey = JSON.stringify(parentValues);

  const loadOptions = useCallback(async () => {
    if (!parentSet) {
      setOptions([]);
      return;
    }
    setLoading(true);
    try {
      const res = await depValues.mutateAsync({ entityId, fieldId: field.id, data: { pageId, parentValues } });
      setOptions(res.values);
    } catch {
      setOptions([]);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentSet, parentKey, entityId, field.id, pageId]);

  useEffect(() => {
    if (open && parentSet) void loadOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, parentSet, parentKey]);

  const norm = (s: string) => s.trim().toLowerCase();

  const commitValue = (v: string) => {
    committedRef.current = true;
    onChange(v);
    setOpen(false);
  };

  const handleAdd = (raw: string) => {
    const v = raw.trim();
    if (!v) return;
    if (options.some((o) => o === v)) {
      commitValue(v);
      return;
    }
    if (options.some((o) => norm(o) === norm(v))) {
      toast({
        title: t("records.depDuplicate", "Такое значение уже существует в другом написании"),
        variant: "destructive",
      });
      return;
    }
    commitValue(v);
  };

  const handleRename = async (oldValue: string) => {
    const nv = renameText.trim();
    if (!nv || nv === oldValue) {
      setRenaming(null);
      return;
    }
    const collides = options.some((o) => o !== oldValue && norm(o) === norm(nv));
    if (
      collides &&
      !window.confirm(
        t("records.depMergeConfirm", "Значение с таким названием уже существует. Объединить записи?"),
      )
    ) {
      return;
    }
    try {
      await renameMutation.mutateAsync({
        entityId,
        fieldId: field.id,
        data: { pageId, parentValues, oldValue, newValue: nv },
      });
      toast({ title: t("records.depRenamed", "Значение переименовано") });
      setRenaming(null);
      if (value === oldValue) onChange(nv);
      await loadOptions();
    } catch (err) {
      toast({
        title: t("records.depRenameError", "Ошибка переименования"),
        description: extractError(err),
        variant: "destructive",
      });
    }
  };

  if (!parentSet) {
    const parentName = ml(allFields.find((f) => f.fieldKey === immediateParentKey)?.nameJson);
    const placeholderMsg = parentName
      ? `${t("records.depSelectPrefix", "Выберите")} ${parentName}`
      : t("records.depParentRequired", "Сначала выберите родительское поле");
    return (
      <Button
        type="button"
        variant="outline"
        aria-disabled="true"
        title={placeholderMsg}
        className={cn(
          "w-full cursor-not-allowed justify-between font-normal text-slate-400",
          triggerClassName,
        )}
      >
        <span className="truncate">{placeholderMsg}</span>
      </Button>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setSearch("");
          onClose?.(committedRef.current);
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          disabled={disabled}
          className={cn("w-full justify-between font-normal", triggerClassName)}
        >
          <span className={cn("truncate", !value && "text-slate-400")}>
            {value || t("records.depSelect", "Выберите или добавьте")}
          </span>
          <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent dir={textDirection} style={{ textAlign: "start" }} align="start" className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0">
        <Command>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={t("records.depSearch", "Поиск...")}
          />
          <CommandList>
            <CommandEmpty>
              {loading ? t("records.loading", "Загрузка...") : t("records.depEmpty", "Нет значений")}
            </CommandEmpty>
            <CommandGroup>
              {options.map((o) =>
                renaming === o ? (
                  <div key={o} className="flex items-center gap-1 px-2 py-1">
                    <Input
                      autoFocus
                      value={renameText}
                      onChange={(e) => setRenameText(e.target.value)}
                      className="h-7 text-sm"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleRename(o);
                        } else if (e.key === "Escape") {
                          setRenaming(null);
                        }
                      }}
                    />
                    <Button
                      size="icon"
                      className="h-7 w-7 bg-blue-600 hover:bg-blue-700"
                      onClick={() => void handleRename(o)}
                      disabled={renameMutation.isPending}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setRenaming(null)}>
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : (
                  <CommandItem key={o} value={o} onSelect={() => commitValue(o)}>
                    <Check className={cn("mr-2 h-4 w-4", value === o ? "opacity-100" : "opacity-0")} />
                    <span className="flex-1 truncate">{o}</span>
                    <button
                      type="button"
                      className="ml-2 opacity-50 hover:opacity-100"
                      title={t("records.depRename", "Переименовать")}
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenaming(o);
                        setRenameText(o);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </CommandItem>
                ),
              )}
            </CommandGroup>
          </CommandList>
          {search.trim() !== "" && !options.some((o) => norm(o) === norm(search)) && (
            <div className="border-t border-slate-100 p-1">
              <Button
                type="button"
                variant="ghost"
                className="h-8 w-full justify-start gap-2 px-2 text-sm font-normal"
                onClick={() => handleAdd(search)}
              >
                <Plus className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                <span className="truncate">
                  {t("records.depAddNew", "Добавить значение")}: «{search.trim()}»
                </span>
              </Button>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function UserCombobox({
  options,
  value,
  onChange,
  placeholder,
  triggerClassName,
  autoOpen = false,
  onClose,
  disabled = false,
  allowCreate = false,
  allowedRoleIds,
  fieldId,
}: {
  options: UserOption[];
  value: number | null;
  onChange: (id: number) => void;
  placeholder: string;
  triggerClassName?: string;
  autoOpen?: boolean;
  onClose?: (committed: boolean) => void;
  disabled?: boolean;
  allowCreate?: boolean;
  allowedRoleIds?: number[];
  fieldId?: number;
}) {
  const textDirection = useContext(DataDirectionContext);
  const t = useT();
  const [open, setOpen] = useState(autoOpen);
  const [createOpen, setCreateOpen] = useState(false);
  const committedRef = useRef(false);
  const creatingRef = useRef(false);
  const createdRef = useRef(false);
  const selected = options.find((u) => u.id === value) ?? null;

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) {
            // When the popover closes only to open the create-user dialog, defer
            // the commit/cancel decision to the dialog flow below.
            if (creatingRef.current) return;
            onClose?.(committedRef.current);
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            disabled={disabled}
            className={cn("justify-between font-normal", triggerClassName)}
          >
            <span className={cn("truncate", !selected && "text-slate-400")}>
              {selected ? selected.name : placeholder}
            </span>
            <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent dir={textDirection} style={{ textAlign: "start" }} align="start" className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0">
          <Command>
            <CommandInput placeholder={t("records.userSearch", "Поиск пользователя...")} />
            <CommandList>
              <CommandEmpty>{t("records.userNotFound", "Пользователи не найдены")}</CommandEmpty>
              <CommandGroup>
                {options.filter(u => !u.isServiceAccount).map((u) => (
                  <CommandItem
                    key={u.id}
                    value={`${u.name} #${u.id}`}
                    onSelect={() => {
                      committedRef.current = true;
                      onChange(u.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={cn("mr-2 h-4 w-4", value === u.id ? "opacity-100" : "opacity-0")} />
                    <span className="truncate">{u.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
            {allowCreate && (
              // Fixed footer (outside the scrollable CommandList) so "Add user"
              // stays reachable with hundreds of options AND still shows when the
              // search text matches nobody (cmdk would filter a CommandItem out).
              <div className="border-t border-slate-200 p-1">
                <button
                  type="button"
                  onClick={() => {
                    creatingRef.current = true;
                    setOpen(false);
                    setCreateOpen(true);
                  }}
                  className="flex w-full items-center rounded-sm px-2 py-1.5 text-sm text-blue-600 hover:bg-blue-50"
                >
                  <UserPlus className="mr-2 h-4 w-4" />
                  {t("records.addNewUser", "Добавить нового пользователя")}
                </button>
              </div>
            )}
          </Command>
        </PopoverContent>
      </Popover>
      {allowCreate && fieldId != null && (
        <CreateUserDialog
          open={createOpen}
          onOpenChange={(o) => {
            setCreateOpen(o);
            if (!o) {
              const created = createdRef.current;
              createdRef.current = false;
              creatingRef.current = false;
              // Dialog dismissed without creating: cancel the pending inline edit.
              if (!created) onClose?.(false);
            }
          }}
          fieldId={fieldId}
          allowedRoleIds={allowedRoleIds}
          onCreated={(u) => {
            createdRef.current = true;
            committedRef.current = true;
            onChange(u.id);
          }}
        />
      )}
    </>
  );
}

/**
 * Inline (in-cell) editor used by the Google-Sheets-style records table.
 * Text-like inputs commit on Enter/blur and cancel on Escape; select/user
 * commit on choice. Boolean is handled by the table itself (toggles in place).
 */
function InlineCellEditor({
  field,
  initial,
  userOptions,
  commitResetKey,
  onDirty,
  onCommit,
  onCancel,
  allFields,
  rowValues,
  entityId,
  pageId,
}: {
  field: Field;
  initial: CellValue;
  userOptions: UserOption[];
  commitResetKey: number;
  onDirty: () => void;
  // Returning false leaves the editor's draft armed for a later retry. This is
  // used by page-local cells when their hydration/CAS scope is not ready.
  onCommit: (raw: CellValue) => boolean | void;
  onCancel: () => void;
  allFields?: Field[];
  rowValues?: Record<string, unknown>;
  entityId?: number;
  pageId?: number;
}) {
  const textDirection = useContext(DataDirectionContext);
  const t = useT();
  const ml = useML();
  const [draft, setDraft] = useState<CellValue>(initial);
  const cancelRef = useRef(false);
  const committedRef = useRef(false);
  // Picker portals close immediately after selection. If the page-value guard
  // rejects that selection, keep the editor (and its selected draft) alive
  // rather than treating the portal close as a cancellation.
  const retryPendingRef = useRef(false);
  const [retryPending, setRetryPending] = useState(false);

  useEffect(() => {
    committedRef.current = false;
    retryPendingRef.current = false;
    setRetryPending(false);
  }, [commitResetKey]);

  useEffect(() => {
    if (draft !== initial) onDirty();
  }, [draft, initial, onDirty]);

  const commitOnce = (raw: CellValue) => {
    const attempt = attemptInlineCommit(committedRef, onCommit, raw);
    if (attempt === "rejected") {
      retryPendingRef.current = true;
      setRetryPending(true);
      setDraft(raw);
      return;
    }
    if (attempt === "already-committed") return;
    retryPendingRef.current = false;
    setRetryPending(false);
  };
  const cancelRetry = () => {
    retryPendingRef.current = false;
    setRetryPending(false);
    onCancel();
  };
  const cancelPickerOnEscape = (event: ReactKeyboardEvent) => {
    if (event.key !== "Escape") return;
    cancelRetry();
  };
  const retryPickerControls = retryPending ? (
    <div className="mt-1 flex items-center gap-1" data-testid="inline-picker-retry-controls">
      <Button type="button" size="sm" className="h-7" onClick={() => commitOnce(draft)}>
        {t("records.retry", "Повторить")}
      </Button>
      <Button type="button" size="sm" variant="ghost" className="h-7 text-slate-500" onClick={cancelRetry}>
        {t("records.cancel", "Отмена")}
      </Button>
    </div>
  ) : null;

  if (isDependentField(field) && allFields && rowValues && entityId != null) {
    return (
      <div onKeyDownCapture={cancelPickerOnEscape}>
        <DependentFieldCombobox
          field={field}
          allFields={allFields}
          rowValues={rowValues}
          entityId={entityId}
          pageId={pageId}
          value={typeof draft === "string" ? draft : draft == null ? "" : String(draft)}
          onChange={(v) => commitOnce(v)}
          triggerClassName="h-8 w-full text-sm"
          autoOpen
          onClose={(committed) => {
            if (!committed && !committedRef.current && !retryPendingRef.current) onCancel();
          }}
        />
        {retryPickerControls}
      </div>
    );
  }

  if (field.fieldType === "file") {
    return (
      <InlineFileEditor
        initial={initial}
        allowedSources={fileAllowedSources(field.fileConfigJson)}
        driveFolderId={field.fileConfigJson?.driveFolderId}
        localFolderId={field.fileConfigJson?.localFolderId}
        rowValues={rowValues}
        fieldNameTemplate={field.fileConfigJson?.nameTemplateJson as DriveNameSection[] | undefined}
        onCommit={commitOnce}
        onCancel={onCancel}
      />
    );
  }

  if (field.fieldType === "user") {
    return (
      <div onKeyDownCapture={cancelPickerOnEscape}>
        <UserCombobox
          options={filterUserOptionsByRoles(field, userOptions, draft)}
          value={draft != null && draft !== "" ? Number(draft) : null}
          onChange={(id) => commitOnce(id)}
          placeholder={t("records.selectUser", "Выберите пользователя")}
          triggerClassName="h-8 w-full text-sm"
          autoOpen
          onClose={(committed) => {
            if (!committed && !committedRef.current && !retryPendingRef.current) onCancel();
          }}
          allowCreate={field.userConfigJson?.allowCreate === true}
          allowedRoleIds={field.userConfigJson?.allowedRoleIds}
          fieldId={field.id}
        />
        {retryPickerControls}
      </div>
    );
  }

  if (field.fieldType === "select") {
    const archivedTag = t("fields.optionArchivedTag", "архив");
    const options = choosableSelectOptions(field.optionsJson, draft).map((o) => ({
      value: o.value,
      label: o.unavailable ? `${ml(o.labelJson) || o.value} (${archivedTag})` : ml(o.labelJson) || o.value,
    }));
    return (
      <div onKeyDownCapture={cancelPickerOnEscape}>
        <InlineListPicker
          textDirection={textDirection}
          label={ml(field.nameJson)}
          placeholder={t("records.selectValue", "Выберите значение")}
          options={[{ value: CLEAR_SELECT_VALUE, label: t("records.notSelected", "Не выбрано") }, ...options]}
          value={draft == null || draft === "" ? "" : String(draft)}
          onValueChange={(v) => commitOnce(v === CLEAR_SELECT_VALUE ? "" : v)}
          onOpenChange={(o) => {
            if (!o && !committedRef.current && !retryPendingRef.current) onCancel();
          }}
        />
        {retryPickerControls}
      </div>
    );
  }

  if (field.fieldType === "textarea") {
    return (
      <Textarea
        data-testid="cell-editor-input"
        autoFocus
        rows={2}
        className="min-h-0 w-full resize-none rounded-sm border-0 bg-transparent p-0 text-sm leading-snug shadow-none focus-visible:ring-1 focus-visible:ring-blue-400"
        value={String(draft ?? "")}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") { cancelRef.current = true; (e.target as HTMLTextAreaElement).blur(); } }}
        onBlur={() => { if (cancelRef.current) onCancel(); else commitOnce(draft); }}
      />
    );
  }

  if (field.fieldType === "percent" && (field.percentConfigJson?.mode ?? "value") === "list") {
    const options = normalizeSelectOptions(field.optionsJson).map((o) => ({ value: o.value, label: ml(o.labelJson) || `${o.value}%` }));
    return (
      <div onKeyDownCapture={cancelPickerOnEscape}>
        <InlineListPicker
          textDirection={textDirection}
          label={ml(field.nameJson)}
          placeholder={t("records.selectValue", "Выберите значение")}
          options={[{ value: CLEAR_SELECT_VALUE, label: t("records.notSelected", "Не выбрано") }, ...options]}
          value={draft == null || draft === "" ? "" : String(draft)}
          onValueChange={(v) => commitOnce(v === CLEAR_SELECT_VALUE ? "" : v)}
          onOpenChange={(o) => {
            if (!o && !committedRef.current && !retryPendingRef.current) onCancel();
          }}
        />
        {retryPickerControls}
      </div>
    );
  }

  if (field.fieldType === "number" || field.fieldType === "percent") {
    const dotHint = t(
      "records.numberDotHint",
      "Используйте точку как десятичный разделитель, например 11.6",
    );
    return (
      <Input
        data-testid="cell-editor-input"
        autoFocus
        type="text"
        inputMode="decimal"
        title={dotHint}
        className="h-auto w-full rounded-sm border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-1 focus-visible:ring-blue-400"
        value={draft === "" || draft === undefined ? "" : String(draft)}
        onChange={(e) => {
          const { value: clean, hadComma } = sanitizeNumberInput(e.target.value);
          // Reject comma-bearing input (e.g. pasted "1,5") instead of stripping
          // the comma, which would silently corrupt it to "15".
          if (hadComma) return;
          setDraft(clean);
        }}
        onKeyDown={(e) => {
          if (e.key === ",") { e.preventDefault(); }
          else if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
          else if (e.key === "Escape") { cancelRef.current = true; (e.target as HTMLInputElement).blur(); }
        }}
        onBlur={() => { if (cancelRef.current) onCancel(); else commitOnce(draft); }}
      />
    );
  }

  const inputType =
    field.fieldType === "date" ? "date"
    : field.fieldType === "datetime" ? "datetime-local"
    : field.fieldType === "email" ? "email"
    : field.fieldType === "url" ? "url"
    : field.fieldType === "phone" ? "tel"
    : "text";

  return (
    <Input
      data-testid="cell-editor-input"
      autoFocus
      type={inputType}
      className="h-auto w-full rounded-sm border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-1 focus-visible:ring-blue-400"
      value={isDateType(field.fieldType) ? dateEditorValue(field.fieldType, draft) : String(draft ?? "")}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
        else if (e.key === "Escape") { cancelRef.current = true; (e.target as HTMLInputElement).blur(); }
      }}
      onBlur={() => { if (cancelRef.current) onCancel(); else commitOnce(draft); }}
    />
  );
}

/**
 * Sanitize free-typed number input into the canonical dot-decimal format the DB
 * stores. Keeps only digits, a single leading minus, and a single dot; commas
 * are rejected (never auto-converted), so the stored value can never depend on
 * the user's browser/OS locale. `hadComma` lets the caller surface a hint.
 */
function sanitizeNumberInput(raw: string): { value: string; hadComma: boolean } {
  const hadComma = raw.includes(",");
  const neg = raw.trimStart().startsWith("-");
  let s = raw.replace(/[^0-9.]/g, "");
  const firstDot = s.indexOf(".");
  if (firstDot !== -1) {
    s = s.slice(0, firstDot + 1) + s.slice(firstDot + 1).replace(/\./g, "");
  }
  return { value: (neg ? "-" : "") + s, hadComma };
}

/**
 * Number entry for the modal/add-row form. A controlled text input with
 * inputMode="decimal" (so mobile shows a numeric keypad) instead of a native
 * `<input type="number">`: the native control's decimal separator is locale-
 * dependent, which silently drops comma-typed values in dot-locale browsers.
 * Here we own the parsing — commas are blocked and a hint is shown.
 */
function NumberInput({
  value,
  onChange,
  disabled = false,
}: {
  value: CellValue | undefined;
  onChange: (v: CellValue) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [showHint, setShowHint] = useState(false);
  const dotHint = t(
    "records.numberDotHint",
    "Используйте точку как десятичный разделитель, например 11.6",
  );
  return (
    <div>
      <Input
        type="text"
        inputMode="decimal"
        placeholder={t("records.numberPlaceholder", "Введите число")}
        title={dotHint}
        value={value === "" || value === undefined || value === null ? "" : String(value)}
        onChange={(e) => {
          const { value: clean, hadComma } = sanitizeNumberInput(e.target.value);
          // Reject (rather than rewrite) any input containing a comma — e.g. a
          // pasted "1,5". Rewriting by stripping the comma would silently corrupt
          // it to "15". Returning without updating leaves the controlled input on
          // its previous value and surfaces the dot hint.
          if (hadComma) {
            setShowHint(true);
            return;
          }
          onChange(clean);
        }}
        onKeyDown={(e) => {
          if (e.key === ",") {
            e.preventDefault();
            setShowHint(true);
          }
        }}
        disabled={disabled}
      />
      {showHint && <p className="mt-1 text-xs text-amber-600">{dotHint}</p>}
    </div>
  );
}

function FieldInput({
  field,
  value,
  onChange,
  disabled = false,
  userOptions = [],
  allFields,
  rowValues,
  entityId,
  pageId,
  filesTitle,
  filesTitleStyle,
}: {
  field: Field;
  value: CellValue | undefined;
  onChange: (v: CellValue) => void;
  disabled?: boolean;
  /** Files field only: render the title inside the grouped panel header. */
  filesTitle?: string;
  filesTitleStyle?: React.CSSProperties;
  userOptions?: UserOption[];
  allFields?: Field[];
  rowValues?: Record<string, unknown>;
  entityId?: number;
  pageId?: number;
}) {
  const textDirection = useContext(DataDirectionContext);
  const t = useT();
  const ml = useML();
  if (isDependentField(field) && allFields && rowValues && entityId != null) {
    return (
      <DependentFieldCombobox
        field={field}
        allFields={allFields}
        rowValues={rowValues}
        entityId={entityId}
        pageId={pageId}
        value={typeof value === "string" ? value : value == null ? "" : String(value)}
        onChange={(v) => onChange(v)}
        disabled={disabled}
      />
    );
  }
  if (isFilesField(field)) {
    return (
      <MultiFilesFieldInput
        value={value}
        onChange={(entries) => onChange(entries as unknown as CellValue)}
        disabled={disabled}
        required={field.isRequired}
        title={filesTitle}
        titleStyle={filesTitleStyle}
        documentTypes={normalizeDocumentTypes(field.fileConfigJson)}
        renderFile={(file) => (isFileValue(file) ? <FileCell value={file} /> : null)}
        renderSingle={(p) => (
          <FileFieldInput
            value={p.value}
            onChange={(v) => p.onChange(v as AnyFileValue | "")}
            disabled={p.disabled}
            allowedSources={p.allowedSources}
            driveFolderId={p.driveFolderId}
            localFolderId={p.localFolderId}
            rowValues={rowValues}
            fieldNameTemplate={p.fieldNameTemplate as DriveNameSection[] | undefined}
            noPostSaveRename
          />
        )}
      />
    );
  }
  switch (field.fieldType) {
    case "file":
      return (
        <FileFieldInput
          value={value}
          onChange={onChange}
          disabled={disabled}
          allowedSources={fileAllowedSources(field.fileConfigJson)}
          driveFolderId={field.fileConfigJson?.driveFolderId}
          localFolderId={field.fileConfigJson?.localFolderId}
          rowValues={rowValues}
          fieldNameTemplate={field.fileConfigJson?.nameTemplateJson as DriveNameSection[] | undefined}
        />
      );
    case "text":
    case "textarea": {
      const raw = String(value ?? "");
      const error = raw && !disabled ? textFormatError(raw, field.textFormatJson) : null;
      const Control = field.fieldType === "textarea" ? Textarea : Input;
      return <div className="space-y-1 min-w-0">
        <Control value={raw} onChange={e => onChange(e.target.value)} disabled={disabled} aria-invalid={!!error} />
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>;
    }
    case "boolean":
      return (
        <div className="flex items-center gap-2">
          <Switch checked={Boolean(value)} onCheckedChange={onChange} disabled={disabled} />
          <span className="text-sm text-slate-500">{value ? t("records.yes", "Да") : t("records.no", "Нет")}</span>
        </div>
      );
    case "number":
      return <NumberInput value={value} onChange={onChange} disabled={disabled} />;
    case "percent": {
      if ((field.percentConfigJson?.mode ?? "value") === "list") {
        const options = normalizeSelectOptions(field.optionsJson);
        return (
          <Select
            dir={textDirection}
            value={value == null || value === "" ? "" : String(value)}
            onValueChange={(next) => onChange(next === CLEAR_SELECT_VALUE ? "" : next)}
            disabled={disabled}
          >
            <SelectTrigger>
              <SelectValue placeholder={t("records.selectValue", "Выберите значение")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={CLEAR_SELECT_VALUE}>{t("records.notSelected", "Не выбрано")}</SelectItem>
              {options.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>{ml(opt.labelJson) || `${opt.value}%`}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      }
      return <NumberInput value={value} onChange={onChange} disabled={disabled} />;
    }
    case "date":
      return <Input type="date" value={dateEditorValue(field.fieldType, value)} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
    case "datetime":
      return <Input type="datetime-local" value={dateEditorValue(field.fieldType, value)} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
    case "email":
      return <Input type="email" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
    case "url":
      return <Input type="url" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} placeholder="https://" disabled={disabled} />;
    case "phone":
      return <Input type="tel" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
    case "user": {
      return (
        <UserCombobox
          options={filterUserOptionsByRoles(field, userOptions, value)}
          value={value != null && value !== "" ? Number(value) : null}
          onChange={(id) => onChange(id)}
          placeholder={t("records.selectUser", "Выберите пользователя")}
          triggerClassName="w-full"
          disabled={disabled}
          allowCreate={field.userConfigJson?.allowCreate === true}
          allowedRoleIds={field.userConfigJson?.allowedRoleIds}
          fieldId={field.id}
        />
      );
    }
    case "select": {
      const options = choosableSelectOptions(field.optionsJson, value);
      const archivedTag = t("fields.optionArchivedTag", "архив");
      return (
        <Select
          dir={textDirection}
          value={value == null || value === "" ? "" : String(value)}
          onValueChange={(next) => onChange(next === CLEAR_SELECT_VALUE ? "" : next)}
          disabled={disabled}
        >
          <SelectTrigger>
            <SelectValue placeholder={t("records.selectValue", "Выберите значение")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CLEAR_SELECT_VALUE}>{t("records.notSelected", "Не выбрано")}</SelectItem>
            {options.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {ml(opt.labelJson) || opt.value}
                {opt.unavailable && <span className="ms-1 text-slate-400">({archivedTag})</span>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }
    default:
      return <Input value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
  }
}

function sourceLabel(t: (k: string, d: string) => string, source: FileSource): string {
  if (source === "server") return t("records.fileSource.server", "Сервер");
  if (source === "gdrive") return t("records.fileSource.gdrive", "Google Drive");
  return t("records.fileSource.link", "Ссылка");
}

/**
 * Multi-source picker for a `file`-type field. Offers the sources allowed by the
 * field config (server upload, Google Drive, external link) and keeps an editable
 * display name. The committed value is the polymorphic FileValue. Used in the
 * record dialog/add-row (via FieldInput) and inside the inline editor.
 */
function FileFieldInput({
  value,
  onChange,
  disabled = false,
  compact = false,
  allowedSources = ["server"],
  driveFolderId,
  localFolderId,
  rowValues,
  fieldNameTemplate,
  noPostSaveRename = false,
}: {
  value: unknown;
  onChange: (v: FileValue | "") => void;
  disabled?: boolean;
  compact?: boolean;
  allowedSources?: FileSource[];
  driveFolderId?: string;
  localFolderId?: number | null;
  /** Current form draft values — used to resolve the file-name template. */
  rowValues?: Record<string, unknown>;
  /** Per-FIELD name template (fileConfigJson.nameTemplateJson); overrides the folder's. */
  fieldNameTemplate?: DriveNameSection[];
  /** Nested (files-list) uploads: no post-save rename exists, so never flag
   *  pendingRename and warn up front when template fields are still empty. */
  noPostSaveRename?: boolean;
}) {
  const t = useT();
  const { toast } = useToast();
  const gdriveReady = useGoogleDriveReady();
  // Folder file-name template (empty = keep original names). Fetched lazily only
  // when the Drive source is actually available for this field.
  // Folder template is only a FALLBACK — a non-empty per-field template
  // (fileConfigJson.nameTemplateJson) wins and we skip fetching the folder's.
  const hasFieldTemplate = (fieldNameTemplate?.length ?? 0) > 0;
  const { data: folderTemplate } = useGetGoogleDriveNameTemplate(
    driveFolderId ? { driveFolderId } : {},
    {
      query: {
        enabled: gdriveReady && allowedSources.includes("gdrive") && !hasFieldTemplate,
        staleTime: 60_000,
        queryKey: getGetGoogleDriveNameTemplateQueryKey(driveFolderId ? { driveFolderId } : {}),
      },
    },
  );
  const activeTemplate = hasFieldTemplate ? fieldNameTemplate! : folderTemplate?.sections ?? [];
  // Uploader for the "user" template section (email local part — always Latin).
  const { user: uploaderUser } = useAuth();
  const fileValue = isFileValue(value) ? value : null;
  // The record can arrive after the editor mounts. Only a deliberate choice
  // for this file may override its source, never the initial upload order.
  const savedSource = fileValueSourceOf(fileValue);
  const fileKey = fileValue && !isLinkFile(fileValue)
    ? (isGDriveFile(fileValue) ? `drive:${fileValue.fileId}` : `server:${fileValue.path}`)
    : fileValue?.url ?? null;
  const [choice, setChoice] = useState<{ key: string | null; source: FileSource } | null>(null);
  const source = fileEditorSource(savedSource, allowedSources, fileKey, choice);
  const sources = savedSource && !allowedSources.includes(savedSource) ? [savedSource, ...allowedSources] : allowedSources;
  const sourceReadOnly = disabled || !allowedSources.includes(source);
  const [uploading, setUploading] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const filesUnresolvedNameText = useFilesText()("unresolvedName");

  const showName = source === savedSource;

  const handlePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadFile(file, localFolderId);
      onChange({
        kind: "server",
        path: res.path,
        name: source === "server" && fileValue && !isLinkFile(fileValue) && fileValue.name?.trim() ? fileValue.name : file.name,
        contentType: res.contentType,
        size: res.size,
      });
    } catch {
      toast({ title: t("records.fileUploadError", "Не удалось загрузить файл"), variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const handleDriveUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const composed = composeDriveFileNameDetailed(file.name, activeTemplate, rowValues, uploaderUser?.email);
      const res = await uploadToGoogleDrive(file, driveFolderId, composed.name ?? undefined);
      onChange({
        kind: "gdrive",
        fileId: res.fileId,
        name: res.name,
        contentType: res.contentType,
        size: res.size,
        webViewLink: res.webViewLink,
        // A FIELD section was still empty — the post-save pass will rename once.
        ...(!noPostSaveRename && activeTemplate.length > 0 && composed.unresolvedFieldSection ? { pendingRename: true } : {}),
      });
    } catch {
      toast({ title: t("records.driveUploadError", "Не удалось загрузить в Google Drive"), variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className={cn("grid min-w-0 gap-1.5 items-start", sources.length > 1 && "grid-cols-[minmax(0,2fr)_minmax(0,3fr)]")} data-testid="file-field-input">
      {sources.length > 1 && (
        <Select value={source} onValueChange={(s) => setChoice({ key: fileKey, source: s as FileSource })} disabled={disabled || uploading}>
          <SelectTrigger className={cn("min-w-0 w-full px-2 text-xs [&>span]:truncate", compact ? "h-8" : "h-9")}
            aria-label={t("records.fileSourceLabel", "Источник файла")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sources.map(s => <SelectItem key={s} value={s}>{sourceLabel(t, s)}</SelectItem>)}
          </SelectContent>
        </Select>
      )}

      {source === "server" && (
        <div className="flex min-w-0 items-center gap-1">
          <input ref={inputRef} type="file" className="hidden" onChange={handlePick} disabled={sourceReadOnly || uploading} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn("min-w-0 flex-1 px-2", compact ? "h-8" : "h-9")}
            disabled={sourceReadOnly || uploading}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            <span className="ms-1.5 truncate">
              {showName ? t("records.fileReplace", "Заменить файл") : t("records.fileUpload", "Загрузить файл")}
            </span>
          </Button>
          {fileValue && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-slate-500"
              disabled={disabled}
              title={t("records.fileRemove", "Удалить файл")}
              onClick={() => setConfirmRemove(true)}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      )}

      {source === "gdrive" && (
        <div className="flex min-w-0 items-center gap-1">
          <input ref={inputRef} type="file" className="hidden" onChange={handleDriveUpload} disabled={sourceReadOnly || uploading || !gdriveReady} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn("min-w-0 flex-1 px-2", compact ? "h-8" : "h-9")}
            disabled={sourceReadOnly || uploading || !gdriveReady}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            <span className="ms-1.5 truncate">
              {showName ? t("records.driveReplace", "Заменить в Google Drive") : t("records.driveUpload", "Загрузить в Google Drive")}
            </span>
          </Button>
          {fileValue && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-slate-500"
              disabled={disabled}
              title={t("records.fileRemove", "Удалить файл")}
              onClick={() => setConfirmRemove(true)}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      )}

      {noPostSaveRename && source === "gdrive" && activeTemplate.length > 0 &&
        composeDriveFileNameDetailed("file", activeTemplate, rowValues, uploaderUser?.email).unresolvedFieldSection && (
        <p className="col-span-full text-xs text-amber-600" data-testid="text-files-unresolved-name">
          {filesUnresolvedNameText}
        </p>
      )}

      {source === "gdrive" && !gdriveReady && (
        <p className="col-span-full text-xs text-amber-600">
          {t("records.driveNotConnected", "Google Drive не подключён. Подключите его в настройках.")}
        </p>
      )}

      {source === "link" && (
        <Input
          type="url"
          value={fileValue && isLinkFile(fileValue) ? fileValue.url : ""}
          onChange={(e) => {
            const url = e.target.value;
            if (!url) {
              setChoice({ key: null, source: "link" });
              onChange("");
              return;
            }
            const prevName = fileValue && isLinkFile(fileValue) ? fileValue.name : undefined;
            onChange({ kind: "link", url, ...(prevName ? { name: prevName } : {}) });
          }}
          placeholder="https://"
          disabled={sourceReadOnly}
          className={cn("min-w-0 w-full", compact ? "h-8 text-sm" : "h-9")}
        />
      )}

      {showName && fileValue && (
        <Input
          value={isLinkFile(fileValue) ? (fileValue.name ?? "") : fileValue.name}
          onChange={(e) => onChange({ ...fileValue, name: e.target.value } as FileValue)}
          placeholder={t("records.fileDisplayName", "Отображаемое имя")}
          disabled={sourceReadOnly}
          className={cn("col-span-full min-w-0", compact ? "h-8 text-sm" : undefined)}
        />
      )}

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("records.fileRemoveConfirmTitle", "Удалить файл из поля?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {fileValue && isGDriveFile(fileValue)
                ? t(
                    "records.fileRemoveConfirmGdrive",
                    "Ссылка на файл будет удалена из этого поля. Сам файл в Google Drive останется без изменений.",
                  )
                : t(
                    "records.fileRemoveConfirmServer",
                    "Файл будет откреплён от этого поля и перемещён в корзину файлов — его можно будет восстановить.",
                  )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("records.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => {
                onChange("");
                setConfirmRemove(false);
              }}
            >
              {t("records.fileRemove", "Удалить файл")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** The source of the current value, or null when empty. */
function fileValueSourceOf(value: FileValue | null): FileSource | null {
  if (!value) return null;
  if (isLinkFile(value)) return "link";
  if (isGDriveFile(value)) return "gdrive";
  return "server";
}

/** Inline (in-cell) file editor with a draft + explicit Save, so renaming does not
 *  commit on every keystroke. */
function InlineFileEditor({
  initial,
  allowedSources = ["server"],
  driveFolderId,
  localFolderId,
  rowValues,
  fieldNameTemplate,
  onCommit,
  onCancel,
}: {
  initial: CellValue;
  allowedSources?: FileSource[];
  driveFolderId?: string;
  localFolderId?: number | null;
  rowValues?: Record<string, unknown>;
  fieldNameTemplate?: DriveNameSection[];
  onCommit: (v: CellValue) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<FileValue | "">(isFileValue(initial) ? initial : "");
  return (
    <div className="min-w-[220px] space-y-2 rounded-md border border-blue-200 bg-white p-2 shadow-sm">
      <FileFieldInput value={draft} onChange={setDraft} allowedSources={allowedSources} driveFolderId={driveFolderId} localFolderId={localFolderId} rowValues={rowValues} fieldNameTemplate={fieldNameTemplate} compact />
      <div className="flex items-center gap-1">
        <Button size="sm" className="h-7 bg-blue-600 hover:bg-blue-700" onClick={() => onCommit(draft)}>
          {t("records.save", "Сохранить")}
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-slate-500" onClick={onCancel}>
          {t("records.cancel", "Отмена")}
        </Button>
      </div>
    </div>
  );
}

/** Best-effort human label for a record: first non-empty field value, else `#id`. */
function recordLabel(record: EntityRecord): string {
  const values = (record.valuesJson ?? {}) as Record<string, unknown>;
  for (const v of Object.values(values)) {
    if (v !== undefined && v !== null && v !== "" && typeof v !== "object") {
      return String(v);
    }
  }
  return `#${record.id}`;
}

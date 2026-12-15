import { useEffect, useRef } from "react";
import {
  useListEntities,
  useListEntityFields,
  getListEntityFieldsQueryKey,
  useListEntityStatuses,
  getListEntityStatusesQueryKey,
  useListEntityRelations,
  useGetRelation,
  getGetRelationQueryKey,
  getListEntityRelationsQueryKey,
  type Field,
  type TransferConfig,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileText, Plus, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { normalizeDocumentTypes } from "@/lib/multiFiles";
import { useLang, useML } from "@/lib/i18n";
import { isAutoNumberField } from "@/lib/numberingVat";
import { transferStrings } from "@/lib/recordTransfer";

type Pair = { target: string; source: string };
type FileMap = { target: string; fieldKey: string; typeId: string; additionalFieldKeys: string[]; optional: boolean };
type FileMappingsCfg = Record<string, { fieldKey: string; typeId: string; additionalFieldKeys?: string[]; optional?: boolean }>;
/** Editable form state of a TransferConfig (shared by every transfer settings surface). */
export type TransferDraft = {
  lineRelationFieldKey: string; positionEntityId: string;
  labelFieldKey: string; quantityFieldKey: string;
  targetEntityId: string; targetLineEntityId: string;
  targetQuantityFieldKey: string; targetParentFieldKey: string;
  transferStatusId: string; partialStatusId: string;
  headerMappings: Pair[]; lineMappings: Pair[];
  headerToLineMappings: Pair[]; linePartialStatusId: string; lineFullStatusId: string; targetStatusId: string;
  targetIsSource: boolean; wholeTransfer: boolean;
  intermediateEntityId: string; intermediateSourceFieldKey: string; intermediateNumberFieldKey: string;
  targetNumberFieldKey: string; intermediateMappings: Pair[];
  fileMappings: FileMap[];
};
type Draft = TransferDraft;
type MapKey = "headerMappings" | "lineMappings" | "headerToLineMappings" | "intermediateMappings";
export const EMPTY_TRANSFER_DRAFT: TransferDraft = {
  lineRelationFieldKey: "", positionEntityId: "", labelFieldKey: "", quantityFieldKey: "",
  targetEntityId: "", targetLineEntityId: "", targetQuantityFieldKey: "", targetParentFieldKey: "",
  transferStatusId: "", partialStatusId: "", headerMappings: [], lineMappings: [],
  headerToLineMappings: [], linePartialStatusId: "", lineFullStatusId: "", targetStatusId: "", targetIsSource: false, wholeTransfer: false,
  intermediateEntityId: "", intermediateSourceFieldKey: "", intermediateNumberFieldKey: "", targetNumberFieldKey: "", intermediateMappings: [], fileMappings: [],
};
const toPairs = (m: Record<string, string> | undefined) => Object.entries(m ?? {}).map(([target, source]) => ({ target, source }));
const fromPairs = (p: Pair[]) => Object.fromEntries(p.filter(x => x.target && x.source).map(x => [x.target, x.source]));

/** Load a stored config into the form; positionEntityId is resolved by the editor from the line relation. */
export function transferDraftFromConfig(c: TransferConfig | null | undefined): TransferDraft {
  if (!c) return EMPTY_TRANSFER_DRAFT;
  return {
    lineRelationFieldKey: c.lineRelationFieldKey ?? "", positionEntityId: "",
    labelFieldKey: c.labelFieldKey ?? "", quantityFieldKey: c.quantityFieldKey ?? "",
    targetEntityId: c.targetEntityId ? String(c.targetEntityId) : "", targetLineEntityId: c.targetLineEntityId ? String(c.targetLineEntityId) : "",
    targetQuantityFieldKey: c.targetQuantityFieldKey ?? "", targetParentFieldKey: c.targetParentFieldKey ?? "",
    transferStatusId: c.transferStatusId ? String(c.transferStatusId) : "", partialStatusId: c.partialStatusId ? String(c.partialStatusId) : "",
    headerMappings: toPairs(c.headerMappings), lineMappings: toPairs(c.lineMappings),
    headerToLineMappings: toPairs(c.headerToLineMappings),
    linePartialStatusId: c.linePartialStatusId != null ? String(c.linePartialStatusId) : "",
    lineFullStatusId: c.lineFullStatusId != null ? String(c.lineFullStatusId) : "",
    targetStatusId: c.targetStatusId != null ? String(c.targetStatusId) : "",
    targetIsSource: c.targetIsSource === true,
    wholeTransfer: c.wholeTransfer === true,
    intermediateEntityId: c.intermediateEntityId != null ? String(c.intermediateEntityId) : "",
    intermediateSourceFieldKey: c.intermediateSourceFieldKey ?? "", intermediateNumberFieldKey: c.intermediateNumberFieldKey ?? "",
    targetNumberFieldKey: c.targetNumberFieldKey ?? "", intermediateMappings: toPairs(c.intermediateMappings),
    fileMappings: Object.entries((c as { fileMappings?: FileMappingsCfg }).fileMappings ?? {}).map(([target, m]) => ({ target, fieldKey: m.fieldKey, typeId: m.typeId, additionalFieldKeys: m.additionalFieldKeys ?? [], optional: m.optional === true })),
  };
}

/** Build a TransferConfig, or null when required/partial values make it invalid. `enabled` comes from the owner (rule active flag). */
export function transferConfigFromDraft(draft: TransferDraft, enabled: boolean): TransferConfig | null {
  const req = [draft.lineRelationFieldKey, draft.labelFieldKey, draft.quantityFieldKey, draft.targetEntityId,
    draft.targetLineEntityId, draft.targetQuantityFieldKey, draft.targetParentFieldKey, draft.transferStatusId, draft.wholeTransfer ? "x" : draft.partialStatusId];
  if (req.some(v => !v)) return null;
  const inter = [draft.intermediateSourceFieldKey, draft.intermediateNumberFieldKey];
  if (draft.intermediateEntityId && inter.some(v => !v)) return null;
  const optional: Partial<TransferConfig> = {};
  const h2l = fromPairs(draft.headerToLineMappings);
  if (Object.keys(h2l).length) optional.headerToLineMappings = h2l;
  if (draft.linePartialStatusId) optional.linePartialStatusId = Number(draft.linePartialStatusId);
  if (draft.lineFullStatusId) optional.lineFullStatusId = Number(draft.lineFullStatusId);
  if (draft.wholeTransfer) optional.wholeTransfer = true;
  else optional.partialStatusId = Number(draft.partialStatusId);
  if (draft.targetIsSource) optional.targetIsSource = true;
  else if (draft.targetStatusId) optional.targetStatusId = Number(draft.targetStatusId);
  if (draft.intermediateEntityId && !draft.targetIsSource) {
    optional.intermediateEntityId = Number(draft.intermediateEntityId);
    optional.intermediateSourceFieldKey = draft.intermediateSourceFieldKey;
    optional.intermediateNumberFieldKey = draft.intermediateNumberFieldKey;
    if (draft.targetNumberFieldKey) optional.targetNumberFieldKey = draft.targetNumberFieldKey;
    const im = fromPairs(draft.intermediateMappings);
    if (Object.keys(im).length) optional.intermediateMappings = im;
  }
  if (draft.fileMappings.some(m => (m.target || m.fieldKey || m.typeId.trim()) && !(m.target && m.fieldKey && m.typeId.trim()))) return null;
  const fmTargets = draft.fileMappings.map(m => m.target).filter(Boolean);
  if (new Set(fmTargets).size !== fmTargets.length) return null;
  const fm: FileMappingsCfg = Object.fromEntries(draft.fileMappings.filter(m => m.target).map(m => [m.target, { fieldKey: m.fieldKey, typeId: m.typeId.trim(), ...(() => { const extra = [...new Set(m.additionalFieldKeys)].filter(k => k && k !== m.fieldKey); return extra.length ? { additionalFieldKeys: extra } : {}; })(), ...(m.optional ? { optional: true } : {}) }]));
  if (Object.keys(fm).length && !draft.targetIsSource) (optional as { fileMappings?: FileMappingsCfg }).fileMappings = fm;
  return {
    ...optional,
    enabled,
    lineRelationFieldKey: draft.lineRelationFieldKey, labelFieldKey: draft.labelFieldKey, quantityFieldKey: draft.quantityFieldKey,
    targetEntityId: Number(draft.targetEntityId), targetLineEntityId: Number(draft.targetLineEntityId),
    targetQuantityFieldKey: draft.targetQuantityFieldKey, targetParentFieldKey: draft.targetParentFieldKey,
    transferStatusId: Number(draft.transferStatusId),
    headerMappings: draft.targetIsSource ? {} : fromPairs(draft.headerMappings), lineMappings: fromPairs(draft.lineMappings),
  };
}

/**
 * Controlled transfer settings editor (all mappings, file mappings, intermediate numbering,
 * line statuses). Used by the interactive-transfer automation action.
 */
export function TransferConfigEditor({ entityId, value: draft, onChange, touched }: {
  entityId: number;
  value: TransferDraft;
  onChange: (next: TransferDraft) => void;
  touched: boolean;
}) {
  const on = entityId > 0;
  const { lang } = useLang();
  const s = transferStrings(lang);
  const ml = useML();
  const entitiesQuery = useListEntities({ query: { enabled: on, queryKey: ["/api/entities"] } });
  const fieldsQuery = useListEntityFields(entityId, { query: { enabled: on, queryKey: getListEntityFieldsQueryKey(entityId) } });
  const statusesQuery = useListEntityStatuses(entityId, { query: { enabled: on, queryKey: getListEntityStatusesQueryKey(entityId) } });
  const relationsQuery = useListEntityRelations(entityId, { query: { enabled: on, queryKey: getListEntityRelationsQueryKey(entityId) } });
  const setDraft = (fn: (d: Draft) => Draft) => onChange(fn(draft));

  const fields = fieldsQuery.data ?? [];
  const relations = relationsQuery.data ?? [];
  const relationFields = fields.filter((f: Field) => f.fieldType === "relation");

  // Inverse line relation (positions -> header) can be absent from the listed relations: fetch it by id.
  const lineRelId = fields.find(x => x.fieldKey === draft.lineRelationFieldKey)?.relationConfigJson?.relationId;
  const lineRelListed = lineRelId != null && relations.some(r => r.id === lineRelId);
  const { data: fetchedLineRel } = useGetRelation(lineRelId ?? 0, {
    query: { enabled: on && lineRelId != null && !lineRelListed, queryKey: getGetRelationQueryKey(lineRelId ?? 0), retry: false },
  });
  const positionEntityFor = (fieldKey: string): string => {
    const f = fields.find(x => x.fieldKey === fieldKey);
    const relId = f?.relationConfigJson?.relationId;
    const rel = relations.find(r => r.id === relId) ?? (fetchedLineRel && fetchedLineRel.id === relId ? fetchedLineRel : undefined);
    if (!rel) return "";
    return String(rel.sourceEntityId === entityId ? rel.targetEntityId : rel.sourceEntityId);
  };
  const derivedPos = draft.positionEntityId ? "" : (draft.lineRelationFieldKey ? positionEntityFor(draft.lineRelationFieldKey) : "");
  const onChangeRef = useRefLatest(onChange);
  const draftRef = useRefLatest(draft);
  useEffect(() => {
    if (derivedPos && !draftRef.current.positionEntityId) onChangeRef.current({ ...draftRef.current, positionEntityId: derivedPos });
  }, [derivedPos, onChangeRef, draftRef]);

  const posId = Number(draft.positionEntityId) || 0;
  const tgtId = Number(draft.targetEntityId) || 0;
  const tgtLineId = Number(draft.targetLineEntityId) || 0;
  const posFields = useListEntityFields(posId, { query: { enabled: on && !!posId, queryKey: getListEntityFieldsQueryKey(posId) } }).data ?? [];
  const tgtFields = useListEntityFields(tgtId, { query: { enabled: on && !!tgtId, queryKey: getListEntityFieldsQueryKey(tgtId) } }).data ?? [];
  const tgtLineFields = useListEntityFields(tgtLineId, { query: { enabled: on && !!tgtLineId, queryKey: getListEntityFieldsQueryKey(tgtLineId) } }).data ?? [];

  const intId = Number(draft.intermediateEntityId) || 0;
  const intFields = useListEntityFields(intId, { query: { enabled: on && !!intId, queryKey: getListEntityFieldsQueryKey(intId) } }).data ?? [];
  const tgtStatuses = useListEntityStatuses(tgtId, { query: { enabled: on && !!tgtId, queryKey: getListEntityStatusesQueryKey(tgtId) } }).data ?? [];
  const posStatuses = useListEntityStatuses(posId, { query: { enabled: on && !!posId, queryKey: getListEntityStatusesQueryKey(posId) } }).data ?? [];

  const fs = lang === "en"
    ? { title: "File mappings", hint: "Copy a document type from a source file field (or a lookup projecting files) into a target file field. For lookups, enter the type id.", targetFile: "Target file field", docType: "Document type", typeIdPlaceholder: "Type id", dupTarget: "This target field is mapped twice.", additional: "Also collect from:", optional: "Not required at this transfer" }
    : lang === "he"
    ? { title: "מיפוי קבצים", hint: "העתקת סוג מסמך משדה קבצים במקור (או שדה חיפוש המציג קבצים) לשדה קובץ ביעד. בשדה חיפוש יש להזין מזהה סוג.", targetFile: "שדה קובץ ביעד", docType: "סוג מסמך", typeIdPlaceholder: "מזהה סוג", dupTarget: "שדה היעד ממופה פעמיים.", additional: "לאסוף גם מ:", optional: "לא חובה בהעברה זו" }
    : { title: "Сопоставление файлов", hint: "Тип документа из файлового поля источника (или подстановки, показывающей файлы) копируется в файловое поле цели. Для подстановки введите id типа.", targetFile: "Файловое поле цели", docType: "Тип документа", typeIdPlaceholder: "id типа", dupTarget: "Это поле цели сопоставлено дважды.", additional: "Также собирать из:", optional: "Необязателен при этой передаче" };
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => onChange({ ...draft, [k]: v });

  const config = transferConfigFromDraft(draft, true);
  const loading = fieldsQuery.isLoading || relationsQuery.isLoading || statusesQuery.isLoading;
  const loadFailed = fieldsQuery.isError || relationsQuery.isError || statusesQuery.isError;
  const entities = entitiesQuery.data ?? [];
  const statuses = statusesQuery.data ?? [];
  const missing = (v: string) => touched && !v;

  const pick = (label: string, value: string, onChange: (v: string) => void, options: { value: string; label: string }[], testId: string, disabled = false) => (
    <div className="space-y-1.5 min-w-0">
      <Label className={missing(value) ? "text-red-600" : undefined}>{label}</Label>
      <Select value={value || undefined} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger data-testid={testId} className={missing(value) ? "border-red-300" : undefined}><SelectValue placeholder={s.choose} /></SelectTrigger>
        <SelectContent>
          {options.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
  const fieldOpts = (list: Field[], filter?: (f: Field) => boolean) =>
    list.filter(f => !filter || filter(f)).map(f => ({ value: f.fieldKey, label: `${ml(f.nameJson)} · ${f.fieldKey}` }));
  const numeric = (f: Field) => ["number", "decimal", "currency", "integer", "function"].includes(String(f.fieldType));
  const toSource = draft.targetIsSource;
  const entityOpts = entities.filter(e => e.id !== entityId).map(e => ({ value: String(e.id), label: ml(e.nameJson) }));
  const statusOpts = statuses.map(st => ({ value: String(st.id), label: ml(st.nameJson) }));

  const mapLabel: Record<MapKey, string> = { headerMappings: s.headerMappings, lineMappings: s.lineMappings, headerToLineMappings: s.headerToLineMappings, intermediateMappings: s.intermediateMappings };
  const posStatusOpts = posStatuses.map(st => ({ value: String(st.id), label: ml(st.nameJson) }));
  const NONE = "__none__";
  const optPick = (label: string, value: string, onChange: (v: string) => void, options: { value: string; label: string }[], testId: string, disabled = false) => (
    <div className="space-y-1.5 min-w-0">
      <Label>{label} <span className="text-[11px] font-normal text-slate-400">{s.optional}</span></Label>
      <Select value={value || NONE} onValueChange={v => onChange(v === NONE ? "" : v)} disabled={disabled}>
        <SelectTrigger data-testid={testId}><SelectValue placeholder={s.choose} /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{s.none}</SelectItem>
          {options.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
  const singleRelation = (f: Field) => f.fieldType === "relation" && f.relationConfigJson?.selectionMode !== "multiple";
  const textual = (f: Field) => f.fieldType === "text";
  const intMissing = (v: string) => touched && !!draft.intermediateEntityId && !v;

  const mappingEditor = (key: MapKey, targetList: Field[], sourceList: Field[]) => (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label>{mapLabel[key]}</Label>
        <Button type="button" size="sm" variant="ghost" className="h-7 text-sky-700" onClick={() => set(key, [...draft[key], { target: "", source: "" }])} data-testid={`button-add-${key}`}>
          <Plus className="h-3.5 w-3.5 me-1" />{s.addMapping}
        </Button>
      </div>
      {draft[key].length === 0 ? <div className="rounded-md border border-dashed border-slate-200 py-3 text-center text-xs text-slate-400">{s.noMappings}</div> : (
        <div className="space-y-1.5">
          {draft[key].map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-1.5">
              <Select value={p.target || undefined} onValueChange={v => set(key, draft[key].map((x, j) => j === i ? { ...x, target: v } : x))}>
                <SelectTrigger className="h-8" data-testid={`select-${key}-target-${i}`}><SelectValue placeholder={s.targetField} /></SelectTrigger>
                <SelectContent>{fieldOpts(targetList).map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
              <span className="text-slate-400 text-xs">←</span>
              <Select value={p.source || undefined} onValueChange={v => set(key, draft[key].map((x, j) => j === i ? { ...x, source: v } : x))}>
                <SelectTrigger className="h-8" data-testid={`select-${key}-source-${i}`}><SelectValue placeholder={s.sourceField} /></SelectTrigger>
                <SelectContent>
                  {key === "headerMappings" && targetList.some(f => f.fieldKey === p.target && f.fieldType === "relation") &&
                    <SelectItem value="$source">{lang === "en" ? "Source record" : lang === "he" ? "רשומת המקור" : "Исходная запись"}</SelectItem>}
                  {fieldOpts(sourceList).map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-slate-400 hover:text-red-600" onClick={() => set(key, draft[key].filter((_, j) => j !== i))} data-testid={`button-remove-${key}-${i}`}><X className="h-3.5 w-3.5" /></Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  if (loading) return <div className="space-y-2 py-2" data-testid="transfer-config-loading">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>;
  if (loadFailed) return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 flex items-center justify-between">
      <span>{s.loadError}</span>
      <Button size="sm" variant="outline" onClick={() => { void fieldsQuery.refetch(); void relationsQuery.refetch(); void statusesQuery.refetch(); }}>{s.retry}</Button>
    </div>
  );

  return (
          <div className="space-y-5 py-1" data-testid="transfer-config-editor">
            <section className="grid gap-3 sm:grid-cols-2">
              {pick(s.transferStatus, draft.transferStatusId, v => set("transferStatusId", v), statusOpts, "select-transfer-status")}
              {!draft.wholeTransfer && pick(s.partialStatus, draft.partialStatusId, v => set("partialStatusId", v), statusOpts, "select-partial-status")}
              <label className="sm:col-span-2 flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                <Checkbox className="mt-0.5" checked={draft.wholeTransfer} data-testid="checkbox-whole-transfer"
                  onCheckedChange={v => setDraft(d => ({ ...d, wholeTransfer: v === true, partialStatusId: v === true ? "" : d.partialStatusId,
                    linePartialStatusId: v === true ? "" : d.linePartialStatusId }))} />
                <span>{s.wholeTransfer}<span className="block text-xs text-slate-500">{s.wholeTransferHint}</span></span>
              </label>
            </section>

            <section className="grid gap-3 sm:grid-cols-2 rounded-xl border border-slate-200 p-3">
              {pick(s.lineRelation, draft.lineRelationFieldKey, v => setDraft(d => ({ ...d, lineRelationFieldKey: v, positionEntityId: positionEntityFor(v) || d.positionEntityId, labelFieldKey: "", quantityFieldKey: "" })), fieldOpts(relationFields), "select-line-relation")}
              {pick(s.positionEntity, draft.positionEntityId, v => setDraft(d => ({ ...d, positionEntityId: v, labelFieldKey: "", quantityFieldKey: "", linePartialStatusId: "", lineFullStatusId: "", lineMappings: d.lineMappings.map(p => ({ ...p, source: "" })) })), entityOpts, "select-position-entity")}
              {pick(s.labelField, draft.labelFieldKey, v => set("labelFieldKey", v), fieldOpts(posFields, f => ["text", "textarea", "relation"].includes(String(f.fieldType))), "select-label-field", !posId)}
              {pick(s.quantityField, draft.quantityFieldKey, v => set("quantityFieldKey", v), fieldOpts(posFields, numeric), "select-quantity-field", !posId)}
            </section>

            <section className="grid gap-3 sm:grid-cols-2 rounded-xl border border-slate-200 p-3">
              <p className="sm:col-span-2 text-xs text-slate-500">{s.lineStatusHint}</p>
              {optPick(s.linePartialStatus, draft.linePartialStatusId, v => set("linePartialStatusId", v), posStatusOpts, "select-line-partial-status", !posId)}
              {optPick(s.lineFullStatus, draft.lineFullStatusId, v => set("lineFullStatusId", v), posStatusOpts, "select-line-full-status", !posId)}
            </section>

            <section className="grid gap-3 sm:grid-cols-2 rounded-xl border border-slate-200 p-3">
              <label className="sm:col-span-2 flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                <Checkbox className="mt-0.5" checked={toSource} data-testid="checkbox-target-is-source"
                  onCheckedChange={v => setDraft(d => ({ ...d, targetIsSource: v === true, targetEntityId: v === true ? String(entityId) : "",
                    targetStatusId: "", headerMappings: [], fileMappings: [], targetParentFieldKey: "", targetNumberFieldKey: "",
                    intermediateEntityId: "", intermediateSourceFieldKey: "", intermediateNumberFieldKey: "", intermediateMappings: [] }))} />
                <span>{s.targetIsSource}<span className="block text-xs text-slate-500">{s.targetIsSourceHint}</span></span>
              </label>
              {!toSource && pick(s.targetEntity, draft.targetEntityId, v => setDraft(d => ({ ...d, targetEntityId: v, targetStatusId: "", headerMappings: [], fileMappings: [], targetParentFieldKey: "", targetNumberFieldKey: "" })), entityOpts, "select-target-entity")}
              {pick(s.targetLineEntity, draft.targetLineEntityId, v => setDraft(d => ({ ...d, targetLineEntityId: v, lineMappings: [], headerToLineMappings: [], targetParentFieldKey: "", targetQuantityFieldKey: "" })), entityOpts, "select-target-line-entity")}
              {pick(s.targetParent, draft.targetParentFieldKey, v => set("targetParentFieldKey", v), fieldOpts(tgtLineFields, f => f.fieldType === "relation"), "select-target-parent", !tgtLineId)}
              {pick(s.targetQuantity, draft.targetQuantityFieldKey, v => set("targetQuantityFieldKey", v), fieldOpts(tgtLineFields, numeric), "select-target-quantity", !tgtLineId)}
              {!toSource && optPick(s.targetStatus, draft.targetStatusId, v => set("targetStatusId", v), tgtStatuses.map(st => ({ value: String(st.id), label: ml(st.nameJson) })), "select-target-status", !tgtId)}
            </section>

            <section className="grid gap-4 sm:grid-cols-2">
              {!toSource && mappingEditor("headerMappings", tgtFields, fields)}
              {mappingEditor("lineMappings", tgtLineFields, posFields)}
              <div className="sm:col-span-2">{mappingEditor("headerToLineMappings", tgtLineFields, fields)}</div>
            </section>

            {!toSource && <section className="space-y-2 rounded-xl border border-slate-200 p-3" data-testid="section-file-mappings">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-medium text-slate-700"><FileText className="h-3.5 w-3.5 text-sky-600" />{fs.title}</div>
                  <p className="text-xs text-slate-500">{fs.hint}</p>
                </div>
                <Button type="button" size="sm" variant="ghost" className="h-7 text-sky-700 shrink-0" disabled={!tgtId}
                  onClick={() => set("fileMappings", [...draft.fileMappings, { target: "", fieldKey: "", typeId: "", additionalFieldKeys: [], optional: false }])} data-testid="button-add-fileMappings">
                  <Plus className="h-3.5 w-3.5 me-1" />{s.addMapping}
                </Button>
              </div>
              {draft.fileMappings.length === 0 ? <div className="rounded-md border border-dashed border-slate-200 py-3 text-center text-xs text-slate-400">{s.noMappings}</div> : (
                <div className="space-y-1.5">
                  {draft.fileMappings.map((m, i) => {
                    const src = fields.find(f => f.fieldKey === m.fieldKey);
                    const types = src && src.fieldType !== "lookup" ? normalizeDocumentTypes(src.fileConfigJson) : [];
                    const patch = (p: Partial<FileMap>) => set("fileMappings", draft.fileMappings.map((x, j) => j === i ? { ...x, ...p } : x));
                    const dupTarget = !!m.target && draft.fileMappings.some((x, j) => j !== i && x.target === m.target);
                    const partial = touched && (m.target || m.fieldKey || m.typeId.trim()) && !(m.target && m.fieldKey && m.typeId.trim());
                    return (
                      <div key={i} className={`grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_1fr_auto] items-center gap-1.5 rounded-md ${partial || dupTarget ? "ring-1 ring-red-300 p-1" : ""}`} data-testid={`row-fileMapping-${i}`}>
                        <Select value={m.target || undefined} onValueChange={v => patch({ target: v })}>
                          <SelectTrigger className="h-8" data-testid={`select-fileMappings-target-${i}`}><SelectValue placeholder={fs.targetFile} /></SelectTrigger>
                          <SelectContent>{fieldOpts(tgtFields, f => f.fieldType === "file").map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                        </Select>
                        <span className="hidden sm:inline text-slate-400 text-xs">←</span>
                        <Select value={m.fieldKey || undefined} onValueChange={v => patch({ fieldKey: v, typeId: "", additionalFieldKeys: m.additionalFieldKeys.filter(k => k !== v) })}>
                          <SelectTrigger className="h-8" data-testid={`select-fileMappings-source-${i}`}><SelectValue placeholder={s.sourceField} /></SelectTrigger>
                          <SelectContent>{fieldOpts(fields, f => f.fieldType === "files" || f.fieldType === "lookup").map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                        </Select>
                        {types.length > 0 && types.some(t => t.id === m.typeId || !m.typeId) ? (
                          <Select value={m.typeId || undefined} onValueChange={v => patch({ typeId: v })}>
                            <SelectTrigger className="h-8" data-testid={`select-fileMappings-type-${i}`}><SelectValue placeholder={fs.docType} /></SelectTrigger>
                            <SelectContent>{types.map(t => <SelectItem key={t.id} value={t.id}>{t.name || t.id}</SelectItem>)}</SelectContent>
                          </Select>
                        ) : (
                          <Input className="h-8 font-mono text-xs" value={m.typeId} disabled={!m.fieldKey} placeholder={fs.typeIdPlaceholder}
                            onChange={e => patch({ typeId: e.target.value })} data-testid={`input-fileMappings-type-${i}`} />
                        )}
                        <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-slate-400 hover:text-red-600" onClick={() => set("fileMappings", draft.fileMappings.filter((_, j) => j !== i))} data-testid={`button-remove-fileMappings-${i}`}><X className="h-3.5 w-3.5" /></Button>
                        {!!m.fieldKey && (() => {
                          const extras = fields.filter(f => (f.fieldType === "files" || f.fieldType === "lookup") && f.fieldKey !== m.fieldKey);
                          if (!extras.length) return null;
                          return (
                            <div className="sm:col-span-5 flex flex-wrap items-center gap-x-3 gap-y-1 ps-1 pb-1" data-testid={`group-fileMappings-additional-${i}`}>
                              <span className="text-[11px] text-slate-500">{fs.additional}</span>
                              {extras.map(f => (
                                <label key={f.fieldKey} className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                                  <Checkbox checked={m.additionalFieldKeys.includes(f.fieldKey)}
                                    onCheckedChange={v => patch({ additionalFieldKeys: v === true ? [...m.additionalFieldKeys.filter(k => k !== f.fieldKey), f.fieldKey] : m.additionalFieldKeys.filter(k => k !== f.fieldKey) })}
                                    data-testid={`checkbox-fileMappings-additional-${i}-${f.fieldKey}`} />
                                  {ml(f.nameJson)} <span className="font-mono text-slate-400">{f.fieldKey}</span>
                                </label>
                              ))}
                            </div>
                          );
                        })()}
                        <label className="sm:col-span-5 inline-flex items-center gap-1.5 ps-1 pb-1 text-xs text-slate-600 cursor-pointer">
                          <Checkbox checked={m.optional} onCheckedChange={v => patch({ optional: v === true })} data-testid={`checkbox-fileMappings-optional-${i}`} />
                          {fs.optional}
                        </label>
                        {dupTarget && <p className="sm:col-span-5 text-[11px] text-red-600">{fs.dupTarget}</p>}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>}

            {!toSource && <section className="space-y-3 rounded-xl border border-slate-200 p-3" data-testid="section-intermediate">
              <div>
                <div className="text-sm font-medium text-slate-700">{s.intermediateTitle}</div>
                <p className="text-xs text-slate-500">{s.intermediateHint}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {optPick(s.intermediateEntity, draft.intermediateEntityId, v => setDraft(d => ({ ...d, intermediateEntityId: v, intermediateSourceFieldKey: "", intermediateNumberFieldKey: "", targetNumberFieldKey: v ? d.targetNumberFieldKey : "", intermediateMappings: [] })), entityOpts, "select-intermediate-entity")}
                <div className="space-y-1.5 min-w-0">
                  <Label className={intMissing(draft.intermediateSourceFieldKey) ? "text-red-600" : undefined}>{s.intermediateSource}</Label>
                  <Select value={draft.intermediateSourceFieldKey || undefined} onValueChange={v => set("intermediateSourceFieldKey", v)} disabled={!intId}>
                    <SelectTrigger data-testid="select-intermediate-source" className={intMissing(draft.intermediateSourceFieldKey) ? "border-red-300" : undefined}><SelectValue placeholder={s.choose} /></SelectTrigger>
                    <SelectContent>{fieldOpts(intFields, singleRelation).map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5 min-w-0">
                  <Label className={intMissing(draft.intermediateNumberFieldKey) ? "text-red-600" : undefined}>{s.intermediateNumber}</Label>
                  <Select value={draft.intermediateNumberFieldKey || undefined} onValueChange={v => set("intermediateNumberFieldKey", v)} disabled={!intId}>
                    <SelectTrigger data-testid="select-intermediate-number" className={intMissing(draft.intermediateNumberFieldKey) ? "border-red-300" : undefined}><SelectValue placeholder={s.choose} /></SelectTrigger>
                    <SelectContent>{fieldOpts(intFields, isAutoNumberField).map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                {optPick(s.targetNumber, draft.targetNumberFieldKey, v => set("targetNumberFieldKey", v), fieldOpts(tgtFields, textual), "select-target-number", !intId || !tgtId)}
              </div>
              {!!intId && mappingEditor("intermediateMappings", intFields, fields)}
            </section>}
            {touched && !config && <p className="text-xs text-red-600" data-testid="text-transfer-required">{s.required}</p>}
          </div>
  );
}

function useRefLatest<T>(v: T) {
  const r = useRef(v);
  r.current = v;
  return r;
}

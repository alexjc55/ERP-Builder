import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  useGetTransferPreview,
  getGetTransferPreviewQueryKey,
  useCreateRecordTransfer,
  useGetTransferPolicy,
  getGetTransferPolicyQueryKey,
  useGetProjectDocuments,
  getGetProjectDocumentsQueryKey,
  useListEntityFields,
  getListEntityFieldsQueryKey,
  useGetRecord,
  getGetRecordQueryKey,
  checkRecordStatusDocuments,
  updateRecord,
  type EntityRecord,
  type RecordTransferResult,
  type TransferLine,
} from "@workspace/api-client-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeFileEntries } from "@/lib/multiFiles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { AlertTriangle, ArrowRightLeft, CheckCircle2, CircleAlert, FileText, History, Loader2, PackageCheck, RefreshCw, WifiOff } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useLang, useML } from "@/lib/i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { projectDocStrings, currentRevision, revisionName } from "@/lib/projectDocuments";
import { invalidateEntityActivity } from "@/lib/activityQueries";
import {
  transferStrings, isTransferStatus, newRequestKey, errorStatus, errorMessage,
} from "@/lib/recordTransfer";

type Draft = Record<number, { on: boolean; qty: string }>;
type FileChoice = { targetFieldKey: string; label: string; required: boolean; choices: { key: string; name: string }[] };
const NO_FILE = "__none__";
type Banner = { kind: "conflict" | "network" | "error"; text: string } | null;

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));

export function RecordTransferDialog({
  open, entityId, recordId, recordLabel, pageId, onClose, onTransferred, renderFilesInput,
}: {
  /** Renders the record's own multi-file field editor so missing documents can be uploaded here. */
  renderFilesInput?: (fieldKey: string, value: unknown, onChange: (v: unknown) => void, record: EntityRecord) => ReactNode;
  open: boolean;
  entityId: number;
  recordId: number | null;
  recordLabel?: string;
  pageId?: number;
  onClose: () => void;
  onTransferred?: (result: RecordTransferResult) => void;
}) {
  const { lang } = useLang();
  const s = transferStrings(lang);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const id = recordId ?? 0;
  const params = pageId != null ? { pageId } : undefined;
  const previewKey = getGetTransferPreviewQueryKey(id, params);
  const preview = useGetTransferPreview(id, params, {
    query: { enabled: open && !!recordId, queryKey: previewKey, staleTime: 0, refetchOnMount: "always", gcTime: 0, retry: false },
  });
  const create = useCreateRecordTransfer();
  const [draft, setDraft] = useState<Draft>({});
  const [banner, setBanner] = useState<Banner>(null);
  const ml = useML();
  const ds = projectDocStrings(lang);
  const policyQ = useGetTransferPolicy(entityId, {
    query: { enabled: open && !!entityId, queryKey: getGetTransferPolicyQueryKey(entityId), staleTime: 30_000, retry: false },
  });
  const targetEntityId = policyQ.data?.config?.targetEntityId ?? 0;
  const targetFieldsQ = useListEntityFields(targetEntityId, {
    query: { enabled: open && !!targetEntityId, queryKey: getListEntityFieldsQueryKey(targetEntityId), retry: false },
  });
  const docsQ = useGetProjectDocuments(id, {
    query: { enabled: open && !!recordId, queryKey: getGetProjectDocumentsQueryKey(id), refetchInterval: 30_000, retry: false },
  });
  const [docSel, setDocSel] = useState<Record<string, number>>({});
  const [fileSel, setFileSel] = useState<Record<string, string>>({});
  const fileChoices: FileChoice[] = useMemo(() => (preview.data as { fileChoices?: FileChoice[] } | undefined)?.fileChoices ?? [], [preview.data]);
  const fileChoiceKeys = useMemo(() => new Set(fileChoices.map(c => c.targetFieldKey)), [fileChoices]);
  // Generic file mappings own their destination: legacy document picker must not target the same field.
  const targetFileFields = (targetFieldsQ.data ?? []).filter(f => f.fieldType === "file" && !fileChoiceKeys.has(f.fieldKey));
  const selectableDocs = (docsQ.data?.documents ?? []).filter(d => !d.archived && d.currentRevisionId != null);
  const docsEnabled = !!docsQ.data?.enabled;
  const keyRef = useRef<{ sig: string; key: string } | null>(null);
  const initTag = useRef<string | null>(null);

  const data = preview.data;
  // Documents the transfer status requires: shown with their files, missing ones can be uploaded here.
  const docStatusId = policyQ.data?.config?.transferStatusId ?? 0;
  const recordQ = useGetRecord(id, { query: { enabled: open && !!recordId, queryKey: getGetRecordQueryKey(id), staleTime: 0, retry: false } });
  const docsCheckQ = useQuery({
    queryKey: ["transfer-status-documents", id, docStatusId, data?.version ?? 0, pageId ?? null],
    enabled: open && !!recordId && !!docStatusId && !!data,
    queryFn: () => checkRecordStatusDocuments(id, { statusId: docStatusId, ...(pageId != null ? { pageId } : {}) }),
    staleTime: 0, gcTime: 0, retry: false,
  });
  const uploadKey = docsCheckQ.data?.uploadFieldKey ?? null;
  const record = recordQ.data;
  const originalFiles = uploadKey && record ? record.valuesJson?.[uploadKey] : undefined;
  const [files, setFiles] = useState<unknown>(undefined);
  const [filesTouched, setFilesTouched] = useState(false);
  useEffect(() => { if (!filesTouched) setFiles(originalFiles); }, [originalFiles, filesTouched]);
  useEffect(() => { if (!open) { setFiles(undefined); setFilesTouched(false); } }, [open]);
  const filesChanged = filesTouched && JSON.stringify(files ?? null) !== JSON.stringify(originalFiles ?? null);
  const localDocs = useMemo(() => {
    const byType = new Map<string, string[]>();
    if (!filesChanged) return byType;
    const before = new Set(normalizeFileEntries(originalFiles).map(e => e.id));
    for (const e of normalizeFileEntries(files)) {
      if (before.has(e.id) || !e.typeId) continue;
      const name = (e.file as { name?: string })?.name ?? "file";
      byType.set(e.typeId, [...(byType.get(e.typeId) ?? []), name]);
    }
    return byType;
  }, [files, originalFiles, filesChanged]);
  const docRows = (docsCheckQ.data?.requirements ?? []).map(r => {
    const added = localDocs.get(r.typeId) ?? [];
    return { ...r, saved: r.files ?? [], added, present: r.count > 0 || added.length > 0 };
  });
  const missingDocs = docRows.filter(r => !r.present);
  const [savingFiles, setSavingFiles] = useState(false);
  useEffect(() => {
    if (!open) { initTag.current = null; keyRef.current = null; setBanner(null); setDraft({}); setDocSel({}); setFileSel({}); return; }
    if (!data) return;
    const tag = `${data.recordId}:${data.version}:${data.policyRevision}`;
    if (initTag.current === tag) return;
    initTag.current = tag;
    setDraft(prev => {
      const next: Draft = {};
      for (const l of data.lines) {
        const old = prev[l.id];
        const oldQty = old ? Number(old.qty) : NaN;
        const qty = old && Number.isFinite(oldQty) ? Math.min(oldQty, l.remaining) : l.remaining;
        next[l.id] = { on: l.remaining > 0 && (old ? old.on : true), qty: l.remaining > 0 ? fmt(Math.max(0, qty)) : "0" };
      }
      return next;
    });
    // Reinitialize file choices: keep a still-valid prior pick, auto-select a sole candidate.
    const fc = (data as { fileChoices?: FileChoice[] }).fileChoices ?? [];
    setFileSel(prev => {
      const next: Record<string, string> = {};
      for (const c of fc) {
        const old = prev[c.targetFieldKey];
        if (old && c.choices.some(x => x.key === old)) next[c.targetFieldKey] = old;
        else if (c.choices.length === 1) next[c.targetFieldKey] = c.choices[0].key;
      }
      return next;
    });
  }, [open, data]);
  const missingFiles = fileChoices.filter(c => c.required && !fileSel[c.targetFieldKey]);
  const ambiguousFiles = fileChoices.filter(c => !c.required && c.choices.length > 1 && fileSel[c.targetFieldKey] === undefined);

  const lines: TransferLine[] = data?.lines ?? [];
  const restoreOnly=lines.length>0 && lines.every(l=>l.remaining===0) && (data?.transfers.length??0)>0;
  const restoreText=lang==="en"?"Restore transferred status":lang==="he"?"שחזור סטטוס ההעברה":"Вернуть статус передачи";
  const restoreHint=lang==="en"?"All positions were already transferred. Only the status will be restored; no orders, items or documents will be created.":lang==="he"?"כל הפריטים כבר הועברו. רק הסטטוס ישוחזר, ללא יצירת הזמנות, פריטים או מסמכים.":"Все позиции уже переданы. Будет восстановлен только статус — без повторного создания заказов, изделий и документов.";
  const open_ = lines.filter(l => l.remaining > 0);
  const whole = policyQ.data?.config?.wholeTransfer === true;
  const payloadLines = useMemo(() => whole ? lines.filter(l => l.remaining > 0).map(l => ({ id: l.id, quantity: l.remaining })) : lines
    .filter(l => draft[l.id]?.on && l.remaining > 0)
    .map(l => ({ id: l.id, quantity: Number(draft[l.id].qty) }))
    .filter(l => Number.isFinite(l.quantity) && l.quantity > 0), [lines, draft, whole]);
  const invalidQty = !whole && lines.some(l => {
    const d = draft[l.id];
    if (!d?.on || l.remaining <= 0) return false;
    const q = Number(d.qty);
    return !Number.isFinite(q) || q <= 0 || q > l.remaining;
  });

  const setLine = (lineId: number, patch: Partial<{ on: boolean; qty: string }>) =>
    setDraft(prev => ({ ...prev, [lineId]: { ...(prev[lineId] ?? { on: false, qty: "0" }), ...patch } }));

  const fillAll = () => setDraft(Object.fromEntries(lines.map(l => [l.id, { on: l.remaining > 0, qty: fmt(l.remaining) }])));
  const clearAll = () => setDraft(Object.fromEntries(lines.map(l => [l.id, { on: false, qty: fmt(l.remaining) }])));

  const submit = async () => {
    if (!data || !recordId || create.isPending || savingFiles) return;
    if (!restoreOnly && missingDocs.length > 0) {
      setBanner({ kind: "error", text: `${docStr.missing}: ${missingDocs.map(r => r.name).join(", ")}` });
      return;
    }
    if (!restoreOnly && (payloadLines.length === 0 || invalidQty)) { setBanner({ kind: "error", text: s.selectSomething }); return; }
    if (!restoreOnly && missingFiles.length > 0) {
      setBanner({ kind: "error", text: `${fileStr.missing}: ${missingFiles.map(c => c.label).join(", ")}` });
      return;
    }
    if (!restoreOnly && ambiguousFiles.length > 0) {
      setBanner({ kind: "error", text: `${fileStr.choose}: ${ambiguousFiles.map(c => c.label).join(", ")}` });
      return;
    }
    const sel = Object.fromEntries(Object.entries(fileSel).filter(([k, v]) => v && v !== NO_FILE && fileChoiceKeys.has(k)));
    const legacy = Object.fromEntries(Object.entries(docSel).filter(([k]) => !fileChoiceKeys.has(k)));
    let version = data.version;
    if (!restoreOnly && filesChanged && uploadKey) {
      // Attach the newly uploaded documents first, then transfer against the new version.
      setSavingFiles(true);
      try {
        const saved = await updateRecord(recordId, { valuesJson: { [uploadKey]: files }, expectedVersion: data.version, ...(pageId != null ? { pageId } : {}) });
        version = saved.version;
        setFilesTouched(false);
        queryClient.setQueryData(getGetRecordQueryKey(recordId), saved);
        queryClient.invalidateQueries({ queryKey: [`/api/entities/${entityId}/records`] });
      } catch (err) {
        setBanner({ kind: "error", text: errorMessage(err) ?? s.error });
        return;
      } finally { setSavingFiles(false); }
    }
    const body = {
      expectedVersion: version,
      policyRevision: data.policyRevision,
      ...(pageId != null ? { pageId } : {}),
      lines: restoreOnly ? [] : payloadLines,
      ...(restoreOnly ? {restoreStatusOnly:true} : {}),
      ...(!restoreOnly && Object.keys(legacy).length > 0 ? { documentSelections: legacy } : {}),
      ...(!restoreOnly && Object.keys(sel).length > 0 ? { fileSelections: sel } : {}),
    };
    // Same payload -> reuse key (safe network retry). Changed payload -> fresh key.
    const sig = JSON.stringify([recordId, body]);
    if (!keyRef.current || keyRef.current.sig !== sig) keyRef.current = { sig, key: newRequestKey() };
    const requestKey = keyRef.current.key;
    setBanner(null);
    create.mutate({ id: recordId, data: { requestKey, ...body } as Parameters<typeof create.mutate>[0]["data"] }, {
      onSuccess: result => {
        keyRef.current = null;
        queryClient.invalidateQueries({ queryKey: [`/api/entities/${entityId}/records`] });
        queryClient.invalidateQueries({ queryKey: [`/api/entities/${result.targetEntityId}/records`] });
        queryClient.invalidateQueries({ queryKey: [`/api/records/${recordId}`] });
        queryClient.invalidateQueries({ queryKey: [`/api/records/${recordId}/transfer-preview`] });
        // Source positions changed status (partial/full): reload embedded related tables and child lists.
        queryClient.invalidateQueries({ queryKey: ["card-related-table"] });
        queryClient.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).startsWith("/api/records/") });
        void invalidateEntityActivity(queryClient, entityId);
        toast({ title: restoreOnly ? restoreText : result.partial ? s.successPartial : s.successFull });
        onTransferred?.(result);
        onClose();
      },
      onError: err => {
        const status = errorStatus(err);
        if (status == null) {
          // Keep key: retrying the same payload is idempotent.
          setBanner({ kind: "network", text: s.networkError });
        } else if (status === 409 || status === 412) {
          setBanner({ kind: "conflict", text: s.conflictPreview });
          void preview.refetch();
        } else {
          setBanner({ kind: "error", text: errorMessage(err) ?? s.error });
        }
      },
    });
  };

  const busy = create.isPending || savingFiles;
  const docStr = lang === "en"
    ? { title: "Documents for this status", missing: "Upload the required documents", present: "attached", absent: "missing", added: "will be attached", upload: "Upload missing documents", noUpload: "Upload them in the record card." }
    : lang === "he"
    ? { title: "מסמכים לסטטוס זה", missing: "יש להעלות את המסמכים הנדרשים", present: "מצורף", absent: "חסר", added: "יצורף", upload: "העלאת מסמכים חסרים", noUpload: "יש להעלות אותם בכרטיס הרשומה." }
    : { title: "Документы для передачи", missing: "Загрузите обязательные документы", present: "приложен", absent: "нет", added: "будет приложен", upload: "Загрузить недостающие документы", noUpload: "Загрузите их в карточке записи." };
  const ids = lang === "he"
    ? { source: "מסמך מקור", target: "מסמך שנוצר", unavailable: "המספר אינו זמין" }
    : lang === "en"
    ? { source: "Source document", target: "Created document", unavailable: "Number unavailable" }
    : { source: "Исходный документ", target: "Созданный документ", unavailable: "Номер недоступен" };
  const fileStr = lang === "en"
    ? { title: "Files to carry over", missing: "Choose a file for required fields", choose: "Choose a file or explicitly skip", none: "Do not transfer", pick: "Choose a file", required: "required", empty: "No files available" }
    : lang === "he"
    ? { title: "קבצים להעברה", missing: "יש לבחור קובץ לשדות חובה", choose: "יש לבחור קובץ או לדלג במפורש", none: "לא להעביר", pick: "בחירת קובץ", required: "חובה", empty: "אין קבצים זמינים" }
    : { title: "Файлы для переноса", missing: "Выберите файл для обязательных полей", choose: "Выберите файл или явно пропустите", none: "Не переносить", pick: "Выберите файл", required: "обязательно", empty: "Нет доступных файлов" };
  return (
    <Dialog open={open} onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <DialogContent className="flex flex-col w-[calc(100vw-2rem)] max-w-3xl max-h-[calc(100dvh-2rem)] p-0 gap-0 overflow-hidden" data-testid="record-transfer-dialog">
        <div className="shrink-0 px-6 pt-6 pb-4 border-b border-slate-100 bg-gradient-to-b from-sky-50/70 to-transparent">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-800">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-white"><ArrowRightLeft className="h-4 w-4" /></span>
              {s.dialogTitle}
              {recordLabel && !/^#\d+$/.test(recordLabel.trim()) && <span className="text-slate-400 font-normal truncate">· {recordLabel}</span>}
            </DialogTitle>
            <DialogDescription>{whole ? s.dialogDescWhole : s.dialogDesc}</DialogDescription>
          </DialogHeader>
          {data && (
            <div className="mt-3 text-sm text-slate-700" data-testid="transfer-source-number">
              {ids.source}: <b>{data.sourceNumber || ids.unavailable}</b>
            </div>
          )}
        </div>

        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-4 space-y-4" data-testid="transfer-scroll-content">
          {banner && (
            <div role="alert" data-testid={`transfer-banner-${banner.kind}`} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${banner.kind === "network" ? "border-amber-200 bg-amber-50 text-amber-800" : banner.kind === "conflict" ? "border-orange-200 bg-orange-50 text-orange-800" : "border-red-200 bg-red-50 text-red-700"}`}>
              {banner.kind === "network" ? <WifiOff className="h-4 w-4 mt-0.5 shrink-0" /> : <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />}
              <span>{banner.text}</span>
            </div>
          )}

          {preview.isLoading || (preview.isFetching && !data) ? (
            <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
          ) : preview.isError && !data ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 flex items-center justify-between gap-3">
              <span>{errorMessage(preview.error) ?? s.loadError}</span>
              <Button size="sm" variant="outline" onClick={() => void preview.refetch()} data-testid="button-transfer-preview-retry"><RefreshCw className="h-3.5 w-3.5 me-1.5" />{s.retry}</Button>
            </div>
          ) : lines.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500">{s.noLines}</div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                {open_.length === 0
                  ? <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700"><PackageCheck className="h-4 w-4 shrink-0" />{restoreOnly ? restoreHint : s.nothingLeft}</span>
                  : whole ? <span className="text-sm text-slate-600" data-testid="text-whole-transfer">{s.wholeNote}</span>
                  : <span className="text-xs text-slate-500">{payloadLines.length} / {open_.length}</span>}
                {!whole && <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" onClick={fillAll} disabled={busy || open_.length === 0} data-testid="button-transfer-all-remaining">{s.allRemaining}</Button>
                  <Button size="sm" variant="ghost" onClick={clearAll} disabled={busy} data-testid="button-transfer-clear">{s.clear}</Button>
                </div>}
              </div>
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-slate-500 text-xs">
                    <tr>
                      {!whole && <th className="w-10 px-3 py-2" />}
                      <th className="px-3 py-2 text-start font-medium">{s.position}</th>
                      <th className="px-3 py-2 text-end font-medium">{s.quantity}</th>
                      {!whole && <><th className="px-3 py-2 text-end font-medium">{s.allocated}</th>
                      <th className="px-3 py-2 text-end font-medium">{s.remaining}</th>
                      <th className="px-3 py-2 text-end font-medium w-32">{s.toTransfer}</th></>}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map(l => {
                      const d = draft[l.id];
                      const done = l.remaining <= 0;
                      const q = Number(d?.qty);
                      const bad = !!d?.on && !done && (!Number.isFinite(q) || q <= 0 || q > l.remaining);
                      const pct = l.quantity > 0 ? Math.min(100, (l.allocated / l.quantity) * 100) : 0;
                      if (whole) return (
                        <tr key={l.id} className={`border-t border-slate-100 ${done ? "text-slate-400" : ""}`} data-testid={`row-transfer-line-${l.id}`}>
                          <td className="px-3 py-2"><div className="truncate max-w-[360px]">{l.label || `#${l.id}`}</div></td>
                          <td className="px-3 py-2 text-end font-mono tabular-nums">{fmt(l.quantity)}</td>
                        </tr>
                      );
                      return (
                        <tr key={l.id} className={`border-t border-slate-100 ${done ? "text-slate-400" : ""}`} data-testid={`row-transfer-line-${l.id}`}>
                          <td className="px-3 py-2 text-center">
                            <Checkbox checked={!!d?.on && !done} disabled={done || busy} onCheckedChange={v => setLine(l.id, { on: v === true })} data-testid={`checkbox-transfer-line-${l.id}`} />
                          </td>
                          <td className="px-3 py-2">
                            <div className="truncate max-w-[260px]">{l.label || `#${l.id}`}</div>
                            <div className="mt-1 h-1 w-full max-w-[160px] rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-sky-500" style={{ width: `${pct}%` }} /></div>
                          </td>
                          <td className="px-3 py-2 text-end font-mono tabular-nums">{fmt(l.quantity)}</td>
                          <td className="px-3 py-2 text-end font-mono tabular-nums">{fmt(l.allocated)}</td>
                          <td className="px-3 py-2 text-end font-mono tabular-nums font-medium">{fmt(l.remaining)}</td>
                          <td className="px-3 py-2">
                            <Input
                              type="number" inputMode="decimal" min={0} max={l.remaining} step="any"
                              value={done ? "0" : d?.qty ?? ""} disabled={done || busy || !d?.on}
                              aria-invalid={bad}
                              className={`h-8 text-end font-mono ${bad ? "border-red-400 focus-visible:ring-red-300" : ""}`}
                              onChange={e => setLine(l.id, { qty: e.target.value })}
                              onBlur={() => { if (Number.isFinite(q) && q > l.remaining) setLine(l.id, { qty: fmt(l.remaining) }); }}
                              data-testid={`input-transfer-qty-${l.id}`}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {data && (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500"><History className="h-3.5 w-3.5" />{s.previousTransfers}</div>
              {data.transfers.length === 0 ? <div className="text-xs text-slate-400">{s.noTransfers}</div> : (
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs" data-testid="list-previous-transfers">
                  {data.transfers.map(tr => (
                    <li key={tr.id} className="flex items-center justify-between px-3 py-1.5">
                      <span className="text-slate-700">{data.sourceNumber || ids.unavailable} → {ids.target}: <b>{tr.targetNumber || ids.unavailable}</b></span>
                      <span className="text-slate-400">{new Date(tr.createdAt).toLocaleString(lang === "he" ? "he-IL" : lang === "en" ? "en-GB" : "ru-RU")}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {open && !restoreOnly && docRows.length > 0 && (
          <div className="px-6 pb-4 -mt-2 max-h-[45dvh] overflow-y-auto" data-testid="transfer-status-documents">
            <div className={`rounded-xl border p-3 space-y-2 ${missingDocs.length ? "border-red-200 bg-red-50/30" : "border-emerald-200 bg-emerald-50/30"}`}>
              <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500"><FileText className="h-3.5 w-3.5" />{docStr.title}</div>
              <ul className="space-y-1.5">
                {docRows.map(r => (
                  <li key={r.typeId} className="rounded-md border border-slate-200 bg-white px-3 py-2" data-testid={`transfer-document-${r.typeId}`}>
                    <div className="flex items-center gap-2">
                      {r.present ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> : <CircleAlert className="h-4 w-4 shrink-0 text-red-500" />}
                      <span className="text-sm font-medium text-slate-800">{r.name}</span>
                      <span className={`text-xs ${r.present ? "text-emerald-700" : "text-red-600"}`}>{r.present ? docStr.present : docStr.absent}</span>
                    </div>
                    {(r.saved.length > 0 || r.added.length > 0) && (
                      <ul className="mt-1 ms-6 space-y-0.5 text-xs text-slate-600">
                        {r.saved.map((n, i) => <li key={`s${i}`} className="truncate">{n}</li>)}
                        {r.added.map((n, i) => <li key={`a${i}`} className="truncate text-sky-700">{n} · {docStr.added}</li>)}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
              {(missingDocs.length > 0 || filesChanged) && uploadKey && record && renderFilesInput && (
                <div className="pt-1" data-testid="transfer-documents-upload">
                  <div className="mb-1.5 text-sm font-medium text-slate-700">{docStr.upload}</div>
                  {renderFilesInput(uploadKey, files, v => { setFilesTouched(true); setFiles(v); }, record)}
                </div>
              )}
              {missingDocs.length > 0 && (!uploadKey || !renderFilesInput) && <p className="text-xs text-red-600">{docStr.noUpload}</p>}
            </div>
          </div>
        )}

        {open && !restoreOnly && fileChoices.length > 0 && (
          <div className="px-6 pb-4 -mt-2" data-testid="transfer-file-choices">
            <div className="rounded-xl border border-sky-100 bg-sky-50/40 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500"><FileText className="h-3.5 w-3.5" />{fileStr.title}</div>
              {fileChoices.map(c => {
                const v = fileSel[c.targetFieldKey];
                const bad = c.required && !v;
                return (
                  <div key={c.targetFieldKey} className="grid grid-cols-1 sm:grid-cols-[1fr_2fr] items-center gap-2" data-testid={`row-file-choice-${c.targetFieldKey}`}>
                    <span className={`text-sm truncate ${bad ? "text-red-600" : "text-slate-700"}`}>
                      {c.label}{c.required && <span className="ms-1 text-[11px] text-red-500">· {fileStr.required}</span>}
                    </span>
                    {c.choices.length === 0 && c.required ? (
                      <span className="text-xs text-red-600" data-testid={`text-file-choice-empty-${c.targetFieldKey}`}>{fileStr.empty}</span>
                    ) : (
                      <Select value={v ?? ""} disabled={busy} onValueChange={nv => setFileSel(prev => ({ ...prev, [c.targetFieldKey]: nv }))}>
                        <SelectTrigger className={`h-8 ${bad ? "border-red-300" : ""}`} data-testid={`select-file-choice-${c.targetFieldKey}`}><SelectValue placeholder={fileStr.pick} /></SelectTrigger>
                        <SelectContent>
                          {!c.required && <SelectItem value={NO_FILE}>{fileStr.none}</SelectItem>}
                          {c.choices.map(x => <SelectItem key={x.key} value={x.key}>{x.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {open && !restoreOnly && docsEnabled && !policyQ.data?.config?.targetIsSource && (
          <div className="px-6 pb-4 -mt-2" data-testid="transfer-document-selections">
            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500"><FileText className="h-3.5 w-3.5" />{ds.transferDocs}</div>
              <p className="text-xs text-slate-400">{ds.transferDocsHint}</p>
              {targetFieldsQ.isLoading || docsQ.isLoading ? <Skeleton className="h-8 w-full" />
                : targetFieldsQ.isError || docsQ.isError ? (
                  <div role="alert" className="flex items-center justify-between gap-2 text-xs text-red-600">
                    <span>{errorMessage(targetFieldsQ.error ?? docsQ.error) ?? ds.loadError}</span>
                    <Button size="sm" variant="outline" onClick={() => { void targetFieldsQ.refetch(); void docsQ.refetch(); }} data-testid="button-transfer-docs-retry">{ds.retry}</Button>
                  </div>
                ) : targetFileFields.length === 0 ? <p className="text-xs text-slate-500">{ds.noFileFields}</p>
                : selectableDocs.length === 0 ? <p className="text-xs text-slate-500">{ds.noDocs}</p>
                : targetFileFields.map(f => (
                  <div key={f.id} className="grid grid-cols-1 sm:grid-cols-[1fr_2fr] items-center gap-2">
                    <span className="text-sm text-slate-700 truncate">{ml(f.nameJson)} <span className="font-mono text-xs text-slate-400">({f.fieldKey})</span></span>
                    <Select value={docSel[f.fieldKey] != null ? String(docSel[f.fieldKey]) : "none"} disabled={busy}
                      onValueChange={v => setDocSel(prev => { const n = { ...prev }; if (v === "none") delete n[f.fieldKey]; else n[f.fieldKey] = Number(v); return n; })}>
                      <SelectTrigger className="h-8" data-testid={`select-transfer-doc-${f.fieldKey}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">{ds.notSelected}</SelectItem>
                        {selectableDocs.map(d => {
                          const cur = currentRevision(d);
                          return <SelectItem key={d.id} value={String(d.currentRevisionId)}>{d.title}{d.type ? ` · ${d.type}` : ""}{cur ? ` — ${revisionName(cur)}` : ""}</SelectItem>;
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
            </div>
          </div>
        )}

        <DialogFooter className="shrink-0 px-6 py-4 border-t border-slate-100 bg-slate-50/60">
          <Button variant="outline" onClick={onClose} disabled={busy} data-testid="button-transfer-cancel">{s.cancel}</Button>
          <Button
            className="bg-sky-600 hover:bg-sky-700 min-w-[120px]"
            onClick={() => void submit()}
            disabled={busy || !data || preview.isFetching || docsCheckQ.isFetching || (!restoreOnly && (payloadLines.length === 0 || invalidQty || missingFiles.length > 0 || ambiguousFiles.length > 0 || missingDocs.length > 0))}
            data-testid="button-transfer-submit"
          >
            {busy ? <><Loader2 className="h-4 w-4 me-1.5 animate-spin" />{s.submitting}</> : <><ArrowRightLeft className="h-4 w-4 me-1.5" />{restoreOnly ? restoreText : s.submit}</>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Gate for status changes. `intercepts(statusId)` tells callers whether the
 * change must open the transfer dialog instead of updating the record. When the
 * policy is absent/disabled/unreadable, nothing is intercepted.
 */
export function useRecordTransferGate(entityId: number, pageId: number | undefined, onTransferred?: (r: RecordTransferResult) => void,
  renderFilesInput?: (fieldKey: string, value: unknown, onChange: (v: unknown) => void, record: EntityRecord) => ReactNode) {
  const policy = useGetTransferPolicy(entityId, {
    query: { enabled: !!entityId, queryKey: getGetTransferPolicyQueryKey(entityId), staleTime: 30_000, retry: false },
  });
  const config = policy.data?.config ?? null;
  const [target, setTarget] = useState<{ id: number; label?: string } | null>(null);
  const cbRef = useRef(onTransferred);
  cbRef.current = onTransferred;
  const intercepts = useCallback((nextStatusId: number | null | undefined) => isTransferStatus(config, nextStatusId), [config]);
  const openTransfer = useCallback((recordId: number, label?: string) => setTarget({ id: recordId, label }), []);
  const element: ReactNode = (
    <RecordTransferDialog
      open={!!target}
      entityId={entityId}
      recordId={target?.id ?? null}
      recordLabel={target?.label}
      pageId={pageId}
      onClose={() => setTarget(null)}
      onTransferred={r => cbRef.current?.(r)}
      renderFilesInput={renderFilesInput}
    />
  );
  return { config, intercepts, openTransfer, element };
}

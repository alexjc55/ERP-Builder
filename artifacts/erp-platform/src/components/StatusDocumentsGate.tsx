import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { checkRecordStatusDocuments, updateRecord, type EntityRecord, type Status, type StatusDocumentsCheck } from "@workspace/api-client-react";
import { CheckCircle2, CircleAlert, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useLang } from "@/lib/i18n";
import { normalizeFileEntries } from "@/lib/multiFiles";

/**
 * Gate for statuses with required documents. Callers ask `requires(statusId)`;
 * when true they hand the change to `open()`, which checks the record, writes
 * the status directly when everything is present, or lets the user upload the
 * missing documents (and explicitly skip the skippable ones) and commits the
 * files and the status in one update. The server enforces the same rule.
 */
type Target = { record: EntityRecord; statusId: number; onDone?: (saved: EntityRecord) => void };

function strings(lang: string) {
  if (lang === "en") return {
    title: "Documents required", desc: "This status requires the documents below. Upload them here or continue without the ones that may be skipped.",
    present: "present", missing: "missing", skip: "Continue without it", upload: "Upload documents", save: "Change status",
    cancel: "Cancel", checking: "Checking documents…", error: "Status not changed",
    fieldsTitle: "Fill in the fields", fieldsDesc: "This status requires the fields below to be filled.", fieldsHead: "Required fields",
  };
  if (lang === "he") return {
    title: "נדרשים מסמכים", desc: "סטטוס זה דורש את המסמכים הבאים. יש להעלות אותם כאן או להמשיך בלי אלה שניתן לדלג עליהם.",
    present: "קיים", missing: "חסר", skip: "להמשיך בלעדיו", upload: "העלאת מסמכים", save: "שינוי סטטוס",
    cancel: "ביטול", checking: "בודק מסמכים…", error: "הסטטוס לא שונה",
    fieldsTitle: "יש למלא שדות", fieldsDesc: "סטטוס זה דורש למלא את השדות הבאים.", fieldsHead: "שדות חובה",
  };
  return {
    title: "Нужны документы", desc: "Для этого статуса нужны документы ниже. Загрузите их здесь или продолжите без тех, которые можно пропустить.",
    present: "есть", missing: "нет", skip: "Продолжить без него", upload: "Загрузить документы", save: "Сменить статус",
    cancel: "Отмена", checking: "Проверка документов…", error: "Статус не изменён",
    fieldsTitle: "Заполните поля", fieldsDesc: "Для этого статуса нужно заполнить поля ниже.", fieldsHead: "Обязательные поля",
  };
}

function errorText(err: unknown): string | undefined {
  const data = (err as { data?: { error?: unknown } })?.data;
  if (data && typeof data.error === "string") return data.error;
  const msg = (err as { message?: unknown })?.message;
  return typeof msg === "string" ? msg : undefined;
}

export function useStatusDocumentsGate({ statuses, pageId, renderFilesInput, onSaved }: {
  statuses: Status[];
  pageId?: number;
  /** Renders the editor of one record field (multi-file uploads and required status fields). */
  renderFilesInput: (fieldKey: string, value: unknown, onChange: (v: unknown) => void, record: EntityRecord) => ReactNode;
  onSaved?: (saved: EntityRecord) => void;
}) {
  const { lang } = useLang();
  const s = strings(lang);
  const { toast } = useToast();
  const [target, setTarget] = useState<Target | null>(null);
  const [check, setCheck] = useState<StatusDocumentsCheck | null>(null);
  const [files, setFiles] = useState<unknown>(undefined);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [fieldValues, setFieldValues] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const savedRef = useRef(onSaved);
  savedRef.current = onSaved;

  const requires = useCallback((statusId: number | null | undefined) => {
    if (statusId == null) return false;
    const st = statuses.find(x => x.id === statusId);
    return !!st?.requiredDocumentsJson?.length || !!st?.requiredFieldKeysJson?.length;
  }, [statuses]);

  const close = () => { setTarget(null); setCheck(null); setFiles(undefined); setSkip(new Set()); setFieldValues({}); setBusy(false); };

  const commit = useCallback(async (t: Target, values: Record<string, unknown> | undefined, skipIds: string[]) => {
    setBusy(true);
    try {
      const saved = await updateRecord(t.record.id, {
        statusId: t.statusId, pageId, expectedVersion: t.record.version,
        ...(values ? { valuesJson: values } : {}),
        ...(skipIds.length ? { skipDocumentTypeIds: skipIds } : {}),
      });
      close();
      t.onDone?.(saved);
      savedRef.current?.(saved);
    } catch (err) {
      setBusy(false);
      toast({ title: s.error, description: errorText(err), variant: "destructive" });
    }
  }, [pageId, s.error, toast]);

  const open = useCallback(async (record: EntityRecord, statusId: number, onDone?: (saved: EntityRecord) => void) => {
    const t = { record, statusId, onDone };
    setBusy(true);
    try {
      const result = await checkRecordStatusDocuments(record.id, { statusId, pageId });
      if (result.requirements.every(r => r.count > 0) && !(result.missingFields ?? []).length) {
        await commit(t, undefined, []);
        return;
      }
      setTarget(t);
      setCheck(result);
      setFiles(result.uploadFieldKey ? record.valuesJson?.[result.uploadFieldKey] : undefined);
      setSkip(new Set());
      setFieldValues({});
      setBusy(false);
    } catch (err) {
      setBusy(false);
      toast({ title: s.error, description: errorText(err), variant: "destructive" });
    }
  }, [pageId, commit, s.error, toast]);

  const original = target && check?.uploadFieldKey ? target.record.valuesJson?.[check.uploadFieldKey] : undefined;
  const localTypes = useMemo(() => new Set(normalizeFileEntries(files).filter(e => !!e.file).map(e => e.typeId)), [files]);
  const rows = (check?.requirements ?? []).map(r => ({ ...r, present: r.count > 0 || localTypes.has(r.typeId) }));
  const missingFields = check?.missingFields ?? [];
  const isBlank = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
  const fieldsReady = missingFields.every(f => !isBlank(fieldValues[f.fieldKey]));
  const ready = fieldsReady && rows.every(r => r.present || (r.allowSkip && skip.has(r.typeId)));
  const onlyFields = rows.length === 0;
  const changedValues = (): Record<string, unknown> | undefined => {
    const out: Record<string, unknown> = {};
    if (filesChanged && check?.uploadFieldKey) out[check.uploadFieldKey] = files;
    for (const f of missingFields) out[f.fieldKey] = fieldValues[f.fieldKey];
    return Object.keys(out).length ? out : undefined;
  };
  const filesChanged = JSON.stringify(files ?? null) !== JSON.stringify(original ?? null);

  const element: ReactNode = (
    <>
      {busy && !target && (
        <div className="fixed bottom-4 end-4 z-50 flex items-center gap-2 rounded-md border bg-white px-3 py-2 text-sm shadow" data-testid="status-documents-checking">
          <Loader2 className="h-4 w-4 animate-spin" /> {s.checking}
        </div>
      )}
      <Dialog open={!!target} onOpenChange={o => { if (!o && !busy) close(); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="dialog-status-documents">
          <DialogHeader>
            <DialogTitle>{onlyFields ? s.fieldsTitle : s.title}</DialogTitle>
            <DialogDescription>{onlyFields ? s.fieldsDesc : s.desc}</DialogDescription>
          </DialogHeader>
          {target && missingFields.length > 0 && (
            <div className="space-y-2" data-testid="status-required-fields">
              {!onlyFields && <div className="text-sm font-medium text-slate-700">{s.fieldsHead}</div>}
              {missingFields.map(f => (
                <div key={f.fieldKey} className="space-y-1" data-testid={`status-required-field-${f.fieldKey}`}>
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    {isBlank(fieldValues[f.fieldKey])
                      ? <CircleAlert className="h-4 w-4 text-red-500" />
                      : <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                    {f.name}
                  </div>
                  {renderFilesInput(f.fieldKey, fieldValues[f.fieldKey],
                    v => setFieldValues(prev => ({ ...prev, [f.fieldKey]: v })), target.record)}
                </div>
              ))}
            </div>
          )}
          {rows.length > 0 && <ul className="space-y-1.5">
            {rows.map(r => (
              <li key={r.typeId} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2" data-testid={`status-document-${r.typeId}`}>
                {r.present
                  ? <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  : <CircleAlert className="h-4 w-4 text-red-500" />}
                <span className="font-medium">{r.name}</span>
                <span className={r.present ? "text-xs text-emerald-700" : "text-xs text-red-600"}>{r.present ? s.present : s.missing}</span>
                {!r.present && r.allowSkip && (
                  <label className="ms-auto inline-flex cursor-pointer items-center gap-1.5 text-sm">
                    <Checkbox checked={skip.has(r.typeId)} data-testid={`checkbox-skip-document-${r.typeId}`}
                      onCheckedChange={v => setSkip(prev => { const n = new Set(prev); if (v === true) n.add(r.typeId); else n.delete(r.typeId); return n; })} />
                    {s.skip}
                  </label>
                )}
              </li>
            ))}
          </ul>}
          {target && check?.uploadFieldKey && rows.length > 0 && (
            <div className="pt-2">
              <div className="mb-1.5 text-sm font-medium text-slate-700">{s.upload}</div>
              {renderFilesInput(check.uploadFieldKey, files, setFiles, target.record)}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={busy} data-testid="button-status-documents-cancel">{s.cancel}</Button>
            <Button disabled={!ready || busy} data-testid="button-status-documents-save"
              onClick={() => target && check && void commit(target, changedValues(),
                rows.filter(r => !r.present && skip.has(r.typeId)).map(r => r.typeId))}>
              {busy && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}{s.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
  return { requires, open, element };
}

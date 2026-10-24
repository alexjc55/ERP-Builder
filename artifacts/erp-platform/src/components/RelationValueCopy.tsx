import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { getRecord, listEntityFields, type Field } from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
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
import { useToast } from "@/hooks/use-toast";
import { useML, useT } from "@/lib/i18n";
import { copyTargetsFor, planRelationCopy, type CopiedFormValue } from "@/lib/copyValue";

export type RelationCopyRun = {
  relationFieldKey: string;
  /** Newly selected linked record id; null = clear (snapshots are retained). */
  linkedId: number | null;
  /** Reads the latest values at decision time (after the async fetch). */
  getCurrent: () => Record<string, unknown>;
  /** Persists the selection together with the copied values. Throwing aborts. */
  commit: (updates: Record<string, CopiedFormValue>) => Promise<void> | void;
};

/**
 * Copy-on-select controller shared by the record form and the related-records
 * grid. Fetches the chosen source record through the permission-scoped
 * getRecord(id), asks before overwriting populated destinations, and ignores
 * stale responses (a newer selection or unmount wins). On ANY failure the
 * commit is never called, so neither the relation nor any value changes.
 */
export function useRelationValueCopy({
  fields,
  canWrite,
  fetchRecord = getRecord,
  fetchFields = listEntityFields,
}: {
  fields: Field[];
  canWrite: (f: Field) => boolean;
  fetchRecord?: (id: number) => Promise<{ entityId: number; valuesJson?: unknown }>;
  fetchFields?: (entityId: number) => Promise<Field[]>;
}): {
  copying: boolean;
  run: (args: RelationCopyRun) => Promise<boolean>;
  hasTargets: (relationFieldKey: string) => boolean;
  dialog: ReactNode;
} {
  const t = useT();
  const ml = useML();
  const { toast } = useToast();
  const [busy, setBusy] = useState(0);
  const [confirm, setConfirm] = useState<{ labels: string[]; resolve: (ok: boolean) => void } | null>(null);
  const seq = useRef(0);
  const mounted = useRef(true);
  const { fieldAccess } = useAuth();
  const latest = useRef({ fields, canWrite, fetchRecord, fetchFields, fieldAccess });
  latest.current = { fields, canWrite, fetchRecord, fetchFields, fieldAccess };
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      confirmRef.current?.resolve(false);
    };
  }, []);

  const writableTargets = (key: string) =>
    copyTargetsFor(latest.current.fields, key).filter(f => latest.current.canWrite(f));

  const hasTargets = useCallback((key: string) => writableTargets(key).length > 0, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Each confirmation owns its dialog entry: a stale/cancelled run can only
  // clear its OWN entry, never a newer selection's dialog.
  const askConfirm = (labels: string[]) => new Promise<boolean>(resolve => {
    let settled = false;
    const entry = {
      labels,
      resolve: (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
        if (mounted.current) setConfirm(c => (c === entry ? null : c));
      },
    };
    confirmRef.current = entry;
    setConfirm(entry);
  });

  const run = useCallback(async ({ relationFieldKey, linkedId, getCurrent, commit }: RelationCopyRun) => {
    const my = ++seq.current;
    // Any pending confirmation belongs to an older selection: cancel it.
    confirmRef.current?.resolve(false);
    const targets = writableTargets(relationFieldKey);
    if (linkedId == null || targets.length === 0) {
      await commit({});
      return true;
    }
    setBusy(b => b + 1);
    try {
      let rec: { entityId: number; valuesJson?: unknown };
      let srcFields: Field[];
      try {
        rec = await latest.current.fetchRecord(linkedId);
        srcFields = await latest.current.fetchFields(rec.entityId);
      } catch (e) {
        if (!mounted.current || my !== seq.current) return false;
        const status = (e as { status?: number } | null)?.status;
        toast({
          variant: "destructive",
          title: t("records.copyFetchFailed", "Не удалось получить данные для подстановки"),
          description: status === 403 || status === 404
            ? t("records.copySourceDenied", "Запись-источник недоступна. Выбор не изменён.")
            : t("records.copySelectionKept", "Выбор и значения не изменены. Повторите попытку."),
        });
        return false;
      }
      if (!mounted.current || my !== seq.current) return false;
      const sourceType = (key: string) => {
        const sf = srcFields.find(x => x.fieldKey === key);
        return sf && sf.isActive && latest.current.fieldAccess(sf, rec.entityId) !== "hidden" ? sf.fieldType : null;
      };
      // Values the user agreed to replace, keyed by destination, with the value
      // seen at that moment. Anything else changing while we waited re-asks.
      const confirmed = new Map<string, string>();
      for (let round = 0; round < 5; round++) {
        // Writability and current values are re-read after every await.
        const live = writableTargets(relationFieldKey);
        if (live.length === 0) { await commit({}); return true; }
        const current = getCurrent();
        const plan = planRelationCopy({
          targets: live,
          sourceValues: rec.valuesJson as Record<string, unknown> | undefined,
          current,
          sourceType,
        });
        const label = (k: string) => {
          const f = live.find(x => x.fieldKey === k);
          return f ? ml(f.nameJson) || k : k;
        };
        if (plan.kind === "error") {
          toast({
            variant: "destructive",
            title: plan.reason === "missing"
              ? t("records.copySourceHidden", "Поле-источник недоступно")
              : t("records.copySourceIncompatible", "Значение источника несовместимо"),
            description: `${plan.fieldKeys.map(label).join(", ")}. ${t("records.copySelectionKept", "Выбор и значения не изменены. Повторите попытку.")}`,
          });
          return false;
        }
        const pending = plan.overwrites.filter(k => confirmed.get(k) !== String(current[k]));
        if (pending.length === 0) {
          await commit(plan.updates);
          return true;
        }
        const ok = await askConfirm(pending.map(label));
        if (!ok || !mounted.current || my !== seq.current) return false;
        for (const k of pending) confirmed.set(k, String(current[k]));
      }
      return false;
    } finally {
      if (mounted.current) setBusy(b => Math.max(0, b - 1));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const dialog = (
    <AlertDialog open={!!confirm} onOpenChange={o => { if (!o) confirm?.resolve(false); }}>
      <AlertDialogContent data-testid="dialog-copy-overwrite">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("records.copyOverwriteTitle", "Заменить заполненные значения?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("records.copyOverwriteDesc", "Новая связанная запись подставит другие значения в поля:")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="space-y-1 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-sm text-amber-900" data-testid="list-copy-overwrite">
          {confirm?.labels.map(l => <li key={l}>{l}</li>)}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="button-copy-overwrite-cancel" onClick={() => confirm?.resolve(false)}>
            {t("records.copyKeepPrevious", "Оставить как было")}
          </AlertDialogCancel>
          <AlertDialogAction data-testid="button-copy-overwrite-confirm" onClick={() => confirm?.resolve(true)}>
            {t("records.copyReplace", "Заменить")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { copying: busy > 0, run, hasTargets, dialog };
}

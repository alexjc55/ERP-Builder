import { useEffect, useRef, useState } from "react";
import {
  useGetDocumentPolicy,
  getGetDocumentPolicyQueryKey,
  useUpdateDocumentPolicy,
  useListEntityFields,
  getListEntityFieldsQueryKey,
  type Entity,
  type Field,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useLang, useML } from "@/lib/i18n";
import {
  numberFieldCandidates, vatFieldCandidates, validatePolicyDraft, draftToPayload,
  formatNumberPreview, policyStrings, type PolicyDraft, type PolicyErrors,
} from "@/lib/documentPolicy";

const EMPTY_DRAFT: PolicyDraft = { numberFieldId: "none", vatFieldId: "none", prefix: "", nextNumber: "1", defaultVatRate: "0" };

export function DocumentPolicyDialog({ entity, onClose }: { entity: Entity | null; onClose: () => void }) {
  const entityId = entity?.id ?? 0;
  const { lang } = useLang();
  const s = policyStrings(lang);
  const ml = useML();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const policyKey = getGetDocumentPolicyQueryKey(entityId);
  const policyQuery = useGetDocumentPolicy(entityId, { query: { enabled: !!entity, queryKey: policyKey, staleTime: 0 } });
  const fieldsQuery = useListEntityFields(entityId, { query: { enabled: !!entity, queryKey: getListEntityFieldsQueryKey(entityId) } });
  const [draft, setDraft] = useState<PolicyDraft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<PolicyErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const initFor = useRef<string | null>(null);

  const policy = policyQuery.data;
  useEffect(() => {
    if (!entity) { initFor.current = null; return; }
    if (!policy) return;
    const tag = `${entity.id}:${policy.revision}`;
    if (initFor.current === tag) return;
    initFor.current = tag;
    setDraft({
      numberFieldId: policy.numberFieldId == null ? "none" : String(policy.numberFieldId),
      vatFieldId: policy.vatFieldId == null ? "none" : String(policy.vatFieldId),
      prefix: policy.prefix ?? "",
      nextNumber: String(policy.nextNumber),
      defaultVatRate: String(policy.defaultVatRate),
    });
    setErrors({}); setServerError(null); setConflict(false);
  }, [entity, policy]);

  const mutation = useUpdateDocumentPolicy({
    mutation: {
      onSuccess: (saved) => {
        queryClient.setQueryData(policyKey, saved);
        void queryClient.invalidateQueries({ queryKey: policyKey });
        void queryClient.invalidateQueries({ queryKey: getListEntityFieldsQueryKey(entityId) });
        void queryClient.invalidateQueries({ queryKey: ["/api/entities"] });
        setErrors({}); setServerError(null); setConflict(false);
        toast({ title: s.saved });
        onClose();
      },
      onError: (err) => {
        const status = (err as { status?: number })?.status;
        if (status === 409) { setConflict(true); setServerError(null); return; }
        const msg = extractError(err);
        setServerError(msg ?? s.saveError);
        toast({ title: s.saveError, description: msg, variant: "destructive" });
      },
    },
  });

  const reload = async () => {
    initFor.current = null;
    setConflict(false); setServerError(null); setErrors({});
    await Promise.all([policyQuery.refetch(), fieldsQuery.refetch()]);
  };

  const fields: Field[] = fieldsQuery.data ?? [];
  const numberOpts = numberFieldCandidates(fields);
  const vatOpts = vatFieldCandidates(fields);
  const noneAvailable = numberOpts.length === 0 || vatOpts.length === 0;

  const submit = () => {
    if (!entity || !policy) return;
    const v = validatePolicyDraft(draft, s);
    setErrors(v);
    if (Object.keys(v).length) return;
    setServerError(null);
    mutation.mutate({ entityId: entity.id, data: draftToPayload(draft, policy.revision) });
  };

  const set = (k: keyof PolicyDraft) => (v: string) => setDraft(prev => ({ ...prev, [k]: v }));
  const loading = policyQuery.isLoading || fieldsQuery.isLoading;
  const loadFailed = policyQuery.isError || fieldsQuery.isError;

  return (
    <Dialog open={!!entity} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg" data-testid="dialog-document-policy">
        <DialogHeader>
          <DialogTitle>{s.title}{entity ? ` — ${ml(entity.nameJson)}` : ""}</DialogTitle>
          <DialogDescription>{s.desc}</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="space-y-3 py-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : loadFailed ? (
          <p role="alert" className="text-sm text-red-600 py-2">
            {s.loadError}{" "}
            <Button variant="outline" size="sm" onClick={() => void reload()} data-testid="button-policy-retry">{s.retry}</Button>
          </p>
        ) : (
          <div className="space-y-4 py-2">
            {conflict && (
              <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 flex items-start justify-between gap-3">
                <span>{s.conflict}</span>
                <Button size="sm" variant="outline" onClick={() => void reload()} data-testid="button-policy-reload">{s.reload}</Button>
              </div>
            )}
            {serverError && <p role="alert" className="text-sm text-red-600" data-testid="text-policy-error">{serverError}</p>}
            {noneAvailable && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 flex items-start justify-between gap-3">
                <span>{s.noCandidates}</span>
                <Button size="sm" variant="outline" onClick={() => { onClose(); navigate(`/admin/entities/${entityId}/fields`); }} data-testid="button-policy-open-fields">{s.openFields}</Button>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>{s.numberField}</Label>
              <Select value={draft.numberFieldId} onValueChange={set("numberFieldId")}>
                <SelectTrigger aria-label={s.numberField} data-testid="select-policy-number-field"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{s.disabled}</SelectItem>
                  {numberOpts.map(f => <SelectItem key={f.id} value={String(f.id)}>{ml(f.nameJson)} ({f.fieldKey})</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-slate-400">{s.numberHint}</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="policy-prefix">{s.prefix}</Label>
                <Input id="policy-prefix" value={draft.prefix} maxLength={24} onChange={e => set("prefix")(e.target.value)} className="font-mono" data-testid="input-policy-prefix" />
                {errors.prefix && <p className="text-xs text-red-600">{errors.prefix}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="policy-next">{s.nextNumber}</Label>
                <Input id="policy-next" inputMode="numeric" value={draft.nextNumber} onChange={e => set("nextNumber")(e.target.value)} className="font-mono" data-testid="input-policy-next-number" />
                {errors.nextNumber && <p className="text-xs text-red-600">{errors.nextNumber}</p>}
              </div>
            </div>
            {draft.numberFieldId !== "none" && !errors.nextNumber && (
              <p className="text-xs text-slate-500" data-testid="text-policy-preview">
                {s.preview}: <span className="font-mono text-slate-700">{formatNumberPreview(draft.prefix, draft.nextNumber.trim())}</span>
              </p>
            )}
            <div className="space-y-1.5">
              <Label>{s.vatField}</Label>
              <Select value={draft.vatFieldId} onValueChange={set("vatFieldId")}>
                <SelectTrigger aria-label={s.vatField} data-testid="select-policy-vat-field"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{s.disabled}</SelectItem>
                  {vatOpts.map(f => <SelectItem key={f.id} value={String(f.id)}>{ml(f.nameJson)} ({f.fieldKey})</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-slate-400">{s.vatHint}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="policy-vat">{s.defaultVat}</Label>
              <Input id="policy-vat" inputMode="decimal" value={draft.defaultVatRate} onChange={e => set("defaultVatRate")(e.target.value)} className="font-mono" data-testid="input-policy-default-vat" />
              {errors.defaultVatRate && <p className="text-xs text-red-600">{errors.defaultVatRate}</p>}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{s.cancel}</Button>
          <Button onClick={submit} disabled={mutation.isPending || !policy || loadFailed || conflict} className="bg-blue-600 hover:bg-blue-700" data-testid="button-policy-save">
            {mutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : s.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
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

import { useEffect, useRef, useState } from "react";
import {
  useGetProjectDocumentsPolicy,
  getGetProjectDocumentsPolicyQueryKey,
  useSaveProjectDocumentsPolicy,
  useListEntities,
  getListEntitiesQueryKey,
  useListEntityFields,
  getListEntityFieldsQueryKey,
  useListEntityRelations,
  getListEntityRelationsQueryKey,
  type Entity,
  type Field,
  type Relation,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useLang, useML } from "@/lib/i18n";
import { projectDocStrings, errText } from "@/lib/projectDocuments";

const NONE = "none";

/** Relation fields of `entityId` whose relation's other side is `projectEntityId`. */
export function projectRelationFields(fields: Field[], relations: Relation[], entityId: number, projectEntityId: number): Field[] {
  const byId = new Map(relations.map(r => [r.id, r]));
  return fields.filter(f => {
    if (f.fieldType !== "relation") return false;
    const r = f.relationConfigJson?.relationId != null ? byId.get(f.relationConfigJson.relationId) : undefined;
    if (!r) return false;
    const other = r.sourceEntityId === entityId ? r.targetEntityId : r.sourceEntityId;
    return other === projectEntityId;
  });
}

export function ProjectDocumentsPolicyDialog({ entity, onClose }: { entity: Entity | null; onClose: () => void }) {
  const entityId = entity?.id ?? 0;
  const { lang } = useLang();
  const s = projectDocStrings(lang);
  const ml = useML();
  const { toast } = useToast();
  const qc = useQueryClient();
  const key = getGetProjectDocumentsPolicyQueryKey(entityId);
  const policyQ = useGetProjectDocumentsPolicy(entityId, { query: { enabled: !!entity, queryKey: key, staleTime: 0 } });
  const entitiesQ = useListEntities({ query: { enabled: !!entity, queryKey: getListEntitiesQueryKey() } });
  const fieldsQ = useListEntityFields(entityId, { query: { enabled: !!entity, queryKey: getListEntityFieldsQueryKey(entityId) } });
  const relQ = useListEntityRelations(entityId, { query: { enabled: !!entity, queryKey: getListEntityRelationsQueryKey(entityId) } });
  const [projectId, setProjectId] = useState(NONE);
  const [fieldKey, setFieldKey] = useState(NONE);
  const [error, setError] = useState<string | null>(null);
  const initFor = useRef<string | null>(null);

  const policy = policyQ.data;
  useEffect(() => {
    if (!entity) { initFor.current = null; return; }
    if (!policy) return;
    const tag = `${entity.id}:${JSON.stringify(policy)}`;
    if (initFor.current === tag) return;
    initFor.current = tag;
    setProjectId(policy.projectEntityId == null ? NONE : String(policy.projectEntityId));
    setFieldKey(policy.projectRelationFieldKey ?? NONE);
    setError(null);
  }, [entity, policy]);

  const save = useSaveProjectDocumentsPolicy({
    mutation: {
      onSuccess: saved => {
        qc.setQueryData(key, saved);
        void qc.invalidateQueries({ queryKey: key });
        void qc.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).includes("/project-documents") });
        toast({ title: s.saved });
        onClose();
      },
      onError: err => { setError(errText(err) ?? s.error); void policyQ.refetch(); },
    },
  });

  const pid = projectId === NONE ? null : Number(projectId);
  const same = pid != null && pid === entityId;
  const candidates = pid != null && !same ? projectRelationFields(fieldsQ.data ?? [], relQ.data ?? [], entityId, pid) : [];
  const loading = policyQ.isLoading || entitiesQ.isLoading || fieldsQ.isLoading || relQ.isLoading;
  const failed = policyQ.isError || entitiesQ.isError || fieldsQ.isError || relQ.isError;
  const needsField = pid != null && !same && (fieldKey === NONE || !candidates.some(f => f.fieldKey === fieldKey));

  const submit = () => {
    if (!entity) return;
    if (needsField) { setError(s.relationRequired); return; }
    setError(null);
    save.mutate({ entityId, data: { projectEntityId: pid, projectRelationFieldKey: pid == null || same ? null : fieldKey } });
  };

  return (
    <Dialog open={!!entity} onOpenChange={o => { if (!o && !save.isPending) onClose(); }}>
      <DialogContent className="max-w-lg" data-testid="dialog-project-documents-policy">
        <DialogHeader>
          <DialogTitle>{s.policyTitle}{entity ? ` — ${ml(entity.nameJson)}` : ""}</DialogTitle>
          <DialogDescription>{s.policyDesc}</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="space-y-3 py-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
        ) : failed ? (
          <div role="alert" className="flex items-center justify-between gap-3 py-2 text-sm text-red-600">
            <span>{s.policyLoadError}</span>
            <Button size="sm" variant="outline" onClick={() => { void policyQ.refetch(); void entitiesQ.refetch(); void fieldsQ.refetch(); void relQ.refetch(); }} data-testid="button-project-docs-policy-retry">{s.retry}</Button>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            {error && <p role="alert" className="text-sm text-red-600" data-testid="text-project-docs-policy-error">{error}</p>}
            <div className="space-y-1.5">
              <Label>{s.projectEntity}</Label>
              <Select value={projectId} onValueChange={v => { setProjectId(v); setFieldKey(NONE); }}>
                <SelectTrigger aria-label={s.projectEntity} data-testid="select-project-entity"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{s.disabled}</SelectItem>
                  {(entitiesQ.data ?? []).map(e => <SelectItem key={e.id} value={String(e.id)}>{ml(e.nameJson)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {same && <p className="rounded-md border border-sky-100 bg-sky-50 p-2.5 text-xs text-sky-800" data-testid="text-project-same-entity">{s.sameEntity}</p>}
            {pid != null && !same && (
              <div className="space-y-1.5">
                <Label>{s.relationField}</Label>
                {candidates.length === 0 ? (
                  <p className="text-xs text-amber-700" data-testid="text-project-no-relation">{s.noRelation}</p>
                ) : (
                  <Select value={fieldKey} onValueChange={setFieldKey}>
                    <SelectTrigger aria-label={s.relationField} data-testid="select-project-relation-field"><SelectValue placeholder={s.notSelected} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>{s.notSelected}</SelectItem>
                      {candidates.map(f => <SelectItem key={f.id} value={f.fieldKey}>{ml(f.nameJson)} ({f.fieldKey})</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>{s.cancel}</Button>
          <Button className="bg-blue-600 hover:bg-blue-700" onClick={submit} disabled={save.isPending || !policy || failed || needsField} data-testid="button-project-docs-policy-save">
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : s.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

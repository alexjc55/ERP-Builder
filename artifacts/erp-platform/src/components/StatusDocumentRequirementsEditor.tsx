import { useListEntityFields, getListEntityFieldsQueryKey, type StatusDocumentRequirement } from "@workspace/api-client-react";
import { FileCheck2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useML, useT } from "@/lib/i18n";
import { normalizeDocumentTypes } from "@/lib/multiFiles";

/**
 * Required documents for entering a status. Each row: a document type and the
 * file fields where it may be found (own multi-file field, a lookup onto one,
 * or a single file field). Optionally the user may continue without it.
 */
export function StatusDocumentRequirementsEditor({ entityId, value, onChange }: {
  entityId: number;
  value: StatusDocumentRequirement[];
  onChange: (v: StatusDocumentRequirement[]) => void;
}) {
  const t = useT();
  const ml = useML();
  const { data: fields = [] } = useListEntityFields(entityId, { query: { enabled: !!entityId, queryKey: getListEntityFieldsQueryKey(entityId) } });
  const sourceFields = fields.filter(f => f.isActive !== false && (f.fieldType === "files" || f.fieldType === "file"
    || (f.fieldType === "lookup" && !!f.relationConfigJson?.relatedFieldKey)));
  const types = new Map<string, string>();
  for (const f of fields) if (f.fieldType === "files") for (const d of normalizeDocumentTypes(f.fileConfigJson)) if (!types.has(d.id)) types.set(d.id, d.name || d.id);
  const patch = (i: number, p: Partial<StatusDocumentRequirement>) => onChange(value.map((r, j) => j === i ? { ...r, ...p } : r));
  const defaultKeys = sourceFields.filter(f => f.fieldType !== "file").map(f => f.fieldKey);

  return (
    <div className="rounded-md border border-slate-200 bg-slate-50/50 p-3 space-y-2" data-testid="status-required-documents">
      <Label className="flex items-center gap-1.5"><FileCheck2 className="h-3.5 w-3.5 text-slate-500" />{t("statuses.requiredDocuments", "Обязательные документы")}</Label>
      <p className="text-xs text-slate-500">{t("statuses.requiredDocumentsHint", "Запись нельзя перевести в этот статус, пока нет этих документов. При переводе можно загрузить недостающие; документы, отмеченные как необязательные, можно явно пропустить (это записывается в историю).")}</p>
      {value.map((r, i) => (
        <div key={i} className="space-y-1.5 rounded border border-slate-200 bg-white p-2" data-testid={`row-required-document-${i}`}>
          <div className="flex items-center gap-2">
            {types.size > 0 ? (
              <Select value={r.typeId || undefined} onValueChange={v => patch(i, { typeId: v })}>
                <SelectTrigger className="h-8 flex-1" data-testid={`select-required-document-type-${i}`}><SelectValue placeholder={t("statuses.documentType", "Тип документа")} /></SelectTrigger>
                <SelectContent>{[...types].map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
              </Select>
            ) : (
              <Input className="h-8 flex-1" value={r.typeId} placeholder={t("statuses.documentType", "Тип документа")} onChange={e => patch(i, { typeId: e.target.value })} />
            )}
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-slate-400 hover:text-red-600" onClick={() => onChange(value.filter((_, j) => j !== i))}
              data-testid={`button-remove-required-document-${i}`}><X className="h-3.5 w-3.5" /></Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <span className="text-slate-500">{t("statuses.documentLookIn", "Искать в:")}</span>
            {sourceFields.map(f => (
              <label key={f.fieldKey} className="inline-flex cursor-pointer items-center gap-1.5">
                <Checkbox checked={r.fieldKeys.includes(f.fieldKey)}
                  onCheckedChange={v => patch(i, { fieldKeys: v === true ? [...r.fieldKeys.filter(k => k !== f.fieldKey), f.fieldKey] : r.fieldKeys.filter(k => k !== f.fieldKey) })} />
                {ml(f.nameJson)}
              </label>
            ))}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
            <Checkbox checked={r.allowSkip === true} onCheckedChange={v => patch(i, { allowSkip: v === true })} data-testid={`checkbox-required-document-skip-${i}`} />
            {t("statuses.documentAllowSkip", "Можно продолжить без него")}
          </label>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" data-testid="button-add-required-document"
        onClick={() => onChange([...value, { typeId: "", fieldKeys: defaultKeys, allowSkip: false }])}>
        <Plus className="h-3.5 w-3.5" />{t("statuses.addRequiredDocument", "Добавить документ")}
      </Button>
    </div>
  );
}

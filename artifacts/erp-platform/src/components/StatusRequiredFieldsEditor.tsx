import { useListEntityFields, getListEntityFieldsQueryKey } from "@workspace/api-client-react";
import { ListChecks } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useML, useT } from "@/lib/i18n";

/** Field types without a user-filled value; they cannot be required for a status (mirrors the server). */
const NON_FILLABLE = new Set(["relation", "lookup", "formula", "function", "created_at", "latest_activity", "auto_number", "page_ref"]);

/** Fields that must be filled before a record enters a status. */
export function StatusRequiredFieldsEditor({ entityId, value, onChange }: {
  entityId: number;
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const t = useT();
  const ml = useML();
  const { data: fields = [] } = useListEntityFields(entityId, { query: { enabled: !!entityId, queryKey: getListEntityFieldsQueryKey(entityId) } });
  const options = fields.filter(f => f.isActive !== false && !NON_FILLABLE.has(f.fieldType));
  const toggle = (key: string, on: boolean) => onChange(on ? [...new Set([...value, key])] : value.filter(k => k !== key));
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50/50 p-3 space-y-2" data-testid="status-required-fields">
      <Label className="flex items-center gap-1.5"><ListChecks className="h-3.5 w-3.5 text-slate-500" />{t("statuses.requiredFields", "Обязательные поля")}</Label>
      <p className="text-xs text-slate-500">{t("statuses.requiredFieldsHint", "Запись нельзя перевести в этот статус, пока эти поля не заполнены. При переводе пользователю предложат заполнить пустые поля.")}</p>
      <div className="grid max-h-48 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
        {options.map(f => (
          <label key={f.fieldKey} className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox checked={value.includes(f.fieldKey)} onCheckedChange={c => toggle(f.fieldKey, c === true)}
              data-testid={`checkbox-status-required-field-${f.fieldKey}`} />
            <span className="truncate">{ml(f.nameJson) || f.fieldKey}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

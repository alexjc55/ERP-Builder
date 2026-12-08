import { Plus, Trash2 } from "lucide-react";
import {
  useListEntityRelations, getListEntityRelationsQueryKey, useListEntityFields, getListEntityFieldsQueryKey,
  useListEntityStatuses, getListEntityStatusesQueryKey, useGetRelation, getGetRelationQueryKey, type Field, type Relation,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useML, useT } from "@/lib/i18n";

export type CopyLinesDraft = {
  sourceFieldKey: string;
  targetFieldKey: string;
  mapping: { target: string; source: string }[];
  onlyStatusIds: string[];
  doneStatusId: string;
  requireLines: boolean;
  sourceLinkFieldKey: string;
};

export const emptyCopyLines = (): CopyLinesDraft => ({ sourceFieldKey: "", targetFieldKey: "", mapping: [], onlyStatusIds: [], doneStatusId: "", requireLines: true, sourceLinkFieldKey: "" });

const NONE = "__none__";

/** The other side of a relation field, seen from `entityId`. */
function linkedEntityOf(field: Field | undefined, relations: Relation[], entityId: number): number {
  const rel = relations.find(r => r.id === field?.relationConfigJson?.relationId);
  if (!rel) return 0;
  return rel.sourceEntityId === entityId ? rel.targetEntityId : rel.sourceEntityId;
}

/**
 * Extra create_record options: link the new record back to the triggering one and
 * copy the triggering record's positions into new positions of the new record.
 */
export function CreateRecordLinkOptions({ currentEntityId, currentFields, targetEntityId, targetFields, linkBackFieldKey, copyLines, onChange }: {
  currentEntityId: number; currentFields: Field[]; targetEntityId: number; targetFields: Field[];
  linkBackFieldKey: string; copyLines: CopyLinesDraft | null;
  onChange: (patch: { linkBackFieldKey?: string; copyLines?: CopyLinesDraft | null }) => void;
}) {
  const t = useT();
  const ml = useML();
  const { data: srcRelations = [] } = useListEntityRelations(currentEntityId, { query: { queryKey: getListEntityRelationsQueryKey(currentEntityId) } });
  const { data: dstRelations = [] } = useListEntityRelations(targetEntityId, { query: { enabled: targetEntityId > 0, queryKey: getListEntityRelationsQueryKey(targetEntityId) } });
  const srcRelFields = currentFields.filter(f => f.isActive && f.fieldType === "relation");
  const dstRelFields = targetFields.filter(f => f.isActive && f.fieldType === "relation");
  // A relation between the two entities is listed by whichever of them is its source.
  const backCandidates = dstRelFields.filter(f => linkedEntityOf(f, [...dstRelations, ...srcRelations], targetEntityId) === currentEntityId);
  const srcRelId = srcRelFields.find(f => f.fieldKey === copyLines?.sourceFieldKey)?.relationConfigJson?.relationId ?? 0;
  const dstRelId = dstRelFields.find(f => f.fieldKey === copyLines?.targetFieldKey)?.relationConfigJson?.relationId ?? 0;
  const { data: srcRel } = useGetRelation(srcRelId, { query: { enabled: srcRelId > 0, queryKey: getGetRelationQueryKey(srcRelId) } });
  const { data: dstRel } = useGetRelation(dstRelId, { query: { enabled: dstRelId > 0, queryKey: getGetRelationQueryKey(dstRelId) } });
  const otherSide = (rel: Relation | undefined, entityId: number) => !rel ? 0 : rel.sourceEntityId === entityId ? rel.targetEntityId : rel.sourceEntityId;
  const srcLineEntity = copyLines && srcRelId ? otherSide(srcRel, currentEntityId) : 0;
  const dstLineEntity = copyLines && dstRelId ? otherSide(dstRel, targetEntityId) : 0;
  const { data: srcLineFields = [] } = useListEntityFields(srcLineEntity, { query: { enabled: srcLineEntity > 0, queryKey: getListEntityFieldsQueryKey(srcLineEntity) } });
  const { data: dstLineFields = [] } = useListEntityFields(dstLineEntity, { query: { enabled: dstLineEntity > 0, queryKey: getListEntityFieldsQueryKey(dstLineEntity) } });
  const { data: srcLineRelations = [] } = useListEntityRelations(srcLineEntity, { query: { enabled: srcLineEntity > 0, queryKey: getListEntityRelationsQueryKey(srcLineEntity) } });
  const sourceLinkCandidates = srcLineFields.filter(f => f.isActive && f.fieldType === "relation"
    && linkedEntityOf(f, [...srcLineRelations, ...dstRelations], srcLineEntity) === targetEntityId);
  const { data: srcLineStatuses = [] } = useListEntityStatuses(srcLineEntity, { query: { enabled: srcLineEntity > 0, queryKey: getListEntityStatusesQueryKey(srcLineEntity) } });
  const writable = (f: Field) => f.isActive && !["formula", "function", "lookup", "created_at", "latest_activity"].includes(f.fieldType);
  const upd = (patch: Partial<CopyLinesDraft>) => copyLines && onChange({ copyLines: { ...copyLines, ...patch } });
  const name = (f: Field) => ml(f.nameJson) || f.fieldKey;

  return (
    <div className="space-y-3 rounded-md border border-slate-200 bg-white p-3" data-testid="section-create-link-options">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-slate-500">{t("auto.linkBack", "Связать новую запись с этой через поле")}</span>
        <Select value={linkBackFieldKey || NONE} onValueChange={v => onChange({ linkBackFieldKey: v === NONE ? "" : v })}>
          <SelectTrigger className="w-52" data-testid="select-link-back"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t("auto.noLinkBack", "Не связывать")}</SelectItem>
            {backCandidates.map(f => <SelectItem key={f.fieldKey} value={f.fieldKey}>{name(f)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
        <Checkbox checked={!!copyLines} data-testid="checkbox-copy-lines" onCheckedChange={v => onChange({ copyLines: v === true ? emptyCopyLines() : null })} />
        {t("auto.copyLines", "Скопировать позиции в новую запись")}
      </label>
      {copyLines && (
        <div className="space-y-2 pl-6">
          <p className="text-[11px] text-slate-500">{t("auto.copyLinesHint", "Позиции копируются как новые записи: их последующие изменения не влияют на исходные. Всё создаётся одной операцией — при ошибке не создаётся ничего.")}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500">{t("auto.copyFrom", "Из поля этой записи")}</span>
            <Select value={copyLines.sourceFieldKey} onValueChange={v => upd({ sourceFieldKey: v, mapping: [], onlyStatusIds: [], doneStatusId: "" })}>
              <SelectTrigger className="w-44"><SelectValue placeholder={t("auto.field", "Поле")} /></SelectTrigger>
              <SelectContent>{srcRelFields.map(f => <SelectItem key={f.fieldKey} value={f.fieldKey}>{name(f)}</SelectItem>)}</SelectContent>
            </Select>
            <span className="text-xs text-slate-500">{t("auto.copyTo", "в поле новой записи")}</span>
            <Select value={copyLines.targetFieldKey} onValueChange={v => upd({ targetFieldKey: v, mapping: [] })}>
              <SelectTrigger className="w-44"><SelectValue placeholder={t("auto.field", "Поле")} /></SelectTrigger>
              <SelectContent>{dstRelFields.filter(f => f.fieldKey !== linkBackFieldKey).map(f => <SelectItem key={f.fieldKey} value={f.fieldKey}>{name(f)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {srcLineEntity > 0 && dstLineEntity > 0 && (
            <>
              <Label className="text-xs text-slate-500">{t("auto.copyLineFields", "Поля позиций")}</Label>
              {copyLines.mapping.map((m, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <Select value={m.target} onValueChange={v => upd({ mapping: copyLines.mapping.map((x, j) => j === i ? { ...x, target: v } : x) })}>
                    <SelectTrigger className="w-44"><SelectValue placeholder={t("auto.targetField", "Поле")} /></SelectTrigger>
                    <SelectContent>{dstLineFields.filter(writable).map(f => <SelectItem key={f.fieldKey} value={f.fieldKey}>{name(f)}</SelectItem>)}</SelectContent>
                  </Select>
                  <span className="text-slate-400">=</span>
                  <Select value={m.source} onValueChange={v => upd({ mapping: copyLines.mapping.map((x, j) => j === i ? { ...x, source: v } : x) })}>
                    <SelectTrigger className="w-44"><SelectValue placeholder={t("auto.sourceField", "Поле-источник")} /></SelectTrigger>
                    <SelectContent>{srcLineFields.filter(f => f.isActive).map(f => <SelectItem key={f.fieldKey} value={f.fieldKey}>{name(f)}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-red-500" onClick={() => upd({ mapping: copyLines.mapping.filter((_, j) => j !== i) })}><Trash2 className="w-3.5 h-3.5" /></Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => upd({ mapping: [...copyLines.mapping, { target: "", source: "" }] })}><Plus className="w-3.5 h-3.5" />{t("auto.addMapping", "Добавить поле")}</Button>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-500">{t("auto.copyOnlyStatus", "Копировать позиции в статусе")}</span>
                <Select value={copyLines.onlyStatusIds[0] ?? NONE} onValueChange={v => upd({ onlyStatusIds: v === NONE ? [] : [v] })}>
                  <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t("auto.anyStatus", "Любой")}</SelectItem>
                    {srcLineStatuses.map(s => <SelectItem key={s.id} value={String(s.id)}>{ml(s.nameJson)}</SelectItem>)}
                  </SelectContent>
                </Select>
                <span className="text-xs text-slate-500">{t("auto.copyDoneStatus", "после копирования перевести в")}</span>
                <Select value={copyLines.doneStatusId || NONE} onValueChange={v => upd({ doneStatusId: v === NONE ? "" : v })}>
                  <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t("auto.keepStatus", "Не менять")}</SelectItem>
                    {srcLineStatuses.map(s => <SelectItem key={s.id} value={String(s.id)}>{ml(s.nameJson)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-500">{t("auto.sourceLink", "Связать исходную позицию с новой записью через поле")}</span>
                <Select value={copyLines.sourceLinkFieldKey || NONE} onValueChange={v => upd({ sourceLinkFieldKey: v === NONE ? "" : v })}>
                  <SelectTrigger className="w-52" data-testid="select-source-link"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t("auto.noLinkBack", "Не связывать")}</SelectItem>
                    {sourceLinkCandidates.map(f => <SelectItem key={f.fieldKey} value={f.fieldKey}>{name(f)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <Checkbox checked={copyLines.requireLines} onCheckedChange={v => upd({ requireLines: v === true })} />
                {t("auto.requireLines", "Не создавать запись, если нечего копировать")}
              </label>
            </>
          )}
        </div>
      )}
    </div>
  );
}

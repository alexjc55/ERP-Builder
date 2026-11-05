import { useState } from "react";
import { useListPageFields, useListWebhookRelations, useListEntityFields, useListPages, type Relation, type Field, type Page, type MultilingualText } from "@workspace/api-client-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";

type Props = {
  entityId: number;
  fields: Field[];
  pages: Page[];
  value?: string[];
  onChange: (value: string[] | undefined) => void;
  label: (value: MultilingualText | string | undefined | null) => string;
};

function PageChoices({ page, value, toggle, label, prefix = "" }: {
  page: Page; value: string[]; toggle: (key: string) => void; label: Props["label"]; prefix?: string;
}) {
  const t = useT();
  const query = useListPageFields(page.id);
  return <details className="rounded border p-2">
    <summary className="cursor-pointer text-xs font-medium">{label(page.nameJson)}</summary>
    {query.isLoading && <p className="text-xs">{t("common.loading", "Загрузка…")}</p>}
    {query.isError && <Button type="button" variant="ghost" size="sm" onClick={() => void query.refetch()}>{t("common.retry", "Повторить")}</Button>}
    <div className="mt-2 space-y-2">{(query.data ?? []).filter(f => f.isActive).map(f => {
      const key = `${prefix}page:${page.id}.${f.fieldKey}`;
      return <label key={key} className="flex items-center gap-2 text-xs">
        <Checkbox checked={value.includes(key)} onCheckedChange={() => toggle(key)} />
        {label(f.nameJson) || f.fieldKey}
      </label>;
    })}</div>
  </details>;
}

function RelatedChoices({ relation, direction, value, toggle, label, pages }: {
  relation: Relation; direction: "source" | "target"; value: string[];
  toggle: (key: string) => void; label: Props["label"]; pages: Page[];
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const target = direction === "source" ? relation.targetEntityId : relation.sourceEntityId;
  return <details className="rounded border p-2" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer text-xs font-medium">
      {label(direction === "source" ? relation.nameJson : relation.inverseNameJson) || relation.relationKey}
      {" · "}{t("auto.webhookRelation", "Связь")} #{relation.id}
      {relation.sourceEntityId === relation.targetEntityId && ` (${direction === "source" ? "→" : "←"})`}
    </summary>
    {open && <RelatedFieldList target={target} prefix={`relation:${relation.id}:${direction}/`}
      value={value} toggle={toggle} label={label} pages={pages} />}
  </details>;
}

function RelatedFieldList({ target, prefix, value, toggle, label, pages }: {
  target: number; prefix: string; value: string[]; toggle: (key: string) => void; label: Props["label"]; pages: Page[];
}) {
  const t = useT();
  const query = useListEntityFields(target);
  return <div className="mt-2 space-y-2 ps-2">
    {query.isLoading && <p className="text-xs">{t("common.loading", "Загрузка…")}</p>}
    {query.isError && <Button type="button" variant="ghost" size="sm" onClick={() => void query.refetch()}>{t("common.retry", "Повторить")}</Button>}
    {(query.data ?? []).filter(f => f.isActive).map(f => {
      const key = `${prefix}entity:${target}.${f.fieldKey}`;
      return <label key={key} className="flex items-center gap-2 text-xs">
        <Checkbox checked={value.includes(key)} onCheckedChange={() => toggle(key)} />
        {label(f.nameJson) || f.fieldKey}
      </label>;
    })}
    {pages.filter(p => p.mirrorEntityId === target).map(page =>
      <PageChoices key={page.id} page={page} value={value} toggle={toggle} label={label} prefix={prefix} />)}
  </div>;
}

function RelatedSections({ entityId, value, toggle, label }: {
  entityId: number; value: string[]; toggle: (key: string) => void; label: Props["label"];
}) {
  const t = useT();
  const query = useListWebhookRelations(entityId);
  const pageQuery = useListPages();
  return <>
    <p className="text-xs font-medium">{t("auto.webhookRelatedFields", "Поля связанных сущностей")}</p>
    <p className="text-xs text-muted-foreground">{t("auto.webhookRelatedHint", "Выберите связь и нужные поля. Если связанных записей несколько, передаются все с их ID; если нет — пустой список.")}</p>
    {query.isLoading && <p className="text-xs">{t("common.loading", "Загрузка…")}</p>}
    {(query.isError || pageQuery.isError) && <Button type="button" variant="ghost" size="sm" onClick={() => { void query.refetch(); void pageQuery.refetch(); }}>{t("common.retry", "Повторить")}</Button>}
    {(query.data ?? []).flatMap(relation => (["source", "target"] as const)
      .filter(direction => (direction === "source" ? relation.sourceEntityId : relation.targetEntityId) === entityId)
      .map(direction => <RelatedChoices key={`${relation.id}:${direction}`} relation={relation} direction={direction}
        value={value} toggle={toggle} label={label} pages={pageQuery.data ?? []} />))}
    {query.isSuccess && query.data.length === 0 && <p className="text-xs">{t("auto.webhookNoRelations", "Связи для этой сущности не настроены.")}</p>}
  </>;
}

export function WebhookFieldSelector({ entityId, fields, pages, value, onChange, label }: Props) {
  const t = useT();
  const toggle = (key: string) => onChange(value?.includes(key) ? value.filter(k => k !== key) : [...(value ?? []), key]);
  return <div className="space-y-2 rounded-md border p-3" data-testid="webhook-field-selector">
    <p className="text-sm font-medium">{t("auto.webhookComposition", "Состав данных")}</p>
    <label className="flex items-center gap-2 text-xs">
      <Checkbox checked={value !== undefined}
        onCheckedChange={checked => onChange(checked ? fields.filter(f => f.isActive).map(f => `entity:${entityId}.${f.fieldKey}`) : undefined)} />
      {t("auto.webhookChooseFields", "Передавать только выбранные поля")}
    </label>
    {value === undefined ? <p className="text-xs text-muted-foreground">{t("auto.webhookAllFields", "Все поля сущности и всех её страниц — прежний режим.")}</p> : <>
      <p className="text-xs text-muted-foreground">{t("auto.webhookSelectedHint", "ID записи, ID сущности и статус передаются всегда. Зависимости выбранных формул рассчитываются, но отдельно не отправляются. Поля страниц добавляются только по вашему выбору.")}</p>
      <div className="flex items-center gap-2 text-xs">
        <span>{t("auto.webhookSelectedCount", "Выбрано")}: {value.length}</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>{t("auto.webhookClear", "Снять выбор")}</Button>
      </div>
      <div className="max-h-64 space-y-2 overflow-y-auto">
        <p className="text-xs font-medium">{t("auto.webhookEntityFields", "Поля сущности")}</p>
        {fields.filter(f => f.isActive).map(f => {
          const key = `entity:${entityId}.${f.fieldKey}`;
          return <label key={key} className="flex items-center gap-2 text-xs">
            <Checkbox checked={value.includes(key)} onCheckedChange={() => toggle(key)} />
            {label(f.nameJson) || f.fieldKey}
          </label>;
        })}
        {pages.map(page => <PageChoices key={page.id} page={page} value={value} toggle={toggle} label={label} />)}
        <RelatedSections entityId={entityId} value={value} toggle={toggle} label={label} />
      </div>
      {value.length === 0 && <p className="text-xs text-amber-700">{t("auto.webhookNoFields", "Поля не выбраны: будут отправлены только служебные данные записи.")}</p>}
    </>}
  </div>;
}

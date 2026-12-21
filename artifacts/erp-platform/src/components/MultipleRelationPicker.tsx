import { useCardTemplateSnapshot } from "@/lib/useCardTemplateSnapshot";
import { relatedTableTarget } from "@/lib/cardLayout";
import { useEffect, useState, type ReactNode } from "react";
import { useGetEntityRelatedCandidates, useGetPageRelatedCandidates, useSetEntityRelatedLink, useSetPageRelatedLink, type PageRelatedCandidate } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { relationDraftIds } from "@/lib/relationSelections";
import { Search } from "lucide-react";
import { CompactStatus } from "./CompactStatus";
import { useML, useT, useLang } from "@/lib/i18n";
import { AffixedNumericValue } from "./AffixedNumericValue";
import type { DataDirection } from "@/lib/dataDirection";

export function MultipleRelationPicker(props: {
  entityId: number; fieldKey: string; pageId?: number; pageField?: boolean;
  recordId?: number; expectedVersion?: number; ids?: number[];
  members?: PageRelatedCandidate[]; value?: unknown; disabled?: boolean;
  showStatus?: boolean; allowCreate?: boolean;
  textDirection?: DataDirection;
  countSuffixJson?: { ru?: string; en?: string; he?: string };
  dependent?: boolean; parentValue?: string | null;
  onChange?: (value: string) => void; onChanged?: (version?: number) => void;
  onEditingChange?: (open: boolean) => void;
  /** Optional replacement for the count trigger (e.g. card related tables show an explicit add/link button). */
  trigger?: ReactNode;
  cardTarget?: CardTarget;
  renderQuickCreate?: (props: { open: boolean; onOpenChange: (open: boolean) => void; relatedEntityId: number; onCreated: (id: number, label: string | null) => void }) => ReactNode;
}) {
  const { entityId, fieldKey, recordId, pageId, pageField, parentValue, dependent } = props;
  const t = useT();
  const ml = useML();
  const { lang } = useLang();
  const [resolving, setResolving] = useState(false);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [candidates, setCandidates] = useState<PageRelatedCandidate[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createEntityId, setCreateEntityId] = useState<number | null>(null);
  const [candidateRevision, setCandidateRevision] = useState(0);
  const entityCandidates = useGetEntityRelatedCandidates().mutateAsync;
  const pageCandidates = useGetPageRelatedCandidates().mutateAsync;
  const entityLink = useSetEntityRelatedLink();
  const pageLink = useSetPageRelatedLink();
  const ids = recordId == null ? relationDraftIds(props.value) : props.ids ?? [];
  const gated = dependent && !parentValue;
  const busy = entityLink.isPending || pageLink.isPending;
  const changeOpen = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    props.onEditingChange?.(next);
    if (next) { setSelected(ids); setError(""); setSearch(""); }
  };
  useEffect(() => {
    if (!open || props.disabled || gated) return;
    let cancelled = false;
    setLoading(true);
    setCandidates([]);
    setCreateEntityId(null);
    setError("");
    // Complete permission-filtered snapshot: select-all is never a first-page operation.
    const data = { fieldKey, all: true, ...(dependent ? { parentValue } : {}) };
    const request = pageField && pageId != null
      ? pageCandidates({ pageId, data }) : entityCandidates({ entityId, data });
    request.then(result => { if (!cancelled) {
      setCandidates(result.candidates);
      setCreateEntityId(result.canCreate ? result.relatedEntityId ?? null : null);
    } })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : "Не удалось загрузить записи"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, entityId, pageId, pageField, fieldKey, dependent, parentValue, gated, props.disabled, props.showStatus, props.allowCreate, candidateRevision, entityCandidates, pageCandidates]);
  const save = async () => {
    setError("");
    try {
      if (recordId == null) props.onChange?.(JSON.stringify(selected));
      else {
        const data = { fieldKey, recordId, linkedRecordIds: selected, expectedVersion: props.expectedVersion };
        const result = pageField && pageId != null
          ? await pageLink.mutateAsync({ pageId, data }) : await entityLink.mutateAsync({ entityId, data });
        props.onChanged?.(result.version);
      }
      setOpen(false);
      props.onEditingChange?.(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить связи");
      // Refresh parent CAS/projections after conflicts without silently discarding the draft.
      props.onChanged?.();
    }
  };
  const visible = props.disabled ? props.members ?? [] : candidates;
  const filtered = visible.filter(c => c.label.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const labels = new Map([...(props.members ?? []), ...candidates].map(c => [c.id, c.label]));
  return <>
    {props.trigger != null ? (
      <button type="button" data-testid={`button-relation-picker-${fieldKey}`} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50" onClick={() => changeOpen(true)}>
        {props.trigger}
      </button>
    ) : (
    <button type="button" className="text-sm text-blue-700 underline underline-offset-4" disabled={resolving} aria-busy={resolving}
      onClick={() => props.cardTarget ? setResolving(true) : changeOpen(true)}>
      <AffixedNumericValue config={{ displayAffix: ml(props.countSuffixJson), displayAffixPosition: "after" }}>{ids.length}</AffixedNumericValue>
    </button>
    )}
    {resolving && props.cardTarget && <ResolveCountTarget entityId={entityId} fieldKey={fieldKey} target={props.cardTarget}
      onResolved={hasTable => {
        setResolving(false);
        if (hasTable && props.cardTarget) props.cardTarget.open(props.cardTarget.mode);
        else changeOpen(true);
      }} />}
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Связанные записи ({selected.length})</DialogTitle></DialogHeader>
        {gated && <p role="status">Сначала выберите родительскую запись.</p>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <label className="block space-y-1.5 text-sm font-medium">
          <span>{t("relations.searchRecords", "Поиск связанных записей")}</span>
          <span className="relative block">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" dir={props.textDirection} className="border-slate-400" style={{
              textAlign: "start",
              // Search icon stays on the UI-language side, not the data side.
              paddingLeft: lang === "he" ? "0.75rem" : "2.25rem",
              paddingRight: lang === "he" ? "2.25rem" : "0.75rem",
            }} placeholder={t("relations.searchPlaceholder", "Введите название для поиска…")}
              value={search} onChange={e => setSearch(e.target.value)} />
          </span>
        </label>
        {!props.disabled && <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={loading || busy || !!gated || !!error} onClick={() => setSelected(candidates.map(c => c.id))}>Выбрать все ({candidates.length})</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setSelected([])}>Очистить</Button>
        </div>}
        {props.allowCreate !== false && !props.disabled && !gated && !loading && !error && createEntityId != null && props.renderQuickCreate &&
          <Button type="button" variant="outline" onClick={() => setCreateOpen(true)}>Создать связанную запись</Button>}
        <div className="max-h-72 overflow-y-auto space-y-2">
          {loading ? <p role="status">Загрузка…</p> : filtered.map(c =>
            <label key={c.id} className="flex items-center gap-2 rounded border p-2 text-sm">
              {!props.disabled && <input type="checkbox" checked={selected.includes(c.id)} disabled={busy || !!gated} onChange={e => setSelected(old => e.target.checked ? [...old, c.id] : old.filter(id => id !== c.id))} />}
              <span dir={props.textDirection} style={{ textAlign: "start" }} className="min-w-0 flex-1 break-words">{c.label || `#${c.id}`}</span>
              {props.showStatus && c.status && <CompactStatus name={ml(c.status.nameJson)} badgeColor={c.status.color}
                displayTags={c.status.displayTags} ml={ml} nameJson={c.status.nameJson} className="max-w-[45%] shrink-0" />}
            </label>)}
          {!loading && !error && filtered.length === 0 && <p role="status" className="text-sm text-muted-foreground">
            {search ? t("relations.noSearchResults", "Ничего не найдено") : t("relations.noAvailableRecords", "Нет доступных записей")}
          </p>}
          {!props.disabled && selected.filter(id => !candidates.some(c => c.id === id)).map(id =>
            <div key={id} className="text-sm"><span dir={props.textDirection} style={{ textAlign: "start" }}>{labels.get(id) ?? `#${id}`}</span> <button type="button" disabled={busy} onClick={() => setSelected(old => old.filter(v => v !== id))}>Удалить</button></div>)}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => changeOpen(false)}>Закрыть</Button>
          {!props.disabled && <Button type="button" disabled={busy || loading || !!gated || !!error} onClick={() => void save()}>Сохранить выбор</Button>}
        </div>
      </DialogContent>
    </Dialog>
    {props.allowCreate !== false && createEntityId != null && props.renderQuickCreate?.({
      open: createOpen, onOpenChange: setCreateOpen, relatedEntityId: createEntityId,
      onCreated: (id, label) => {
        setCandidates(old => [...old.filter(c => c.id !== id), { id, label: label ?? `#${id}` }]);
        setSelected(old => [...new Set([...old, id])]);
        setCreateOpen(false);
        setCandidateRevision(value => value + 1);
      },
    })}
  </>;
}

type CardTarget = { pageId?: number; mode: "edit" | "view"; open: (mode: "edit" | "view") => void };

// Resolve only on click, never once per row during table rendering. The normal
// card opening freezes its own layout; no picker candidates load on this path.
function ResolveCountTarget({entityId, fieldKey, target, onResolved}: {
  entityId: number; fieldKey: string; target: CardTarget; onResolved: (hasTable: boolean) => void;
}) {
  const snapshot = useCardTemplateSnapshot({open:true, entityId, pageId:target.pageId, mode:target.mode});
  useEffect(() => {
    if (snapshot.status === "ready") onResolved(!!relatedTableTarget(snapshot.layout, target.mode, fieldKey));
    // On failure show the standard card's error/retry rather than a link editor.
    if (snapshot.status === "error") onResolved(true);
  }, [snapshot.status, snapshot.layout, fieldKey, target.mode, onResolved]);
  return null;
}

import { useState, type ReactNode } from "react";
import { FilePlus2, History, Layers, Plus, RefreshCw, Tag, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { cn } from "@/lib/utils";
import { MULTI_FILES_RECORD_PREFIX, MULTI_FILES_RECORD_TEXT } from "@/lib/multiFilesTranslations";
import { useLang, useT } from "@/lib/i18n";
import {
  addFileEntry,
  isAnyFileValue,
  normalizeFileEntries,
  entryTypeKnown,
  promoteEntryVersion,
  removeFileEntry,
  replaceEntryFile,
  setEntryTags,
  setEntryType,
  typeSources,
  type AnyFileValue,
  type FileDocumentType,
  type FileEntry,
  type MultiFileSource,
} from "@/lib/multiFiles";

export function useFilesText() {
  const t = useT();
  const { lang } = useLang();
  return (key: keyof typeof MULTI_FILES_RECORD_TEXT) => {
    const d = MULTI_FILES_RECORD_TEXT[key];
    const local = (d as Record<string, string>)[lang] ?? d.ru;
    return t(`${MULTI_FILES_RECORD_PREFIX}${key}`, local);
  };
}

export type SingleFileRenderProps = {
  value: AnyFileValue | "";
  onChange: (v: AnyFileValue | "") => void;
  allowedSources: MultiFileSource[];
  driveFolderId?: string;
  localFolderId?: number | null;
  fieldNameTemplate?: unknown[];
  disabled?: boolean;
};

type Common = {
  documentTypes: FileDocumentType[];
  /** Render an existing FileValue with real open/download (FileCell). */
  renderFile: (file: AnyFileValue) => ReactNode;
};

function typeLabel(types: FileDocumentType[], typeId: string, fallback: string): string {
  return types.find((d) => d.id === typeId)?.name ?? fallback;
}

/** Read-only display for table cells, kanban cards and view mode. */
export function MultiFilesDisplay({ value, documentTypes, renderFile, compact = false }: Common & { value: unknown; compact?: boolean }) {
  const tx = useFilesText();
  const entries = normalizeFileEntries(value);
  if (entries.length === 0) return <span className="text-slate-300">—</span>;
  const shown = compact ? entries.slice(0, 3) : entries;
  return (
    <span className="flex min-w-0 flex-col gap-0.5" data-testid="files-display">
      {shown.map((e) => (
        <span key={e.id} className="flex min-w-0 items-center gap-1.5 text-start" data-testid={`files-display-entry-${e.id}`}>
          {documentTypes.length > 0 && (
            <span className="shrink-0 rounded bg-slate-100 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-slate-600">
              {typeLabel(documentTypes, e.typeId, tx("unknownType"))}
            </span>
          )}
          <span dir="ltr" className="min-w-0 truncate">{renderFile(e.file)}</span>
          {e.versions.length > 0 && (
            <span className="shrink-0 text-[10px] text-slate-400" title={tx("versions")}>v{e.versions.length + 1}</span>
          )}
        </span>
      ))}
      {compact && entries.length > shown.length && (
        <span className="text-[11px] text-slate-400">+{entries.length - shown.length} {tx("files")}</span>
      )}
    </span>
  );
}

/** Editable list for record forms / custom card layouts (new and existing records). */
export function MultiFilesFieldInput({
  value,
  onChange,
  disabled = false,
  required = false,
  documentTypes,
  renderFile,
  renderSingle,
}: Common & {
  value: unknown;
  onChange: (v: FileEntry[]) => void;
  disabled?: boolean;
  required?: boolean;
  renderSingle: (p: SingleFileRenderProps) => ReactNode;
}) {
  const tx = useFilesText();
  const entries = normalizeFileEntries(value);
  const [adding, setAdding] = useState(false);
  const [addTypeId, setAddTypeId] = useState("");
  const [addDraft, setAddDraft] = useState<AnyFileValue | "">("");
  const [revisionFor, setRevisionFor] = useState<string | null>(null);
  const [revisionDraft, setRevisionDraft] = useState<AnyFileValue | "">("");
  const [openVersions, setOpenVersions] = useState<Set<string>>(new Set());
  const [toRemove, setToRemove] = useState<string | null>(null);
  const [tagDrafts, setTagDrafts] = useState<Record<string, string>>({});

  const typeProps = (typeId: string) => {
    const dt = documentTypes.find((d) => d.id === typeId);
    return {
      allowedSources: typeSources(dt),
      driveFolderId: dt?.driveFolderId,
      localFolderId: dt?.localFolderId ?? null,
      fieldNameTemplate: dt?.nameTemplateJson,
    };
  };

  const resetAdd = () => { setAdding(false); setAddTypeId(""); setAddDraft(""); };

  const commitTag = (entry: FileEntry) => {
    const v = (tagDrafts[entry.id] ?? "").trim();
    if (!v) return;
    onChange(setEntryTags(entries, entry.id, [...entry.tags, v]));
    setTagDrafts((p) => ({ ...p, [entry.id]: "" }));
  };

  return (
    <div className="space-y-2" data-testid="files-field-input">
      {required && entries.length === 0 && (
        <p className="text-xs text-red-600" data-testid="text-files-required">{tx("required")}</p>
      )}
      {entries.length === 0 && !adding && (
        <div className="flex items-center gap-2 rounded-md border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-400">
          <Layers className="h-3.5 w-3.5" /> {tx("empty")}
        </div>
      )}

      {entries.map((entry) => {
        const known = entryTypeKnown(documentTypes, entry.typeId);
        const locked = disabled || !known;
        const versionsOpen = openVersions.has(entry.id);
        return (
          <div key={entry.id} className="rounded-md border border-slate-200 bg-white p-2 shadow-[0_1px_0_rgba(15,23,42,0.03)]" data-testid={`files-entry-${entry.id}`}>
            <div className="flex min-w-0 items-center gap-1.5">
              <Select
                value={known ? entry.typeId : undefined}
                onValueChange={(v) => onChange(setEntryType(entries, entry.id, v))}
                disabled={disabled}
              >
                <SelectTrigger className="h-7 w-auto max-w-[45%] shrink-0 gap-1 px-2 text-xs" data-testid={`select-files-type-${entry.id}`} title={tx("typeNote")}>
                  <SelectValue placeholder={tx("unknownType")} />
                </SelectTrigger>
                <SelectContent>
                  {documentTypes.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <span dir="ltr" className="min-w-0 flex-1 truncate text-sm text-start">{renderFile(entry.file)}</span>
              {entry.versions.length > 0 && (
                <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 gap-1 px-1.5 text-xs text-slate-500"
                  data-testid={`button-files-versions-${entry.id}`}
                  onClick={() => setOpenVersions((p) => { const n = new Set(p); if (n.has(entry.id)) n.delete(entry.id); else n.add(entry.id); return n; })}>
                  <History className="h-3.5 w-3.5" /> {entry.versions.length + 1}
                </Button>
              )}
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-slate-500" disabled={locked}
                title={tx("revision")} data-testid={`button-files-revision-${entry.id}`}
                onClick={() => { setRevisionFor(entry.id); setRevisionDraft(""); }}>
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-slate-500 hover:text-red-600" disabled={disabled}
                title={tx("remove")} data-testid={`button-files-remove-${entry.id}`} onClick={() => setToRemove(entry.id)}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              <Tag className="h-3 w-3 text-slate-400" />
              {entry.tags.map((tag) => (
                <span key={tag} className="inline-flex items-center gap-0.5 rounded-full bg-blue-50 px-2 py-px text-[11px] text-blue-700" data-testid={`tag-files-${entry.id}-${tag}`}>
                  {tag}
                  {!locked && (
                    <button type="button" className="text-blue-400 hover:text-blue-700" aria-label={tx("remove")}
                      onClick={() => onChange(setEntryTags(entries, entry.id, entry.tags.filter((x) => x !== tag)))}>
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
              {!locked && (
                <input
                  className="h-6 min-w-[90px] flex-1 bg-transparent px-1 text-xs outline-none placeholder:text-slate-300"
                  placeholder={tx("tagPlaceholder")}
                  value={tagDrafts[entry.id] ?? ""}
                  data-testid={`input-files-tag-${entry.id}`}
                  onChange={(e) => setTagDrafts((p) => ({ ...p, [entry.id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); commitTag(entry); }
                  }}
                  onBlur={() => commitTag(entry)}
                />
              )}
            </div>

            {!known && (
              <p className="mt-1.5 text-xs text-amber-600" data-testid={`text-files-unknown-type-${entry.id}`}>{tx("unknownTypeHint")}</p>
            )}

            {revisionFor === entry.id && known && (
              <div className="mt-2 space-y-1.5 rounded border border-blue-100 bg-blue-50/40 p-2">
                {renderSingle({ value: revisionDraft, onChange: setRevisionDraft, disabled, ...typeProps(entry.typeId) })}
                <div className="flex gap-1">
                  <Button type="button" size="sm" className="h-7" disabled={!isAnyFileValue(revisionDraft)}
                    data-testid={`button-files-save-revision-${entry.id}`}
                    onClick={() => {
                      if (!isAnyFileValue(revisionDraft)) return;
                      onChange(replaceEntryFile(entries, entry.id, revisionDraft));
                      setRevisionFor(null); setRevisionDraft("");
                    }}>
                    {tx("saveRevision")}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setRevisionFor(null)}>{tx("cancel")}</Button>
                </div>
              </div>
            )}

            {versionsOpen && entry.versions.length > 0 && (
              <ol className="mt-2 space-y-1 border-s-2 border-slate-100 ps-2.5" data-testid={`list-files-versions-${entry.id}`}>
                <li className="flex min-w-0 items-center gap-2 text-xs">
                  <span className="shrink-0 font-medium text-slate-600">{tx("version")} {entry.versions.length + 1} · {tx("current")}</span>
                  <span dir="ltr" className="min-w-0 truncate">{renderFile(entry.file)}</span>
                </li>
                {entry.versions.map((v, i) => i).reverse().map((i) => (
                  <li key={i} className="flex min-w-0 items-center gap-2 text-xs text-slate-500" data-testid={`files-version-${entry.id}-${i}`}>
                    <span className="shrink-0">{tx("version")} {i + 1}</span>
                    <span dir="ltr" className="min-w-0 flex-1 truncate">{renderFile(entry.versions[i])}</span>
                    {!locked && (
                      <button type="button" className="shrink-0 text-[11px] text-blue-600 hover:underline"
                        data-testid={`button-files-promote-${entry.id}-${i}`}
                        onClick={() => onChange(promoteEntryVersion(entries, entry.id, i))}>
                        {tx("promote")}
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        );
      })}

      {adding ? (
        <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/60 p-2" data-testid="files-add-panel">
          <Select value={addTypeId || undefined} onValueChange={(v) => { setAddTypeId(v); setAddDraft(""); }}>
            <SelectTrigger className="h-8 text-xs" data-testid="select-files-add-type">
              <SelectValue placeholder={tx("chooseType")} />
            </SelectTrigger>
            <SelectContent>
              {documentTypes.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {addTypeId && (
            <div key={addTypeId}>
              {renderSingle({ value: addDraft, onChange: setAddDraft, disabled, ...typeProps(addTypeId) })}
            </div>
          )}
          <div className="flex gap-1">
            <Button type="button" size="sm" className="h-7" disabled={!addTypeId || !isAnyFileValue(addDraft)} data-testid="button-files-confirm-add"
              onClick={() => {
                if (!addTypeId || !isAnyFileValue(addDraft)) return;
                onChange(addFileEntry(entries, addTypeId, addDraft));
                resetAdd();
              }}>
              <Plus className="h-3.5 w-3.5" /> <span className="ms-1">{tx("confirmAdd")}</span>
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7" onClick={resetAdd}>{tx("cancel")}</Button>
          </div>
        </div>
      ) : documentTypes.length === 0 ? (
        <p className="text-xs text-amber-600">{tx("noTypes")}</p>
      ) : (
        <Button type="button" variant="outline" size="sm" className={cn("h-8 gap-1.5")} disabled={disabled}
          data-testid="button-files-add" onClick={() => setAdding(true)}>
          <FilePlus2 className="h-3.5 w-3.5" /> {tx("add")}
        </Button>
      )}

      <AlertDialog open={toRemove != null} onOpenChange={(o) => { if (!o) setToRemove(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("removeTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{tx("removeDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("cancel")}</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" data-testid="button-files-confirm-remove"
              onClick={() => { if (toRemove) onChange(removeFileEntry(entries, toRemove)); setToRemove(null); }}>
              {tx("remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

import { useState, type CSSProperties, type ReactNode } from "react";
import { Check, FileText, FolderOpen, History, Layers, Lock, MoreHorizontal, Plus, RefreshCw, Tag, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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

function fileName(file: AnyFileValue): string {
  const n = typeof file.name === "string" ? file.name : "";
  if (n) return n;
  const u = typeof file.url === "string" ? file.url : "";
  return u.split(/[?#]/)[0].split("/").filter(Boolean).pop() ?? "";
}

function fileExt(file: AnyFileValue): string {
  const n = fileName(file);
  const i = n.lastIndexOf(".");
  if (i <= 0 || i === n.length - 1) return "";
  const e = n.slice(i + 1);
  return e.length <= 5 && /^[a-z0-9]+$/i.test(e) ? e.toUpperCase() : "";
}

function fileSize(file: AnyFileValue, lang: string): string | null {
  const sz = file.size;
  if (typeof sz !== "number" || !Number.isFinite(sz) || sz < 0) return null;
  const u = lang === "ru" ? ["Б", "КБ", "МБ", "ГБ"] : ["B", "KB", "MB", "GB"];
  let v = sz; let k = 0;
  while (v >= 1024 && k < u.length - 1) { v /= 1024; k++; }
  const num = k === 0 ? String(v) : v.toLocaleString(lang === "he" ? "he-IL" : lang === "ru" ? "ru-RU" : "en-US", { maximumFractionDigits: v < 10 ? 1 : 0 });
  return `${num} ${u[k]}`;
}

/** Real file link; neutralises descendant truncation so long names wrap. */
function FullName({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span dir="ltr" className={cn(
      "block min-w-0 break-words [overflow-wrap:anywhere] text-start leading-snug",
      "[&_*]:!max-w-full [&_*]:!whitespace-normal [&_*]:![overflow:visible] [&_*]:![text-overflow:clip] [&_*]:[overflow-wrap:anywhere]",
      className,
    )}>{children}</span>
  );
}

function ExtIcon({ ext }: { ext: string }) {
  return (
    <span className="relative flex h-10 w-8 shrink-0 items-end justify-center rounded-[3px] border border-slate-200 bg-slate-50 pb-1" aria-hidden>
      <span className="absolute end-0 top-0 h-2 w-2 rounded-bl-[3px] border-b border-s border-slate-200 bg-white rtl:rounded-bl-none rtl:rounded-br-[3px]" />
      {ext ? (
        <span className="max-w-full truncate px-0.5 text-[8px] font-semibold tracking-wide text-slate-500">{ext}</span>
      ) : (
        <FileText className="mb-0.5 h-3.5 w-3.5 text-slate-400" />
      )}
    </span>
  );
}

/** Grouped document manager for record forms / custom card layouts. */
export function MultiFilesFieldInput({
  value,
  onChange,
  disabled = false,
  required = false,
  documentTypes,
  renderFile,
  renderSingle,
  title,
  titleStyle,
}: Common & {
  value: unknown;
  onChange: (v: FileEntry[]) => void;
  disabled?: boolean;
  required?: boolean;
  renderSingle: (p: SingleFileRenderProps) => ReactNode;
  /** When set, the panel renders its own header (field title + read-only badge). */
  title?: string;
  titleStyle?: CSSProperties;
}) {
  const tx = useFilesText();
  const { lang } = useLang();
  const entries = normalizeFileEntries(value);
  const [adding, setAdding] = useState(false);
  const [addTypeId, setAddTypeId] = useState("");
  const [addDraft, setAddDraft] = useState<AnyFileValue | "">("");
  const [revisionFor, setRevisionFor] = useState<string | null>(null);
  const [revisionDraft, setRevisionDraft] = useState<AnyFileValue | "">("");
  const [openVersions, setOpenVersions] = useState<Set<string>>(new Set());
  const [tagsOpen, setTagsOpen] = useState<Set<string>>(new Set());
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

  const toggle = (set: (f: (p: Set<string>) => Set<string>) => void, id: string) =>
    set((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const resetAdd = () => { setAdding(false); setAddTypeId(""); setAddDraft(""); };

  const commitTag = (entry: FileEntry) => {
    const v = (tagDrafts[entry.id] ?? "").trim();
    if (!v) return;
    if (!entry.tags.includes(v)) onChange(setEntryTags(entries, entry.id, [...entry.tags, v]));
    setTagDrafts((p) => ({ ...p, [entry.id]: "" }));
  };

  // Groups follow configured type order; entries with removed types collect at the end.
  const groups: { id: string; name: string; known: boolean; items: FileEntry[] }[] = [];
  for (const d of documentTypes) {
    const items = entries.filter((e) => e.typeId === d.id);
    if (items.length) groups.push({ id: d.id, name: d.name, known: true, items });
  }
  const orphans = entries.filter((e) => !entryTypeKnown(documentTypes, e.typeId));
  if (orphans.length) groups.push({ id: "__unknown", name: tx("unknownType"), known: false, items: orphans });

  const canAdd = !disabled && documentTypes.length > 0;

  const addButton = canAdd && !adding ? (
    <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 gap-1.5 border-blue-200 text-blue-700 hover:bg-blue-50 hover:text-blue-800"
      data-testid="button-files-add" onClick={() => setAdding(true)}>
      <Plus className="h-3.5 w-3.5" /> {tx("add")}
    </Button>
  ) : null;

  const renderRow = (entry: FileEntry) => {
    const known = entryTypeKnown(documentTypes, entry.typeId);
    const locked = disabled || !known;
    const versionsOpen = openVersions.has(entry.id);
    const showTagEditor = !locked && tagsOpen.has(entry.id);
    const ext = fileExt(entry.file);
    const size = fileSize(entry.file, lang);
    const meta = [ext, size].filter(Boolean) as string[];
    return (
      <li key={entry.id} className="rounded-md border border-slate-200 bg-white px-3 py-2.5" data-testid={`files-entry-${entry.id}`}>
        <div className="flex min-w-0 items-start gap-3">
          <ExtIcon ext={ext} />
          <div className="min-w-0 flex-1">
            <FullName className="text-sm font-medium">{renderFile(entry.file)}</FullName>
            {(meta.length > 0 || entry.versions.length > 0) && (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500" data-testid={`text-files-meta-${entry.id}`}>
                {meta.map((m, i) => (
                  <span key={m} className="inline-flex items-center gap-1.5">{i > 0 && <span aria-hidden>·</span>}<span dir="ltr">{m}</span></span>
                ))}
                {entry.versions.length > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    {meta.length > 0 && <span aria-hidden>·</span>}
                    <button type="button" className="inline-flex items-center gap-1 rounded text-slate-500 hover:text-blue-700"
                      aria-expanded={versionsOpen} data-testid={`button-files-versions-${entry.id}`}
                      onClick={() => toggle(setOpenVersions, entry.id)}>
                      <History className="h-3 w-3" /> {tx("versions")}: {entry.versions.length + 1}
                    </button>
                  </span>
                )}
              </div>
            )}
            {(entry.tags.length > 0 || showTagEditor) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                {entry.tags.map((tag) => (
                  <span key={tag} className="inline-flex max-w-full items-center gap-0.5 rounded-full bg-slate-100 px-2 py-px text-[11px] text-slate-600 [overflow-wrap:anywhere]" data-testid={`tag-files-${entry.id}-${tag}`}>
                    {tag}
                    {showTagEditor && (
                      <button type="button" className="shrink-0 text-slate-400 hover:text-red-600" aria-label={tx("remove")}
                        onClick={() => onChange(setEntryTags(entries, entry.id, entry.tags.filter((x) => x !== tag)))}>
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                ))}
                {showTagEditor && (
                  <input
                    autoFocus
                    className="h-6 min-w-[110px] flex-1 rounded border border-slate-200 bg-white px-1.5 text-xs outline-none placeholder:text-slate-300 focus:border-blue-300"
                    placeholder={tx("tagPlaceholder")}
                    value={tagDrafts[entry.id] ?? ""}
                    data-testid={`input-files-tag-${entry.id}`}
                    onChange={(e) => setTagDrafts((p) => ({ ...p, [entry.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === ",") { e.preventDefault(); commitTag(entry); }
                      if (e.key === "Escape") toggle(setTagsOpen, entry.id);
                    }}
                    onBlur={() => commitTag(entry)}
                  />
                )}
              </div>
            )}
          </div>
          {!disabled && (
            <div className="flex shrink-0 items-center gap-1">
              {known && (
                <Button type="button" variant="outline" size="icon" className="h-8 w-8 text-slate-500"
                  title={tx("revision")} aria-label={tx("revision")} data-testid={`button-files-revision-${entry.id}`}
                  onClick={() => { setRevisionFor(entry.id); setRevisionDraft(""); }}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button type="button" variant="outline" size="icon" className="h-8 w-8 text-slate-500 hover:text-red-600"
                title={tx("remove")} aria-label={tx("remove")} data-testid={`button-files-remove-${entry.id}`} onClick={() => setToRemove(entry.id)}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-slate-500"
                    title={tx("more")} aria-label={tx("more")} data-testid={`button-files-menu-${entry.id}`}>
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuLabel className="text-xs font-medium text-slate-500">{tx("changeType")}</DropdownMenuLabel>
                  {documentTypes.map((d) => (
                    <DropdownMenuItem key={d.id} className="gap-2 text-sm" data-testid={`menu-files-type-${entry.id}-${d.id}`}
                      onSelect={() => { if (d.id !== entry.typeId) onChange(setEntryType(entries, entry.id, d.id)); }}>
                      <Check className={cn("h-3.5 w-3.5 shrink-0", d.id === entry.typeId ? "opacity-100" : "opacity-0")} />
                      <span className="min-w-0 break-words">{d.name}</span>
                    </DropdownMenuItem>
                  ))}
                  {known && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="gap-2 text-sm" data-testid={`menu-files-tags-${entry.id}`}
                        onSelect={() => toggle(setTagsOpen, entry.id)}>
                        <Tag className="h-3.5 w-3.5" /> {tx("editTags")}
                      </DropdownMenuItem>
                    </>
                  )}
                  <p className="px-2 pb-1.5 pt-1 text-[11px] leading-snug text-slate-400">{tx("typeNote")}</p>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>

        {!known && !disabled && (
          <p className="mt-2 text-xs text-amber-700" data-testid={`text-files-unknown-type-${entry.id}`}>{tx("unknownTypeHint")}</p>
        )}

        {revisionFor === entry.id && known && !disabled && (
          <div className="mt-2.5 space-y-2 rounded-md border border-blue-100 bg-blue-50/50 p-2.5">
            {renderSingle({ value: revisionDraft, onChange: setRevisionDraft, ...typeProps(entry.typeId) })}
            <div className="flex flex-wrap gap-1">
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
          <ol className="mt-2.5 space-y-1.5 border-s-2 border-slate-100 ps-3 ms-11" data-testid={`list-files-versions-${entry.id}`}>
            <li className="text-xs">
              <span className="font-medium text-slate-600">{tx("version")} {entry.versions.length + 1} · {tx("current")}</span>
              <FullName className="text-slate-700">{renderFile(entry.file)}</FullName>
            </li>
            {entry.versions.map((_, i) => i).reverse().map((i) => (
              <li key={i} className="text-xs text-slate-500" data-testid={`files-version-${entry.id}-${i}`}>
                <div className="flex items-center justify-between gap-2">
                  <span>{tx("version")} {i + 1}</span>
                  {!locked && (
                    <button type="button" className="shrink-0 text-[11px] text-blue-600 hover:underline"
                      data-testid={`button-files-promote-${entry.id}-${i}`}
                      onClick={() => onChange(promoteEntryVersion(entries, entry.id, i))}>
                      {tx("promote")}
                    </button>
                  )}
                </div>
                <FullName>{renderFile(entry.versions[i])}</FullName>
              </li>
            ))}
          </ol>
        )}
      </li>
    );
  };

  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white" data-testid="files-field-input">
      {(title || addButton) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5 sm:px-4">
          {title ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="min-w-0 break-words text-sm font-semibold text-slate-900" style={titleStyle} data-testid="text-files-title">
                {title}{required && <span className="ms-0.5 text-red-500">*</span>}
              </span>
              {disabled && (
                <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500" data-testid="badge-files-readonly">
                  <Lock className="h-3 w-3" /> {tx("readOnly")}
                </span>
              )}
            </div>
          ) : <span />}
          {addButton}
        </div>
      )}

      <div className="px-3 pb-3 sm:px-4">
        {required && entries.length === 0 && (
          <p className="pt-3 text-xs text-red-600" data-testid="text-files-required">{tx("required")}</p>
        )}

        {adding && !disabled && (
          <div className="mt-3 space-y-2 rounded-md border border-blue-100 bg-blue-50/40 p-2.5" data-testid="files-add-panel">
            <Select value={addTypeId || undefined} onValueChange={(v) => { setAddTypeId(v); setAddDraft(""); }}>
              <SelectTrigger className="h-auto min-h-8 whitespace-normal py-1 text-start text-xs [&>span]:!line-clamp-none [&>span]:whitespace-normal" data-testid="select-files-add-type">
                <SelectValue placeholder={tx("chooseType")} />
              </SelectTrigger>
              <SelectContent>
                {documentTypes.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {addTypeId && (
              <div key={addTypeId}>
                {renderSingle({ value: addDraft, onChange: setAddDraft, ...typeProps(addTypeId) })}
              </div>
            )}
            <div className="flex flex-wrap gap-1">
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
        )}

        {entries.length === 0 && !adding && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-400">
            <Layers className="h-3.5 w-3.5 shrink-0" /> {tx("empty")}
          </div>
        )}

        {groups.map((g) => (
          <section key={g.id} className="border-b border-slate-200 py-3 last:border-b-0 last:pb-0" data-testid={`files-group-${g.id}`}>
            <h4 className="mb-2 flex min-w-0 items-center gap-2">
              <FolderOpen className={cn("h-4 w-4 shrink-0", g.known ? "text-slate-500" : "text-amber-600")} aria-hidden />
              <span className={cn("min-w-0 break-words text-sm font-semibold", g.known ? "text-slate-800" : "text-amber-700")}>{g.name}</span>
              <span className="shrink-0 rounded-full bg-slate-100 px-2 text-xs font-medium leading-5 text-slate-600" data-testid={`text-files-group-count-${g.id}`}>{g.items.length}</span>
            </h4>
            <ul className="space-y-2">{g.items.map(renderRow)}</ul>
          </section>
        ))}

        {!disabled && documentTypes.length === 0 && (
          <p className="pt-3 text-xs text-amber-700">{tx("noTypes")}</p>
        )}
      </div>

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

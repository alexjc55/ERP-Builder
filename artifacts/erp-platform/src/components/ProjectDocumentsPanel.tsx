import { useMemo, useRef, useState } from "react";
import {
  useGetProjectDocuments,
  getGetProjectDocumentsQueryKey,
  useCreateProjectDocument,
  useUpdateProjectDocument,
  useAddProjectDocumentLink,
  type ProjectDocument,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { AlertTriangle, Archive, ArchiveRestore, Check, ExternalLink, FileText, FolderOpen, Link2, Loader2, Lock, Pencil, Plus, RefreshCw, Upload, Users } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useLang } from "@/lib/i18n";
import { isFileValue, isLinkFile } from "@/lib/storage";
import { ManagedFileViewer } from "./ManagedFileViewer";
import {
  projectDocStrings, parseTags, isValidUrl, isDriveUrl, revisionFile, revisionName,
  errStatus, errText, uploadProjectDocumentFile, type ProjectDocStrings,
} from "@/lib/projectDocuments";

type Scope = "all" | "shared" | "own";
type FormState = { mode: "create" } | { mode: "edit"; doc: ProjectDocument } | null;

export function ProjectDocumentsPanel({ recordId }: { recordId: number }) {
  const { lang } = useLang();
  const s = projectDocStrings(lang);
  const { toast } = useToast();
  const qc = useQueryClient();
  const key = getGetProjectDocumentsQueryKey(recordId);
  const q = useGetProjectDocuments(recordId, { query: { queryKey: key, enabled: !!recordId, refetchInterval: 30_000, retry: false } });
  const [scope, setScope] = useState<Scope>("all");
  const [showArchived, setShowArchived] = useState(false);
  const [form, setForm] = useState<FormState>(null);
  const [linkFor, setLinkFor] = useState<ProjectDocument | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<number | null>(null);

  const refetch = () => qc.invalidateQueries({ queryKey: key });
  const onErr = (err: unknown) => {
    const st = errStatus(err);
    if (st === 409 || st === 412) setBanner(s.conflict);
    else { setBanner(errText(err) ?? s.error); toast({ title: s.error, description: errText(err), variant: "destructive" }); }
    void refetch();
  };
  const update = useUpdateProjectDocument({ mutation: { onSuccess: () => { setBanner(null); void refetch(); }, onError: onErr } });

  const data = q.data;
  const docs = useMemo(() => (data?.documents ?? []).filter(d =>
    (showArchived || !d.archived) &&
    (scope === "all" || (scope === "shared" ? d.ownerId == null : d.ownerId != null))), [data, scope, showArchived]);
  const allDocs = data?.documents ?? [];
  const typeOptions = useMemo(() => Array.from(new Set(allDocs.map(d => d.type).filter(Boolean))).sort(), [allDocs]);
  const tagOptions = useMemo(() => Array.from(new Set(allDocs.flatMap(d => d.tags))).sort(), [allDocs]);

  if (q.isLoading) return (
    <section className="space-y-2 pt-2" data-testid="project-documents-loading">
      <Skeleton className="h-5 w-40" /><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" />
    </section>
  );
  if (q.isError && !data) return (
    <section role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="project-documents-error">
      <span>{s.loadError}{errText(q.error) ? `: ${errText(q.error)}` : ""}</span>
      <Button size="sm" variant="outline" onClick={() => void q.refetch()} data-testid="button-project-documents-retry"><RefreshCw className="h-3.5 w-3.5 me-1.5" />{s.retry}</Button>
    </section>
  );
  if (!data || !data.enabled) return null;

  const canCreate = data.canWrite || data.canShare;
  const archivedCount = allDocs.filter(d => d.archived).length;

  const doUpload = async (doc: ProjectDocument, file: File) => {
    setUploadingId(doc.id);
    try { await uploadProjectDocumentFile(doc.id, doc.version, file); setBanner(null); toast({ title: s.saved }); void refetch(); }
    catch (e) { onErr(e); }
    finally { setUploadingId(null); }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-gradient-to-b from-slate-50/80 to-white" data-testid="project-documents-panel">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-sky-600 text-white"><FolderOpen className="h-4 w-4" /></span>
          <h3 className="text-sm font-semibold text-slate-800">{s.title}</h3>
          <span className="font-mono text-xs text-slate-400">{allDocs.length - archivedCount}</span>
          {q.isFetching && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs" role="tablist">
            {(["all", "shared", "own"] as Scope[]).map(k => (
              <button key={k} type="button" role="tab" aria-selected={scope === k} onClick={() => setScope(k)}
                className={`rounded px-2 py-1 transition-colors ${scope === k ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`}
                data-testid={`tab-project-docs-${k}`}>{s[k]}</button>
            ))}
          </div>
          {archivedCount > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-slate-500">
              <Switch checked={showArchived} onCheckedChange={setShowArchived} data-testid="switch-project-docs-archived" />{s.showArchived} ({archivedCount})
            </label>
          )}
          {canCreate && (
            <Button size="sm" type="button" className="h-8 bg-sky-600 hover:bg-sky-700" onClick={() => setForm({ mode: "create" })} data-testid="button-project-doc-add">
              <Plus className="h-3.5 w-3.5 me-1" />{s.add}
            </Button>
          )}
        </div>
      </header>

      <div className="space-y-3 p-4">
        {banner && (
          <div role="alert" className="flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="project-docs-banner">
            <span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{banner}</span>
            <button type="button" className="text-xs underline" onClick={() => setBanner(null)}>OK</button>
          </div>
        )}
        {q.isError && <p role="alert" className="text-xs text-red-600">{s.loadError}{errText(q.error) ? `: ${errText(q.error)}` : ""}</p>}
        {data.projectId == null ? (
          <p className="text-sm text-slate-500" data-testid="text-project-docs-no-project">{s.noProject}</p>
        ) : docs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center" data-testid="project-docs-empty">
            <FileText className="mx-auto mb-2 h-6 w-6 text-slate-300" />
            <p className="text-sm font-medium text-slate-600">{s.empty}</p>
            <p className="mt-1 text-xs text-slate-400">{s.emptyHint}</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {docs.map(doc => (
              <DocumentRow key={doc.id} doc={doc} s={s} lang={lang}
                busy={update.isPending || uploadingId === doc.id} uploading={uploadingId === doc.id}
                onEdit={() => setForm({ mode: "edit", doc })}
                onLink={() => setLinkFor(doc)}
                onUpload={f => void doUpload(doc, f)}
                onCurrent={revId => update.mutate({ id: doc.id, data: { expectedVersion: doc.version, currentRevisionId: revId } })}
                onArchive={() => update.mutate({ id: doc.id, data: { expectedVersion: doc.version, archived: !doc.archived } })}
              />
            ))}
          </ul>
        )}
      </div>

      <datalist id={`pd-types-${recordId}`}>{typeOptions.map(t => <option key={t} value={t} />)}</datalist>
      <DocumentFormDialog state={form} recordId={recordId} s={s} canOwn={data.projectId !== recordId && data.canWrite} canShare={data.canShare}
        typeListId={`pd-types-${recordId}`} tagOptions={tagOptions}
        onClose={() => setForm(null)} onDone={() => { setForm(null); setBanner(null); void refetch(); }} onError={onErr} />
      <LinkDialog doc={linkFor} s={s} onClose={() => setLinkFor(null)}
        onDone={() => { setLinkFor(null); setBanner(null); void refetch(); }} onError={onErr} />
    </section>
  );
}

function DocumentRow({ doc, s, lang, busy, uploading, onEdit, onLink, onUpload, onCurrent, onArchive }: {
  doc: ProjectDocument; s: ProjectDocStrings; lang: string; busy: boolean; uploading: boolean;
  onEdit: () => void; onLink: () => void; onUpload: (f: File) => void; onCurrent: (id: number) => void; onArchive: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const shared = doc.ownerId == null;
  const locale = lang === "he" ? "he-IL" : lang === "en" ? "en-GB" : "ru-RU";
  const current = doc.revisions.find(r => r.id === doc.currentRevisionId);
  const revs = [...doc.revisions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <li className={`rounded-lg border bg-white ${doc.archived ? "border-slate-200 opacity-60" : "border-slate-200"}`} data-testid={`project-doc-${doc.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-medium text-slate-800" data-testid={`text-project-doc-title-${doc.id}`}>{current ? <DocumentFile file={revisionFile(current)} name={revisionName(current)} label={doc.title} /> : doc.title}</span>
            {doc.type && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{doc.type}</span>}
            <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] ${shared ? "bg-sky-50 text-sky-700" : "bg-amber-50 text-amber-700"}`} data-testid={`badge-project-doc-scope-${doc.id}`}>
              {shared ? <Users className="h-3 w-3" /> : <Lock className="h-3 w-3" />}{shared ? s.shared : s.own}
            </span>
            {doc.archived && <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] text-indigo-600">{s.archived}</span>}
            {!doc.canWrite && <span className="text-[11px] text-slate-400">{s.readOnly}</span>}
          </div>
          {doc.tags.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">{doc.tags.map(t => <span key={t} className="rounded-full border border-slate-200 px-1.5 text-[11px] text-slate-500">{t}</span>)}</div>
          )}
        </div>
        {doc.canWrite && (
          <div className="flex flex-wrap items-center gap-1">
            <input ref={fileRef} type="file" className="hidden" data-testid={`input-project-doc-file-${doc.id}`}
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onUpload(f); }} />
            {!doc.archived && <>
              <Button size="sm" variant="outline" type="button" className="h-7 px-2 text-xs" disabled={busy} onClick={() => fileRef.current?.click()} data-testid={`button-project-doc-upload-${doc.id}`}>
                {uploading ? <Loader2 className="h-3.5 w-3.5 me-1 animate-spin" /> : <Upload className="h-3.5 w-3.5 me-1" />}{uploading ? s.uploading : s.upload}
              </Button>
              <Button size="sm" variant="outline" type="button" className="h-7 px-2 text-xs" disabled={busy} onClick={onLink} data-testid={`button-project-doc-link-${doc.id}`}>
                <Link2 className="h-3.5 w-3.5 me-1" />{s.addUrl}
              </Button>
              <Button size="icon" variant="ghost" type="button" className="h-7 w-7" disabled={busy} onClick={onEdit} aria-label={s.edit} data-testid={`button-project-doc-edit-${doc.id}`}><Pencil className="h-3.5 w-3.5" /></Button>
            </>}
            <Button size="icon" variant="ghost" type="button" className="h-7 w-7" disabled={busy} onClick={onArchive} aria-label={doc.archived ? s.unarchive : s.archive} title={doc.archived ? s.unarchive : s.archive} data-testid={`button-project-doc-archive-${doc.id}`}>
              {doc.archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
            </Button>
          </div>
        )}
      </div>
      <div className="border-t border-slate-100 px-3 py-2">
        {revs.length === 0 ? <p className="text-xs text-slate-400">{s.noRevisions}</p> : (
          <ul className="space-y-1" aria-label={s.revisions}>
            {revs.map((r, i) => {
              const isCur = r.id === doc.currentRevisionId;
              const f = revisionFile(r);
              return (
                <li key={r.id} className={`flex items-center justify-between gap-2 rounded px-2 py-1 text-xs ${isCur ? "bg-emerald-50" : ""}`} data-testid={`row-project-doc-rev-${r.id}`}>
                  <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                    <span className="font-mono text-slate-400">r{revs.length - i}</span>
                    <DocumentFile file={f} name={revisionName(r)} />
                    <span className="shrink-0 text-slate-400">{new Date(r.createdAt).toLocaleString(locale)}</span>
                  </span>
                  {isCur ? (
                    <span className="inline-flex shrink-0 items-center gap-1 font-medium text-emerald-700" data-testid={`badge-project-doc-current-${r.id}`}><Check className="h-3 w-3" />{s.current}</span>
                  ) : doc.canWrite && !doc.archived ? (
                    <button type="button" disabled={busy} className="shrink-0 text-sky-700 hover:underline disabled:opacity-50" onClick={() => onCurrent(r.id)} data-testid={`button-project-doc-current-${r.id}`}>{s.makeCurrent}</button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </li>
  );
}

function DocumentFile({ file, name, label }: { file: ReturnType<typeof revisionFile>; name: string; label?: string }) {
  const value = { ...file, name };
  if (isFileValue(value) && !isLinkFile(value)) return <ManagedFileViewer file={value} label={label} />;
  const url = file.url || file.webViewLink;
  if (!url || !isValidUrl(url)) return <span className="truncate">{label || name}</span>;
  return <a className="inline-flex min-w-0 max-w-full items-center gap-1 text-blue-600 hover:underline" href={url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>
    <span className="truncate">{label || name}</span><ExternalLink className="size-3 shrink-0" />
  </a>;
}

function DocumentFormDialog({ state, recordId, s, canOwn, canShare, typeListId, tagOptions, onClose, onDone, onError }: {
  state: FormState; recordId: number; s: ProjectDocStrings; canOwn: boolean; canShare: boolean; typeListId: string; tagOptions: string[];
  onClose: () => void; onDone: () => void; onError: (e: unknown) => void;
}) {
  const editing = state?.mode === "edit" ? state.doc : null;
  const [title, setTitle] = useState("");
  const [type, setType] = useState("");
  const [tags, setTags] = useState("");
  const [shared, setShared] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const initFor = useRef<string | null>(null);
  const tag = state ? (editing ? `e${editing.id}:${editing.version}` : "c") : null;
  if (tag !== initFor.current) {
    initFor.current = tag;
    if (state) {
      setTitle(editing?.title ?? ""); setType(editing?.type ?? ""); setTags(editing?.tags.join(", ") ?? "");
      setShared(editing ? editing.ownerId == null : !canOwn && canShare); setErr(null);
    }
  }
  const create = useCreateProjectDocument({ mutation: { onSuccess: onDone, onError } });
  const update = useUpdateProjectDocument({ mutation: { onSuccess: onDone, onError } });
  const pending = create.isPending || update.isPending;
  const submit = () => {
    if (!title.trim()) { setErr(s.titleRequired); return; }
    if (!type.trim()) { setErr(s.typeRequired); return; }
    const body = { title: title.trim(), type: type.trim(), tags: parseTags(tags) };
    if (editing) update.mutate({ id: editing.id, data: { expectedVersion: editing.version, ...body } });
    else create.mutate({ id: recordId, data: { ...body, shared } });
  };
  const tagListId = `${typeListId}-tags`;
  return (
    <Dialog open={!!state} onOpenChange={o => { if (!o && !pending) onClose(); }}>
      <DialogContent className="max-w-md" data-testid="dialog-project-doc-form">
        <DialogHeader>
          <DialogTitle>{editing ? s.edit : s.add}</DialogTitle>
          <DialogDescription>{s.title}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <div className="space-y-1.5">
            <Label htmlFor="pd-title">{s.docTitle}</Label>
            <Input id="pd-title" value={title} maxLength={200} onChange={e => setTitle(e.target.value)} data-testid="input-project-doc-title" />
            {err && <p className="text-xs text-red-600">{err}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pd-type">{s.type}</Label>
            <Input id="pd-type" list={typeListId} value={type} maxLength={80} onChange={e => setType(e.target.value)} data-testid="input-project-doc-type" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pd-tags">{s.tags}</Label>
            <Input id="pd-tags" list={tagListId} value={tags} onChange={e => setTags(e.target.value)} placeholder={s.tagsHint} data-testid="input-project-doc-tags" />
            <datalist id={tagListId}>{tagOptions.map(t => <option key={t} value={tags.includes(",") ? `${tags.slice(0, tags.lastIndexOf(",") + 1)} ${t}` : t} />)}</datalist>
          </div>
          {!editing && (
            <div className="space-y-1.5">
              <Label>{s.scope}</Label>
              <div className="grid grid-cols-2 gap-2">
                {[{ v: true, label: s.shared, hint: s.sharedHint, ok: canShare, Icon: Users }, { v: false, label: s.own, hint: s.ownHint, ok: canOwn, Icon: Lock }].map(o => (
                  <button key={String(o.v)} type="button" disabled={!o.ok} onClick={() => setShared(o.v)}
                    className={`rounded-lg border p-2 text-start text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${shared === o.v ? "border-sky-500 bg-sky-50" : "border-slate-200 hover:bg-slate-50"}`}
                    data-testid={`button-project-doc-scope-${o.v ? "shared" : "own"}`}>
                    <span className="flex items-center gap-1 font-medium text-slate-800"><o.Icon className="h-3.5 w-3.5" />{o.label}</span>
                    <span className="mt-0.5 block text-slate-500">{o.hint}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" type="button" onClick={onClose} disabled={pending}>{s.cancel}</Button>
          <Button type="button" className="bg-sky-600 hover:bg-sky-700" onClick={submit}
            disabled={pending || (!editing && (shared ? !canShare : !canOwn))} data-testid="button-project-doc-save">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : editing ? s.save : s.create}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinkDialog({ doc, s, onClose, onDone, onError }: {
  doc: ProjectDocument | null; s: ProjectDocStrings; onClose: () => void; onDone: () => void; onError: (e: unknown) => void;
}) {
  const [url, setUrl] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const add = useAddProjectDocumentLink({ mutation: { onSuccess: () => { setUrl(""); onDone(); }, onError } });
  const submit = () => {
    if (!doc) return;
    if (!isValidUrl(url)) { setErr(s.invalidUrl); return; }
    setErr(null);
    add.mutate({ id: doc.id, data: { expectedVersion: doc.version, url: url.trim() } });
  };
  return (
    <Dialog open={!!doc} onOpenChange={o => { if (!o && !add.isPending) { setUrl(""); setErr(null); onClose(); } }}>
      <DialogContent className="max-w-md" data-testid="dialog-project-doc-link">
        <DialogHeader>
          <DialogTitle>{s.addUrl}{doc ? ` — ${doc.title}` : ""}</DialogTitle>
          <DialogDescription>{s.urlHint}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5 py-1">
          <Label htmlFor="pd-url">{s.url}</Label>
          <Input id="pd-url" type="url" dir="ltr" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://" data-testid="input-project-doc-url" />
          {err && <p className="text-xs text-red-600">{err}</p>}
          {isDriveUrl(url) && <p className="text-xs text-slate-500">{s.urlHint}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" type="button" onClick={onClose} disabled={add.isPending}>{s.cancel}</Button>
          <Button type="button" className="bg-sky-600 hover:bg-sky-700" onClick={submit} disabled={add.isPending || !url.trim()} data-testid="button-project-doc-link-save">
            {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : s.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

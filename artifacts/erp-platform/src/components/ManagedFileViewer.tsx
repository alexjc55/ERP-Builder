import { CopyFileLink } from "./CopyFileLink";
import { useEffect, useRef, useState } from "react";
import { Cloud, Download, ExternalLink, FileText, Loader2, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { HoverCard, HoverCardTrigger, HoverCardContent } from "@/components/ui/hover-card";
import { fetchManagedFile, isGDriveFile, type ManagedFile } from "@/lib/storage";
import { WordPreview } from "./WordPreview";
import { previewKind, previewText, asPdf, wordPages } from "@/lib/filePreview";
import { useLang, useT } from "@/lib/i18n";

const messages = {
  ru: {
    download: "Скачать",
    unsupported: "Для этого формата нет встроенного просмотра.",
    failed: "Не удалось загрузить файл.",
    retry: "Повторить",
    text: "Текст документа",
    zoomIn: "Увеличить",
    zoomOut: "Уменьшить",
    large: "Нажмите, чтобы открыть большой файл.",
  },
  en: {
    download: "Download",
    unsupported: "This format cannot be displayed here.",
    failed: "Could not load file.",
    retry: "Retry",
    text: "Document text",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    large: "Click to open this large file.",
  },
  he: {
    download: "הורדה",
    unsupported: "אין תצוגה מקדימה לסוג הקובץ הזה.",
    failed: "טעינת הקובץ נכשלה.",
    retry: "ניסיון נוסף",
    text: "טקסט המסמך",
    zoomIn: "הגדלה",
    zoomOut: "הקטנה",
    large: "לחצו כדי לפתוח קובץ גדול זה.",
  },
};

type Preview = {
  kind: ReturnType<typeof previewKind> | "error" | "large";
  url?: string;
  text?: string;
  original?: string;
  nodes?: Node[];
};
export function ManagedFileViewer({ file, label, local, initiallyOpen }: { file: ManagedFile; label?: string; local?: File; initiallyOpen?: boolean }) {
  const key = isGDriveFile(file) ? `drive:${file.fileId}` : `server:${file.path}`;
  return <Viewer key={`${key}:${file.name}:${file.contentType}`} file={file} label={label} local={local} initiallyOpen={initiallyOpen} />;
}
function Viewer({ file, label, local, initiallyOpen }: { file: ManagedFile; label?: string; local?: File; initiallyOpen?: boolean }) {
  const t = useT(),
    { lang } = useLang(),
    s = messages[lang];
  const [copyActive, setCopyActive] = useState(false);
  const [hover, setHover] = useState(false),
    [open, setOpen] = useState(!!initiallyOpen),
    [retry, setRetry] = useState(0),
    [zoom, setZoom] = useState(1);
  const [side, setSide] = useState<"top" | "bottom">("bottom");
  const [preview, setPreview] = useState<Preview>();
  const trigger = useRef<HTMLButtonElement>(null);
  const drive = isGDriveFile(file);
  const driveLink =
    drive && file.webViewLink && /^https:\/\/(drive|docs)\.google\.com\//i.test(file.webViewLink)
      ? file.webViewLink
      : null;
  const identity = drive ? file.fileId : file.path;
  const kind = previewKind(file.contentType, file.name);
  // Reuse an already loaded local/server preview on click. Drive thumbnails
  // and heavyweight or unsupported files still need the original on demand.
  const separate = (drive && !local && kind !== "docx") || (file.size ?? 0) > 20 * 1024 * 1024 || kind === "other";
  const mode = open ? "full" : hover ? (separate ? "hover" : "full") : "off";
  useEffect(() => {
    if (mode === "off") {
      setPreview(undefined);
      return;
    }
    const controller = new AbortController(),
      { signal } = controller;
    const urls: string[] = [];
    function objectUrl(blob: Blob) {
      signal.throwIfAborted();
      const u = URL.createObjectURL(blob);
      urls.push(u);
      return u;
    }
    async function read(): Promise<Preview> {
      if (mode === "hover" && drive && !local) {
        try {
          const thumb = await fetchManagedFile(file, signal, true);
          if (thumb.size) return { kind: "image", url: objectUrl(thumb) };
        } catch {
          signal.throwIfAborted();
        }
      }
      if (mode === "hover" && kind === "other") return { kind: "other" };
      if (mode === "hover" && (file.size ?? 0) > 20 * 1024 * 1024) return { kind: "large" };
      const blob = local ?? (await fetchManagedFile(file, signal));
      signal.throwIfAborted();
      const original = objectUrl(blob.slice(0, blob.size, "application/octet-stream"));
      try {
        if (kind === "pdf") return { kind, url: objectUrl(await asPdf(blob)), original };
        if (kind === "docx") return { kind, nodes: await wordPages(blob, signal), original };
        if (kind === "text") {
          const text = await previewText(blob);
          return { kind: text ? kind : "other", text, original };
        }
        return { kind, url: kind === "other" ? undefined : objectUrl(blob), original };
      } catch {
        return { kind: "other", original };
      }
    }
    setPreview(undefined);
    read().then(
      (value) => {
        if (!signal.aborted) setPreview(value);
      },
      () => {
        if (!signal.aborted) setPreview({ kind: "error" });
      },
    );
    return () => {
      controller.abort();
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [mode, identity, drive, kind, file.size, local, retry]);
  const failed = () => setPreview((p) => (p ? { ...p, kind: "other" } : p));
  function body(full: boolean) {
    if (!preview) return <Loader2 className="m-auto size-6 animate-spin text-blue-600" role="status" />;
    switch (preview.kind) {
      case "error":
        return (
          <div role="alert" className="m-auto p-5 text-center text-sm">
            {s.failed}
            {full && (
              <button
                type="button"
                className="block mx-auto mt-2 text-blue-700 underline"
                onClick={() => setRetry((r) => r + 1)}
              >
                {s.retry}
              </button>
            )}
          </div>
        );
      case "image":
        return (
          <img
            alt={file.name}
            src={preview.url}
            onError={failed}
            className="m-auto block shrink-0 object-contain"
            style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%`, maxWidth: "none" }}
          />
        );
      case "pdf":
        return (
          <iframe
            title={file.name}
            src={`${preview.url}#${full ? "view=FitH" : "toolbar=0&navpanes=0&view=Fit"}`}
            className="h-full w-full border-0"
          />
        );
      case "video":
        return (
          <video
            src={preview.url}
            controls={full}
            muted={!full}
            playsInline
            className="w-full h-full"
            onError={failed}
          />
        );
      case "audio":
        return <audio src={preview.url} controls className="m-auto max-w-full" onError={failed} />;
      case "docx":
        return <WordPreview nodes={preview.nodes!} full={full} zoom={zoom} name={file.name} />;
      case "text":
        return (
          <div className="w-full p-4 bg-white text-sm">
            <p className="text-xs text-slate-500 mb-2">{s.text}</p>
            <div dir="auto" className="whitespace-pre-wrap break-words">
              {full ? preview.text : preview.text?.slice(0, 900)}
            </div>
          </div>
        );
      default:
        return (
          <div className="m-auto text-center text-sm p-4">
            <FileText className="mx-auto mb-2 size-9 text-slate-400" />
            {preview.kind === "large" ? s.large : s.unsupported}
          </div>
        );
    }
  }
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1 align-middle">
      <HoverCard open={(hover || copyActive) && !open} onOpenChange={(v) => setHover(v && !open)} openDelay={250} closeDelay={250}>
        {/* Keep the anchor independent of the button: Radix cancels touchstart
            on its trigger, which would suppress a tap on a phone. */}
        <HoverCardTrigger asChild onFocus={(e) => e.preventDefault()}>
          <span className="inline-flex min-w-0 max-w-full" onTouchStartCapture={(e) => e.stopPropagation()}>
            <button
              type="button"
              ref={trigger}
              aria-haspopup="dialog"
              className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-blue-600 hover:underline"
              onPointerEnter={(e) => {
                const el = e.currentTarget;
                const top =
                  el.closest("table")?.querySelector(".erp-main-header")?.getBoundingClientRect().bottom ?? 8;
                setSide(el.getBoundingClientRect().top - top > (kind === "docx" ? 485 : 365) ? "top" : "bottom");
              }}
              onClick={(e) => {
                e.stopPropagation();
                setZoom(1);
                setHover(false);
                setOpen(true);
              }}
            >
              {drive ? (
                <Cloud className="size-3.5 shrink-0 text-emerald-600" />
              ) : (
                <FileText className="size-3.5 shrink-0" />
              )}
              <span dir="auto" className="truncate">
                {label || file.name || t("records.openFile", "Открыть файл")}
              </span>
            </button>
          </span>
        </HoverCardTrigger>
        <HoverCardContent
          side={side}
          collisionPadding={10}
          align="start"
          sideOffset={2}
          className="relative pointer-events-auto w-[min(24rem,90vw)] p-2 shadow-lg"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="absolute right-3 top-3 z-10 flex gap-1.5">
            <CopyFileLink file={file} driveLink={driveLink} holdPreview={setCopyActive} />
            {driveLink && (
              <a
                href={driveLink}
                target="_blank"
                rel="noreferrer"
                title={t("records.openInDrive", "Открыть в Google Drive")}
                aria-label={t("records.openInDrive", "Открыть в Google Drive")}
                className="inline-flex size-8 items-center justify-center rounded-md bg-slate-900/80 text-white shadow hover:bg-slate-900"
              >
                <ExternalLink className="size-4" />
              </a>
            )}
          </div>
          <div
            className={`pointer-events-none flex overflow-hidden rounded bg-slate-100 ${kind === "docx" ? "h-[min(27rem,55vh,calc(var(--radix-hover-card-content-available-height,100vh)-3rem))]" : "h-[min(18rem,42vh)]"}`}
          >
            {body(false)}
          </div>
          <p dir="auto" className="mt-2 truncate text-xs text-slate-600">
            {file.name}
          </p>
        </HoverCardContent>
      </HoverCard>
      {open && (
        <Dialog
          open
          onOpenChange={(v) => {
            setHover(false);
            setOpen(v);
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              trigger.current?.focus({ preventScroll: true });
            }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="w-[96vw] max-w-6xl h-[90dvh] max-h-[94dvh] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-3 py-3 pl-4 pr-12 border-b">
              <DialogTitle dir="auto" className="flex-1 min-w-24 truncate text-base" title={file.name}>
                {file.name}
              </DialogTitle>
              {(preview?.kind === "image" || preview?.kind === "docx") && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={s.zoomOut}
                    disabled={zoom <= 1}
                    className="disabled:opacity-30"
                    onClick={() => setZoom((z) => z - 0.5)}
                  >
                    <ZoomOut className="size-5" />
                  </button>
                  <button
                    type="button"
                    aria-label={s.zoomIn}
                    disabled={zoom >= 4}
                    className="disabled:opacity-30"
                    onClick={() => setZoom((z) => z + 0.5)}
                  >
                    <ZoomIn className="size-5" />
                  </button>
                </div>
              )}
              {driveLink && (
                <a href={driveLink} target="_blank" rel="noreferrer" className="text-sm text-blue-700">
                  Google Drive
                </a>
              )}
              <CopyFileLink file={file} driveLink={driveLink} />
              {preview?.original && (
                <a
                  href={preview.original}
                  download={file.name || "file"}
                  className="flex gap-1 items-center text-blue-700 text-sm"
                >
                  <Download className="size-4" />
                  {s.download}
                </a>
              )}
            </div>
            <div className="flex min-h-0 min-w-0 overflow-auto bg-slate-100 text-slate-700" dir="ltr">
              {body(true)}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </span>
  );
}

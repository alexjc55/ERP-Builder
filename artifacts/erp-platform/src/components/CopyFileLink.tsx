import { useEffect, useState } from "react";
import { Link2, Loader2 } from "lucide-react";
import { createInternalFileLink } from "@workspace/api-client-react";
import { isGDriveFile, type ManagedFile } from "@/lib/storage";
import { useLang, useT } from "@/lib/i18n";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export function CopyFileLink({ file, driveLink, holdPreview }: {
  file: ManagedFile;
  driveLink: string | null;
  holdPreview?: (active: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");
  // Keep the manual-copy dialog mounted even if the pointer leaves the preview.
  useEffect(() => {
    holdPreview?.(busy || !!manual);
    return () => holdPreview?.(false);
  }, [busy, manual, holdPreview]);
  const { toast } = useToast();
  const t = useT();
  const { lang } = useLang();
  const title = t(
    "records.copyFileLink",
    { ru: "Скопировать ссылку на файл", en: "Copy file link", he: "העתקת קישור לקובץ" }[lang],
  );
  async function copy() {
    setBusy(true);
    try {
      let url: string;
      if (isGDriveFile(file)) {
        url = driveLink || `https://drive.google.com/file/d/${encodeURIComponent(file.fileId)}/view`;
      } else {
        const { code } = await createInternalFileLink({ path: file.path, name: file.name });
        // Keep the opaque locator out of navigation requests and referrers.
        url = new URL(`${import.meta.env.BASE_URL}file-link#${code}`, window.location.origin).href;
      }
      try {
        await navigator.clipboard.writeText(url);
        toast({
          title: t(
            "records.fileLinkCopied",
            { ru: "Ссылка скопирована", en: "Link copied", he: "הקישור הועתק" }[lang],
          ),
        });
      } catch {
        // Restricted clipboard permissions or expired user gesture after a network request.
        setManual(url);
      }
    } catch {
      toast({
        variant: "destructive",
        title: t("gdrive.copyError", "Не удалось скопировать"),
        description: t(
          "records.fileLinkError",
          {
            ru: "Проверьте, что запись сохранена и файл доступен.",
            en: "Check that the record is saved and the file is accessible.",
            he: "יש לוודא שהרשומה נשמרה והקובץ זמין.",
          }[lang],
        ),
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={busy}
        title={title}
        aria-label={title}
        className={holdPreview
          ? "inline-flex size-8 items-center justify-center rounded-md bg-slate-900/80 text-white shadow hover:bg-slate-900"
          : "inline-flex size-6 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-blue-50 hover:text-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500"}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          void copy();
        }}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
      </button>
      {manual && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) setManual("");
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <DialogTitle>{title}</DialogTitle>
            <input
              readOnly
              dir="ltr"
              aria-label={title}
              className="min-w-0 w-full border rounded p-2"
              value={manual}
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

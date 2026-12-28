import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Loader2 } from "lucide-react";
import { resolveInternalFileLink, type StoredFileLocator } from "@workspace/api-client-react";
import { ManagedFileViewer } from "@/components/ManagedFileViewer";
import { useAuth } from "@/lib/auth";
import { useLang, useT } from "@/lib/i18n";
import LoginPage from "./login";

export default function FileLinkPage() {
  const { user, isLoading } = useAuth();
  const [code, setCode] = useState(() => location.hash.slice(1));
  useEffect(() => {
    const change = () => setCode(location.hash.slice(1));
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  if (isLoading) return <Loader2 className="mx-auto mt-12 animate-spin" />;
  if (!user) return <LoginPage stayOnPage />;
  return <LinkedFile key={`${user.id}:${code}`} code={code} />;
}

function LinkedFile({ code }: { code: string }) {
  const [file, setFile] = useState<StoredFileLocator | null>();
  const { lang } = useLang();
  const t = useT();
  useEffect(() => {
    if (!/^[A-Za-z0-9_-]{40,8192}$/.test(code)) {
      setFile(null);
      return;
    }
    const c = new AbortController();
    resolveInternalFileLink({ code }, { signal: c.signal }).then(
      (value) => {
        if (!c.signal.aborted) setFile(value);
      },
      () => {
        if (!c.signal.aborted) setFile(null);
      },
    );
    return () => c.abort();
  }, [code]);
  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="max-w-full flex flex-col items-center gap-5 rounded-lg border bg-white p-6 shadow-sm">
        {file === undefined ? (
          <Loader2 role="status" className="animate-spin" />
        ) : file ? (
          <ManagedFileViewer file={file} initiallyOpen />
        ) : (
          <p role="alert">
            {t(
              "records.fileLinkUnavailable",
              {
                ru: "Файл удалён, ссылка неверна или у вас нет доступа.",
                en: "The file was deleted, the link is invalid or you do not have access.",
                he: "הקובץ נמחק, הקישור שגוי או שאין לך הרשאה.",
              }[lang],
            )}
          </p>
        )}
        <Link href="/" className="text-sm text-blue-700 underline">
          ERP
        </Link>
      </div>
    </main>
  );
}

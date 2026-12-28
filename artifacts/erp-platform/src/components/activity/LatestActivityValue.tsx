import { History } from "lucide-react";
import { kanbanActivityDate } from "@/lib/activity";
import { useLang, useT } from "@/lib/i18n";
import { activityLabels, activityStatusName, localizedActivityLabel } from "./activityLabels";

export function LatestActivityValue({ value, cardDate }: { value: unknown; cardDate?: Date }) {
  const { lang } = useLang();
  const t = useT();
  if (!value || typeof value !== "object") return <span className="text-slate-300">—</span>;
  const entry = value as { kind?: string; occurredAt?: string; statusNameJson?: unknown };
  const date = new Date(entry.occurredAt ?? "");
  if (!entry.kind || !activityLabels[entry.kind] || !Number.isFinite(date.getTime())) return <span>—</span>;
  if (cardDate) {
    const status = entry.kind === "status_changed" && activityStatusName(entry.statusNameJson, lang);
    return (
      <span className="block min-w-0 text-start leading-4 [overflow-wrap:anywhere]">
        <span className="block text-slate-600" dir={lang === "he" ? "rtl" : "ltr"}>
          {t(`activity.kind.${entry.kind}`, localizedActivityLabel(entry.kind, lang))}
          {status && <> {lang === "he" ? "←" : "→"} <bdi className="font-medium text-slate-800">{status}</bdi></>}
        </span>
        <time dateTime={date.toISOString()} title={date.toLocaleString(lang)} dir="auto"
          className="mt-0.5 block w-fit text-[11px] tabular-nums text-slate-500">
          {kanbanActivityDate(date, lang, cardDate)}
        </time>
      </span>
    );
  }
  return <span className="inline-flex flex-col text-start leading-snug">
    <span>{t(`activity.kind.${entry.kind}`, localizedActivityLabel(entry.kind, lang))}
      {entry.kind === "status_changed" && activityStatusName(entry.statusNameJson, lang) && <> → {activityStatusName(entry.statusNameJson, lang)}</>}
    </span>
    <time dateTime={date.toISOString()} className="text-xs opacity-70" dir="ltr">
      {new Intl.DateTimeFormat(lang === "he" ? "he-IL" : lang === "ru" ? "ru-RU" : "en-GB",
        { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(date)}
    </time>
  </span>;
}

export function KanbanActivityRow({ value, label, date }: { value: unknown; label: string; date: Date }) {
  return (
    <div className="!mt-2 flex min-w-0 items-start gap-1.5 border-t border-slate-100 pt-2">
      <dt title={label} className="shrink-0 text-slate-400">
        <History className="mt-px size-3.5" aria-hidden="true" />
        <span className="sr-only">{label}</span>
      </dt>
      <dd className="min-w-0 flex-1"><LatestActivityValue value={value} cardDate={date} /></dd>
    </div>
  );
}

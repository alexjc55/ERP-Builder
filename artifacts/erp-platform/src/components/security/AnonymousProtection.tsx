import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAnonymousPolicyQueryKey,
  useGetAnonymousPolicy,
  useUpdateAnonymousPolicy,
  type AnonymousPolicy,
  type SecurityEvent,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";

export default function AnonymousProtection({
  onChanged,
}: {
  onChanged: () => void;
}) {
  const t = useT();
  const cache = useQueryClient();
  const policy = useGetAnonymousPolicy({
    query: { queryKey: getGetAnonymousPolicyQueryKey(), retry: false },
  });
  const save = useUpdateAnonymousPolicy();
  const [draft, setDraft] = useState<AnonymousPolicy>();
  const values = draft ?? policy.data;
  const fields = [
    ["threshold", t("anon.threshold", "Отказов с одного IP"), 2, 500],
    ["windowSeconds", t("anon.window", "Интервал, сек."), 1, 300],
    ["blockMinutes", t("anon.block", "Ограничение, мин."), 1, 1440],
    [
      "repeatMinutes",
      t("anon.repeat", "Повтор за сутки, мин."),
      values?.blockMinutes || 1,
      1440,
    ],
  ] as const;
  return (
    <details className="rounded-lg border border-slate-200 bg-white p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        {t("anon.title", "Защита от массовых анонимных запросов")}
      </summary>
      <p className="text-slate-600 mt-3">
        {t(
          "anon.hint",
          "Считаются отказы без авторизации и неизвестные адреса API. После порога следующие такие запросы получают HTTP 429. Вход и действующие сеансы не блокируются. Изменения не сокращают текущие ограничения.",
        )}
      </p>
      {values && (
        <form
          className="space-y-3 mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft || save.isPending) return;
            save.mutate(
              { data: draft },
              {
                onSuccess: (data) => {
                  cache.setQueryData(getGetAnonymousPolicyQueryKey(), data);
                  setDraft(undefined);
                  onChanged();
                },
              },
            );
          }}
        >
          <fieldset
            disabled={save.isPending}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            {fields.map(([key, label, min, max]) => (
              <label key={key} className="space-y-1">
                {label}
                <Input
                  required
                  type="number"
                  min={min}
                  max={max}
                  step={1}
                  value={values[key] || ""}
                  onChange={(e) => {
                    save.reset();
                    setDraft({ ...values, [key]: Number(e.target.value) });
                  }}
                />
              </label>
            ))}
          </fieldset>
          <div className="flex items-center gap-3 flex-wrap">
            <Button size="sm" disabled={!draft || save.isPending}>
              {t("anon.save", "Сохранить ограничения")}
            </Button>
            {save.isSuccess && (
              <span role="status" className="text-emerald-700">
                {t("anon.saved", "Настройки сохранены")}
              </span>
            )}
          </div>
        </form>
      )}
      {(save.isError || policy.isError) && (
        <p role="alert" className="text-red-700 mt-2">
          {t(
            "anon.error",
            "Не удалось загрузить или сохранить настройки. Обновите значения и повторите.",
          )}
        </p>
      )}
      <Button
        size="sm"
        variant="link"
        disabled={save.isPending || policy.isFetching}
        onClick={() => {
          setDraft(undefined);
          save.reset();
          void policy.refetch();
        }}
      >
        {t("anon.reload", "Загрузить сохранённые значения")}
      </Button>
    </details>
  );
}

export function Episode({
  event,
  detail = false,
}: {
  event: SecurityEvent;
  detail?: boolean;
}) {
  const t = useT();
  const d = event.detailsJson;
  if (d?.recentAnonymousLimitAt)
    return (
      <p className="text-xs text-amber-800">
        {t(
          "anon.sameIP",
          "Вход с недавно ограниченного IP. Совпадение сети не подтверждает личность.",
        )}
      </p>
    );
  if (d?.relatedLoginEventId)
    return (
      <p className="text-xs text-red-800">
        {t("anon.session", "Критическое действие в сеансе входа №")}
        {String(d.relatedLoginEventId)}
      </p>
    );
  if (d?.summaryType !== "anonymous-episode") return null;
  const counts = d.counts as Record<string, number>;
  return (
    <div
      className={
        detail ? "rounded-md border p-3 space-y-2 text-sm" : "text-xs mt-1"
      }
    >
      <strong
        className={
          event.severity === "high"
            ? "text-red-800"
            : event.isAlert
              ? "text-amber-800"
              : "text-slate-600"
        }
      >
        {d.repeated
          ? t("anon.high", "Высокая важность: повторное ограничение")
          : event.isAlert
            ? t("anon.warn", "Массовые анонимные запросы")
            : t("anon.info", "Анонимные обращения")}
      </strong>
      <div dir="ltr" className="font-mono text-slate-600">
        401: {counts["401"] ?? 0} · 404: {counts["404"] ?? 0} · 429:{" "}
        {counts["429"] ?? 0}
      </div>
      {detail && (
        <>
          {typeof d.limitedUntil === "string" && (
            <p>
              {t("anon.until", "Ограничение до (UTC)")}:{" "}
              <bdi>{d.limitedUntil.replace("T", " ").slice(0, 19)}</bdi>
            </p>
          )}
          <p>
            {t(
              "anon.sample",
              "Ниже показан первый запрос. В подробностях — до 100 групп по маршруту, ответу, браузеру и цели с первым ID каждой группы. Неизвестные пути скрыты.",
            )}
          </p>
          {!!d.other && (
            <p>
              {t("anon.other", "Запросов сверх лимита детализации")}:{" "}
              {Number(d.other)}
            </p>
          )}
        </>
      )}
    </div>
  );
}

import { useT } from "@/lib/i18n";

const messages: Record<string, string> = {
  group_limit: "Групповая формула требует более 500 записей. Исключите ненужные поля отчётов из состава вебхука.",
  projection_limit: "Превышен лимит связанных данных. Сократите состав вебхука.",
  dependency_limit: "Цикл или слишком большая глубина зависимостей формул.",
  record_missing: "Исходная запись больше не существует.",
  preparation_failed: "Не удалось подготовить данные.",
  invalid_url: "Некорректный адрес вебхука.",
  blocked_address: "Адрес заблокирован правилами безопасности.",
  payload_too_large: "Объём данных превышает 2 МБ.",
  timeout: "Время ожидания ответа истекло (5 секунд).",
  network_error: "Ошибка сети или TLS-соединения.",
  dns_error: "Не удалось определить адрес сервера.",
  redirect_not_allowed: "Получатель вернул перенаправление. Оно запрещено.",
  http_error: "Получатель вернул ошибку HTTP.",
};
export function AutomationRunDetails({ detail, status }: { detail: unknown; status: string }) {
  const t = useT();
  if (status !== "error") return null;
  const data = detail && typeof detail === "object" ? detail as Record<string, unknown> : {};
  const entries = Array.isArray(data.actions) ? data.actions : [];
  const diagnostics = [data.diagnostic, ...entries.map(a => a?.diagnostic)]
    .filter(d => d && typeof d === "object" && Object.hasOwn(messages, d.code));
  return <div className="mt-2 min-w-48 max-w-80 whitespace-normal text-xs text-slate-600 space-y-2">
    {diagnostics.length ? diagnostics.map((d, i) => <div key={i}>
      <strong>{d.stage === "delivery" ? t("auto.diag.delivery", "Доставка HTTP") : t("auto.diag.preparation", "Подготовка данных")}</strong>
      <p>{t(`auto.diag.${d.code}`, messages[d.code])}</p>
      {Number.isInteger(d.statusCode) && <p>HTTP {d.statusCode}</p>}
      {Number.isInteger(d.fieldId) && <p>{t("auto.diag.field", "Поле")} #{d.fieldId}
        {Number.isInteger(d.pageId) && <> · {t("auto.diag.page", "Страница")} #{d.pageId}</>}</p>}
    </div>) : <p>{t("auto.diag.unavailable", "Подробности не сохранены. Для старых запусков причина может быть недоступна.")}</p>}
  </div>;
}

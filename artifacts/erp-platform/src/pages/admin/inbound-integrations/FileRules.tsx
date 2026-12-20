export interface FileRule {
  fieldKey: string;
  source: string;
  mode?: "direct" | "object" | "array";
  tag?: string;
  filterPath?: string;
  urlPath?: string;
  namePath?: string;
  pick?: "first" | "last" | "all" | "newest" | "oldest";
  datePath?: string;
  dateFormat?: "auto" | "iso" | "seconds" | "milliseconds";
  invalidDate?: "error" | "skip";
  typeId?: string;
  optional?: boolean;
  skipDownloadError?: boolean;
}
import { useId } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useML, useT } from "@/lib/i18n";
import type { Field } from "@workspace/api-client-react";
import type { AnalyzedPath } from "./workspace";
import { normalizeDocumentTypes } from "@/lib/multiFiles";

const control = "block w-full min-w-0 h-8 rounded-md border border-input bg-white px-2 text-xs";
function PathInput({
  label,
  value,
  paths,
  onChange,
  placeholder,
}: {
  label: string;
  value?: string;
  paths: string[];
  onChange: (path: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <label className="block min-w-0 space-y-1">
      <span>{label}</span>
      <Input
        dir="ltr"
        list={id}
        autoComplete="off"
        className={`${control} font-mono`}
        placeholder={placeholder}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={id}>
        {[...new Set(paths)].map((p) => (
          <option value={p} key={p} />
        ))}
      </datalist>
    </label>
  );
}

export function FileRules({
  rules,
  fields,
  paths,
  stepSource,
  onChange,
}: {
  rules: FileRule[];
  fields: Field[];
  paths: AnalyzedPath[];
  stepSource?: string;
  onChange: (rules: FileRule[]) => void;
}) {
  const t = useT(),
    ml = useML();
  const prefix = stepSource && stepSource !== "$" ? stepSource.replace(/^\$\./, "") : "";
  const relative = paths.flatMap((p) => {
    if (!prefix) return [p];
    if (!p.path.startsWith(prefix)) return [];
    if (p.path === prefix || /^\[\d+\]$/.test(p.path.slice(prefix.length))) return [{ ...p, path: "$" }];
    const rest = p.path.slice(prefix.length);
    if (!/^(\[\d+\])?\./.test(rest)) return [];
    return [{ ...p, path: rest.replace(/^(\[\d+\])?\./, "") }];
  });
  const destinations = fields.filter((f) => f.isActive && ["file", "files"].includes(f.fieldType));
  return (
    <div className="space-y-3 rounded-md border border-blue-100 bg-blue-50/40 p-3 text-xs text-slate-700">
      <h4 className="font-semibold text-blue-800">{t("inbound.fileMappings", "Файлы Google Drive")}</h4>
      <p>
        {t(
          "inbound.fileHelp",
          "Введите путь или выберите его после анализа JSON. Папка и шаблон имени задаются в поле ERP.",
        )}
      </p>
      {rules.map((original, index) => {
        const legacy = original.mode === undefined;
        const rule: FileRule = legacy
          ? {
              ...original,
              mode: "array",
              filterPath: "file_tag",
              urlPath: "full_url",
              namePath: "file_name",
              pick: "first",
            }
          : original;
        const direct = rule.mode === "direct",
          array = rule.mode === "array";
        const field = destinations.find((f) => f.fieldKey === rule.fieldKey);
        const multi = field?.fieldType === "files";
        const types = normalizeDocumentTypes(field?.fileConfigJson);
        const config = multi
          ? types.find((d) => d.id === rule.typeId)
          : (field?.fileConfigJson as { allowedSources?: string[] } | undefined);
        const patch = (changes: Partial<FileRule>) =>
          onChange(rules.map((item, i) => (i === index ? { ...rule, ...changes } : item)));
        const base = rule.source.replace(/^\$\./, "");
        const nested = relative.flatMap((p) => {
          if (direct || (base === "$" && !array)) return [p];
          if (!base || !p.path.startsWith(base)) return [];
          const suffix = p.path.slice(base.length);
          const match = array ? /^\[\d+\](?:\.(.+))?$/.exec(suffix) : /^\.(.+)$/.exec(suffix);
          return match ? [{ ...p, path: match[1] || "$" }] : [];
        });
        const stringPaths = nested.filter((p) => p.type === "string").map((p) => p.path);
        const sourcePaths = relative.filter((p) => p.type === (direct ? "string" : rule.mode)).map((p) => p.path);
        const values = nested
          .filter((p) => p.path === rule.filterPath && p.sample != null)
          .map((p) => String(p.sample));
        return (
          <div key={index} className="space-y-3 rounded-md border bg-white p-3">
            <div className="flex items-end gap-2">
              <label className="min-w-0 flex-1 space-y-1 font-medium">
                <span>{t("inbound.fileDest", "Поле назначения")}</span>
                <select
                  className={control}
                  value={rule.fieldKey}
                  onChange={(e) =>
                    patch({
                      fieldKey: e.target.value,
                      typeId: undefined,
                      pick: rule.pick === "all" ? "first" : rule.pick,
                    })
                  }
                >
                  <option value="">—</option>
                  {rule.fieldKey && !field && (
                    <option disabled value={rule.fieldKey}>
                      {rule.fieldKey} — {t("inbound.fileUnavailable", "Недоступно")}
                    </option>
                  )}
                  {destinations.map((f) => (
                    <option
                      key={f.fieldKey}
                      value={f.fieldKey}
                      disabled={f.fieldType !== "files" && rules.some((r, i) => i !== index && r.fieldKey === f.fieldKey)}
                    >
                      {ml(f.nameJson)} ({f.fieldKey})
                    </option>
                  ))}
                </select>
              </label>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-slate-500 hover:text-red-600"
                aria-label={t("inbound.removeRule", "Удалить правило файла")}
                onClick={() => onChange(rules.filter((_, i) => i !== index))}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {multi && (
              <label className="block space-y-1">
                <span>{t("inbound.docType", "Тип документа")}</span>
                <select
                  className={control}
                  value={rule.typeId || ""}
                  onChange={(e) => patch({ typeId: e.target.value })}
                >
                  <option value="">—</option>
                  {types.map((d) => (
                    <option key={d.id} value={d.id} disabled={rules.some((r,i) => i !== index && r.fieldKey === rule.fieldKey && r.typeId === d.id)}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {field && (!multi || rule.typeId) && !config?.allowedSources?.includes("gdrive") && (
              <p className="text-amber-800">
                {t("inbound.noFolder", "Разрешите Google Drive в настройках поля или типа документа.")}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span>{t("inbound.fileMode", "Источник")}</span>
                <select
                  className={control}
                  value={rule.mode}
                  onChange={(e) =>
                    patch({
                      mode: e.target.value as FileRule["mode"],
                      source: "",
                      filterPath: undefined,
                      tag: undefined,
                      pick: "first",
                      datePath: undefined, dateFormat: undefined, invalidDate: undefined,
                      urlPath: undefined,
                      namePath: undefined,
                    })
                  }
                >
                  <option value="direct">{t("inbound.directUrl", "Прямая ссылка")}</option>
                  <option value="object">{t("inbound.fileObject", "Объект файла")}</option>
                  <option value="array">{t("inbound.fileArray", "Массив файлов")}</option>
                </select>
              </label>
              <PathInput
                label={
                  direct
                    ? t("inbound.fileLink", "Путь к ссылке")
                    : array
                      ? t("inbound.arrayPath", "Путь к массиву")
                      : t("inbound.objectPath", "Путь к объекту")
                }
                value={rule.source}
                paths={sourcePaths}
                onChange={(source) => patch({ source })}
              />
            </div>
            {!direct && (
              <p className="text-slate-500">
                {t(
                  "inbound.relativeFile",
                  "Дальше указывайте пути внутри одного файла. Для массива ссылок используйте $ вместо имени поля ссылки.",
                )}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {array && (
                <>
                  <PathInput
                    label={t("inbound.fileFilter", "Поле отбора (необязательно)")}
                    value={rule.filterPath}
                    paths={nested.map((p) => p.path)}
                    onChange={(filterPath) => patch({ filterPath, tag: undefined })}
                  />
                  {rule.filterPath && (
                    <PathInput
                      label={t("inbound.fileEquals", "Точное значение")}
                      value={rule.tag}
                      paths={values}
                      onChange={(tag) => patch({ tag })}
                    />
                  )}
                </>
              )}
              {!direct && (
                <PathInput
                  label={t("inbound.urlField", "Поле ссылки")}
                  value={rule.urlPath}
                  paths={stringPaths}
                  placeholder="url"
                  onChange={(urlPath) => patch({ urlPath })}
                />
              )}
              <PathInput
                label={t("inbound.fileNamePath", "Путь к имени (необязательно)")}
                value={rule.namePath}
                paths={stringPaths}
                onChange={(namePath) => patch({ namePath })}
              />
              {array && (
                <label className="space-y-1">
                  <span>{t("inbound.filePick", "Правило выбора файла")}</span>
                  <select
                    className={control}
                    value={rule.pick || "first"}
                    onChange={(e) => {
                      const pick = e.target.value as FileRule["pick"];
                      const dated = pick === "newest" || pick === "oldest";
                      patch({ pick, datePath: dated ? rule.datePath : undefined,
                        dateFormat: dated ? rule.dateFormat ?? "auto" : undefined,
                        invalidDate: dated ? rule.invalidDate ?? "error" : undefined });
                    }}
                  >
                    <option value="first">{t("inbound.pickFirst", "Первый")}</option>
                    <option value="last">{t("inbound.pickLast", "Последний")}</option>
                    <option value="newest">{t("inbound.pickNewest", "Самый новый по дате")}</option>
                    <option value="oldest">{t("inbound.pickOldest", "Самый старый по дате")}</option>
                    <option disabled={!multi} value="all">
                      {t("inbound.pickAll", "Все (множественные файлы)")}
                    </option>
                  </select>
                </label>
              )}
              {array && (rule.pick === "newest" || rule.pick === "oldest") && (
                <>
                  <PathInput label={t("inbound.datePath", "Путь к дате в объекте файла")}
                    value={rule.datePath} placeholder="metadata.created"
                    paths={nested.filter(p => p.type === "string" || p.type === "number").map(p => p.path)}
                    onChange={(datePath) => patch({ datePath })} />
                  <label className="space-y-1">
                    <span>{t("inbound.dateFormat", "Формат даты")}</span>
                    <select className={control} value={rule.dateFormat ?? "auto"}
                      onChange={e => patch({dateFormat: e.target.value as FileRule["dateFormat"]})}>
                      <option value="auto">{t("inbound.dateAuto", "Автоматическое определение")}</option>
                      <option value="iso">ISO 8601 / YYYY-MM-DD HH:mm:ss</option>
                      <option value="seconds">Unix (s)</option>
                      <option value="milliseconds">Unix (ms)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span>{t("inbound.invalidDate", "Если дата отсутствует или неверна")}</span>
                    <select className={control} value={rule.invalidDate ?? "error"}
                      onChange={e => patch({invalidDate:e.target.value as FileRule["invalidDate"]})}>
                      <option value="error">{t("inbound.stopFile", "Остановить обработку")}</option>
                      <option value="skip">{t("inbound.skipUndated", "Исключить файл из выбора")}</option>
                    </select>
                  </label>
                </>
              )}
            </div>
            <div className="grid gap-3 border-t pt-2 sm:grid-cols-2">
              {(["optional", "skipDownloadError"] as const).map((k) => (
                <label className="space-y-1" key={k}>
                  <span>
                    {k === "optional"
                      ? t("inbound.fileMissing", "Если файла нет")
                      : t("inbound.fileDownload", "При ошибке скачивания")}
                  </span>
                  <select
                    className={control}
                    value={rule[k] ? "skip" : "stop"}
                    onChange={(e) => patch({ [k]: e.target.value === "skip" })}
                  >
                    <option value="stop">
                      {k === "optional"
                        ? t("inbound.fileRequired", "Обязателен — остановить")
                        : t("inbound.stopFile", "Остановить обработку")}
                    </option>
                    <option value="skip">{k === "optional" ? t("inbound.log.optional", "Пропустить без предупреждения") : t("inbound.skipFile", "Пропустить с предупреждением")}</option>
                  </select>
                </label>
              ))}
            </div>
            {(rule.optional || rule.skipDownloadError) && (
              <p className="text-amber-800">
                {t("inbound.keepRequired", "Пропуск не отменяет обязательность поля в ERP.")}
              </p>
            )}
          </div>
        );
      })}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 text-xs"
        onClick={() => onChange([...rules, { fieldKey: "", source: "", mode: "direct" }])}
      >
        <Plus className="me-1 h-3.5 w-3.5" />
        {t("inbound.addFileMapping", "Добавить файл")}
      </Button>
    </div>
  );
}

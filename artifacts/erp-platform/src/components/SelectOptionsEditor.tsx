import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, ChevronUp, ChevronDown, Archive, ArchiveRestore } from "lucide-react";
import {
  useGetSettings,
  getGetSettingsQueryKey,
  type MultilingualText,
  type Status,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { CompactStatus } from "@/components/CompactStatus";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { SelectOption } from "@/lib/selectOptions";
import { getML } from "@/lib/i18n";

type MLValue = { ru?: string; en?: string; he?: string };
type Lang = "ru" | "en" | "he";

interface SelectOptionsEditorProps {
  value: SelectOption[];
  onChange: (next: SelectOption[]) => void;
  t: (key: string, fallback: string) => string;
  statuses?: Status[];
  /** Records holding each saved option value; when known, used options cannot be deleted. */
  usage?: Map<string, number>;
}

const LANGS: { code: Lang; label: string; name: string }[] = [
  { code: "ru", label: "RU", name: "Русский" },
  { code: "en", label: "EN", name: "English" },
  { code: "he", label: "HE", name: "עברית" },
];

// Editor for select-field options. Each option carries a stable `value` (the key
// stored on records, never recomputed from the label) and a multilingual label.
// A SINGLE language switcher at the top drives which locale is edited across all
// rows at once, so each option stays a compact one-line row. Existing options
// keep their value untouched; new rows are sent with an empty value and the
// server derives a stable value from the label on save.
export function SelectOptionsEditor({ value, onChange, t, statuses, usage }: SelectOptionsEditorProps) {
  const { data: settings } = useGetSettings({
    query: { queryKey: getGetSettingsQueryKey() },
  });
  const defaultLang = (settings?.defaultLanguage as Lang) ?? "ru";

  const orderedLangs = useMemo(
    () => [...LANGS].sort((a, b) => Number(b.code === defaultLang) - Number(a.code === defaultLang)),
    [defaultLang],
  );

  const [active, setActive] = useState<Lang>(defaultLang);
  useEffect(() => {
    setActive(defaultLang);
  }, [defaultLang]);

  const activeName = LANGS.find((l) => l.code === active)?.name ?? "";

  const updateLabel = (index: number, text: string) => {
    const next = value.slice();
    const prev = (next[index]!.labelJson ?? {}) as MLValue;
    next[index] = { ...next[index]!, labelJson: { ...prev, [active]: text } };
    onChange(next);
  };
  const updateStatus = (index: number, selected: string) => {
    const next = value.slice();
    const option = next[index]!;
    const statusId = selected === "__none__" ? undefined : Number(selected);
    next[index] = {
      ...option,
      ...(statusId ? { statusId } : {}),
    };
    if (!statusId) delete next[index]!.statusId;
    onChange(next);
  };
  // Archived options stay on records that already hold them (display, filters,
  // reports) but are no longer offered for choice. Deleting a used option is
  // refused by the server, so archiving is the way to retire it.
  const toggleArchived = (index: number) => {
    const next = value.slice();
    const option = { ...next[index]! };
    if (option.archived) delete option.archived;
    else option.archived = true;
    setBlockedValue(null);
    next[index] = option;
    onChange(next);
  };
  // Value of the option whose deletion was just refused; shows an inline notice
  // with an archive shortcut under that row.
  const [blockedValue, setBlockedValue] = useState<string | null>(null);
  const usedCount = (opt: SelectOption) => (opt.value ? usage?.get(opt.value) ?? 0 : 0);
  const remove = (index: number) => {
    const opt = value[index]!;
    if (usedCount(opt) > 0) {
      setBlockedValue(opt.value);
      return;
    }
    setBlockedValue(null);
    onChange(value.filter((_, i) => i !== index));
  };
  const add = () => onChange([...value, { value: "", labelJson: {} }]);
  // Reordering only shuffles the options array; the stored `value` of each option
  // stays put, so existing record values keep matching after a reorder.
  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= value.length) return;
    const next = value.slice();
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label>{t("fields.options", "Варианты списка")}</Label>
        <Tabs value={active} onValueChange={(v) => setActive(v as Lang)}>
          <TabsList className="h-8 bg-slate-100 p-0.5">
            {orderedLangs.map((lang) => (
              <TabsTrigger
                key={lang.code}
                value={lang.code}
                className="text-xs px-3 h-7 data-[state=active]:bg-white data-[state=active]:shadow-sm"
              >
                {lang.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <p className="text-xs text-slate-400">
        {t(
          "fields.optionsMlHint",
          "Каждый вариант можно задать на нескольких языках. Значение в записях не меняется при переименовании.",
        )}
      </p>
      <p className="text-xs text-slate-400">
        {t(
          "fields.optionsArchiveHint",
          "Вариант, который больше не нужен, отправьте в архив: его нельзя будет выбрать, но в существующих записях он сохранится. Удалить можно только неиспользуемый вариант.",
        )}
      </p>
      <div className="space-y-2">
        {value.map((opt, i) => {
          const lj = (opt.labelJson ?? {}) as MLValue;
          const selectedStatus = statuses?.find(status => status.id === opt.statusId);
          const noStatusLabel = t("fields.statusSyncNone", "Не менять статус");
          const statusLabel = (status: Status) => getML(status.nameJson as MultilingualText, active) || `#${status.id}`;
          return (
            <div key={i} className="space-y-1">
            <div className="flex items-center gap-2" data-testid="select-option-row" data-archived={opt.archived ? "true" : "false"}>
              <div className="flex shrink-0 flex-col">
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  className="text-slate-400 hover:text-slate-700 disabled:opacity-30 disabled:hover:text-slate-400"
                  aria-label={t("common.moveUp", "Выше")}
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={i === value.length - 1}
                  className="text-slate-400 hover:text-slate-700 disabled:opacity-30 disabled:hover:text-slate-400"
                  aria-label={t("common.moveDown", "Ниже")}
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>
              <span className="w-6 shrink-0 text-right text-xs text-slate-400">{i + 1}.</span>
              <Input
                value={lj[active] || ""}
                onChange={(e) => updateLabel(i, e.target.value)}
                placeholder={`${t("fields.optionLabel", "Вариант")} ${i + 1} (${activeName})`}
                dir={active === "he" ? "rtl" : "ltr"}
                className={`text-sm flex-1 min-w-0 ${opt.archived ? "text-slate-400 line-through decoration-slate-300" : ""}`}
              />
              {opt.archived && (
                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                  {t("fields.optionArchivedTag", "архив")}
                </span>
              )}
              {statuses && (
                <Select
                  value={opt.statusId ? String(opt.statusId) : "__none__"}
                  onValueChange={(selected) => updateStatus(i, selected)}
                >
                  <SelectTrigger className="w-56 shrink-0">
                    <SelectValue placeholder={noStatusLabel}>
                      {selectedStatus ? statusLabel(selectedStatus) : opt.statusId ? `#${opt.statusId}` : noStatusLabel}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">
                      {t("fields.statusSyncNone", "Не менять статус")}
                    </SelectItem>
                    {statuses.map((status) => (
                      <SelectItem key={status.id} value={String(status.id)} textValue={statusLabel(status)}>
                        <CompactStatus
                          nameJson={status.nameJson}
                          language={active}
                          name={statusLabel(status)}
                          displayTags={status.displayTags}
                          ml={text => getML(text, active)}
                        />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {opt.value !== "" && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="shrink-0 text-slate-400 hover:text-slate-700"
                  onClick={() => toggleArchived(i)}
                  data-testid="select-option-archive"
                  aria-label={opt.archived ? t("fields.optionRestore", "Вернуть из архива") : t("fields.optionArchive", "В архив")}
                  title={opt.archived ? t("fields.optionRestore", "Вернуть из архива") : t("fields.optionArchive", "В архив")}
                >
                  {opt.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0 text-slate-400 hover:text-red-600"
                onClick={() => remove(i)}
                aria-label={t("common.delete", "Удалить")}
                data-testid="select-option-delete"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            {blockedValue !== null && blockedValue === opt.value && (
              <div
                className="ml-14 flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                role="alert"
                data-testid="select-option-delete-blocked"
              >
                <span className="flex-1 min-w-[12rem]">
                  {t(
                    "fields.optionUsedCannotDelete",
                    "Используется в {count} записях — удалить нельзя. Можно отправить в архив: вариант перестанет предлагаться при выборе, а в существующих записях сохранится.",
                  ).replace("{count}", String(usedCount(opt)))}
                </span>
                {!opt.archived && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 bg-white"
                    onClick={() => toggleArchived(i)}
                  >
                    <Archive className="h-3.5 w-3.5 me-1" />
                    {t("fields.optionArchive", "В архив")}
                  </Button>
                )}
                <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setBlockedValue(null)}>
                  {t("common.close", "Закрыть")}
                </Button>
              </div>
            )}
            </div>
          );
        })}
        {value.length === 0 && (
          <p className="text-xs text-slate-400">{t("fields.noOptionsYet", "Вариантов пока нет.")}</p>
        )}
      </div>
      <Button type="button" variant="outline" size="sm" onClick={add} className="mt-1">
        <Plus className="h-4 w-4 mr-1" />
        {t("fields.addOption", "Добавить вариант")}
      </Button>
    </div>
  );
}

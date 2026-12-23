import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import {
  type Field,
  type FieldRequestInput,
  getRecord,
  listEntityFields,
  getEntityRelatedValues,
  getEntityRelatedCandidates,
  listUserOptions,
  submitFieldRequest,
  getListFieldRequestsQueryKey,
} from "@workspace/api-client-react";
import { useML, useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { filterUserOptionsByRoles } from "@/lib/userFieldRoles";
import { normalizeSelectOptions } from "@/lib/selectOptions";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function requestError(e: unknown) {
  return (e as { data?: { error?: string } })?.data?.error || (e as Error)?.message;
}
type Choice = FieldRequestInput["decisions"][number];
type Props = { field: Field; recordId: number };
export function FieldRequestTrigger({ field, recordId, children }: Props & { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const { permissions, isSuperAdmin, isGuest, user } = useAuth();
  if (isGuest || user?.impersonator || (!isSuperAdmin && !permissions?.submitFieldRequests)) return <>{children}</>;
  return (
    <>
      <button
        type="button"
        title={t("fr.title", "Запросить изменение поля")}
        className="flex w-full min-w-0 items-center gap-2 rounded text-start hover:bg-blue-50 hover:text-blue-700"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <span className="min-w-0 flex-1 truncate">{children}</span>
        <LockKeyhole className="size-3.5 shrink-0 text-slate-400" />
      </button>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <DialogTitle>{t("fr.title", "Запросить изменение поля")}</DialogTitle>
            <DialogDescription>
              {t(
                "fr.hint",
                "Для каждого поля оставьте текущее значение или выберите новое. Изменения вступят в силу после согласования.",
              )}
            </DialogDescription>
            <RequestForm field={field} recordId={recordId} close={() => setOpen(false)} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
function RequestForm({ field, recordId, close }: Props & { close: () => void }) {
  const t = useT(),
    ml = useML(),
    { user } = useAuth(),
    qc = useQueryClient(),
    { toast } = useToast();
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [reason, setReason] = useState("");
  const { data, isError, error } = useQuery({
    queryKey: ["request-fields", user?.id, recordId, field.id],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const [record, fields] = await Promise.all([
        getRecord(recordId, { signal }),
        listEntityFields(field.entityId, { signal }),
      ]);
      const group = new Set([field.fieldKey]);
      for (let n = 0; n !== group.size; ) {
        n = group.size;
        for (const f of fields) {
          const parent = f.dependencyConfigJson?.dependsOnFieldKey;
          if (parent && f.isActive && (group.has(parent) || group.has(f.fieldKey))) {
            group.add(parent);
            group.add(f.fieldKey);
          }
        }
      }
      const selected = fields.filter((f) => f.isActive && group.has(f.fieldKey));
      const ordered: Field[] = [];
      while (selected.length) {
        const idx = selected.findIndex(
          (f) => !selected.some((p) => p.fieldKey === f.dependencyConfigJson?.dependsOnFieldKey),
        );
        if (idx < 0) throw Error(t("fr.bad", "Проверьте зависимости полей"));
        ordered.push(selected.splice(idx, 1)[0]!);
      }
      const [linked, users] = await Promise.all([
        ordered.some((f) => f.fieldType === "relation")
          ? getEntityRelatedValues(field.entityId, { recordIds: [recordId] }, { signal })
          : null,
        ordered.some((f) => f.fieldType === "user")
          ? listUserOptions({ includeServiceAccounts: false }, { signal })
          : [],
      ]);
      const current: Record<string, string> = {};
      const labels: Record<string, string> = {};
      for (const f of ordered) {
        const k = f.fieldKey;
        const link = linked?.values.find((v) => v.fieldKey === k);
        const raw = f.fieldType === "relation" ? link?.linkedRecordId : record.valuesJson[k];
        current[k] = String(raw ?? "");
        const opt = normalizeSelectOptions(f.optionsJson).find((o) => o.value === raw);
        labels[k] = String(
          (f.fieldType === "user"
            ? users.find((u) => u.id === Number(raw))?.name
            : (link?.value ?? (opt ? ml(opt.labelJson) : undefined))) ??
            raw ??
            "—",
        );
      }
      return { record, ordered, users, current, labels };
    },
  });
  const send = useMutation({
    mutationFn: () =>
      submitFieldRequest({
        recordId,
        fieldId: field.id,
        version: data!.record.version,
        decisions: Object.values(choices),
        reason,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: getListFieldRequestsQueryKey() });
      toast({ title: t("fr.sent", "Заявка отправлена на согласование") });
      close();
    },
  });
  if (isError) return <p role="alert">{requestError(error)}</p>;
  if (!data) return <p>{t("common.loading", "Загрузка…")}</p>;
  const { ordered, current, labels, users } = data;
  const value = (k: string) => (choices[k]?.keep ? current[k] : choices[k]?.value);
  const ready =
    ordered.length > 0 &&
    ordered.every(
      (f) => choices[f.fieldKey]?.keep || (value(f.fieldKey)?.trim() && value(f.fieldKey) !== current[f.fieldKey]),
    ) &&
    ordered.some((f) => choices[f.fieldKey]?.keep === false);
  return (
    <div className="space-y-4 text-sm">
      {ordered.map((f) => {
        const k = f.fieldKey,
          choice = choices[k],
          parent = f.dependencyConfigJson?.dependsOnFieldKey;
        function set(keep: boolean, v?: string) {
          send.reset();
          setChoices((prev) => {
            const next = { ...prev, [k]: { fieldId: f.id, keep, value: v } };
            const changed = new Set([k]);
            for (const child of ordered) {
              if (changed.has(child.dependencyConfigJson?.dependsOnFieldKey ?? "")) {
                changed.add(child.fieldKey);
                delete next[child.fieldKey];
              }
            }
            return next;
          });
        }
        const opts =
          f.fieldType === "user"
            ? filterUserOptionsByRoles(f, users).map((u) => [String(u.id), u.name])
            : f.fieldType === "select"
              ? normalizeSelectOptions(f.optionsJson)
                  .filter((o) => !o.archived)
                  .map((o) => [o.value, ml(o.labelJson) || o.value])
              : f.fieldType === "boolean"
                ? [
                    ["true", t("common.yes", "Да")],
                    ["false", t("common.no", "Нет")],
                  ]
                : null;
        return (
          <fieldset
            key={f.id}
            disabled={send.isPending || !!(parent && !choices[parent]?.keep && !choices[parent]?.value?.trim())}
            className="space-y-2 rounded-lg border p-3 disabled:opacity-60"
          >
            <legend className="px-1 font-medium">{ml(f.nameJson)}</legend>
            <div dir="auto" className="break-words text-slate-600">
              {labels[k]}
            </div>
            <div className="flex gap-5">
              {[true, false].map((keep) => (
                <label key={String(keep)} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={`request-${f.id}`}
                    checked={choice?.keep === keep}
                    onChange={() => set(keep)}
                  />
                  {keep ? t("fr.keep", "Оставить") : t("fr.replace", "Изменить")}
                </label>
              ))}
            </div>
            {choice?.keep === false &&
              (f.fieldType === "relation" ? (
                <Candidate
                  field={f}
                  parent={parent ? value(parent) : undefined}
                  selected={choice.value}
                  pick={(v) => set(false, v)}
                />
              ) : opts ? (
                <select
                  aria-label={ml(f.nameJson)}
                  className="w-full rounded border bg-white p-2"
                  value={choice.value ?? ""}
                  onChange={(e) => set(false, e.target.value)}
                >
                  <option value="">{t("fr.choose", "Выберите значение")}</option>
                  {opts.map(([id, name]) => (
                    <option key={id} disabled={id === current[k]} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  aria-label={ml(f.nameJson)}
                  type={
                    ["number", "percent"].includes(f.fieldType)
                      ? "number"
                      : f.fieldType === "date"
                        ? "date"
                        : f.fieldType === "datetime"
                          ? "datetime-local"
                          : "text"
                  }
                  value={choice.value ?? ""}
                  onChange={(e) => set(false, e.target.value)}
                />
              ))}
          </fieldset>
        );
      })}
      {ordered.some(
        (f) =>
          choices[f.fieldKey]?.keep &&
          f.fieldType === "relation" &&
          choices[f.dependencyConfigJson?.dependsOnFieldKey ?? ""]?.keep === false,
      ) && (
        <p className="rounded bg-amber-50 p-3 text-amber-900">
          {t(
            "fr.move",
            "Сохранённая связанная запись перейдёт к новому родителю вместе с зависимыми записями. Согласующий увидит изменения до подтверждения.",
          )}
        </p>
      )}
      <Input
        placeholder={t("fr.reason", "Причина изменения (необязательно)")}
        maxLength={1000}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {send.isError && (
        <p role="alert" className="text-red-700">
          {requestError(send.error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={close} type="button">
          {t("common.cancel", "Отмена")}
        </Button>
        <Button type="button" disabled={!ready || send.isPending} onClick={() => send.mutate()}>
          {t("fr.send", "Отправить заявку")}
        </Button>
      </div>
    </div>
  );
}
function Candidate({
  field,
  parent,
  selected,
  pick,
}: {
  field: Field;
  parent?: string;
  selected?: string;
  pick: (v: string) => void;
}) {
  const [q, setQ] = useState("");
  const t = useT(),
    ml = useML(),
    { user } = useAuth();
  const result = useQuery({
    queryKey: ["request-candidates", user?.id, field.id, parent, q],
    enabled: !field.dependencyConfigJson?.dependsOnFieldKey || !!parent,
    queryFn: ({ signal }) =>
      getEntityRelatedCandidates(
        field.entityId,
        { fieldKey: field.fieldKey, parentValue: parent, q: q.trim() },
        { signal },
      ),
    retry: false,
  });
  return (
    <>
      <Input
        placeholder={t("fr.search", "Поиск по названию")}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          pick("");
        }}
      />
      {result.isError ? (
        <p role="alert">{requestError(result.error)}</p>
      ) : (
        <select
          aria-label={ml(field.nameJson)}
          disabled={!result.data}
          className="w-full rounded border bg-white p-2"
          value={selected ?? ""}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">
            {result.data?.candidates.length === 0
              ? t("fr.empty", "Нет подходящих записей")
              : t("fr.choose", "Выберите значение")}
          </option>
          {result.data?.candidates.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label} (#{c.id})
            </option>
          ))}
        </select>
      )}
    </>
  );
}

import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import {
  decideFieldRequest,
  inspectFieldRequest,
  listFieldRequests,
  getListFieldRequestsQueryKey,
  type FieldRequestSummary,
} from "@workspace/api-client-react";
import { Link } from "wouter";
import { ClipboardCheck, ArrowRight } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { requestError } from "@/components/FieldRequest";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
function useRequests() {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...getListFieldRequestsQueryKey(), user?.id],
    queryFn: ({ signal }) => listFieldRequests({ signal }),
    refetchInterval: 30000,
    staleTime: 5000,
    retry: false,
  });
}
export function FieldRequestBanner() {
  const t = useT(),
    { data } = useRequests();
  const count = data?.filter((r) => r.state === "pending").length;
  return count ? (
    <Link
      href="/admin/field-requests"
      className="flex items-center gap-2 px-4 py-2 text-sm text-blue-900 bg-blue-50 border-b border-blue-200 hover:underline"
    >
      <ClipboardCheck className="size-4" />
      {t("fr.pending", "Ожидают согласования")}: {count}
      <ArrowRight className="size-4 rtl:rotate-180" />
    </Link>
  ) : null;
}
export default function FieldRequests() {
  const t = useT(),
    list = useRequests();
  const [selected, setSelected] = useState<FieldRequestSummary>();
  const [history, setHistory] = useState(false);
  const rows = list.data?.filter((r) => (r.state === "pending") !== history);
  return (
    <main className="mx-auto max-w-5xl space-y-5 p-4 md:p-7">
      <h1 className="flex items-center gap-3 text-2xl font-semibold">
        <ClipboardCheck className="text-blue-600" />
        {t("fr.list", "Заявки на изменение")}
      </h1>
      <div className="flex flex-wrap gap-2">
        <Button variant={history ? "outline" : "default"} onClick={() => setHistory(false)}>
          {t("fr.pending", "Ожидают согласования")}
        </Button>
        <Button variant={history ? "default" : "outline"} onClick={() => setHistory(true)}>
          {t("fr.history", "Последние решения")}
        </Button>
      </div>
      {list.isError ? (
        <p role="alert">{requestError(list.error)}</p>
      ) : list.isLoading ? (
        <p>{t("common.loading", "Загрузка…")}</p>
      ) : !rows?.length ? (
        <p className="text-slate-500">{t("fr.none", "Заявок нет")}</p>
      ) : (
        <div className="divide-y overflow-hidden rounded-xl border bg-white">
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 break-words">
                <strong>
                  #{r.id} · {r.requester}
                </strong>
                <p className="text-sm text-slate-500">
                  {t("fr.record", "Запись")} #{r.recordId} · {new Date(r.createdAt).toLocaleString()}
                </p>
                <p className="text-sm">{r.reason}</p>
                {r.note && <p className="text-sm text-slate-500">{r.note}</p>}
              </div>
              {history ? (
                <span className={r.state === "approved" ? "text-green-700" : "text-red-700"}>
                  {r.state === "approved" ? t("fr.approved", "Одобрено") : t("fr.rejected", "Отклонено")}
                </span>
              ) : (
                <Button variant="outline" onClick={() => setSelected(r)}>
                  {t("fr.open", "Рассмотреть")}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {selected && (
        <Dialog open onOpenChange={() => setSelected(undefined)}>
          <Review item={selected} close={() => setSelected(undefined)} />
        </Dialog>
      )}
    </main>
  );
}
function Review({ item, close }: { item: FieldRequestSummary; close: () => void }) {
  const t = useT(),
    qc = useQueryClient(),
    { toast } = useToast(),
    { user } = useAuth();
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const detail = useQuery({
    queryKey: ["field-request", user?.id, item.id],
    queryFn: ({ signal }) => inspectFieldRequest(item.id, { signal }),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });
  const decision = useMutation({
    mutationFn: (approve: boolean) => decideFieldRequest(item.id, { approve, note }),
    onSuccess: (_, approve) => {
      toast({ title: approve ? t("fr.approved", "Одобрено") : t("fr.rejected", "Отклонено") });
      close();
      void qc.invalidateQueries();
    },
  });
  const count = new Set(detail.data?.filter((c) => !c.kept).map((c) => c.recordId)).size;
  return (
    <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
      <DialogTitle>
        {t("fr.list", "Заявки на изменение")} · #{item.id}
      </DialogTitle>
      <DialogDescription>
        {item.requester} · {t("fr.record", "Запись")} #{item.recordId}
      </DialogDescription>
      {item.reason && <p className="break-words text-sm">{item.reason}</p>}
      {detail.isError ? (
        <p className="text-red-700" role="alert">
          {requestError(detail.error)}
        </p>
      ) : detail.isLoading ? (
        <p>{t("common.loading", "Загрузка…")}</p>
      ) : (
        <>
          <strong>
            {t("fr.impact", "Затронуто записей")}: {count}
          </strong>
          <div className="max-h-[42vh] overflow-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-slate-600">
                <tr>
                  {[
                    t("fr.record", "Запись"),
                    t("fr.field", "Поле"),
                    t("fr.before", "Было"),
                    t("fr.after", "Станет"),
                  ].map((x) => (
                    <th key={x} className="p-2 text-start">
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {detail.data?.map((c, i) => (
                  <tr key={i} className="border-t">
                    <td className="p-2">
                      {c.entity} #{c.recordId}
                    </td>
                    <td className="p-2">{c.field}</td>
                    <td className="p-2 break-words" dir="auto">
                      {c.before}
                    </td>
                    <td className="p-2 font-medium text-blue-800" dir="auto">
                      {c.kept ? t("fr.keep", "Оставить") : c.after}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            {t("fr.confirm", "Я проверил изменения во всех затронутых записях")}
          </label>
        </>
      )}
      <Input
        value={note}
        maxLength={1000}
        placeholder={t("fr.note", "Комментарий к решению")}
        onChange={(e) => setNote(e.target.value)}
      />
      {decision.isError && (
        <p role="alert" className="text-red-700">
          {requestError(decision.error)}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={decision.isPending} onClick={close}>
          {t("common.cancel", "Отмена")}
        </Button>
        <Button
          variant="outline"
          className="text-red-700"
          disabled={decision.isPending}
          onClick={() => decision.mutate(false)}
        >
          {t("fr.reject", "Отклонить")}
        </Button>
        <Button
          disabled={!confirmed || !detail.isSuccess || decision.isPending}
          onClick={() => decision.mutate(true)}
        >
          {t("fr.approve", "Одобрить и применить")}
        </Button>
      </div>
    </DialogContent>
  );
}

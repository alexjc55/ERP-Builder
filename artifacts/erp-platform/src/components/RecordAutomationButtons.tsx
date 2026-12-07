import { useState } from "react";
import { Play, Loader2 } from "lucide-react";
import { useListAutomationButtons, getListAutomationButtonsQueryKey, useRunAutomationButton } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useT, useML } from "@/lib/i18n";
import { useAuth } from "@/lib/auth";

/**
 * Buttons of "button press" automations, shown in an existing record's card.
 * The server decides whether the user may run one and whether its conditions hold.
 */
export function RecordAutomationButtons({ entityId, recordId, disabled, onDone }: {
  entityId: number; recordId: number; disabled?: boolean; onDone: (recordVersion?: number) => void;
}) {
  const t = useT();
  const ml = useML();
  const { toast } = useToast();
  const [runningId, setRunningId] = useState<number | null>(null);
  const { data: buttons = [] } = useListAutomationButtons(entityId, { query: { queryKey: getListAutomationButtonsQueryKey(entityId), staleTime: 60_000 } });
  const run = useRunAutomationButton();
  const { isGuest } = useAuth();
  if (isGuest || !buttons.length) return null;
  return (
    <div className="flex flex-wrap gap-2" data-testid="record-automation-buttons">
      {buttons.map(b => (
        <Button key={b.id} type="button" size="sm" variant="outline" disabled={disabled || runningId != null}
          data-testid={`button-automation-${b.id}`}
          onClick={() => {
            setRunningId(b.id);
            run.mutate({ id: recordId, automationId: b.id }, {
              onSuccess: result => {
                if (result.recordVersion != null) onDone(result.recordVersion);
                if (result.status === "success") {
                  const created = result.createdRecordIds?.length ?? 0;
                  toast({ title: t("auto.button.done", "Готово"), description: created ? `${t("auto.button.created", "Создано записей")}: ${created}` : undefined });
                } else {
                  toast({ title: t("auto.button.notDone", "Не выполнено"), description: result.message || t("auto.button.failed", "Автоматизация завершилась с ошибкой"), variant: "destructive" });
                }
              },
              onError: err => toast({ title: t("auto.button.notDone", "Не выполнено"), description: (err as { data?: { error?: string } })?.data?.error ?? String(err), variant: "destructive" }),
              onSettled: () => setRunningId(null),
            });
          }}>
          {runningId === b.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          {ml(b.label)}
        </Button>
      ))}
    </div>
  );
}

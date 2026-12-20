import type { InboundDeliveryDetail } from '@workspace/api-client-react';
import { useT } from '@/lib/i18n';
import { deliveryAttempts } from './attempts';

export function AttemptHistory({delivery}: {delivery: InboundDeliveryDetail}) {
  const t = useT();
  const groups = deliveryAttempts(delivery);
  const labels: Record<string,string> = {
    failed: t('inbound.log.failed','Ошибка'), completed: t('inbound.log.success','Успешно'),
    completed_with_warnings: t('inbound.log.warning','С предупреждениями'),
    processing: t('inbound.log.running','Обрабатывается'),
  };
  const color = (status:string) => status === 'failed' ? 'text-red-700' : status === 'completed' ? 'text-emerald-700' : 'text-amber-800';
  return <div className="space-y-2 text-xs">
    {!groups.length && t('inbound.noLogs','Нет логов')}
    {groups.map(({number,status,steps}, index) => <details key={`${number}-${steps[0]?.id}-${index}`} open={index === 0}
        className="rounded-md border border-slate-200 overflow-hidden">
      <summary className="cursor-pointer bg-slate-50 p-3 font-medium">
        {number == null ? t('inbound.log.old','Ранее') : `${t('inbound.log.attempt','Попытка')} №${number}`}
        <span className={color(status)}> · {labels[status] ?? status}</span>
        {steps.some(step=>step.action==='validated') && ' · Dry Run'}
        {steps[0] && <time className="ms-2 text-slate-500 font-normal" dateTime={steps[0].createdAt}>{new Date(steps[0].createdAt).toLocaleString()}</time>}
      </summary>
      <div className="divide-y px-3 break-words [overflow-wrap:anywhere]">
        {steps.map(step => <div key={step.id} className="py-2">
          <span className={color(step.status)}>{labels[step.status] ?? step.status}</span>
          <bdi className="font-mono"> · {step.stepKey}{step.action ? ` · ${step.action}` : ''}{step.targetId ? ` · #${step.targetId}` : ''}</bdi>
          {step.message && <div className="mt-1 whitespace-pre-wrap text-slate-600">{step.message}</div>}
        </div>)}
        {!steps.length && status !== 'processing' && <div className="py-2">{t('inbound.noLogs','Нет логов')}</div>}
      </div>
    </details>)}
  </div>;
}

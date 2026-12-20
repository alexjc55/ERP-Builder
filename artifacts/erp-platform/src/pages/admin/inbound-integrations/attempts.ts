import type { InboundDeliveryDetail, InboundStepLog } from '@workspace/api-client-react';

type Attempt = { number?: number; status: string; steps: InboundStepLog[] };
export const pendingDelivery = (status?: string) => status === 'processing' || status === 'queued';

export function deliveryAttempts(delivery: Pick<InboundDeliveryDetail, 'steps'|'attemptCount'|'status'>) {
  const numbered = new Map<number, Attempt>();
  const legacy: Attempt[] = [];
  for (const step of delivery.steps) {
    let group: Attempt;
    if (step.attemptNumber != null) {
      group = numbered.get(step.attemptNumber) ?? {number: step.attemptNumber, status:'completed', steps:[]};
      numbered.set(step.attemptNumber, group);
    } else {
      // Historical committed steps share a transaction timestamp. A failure ends
      // a run; simulated validations may precede it in a separate transaction.
      const previous = legacy.at(-1);
      const last = previous?.steps.at(-1);
      if (!previous || !last || last.status === 'failed' ||
          (last.createdAt !== step.createdAt && !(last.action === 'validated' && step.status === 'failed'))) {
        group = {status:'completed', steps:[]};
        legacy.push(group);
      } else group = previous;
    }
    group.steps.push(step);
    if (step.status === 'failed') group.status = 'failed';
    else if (step.status === 'completed_with_warnings' ||
      (step.attemptNumber == null && step.message && ['created','updated'].includes(step.action ?? ''))) group.status = 'completed_with_warnings';
  }
  const active = delivery.status === 'processing';
  const first = numbered.keys().next().value ?? delivery.attemptCount + (active ? 0 : 1);
  // Don't invent numbers for ambiguous history (e.g. a failure before the first step).
  if (legacy.length === first - 1) legacy.forEach((group, i) => { group.number = i + 1; });
  const groups = [...legacy, ...numbered.values()];
  const last = groups.at(-1);
  if (delivery.status !== 'queued' && delivery.attemptCount > 0) {
    if (last?.number === delivery.attemptCount) last.status = delivery.status;
    else groups.push({number:delivery.attemptCount, status:delivery.status, steps:[]});
  }
  return groups.reverse();
}

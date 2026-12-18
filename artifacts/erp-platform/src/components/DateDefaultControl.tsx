import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useT } from '@/lib/i18n';

export function DateDefaultControl({ kind, value, today, onValue, onToday }: {
  kind: 'date' | 'datetime'; value: string; today: boolean;
  onValue: (value: string) => void; onToday: (enabled: boolean) => void;
}) {
  const id = useId();
  const t = useT();
  return <>
    <Input type={kind === 'date' ? 'date' : 'datetime-local'} disabled={today}
      aria-label={t('fields.defaultValue', 'Значение по умолчанию')}
      value={today ? '' : value} onChange={e => onValue(e.target.value)} />
    <div className="flex items-center gap-2 pt-1">
      <Switch id={id} checked={today} onCheckedChange={onToday} />
      <Label htmlFor={id}>{t('fields.defaultToToday', 'По умолчанию — текущая дата')}</Label>
    </div>
  </>;
}

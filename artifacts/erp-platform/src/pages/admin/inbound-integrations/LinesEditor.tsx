import { useId } from 'react';
import { X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';

type Line = { path:string; filter?: { path:string; equals:string; valuePath:string } };
type Variant = {equals:string; lines:Line[]};
export type LinesOperand = {kind:'lines'; switchPath:string; variants: Variant[]};
export const emptyVariant = ():Variant => ({equals:'',lines:[{path:''}]});

export function LinesEditor({rule, change, paths}:{rule:LinesOperand; change:(rule:LinesOperand)=>void; paths:string[]}) {
  const t=useT();
  const list=useId();
  const input=(label:string,value:string,set:(v:string)=>void,suggest=false)=><label className="block min-w-0 flex-1 space-y-1">{label}
    <Input dir="ltr" className="h-8 bg-white font-mono text-xs" list={suggest?list:undefined} maxLength={500} value={value} onChange={e=>set(e.target.value)}/></label>;
  const remove=(label:string,action:()=>void)=><Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={label} onClick={action}><X className="size-4"/></Button>;
  return <div className="space-y-2 rounded-md border bg-slate-50 p-3 text-xs text-slate-700">
    <datalist id={list}>{paths.map(p=><option key={p} value={p}/>)}</datalist>
    {input(t('inbound.switchPath','JSON-путь для выбора варианта'),rule.switchPath,switchPath=>change({...rule,switchPath}),true)}
    {rule.variants.map((variant,i)=>{
      const patch=(changes:Partial<Variant>)=>change({...rule,variants:rule.variants.map((v,j)=>i===j?{...v,...changes}:v)});
      return <div key={i} className="space-y-2 rounded border bg-white p-2">
        <div className="flex items-end gap-1">{input(t('inbound.whenEquals','Если значение равно'),variant.equals,equals=>patch({equals}))}
          {rule.variants.length>1 && remove(t('inbound.removeVariant','Удалить вариант'),()=>change({...rule,variants:rule.variants.filter((_,j)=>j!==i)}))}</div>
        {variant.lines.map((line,n)=>{
          const update=(changes:Partial<Line>)=>patch({lines:variant.lines.map((l,j)=>j===n?{...l,...changes}:l)});
          const f=line.filter;
          return <div key={n} className="space-y-2 border-t pt-2">
            <div className="flex items-end gap-1">{input(`${n+1}. ${t('inbound.jsonPath','JSON путь')}`,line.path,path=>update({path}),true)}
              {variant.lines.length>1 && remove(t('inbound.removeLine','Удалить строку'),()=>patch({lines:variant.lines.filter((_,j)=>j!==n)}))}</div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={!!f} onChange={e=>update({filter:e.target.checked?{path:'',equals:'',valuePath:''}:undefined})}/>{t('inbound.filterLine','Взять значение из массива по условию')}</label>
            {f && <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(120px,100%),1fr))]">
              {input(t('inbound.matchPath','Поле фильтра'),f.path,path=>update({filter:{...f,path}}))}
              {input(t('inbound.whenEquals','Если значение равно'),f.equals,equals=>update({filter:{...f,equals}}))}
              {input(t('inbound.takePath','Взять поле'),f.valuePath,valuePath=>update({filter:{...f,valuePath}}))}
            </div>}
          </div>;
        })}
        <Button type="button" size="sm" variant="outline" disabled={variant.lines.length>=20} onClick={()=>patch({lines:[...variant.lines,{path:''}]})}>{t('inbound.addLine','Добавить строку')}</Button>
      </div>;
    })}
    <Button type="button" size="sm" variant="outline" disabled={rule.variants.length>=10} onClick={()=>change({...rule,variants:[...rule.variants,emptyVariant()]})}>{t('inbound.addVariant','Добавить вариант')}</Button>
  </div>;
}

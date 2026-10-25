import { useListTags } from "@workspace/api-client-react";
import { useML } from "@/lib/i18n";
export function RecordTagPicker({value,onChange}:{value:string;onChange:(value:string)=>void}) {
  const {data:tags=[],isLoading,isError}=useListTags();
  const ml=useML();
  return <select aria-label="Тег записи" className="h-9 max-w-full rounded border bg-white px-2 text-sm" value={value} onChange={e=>onChange(e.target.value)}>
    <option value="">{isLoading?"…":isError?"Ошибка загрузки":"—"}</option>
    {tags.filter(t=>t.applicableTo.includes("records")).map(t=><option key={t.id} value={t.id}>{ml(t.nameJson)}</option>)}
  </select>;
}

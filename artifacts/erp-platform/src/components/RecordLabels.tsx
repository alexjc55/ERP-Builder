import { useListTags, getListTagsQueryKey } from "@workspace/api-client-react";
import { useML } from "@/lib/i18n";
/** IDs are serialized as strings in the legacy labels array; names come only from the registry. */
export function RecordLabels({ labels }: { labels?: readonly string[] }) {
  const { data: tags = [] } = useListTags({query:{queryKey:getListTagsQueryKey(),enabled:!!labels?.length,staleTime:0,refetchInterval:60000}});
  const ml = useML();
  if (!labels?.length) return null;
  return <div className="flex flex-wrap gap-1 py-1" data-testid="record-labels">
    {labels.map(id => { const tag = tags.find(t => String(t.id) === id); return tag ? <span key={id} style={{borderColor:tag.color}} className="rounded border bg-white px-1.5 py-0.5 text-xs font-medium text-slate-800 [overflow-wrap:anywhere]"><span style={{color:tag.color}}>● </span>{ml(tag.nameJson)}</span> : null; })}
  </div>;
}

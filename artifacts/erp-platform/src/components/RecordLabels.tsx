/** Persistent record labels are independent of status tags and never confer access. */
export function RecordLabels({ labels }: { labels?: readonly string[] }) {
  if (!labels?.length) return null;
  return <div className="flex flex-wrap gap-1 py-1" data-testid="record-labels">
    {labels.map(label => <span key={label} className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-900 [overflow-wrap:anywhere]">{label}</span>)}
  </div>;
}

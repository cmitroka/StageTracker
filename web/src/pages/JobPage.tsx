import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { formatFullDate, formatMonthDay, waitingDays } from '../lib/grid';
import { StageCell } from '../components/StageCell';
import { StatusPill } from '../components/StatusPill';
const workModeLabel: Record<string, string> = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
};

/** Job detail page — header only for now; the round card timeline arrives with ST-7. */
export function JobPage() {
  const { id } = useParams();
  const query = useQuery({
    queryKey: ['opportunity', id],
    queryFn: () => api.opportunity(Number(id)),
    enabled: Boolean(id),
  });

  if (query.isPending) {
    return <div className="mx-auto max-w-4xl px-6 py-10 text-sm text-ink-muted">Loading…</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="mx-auto max-w-4xl px-6 py-10 text-sm text-red-fg">
        Opportunity not found. <Link to="/" className="underline">Back to the grid</Link>
      </div>
    );
  }

  const row = query.data;

  const eventsQuery = useQuery({
    queryKey: ['events', row.id],
    queryFn: () => api.events(row.id),
  });

  const facts: { label: string; value: string }[] = [
    { label: 'Stage', value: row.stage },
    { label: 'Priority', value: row.priority },
    { label: 'Days waiting', value: String(waitingDays(row)) },
    { label: 'Last event', value: row.lastEventDate ? `${formatFullDate(row.lastEventDate)}${row.lastEventNote ? ` — ${row.lastEventNote}` : ''}` : '—' },
    { label: 'Next step', value: [row.nextStepText, row.nextStepDate ? formatMonthDay(row.nextStepDate) : null].filter(Boolean).join(' · ') || 'No date given' },
    { label: 'Pay', value: [row.payValue, row.payLabel].filter(Boolean).join(' · ') || '—' },
  ];

  return (
    <div className="mx-auto max-w-4xl px-6 py-8">
      <Link to="/" className="text-sm text-ink-muted hover:underline">
        ← Back to the grid
      </Link>

      <header className="mt-4 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{row.company}</h1>
          <p className="flex items-center gap-2 text-sm text-ink-muted">
            <span>{row.jobTitle}</span>
            {row.workMode && (
              <span className="rounded-full bg-blue-bg px-1.5 py-0.5 text-[10px] font-medium text-blue-fg">
                {workModeLabel[row.workMode] ?? row.workMode}
              </span>
            )}
          </p>
        </div>
        <StatusPill status={row.status} />
      </header>

      {row.jobUrl && (
        <a
          href={row.jobUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-block text-sm text-blue-fg hover:underline"
        >
          View posting ↗
        </a>
      )}

      <div className="mt-6 grid grid-cols-2 gap-4 rounded-lg border border-line bg-white p-4 sm:grid-cols-3">
        {facts.map((fact) => (
          <div key={fact.label}>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-muted">{fact.label}</div>
            <div className="mt-1 text-sm text-ink">{fact.value}</div>
          </div>
        ))}
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-ink-muted">Progress</div>
          <div className="mt-1">
            <StageCell row={row} />
          </div>
        </div>
      </div>

      <div className="mt-6 rounded-lg border border-dashed border-line bg-surface px-4 py-10 text-center text-sm text-ink-muted">
        Round card timeline (Next Up, Completed, Offer section) arrives with ST-7 and ST-8.
      </div>

      <section className="mt-6">
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
          Activity log · {eventsQuery.data?.length ?? 0}
        </h2>

        {eventsQuery.isPending && (
          <div className="rounded-lg border border-line bg-white px-4 py-6 text-center text-sm text-ink-muted">
            Loading…
          </div>
        )}

        {eventsQuery.data && eventsQuery.data.length > 0 && (
          <ol className="rounded-lg border border-line bg-white">
            {eventsQuery.data.map((event) => (
              <li
                key={event.id}
                className="flex items-baseline gap-3 border-b border-line px-4 py-2.5 last:border-0"
              >
                <span className="w-16 shrink-0 text-xs tabular-nums text-ink-muted">
                  {formatMonthDay(event.eventDate)}
                </span>
                <span className="text-sm text-ink">{event.note || '—'}</span>
              </li>
            ))}
          </ol>
        )}

        {eventsQuery.data && eventsQuery.data.length === 0 && (
          <div className="rounded-lg border border-line bg-white px-4 py-6 text-center text-sm text-ink-muted">
            No events yet.
          </div>
        )}
      </section>
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type SettingsRow } from '../api/client';
import { ActiveGrid } from '../components/ActiveGrid';
import { AddOpportunityDialog } from '../components/AddOpportunityDialog';
import { ClosedGrid } from '../components/ClosedGrid';
import { FilterChips } from '../components/FilterChips';
import { filterRows, nextSortState, sortRows, type Chip, type SortState } from '../lib/grid';

/** Spec section 3 defaults until /api/settings answers. */
const fallbackSettings: SettingsRow = { amberDays: 5, redDays: 10 };

export function GridPage() {
  const [chip, setChip] = useState<Chip>('all');
  // ST-25: header clicks drive sorting (dropdown removed); opens longest-waiting first.
  const [sort, setSort] = useState<SortState>({ key: 'daysWaiting', direction: 'desc' });
  const [adding, setAdding] = useState(false);

  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  const settings = settingsQuery.data ?? fallbackSettings;

  const activeQuery = useQuery({
    queryKey: ['opportunities', 'active'],
    queryFn: () => api.opportunities('active'),
  });
  const closedQuery = useQuery({
    queryKey: ['opportunities', 'closed'],
    queryFn: () => api.opportunities('closed'),
  });
  const archivedQuery = useQuery({
    queryKey: ['opportunities', 'archived'],
    queryFn: () => api.opportunities('archived'),
  });

  const rows = sortRows(filterRows(activeQuery.data ?? [], chip, settings), sort.key, sort.direction);

  return (
    <div className="mx-auto max-w-[1400px] px-6 py-8">
      <header className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Stage Tracker</h1>
          <p className="text-sm text-ink-muted">Every opportunity, from first screen to offer.</p>
        </div>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="rounded-md bg-blue-fg px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          + Add opportunity
        </button>
      </header>

      <div className="mb-4">
        <FilterChips value={chip} settings={settings} onChange={setChip} />
      </div>

      <section className="mb-8">
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
          Active · {activeQuery.data?.length ?? 0}
        </h2>

        {activeQuery.isPending && (
          <div className="rounded-lg border border-line bg-white px-4 py-10 text-center text-sm text-ink-muted">
            Loading…
          </div>
        )}

        {activeQuery.isError && (
          <div className="rounded-lg border border-red-bg bg-red-bg/40 px-4 py-10 text-center text-sm text-red-fg">
            Could not reach the API. Is the server running on port 5080?
          </div>
        )}

        {activeQuery.data && (
          <ActiveGrid
            rows={rows}
            settings={settings}
            sortState={sort}
            onSort={(key) => setSort((current) => nextSortState(current, key))}
          />
        )}
      </section>

      <section>
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
          Closed · {closedQuery.data?.length ?? 0}
        </h2>
        <ClosedGrid rows={closedQuery.data ?? []} />
      </section>

      <div className="mt-6">
        <Link to="/archived" className="text-sm text-ink-muted hover:text-ink hover:underline">
          Archived · {archivedQuery.data?.length ?? 0} → view archived opportunities
        </Link>
      </div>

      {adding && <AddOpportunityDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { ArchivedGrid } from '../components/ArchivedGrid';

/** ST-20: the Archived page — archived rows appear on neither the Active nor
 *  the Closed grid; they are listed here and can be unarchived. */
export function ArchivedPage() {
  const archivedQuery = useQuery({
    queryKey: ['opportunities', 'archived'],
    queryFn: () => api.opportunities('archived'),
  });

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <Link to="/" className="text-sm text-ink-muted hover:text-ink">← All opportunities</Link>
      <h1 className="mb-2 mt-3 text-xl font-semibold tracking-tight">Archived</h1>
      <p className="mb-6 text-sm text-ink-muted">
        Archived opportunities are hidden from the Active and Closed grids. Unarchive one to return it to Active.
      </p>

      {archivedQuery.isPending && (
        <div className="rounded-lg border border-line bg-white px-4 py-10 text-center text-sm text-ink-muted">
          Loading…
        </div>
      )}

      {archivedQuery.isError && (
        <div className="rounded-lg border border-red-bg bg-red-bg/40 px-4 py-10 text-center text-sm text-red-fg">
          Could not reach the API. Is the server running on port 5080?
        </div>
      )}

      {archivedQuery.data && <ArchivedGrid rows={archivedQuery.data} />}
    </div>
  );
}

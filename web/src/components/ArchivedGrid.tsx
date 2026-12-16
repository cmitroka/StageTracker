import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type OpportunityRow } from '../api/client';
import { formatMonthDay } from '../lib/grid';
import { StatusPill } from './StatusPill';

const th = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-ink-muted';
const td = 'px-3 py-3 align-top';

/** ST-20: archived opportunities live here, off the Active and Closed grids,
 *  until they are unarchived back to Active. */
export function ArchivedGrid({ rows }: { rows: OpportunityRow[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-white">
      {rows.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-ink-muted">
          Nothing archived yet. Archive an opportunity from the grid or its job page and it lands here.
        </div>
      ) : (
        <table className="w-full min-w-[860px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line bg-surface">
              <th className={th}>Company / Job</th>
              <th className={th}>Status</th>
              <th className={th}>Last Stage Reached</th>
              <th className={th}>Initial Contact</th>
              <th className={th}>Last Event</th>
              <th className={th}>Note</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-line last:border-0">
                <td className={td}>
                  <Link to={`/jobs/${row.id}`} className="block hover:underline">
                    <span className="font-semibold text-ink">{row.company}</span>
                    <div className="text-ink-muted">{row.jobTitle}</div>
                  </Link>
                </td>
                <td className={td}>
                  <StatusPill status={row.status} />
                </td>
                <td className={td}>{row.stage}</td>
                <td className={td}>{row.initialContactDate ? formatMonthDay(row.initialContactDate) : '—'}</td>
                <td className={td}>{row.lastEventDate ? formatMonthDay(row.lastEventDate) : '—'}</td>
                <td className={td}>{row.closedReason || '—'}</td>
                <td className={`${td} text-right`}>
                  <UnarchiveButton row={row} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function UnarchiveButton({ row }: { row: OpportunityRow }) {
  const queryClient = useQueryClient();
  const unarchive = useMutation({
    mutationFn: () => api.setStatus(row.id, { status: 'active', closedReason: null }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      void queryClient.invalidateQueries({ queryKey: ['opportunity', row.id] });
    },
  });

  return (
    <button
      type="button"
      onClick={() => unarchive.mutate()}
      disabled={unarchive.isPending}
      className="rounded-md border border-line bg-white px-2 py-1 text-xs text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-50"
      title="Return to the Active grid"
    >
      {unarchive.isPending ? 'Unarchiving…' : 'Unarchive'}
    </button>
  );
}

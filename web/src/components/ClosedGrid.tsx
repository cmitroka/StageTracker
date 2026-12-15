import { Link } from 'react-router-dom';
import type { OpportunityRow } from '../api/client';
import { daysSince, formatMonthDay } from '../lib/grid';
import { StatusPill } from './StatusPill';

const th = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-ink-muted';
const td = 'px-3 py-3 align-top';

/** Spec section 4: the muted Closed grid. Reopen arrives with ST-4. */
export function ClosedGrid({ rows }: { rows: OpportunityRow[] }) {
  return (
    <div className="rounded-lg border border-line bg-surface/60 opacity-80">
      <div className="border-b border-line px-4 py-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
        Closed
      </div>

      {rows.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-ink-muted">
          Nothing closed yet — rejected, withdrew and ghosted opportunities land here.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={th}>Company / Job</th>
                <th className={th}>Outcome</th>
                <th className={th}>Last Stage Reached</th>
                <th className={th}>Last Event</th>
                <th className={th}>Days Since</th>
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
                  <td className={td}>{row.lastEventDate ? formatMonthDay(row.lastEventDate) : '—'}</td>
                  <td className={`${td} tabular-nums`}>
                    {row.lastEventDate ? daysSince(row.lastEventDate) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

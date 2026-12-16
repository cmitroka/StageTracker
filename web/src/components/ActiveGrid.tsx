import { Link } from 'react-router-dom';
import type { OpportunityRow, SettingsRow } from '../api/client';
import { formatMonthDay, isOffer } from '../lib/grid';
import { DaysWaitingCell } from './DaysWaitingCell';
import { LogEventButton } from './LogEventButton';
import { StageCell } from './StageCell';
import { StatusMenu } from './StatusMenu';
import { StatusPill } from './StatusPill';

const workModeLabel: Record<string, string> = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
};

const payLabel: Record<string, string> = {
  posted: 'Posted',
  ask: 'My ask',
  offer: 'Offer',
};

const offerBadge: Record<string, string> = {
  posted: '',
  ask: '',
  offer: 'Deal',
};

const th = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-ink-muted';
const td = 'px-3 py-3 align-top';

/** Spec section 3: the Active grid. Contact and Log event arrive with ST-11 and ST-5. */
export function ActiveGrid({ rows, settings }: { rows: OpportunityRow[]; settings: SettingsRow }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-white px-4 py-10 text-center text-sm text-ink-muted">
        Nothing here yet. Add an opportunity to start tracking it.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-white">
      <table className="w-full min-w-[1160px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-line bg-surface">
            <th className={th}>Company / Job</th>
            <th className={th}>Stage</th>
            <th className={th}>Initial Contact</th>
            <th className={th}>Next Step</th>
            <th className={th}>Last Event</th>
            <th className={th}>Days Waiting</th>
            <th className={th}>Priority</th>
            <th className={th}>Pay</th>
            <th className={th}>Status</th>
            <th className={th}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              className={`border-b border-line last:border-0 hover:bg-surface ${
                isOffer(row) ? 'bg-green-bg/50' : ''
              }`}
            >
              <td className={td}>
                <Link to={`/jobs/${row.id}`} className="block hover:underline">
                  <span className="font-semibold text-ink">{row.company}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-ink-muted">
                    <span>{row.jobTitle}</span>
                    {row.workMode && (
                      <span className="rounded-full bg-blue-bg px-1.5 py-0.5 text-[10px] font-medium text-blue-fg">
                        {workModeLabel[row.workMode] ?? row.workMode}
                      </span>
                    )}
                  </span>
                </Link>
              </td>

              <td className={td}>
                <StageCell row={row} />
              </td>

              <td className={td}>
                {row.initialContactDate ? (
                  <div className="text-ink">{formatMonthDay(row.initialContactDate)}</div>
                ) : (
                  <span className="text-ink-muted">—</span>
                )}
              </td>

              <td className={td}>
                {row.nextStepText || row.nextStepDate ? (
                  <>
                    <div className="text-ink">{row.nextStepText || '—'}</div>
                    {row.nextStepDate && (
                      <div className="mt-0.5 text-xs text-ink-muted">{formatMonthDay(row.nextStepDate)}</div>
                    )}
                  </>
                ) : (
                  <span className="text-ink-muted">No date given</span>
                )}
              </td>

              <td className={td}>
                {row.lastEventDate ? (
                  <>
                    <div className="text-ink">{formatMonthDay(row.lastEventDate)}</div>
                    {row.lastEventLabel && (
                      <div className="mt-0.5 max-w-[160px] truncate text-xs text-ink-muted">
                        {row.lastEventLabel}
                      </div>
                    )}
                  </>
                ) : (
                  <span className="text-ink-muted">—</span>
                )}
              </td>

              <td className={td}>
                <DaysWaitingCell row={row} settings={settings} />
              </td>

              <td className={`${td} font-medium`}>{row.priority}</td>

              <td className={td}>
                {row.payValue ? (
                  <>
                    <div className="text-ink">{row.payValue}</div>
                    {row.payLabel && (
                      <div className="mt-0.5 text-xs text-ink-muted">
                        {payLabel[row.payLabel] ?? row.payLabel}{offerBadge[row.payLabel]}
                      </div>
                    )}
                  </>
                ) : (
                  <span className="text-ink-muted">—</span>
                )}
              </td>
              <td className={td} style={{ whiteSpace: 'nowrap' }}>
                <button
                  onClick={() => navigator.clipboard.writeText(window.location.href)}
                  className="rounded-md border border-line px-2 py-1 text-xs text-ink-muted hover:bg-surface"
                  title="Copy link"
                >
                  Link
                </button>
              </td>

              <td className={td}>
                <StatusPill status={row.status} />
              </td>

              <td className={td}>
                <div className="flex gap-1.5">
                  <LogEventButton row={row} />
                  <StatusMenu row={row} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import { Link } from 'react-router-dom';
import type { OpportunityRow, SettingsRow } from '../api/client';
import { formatMonthDay, isOffer, type SortKey, type SortState } from '../lib/grid';
import { DaysWaitingCell } from './DaysWaitingCell';
import { LogEventButton } from './LogEventButton';
import { SortableHeader } from './SortableHeader';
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

// ST-26: keep cell padding tight so all columns (incl. Actions) fit the page
// container (~1104px inside max-w-6xl px-6) without horizontal scrolling.
const th = 'px-2.5 py-2 text-left text-xs font-medium uppercase tracking-wide text-ink-muted';
const td = 'px-2.5 py-3 align-top';

/** Spec section 3: the Active grid. Contact and Log event arrive with ST-11 and ST-5.
 *  ST-25: sortable headers are controlled by the parent (GridPage sort state). */
export function ActiveGrid({
  rows,
  settings,
  sortState,
  onSort,
}: {
  rows: OpportunityRow[];
  settings: SettingsRow;
  sortState: SortState;
  onSort: (key: SortKey) => void;
}) {
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-white px-4 py-10 text-center text-sm text-ink-muted">
        Nothing here yet. Add an opportunity to start tracking it.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-white">
      {/* ST-27: fixed layout with explicit column widths — the table always
          matches the container width (never overflows it at desktop sizes);
          content truncates within its column instead of stretching the table.
          Initial Contact and Pay hide below xl to give Actions room. */}
      <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
        <colgroup>
          <col style={{ width: '17.5%' }} />
          <col style={{ width: '8.4%' }} />
          <col className="hidden xl:table-column" style={{ width: '7.3%' }} />
          <col style={{ width: '13.4%' }} />
          <col style={{ width: '12.6%' }} />
          <col style={{ width: '5.7%' }} />
          <col style={{ width: '5%' }} />
          <col className="hidden xl:table-column" style={{ width: '9.2%' }} />
          <col style={{ width: '7.3%' }} />
          <col style={{ width: '14.6%' }} />
        </colgroup>
        <thead>
          <tr className="border-b border-line bg-surface">
            <SortableHeader label="Company / Job" sortKey="company" sortState={sortState} onSort={onSort} className={th} />
            <SortableHeader label="Stage" sortKey="stage" sortState={sortState} onSort={onSort} className={th} />
            <SortableHeader label="Initial Contact" sortKey="initialContactDate" sortState={sortState} onSort={onSort} className={`${th} hidden xl:table-cell`} />
            <SortableHeader label="Next Step" sortKey="nextStepDate" sortState={sortState} onSort={onSort} className={th} />
            <SortableHeader label="Last Event" sortKey="lastEventDate" sortState={sortState} onSort={onSort} className={th} />
            <SortableHeader label="Days Waiting" sortKey="daysWaiting" sortState={sortState} onSort={onSort} className={th} />
            <SortableHeader label="Priority" sortKey="priority" sortState={sortState} onSort={onSort} className={th} />
            <th className={`${th} hidden xl:table-cell`}>Pay</th>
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
                  <span className="block max-w-[220px] truncate font-semibold text-ink" title={row.company}>{row.company}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-ink-muted">
                    <span className="max-w-[170px] truncate" title={row.jobTitle}>{row.jobTitle}</span>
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

              <td className={`${td} hidden xl:table-cell`}>
                {row.initialContactDate ? (
                  <div className="text-ink">{formatMonthDay(row.initialContactDate)}</div>
                ) : (
                  <span className="text-ink-muted">—</span>
                )}
              </td>

              <td className={td}>
                {row.nextStepText || row.nextStepDate ? (
                  <>
                    <div className="max-w-[180px] truncate text-ink" title={row.nextStepText || undefined}>{row.nextStepText || '—'}</div>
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

              <td className={`${td} hidden xl:table-cell`}>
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
              <td className={td}>
                <StatusPill status={row.status} />
              </td>

              <td className={td} style={{ whiteSpace: 'nowrap' }}>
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

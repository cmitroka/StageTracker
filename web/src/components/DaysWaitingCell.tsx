import type { OpportunityRow, SettingsRow } from '../api/client';
import { waitingDays, waitingTone, type Tone } from '../lib/grid';

const toneClasses: Record<Tone, string> = {
  neutral: 'text-ink',
  amber: 'text-amber-fg',
  red: 'text-red-fg font-semibold',
};

export function DaysWaitingCell({ row, settings }: { row: OpportunityRow; settings: SettingsRow }) {
  const days = waitingDays(row);

  // ST-24: blank when there is no Last Event to count from.
  if (days === null) {
    return <span className="text-sm text-ink-muted">—</span>;
  }

  const tone = waitingTone(days, settings);

  return (
    <span className={`text-sm tabular-nums ${toneClasses[tone]}`}>
      {days}
      <span className="ml-1 text-xs font-normal text-ink-muted">d</span>
    </span>
  );
}

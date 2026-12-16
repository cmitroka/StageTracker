import type { OpportunityRow, SettingsRow } from '../api/client';

export type Chip = 'all' | 'attention' | 'offers' | 'stalled' | 'expired';
export type SortKey = 'daysWaiting' | 'priority' | 'nextStepDate' | 'company';
export type Tone = 'neutral' | 'amber' | 'red';

const DAY_MS = 86_400_000;

/** Local-time ISO date (yyyy-MM-dd), never shifted by UTC. */
export function toIso(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function todayIso(): string {
  return toIso(new Date());
}

function parseIso(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, (month ?? 1) - 1, day ?? 1);
}

/** Whole days since an ISO date, floored at 0. */
export function daysSince(iso: string): number {
  const today = parseIso(todayIso()).getTime();
  return Math.max(0, Math.round((today - parseIso(iso).getTime()) / DAY_MS));
}

/** Days from today until an ISO date; negative means already past. */
export function daysUntil(iso: string): number {
  return Math.round((parseIso(iso).getTime() - parseIso(todayIso()).getTime()) / DAY_MS);
}

/** ST-24: null means no Last Event yet, so there is nothing to count waiting from. */
export function waitingDays(row: OpportunityRow): number | null {
  if (typeof row.daysWaiting === 'number') return row.daysWaiting;
  if (typeof row.daysWaiting === 'string' && row.daysWaiting !== '') {
    const parsed = Number(row.daysWaiting);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return row.lastEventDate ? daysSince(row.lastEventDate.slice(0, 10)) : null;
}

export function waitingTone(days: number, settings: SettingsRow): Tone {
  if (days >= settings.redDays) return 'red';
  if (days >= settings.amberDays) return 'amber';
  return 'neutral';
}

/** Spec section 3: amber waiting, or a Next Step date within 2 days. A missing date is never overdue. */
export function needsAttention(row: OpportunityRow, settings: SettingsRow): boolean {
  const days = waitingDays(row);
  if (days !== null && days >= settings.amberDays) return true;
  if (row.nextStepDate && daysUntil(row.nextStepDate) <= 2) return true;
  return false;
}

export function filterRows(rows: OpportunityRow[], chip: Chip, settings: SettingsRow): OpportunityRow[] {
  switch (chip) {
    case 'all':
      return rows;
    case 'offers':
      return rows.filter((row) => row.status === 'offer');
    case 'stalled':
      return rows.filter((row) => (waitingDays(row) ?? -1) >= settings.redDays);
    case 'expired':
      return rows.filter((row) => row.status === 'offer' && (waitingDays(row) ?? -1) >= settings.redDays * 2);
    case 'attention':
      return rows.filter((row) => needsAttention(row, settings));
  }
}

const priorityRank: Record<string, number> = { A: 0, B: 1, C: 2 };

/** Offer rows are always pinned to the top; the chosen key orders the rest. */
export function sortRows(rows: OpportunityRow[], key: SortKey): OpportunityRow[] {
  const offers = rows.filter((row) => row.status === 'offer');
  const rest = rows.filter((row) => row.status !== 'offer');

  // Blank (null) days waiting sinks below an explicit 0, matching the server order.
  const byDaysWaiting = (a: OpportunityRow, b: OpportunityRow) =>
    (waitingDays(b) ?? -1) - (waitingDays(a) ?? -1);

  rest.sort((a, b) => {
    switch (key) {
      case 'daysWaiting':
        return byDaysWaiting(a, b);
      case 'priority':
        return (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9) || byDaysWaiting(a, b);
      case 'nextStepDate':
        return compareNextStepDate(a, b) || byDaysWaiting(a, b);
      case 'company':
        return a.company.localeCompare(b.company) || byDaysWaiting(a, b);
    }
  });

  return [...offers.sort(byDaysWaiting), ...rest];
}

/** Dates come first, ascending; rows without a date follow (they are never overdue). */
function compareNextStepDate(a: OpportunityRow, b: OpportunityRow): number {
  if (!a.nextStepDate && !b.nextStepDate) return 0;
  if (!a.nextStepDate) return 1;
  if (!b.nextStepDate) return -1;
  return a.nextStepDate.localeCompare(b.nextStepDate);
}

/** Spec section 3: four segments, filled = rounds reached. Offers fill the bar green. */
export function stageFill(row: OpportunityRow): number {
  if (row.status === 'offer') return 4;
  return Math.min(Math.max(Number(row.lastCompletedRound ?? 0), 0), 4);
}

export function isOffer(row: OpportunityRow): boolean {
  return row.status === 'offer';
}

export function formatMonthDay(iso: string): string {
  return parseIso(iso.slice(0, 10)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** "2026-12-16T09:00" (or a bare date) → "Thu Dec 16, 2026 · 9:00 AM". */
export function formatDateTime(iso: string): string {
  const datePart = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return iso;
  const date = parseIso(datePart);
  const day = date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const timePart = iso.slice(11, 16);
  if (!/^\d{2}:\d{2}$/.test(timePart)) return day;
  const [hours, minutes] = timePart.split(':').map(Number);
  const suffix = (hours ?? 0) >= 12 ? 'PM' : 'AM';
  const hour12 = (hours ?? 0) % 12 === 0 ? 12 : (hours ?? 0) % 12;
  return `${day} · ${hour12}:${String(minutes ?? 0).padStart(2, '0')} ${suffix}`;
}

export function formatFullDate(iso: string): string {
  return parseIso(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

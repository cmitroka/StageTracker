import type { OpportunityRow, SettingsRow } from '../api/client';

export type Chip = 'all' | 'attention' | 'offers' | 'stalled' | 'expired';
export type SortKey =
  | 'company'
  | 'stage'
  | 'initialContactDate'
  | 'nextStepDate'
  | 'lastEventDate'
  | 'daysWaiting'
  | 'priority';
export type SortDirection = 'asc' | 'desc';
export interface SortState {
  key: SortKey;
  direction: SortDirection;
}
export type Tone = 'neutral' | 'amber' | 'red';

/** ST-25: direction applied on the first click of a column — preserves the
 *  ordering semantics the old Sort dropdown had, extended naturally. */
export const NATURAL_SORT_DIRECTION: Record<SortKey, SortDirection> = {
  company: 'asc',
  stage: 'asc',
  initialContactDate: 'asc',
  nextStepDate: 'asc',
  lastEventDate: 'desc',
  daysWaiting: 'desc',
  priority: 'asc',
};

/** Header click: same column reverses direction; a new column starts at its natural direction. */
export function nextSortState(current: SortState, key: SortKey): SortState {
  return current.key === key
    ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
    : { key, direction: NATURAL_SORT_DIRECTION[key] };
}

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

function asNumber(value: number | string | null | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value !== '') {
    const parsed = Number(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

/** ST-24: null means no Last Event yet, so there is nothing to count waiting from. */
export function waitingDays(row: OpportunityRow): number | null {
  const stored = asNumber(row.daysWaiting);
  if (stored !== null) return stored;
  return row.lastEventDate ? daysSince(row.lastEventDate.slice(0, 10)) : null;
}

/** ST-32: calendar days until the soonest upcoming interview, or null when none. */
export function upcomingInterviewDays(row: OpportunityRow): number | null {
  if (!row.nextInterviewAt) return null;
  const stored = asNumber(row.nextInterviewInDays);
  if (stored !== null) return stored;
  return Math.max(0, daysUntil(row.nextInterviewAt.slice(0, 10)));
}

export function hasUpcomingInterview(row: OpportunityRow): boolean {
  return upcomingInterviewDays(row) !== null;
}

/** ST-32 countdown copy matching the round-card badges, kept compact for the grid. */
export function upcomingInterviewLabel(row: OpportunityRow): string | null {
  const days = upcomingInterviewDays(row);
  if (days === null) return null;
  if (days === 0) return 'Today';
  return `In ${days}d`;
}

/**
 * Days Waiting used for highlighting, stalled/expired chips, and sorting.
 * ST-32: a scheduled upcoming interview means the row is not waiting, so the
 * stale wait count must not mark it overdue.
 */
export function waitingDaysForAttention(row: OpportunityRow): number | null {
  if (hasUpcomingInterview(row)) return null;
  return waitingDays(row);
}

export function waitingTone(days: number, settings: SettingsRow): Tone {
  if (days >= settings.redDays) return 'red';
  if (days >= settings.amberDays) return 'amber';
  return 'neutral';
}

/** Spec section 3: amber waiting, or a Next Step date within 2 days. A missing date is never overdue. */
export function needsAttention(row: OpportunityRow, settings: SettingsRow): boolean {
  const days = waitingDaysForAttention(row);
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
      return rows.filter((row) => (waitingDaysForAttention(row) ?? -1) >= settings.redDays);
    case 'expired':
      return rows.filter((row) => row.status === 'offer' && (waitingDaysForAttention(row) ?? -1) >= settings.redDays * 2);
    case 'attention':
      return rows.filter((row) => needsAttention(row, settings));
  }
}

const priorityRank: Record<string, number> = { A: 0, B: 1, C: 2 };

/**
 * ST-32 Days Waiting sort: scheduled opportunities sink last in both directions
 * (they are not waiting). Among scheduled rows, the soonest interview comes first.
 * Waiting rows keep numeric order; blank waiting still sinks below an explicit 0.
 */
function compareDaysWaiting(a: OpportunityRow, b: OpportunityRow, direction: SortDirection): number {
  const aUpcoming = upcomingInterviewDays(a);
  const bUpcoming = upcomingInterviewDays(b);
  if (aUpcoming !== null || bUpcoming !== null) {
    if (aUpcoming !== null && bUpcoming !== null) return aUpcoming - bUpcoming;
    return aUpcoming !== null ? 1 : -1;
  }

  const aDays = waitingDays(a);
  const bDays = waitingDays(b);
  if (aDays === null && bDays === null) return 0;
  if (aDays === null) return 1;
  if (bDays === null) return -1;
  return direction === 'asc' ? aDays - bDays : bDays - aDays;
}

/** Longest-waiting first; scheduled and blank rows sink below an explicit wait. */
function byDaysWaitingDesc(a: OpportunityRow, b: OpportunityRow): number {
  return compareDaysWaiting(a, b, 'desc');
}

/** Date ascending with missing dates last in BOTH directions. */
function compareDatesNullsLast(
  a: string | null | undefined,
  b: string | null | undefined,
  direction: SortDirection,
): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const compared = a.localeCompare(b);
  return direction === 'asc' ? compared : -compared;
}

/** Ascending value comparison for a key; direction and null placement applied by the caller. */
function compareByKey(a: OpportunityRow, b: OpportunityRow, key: SortKey): number {
  switch (key) {
    case 'company':
      return a.company.localeCompare(b.company) || a.jobTitle.localeCompare(b.jobTitle);
    case 'stage':
      return Number(a.lastCompletedRound ?? 0) - Number(b.lastCompletedRound ?? 0);
    case 'priority':
      return (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9);
    case 'initialContactDate':
    case 'nextStepDate':
    case 'lastEventDate':
      // Handled in sortRows (nulls-last needs the direction).
      return 0;
    case 'daysWaiting':
      return 0;
  }
}

/**
 * ST-25: sorts by the chosen column/direction. Offer rows stay pinned to the
 * top (sorted among themselves by the same key); missing dates/days sink last
 * in both directions; remaining ties break by longest waiting first.
 */
export function sortRows(rows: OpportunityRow[], key: SortKey, direction: SortDirection): OpportunityRow[] {
  const offers = rows.filter((row) => row.status === 'offer');
  const rest = rows.filter((row) => row.status !== 'offer');

  const compare = (a: OpportunityRow, b: OpportunityRow): number => {
    let compared: number;
    switch (key) {
      case 'initialContactDate':
        compared = compareDatesNullsLast(a.initialContactDate, b.initialContactDate, direction);
        break;
      case 'nextStepDate':
        compared = compareDatesNullsLast(a.nextStepDate, b.nextStepDate, direction);
        break;
      case 'lastEventDate':
        compared = compareDatesNullsLast(a.lastEventDate, b.lastEventDate, direction);
        break;
      case 'daysWaiting':
        compared = compareDaysWaiting(a, b, direction);
        break;
      default:
        compared = compareByKey(a, b, key);
        if (direction === 'desc') compared = -compared;
    }
    return compared || byDaysWaitingDesc(a, b);
  };

  return [...offers.sort(compare), ...rest.sort(compare)];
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

/** ST-36: empty means unset; otherwise an integer from 0 to 100. */
export function parseGuesstimate(raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'Chance to advance must be a whole number from 0 to 100.' };
  }
  const value = Number(trimmed);
  if (value < 0 || value > 100) {
    return { ok: false, error: 'Chance to advance must be a whole number from 0 to 100.' };
  }
  return { ok: true, value };
}

export function formatGuesstimate(value: number | string | null | undefined): string {
  if (value == null || value === '') return '';
  return String(Number(value));
}

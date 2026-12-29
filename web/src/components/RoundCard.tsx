import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type RoundRow, type UpdateRoundRequest } from '../api/client';
import { daysUntil, formatGuesstimate, parseGuesstimate } from '../lib/grid';
import { AddRoundDialog } from './AddRoundDialog';
import { RoundTranscripts } from './RoundTranscripts';

const RATINGS = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F'];

const fieldClass =
  'w-full rounded-md border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg';

/** "2026-12-18T14:30" → "Thu Dec 18, 2026 · 2:30 PM" (device locale/time zone). */
function formatScheduled(scheduledAt: string): string {
  const [datePart, timePart] = scheduledAt.split('T');
  const date = new Date(`${datePart}T00:00:00`);
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' });
  const monthDay = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const year = date.getFullYear();
  if (!timePart) return `${weekday} ${monthDay}, ${year}`;
  const [hours, minutes] = timePart.split(':').map(Number);
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${weekday} ${monthDay}, ${year} · ${hour12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

function countdownBadge(round: RoundRow): { text: string; tone: string } | null {
  if (round.state !== 'next_up' || !round.scheduledAt) return null;
  const days = daysUntil(round.scheduledAt.slice(0, 10));
  if (days < 0) return { text: 'How did it go?', tone: 'bg-amber-bg text-amber-fg' };
  if (days === 0) return { text: 'Today', tone: 'bg-red-bg text-red-fg' };
  if (days === 1) return { text: 'Tomorrow', tone: 'bg-amber-bg text-amber-fg' };
  if (days <= 7) return { text: `In ${days} days`, tone: 'bg-amber-bg text-amber-fg' };
  return { text: `In ${days} days`, tone: 'bg-surface text-ink-muted' };
}

function durationBadge(round: RoundRow): string | null {
  if (round.durationMin == null) return null;
  const minutes = Number(round.durationMin);
  if (minutes <= 0) return `${minutes} min`;
  if (minutes >= 360) return `${Math.round(minutes / 60)}h`;
  return `${minutes} min`;
}

function Line({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <p className="text-sm text-ink">
      <span className="text-ink-muted">{label}: </span>
      {value}
    </p>
  );
}

export function RoundCard({ round, isLastEvent = false }: { round: RoundRow; /** ST-24: this round drives the grid's Last Event. */ isLastEvent?: boolean }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const storedGuesstimate = formatGuesstimate(round.guesstimate);
  const [debrief, setDebrief] = useState({
    rating: round.rating ?? '',
    wentWell: round.wentWell ?? '',
    improve: round.improve ?? '',
    notes: round.notes ?? '',
    guesstimate: storedGuesstimate,
  });
  const [guesstimateError, setGuesstimateError] = useState<string | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['rounds'] });
    void queryClient.invalidateQueries({ queryKey: ['opportunity'] });
    void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
    void queryClient.invalidateQueries({ queryKey: ['events'] });
    void queryClient.invalidateQueries({ queryKey: ['timeline'] });
  };

  const complete = useMutation({
    mutationFn: () => api.completeRound(round.id),
    onSuccess: invalidate,
  });

  const cancel = useMutation({
    mutationFn: () => api.cancelRound(round.id),
    onSuccess: invalidate,
  });

  const saveDebrief = useMutation({
    mutationFn: () => {
      const parsed = parseGuesstimate(debrief.guesstimate);
      if (!parsed.ok) {
        throw new Error(parsed.error);
      }

      const body: UpdateRoundRequest = {
        name: null,
        scheduledAt: null,
        timeZone: null,
        durationMin: null,
        videoUrl: null,
        address: null,
        phone: null,
        prepNotes: null,
        questionsToAsk: null,
        wentWell: debrief.wentWell.trim() === '' ? null : debrief.wentWell.trim(),
        improve: debrief.improve.trim() === '' ? null : debrief.improve.trim(),
        notes: debrief.notes.trim() === '' ? null : debrief.notes.trim(),
        rating: debrief.rating === '' ? null : debrief.rating,
        guesstimate: null,
      };

      // ST-36: omit an untouched chance-to-advance so other debrief fields cannot
      // wipe it. Empty after a stored value is an explicit clear.
      if (debrief.guesstimate.trim() !== storedGuesstimate) {
        if (parsed.value === null) body.clearGuesstimate = true;
        else body.guesstimate = parsed.value;
      }

      return api.updateRound(round.id, body);
    },
    onSuccess: (updated) => {
      setDebrief({
        rating: updated.rating ?? '',
        wentWell: updated.wentWell ?? '',
        improve: updated.improve ?? '',
        notes: updated.notes ?? '',
        guesstimate: formatGuesstimate(updated.guesstimate),
      });
      setGuesstimateError(null);
      invalidate();
    },
  });

  const badge = countdownBadge(round);
  const completed = round.state === 'completed';
  const cancelled = round.state === 'cancelled';

  return (
    <article className="rounded-lg border border-line bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">
            Interview {round.roundNumber}
            {round.name ? ` · ${round.name}` : ''}
          </h3>
          <p className="mt-0.5 text-xs text-ink-muted">
            {round.scheduledAt ? formatScheduled(round.scheduledAt) : 'No date yet'}
            {round.durationMin != null ? ` · ${round.durationMin} min` : ''}
            {round.timeZone ? ` · ${round.timeZone}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {badge && (
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.tone}`}>
              {badge.text}
            </span>
          )}
          {durationBadge(round) && (
            <span className="rounded-full px-2 py-0.5 text-[10px] font-medium bg-surface text-ink-muted">
              {durationBadge(round)}
            </span>
          )}
          {isLastEvent && (
            <span className="rounded-full bg-amber-bg px-2 py-0.5 text-[10px] font-medium text-amber-fg">
              Last event
            </span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              cancelled
                ? 'bg-red-bg text-red-fg'
                : completed
                  ? 'bg-surface text-ink-muted'
                  : 'bg-blue-bg text-blue-fg'
            }`}
          >
            {cancelled ? 'Cancelled' : completed ? `Completed ${round.completedAt ?? ''}`.trim() : 'Next Up'}
          </span>
        </div>
      </div>

      <div className="mt-3 space-y-1">
        {round.videoUrl && (
          <p className="text-sm">
            <span className="text-ink-muted">Video: </span>
            <a href={round.videoUrl} target="_blank" rel="noreferrer" className="text-blue-fg hover:underline">
              {round.videoUrl} ↗
            </a>
          </p>
        )}
        <Line label="Address" value={round.address} />
        <Line label="Phone" value={round.phone} />
        <Line label="Prep" value={round.prepNotes} />
        <Line label="Questions" value={round.questionsToAsk} />
        {round.guesstimate != null && round.guesstimate !== '' && (
          <Line label="Chance to advance" value={`${Number(round.guesstimate)}%`} />
        )}
        {round.people.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {round.people.map((person) => (
              <span
                key={person.id}
                className="rounded-full border border-line bg-surface px-2 py-0.5 text-xs text-ink"
              >
                {person.name}
                {person.title ? ` · ${person.title}` : ''}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Debrief: visible but locked until the round is completed (ST-8). */}
      <div className="mt-4 rounded-md border border-line bg-surface p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-ink-muted">Debrief</span>
          {!completed && (
            <span className="text-[10px] text-ink-muted">Unlocks after completion</span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-xs text-ink-muted" htmlFor={`rating-${round.id}`}>
              Rating
            </label>
            <select
              id={`rating-${round.id}`}
              className={fieldClass}
              disabled={!completed}
              value={debrief.rating}
              onChange={(event) => setDebrief((current) => ({ ...current, rating: event.target.value }))}
            >
              <option value="">—</option>
              {RATINGS.map((rating) => (
                <option key={rating} value={rating}>
                  {rating}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-ink-muted" htmlFor={`guesstimate-${round.id}`}>
              Chance to advance
            </label>
            <input
              id={`guesstimate-${round.id}`}
              inputMode="numeric"
              placeholder="0-100"
              disabled={!completed}
              className={fieldClass}
              value={debrief.guesstimate}
              onChange={(event) => {
                setGuesstimateError(null);
                setDebrief((current) => ({ ...current, guesstimate: event.target.value }));
              }}
            />
          </div>
          <div className="col-span-2">
            {completed && (
              <button
                type="button"
                onClick={() => {
                  const parsed = parseGuesstimate(debrief.guesstimate);
                  if (!parsed.ok) {
                    setGuesstimateError(parsed.error);
                    return;
                  }
                  saveDebrief.mutate();
                }}
                disabled={saveDebrief.isPending}
                className="w-full rounded-md border border-line px-3 py-2 text-sm text-ink hover:bg-white disabled:opacity-50"
              >
                {saveDebrief.isPending ? 'Saving…' : 'Save debrief'}
              </button>
            )}
          </div>
          <div className="col-span-2">
            <label className="mb-1 block text-xs text-ink-muted" htmlFor={`went-${round.id}`}>
              Went well
            </label>
            <textarea
              id={`went-${round.id}`}
              rows={2}
              disabled={!completed}
              className={fieldClass}
              value={debrief.wentWell}
              onChange={(event) => setDebrief((current) => ({ ...current, wentWell: event.target.value }))}
            />
          </div>
          <div className="col-span-2">
            <label className="mb-1 block text-xs text-ink-muted" htmlFor={`improve-${round.id}`}>
              Improve
            </label>
            <textarea
              id={`improve-${round.id}`}
              rows={2}
              disabled={!completed}
              className={fieldClass}
              value={debrief.improve}
              onChange={(event) => setDebrief((current) => ({ ...current, improve: event.target.value }))}
            />
          </div>
          <div className="col-span-2">
            <label className="mb-1 block text-xs text-ink-muted" htmlFor={`notes-${round.id}`}>
              Notes
            </label>
            <textarea
              id={`notes-${round.id}`}
              rows={2}
              disabled={!completed}
              className={fieldClass}
              value={debrief.notes}
              onChange={(event) => setDebrief((current) => ({ ...current, notes: event.target.value }))}
            />
          </div>
        </div>
        {(guesstimateError
          || (saveDebrief.error instanceof ApiError && saveDebrief.error.fieldErrors.guesstimate?.[0])
          || (saveDebrief.isError && !(saveDebrief.error instanceof ApiError))) && (
          <p className="mt-2 text-xs text-red-fg">
            {guesstimateError
              ?? (saveDebrief.error instanceof ApiError
                ? saveDebrief.error.fieldErrors.guesstimate?.[0] ?? 'Could not save the debrief.'
                : 'Could not save the debrief.')}
          </p>
        )}
      </div>

      {/* ST-18: transcript attachments (metadata rows; bodies load on Show). */}
      <RoundTranscripts opportunityId={round.opportunityId} roundId={round.id} completed={completed} />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!completed && !cancelled && (
          <button
            type="button"
            onClick={() => {
              if (window.confirm('Mark this round as completed?')) complete.mutate();
            }}
            disabled={complete.isPending}
            className="rounded-md bg-blue-fg px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            Mark completed
          </button>
        )}
        <a
          href={api.icsUrl(round.id)}
          download={`interview-${round.roundNumber}.ics`}
          className="rounded-md border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface"
        >
          Add to calendar
        </a>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="rounded-md border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface"
        >
          {completed || cancelled ? 'Edit' : 'Reschedule'}
        </button>
        {!completed && !cancelled && (
          <button
            type="button"
            onClick={() => {
              if (window.confirm('Cancel this Next Up round?')) cancel.mutate();
            }}
            disabled={cancel.isPending}
            className="rounded-md px-3 py-1.5 text-sm text-red-fg hover:bg-surface disabled:opacity-50"
          >
            Cancel
          </button>
        )}
        {complete.isError && !(complete.error instanceof ApiError) && (
          <span className="text-xs text-red-fg">Could not complete the round.</span>
        )}
        {cancel.isError && !(cancel.error instanceof ApiError) && (
          <span className="text-xs text-red-fg">Could not cancel the round.</span>
        )}
      </div>

      {editing && (
        <AddRoundDialog opportunityId={round.opportunityId} round={round} onClose={() => setEditing(false)} />
      )}
    </article>
  );
}

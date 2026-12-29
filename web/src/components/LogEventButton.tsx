import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type OpportunityRow } from '../api/client';
import { todayIso } from '../lib/grid';

const TYPES = ['Email', 'Call', 'Text', 'LinkedIn', 'Other'] as const;
const DIRECTIONS = ['Inbound', 'Outbound'] as const;

const QUICK_NOTES: { label: string; type: string; direction: string }[] = [
  { label: 'Recruiter replied', type: 'Email', direction: 'Inbound' },
  { label: 'I followed up', type: 'Email', direction: 'Outbound' },
  { label: 'Recruiter called', type: 'Call', direction: 'Inbound' },
];

const fieldClass =
  'w-full rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg';

/** ST-24: "+ Log event" popover now logs a real contact event (type + direction +
 *  summary), replacing the legacy free-text note that no longer drives Last Event.
 *  Inbound events and completed calls in either direction reset Days Waiting;
 *  outbound emails, texts and other one-way check-ins are history only. The optional
 *  next-step refresh is kept via the opportunity update endpoint. */
export function LogEventButton({ row }: { row: OpportunityRow }) {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState('');
  const [type, setType] = useState<string>('Email');
  const [direction, setDirection] = useState<string>('Inbound');
  const [note, setNote] = useState('');
  const [nextStepText, setNextStepText] = useState('');
  const [nextStepDate, setNextStepDate] = useState('');
  const noteRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: async () => {
      await api.createContactEvent(row.id, {
        eventDate: time ? `${date}T${time}` : date,
        type,
        direction,
        summary: note.trim() === '' ? null : note.trim(),
      });
      if (nextStepText.trim() !== '' || nextStepDate !== '') {
        await api.updateOpportunity(row.id, {
          nextStepText: nextStepText.trim() === '' ? null : nextStepText.trim(),
          nextStepDate: nextStepDate === '' ? null : nextStepDate,
        });
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      void queryClient.invalidateQueries({ queryKey: ['opportunity', String(row.id)] });
      void queryClient.invalidateQueries({ queryKey: ['timeline', String(row.id)] });
      void queryClient.invalidateQueries({ queryKey: ['contact-events'] });
      close();
    },
  });

  function open(event: React.MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 320;
    const height = 460;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top =
      rect.bottom + height + 8 < window.innerHeight
        ? rect.bottom + 6
        : Math.max(8, rect.top - height - 6);
    setPosition({ left, top });
    setDate(todayIso());
    setTime('');
    setType('Email');
    setDirection('Inbound');
    setNote('');
    setNextStepText('');
    setNextStepDate('');
    save.reset();
  }

  function close() {
    setPosition(null);
  }

  useEffect(() => {
    if (!position) return;
    noteRef.current?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [position]);

  const fieldErrors = save.error instanceof ApiError ? save.error.fieldErrors : {};

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="rounded-md border border-line bg-white px-2 py-1 text-xs text-ink-muted hover:bg-surface hover:text-ink"
      >
        + Log event
      </button>

      {position && (
        <>
          <div className="fixed inset-0 z-40" onMouseDown={close} aria-hidden />
          <form
            className="fixed z-50 w-80 rounded-lg border border-line bg-white p-4 max-h-[calc(100vh-16px)] overflow-y-auto"
            style={{ left: position.left, top: position.top }}
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate();
            }}
            aria-label={`Log event for ${row.company}`}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Log event</h3>
              <button
                type="button"
                onClick={close}
                aria-label="Close"
                className="rounded px-1.5 py-0.5 text-sm text-ink-muted hover:bg-surface"
              >
                ✕
              </button>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor={`ev-date-${row.id}`}>
                  Date
                </label>
                <input
                  id={`ev-date-${row.id}`}
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                  className={fieldClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor={`ev-time-${row.id}`}>
                  Time (optional)
                </label>
                <input
                  id={`ev-time-${row.id}`}
                  type="time"
                  value={time}
                  onChange={(event) => setTime(event.target.value)}
                  className={fieldClass}
                />
              </div>
            </div>
            {fieldErrors.eventDate && <p className="mb-2 text-xs text-red-fg">{fieldErrors.eventDate[0]}</p>}

            <div className="mb-3 grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor={`ev-type-${row.id}`}>
                  Type
                </label>
                <select
                  id={`ev-type-${row.id}`}
                  value={type}
                  onChange={(event) => setType(event.target.value)}
                  className={fieldClass}
                >
                  {TYPES.map((candidate) => (
                    <option key={candidate} value={candidate}>{candidate}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor={`ev-direction-${row.id}`}>
                  Direction
                </label>
                <select
                  id={`ev-direction-${row.id}`}
                  value={direction}
                  onChange={(event) => setDirection(event.target.value)}
                  className={fieldClass}
                >
                  {DIRECTIONS.map((candidate) => (
                    <option key={candidate} value={candidate}>
                      {candidate === 'Inbound' ? 'Inbound — from them' : 'Outbound — from me'}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="mb-3 text-xs text-ink-muted">
              Inbound events and completed calls reset days waiting; outbound emails and other one-way check-ins are history only.
            </p>

            <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor={`ev-note-${row.id}`}>
              Summary (optional)
            </label>
            <input
              id={`ev-note-${row.id}`}
              ref={noteRef}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="What happened?"
              className={fieldClass}
            />

            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_NOTES.map((quick) => (
                <button
                  key={quick.label}
                  type="button"
                  onClick={() => {
                    setNote(quick.label);
                    setType(quick.type);
                    setDirection(quick.direction);
                    noteRef.current?.focus();
                  }}
                  className="rounded-full border border-line px-2 py-0.5 text-[11px] text-ink-muted hover:bg-surface hover:text-ink"
                >
                  {quick.label}
                </button>
              ))}
            </div>

            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-ink-muted hover:text-ink">
                Update next step (optional)
              </summary>
              <input
                value={nextStepText}
                onChange={(event) => setNextStepText(event.target.value)}
                placeholder="e.g. Scheduling round 3"
                className={`${fieldClass} mt-2`}
                aria-label="Next step"
              />
              <input
                type="date"
                value={nextStepDate}
                onChange={(event) => setNextStepDate(event.target.value)}
                className={`${fieldClass} mt-2`}
                aria-label="Next step date"
              />
            </details>

            {save.isError && !(save.error instanceof ApiError) && (
              <p className="mt-3 text-xs text-red-fg">Could not save the event. Please try again.</p>
            )}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={close}
                className="rounded-md border border-line px-3 py-1.5 text-xs text-ink-muted hover:bg-surface"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={save.isPending}
                className="rounded-md bg-blue-fg px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                {save.isPending ? 'Saving…' : 'Save event'}
              </button>
            </div>
          </form>
        </>
      )}
    </>
  );
}

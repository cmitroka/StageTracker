import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type OpportunityRow } from '../api/client';
import { todayIso } from '../lib/grid';

const QUICK_NOTES = [
  'Interview done',
  'Recruiter replied',
  'I followed up',
  'Still deciding',
  'Scheduled next round',
];

const fieldClass =
  'w-full rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg';

/** Spec section 5: "+ Log event" popover — date defaults to today, quick-pick notes stay editable. */
export function LogEventButton({ row }: { row: OpportunityRow }) {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState('');
  const [nextStepText, setNextStepText] = useState('');
  const [nextStepDate, setNextStepDate] = useState('');
  const noteRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: () =>
      api.logEvent(row.id, {
        date,
        note,
        nextStepText: nextStepText.trim() === '' ? null : nextStepText.trim(),
        nextStepDate: nextStepDate === '' ? null : nextStepDate,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      void queryClient.invalidateQueries({ queryKey: ['opportunity', row.id] });
      close();
    },
  });

  function open(event: React.MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 320;
    const height = 300;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top =
      rect.bottom + height + 8 < window.innerHeight
        ? rect.bottom + 6
        : Math.max(8, rect.top - height - 6);
    setPosition({ left, top });
    setDate(todayIso());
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
            className="fixed z-50 w-80 rounded-lg border border-line bg-white p-4"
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

            <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor={`ev-date-${row.id}`}>
              Date
            </label>
            <input
              id={`ev-date-${row.id}`}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className={`${fieldClass} mb-3`}
            />

            <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor={`ev-note-${row.id}`}>
              Note
            </label>
            <input
              id={`ev-note-${row.id}`}
              ref={noteRef}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="What happened?"
              className={fieldClass}
            />
            {fieldErrors.note && <p className="mt-1 text-xs text-red-fg">{fieldErrors.note[0]}</p>}

            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_NOTES.map((quick) => (
                <button
                  key={quick}
                  type="button"
                  onClick={() => {
                    setNote(quick);
                    noteRef.current?.focus();
                  }}
                  className="rounded-full border border-line px-2 py-0.5 text-[11px] text-ink-muted hover:bg-surface hover:text-ink"
                >
                  {quick}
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

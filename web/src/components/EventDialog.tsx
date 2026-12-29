import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type ContactEventRow } from '../api/client';
import { todayIso } from '../lib/grid';

const TYPES = ['Email', 'Call', 'Text', 'LinkedIn', 'Other'] as const;
const DIRECTIONS = ['Inbound', 'Outbound'] as const;

const fieldClass =
  'w-full rounded-md border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg';
const labelClass = 'mb-1 block text-xs font-medium text-ink-muted';

/** ST-24: add/edit (and delete) a contact event. The date/time is when the contact
 *  happened, not when it is typed in. */
export function EventDialog({
  opportunityId,
  event,
  onClose,
}: {
  opportunityId: number | string;
  /** When present the dialog edits that event instead of creating one. */
  event?: ContactEventRow;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(event ? event.eventDate.slice(0, 10) : todayIso());
  const [time, setTime] = useState(event && event.eventDate.length > 10 ? event.eventDate.slice(11, 16) : '');
  const [type, setType] = useState<string>(event?.type ?? 'Email');
  const [direction, setDirection] = useState<string>(event?.direction ?? 'Inbound');
  const [summary, setSummary] = useState(event?.summary ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
    void queryClient.invalidateQueries({ queryKey: ['opportunity', String(opportunityId)] });
    void queryClient.invalidateQueries({ queryKey: ['timeline', String(opportunityId)] });
    void queryClient.invalidateQueries({ queryKey: ['contact-events'] });
  };

  const save = useMutation({
    mutationFn: () => {
      const eventDate = time ? `${date}T${time}` : date;
      const body = {
        eventDate,
        type,
        direction,
        summary: summary.trim() === '' ? null : summary.trim(),
      };
      return event ? api.updateContactEvent(event.id, body) : api.createContactEvent(opportunityId, body);
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
  });

  const remove = useMutation({
    mutationFn: () => api.deleteContactEvent(event!.id),
    onSuccess: () => {
      invalidate();
      onClose();
    },
  });

  useEffect(() => {
    const onKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const fieldErrors = save.error instanceof ApiError ? save.error.fieldErrors : {};

  function submit(formEvent: React.FormEvent) {
    formEvent.preventDefault();
    if (!date) {
      setLocalError('Pick a date.');
      return;
    }
    setLocalError(null);
    save.mutate();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 p-4 pt-12"
      onMouseDown={(mouseEvent) => {
        if (mouseEvent.target === mouseEvent.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">{event ? 'Edit event' : 'Add event'}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md px-2 py-1 text-sm text-ink-muted hover:bg-surface"
          >
            ✕
          </button>
        </div>

        <form onSubmit={submit} noValidate>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelClass} htmlFor="event-date">Date *</label>
              <input
                id="event-date"
                type="date"
                className={fieldClass}
                value={date}
                onChange={(change) => setDate(change.target.value)}
              />
              {(localError ?? fieldErrors.eventDate?.[0]) && (
                <p className="mt-1 text-xs text-red-fg">{localError ?? fieldErrors.eventDate?.[0]}</p>
              )}
            </div>
            <div>
              <label className={labelClass} htmlFor="event-time">Time (optional)</label>
              <input
                id="event-time"
                type="time"
                className={fieldClass}
                value={time}
                onChange={(change) => setTime(change.target.value)}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="event-type">Type</label>
              <select id="event-type" className={fieldClass} value={type} onChange={(change) => setType(change.target.value)}>
                {TYPES.map((candidate) => (
                  <option key={candidate} value={candidate}>{candidate}</option>
                ))}
              </select>
              {fieldErrors.type && <p className="mt-1 text-xs text-red-fg">{fieldErrors.type[0]}</p>}
            </div>

            <div>
              <label className={labelClass} htmlFor="event-direction">Direction</label>
              <select
                id="event-direction"
                className={fieldClass}
                value={direction}
                onChange={(change) => setDirection(change.target.value)}
              >
                {DIRECTIONS.map((candidate) => (
                  <option key={candidate} value={candidate}>
                    {candidate}{candidate === 'Inbound' ? ' — from them' : ' — from me'}
                  </option>
                ))}
              </select>
              {fieldErrors.direction && <p className="mt-1 text-xs text-red-fg">{fieldErrors.direction[0]}</p>}
              <p className="mt-1 text-xs text-ink-muted">
                Inbound events and completed calls (either direction) reset days waiting; outbound emails, texts and other one-way check-ins are history only.
              </p>
            </div>

            <div className="col-span-2">
              <label className={labelClass} htmlFor="event-summary">Summary (optional)</label>
              <input
                id="event-summary"
                className={fieldClass}
                value={summary}
                onChange={(change) => setSummary(change.target.value)}
                placeholder="e.g. Email from Emma Ryan"
              />
            </div>
          </div>

          {save.isError && !(save.error instanceof ApiError) && (
            <p className="mt-3 text-sm text-red-fg">Could not save the event. Please try again.</p>
          )}
          {remove.isError && <p className="mt-3 text-sm text-red-fg">Could not delete the event.</p>}

          <div className="flex items-center justify-between pt-4">
            {event ? (
              <button
                type="button"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm('Delete this event?')) remove.mutate();
                }}
                className="rounded-md px-3 py-2 text-sm text-red-fg hover:bg-surface disabled:opacity-50"
              >
                {remove.isPending ? 'Deleting…' : 'Delete event'}
              </button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-line px-4 py-2 text-sm text-ink-muted hover:bg-surface"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={save.isPending}
                className="rounded-md bg-blue-fg px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                {save.isPending ? 'Saving…' : event ? 'Save changes' : 'Add event'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

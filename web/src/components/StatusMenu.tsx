import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type OpportunityRow } from '../api/client';

type Mode = 'menu' | 'rejected' | 'withdrew' | 'ghosted' | 'archived';

const fieldClass =
  'w-full rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg';

const menuItemClass =
  'block w-full rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-surface';

/**
 * Spec sections 6 and 7: explicit status rules. Rejected/Withdrew require a reason
 * before the row moves to Closed; Ghosted takes an optional note and is only ever
 * user-set; Offer keeps the row in the Active grid. ST-20: Archived (with this
 * confirmation step first) moves the row off both grids onto the Archived page.
 */
export function StatusMenu({ row }: { row: OpportunityRow }) {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [mode, setMode] = useState<Mode>('menu');
  const [reason, setReason] = useState('');
  const queryClient = useQueryClient();

  const transition = useMutation({
    mutationFn: (body: { status: string; closedReason: string | null }) => api.setStatus(row.id, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      void queryClient.invalidateQueries({ queryKey: ['opportunity', row.id] });
      close();
    },
  });

  function open(event: React.MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 240;
    const height = 260;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top =
      rect.bottom + height + 8 < window.innerHeight
        ? rect.bottom + 6
        : Math.max(8, rect.top - height - 6);
    setPosition({ left, top });
    setMode('menu');
    setReason('');
    transition.reset();
  }

  function close() {
    setPosition(null);
  }

  useEffect(() => {
    if (!position) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [position]);

  const fieldErrors = transition.error instanceof ApiError ? transition.error.fieldErrors : {};
  const needsReason = mode === 'rejected' || mode === 'withdrew';

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-haspopup="menu"
        className="rounded-md border border-line bg-white px-2 py-1 text-xs text-ink-muted hover:bg-surface hover:text-ink"
      >
        Status
      </button>

      {position && (
        <>
          <div className="fixed inset-0 z-40" onMouseDown={close} aria-hidden />
          <div
            role="menu"
            aria-label={`Change status for ${row.company}`}
            className="fixed z-50 w-60 rounded-lg border border-line bg-white p-2"
            style={{ left: position.left, top: position.top }}
          >
            {mode === 'menu' ? (
              <>
                <p className="px-2.5 pb-1 pt-1 text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                  Move to
                </p>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => transition.mutate({ status: 'offer', closedReason: null })}
                  className={menuItemClass}
                >
                  Offer <span className="text-xs text-ink-muted">— stays in Active</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setMode('rejected')}
                  className={menuItemClass}
                >
                  Rejected <span className="text-xs text-ink-muted">— needs a reason</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setMode('withdrew')}
                  className={menuItemClass}
                >
                  Withdrew <span className="text-xs text-ink-muted">— needs a reason</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setMode('ghosted')}
                  className={menuItemClass}
                >
                  Ghosted <span className="text-xs text-ink-muted">— optional note</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setMode('archived')}
                  className={menuItemClass}
                >
                  Archived <span className="text-xs text-ink-muted">— moves to Archived page</span>
                </button>
              </>
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (needsReason && reason.trim() === '') return;
                  transition.mutate({
                    status: mode,
                    closedReason: reason.trim() === '' ? null : reason.trim(),
                  });
                }}
              >
                <p className="px-1 pb-2 text-sm font-medium">
                  {mode === 'ghosted'
                    ? 'Ghosted — add a note?'
                    : mode === 'archived'
                      ? 'Archive this opportunity?'
                      : `Mark as ${mode === 'rejected' ? 'Rejected' : 'Withdrew'}`}
                </p>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={3}
                  autoFocus
                  placeholder={
                    mode === 'ghosted'
                      ? 'Optional note'
                      : mode === 'archived'
                        ? 'Optional note (e.g. role filled internally)'
                        : mode === 'rejected'
                          ? 'Why? e.g. role filled internally'
                          : 'Why? e.g. took another offer'
                  }
                  className={fieldClass}
                  aria-label="Reason"
                />
                {fieldErrors.closedReason && (
                  <p className="mt-1 text-xs text-red-fg">{fieldErrors.closedReason[0]}</p>
                )}
                {transition.isError && !(transition.error instanceof ApiError) && (
                  <p className="mt-1 text-xs text-red-fg">Could not save. Please try again.</p>
                )}
                <div className="mt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setMode('menu')}
                    className="rounded-md border border-line px-2.5 py-1.5 text-xs text-ink-muted hover:bg-surface"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={transition.isPending}
                    className="rounded-md bg-blue-fg px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {transition.isPending ? 'Saving…' : 'Confirm'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </>
      )}
    </>
  );
}

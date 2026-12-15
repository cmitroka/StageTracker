import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type OpportunityRow } from '../api/client';
import { daysSince, formatMonthDay } from '../lib/grid';
import { StatusPill } from './StatusPill';

const th = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-ink-muted';
const td = 'px-3 py-3 align-top';

/** Spec section 4: the muted Closed grid with an editable Reason/Note and Reopen. */
export function ClosedGrid({ rows }: { rows: OpportunityRow[] }) {
  const closedCount = rows.length;
  
  return (
    <div className="rounded-lg border border-line bg-surface/60 opacity-80">
      <div className="border-b border-line px-4 py-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
        Closed
      </div>

      <div className="px-4 py-2 text-sm text-ink-muted">
        <span>{closedCount} {closedCount === 1 ? 'closed' : 'closed'}</span>
        <button
          onClick={() => window.print()}
          className="ml-2 rounded-md border border-line px-2 py-1 text-xs text-ink-muted hover:bg-surface"
          title="Print closed grid"
        >
          Print
        </button>
      </div>
      {rows.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-ink-muted">
          Nothing closed yet — rejected, withdrew and ghosted opportunities land here.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={th}>Company / Job</th>
                <th className={th}>Outcome</th>
                <th className={th}>Last Stage Reached</th>
                <th className={th}>Last Event</th>
                <th className={th}>Days Since</th>
                <th className={th}>Reason / Note</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-line last:border-0">
                  <td className={td}>
                    <Link to={`/jobs/${row.id}`} className="block hover:underline">
                      <span className="font-semibold text-ink">{row.company}</span>
                      <div className="text-ink-muted">{row.jobTitle}</div>
                    </Link>
                  </td>
                  <td className={td}>
                    <StatusPill status={row.status} />
                  </td>
                  <td className={td}>{row.stage}</td>
                  <td className={td}>{row.lastEventDate ? formatMonthDay(row.lastEventDate) : '—'}</td>
                  <td className={`${td} tabular-nums`}>
                    {row.lastEventDate ? daysSince(row.lastEventDate) : '—'}
                  </td>
                  <td className={td}>
                    <ReasonCell row={row} />
                  </td>
                  <td className={`${td} text-right`}>
                    <ReopenButton row={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ReasonCell({ row }: { row: OpportunityRow }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(row.closedReason ?? '');
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: () => api.updateOpportunity(row.id, { closedReason: draft }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      setEditing(false);
    },
  });

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setDraft(row.closedReason ?? '');
          setEditing(true);
        }}
        className="max-w-[220px] truncate rounded px-1 py-0.5 text-left text-ink-muted hover:bg-white hover:text-ink"
        title="Edit reason"
      >
        {row.closedReason || 'Add note…'}
      </button>
    );
  }

  return (
    <div className="flex max-w-[240px] items-start gap-1.5">
      <textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        rows={2}
        autoFocus
        className="w-full rounded-md border border-line bg-white px-2 py-1 text-sm text-ink outline-none focus:border-blue-fg"
        aria-label="Reason"
        onKeyDown={(event) => {
          if (event.key === 'Escape') setEditing(false);
        }}
      />
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={() => save.mutate()}
          disabled={save.isPending}
          className="rounded bg-blue-fg px-1.5 py-0.5 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-50"
        >
          Save
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-muted hover:bg-white"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function ReopenButton({ row }: { row: OpportunityRow }) {
  const [isOpen, setIsOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState(row.closedReason ?? '');
  const queryClient = useQueryClient();

  const reopen = useMutation({
    mutationFn: () => api.setStatus(row.id, { status: 'active', closedReason: reopenReason.trim() || null }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      void queryClient.invalidateQueries({ queryKey: ['opportunity', row.id] });
      setIsOpen(false);
      setReopenReason('');
    },
  });

  return (
    <button
      type="button"
      onClick={() => setIsOpen(true)}
      disabled={reopen.isPending}
      className="rounded-md border border-line bg-white px-2 py-1 text-xs text-ink-muted hover:bg-white hover:text-ink disabled:opacity-50"
      title="Return to the Active grid"
    >
      Reopen
    </button>
  );
}

function ReopenModal({ row }: { row: OpportunityRow }) {
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState(row.closedReason ?? '');
  const queryClient = useQueryClient();

  const reopen = useMutation({
    mutationFn: () => api.setStatus(row.id, { status: 'active', closedReason: reason.trim() || null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      queryClient.invalidateQueries({ queryKey: ['opportunity', row.id] });
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 p-4">
      <div className="w-full max-w-sm rounded-lg bg-white p-6 shadow-xl">
        <h3 className="text-base font-semibold mb-4">Reopen Opportunity</h3>
        <p className="text-sm text-ink-muted mb-4">
          Return {row.company} to the Active grid
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            reopen.mutate();
            setEditing(false);
          }}
        >
          <div className="mb-4">
            <label className="block text-sm font-medium text-ink">Reason / Note</label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg"
              aria-label="Reason"
            />
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-md border border-line px-3 py-1.5 text-sm text-ink-muted hover:bg-surface"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={reopen.isPending}
              className="rounded-md bg-blue-fg px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {reopen.isPending ? 'Reopening…' : 'Reopen'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

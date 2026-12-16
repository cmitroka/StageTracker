import type { OpportunityRow } from '../api/client';

const palette: Record<string, string> = {
  active: 'bg-blue-bg text-blue-fg',
  offer: 'bg-green-bg text-green-fg',
  rejected: 'bg-red-bg text-red-fg',
  withdrew: 'bg-surface text-ink-muted',
  ghosted: 'bg-amber-bg text-amber-fg',
  archived: 'bg-surface text-ink-muted',
};

const label: Record<string, string> = {
  active: 'Active',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrew: 'Withdrew',
  ghosted: 'Ghosted',
  archived: 'Archived',
};

export function StatusPill({
  status,
  reason,
}: {
  status: OpportunityRow['status'];
  reason?: string | null;
}) {
  return (
    <span
      title={reason ?? undefined}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${palette[status] ?? 'bg-surface text-ink-muted'}`}
    >
      {label[status] ?? status}
      {reason ? ` · ${reason}` : ''}
    </span>
  );
}

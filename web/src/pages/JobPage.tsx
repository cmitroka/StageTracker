import { useState, useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type ContactEventRow } from '../api/client';
import { formatFullDate, formatMonthDay, upcomingInterviewLabel, waitingDays } from '../lib/grid';
import { StageCell } from '../components/StageCell';
import { StatusPill } from '../components/StatusPill';
import { AddRoundDialog } from '../components/AddRoundDialog';
import { EventDialog } from '../components/EventDialog';
import { Timeline } from '../components/Timeline';
import { AttachmentsPanel } from '../components/AttachmentsPanel';
import { JobDescriptionPanel } from '../components/JobDescriptionPanel';

const workModeLabel: Record<string, string> = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
};

/** ST-21: editable initial contact date (stored field). The API only surfaces the
 *  stored value when it precedes the first actual round, so a hidden date shows as
 *  "Add date" here — setting a pre-round date makes it visible everywhere. */
function InitialContactField({ opportunityId, value }: { opportunityId: number | string; value: string | null }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: () => api.updateOpportunity(opportunityId, { initialContactDate: draft }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      void queryClient.invalidateQueries({ queryKey: ['opportunity', String(opportunityId)] });
      setEditing(false);
    },
  });

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setDraft(value ?? '');
          setEditing(true);
        }}
        className="rounded px-1 py-0.5 -ml-1 text-left text-sm text-ink hover:bg-surface"
        title="Edit initial contact date"
      >
        {value ? formatMonthDay(value) : <span className="text-ink-muted">Add date</span>}
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <input
        type="date"
        aria-label="Initial contact date"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        className="rounded-md border border-line bg-white px-2 py-1 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg"
      />
      <button
        type="button"
        onClick={() => save.mutate()}
        disabled={save.isPending}
        className="rounded bg-blue-fg px-1.5 py-0.5 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-50"
      >
        {save.isPending ? 'Saving…' : 'Save'}
      </button>
      <button
        type="button"
        onClick={() => setEditing(false)}
        className="rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-muted hover:bg-surface"
      >
        Cancel
      </button>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="text-sm text-ink">{value}</dd>
    </div>
  );
}

/** Job detail page: editable header (ST-7) + combined timeline (ST-24: rounds and
 *  contact events merged; rounds keep their cards with complete/cancel/debrief). */
export function JobPage() {
  const { id } = useParams();
  const [addingRound, setAddingRound] = useState(false);
  const [addingEvent, setAddingEvent] = useState(false);
  const [editingEvent, setEditingEvent] = useState<ContactEventRow | null>(null);
  const [editingHeader, setEditingHeader] = useState(false);
  const [company, setCompany] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [workMode, setWorkMode] = useState<string | undefined>();
  const [priority, setPriority] = useState<string | undefined>();
  const [payLabel, setPayLabel] = useState<string | undefined>();
  const [payValue, setPayValue] = useState<string | undefined>();
  const [headerError, setHeaderError] = useState<string | null>(null);
  const [dataRefreshed, setDataRefreshed] = useState<Date | null>(null);

  useEffect(() => {
    const timeout = setTimeout(() => setDataRefreshed(new Date()), 100);
    return () => clearTimeout(timeout);
  }, []);

  const query = useQuery({
    queryKey: ['opportunity', id],
    queryFn: () => api.opportunity(Number(id)),
    enabled: Boolean(id),
  });

  // Declared before any early return so hook order never changes between renders.
  const roundsQuery = useQuery({
    queryKey: ['rounds', id],
    queryFn: () => api.rounds(Number(id)),
    enabled: Boolean(id),
  });

  const timelineQuery = useQuery({
    queryKey: ['timeline', id],
    queryFn: () => api.timeline(Number(id)),
    enabled: Boolean(id),
  });

  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const saveHeader = useMutation({
    mutationFn: () =>
      api.updateOpportunity(Number(id), {
        company,
        jobTitle,
        workMode: workMode ?? '',
        priority,
        payLabel: payLabel ?? '',
        payValue: payValue ?? '',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      void queryClient.invalidateQueries({ queryKey: ['opportunity', id] });
      setHeaderError(null);
      setEditingHeader(false);
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        const first = Object.values(error.fieldErrors)[0]?.[0];
        setHeaderError(first ?? error.message);
        return;
      }
      setHeaderError('Could not save these details. Please try again.');
    },
  });

  // ST-20: archive from the card too, behind a confirmation; archiving lands on
  // the Archived page, unarchiving refreshes this card back in Active.
  const archiveToggle = useMutation({
    mutationFn: (currentlyArchived: boolean) =>
      api.setStatus(Number(id), {
        status: currentlyArchived ? 'active' : 'archived',
        closedReason: null,
      }),
    onSuccess: (_data, currentlyArchived) => {
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      void queryClient.invalidateQueries({ queryKey: ['opportunity', id] });
      if (!currentlyArchived) navigate('/archived');
    },
  });

  // Initialize edit state from opportunity data. Must stay above the early
  // returns below, or the hook count changes once the query resolves.
  useEffect(() => {
    if (!query.data) return;
    setCompany(query.data.company);
    setJobTitle(query.data.jobTitle);
    setWorkMode(query.data.workMode ?? undefined);
    setPriority(query.data.priority);
    setPayLabel(query.data.payLabel ?? undefined);
    setPayValue(query.data.payValue ?? undefined);
  }, [query.data]);

  if (query.isPending) {
    return <div className="mx-auto max-w-4xl px-6 py-10 text-sm text-ink-muted">Loading…</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="mx-auto max-w-4xl px-6 py-10 text-sm text-red-fg">
        Opportunity not found. <Link to="/" className="underline">Back to the grid
        </Link>
      </div>
    );
  }

  const opportunity = query.data;
  const rounds = [...(roundsQuery.data ?? [])].sort((a, b) => Number(b.roundNumber) - Number(a.roundNumber));

  function resetHeaderDraft() {
    setCompany(opportunity.company);
    setJobTitle(opportunity.jobTitle);
    setWorkMode(opportunity.workMode ?? undefined);
    setPriority(opportunity.priority);
    setPayLabel(opportunity.payLabel ?? undefined);
    setPayValue(opportunity.payValue ?? undefined);
    setHeaderError(null);
  }

  function beginHeaderEdit() {
    resetHeaderDraft();
    setEditingHeader(true);
  }

  function cancelHeaderEdit() {
    resetHeaderDraft();
    setEditingHeader(false);
  }

  function submitHeader() {
    if (!company.trim() || !jobTitle.trim()) {
      setHeaderError('Company and job title are required.');
      return;
    }
    setHeaderError(null);
    saveHeader.mutate();
  }

  return (
    <div className="mx-auto max-w-4xl px-6 py-8">
      <Link to="/" className="text-sm text-ink-muted hover:text-ink">← All opportunities</Link>

      {/* Header */}
      <div className="mt-3 rounded-lg border border-line bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            {/* Edit mode: show inputs when editing, otherwise show display text */}
            {editingHeader ? (
              <>
                <input
                  className="rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="Company"
                />
                <input
                  className="rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="Job title"
                />
                <select
                  className="rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg"
                  onChange={(e) => setWorkMode(e.target.value)}
                  value={workMode ?? ''}
                >
                  <option value="">—</option>
                  <option value="remote">Remote</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="onsite">On-site</option>
                </select>
                <select
                  className="rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg"
                  onChange={(e) => setPriority(e.target.value)}
                  value={priority ?? 'B'}
                >
                  <option value="A">A</option>
                  <option value="B">B</option>
                  <option value="C">C</option>
                </select>
                <select
                  className="rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg"
                  onChange={(e) => setPayLabel(e.target.value)}
                  value={payLabel ?? ''}
                >
                  <option value="">—</option>
                  <option value="posted">Posted</option>
                  <option value="ask">My ask</option>
                  <option value="offer">Offer</option>
                </select>
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-sm text-ink-muted">Pay value</span>
                  <input
                    className="rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg"
                    value={payValue ?? ''}
                    onChange={(e) => setPayValue(e.target.value)}
                    placeholder="e.g. 120000"
                  />
                </div>
              </>
            ) : (
              <>
                <p className="text-xs uppercase tracking-wide text-ink-muted">{opportunity.company}</p>
                <h1 className="text-xl font-semibold text-ink">{opportunity.jobTitle}</h1>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                  <StatusPill status={opportunity.status} reason={opportunity.closedReason} />
                  {opportunity.priority && <span className="rounded-full border border-line px-2 py-0.5 text-xs">
                    Priority {opportunity.priority}
                  </span>}
                  {opportunity.workMode && <span>{workModeLabel[opportunity.workMode] ?? opportunity.workMode}</span>}
                  {opportunity.payValue && (
                    <span>
                      {opportunity.payValue}
                      {opportunity.payLabel ? ` (${opportunity.payLabel})` : ''}
                    </span>
                  )}
                </div>
              </>
            )}
            <div className="mt-3 flex gap-2">
              {editingHeader ? (
                <>
                  <button
                    type="button"
                    onClick={() => submitHeader()}
                    className="rounded-md bg-green-fg px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                    disabled={saveHeader.isPending}
                  >
                    {saveHeader.isPending ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => cancelHeaderEdit()}
                    disabled={saveHeader.isPending}
                    className="rounded-md border border-line px-3 py-1.5 text-sm text-ink-muted hover:bg-surface disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => beginHeaderEdit()}
                    className="rounded-md border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface"
                  >
                    Edit
                  </button>
                  {opportunity.status === 'archived' ? (
                    <button
                      type="button"
                      onClick={() => archiveToggle.mutate(true)}
                      disabled={archiveToggle.isPending}
                      className="rounded-md border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface disabled:opacity-50"
                    >
                      {archiveToggle.isPending ? 'Unarchiving…' : 'Unarchive'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('Archive this opportunity? It will move to the Archived page.')) {
                          archiveToggle.mutate(false);
                        }
                      }}
                      disabled={archiveToggle.isPending}
                      className="rounded-md border border-line px-3 py-1.5 text-sm text-ink-muted hover:bg-surface disabled:opacity-50"
                    >
                      {archiveToggle.isPending ? 'Archiving…' : 'Archive'}
                    </button>
                  )}
                </>
              )}
            </div>
            {headerError && (
              <p className="mt-2 text-xs text-red-fg">{headerError}</p>
            )}
            {archiveToggle.isError && (
              <p className="mt-2 text-xs text-red-fg">Could not update this opportunity. Please try again.</p>
            )}
          </div>
          <div className="text-right">
            {upcomingInterviewLabel(opportunity) ? (
              <>
                <p className="text-xs text-ink-muted">Next interview</p>
                <p className="text-2xl font-semibold text-blue-fg">{upcomingInterviewLabel(opportunity)}</p>
              </>
            ) : (
              <>
                <p className="text-xs text-ink-muted">Days waiting</p>
                <p className="text-2xl font-semibold text-ink">{waitingDays(opportunity) ?? '—'}</p>
              </>
            )}
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-5">
          <div>
            <dt className="text-xs text-ink-muted">Stage</dt>
            <dd><StageCell row={opportunity} /></dd>
          </div>
          <div>
            <dt className="text-xs text-ink-muted">Initial Contact</dt>
            <dd><InitialContactField opportunityId={opportunity.id} value={opportunity.initialContactDate} /></dd>
          </div>
          <div>
            <dt className="text-xs text-ink-muted">Next Step</dt>
            <dd className="text-sm text-ink">
              {opportunity.nextStepText ?? '—'}
              {opportunity.nextStepDate && (
                <span className="block text-ink-muted">{formatMonthDay(opportunity.nextStepDate)}</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-muted">Last Event</dt>
            <dd className="text-sm text-ink">
              {opportunity.lastEventDate ? formatMonthDay(opportunity.lastEventDate) : '—'}
              {opportunity.lastEventLabel && (
                <span className="block text-ink-muted">{opportunity.lastEventLabel}</span>
              )}
            </dd>
          </div>
          <Field label="Added" value={opportunity.createdAt ? formatFullDate(opportunity.createdAt.slice(0, 10)) : null} />
        </dl>

        {opportunity.jobUrl && (
          <a
            href={opportunity.jobUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-block text-sm text-blue-fg hover:underline"
          >
            View posting ↗
          </a>
        )}

        {opportunity.status === 'archived' && (
          <p className="mt-3 text-sm text-ink-muted">
            This opportunity is archived and hidden from the Active and Closed grids.{' '}
            <Link to="/archived" className="underline">View archived</Link>
          </p>
        )}
      </div>

      {/* Combined timeline (ST-24): interviews keep their round cards; contact
          events interleave chronologically. Upcoming first, then history. */}
      <div className="mt-6 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">Timeline</h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setAddingEvent(true)}
            className="rounded-md border border-line bg-white px-3 py-1.5 text-sm font-medium text-ink hover:bg-surface"
          >
            + Add event
          </button>
          <button
            type="button"
            onClick={() => setAddingRound(true)}
            className="rounded-md bg-blue-fg px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
          >
            + Add Next Up
          </button>
        </div>
      </div>

      <div className="mt-3">
        {timelineQuery.isPending ? (
          <p className="rounded-lg border border-line bg-white p-6 text-sm text-ink-muted">Loading timeline…</p>
        ) : timelineQuery.isError ? (
          <p className="rounded-lg border border-line bg-white p-6 text-sm text-red-fg">
            Could not load the timeline. Please try refreshing.
          </p>
        ) : (
          <Timeline
            items={timelineQuery.data ?? []}
            rounds={rounds}
            onEditEvent={(event) => setEditingEvent(event)}
          />
        )}
      </div>

      {/* Saved job description copy (ST-7). */}
      <div className="mt-6">
        <JobDescriptionPanel opportunityId={opportunity.id} />
      </div>

      {/* ST-18: take-home/other attachments (transcripts live on round cards). */}
      <div className="mt-6">
        <AttachmentsPanel opportunityId={opportunity.id} rounds={rounds} />
      </div>

      {dataRefreshed && (
        <p className="text-xs text-ink-muted mt-2">Data refreshed {formatFullDate(dataRefreshed.toISOString())}</p>
      )}
      {addingRound && (
        <AddRoundDialog opportunityId={opportunity.id} onClose={() => setAddingRound(false)} />
      )}
      {addingEvent && (
        <EventDialog opportunityId={opportunity.id} onClose={() => setAddingEvent(false)} />
      )}
      {editingEvent && (
        <EventDialog
          opportunityId={opportunity.id}
          event={editingEvent}
          onClose={() => setEditingEvent(null)}
        />
      )}
    </div>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api/client';

/** Saved copy of the job description (ST-7). */
export function JobDescriptionPanel({ opportunityId }: { opportunityId: number | string }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const query = useQuery({
    queryKey: ['job-description', opportunityId],
    queryFn: () => api.jobDescription(opportunityId),
  });

  const save = useMutation({
    mutationFn: () => api.saveJobDescription(opportunityId, { body: draft }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['job-description', opportunityId], updated);
      setEditing(false);
    },
  });

  const body = query.data?.body ?? '';
  const wordCount = Number(query.data?.wordCount ?? 0);

  return (
    <section className="rounded-lg border border-line bg-white p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
            Job description
          </h2>
          {wordCount > 0 && (
            <span className="text-xs text-ink-muted">{wordCount} words</span>
          )}
        </div>
        {!editing && !query.isPending && (
          <button
            type="button"
            onClick={() => {
              setDraft(body);
              save.reset();
              setEditing(true);
            }}
            className="rounded-md border border-line px-2.5 py-1 text-xs text-ink hover:bg-surface"
          >
            {body ? 'Edit' : '+ Add job description'}
          </button>
        )}
      </div>

      {query.isPending && (
        <p className="mt-3 text-sm text-ink-muted">Loading…</p>
      )}

      {query.isError && (
        <p className="mt-3 text-sm text-red-fg">Could not load the job description.</p>
      )}

      {!query.isPending && !query.isError && !editing && (
        body ? (
          <div className="mt-3 max-h-96 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-ink">
            {body}
          </div>
        ) : (
          <p className="mt-3 text-sm text-ink-muted">
            No job description saved yet. Paste a copy here so it stays available even if the posting goes down.
          </p>
        )
      )}

      {editing && (
        <form
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={10}
            autoFocus
            placeholder="Paste the job posting text here…"
            aria-label="Job description"
            className="w-full rounded-md border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg"
          />
          {save.isError && !(save.error instanceof ApiError) && (
            <p className="text-xs text-red-fg">Could not save the job description. Please try again.</p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-md border border-line px-3 py-1.5 text-sm text-ink-muted hover:bg-surface"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={save.isPending}
              className="rounded-md bg-blue-fg px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

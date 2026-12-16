import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type AttachmentRow } from '../api/client';

const fieldClass =
  'w-full rounded-md border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg';

/** ST-18: transcript attachments on a round card. The list endpoint returns metadata
 *  only (source + word count); the body is fetched when a row is expanded, so large
 *  transcripts never bloat the card. Adding unlocks after completion, like the debrief. */
export function RoundTranscripts({
  opportunityId,
  roundId,
  completed,
}: {
  opportunityId: number | string;
  roundId: number | string;
  completed: boolean;
}) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [draftBody, setDraftBody] = useState('');
  const [filename, setFilename] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [bodies, setBodies] = useState<Record<number, string>>({});

  const query = useQuery({
    queryKey: ['attachments', String(opportunityId)],
    queryFn: () => api.attachments(opportunityId),
  });

  const transcripts = (query.data ?? []).filter(
    (attachment) => attachment.kind === 'transcript' && Number(attachment.roundId) === Number(roundId),
  );

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['attachments', String(opportunityId)] });

  const create = useMutation({
    mutationFn: () =>
      api.createAttachment(opportunityId, {
        kind: 'transcript',
        roundId: Number(roundId),
        filename: filename.trim() === '' ? null : filename.trim(),
        body: draftBody,
      }),
    onSuccess: () => {
      invalidate();
      setAdding(false);
      setDraftBody('');
      setFilename('');
    },
  });

  const remove = useMutation({
    mutationFn: (id: number | string) => api.deleteAttachment(id),
    onSuccess: invalidate,
  });

  async function toggleExpand(attachment: AttachmentRow) {
    const id = Number(attachment.id);
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    if (!(id in bodies)) {
      try {
        const full = await api.attachment(attachment.id);
        setBodies((current) => ({ ...current, [id]: full.body }));
      } catch {
        setBodies((current) => ({ ...current, [id]: 'Could not load this transcript. Please try again.' }));
      }
    }
  }

  async function onFilePicked(file: File | undefined) {
    if (!file) return;
    setDraftBody(await file.text());
    if (filename.trim() === '') setFilename(file.name);
  }

  return (
    <div className="mt-4 rounded-md border border-line bg-surface p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-ink-muted">
          Transcripts{transcripts.length > 0 ? ` · ${transcripts.length}` : ''}
        </span>
        {completed ? (
          !adding && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="rounded-md border border-line bg-white px-2 py-0.5 text-[11px] text-ink hover:bg-surface"
            >
              + Add transcript
            </button>
          )
        ) : (
          <span className="text-[10px] text-ink-muted">Unlocks after completion</span>
        )}
      </div>

      {query.isError && <p className="text-xs text-red-fg">Could not load transcripts.</p>}

      <div className="space-y-2">
        {transcripts.map((attachment) => {
          const id = Number(attachment.id);
          const expanded = openId === id;
          return (
            <div key={attachment.id} className="rounded-md border border-line bg-white px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-ink">
                  {attachment.filename || 'Pasted transcript'}
                  <span className="ml-2 text-xs text-ink-muted">{Number(attachment.wordCount)} words</span>
                </span>
                <span className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => void toggleExpand(attachment)}
                    className="rounded-md border border-line px-2 py-0.5 text-[11px] text-ink hover:bg-surface"
                  >
                    {expanded ? 'Hide' : 'Show'}
                  </button>
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm('Delete this transcript?')) remove.mutate(attachment.id);
                    }}
                    className="rounded-md px-2 py-0.5 text-[11px] text-red-fg hover:bg-surface disabled:opacity-50"
                  >
                    Delete
                  </button>
                </span>
              </div>
              {expanded && (
                <div className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-ink">
                  {bodies[id] ?? 'Loading…'}
                </div>
              )}
            </div>
          );
        })}

        {transcripts.length === 0 && completed && !adding && (
          <p className="text-xs text-ink-muted">No transcript saved yet.</p>
        )}
      </div>

      {adding && (
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <textarea
            value={draftBody}
            onChange={(event) => setDraftBody(event.target.value)}
            rows={6}
            autoFocus
            aria-label="Transcript text"
            placeholder="Paste the transcript text here…"
            className={fieldClass}
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={filename}
              onChange={(event) => setFilename(event.target.value)}
              aria-label="Transcript source filename (optional)"
              placeholder="Source (e.g. call-recording.txt) — optional"
              className={`${fieldClass} max-w-xs`}
            />
            <label className="cursor-pointer rounded-md border border-line bg-white px-2.5 py-1.5 text-xs text-ink hover:bg-surface">
              Upload text file…
              <input
                type="file"
                accept=".txt,.md,.vtt,.srt,text/plain"
                className="hidden"
                onChange={(event) => void onFilePicked(event.target.files?.[0])}
              />
            </label>
          </div>
          {create.isError && <p className="text-xs text-red-fg">Could not save the transcript. Please try again.</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="rounded-md border border-line bg-white px-3 py-1.5 text-xs text-ink-muted hover:bg-surface"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={create.isPending || draftBody.trim() === ''}
              className="rounded-md bg-blue-fg px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {create.isPending ? 'Saving…' : 'Save transcript'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

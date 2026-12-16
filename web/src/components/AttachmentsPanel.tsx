import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type AttachmentRow, type RoundRow } from '../api/client';

const kindLabel: Record<string, string> = {
  transcript: 'Transcript',
  take_home: 'Take-home',
  other: 'Other',
};

const fieldClass =
  'w-full rounded-md border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg';

/** ST-18: opportunity-level attachments (take-homes and other documents, plus
 *  transcripts saved from round cards). The job description keeps its own panel.
 *  Lists are metadata-only; bodies load on Show. */
export function AttachmentsPanel({
  opportunityId,
  rounds,
}: {
  opportunityId: number | string;
  rounds: RoundRow[];
}) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState('take_home');
  const [draftBody, setDraftBody] = useState('');
  const [filename, setFilename] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [bodies, setBodies] = useState<Record<number, string>>({});

  const query = useQuery({
    queryKey: ['attachments', String(opportunityId)],
    queryFn: () => api.attachments(opportunityId),
  });

  const attachments = (query.data ?? []).filter((attachment) => attachment.kind !== 'job_description');
  const roundsById = new Map(rounds.map((round) => [Number(round.id), round]));

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['attachments', String(opportunityId)] });

  const create = useMutation({
    mutationFn: () =>
      api.createAttachment(opportunityId, {
        kind,
        roundId: null,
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
        setBodies((current) => ({ ...current, [id]: 'Could not load this attachment. Please try again.' }));
      }
    }
  }

  async function onFilePicked(file: File | undefined) {
    if (!file) return;
    setDraftBody(await file.text());
    if (filename.trim() === '') setFilename(file.name);
  }

  return (
    <section className="rounded-lg border border-line bg-white p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
          Attachments{attachments.length > 0 ? ` · ${attachments.length}` : ''}
        </h2>
        {!adding && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="rounded-md bg-blue-fg px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
          >
            + Add attachment
          </button>
        )}
      </div>

      {query.isPending && <p className="mt-3 text-sm text-ink-muted">Loading…</p>}
      {query.isError && <p className="mt-3 text-sm text-red-fg">Could not load attachments.</p>}

      {!query.isPending && !query.isError && attachments.length === 0 && !adding && (
        <p className="mt-3 text-sm text-ink-muted">
          No attachments yet. Take-homes and other documents you save here stay with this opportunity;
          transcripts live on their round cards.
        </p>
      )}

      <div className="mt-3 space-y-2">
        {attachments.map((attachment) => {
          const id = Number(attachment.id);
          const expanded = openId === id;
          const round = attachment.roundId ? roundsById.get(Number(attachment.roundId)) : undefined;
          return (
            <div key={attachment.id} className="rounded-md border border-line px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-ink">
                  {attachment.filename || kindLabel[attachment.kind] || attachment.kind}
                  <span className="ml-2 rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                    {kindLabel[attachment.kind] ?? attachment.kind}
                  </span>
                  {round && (
                    <span className="ml-2 text-xs text-ink-muted">
                      Interview {round.roundNumber}{round.name ? ` · ${round.name}` : ''}
                    </span>
                  )}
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
                      if (window.confirm('Delete this attachment?')) remove.mutate(attachment.id);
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
      </div>

      {adding && (
        <form
          className="mt-4 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor="attachment-kind">
                Kind
              </label>
              <select
                id="attachment-kind"
                value={kind}
                onChange={(event) => setKind(event.target.value)}
                className={fieldClass}
              >
                <option value="take_home">Take-home</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor="attachment-filename">
                Filename (optional)
              </label>
              <input
                id="attachment-filename"
                value={filename}
                onChange={(event) => setFilename(event.target.value)}
                placeholder="e.g. design-exercise.txt"
                className={fieldClass}
              />
            </div>
          </div>
          <textarea
            value={draftBody}
            onChange={(event) => setDraftBody(event.target.value)}
            rows={6}
            autoFocus
            aria-label="Attachment text"
            placeholder="Paste the document text here…"
            className={fieldClass}
          />
          <div className="flex items-center gap-2">
            <label className="cursor-pointer rounded-md border border-line bg-white px-2.5 py-1.5 text-xs text-ink hover:bg-surface">
              Upload text file…
              <input
                type="file"
                accept=".txt,.md,.vtt,.srt,text/plain"
                className="hidden"
                onChange={(event) => void onFilePicked(event.target.files?.[0])}
              />
            </label>
            <span className="text-xs text-ink-muted">Text files only (.txt, .md, .vtt, .srt).</span>
          </div>
          {create.isError && <p className="text-xs text-red-fg">Could not save the attachment. Please try again.</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="rounded-md border border-line bg-white px-3 py-1.5 text-sm text-ink-muted hover:bg-surface"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={create.isPending || draftBody.trim() === ''}
              className="rounded-md bg-blue-fg px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {create.isPending ? 'Saving…' : 'Save attachment'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

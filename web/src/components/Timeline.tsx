import type { ContactEventRow, RoundRow, TimelineRow } from '../api/client';
import { formatDateTime } from '../lib/grid';
import { RoundCard } from './RoundCard';

/** ST-24: the merged rounds + contact-events timeline. The API already returns
 *  Upcoming first (soonest first), then history newest-first, with IsLastEvent
 *  flagging the row driving the grid's Last Event. */
export function Timeline({
  items,
  rounds,
  onEditEvent,
}: {
  items: TimelineRow[];
  rounds: RoundRow[];
  onEditEvent: (event: ContactEventRow) => void;
}) {
  const roundsById = new Map(rounds.map((round) => [Number(round.id), round]));
  const upcoming = items.filter((item) => item.isUpcoming);
  const past = items.filter((item) => !item.isUpcoming);

  if (items.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-line bg-white p-6 text-sm text-ink-muted">
        No interviews or events yet. Add a Next Up interview or log a contact event to start the timeline.
      </p>
    );
  }

  return (
    <div>
      {upcoming.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
            Upcoming · {upcoming.length}
          </h3>
          <div className="space-y-3">
            {upcoming.map((item) => (
              <TimelineItem key={`${item.kind}-${item.sourceId}`} item={item} roundsById={roundsById} onEditEvent={onEditEvent} />
            ))}
          </div>
        </section>
      )}

      {past.length > 0 && (
        <section className={upcoming.length > 0 ? 'mt-6' : ''}>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
            History · {past.length}
          </h3>
          <div className="space-y-3">
            {past.map((item) => (
              <TimelineItem key={`${item.kind}-${item.sourceId}`} item={item} roundsById={roundsById} onEditEvent={onEditEvent} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function TimelineItem({
  item,
  roundsById,
  onEditEvent,
}: {
  item: TimelineRow;
  roundsById: Map<number, RoundRow>;
  onEditEvent: (event: ContactEventRow) => void;
}) {
  if (item.kind === 'interview') {
    const round = roundsById.get(Number(item.sourceId));
    if (round) {
      return <RoundCard round={round} isLastEvent={item.isLastEvent} />;
    }
    // Rounds query still loading (or failed): compact fallback row.
    return (
      <article className="rounded-lg border border-line bg-white p-4">
        <p className="text-sm font-semibold text-ink">{item.label}</p>
        <p className="mt-0.5 text-xs text-ink-muted">
          {item.at ? formatDateTime(item.at) : 'No date yet'}
          {item.state ? ` · ${item.state}` : ''}
        </p>
        {item.isLastEvent && <LastEventBadge />}
      </article>
    );
  }

  const contactEvent: ContactEventRow = {
    id: item.sourceId,
    opportunityId: item.opportunityId,
    eventDate: item.at,
    type: item.type ?? 'Other',
    direction: item.direction ?? 'Inbound',
    summary: item.summary ?? null,
    createdAt: '',
  };

  return (
    <article className={`rounded-lg border border-line bg-white p-4 ${item.isLastEvent ? 'ring-1 ring-amber-fg/40' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ink">{item.summary || item.label}</p>
          <p className="mt-0.5 text-xs text-ink-muted">{item.at ? formatDateTime(item.at) : 'No date yet'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-muted">Event</span>
          {item.type && (
            <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-muted">{item.type}</span>
          )}
          {item.direction && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                item.direction === 'Inbound' ? 'bg-blue-bg text-blue-fg' : 'bg-surface text-ink-muted'
              }`}
            >
              {item.direction === 'Inbound' ? 'From them' : 'From me'}
            </span>
          )}
          {item.isLastEvent && <LastEventBadge />}
        </div>
      </div>
      <div className="mt-3">
        <button
          type="button"
          onClick={() => onEditEvent(contactEvent)}
          className="rounded-md border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface"
        >
          Edit
        </button>
      </div>
    </article>
  );
}

function LastEventBadge() {
  return (
    <span className="rounded-full bg-amber-bg px-2 py-0.5 text-[10px] font-medium text-amber-fg">
      Last event
    </span>
  );
}

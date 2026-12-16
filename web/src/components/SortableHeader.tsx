import type { SortKey, SortState } from '../lib/grid';

/** ST-25: clickable column header. Clicking sorts by the column; clicking the
 *  active column again reverses direction. Shows ▲/▼ and aria-sort state. */
export function SortableHeader({
  label,
  sortKey,
  sortState,
  onSort,
  className,
}: {
  label: string;
  sortKey: SortKey;
  sortState: SortState;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = sortState.key === sortKey;

  return (
    <th
      className={className}
      aria-sort={active ? (sortState.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 uppercase hover:text-ink"
        title={`Sort by ${label}${active ? ' (click to reverse)' : ''}`}
      >
        {label}
        <span aria-hidden className={active ? undefined : 'opacity-0'}>
          {active && sortState.direction === 'desc' ? '▼' : '▲'}
        </span>
      </button>
    </th>
  );
}

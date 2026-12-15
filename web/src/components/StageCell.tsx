import type { OpportunityRow } from '../api/client';
import { isOffer, stageFill } from '../lib/grid';

/** Spec section 3: "Initial" or "Interview N" with a 4-segment bar. */
export function StageCell({ row }: { row: OpportunityRow }) {
  const filled = stageFill(row);
  const offer = isOffer(row);
  const fillClass = offer ? 'bg-green-fg' : 'bg-blue-fg';

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm">{row.stage}</span>
      <div className="flex gap-0.5" aria-label={`${filled} of 4 rounds reached`}>
        {[0, 1, 2, 3].map((index) => (
          <span
            key={index}
            className={`h-1.5 w-5 rounded-full ${index < filled ? fillClass : 'bg-line'}`}
          />
        ))}
      </div>
    </div>
  );
}

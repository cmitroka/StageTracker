import type { SettingsRow } from '../api/client';
import type { Chip } from '../lib/grid';

interface Props {
  value: Chip;
  settings: SettingsRow;
  onChange: (chip: Chip) => void;
}

/** Spec section 2: All, Needs attention, Offers, Stalled 10d+. */
export function FilterChips({ value, settings, onChange }: Props) {
  const chips: { key: Chip; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'attention', label: 'Needs attention' },
    { key: 'offers', label: 'Offers' },
    { key: 'stalled', label: `Stalled ${settings.redDays}d+` },
    { key: 'expired', label: 'Expired' },
  ];

  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((chip) => {
        const active = chip.key === value;
        return (
          <button
            key={chip.key}
            type="button"
            onClick={() => onChange(chip.key)}
            aria-pressed={active}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${
              active
                ? 'border-blue-fg bg-blue-bg text-blue-fg'
                : 'border-line bg-white text-ink-muted hover:bg-surface'
            }`}
          >
            {chip.label}
          </button>
        );
      })}
    </div>
  );
}

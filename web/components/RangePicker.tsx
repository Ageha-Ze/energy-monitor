'use client';
import type { RangeWindowState } from '@/hooks/useRangeWindow';
import { RANGE_CHOICES } from '@/lib/ranges';
import { Segmented } from './ui';

const field =
  'h-9 border border-line bg-panel px-2 text-sm num focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent';

/** Range presets plus custom WIB inputs with an explicit apply button. */
export function RangePicker({ range, label = 'Rentang waktu' }: { range: RangeWindowState; label?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <Segmented options={RANGE_CHOICES} value={range.choice} onChange={range.choose} label={label} />
      {range.choice === 'custom' ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted">
            Mulai (WIB)
            <input type="datetime-local" className={field} value={range.fromInput} onChange={(e) => range.setFromInput(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            Selesai (WIB)
            <input type="datetime-local" className={field} value={range.toInput} onChange={(e) => range.setToInput(e.target.value)} />
          </label>
          <button
            type="button"
            onClick={range.applyCustom}
            className="h-9 border border-line bg-brand px-4 text-sm font-semibold text-brand-ink hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Terapkan
          </button>
          {range.error ? (
            <span role="alert" className="text-sm text-crit">
              {range.error}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** One line telling whether data comes from Apps Script or the demo generator. */
export function SourceNote({ source }: { source: 'apps-script' | 'demo' | null }) {
  if (source !== 'demo') return null;
  return <span className="text-warn">Data demo: Apps Script belum dikonfigurasi di server.</span>;
}

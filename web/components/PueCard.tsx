import type { Reading } from '@/lib/contract';
import { formatNumber } from '@/lib/format';
import { computePue } from '@/lib/pue';

function Item({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num text-base font-bold text-ink">
        {value} <span className="text-xs font-normal text-muted">{unit}</span>
      </dd>
    </div>
  );
}

/** One-line PUE summary above the diagram. `r` is null when the data is not current. */
export function PueCard({ r }: { r: Reading | null }) {
  const s = computePue(r);
  return (
    <section aria-labelledby="pue-title" className="flex flex-wrap items-center gap-x-6 gap-y-1 r-card border border-line bg-panel px-3 py-2">
      <div className="flex items-baseline gap-2">
        <h2 id="pue-title" className="text-sm font-bold text-ink">
          PUE{s ? <span className="font-normal text-muted"> {s.simulated ? '(simulasi)' : '(dari meter)'}</span> : null}
        </h2>
        <p className="num text-2xl font-bold leading-none text-ink">{formatNumber(s?.pue, 2)}</p>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        <Item label="Daya IT" value={formatNumber(s?.itW, 1)} unit="W" />
        <Item label="Daya total" value={formatNumber(s?.totalW, 1)} unit="W" />
      </dl>
    </section>
  );
}

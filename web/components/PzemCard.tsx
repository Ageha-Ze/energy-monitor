'use client';
import { useMemo } from 'react';
import type { Reading } from '@/lib/contract';
import { useFlash } from '@/hooks/useFlash';
import { formatNumber } from '@/lib/format';
import { sparkWindow } from '@/lib/sparkline';
import { MeterGlyph } from './icons';
import { Sparkline } from './Sparkline';
import { Cell, Panel } from './ui';

interface Metric {
  key: string;
  label: string;
  unit: string;
  decimals: number;
  minSpan: number;
  pick: (r: Reading) => number | null;
}

const METRICS: Metric[] = [
  { key: 'v', label: 'Tegangan', unit: 'V', decimals: 1, minSpan: 4, pick: (r) => r.v },
  { key: 'i', label: 'Arus', unit: 'A', decimals: 3, minSpan: 0.02, pick: (r) => r.i },
  { key: 'p', label: 'Daya', unit: 'W', decimals: 1, minSpan: 5, pick: (r) => r.p },
  { key: 'e_wh', label: 'Energi', unit: 'Wh', decimals: 0, minSpan: 2, pick: (r) => r.e_wh },
  { key: 'f', label: 'Frekuensi', unit: 'Hz', decimals: 1, minSpan: 1, pick: (r) => r.f },
  { key: 'pf', label: 'Faktor daya', unit: '', decimals: 2, minSpan: 0.2, pick: (r) => r.pf },
];

function MetricTile({ m, current, buffer, stale }: { m: Metric; current: Reading | null; buffer: readonly Reading[]; stale: boolean }) {
  const value = current ? m.pick(current) : null;
  const text = value === null ? '-' : formatNumber(value, m.decimals);
  const flash = useFlash(text);
  const points = useMemo(() => sparkWindow(buffer, m.pick, 300), [buffer, m.pick]);
  return (
    <div className="flex min-w-0 flex-col gap-1 border border-line bg-panel-2 p-3">
      <div className="text-xs font-semibold uppercase tracking-wider text-muted sm:text-sm">{m.label}</div>
      <div className={`flex items-baseline gap-1.5 ${stale ? 'opacity-60' : ''}`}>
        <span key={flash} className={`num text-4xl font-bold leading-none sm:text-5xl ${flash > 0 ? 'flash' : ''}`}>
          {text}
        </span>
        {m.unit ? <span className="text-lg font-semibold text-muted">{m.unit}</span> : null}
      </div>
      <Sparkline points={points} label={`Tren ${m.label.toLowerCase()}`} unit={m.unit} decimals={m.decimals} minSpan={m.minSpan} width={120} height={28} className="mt-1 h-7 w-full text-accent" />
    </div>
  );
}

export function PzemCard({ current, buffer, stale }: { current: Reading | null; buffer: readonly Reading[]; stale: boolean }) {
  const alarm = current?.pzem_alarm ?? null;
  return (
    <Panel
      title="Power meter PZEM"
      id="pzem"
      right={
        <span className="inline-flex items-center gap-2">
          <MeterGlyph className="h-5 w-5 text-muted" />
          {alarm === null ? <Cell tone="idle">Alarm: -</Cell> : <Cell tone={alarm === 1 ? 'crit' : 'ok'}>{alarm === 1 ? 'Alarm aktif' : 'Alarm normal'}</Cell>}
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 xl:grid-cols-3">
        {METRICS.map((m) => (
          <MetricTile key={m.key} m={m} current={current} buffer={buffer} stale={stale} />
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">Jalur ukur di UPS. Tegangan tetap ada saat MCB kipas trip. Sparkline 5 menit terakhir.</p>
    </Panel>
  );
}

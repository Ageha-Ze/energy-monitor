'use client';
import { useState } from 'react';
import type { Downsample } from '@/lib/contract';
import { resolveExportWindow, toWibInput } from '@/lib/export-range';
import { formatDateTime } from '@/lib/format';
import { RANGE_PRESETS, type RangeKey } from '@/lib/ranges';
import { ExportButtons } from '../ExportButtons';
import { useLive } from '../LiveProvider';
import { Panel, Segmented } from '../ui';

type Choice = RangeKey | 'custom';

const RESOLUTIONS: ReadonlyArray<{ key: Downsample; label: string }> = [
  { key: 'auto', label: 'Otomatis' },
  { key: 'raw', label: 'Mentah 2 detik' },
  { key: '1m', label: '1 menit' },
  { key: '5m', label: '5 menit' },
  { key: '15m', label: '15 menit' },
  { key: '1h', label: '1 jam' },
];

const field = 'h-9 border border-line bg-panel px-2 text-sm num focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent';

export function ExportView() {
  const { nowMs, cfg } = useLive();
  const [choice, setChoice] = useState<Choice>('1h');
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [ds, setDs] = useState<Downsample>('auto');

  const choose = (c: Choice) => {
    // Prefill the custom range with the last hour the first time it is opened.
    if (c === 'custom' && fromInput === '' && toInput === '' && nowMs !== null) {
      const now = Math.floor(nowMs / 1000);
      setFromInput(toWibInput(now - 3600));
      setToInput(toWibInput(now));
    }
    setChoice(c);
  };

  const result =
    choice === 'custom'
      ? resolveExportWindow({ mode: 'custom', from: fromInput, to: toInput })
      : nowMs === null
        ? null
        : resolveExportWindow({ mode: 'preset', preset: choice, nowS: Math.floor(nowMs / 1000) });

  const options = [...RANGE_PRESETS.map((p) => ({ key: p.key as Choice, label: p.label })), { key: 'custom' as Choice, label: 'Atur sendiri' }];

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      <Panel title="Ekspor data ke CSV" id="export" className="lg:col-span-8" bodyClassName="flex flex-col gap-4 p-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-semibold">Rentang waktu</legend>
          <Segmented options={options} value={choice} onChange={choose} label="Rentang waktu ekspor" />
          {choice === 'custom' ? (
            <div className="flex flex-wrap items-end gap-3 pt-1">
              <label className="flex flex-col gap-1 text-xs text-muted">
                Mulai (WIB)
                <input type="datetime-local" className={field} value={fromInput} onChange={(e) => setFromInput(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted">
                Selesai (WIB)
                <input type="datetime-local" className={field} value={toInput} onChange={(e) => setToInput(e.target.value)} />
              </label>
            </div>
          ) : null}
        </fieldset>

        <label className="flex max-w-xs flex-col gap-1 text-sm font-semibold">
          Resolusi data pembacaan
          <select className={field} value={ds} onChange={(e) => setDs(e.target.value as Downsample)}>
            {RESOLUTIONS.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
        </label>

        <div className="border border-line bg-panel-2 px-3 py-2 text-sm" aria-live="polite">
          {result === null ? (
            <span className="text-muted">Menyiapkan rentang...</span>
          ) : result.ok ? (
            <span>
              <span className="text-muted">Rentang: </span>
              <span className="num font-semibold">{formatDateTime(result.from)}</span>
              <span className="text-muted"> sampai </span>
              <span className="num font-semibold">{formatDateTime(result.to)}</span>
            </span>
          ) : (
            <span className="text-crit">{result.message}</span>
          )}
        </div>

        {result?.ok ? <ExportButtons from={result.from} to={result.to} downsample={ds} size="lg" /> : null}
      </Panel>

      <Panel title="Keterangan" id="export-help" className="lg:col-span-4" bodyClassName="p-4 text-sm leading-relaxed text-muted">
        <ul className="flex list-disc flex-col gap-2 pl-4">
          <li>CSV pembacaan berisi tegangan, arus, daya, SOC, dan sumber aktif. CSV kejadian berisi log kejadian pada rentang yang sama.</li>
          <li>Resolusi otomatis memakai data mentah untuk rentang pendek dan rata-rata untuk rentang panjang. Resolusi hanya berlaku untuk CSV pembacaan.</li>
          <li>Data diambil dari Google Spreadsheet melalui server dashboard.{cfg.demo ? ' Saat mode demo, isi CSV berasal dari data demo.' : ''}</li>
        </ul>
      </Panel>
    </div>
  );
}

'use client';
import { useState } from 'react';
import { DOWNSAMPLE_VALUES, MAX_RANGE_ROWS } from 'energy-monitor-contract/core';
import type { Downsample } from 'energy-monitor-contract';
import { useRangeWindow } from '@/hooks/useRangeWindow';
import { estimateRows, effectiveResolution } from '@/lib/params';
import { fmtNum, formatWibFull, resolutionLabel } from '@/lib/history-format';
import { ExportButtons } from '../ExportButtons';
import { RangePicker } from '../RangePicker';
import { Panel } from '../ui';

const RES_OPTION: Record<Downsample, string> = {
  auto: 'Otomatis menurut panjang rentang',
  raw: 'Mentah (tiap 5 detik)',
  '1m': 'Rata-rata 1 menit',
  '5m': 'Rata-rata 5 menit',
  '15m': 'Rata-rata 15 menit',
  '1h': 'Rata-rata 1 jam',
};

const field = 'h-9 border border-line bg-panel px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent';

export function ExportView() {
  const range = useRangeWindow('24h');
  const [res, setRes] = useState<Downsample>('auto');
  const { win } = range;
  const resolved = win ? effectiveResolution(res, win.from, win.to) : null;
  const rows = win ? estimateRows(win.from, win.to, res) : 0;
  const tooMany = resolved !== null && resolved !== 'raw' && rows > MAX_RANGE_ROWS;

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      <Panel title="Ekspor data ke CSV" id="export" className="lg:col-span-8" bodyClassName="flex flex-col gap-4 p-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-semibold">Rentang waktu</legend>
          <RangePicker range={range} label="Rentang waktu ekspor" />
        </fieldset>

        <label className="flex max-w-sm flex-col gap-1 text-sm font-semibold">
          Resolusi CSV pembacaan
          <select className={field} value={res} onChange={(e) => setRes(e.target.value as Downsample)}>
            {DOWNSAMPLE_VALUES.map((v) => (
              <option key={v} value={v}>{RES_OPTION[v]}</option>
            ))}
          </select>
        </label>

        <div className="border border-line bg-panel-2 px-3 py-2 text-sm" aria-live="polite">
          {win === null ? (
            <span className="text-muted">{range.choice === 'custom' ? 'Isi rentang lalu tekan Terapkan.' : 'Menyiapkan rentang...'}</span>
          ) : (
            <div className="flex flex-col gap-1">
              <span>
                <span className="text-muted">Rentang: </span>
                <span className="num font-semibold">{formatWibFull(win.from)}</span>
                <span className="text-muted"> sampai </span>
                <span className="num font-semibold">{formatWibFull(win.to)}</span>
                <span className="text-muted"> WIB</span>
              </span>
              {resolved ? (
                <span className="text-muted">
                  CSV pembacaan: {resolutionLabel(resolved)}, perkiraan {fmtNum(rows, 0)} baris.
                </span>
              ) : null}
              {tooMany ? <span className="text-crit">Terlalu banyak baris (maksimum {fmtNum(MAX_RANGE_ROWS, 0)}). Pilih resolusi lebih kasar atau rentang lebih pendek.</span> : null}
            </div>
          )}
        </div>

        {win && !tooMany ? <ExportButtons from={win.from} to={win.to} resolution={res} size="lg" /> : null}
      </Panel>

      <Panel title="Keterangan" id="export-help" className="lg:col-span-4" bodyClassName="p-4 text-sm leading-relaxed text-muted">
        <ul className="flex list-disc flex-col gap-2 pl-4">
          <li>CSV pembacaan berisi suhu, kelembaban, data PZEM, status relay, MCB, dan kipas efektif. CSV kejadian berisi daftar kejadian pada rentang yang sama.</li>
          <li>Waktu di dalam file ada dalam WIB (kolom ts_wib) dan epoch detik (kolom ts). Nilai kosong berarti sensor gagal dibaca.</li>
          <li>Rentang paling panjang 90 hari. Resolusi hanya berlaku untuk CSV pembacaan.</li>
          <li>Data diambil dari Google Spreadsheet melalui server dashboard. Bila Apps Script belum dikonfigurasi, isi CSV berasal dari data demo.</li>
        </ul>
      </Panel>
    </div>
  );
}

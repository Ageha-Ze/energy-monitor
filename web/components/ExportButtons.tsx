'use client';
import { useState } from 'react';
import type { Downsample } from 'energy-monitor-contract';
import { describeError, isApiEnvelope } from '@/lib/api';

type Kind = 'readings' | 'events';

function filenameFrom(header: string | null, fallback: string): string {
  const m = header?.match(/filename="([^"]+)"/);
  return m ? m[1] : fallback;
}

/** Downloads CSV through /api/export. Errors arrive as JSON and are shown inline. */
export function ExportButtons({
  from,
  to,
  resolution,
  size = 'sm',
  kinds = ['readings', 'events'],
}: {
  from: number;
  to: number;
  /** Readings only; omitted or auto lets Apps Script choose. */
  resolution?: Downsample;
  size?: 'sm' | 'lg';
  kinds?: readonly Kind[];
}) {
  const [busy, setBusy] = useState<Kind | null>(null);
  const [error, setError] = useState<string | null>(null);

  const download = async (kind: Kind) => {
    setBusy(kind);
    setError(null);
    try {
      const qs = new URLSearchParams({ kind, from: String(from), to: String(to) });
      if (kind === 'readings' && resolution && resolution !== 'auto') qs.set('resolution', resolution);
      const res = await fetch(`/api/export?${qs.toString()}`);
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || !type.startsWith('text/csv')) {
        const body: unknown = await res.json().catch(() => null);
        setError(isApiEnvelope(body) && !body.ok ? describeError(body.error.code) : describeError('NETWORK'));
        return;
      }
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = filenameFrom(res.headers.get('content-disposition'), `${kind}.csv`);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch {
      setError(describeError('NETWORK'));
    } finally {
      setBusy(null);
    }
  };

  const btn = `inline-flex items-center gap-2 r-btn border border-line bg-panel font-semibold hover:bg-panel-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
    size === 'lg' ? 'h-11 px-4 text-base' : 'h-8 px-3 text-sm'
  }`;
  const icon = (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 3v12m0 0 5-5m-5 5-5-5M4 19h16" />
    </svg>
  );
  const label: Record<Kind, string> = { readings: 'CSV pembacaan', events: 'CSV kejadian' };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {kinds.map((k) => (
        <button key={k} type="button" className={btn} disabled={busy !== null} onClick={() => download(k)}>
          {icon}
          {busy === k ? 'Menyiapkan...' : label[k]}
        </button>
      ))}
      {error ? (
        <span role="alert" className="text-sm text-crit">
          {error}
        </span>
      ) : null}
    </div>
  );
}

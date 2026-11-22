import type { Telemetry } from '@/lib/contract';
import { batteryTone, statusRows, type Tone } from '@/lib/diagram';
import { formatNumber, formatRuntime, formatSigned } from '@/lib/format';
import type { LinkInfo } from '@/lib/live';
import { SPARK_WINDOW_S, sparkWindow } from '@/lib/sparkline';
import { useFlash } from '@/hooks/useFlash';
import { useMemo, type ReactNode } from 'react';
import { Sparkline } from './Sparkline';
import { Cell, Skeleton, TONE_TEXT } from './ui';

const th = 'bg-head-cell px-2 py-1.5 text-left text-[11px] font-bold uppercase tracking-wider text-white';

/** `large` is the kiosk size: bigger text so the table reads from across a room. */
export function StatusTable({ t, link, large = false }: { t: Telemetry | null; link: LinkInfo; large?: boolean }) {
  const rows = statusRows(t, link);
  const head = large ? `${th} lg:text-sm` : th;
  return (
    <table className={`w-full border-separate border-spacing-y-1 ${large ? 'text-base lg:text-xl' : 'text-sm'}`}>
      <caption className="sr-only">Status ringkas sistem</caption>
      <thead>
        <tr>
          <th scope="col" className={head}>
            Parameter
          </th>
          <th scope="col" className={`${head} text-center`}>
            Status
          </th>
          <th scope="col" className={`${head} hidden sm:table-cell`}>
            Keterangan
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <th scope="row" className={`bg-panel-2 px-2 text-left font-semibold ${large ? 'py-2 lg:py-3' : 'py-1'}`}>
              {r.label}
            </th>
            <td className="px-1 text-center">
              {t === null && r.key !== 'link' ? (
                <span className="inline-flex w-full min-w-24 items-center justify-center py-1" aria-label="Memuat">
                  <Skeleton className="h-4 w-full" />
                </span>
              ) : (
                <Cell tone={r.tone} className={`w-full ${large ? 'py-2 text-sm! lg:py-3 lg:text-lg!' : ''}`}>
                  {r.value}
                </Cell>
              )}
            </td>
            <td className={`num hidden px-2 text-muted sm:table-cell ${large ? 'text-sm lg:text-base' : 'text-xs'}`}>{r.detail}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Num({ v, tone = 'ok', loading }: { v: string; tone?: Tone; loading: boolean }) {
  const flash = useFlash(loading ? null : v);
  if (loading) {
    return (
      <td className="px-2 py-1.5 text-right text-lg sm:text-xl" aria-label="Memuat">
        <Skeleton className="w-16" />
      </td>
    );
  }
  return (
    <td key={flash} className={`num px-2 py-1.5 text-right text-lg font-bold sm:text-xl ${TONE_TEXT[tone]} ${flash > 0 ? 'flash' : ''}`}>
      {v}
    </td>
  );
}

/** Small reading in the table footer, with the same loading and highlight behaviour as Num. */
function FootNum({ v, unit, className, loading }: { v: string; unit?: string; className: string; loading: boolean }) {
  const flash = useFlash(loading ? null : v);
  if (loading) {
    return (
      <div className="text-lg" aria-label="Memuat">
        <Skeleton className="w-20" />
      </div>
    );
  }
  return (
    <div key={flash} className={`num text-lg font-bold ${className} ${flash > 0 ? 'flash' : ''}`}>
      {v}
      {unit ? ` ${unit}` : ''}
    </div>
  );
}

/** Row header with the label and, below it, a small power trend (hidden on very narrow screens). */
function RowHead({ label, children }: { label: string; children: ReactNode }) {
  return (
    <th scope="row" className="px-2 py-1.5 text-left align-middle font-semibold">
      <div>{label}</div>
      <div className="mt-0.5 max-[359px]:hidden">{children}</div>
    </th>
  );
}

/** Big-number readings table, readable from a distance. `history` is the live telemetry buffer for the trends. */
export function MeasureTable({ t, history = [] }: { t: Telemetry | null; history?: readonly Telemetry[] }) {
  const has = t !== null;
  const uTone: Tone = !has ? 'idle' : t.alarms.utility_down ? 'crit' : 'ok';
  const bTone = batteryTone(t);
  const trend = useMemo(
    () => ({
      utility: sparkWindow(history, (s) => s.utility.p, SPARK_WINDOW_S),
      battery: sparkWindow(history, (s) => s.battery.p, SPARK_WINDOW_S),
      load: sparkWindow(history, (s) => s.load_p, SPARK_WINDOW_S),
      soc: sparkWindow(history, (s) => s.soc_pct, SPARK_WINDOW_S),
    }),
    [history],
  );
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Pengukuran utility, baterai, dan beban, dengan garis tren 5 menit terakhir</caption>
      <thead>
        <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted">
          <th scope="col" className="px-2 py-1 text-left font-bold">
            Titik ukur
          </th>
          <th scope="col" className="px-2 py-1 text-right font-bold">
            V
          </th>
          <th scope="col" className="px-2 py-1 text-right font-bold">
            A
          </th>
          <th scope="col" className="px-2 py-1 text-right font-bold">
            W
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        <tr>
          <RowHead label="Utility">
            <Sparkline points={trend.utility} label="Tren daya utility" unit="W" minSpan={0.5} className="text-util" />
          </RowHead>
          <Num v={formatNumber(t?.utility.v, 2)} tone={uTone} loading={!has} />
          <Num v={formatNumber(t?.utility.i, 2)} tone={uTone} loading={!has} />
          <Num v={formatNumber(t?.utility.p, 1)} tone={uTone} loading={!has} />
        </tr>
        <tr>
          <RowHead label="Baterai">
            <Sparkline points={trend.battery} label="Tren daya baterai" unit="W" minSpan={0.5} className="text-batt" />
          </RowHead>
          <Num v={formatNumber(t?.battery.v, 2)} tone={bTone} loading={!has} />
          <Num v={formatSigned(t?.battery.i, 2)} tone={bTone} loading={!has} />
          <Num v={formatSigned(t?.battery.p, 1)} tone={bTone} loading={!has} />
        </tr>
        <tr>
          <RowHead label="Beban">
            <Sparkline points={trend.load} label="Tren daya beban" unit="W" minSpan={0.5} className="text-load" />
          </RowHead>
          <td className="px-2 text-right text-muted">-</td>
          <td className="px-2 text-right text-muted">-</td>
          <Num v={formatNumber(t?.load_p, 1)} tone={has ? 'ok' : 'idle'} loading={!has} />
        </tr>
      </tbody>
      <tfoot>
        <tr className="border-t border-line">
          <td colSpan={4} className="px-2 pt-2">
            <div className="grid grid-cols-3 gap-2 text-xs text-muted">
              <div>
                SOC
                <FootNum v={formatNumber(t?.soc_pct, 1)} unit="%" className={TONE_TEXT[bTone]} loading={!has} />
                <div className="mt-0.5 max-[359px]:hidden">
                  <Sparkline points={trend.soc} label="Tren SOC" unit="%" minSpan={2} className="text-batt" />
                </div>
              </div>
              <div>
                Energi tersisa
                <FootNum v={formatNumber(t?.energy_wh_remaining, 1)} unit="Wh" className={TONE_TEXT[bTone]} loading={!has} />
              </div>
              <div>
                Estimasi backup
                <FootNum v={has ? formatRuntime(t.runtime_min_est) : '-'} className="text-ink" loading={!has} />
              </div>
            </div>
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

import type { Telemetry } from '@/lib/contract';
import { batteryTone, statusRows, type Tone } from '@/lib/diagram';
import { formatNumber, formatRuntime, formatSigned } from '@/lib/format';
import type { LinkInfo } from '@/lib/live';
import { useFlash } from '@/hooks/useFlash';
import { Cell, Skeleton, TONE_TEXT } from './ui';

const th = 'bg-head-cell px-2 py-1.5 text-left text-[11px] font-bold uppercase tracking-wider text-white';

export function StatusTable({ t, link }: { t: Telemetry | null; link: LinkInfo }) {
  const rows = statusRows(t, link);
  return (
    <table className="w-full border-separate border-spacing-y-1 text-sm">
      <caption className="sr-only">Status ringkas sistem</caption>
      <thead>
        <tr>
          <th scope="col" className={th}>
            Parameter
          </th>
          <th scope="col" className={`${th} text-center`}>
            Status
          </th>
          <th scope="col" className={`${th} hidden sm:table-cell`}>
            Keterangan
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <th scope="row" className="bg-panel-2 px-2 py-1 text-left font-semibold">
              {r.label}
            </th>
            <td className="px-1 text-center">
              {t === null && r.key !== 'link' ? (
                <span className="inline-flex w-full min-w-24 items-center justify-center py-1" aria-label="Memuat">
                  <Skeleton className="h-4 w-full" />
                </span>
              ) : (
                <Cell tone={r.tone} className="w-full">
                  {r.value}
                </Cell>
              )}
            </td>
            <td className="num hidden px-2 text-xs text-muted sm:table-cell">{r.detail}</td>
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

/** Big-number readings table, readable from a distance. */
export function MeasureTable({ t }: { t: Telemetry | null }) {
  const has = t !== null;
  const uTone: Tone = !has ? 'idle' : t.alarms.utility_down ? 'crit' : 'ok';
  const bTone = batteryTone(t);
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Pengukuran utility, baterai, dan beban</caption>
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
          <th scope="row" className="px-2 text-left font-semibold">
            Utility
          </th>
          <Num v={formatNumber(t?.utility.v, 2)} tone={uTone} loading={!has} />
          <Num v={formatNumber(t?.utility.i, 2)} tone={uTone} loading={!has} />
          <Num v={formatNumber(t?.utility.p, 1)} tone={uTone} loading={!has} />
        </tr>
        <tr>
          <th scope="row" className="px-2 text-left font-semibold">
            Baterai
          </th>
          <Num v={formatNumber(t?.battery.v, 2)} tone={bTone} loading={!has} />
          <Num v={formatSigned(t?.battery.i, 2)} tone={bTone} loading={!has} />
          <Num v={formatSigned(t?.battery.p, 1)} tone={bTone} loading={!has} />
        </tr>
        <tr>
          <th scope="row" className="px-2 text-left font-semibold">
            Beban
          </th>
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

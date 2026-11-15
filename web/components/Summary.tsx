import type { Telemetry } from '@/lib/contract';
import { formatNumber, formatRuntime, formatSigned } from '@/lib/format';
import { SOURCE_LABEL } from '@/lib/labels';
import { batteryFlow } from '@/lib/live';
import { Panel, Readout, Tag } from './ui';

const LOW_SOC_PCT = 60;
const DOD_FLOOR_PCT = 50;

function Tile({
  label,
  accent,
  children,
  foot,
}: {
  label: string;
  accent: string;
  children: React.ReactNode;
  foot?: React.ReactNode;
}) {
  return (
    <div className={`relative flex flex-col gap-3 overflow-hidden rounded-lg border border-line bg-panel p-4 shadow-sm`}>
      <span className={`absolute inset-y-0 left-0 w-1.5 ${accent}`} aria-hidden="true" />
      <div className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted">{label}</div>
      <div className="min-h-14">{children}</div>
      {foot ? <div className="text-sm text-muted">{foot}</div> : null}
    </div>
  );
}

export function SummaryTiles({ t, stale }: { t: Telemetry | null; stale: boolean }) {
  const dim = stale ? 'opacity-60' : '';
  const onBattery = t?.active_source === 'battery';
  const soc = t?.soc_pct ?? null;
  const socTone = soc === null ? 'text-ink' : soc <= LOW_SOC_PCT ? 'text-warn' : 'text-ok';
  return (
    <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 ${dim}`}>
      <Tile
        label="Sumber aktif"
        accent={t === null ? 'bg-idle' : onBattery ? 'bg-batt' : 'bg-util'}
        foot={t === null ? 'Menunggu data' : onBattery ? 'ATS di relay CH2, beban dari baterai' : 'ATS di relay CH1, beban dari adaptor'}
      >
        <div className={`text-4xl font-bold uppercase leading-none tracking-tight sm:text-5xl ${t === null ? 'text-muted' : onBattery ? 'text-batt' : 'text-util'}`}>
          {t === null ? '-' : onBattery ? 'Baterai' : 'PLN'}
        </div>
      </Tile>

      <Tile
        label="Daya beban"
        accent="bg-load"
        foot={t === null ? 'Bus beban DC 12 V' : `Tingkat beban ${t.load_level} (${t.load_level === 1 ? 'sekitar 12 W' : 'sekitar 24 W'})`}
      >
        <Readout value={formatNumber(t?.load_p, 1)} unit="W" size="xl" />
      </Tile>

      <Tile
        label="SOC baterai"
        accent={soc !== null && soc <= LOW_SOC_PCT ? 'bg-warn' : 'bg-ok'}
        foot={t === null ? 'Kapasitas 12 V 7 Ah' : `Energi pakai tersisa ${formatNumber(t.energy_wh_remaining, 1)} Wh`}
      >
        <div className="flex flex-col gap-3">
          <Readout value={formatNumber(soc, 1)} unit="%" size="xl" tone={socTone} />
          <div
            className="relative h-3 rounded-sm bg-panel-2 ring-1 ring-line"
            role="meter"
            aria-label="SOC baterai"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={soc ?? undefined}
          >
            <div
              className={`h-full rounded-sm transition-[width] duration-700 ${soc !== null && soc <= LOW_SOC_PCT ? 'bg-warn' : 'bg-ok'}`}
              style={{ width: `${Math.max(0, Math.min(100, soc ?? 0))}%` }}
            />
            <span className="absolute inset-y-[-3px] w-0.5 bg-crit" style={{ left: `${DOD_FLOOR_PCT}%` }} title="Batas DoD 50 %" />
            <span className="absolute inset-y-[-3px] w-0.5 bg-warn" style={{ left: `${LOW_SOC_PCT}%` }} title="Batas lemah 60 %" />
          </div>
        </div>
      </Tile>

      <Tile
        label="Estimasi backup"
        accent="bg-batt"
        foot={t === null ? 'Sampai batas DoD 50 %' : onBattery ? 'Pada beban saat ini' : 'Bila PLN padam sekarang'}
      >
        <div className="num text-4xl font-semibold leading-none sm:text-5xl">{t === null ? '-' : formatRuntime(t.runtime_min_est)}</div>
      </Tile>
    </div>
  );
}

function Metric({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-md bg-panel-2 px-3 py-2.5 ring-1 ring-line">
      <span className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</span>
      <Readout value={value} unit={unit} size="md" />
    </div>
  );
}

export function SourcePanels({ t, stale }: { t: Telemetry | null; stale: boolean }) {
  const dim = stale ? 'opacity-60' : '';
  const flow = t ? batteryFlow(t.battery.i) : 'idle';
  const utilityUp = t ? !t.alarms.utility_down : null;
  return (
    <div className={`grid grid-cols-1 gap-4 ${dim}`}>
      <Panel
        title="Utility (adaptor 12 V)"
        right={
          utilityUp === null ? null : utilityUp ? (
            <Tag tone="border-ok/60 text-ok">Tersedia</Tag>
          ) : (
            <Tag tone="border-crit/60 text-crit">Padam</Tag>
          )
        }
      >
        <div className="grid grid-cols-3 gap-2">
          <Metric label="Tegangan" value={formatNumber(t?.utility.v, 2)} unit="V" />
          <Metric label="Arus" value={formatNumber(t?.utility.i, 2)} unit="A" />
          <Metric label="Daya" value={formatNumber(t?.utility.p, 1)} unit="W" />
        </div>
      </Panel>
      <Panel
        title="Baterai VRLA 12 V 7 Ah"
        right={
          t === null ? null : flow === 'charging' ? (
            <Tag tone="border-ok/60 text-ok">Mengisi</Tag>
          ) : flow === 'discharging' ? (
            <Tag tone="border-batt/60 text-batt">Mengosongkan</Tag>
          ) : (
            <Tag tone="border-line text-muted">Diam</Tag>
          )
        }
      >
        <div className="grid grid-cols-3 gap-2">
          <Metric label="Tegangan" value={formatNumber(t?.battery.v, 2)} unit="V" />
          <Metric label="Arus" value={formatSigned(t?.battery.i, 2)} unit="A" />
          <Metric label="Daya" value={formatSigned(t?.battery.p, 1)} unit="W" />
        </div>
        <p className="mt-2 text-xs text-muted">Arus positif berarti mengisi, negatif berarti mengosongkan.</p>
      </Panel>
      {t ? (
        <p className="sr-only">Sumber aktif {SOURCE_LABEL[t.active_source]}</p>
      ) : null}
    </div>
  );
}

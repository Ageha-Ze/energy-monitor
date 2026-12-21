'use client';
// Physical panel overview: four compartments from the left. Rooms 1 to 3 hold a sensor and a fan, room 4 holds relays and the MCB.
import { FAN_OFF_C, FAN_ON_C, type Reading } from '@/lib/contract';
import { useFlash } from '@/hooks/useFlash';
import { formatNumber } from '@/lib/format';
import { DropGlyph, FanGlyph, McbGlyph, RelayGlyph, ThermoGlyph } from './icons';
import { Cell } from './ui';

/** Effective fan state for room n (1..3): the contract fan field is already relay AND MCB. */
export function fanView(r: Reading, n: 1 | 2 | 3) {
  const cmd = r[`k${n}` as 'k1'] === 1;
  const on = r[`fan${n}` as 'fan1'] === 1;
  return { cmd, on, blocked: cmd && !on };
}

function Value({ text, className }: { text: string; className: string }) {
  const flash = useFlash(text);
  return (
    <span key={flash} className={`num ${flash > 0 ? 'flash' : ''} ${className}`}>
      {text}
    </span>
  );
}

function RoomCard({ n, r, hot, stale }: { n: 1 | 2 | 3; r: Reading | null; hot: boolean; stale: boolean }) {
  const temp = r ? r[`t${n}` as 't1'] : null;
  const hum = r ? r[`h${n}` as 'h1'] : null;
  const fan = r ? fanView(r, n) : null;
  const tone = fan?.blocked ? 'room-crit' : hot ? 'room-hot' : '';
  return (
    <section aria-labelledby={`room-${n}`} className={`flex min-w-0 flex-col gap-3 bg-panel p-3 sm:p-4 ${tone}`}>
      <header className="flex items-center justify-between gap-2">
        <h3 id={`room-${n}`} className="text-sm font-bold uppercase tracking-[0.14em] text-muted sm:text-base">
          Ruang {n}
        </h3>
        {hot ? (
          <span className="inline-flex items-center gap-1 bg-cell-warn px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white sm:text-sm">
            <ThermoGlyph className="h-4 w-4" /> Panas
          </span>
        ) : null}
      </header>

      <div className={stale ? 'opacity-60' : ''}>
        <div className="flex items-baseline gap-1">
          <ThermoGlyph className={`h-7 w-7 self-center ${hot ? 'text-warn' : 'text-muted'}`} />
          <Value text={temp === null ? '-' : formatNumber(temp, 1)} className={`text-5xl font-bold leading-none sm:text-6xl ${hot ? 'text-warn' : ''}`} />
          <span className="text-xl font-semibold text-muted sm:text-2xl">°C</span>
        </div>
        <div className="mt-2 flex items-baseline gap-1.5 text-muted">
          <DropGlyph className="h-5 w-5 self-center" />
          <Value text={hum === null ? '-' : formatNumber(hum, 1)} className="text-2xl font-semibold text-ink sm:text-3xl" />
          <span className="text-base sm:text-lg">% RH</span>
        </div>
        {temp === null || hum === null ? <p className="mt-1 text-xs text-muted">Sensor tidak terbaca</p> : null}
      </div>

      <div className="mt-auto flex items-center gap-3 border-t border-line pt-3">
        <FanGlyph className={`h-16 w-16 shrink-0 sm:h-20 sm:w-20 ${fan?.on ? 'text-energy' : fan?.blocked ? 'text-crit' : 'text-idle'}`} spinning={fan?.on === true && !stale} />
        <div className="min-w-0 leading-tight">
          <div className="text-xs font-semibold uppercase tracking-wider text-muted">Kipas {n}</div>
          {fan === null ? (
            <div className="text-xl font-bold text-muted">-</div>
          ) : fan.on ? (
            <div className="text-xl font-bold text-energy sm:text-2xl">Menyala</div>
          ) : (
            <div className={`text-xl font-bold sm:text-2xl ${fan.blocked ? 'text-crit' : 'text-muted'}`}>Mati</div>
          )}
          {fan?.blocked ? <div className="mt-0.5 text-sm font-semibold text-crit">Diperintah menyala, MCB trip</div> : null}
          {fan !== null && !fan.cmd ? <div className="mt-0.5 text-xs text-muted">Relay K{n} mati</div> : null}
          {fan?.on ? <div className="mt-0.5 text-xs text-muted">Relay K{n} aktif, MCB terhubung</div> : null}
        </div>
      </div>
    </section>
  );
}

function RelayRow({ n, cmd }: { n: 1 | 2 | 3; cmd: boolean | null }) {
  return (
    <li className="flex items-center justify-between gap-2 border border-line bg-panel-2 px-2 py-1.5">
      <span className="inline-flex items-center gap-2 text-base font-bold sm:text-lg">
        <RelayGlyph className="h-6 w-6 text-muted" /> K{n}
      </span>
      {cmd === null ? <Cell tone="idle">-</Cell> : <Cell tone={cmd ? 'ok' : 'idle'}>{cmd ? 'Aktif' : 'Mati'}</Cell>}
    </li>
  );
}

function Room4Card({ r, stale }: { r: Reading | null; stale: boolean }) {
  const mcbOk = r ? r.mcb === 1 : null;
  return (
    <section aria-labelledby="room-4" className={`flex min-w-0 flex-col gap-3 bg-panel p-3 sm:p-4 ${mcbOk === false ? 'room-crit' : ''}`}>
      <header className="flex items-center justify-between gap-2">
        <h3 id="room-4" className="text-sm font-bold uppercase tracking-[0.14em] text-muted sm:text-base">
          Ruang 4
        </h3>
        <span className="text-xs text-muted">Relay dan MCB</span>
      </header>
      <div className={stale ? 'opacity-60' : ''}>
        <div className="text-xs font-semibold uppercase tracking-wider text-muted">Perintah relay kipas</div>
        <ul className="mt-1 flex flex-col gap-1.5">
          <RelayRow n={1} cmd={r ? r.k1 === 1 : null} />
          <RelayRow n={2} cmd={r ? r.k2 === 1 : null} />
          <RelayRow n={3} cmd={r ? r.k3 === 1 : null} />
        </ul>
      </div>
      <div className="mt-auto flex items-center gap-3 border-t border-line pt-3">
        <McbGlyph className={`h-16 w-14 shrink-0 sm:h-20 sm:w-16 ${mcbOk === null ? 'text-idle' : mcbOk ? 'text-ok' : 'text-crit'}`} closed={mcbOk !== false} />
        <div className="min-w-0 leading-tight">
          <div className="text-xs font-semibold uppercase tracking-wider text-muted">MCB jalur kipas</div>
          <div className={`text-xl font-bold sm:text-2xl ${mcbOk === null ? 'text-muted' : mcbOk ? 'text-ok' : 'text-crit'}`}>
            {mcbOk === null ? '-' : mcbOk ? 'Terhubung' : 'Trip'}
          </div>
          {mcbOk === false ? <div className="mt-0.5 text-sm font-semibold text-crit">Kipas tidak berputar</div> : null}
        </div>
      </div>
    </section>
  );
}

export function PanelCabinet({ r, hot, stale, frozen }: { r: Reading | null; hot: readonly boolean[]; stale: boolean; frozen: boolean }) {
  return (
    <div className={`border-2 border-line bg-line ${frozen ? 'frozen-mark' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 bg-head-cell px-3 py-1.5 text-white">
        <h2 className="text-xs font-bold uppercase tracking-[0.14em] sm:text-sm">Panel simulasi datacenter</h2>
        <span className="text-xs font-semibold text-white">
          Kipas relay aktif di {FAN_ON_C} °C, mati di {FAN_OFF_C} °C
        </span>
      </div>
      <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2 xl:grid-cols-4">
        <RoomCard n={1} r={r} hot={hot[0] === true} stale={stale} />
        <RoomCard n={2} r={r} hot={hot[1] === true} stale={stale} />
        <RoomCard n={3} r={r} hot={hot[2] === true} stale={stale} />
        <Room4Card r={r} stale={stale} />
      </div>
    </div>
  );
}

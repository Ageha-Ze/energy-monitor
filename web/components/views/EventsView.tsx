'use client';
import { useMemo, useState } from 'react';
import { MAX_EVENT_LIMIT } from 'energy-monitor-contract/core';
import type { EventSeverity, EventType, EventsData } from 'energy-monitor-contract';
import { useRangeWindow } from '@/hooks/useRangeWindow';
import { useRemote } from '@/hooks/useRemote';
import {
  ALL_EVENT_TYPES, EVENT_TYPE_LABEL, NO_FILTER, SEVERITIES, SEVERITY_LABEL, filterEvents, type EventFilter,
} from '@/lib/event-labels';
import { formatWibFull } from '@/lib/history-format';
import { EventLog } from '../EventLog';
import { RangePicker, SourceNote } from '../RangePicker';
import { Panel } from '../ui';

const field = 'h-9 border border-line bg-panel px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent';

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      <select className={field} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </label>
  );
}

export function EventsView() {
  const range = useRangeWindow('24h');
  const { win } = range;
  const [filter, setFilter] = useState<EventFilter>(NO_FILTER);
  const url = win ? `/api/events?from=${win.from}&to=${win.to}&limit=${MAX_EVENT_LIMIT}` : null;
  const remote = useRemote<EventsData>(url, range.refreshMs);
  const data = remote.dataKey === url ? remote.data : null;
  const shown = useMemo(() => (data ? filterEvents(data.events, filter) : []), [data, filter]);
  const truncated = data !== null && data.events.length >= MAX_EVENT_LIMIT;

  return (
    <Panel title="Daftar kejadian" id="events" bodyClassName="flex flex-col gap-3 p-3">
      <RangePicker range={range} />
      <div className="flex flex-wrap items-end gap-3">
        <Select label="Tipe kejadian" value={filter.type} onChange={(v) => setFilter({ ...filter, type: v as EventType | 'all' })}>
          <option value="all">Semua tipe</option>
          {ALL_EVENT_TYPES.map((t) => (
            <option key={t} value={t}>{EVENT_TYPE_LABEL[t]}</option>
          ))}
        </Select>
        <Select label="Ruang" value={String(filter.room)} onChange={(v) => setFilter({ ...filter, room: (v === 'all' || v === 'panel' ? v : Number(v)) as EventFilter['room'] })}>
          <option value="all">Semua ruang</option>
          <option value="1">Ruang 1</option>
          <option value="2">Ruang 2</option>
          <option value="3">Ruang 3</option>
          <option value="panel">Panel (tanpa ruang)</option>
        </Select>
        <Select label="Tingkat" value={filter.severity} onChange={(v) => setFilter({ ...filter, severity: v as EventSeverity | 'all' })}>
          <option value="all">Semua tingkat</option>
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>{SEVERITY_LABEL[s]}</option>
          ))}
        </Select>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-live="polite">
        {win ? <span>{formatWibFull(win.from)} sampai {formatWibFull(win.to)} WIB</span> : null}
        {data ? <span>{shown.length} dari {data.events.length} kejadian ditampilkan</span> : null}
        {remote.loading ? <span>Memuat kejadian...</span> : null}
        {remote.error ? <span className="text-crit">{remote.error}</span> : null}
        {truncated ? <span className="text-warn">Hanya {MAX_EVENT_LIMIT} kejadian terbaru yang dimuat. Persempit rentang untuk melihat yang lebih lama.</span> : null}
        <SourceNote source={remote.source} />
      </div>
      {data ? <EventLog events={shown} /> : <div className="h-40" />}
    </Panel>
  );
}

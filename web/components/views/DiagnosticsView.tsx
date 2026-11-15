'use client';
import { Diagnostics } from '../Diagnostics';
import { useLive } from '../LiveProvider';
import { StatusTable } from '../StatusTables';
import { Panel } from '../ui';

export function DiagnosticsView() {
  const { current, live, cfg, storeSource, link } = useLive();
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      <Panel title="Diagnostik koneksi" id="diag" className="lg:col-span-7">
        <Diagnostics t={current} status={live.status} stats={live.stats} mqttUrl={cfg.mqttUrl} demo={cfg.demo} historySource={storeSource} />
      </Panel>
      <Panel title="Status sistem" id="diag-status" className="lg:col-span-5" bodyClassName="p-2">
        <StatusTable t={current} link={link} />
      </Panel>
    </div>
  );
}

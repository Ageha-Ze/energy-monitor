// Persistent job queue. Each job is one doPost body (readings + events).
// Saved atomically (write temp file, fsync, rename) after every change, so it survives restarts.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const FILE_VERSION = 1;

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function writeFileAtomicSync(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  // On Windows rename can fail briefly with EPERM/EBUSY (antivirus, indexer). Retry a few times.
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (attempt >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        try { fs.unlinkSync(tmp); } catch {}
        throw e;
      }
      sleepSync(20 * (attempt + 1));
    }
  }
}

export function createQueue({ file, maxItems = 50000, now = Date.now, log } = {}) {
  let jobs = [];

  const itemCount = (job) => job.readings.length + job.events.length;

  function save() {
    if (!file) return;
    writeFileAtomicSync(file, JSON.stringify({ version: FILE_VERSION, saved_at: now(), jobs }));
  }

  function totalItems() {
    let n = 0;
    for (const j of jobs) n += itemCount(j);
    return n;
  }

  // Over the limit: drop oldest readings first, events only when no readings are left.
  function enforceLimit() {
    let total = totalItems();
    let droppedReadings = 0;
    let droppedEvents = 0;
    while (total > maxItems) {
      const withReadings = jobs.find((j) => j.readings.length > 0);
      const target = withReadings ?? jobs.find((j) => j.events.length > 0);
      if (!target) break;
      const arr = withReadings ? target.readings : target.events;
      const n = Math.min(arr.length, total - maxItems);
      arr.splice(0, n);
      if (withReadings) droppedReadings += n;
      else droppedEvents += n;
      total -= n;
      if (itemCount(target) === 0) jobs = jobs.filter((j) => j !== target);
    }
    if (droppedReadings || droppedEvents) {
      log?.warn('queue full, dropped oldest items', { droppedReadings, droppedEvents, maxItems });
    }
    return { droppedReadings, droppedEvents };
  }

  function makeJob(readings, events, extra = {}) {
    return { id: randomUUID(), created_at: now(), attempts: 0, readings, events, ...extra };
  }

  return {
    /** Loads jobs from disk. A corrupt file is moved aside instead of crashing the bridge. */
    load() {
      if (!file || !fs.existsSync(file)) return 0;
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!parsed || !Array.isArray(parsed.jobs)) throw new Error('missing jobs array');
        jobs = parsed.jobs.filter(
          (j) => j && typeof j.id === 'string' && Array.isArray(j.readings) && Array.isArray(j.events),
        );
      } catch (e) {
        const aside = `${file}.corrupt-${now()}`;
        try { fs.renameSync(file, aside); } catch {}
        log?.error('queue file unreadable, moved aside and starting empty', { file: aside, error: e.message });
        jobs = [];
      }
      return jobs.length;
    },
    push(readings, events) {
      if (readings.length === 0 && events.length === 0) return null;
      const job = makeJob(readings, events);
      jobs.push(job);
      enforceLimit();
      save();
      return job;
    },
    /** Next job to send: event jobs first (they are small and time sensitive), then oldest. */
    next() {
      return jobs.find((j) => j.events.length > 0) ?? jobs[0] ?? null;
    },
    remove(id) {
      const before = jobs.length;
      jobs = jobs.filter((j) => j.id !== id);
      if (jobs.length !== before) save();
    },
    markAttempt(id, error) {
      const job = jobs.find((j) => j.id === id);
      if (!job) return;
      job.attempts += 1;
      job.last_error = error;
      save();
    },
    /**
     * Splits a job in two (for PAYLOAD_TOO_LARGE). Returns false when it holds a single item.
     */
    split(id) {
      const idx = jobs.findIndex((j) => j.id === id);
      if (idx < 0) return false;
      const job = jobs[idx];
      let parts;
      if (job.readings.length && job.events.length) {
        parts = [makeJob(job.readings, []), makeJob([], job.events)];
      } else {
        const arr = job.readings.length ? job.readings : job.events;
        if (arr.length <= 1) return false;
        const mid = Math.ceil(arr.length / 2);
        const isReadings = job.readings.length > 0;
        parts = [arr.slice(0, mid), arr.slice(mid)].map((a) => (isReadings ? makeJob(a, []) : makeJob([], a)));
      }
      jobs.splice(idx, 1, ...parts);
      save();
      return true;
    },
    save,
    get jobs() {
      return jobs;
    },
    get length() {
      return jobs.length;
    },
    get items() {
      return totalItems();
    },
  };
}

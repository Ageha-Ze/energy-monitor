// Collects telemetry and hands it over as one batch per interval (or earlier when full).
export function createBatcher({ maxReadings = 500, onBatch }) {
  let buffer = [];
  let timer = null;

  function flush() {
    if (buffer.length === 0) return 0;
    const batch = buffer;
    buffer = [];
    onBatch(batch);
    return batch.length;
  }

  return {
    add(reading) {
      buffer.push(reading);
      if (buffer.length >= maxReadings) flush();
    },
    flush,
    start(intervalMs) {
      if (timer) return;
      timer = setInterval(flush, intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    get pending() {
      return buffer.length;
    },
  };
}

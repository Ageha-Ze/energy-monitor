// Offline buffer like the firmware ring buffer: about 2 minutes of telemetry and 20 events.
// Oldest entries are dropped when full; events are sent first on reconnect.
export function createOutbox({ maxTelemetry = 60, maxEvents = 20, maxAgeS = 900 } = {}) {
  const telemetry = [];
  const events = [];
  let dropped = 0;

  return {
    push(msg) {
      const list = msg.kind === 'event' ? events : telemetry;
      const max = msg.kind === 'event' ? maxEvents : maxTelemetry;
      list.push(msg);
      while (list.length > max) {
        list.shift();
        dropped += 1;
      }
    },
    /** Removes and returns everything to send, events first, skipping entries older than maxAgeS. */
    drain(nowS) {
      const all = [...events.splice(0), ...telemetry.splice(0)];
      const fresh = all.filter((m) => m.ts === undefined || m.ts >= nowS - maxAgeS);
      dropped += all.length - fresh.length;
      return fresh;
    },
    get size() {
      return telemetry.length + events.length;
    },
    get dropped() {
      return dropped;
    },
  };
}

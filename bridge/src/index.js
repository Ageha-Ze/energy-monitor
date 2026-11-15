// Entry point: node src/index.js (configuration from env only).
import { loadConfig, describeConfig } from './config.js';
import { createLogger } from './logger.js';
import { createBridge } from './bridge.js';

let cfg;
try {
  cfg = loadConfig();
} catch (e) {
  console.error(e.message);
  console.error('See bridge/.env.example');
  process.exit(2);
}

const log = createLogger({ level: cfg.logLevel, format: cfg.logFormat, name: 'bridge' });
const bridge = createBridge(cfg, { log });
log.info('starting', describeConfig(cfg));

let stopping = false;
async function shutdown(signal, code = 0) {
  if (stopping) return;
  stopping = true;
  log.info('shutting down', { signal });
  const force = setTimeout(() => {
    log.error('shutdown timeout, saving queue and exiting');
    try {
      bridge.queue.save();
    } catch {}
    process.exit(1);
  }, cfg.httpTimeoutMs + 5000);
  try {
    await bridge.stop();
  } catch (e) {
    log.error('error during shutdown', { error: e.message });
    code = 1;
  }
  clearTimeout(force);
  process.exit(code);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (e) => {
  log.error('uncaught exception', { error: e.stack ?? e.message });
  shutdown('uncaughtException', 1);
});
process.on('unhandledRejection', (e) => {
  log.error('unhandled rejection', { error: e?.stack ?? String(e) });
});

await bridge.start();

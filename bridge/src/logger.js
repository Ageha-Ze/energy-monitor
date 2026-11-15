// Small leveled logger. Text by default, JSON lines with LOG_FORMAT=json.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export function createLogger({ level = 'info', format = 'text', name = 'bridge', sink } = {}) {
  const min = LEVELS[level] ?? LEVELS.info;
  const out = sink ?? ((lvl, line) => (lvl === 'error' || lvl === 'warn' ? console.error(line) : console.log(line)));

  function write(lvl, msg, fields) {
    if (LEVELS[lvl] < min) return;
    const time = new Date().toISOString();
    if (format === 'json') {
      out(lvl, JSON.stringify({ time, level: lvl, name, msg, ...fields }));
      return;
    }
    const extra = fields && Object.keys(fields).length
      ? ' ' + Object.entries(fields).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ')
      : '';
    out(lvl, `${time} ${lvl.toUpperCase().padEnd(5)} [${name}] ${msg}${extra}`);
  }

  return {
    debug: (m, f) => write('debug', m, f),
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f),
    child: (childName) => createLogger({ level, format, name: `${name}:${childName}`, sink: out }),
  };
}

/** Short, single-line, printable excerpt of an untrusted payload for logs. */
export function snippet(raw, max = 80) {
  const text = typeof raw === 'string' ? raw : Buffer.from(raw ?? []).toString('utf8');
  const clean = text.replace(/[\u0000-\u001f\u007f]/g, ' ');
  return clean.length > max ? `${clean.slice(0, max)}...` : clean;
}

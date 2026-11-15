// Pure formatting helpers. Indonesian locale: decimal comma, WIB time zone.

const TIME_ZONE = 'Asia/Jakarta';

/** Formats a number with fixed decimals in id-ID style. Returns a dash placeholder for invalid input. */
export function formatNumber(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-';
  // Avoid "-0,00" for tiny negative values.
  const rounded = Number(value.toFixed(decimals));
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return safe.toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: true,
  });
}

/** Formats a signed value with an explicit plus sign for positive numbers. */
export function formatSigned(value: number | null | undefined, decimals = 2): string {
  const text = formatNumber(value, decimals);
  if (text === '-' || value === null || value === undefined) return text;
  return Number(value.toFixed(decimals)) > 0 ? `+${text}` : text;
}

/** Runtime estimate in minutes to "3 j 12 mnt" style. null means no estimate. */
export function formatRuntime(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes < 0) {
    return 'Tidak tersedia';
  }
  const total = Math.round(minutes);
  if (total < 1) return '< 1 mnt';
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const mins = total % 60;
  if (days > 0) return `${days} hr ${hours} j`;
  if (hours > 0) return `${hours} j ${mins} mnt`;
  return `${mins} mnt`;
}

/** Age in seconds to a short human label. */
export function formatAge(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return 'belum ada data';
  const s = Math.max(0, Math.floor(seconds));
  if (s < 2) return 'baru saja';
  if (s < 60) return `${s} detik lalu`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} menit lalu`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} jam lalu`;
  return `${Math.floor(h / 24)} hari lalu`;
}

function parts(tsSeconds: number): Record<string, string> {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(tsSeconds * 1000))) out[p.type] = p.value;
  return out;
}

/** HH:MM:SS in WIB. */
export function formatClock(tsSeconds: number): string {
  const p = parts(tsSeconds);
  return `${p.hour}:${p.minute}:${p.second}`;
}

/** HH:MM in WIB, used on chart axes. */
export function formatClockShort(tsSeconds: number): string {
  const p = parts(tsSeconds);
  return `${p.hour}:${p.minute}`;
}

/** DD/MM HH:MM in WIB, used on multi-day chart axes. */
export function formatDayClock(tsSeconds: number): string {
  const p = parts(tsSeconds);
  return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
}

/** DD/MM/YYYY HH:MM:SS WIB. */
export function formatDateTime(tsSeconds: number): string {
  const p = parts(tsSeconds);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}:${p.second} WIB`;
}

/** Picks an axis formatter based on visible span. */
export function axisFormatterFor(spanSeconds: number): (ts: number) => string {
  if (spanSeconds <= 30 * 60) return formatClock;
  if (spanSeconds <= 36 * 3600) return formatClockShort;
  return formatDayClock;
}

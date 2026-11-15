// Export page range: preset windows or a custom WIB range from datetime-local inputs.
import { TS_MAX, TS_MIN } from './contract';
import { windowFor, type RangeKey } from './ranges';

const WIB_OFFSET_S = 7 * 3600; // WIB has no daylight saving time

/** Epoch seconds to the value format of <input type="datetime-local"> in WIB. */
export function toWibInput(tsS: number): string {
  return new Date((tsS + WIB_OFFSET_S) * 1000).toISOString().slice(0, 16);
}

/** Parses "YYYY-MM-DDTHH:MM" (optionally ":SS") as WIB. null when invalid. */
export function fromWibInput(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number);
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(ms);
  // Rejects overflow such as 2026-02-31.
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  return ms / 1000 - WIB_OFFSET_S;
}

export type ExportRangeInput =
  | { mode: 'preset'; preset: RangeKey; nowS: number }
  | { mode: 'custom'; from: string; to: string };

export type ExportRangeResult = { ok: true; from: number; to: number } | { ok: false; message: string };

export function resolveExportWindow(input: ExportRangeInput): ExportRangeResult {
  if (input.mode === 'preset') {
    const w = windowFor(input.preset, input.nowS);
    return { ok: true, from: w.from, to: w.to };
  }
  const from = fromWibInput(input.from);
  const to = fromWibInput(input.to);
  if (from === null || to === null) return { ok: false, message: 'Isi waktu mulai dan selesai dengan lengkap.' };
  if (from >= to) return { ok: false, message: 'Waktu mulai harus sebelum waktu selesai.' };
  if (from < TS_MIN || to > TS_MAX) return { ok: false, message: 'Rentang waktu di luar batas yang didukung.' };
  return { ok: true, from, to };
}

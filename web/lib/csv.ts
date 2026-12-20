// CSV helpers following the export_csv format in docs/data-contract.md: UTF-8, header first,
// comma separated, LF line ends, null as an empty cell. Real exports come from Apps Script unchanged;
// this builder serves demo mode, and filename helpers serve both.
import { EVENT_COLUMNS, READING_1M_COLUMNS, READING_COLUMNS, formatWib, sanitizeCell } from 'energy-monitor-contract/core';

export type CsvCell = string | number | boolean | null | undefined;

/** RFC 4180 cell: formula guard for text, quotes when needed, null as empty. */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') return String(value);
  const safe = String(sanitizeCell(value));
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Rows are objects keyed by column name; missing keys become empty cells. */
export function toCsv(columns: readonly string[], rows: ReadonlyArray<Record<string, CsvCell>>): string {
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(','));
  return lines.join('\n') + '\n';
}

export const readingsCsv = (rows: ReadonlyArray<object>) =>
  toCsv(READING_COLUMNS, rows as ReadonlyArray<Record<string, CsvCell>>);
export const readings1mCsv = (rows: ReadonlyArray<object>) =>
  toCsv(READING_1M_COLUMNS, rows as ReadonlyArray<Record<string, CsvCell>>);
export const eventsCsv = (rows: ReadonlyArray<object>) =>
  toCsv(EVENT_COLUMNS, rows as ReadonlyArray<Record<string, CsvCell>>);

/** YYYYMMDD of an epoch in WIB. */
export function wibDate(ts: number): string {
  return formatWib(ts).slice(0, 10).replace(/-/g, '');
}

/** readings_20261220_20261221.csv (dates in WIB), same pattern as the contract example. */
export function exportFilename(kind: 'readings' | 'events', from: number, to: number): string {
  return `${kind}_${wibDate(from)}_${wibDate(to)}.csv`;
}

/** Keeps only filename-safe characters for Content-Disposition. */
export function safeFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return cleaned.endsWith('.csv') ? cleaned : `${cleaned || 'export'}.csv`;
}

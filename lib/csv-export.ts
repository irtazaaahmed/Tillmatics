// Shared CSV encoding + the admin panel's per-tab Export registry.
//
// Why a registry: the Export button lives in the page banner (one control per job,
// beside the Period filter it belongs to), but the rows it must write only exist
// inside each screen's own filtered state. A screen publishes a provider for its
// tab id and the banner asks that tab when it is clicked — so what lands in the
// file is always the table the owner is looking at, Period filter included.
//
// Kept free of JSX and React so `toCsv` is provable by a Node check, the same
// rule that put formatMoney in lib/pos-store.ts.
import { downloadText } from '@/lib/staff-store';

export type CsvValue = string | number | boolean | null | undefined;

export type ExportPayload = {
  /** File name without extension; `.csv` is appended by the writer. */
  filename: string;
  headers: string[];
  rows: CsvValue[][];
};

/**
 * RFC-4180 encoding. A cell is quoted only when it would otherwise change shape —
 * it contains a comma, a quote, a line break, or starts with whitespace — and an
 * embedded quote doubles. `null` / `undefined` print as empty, never "null".
 */
export function toCsv(headers: string[], rows: CsvValue[][]): string {
  const cell = (v: CsvValue): string => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'string' ? v : String(v);
    return /[",\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers, ...rows].map((line) => line.map(cell).join(',')).join('\r\n');
}

/** Write the payload as a download. The BOM is what makes Excel open UTF-8 sanely. */
export function downloadCsv(filename: string, headers: string[], rows: CsvValue[][]): void {
  downloadText(`${filename}.csv`, `﻿${toCsv(headers, rows)}`);
}

type Provider = () => ExportPayload | null;

const providers = new Map<string, Provider>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * Publish (or replace) the export payload for a tab. Call it from a `useEffect`
 * whose deps are the same values the table renders, and use the returned
 * unregister as the effect's cleanup, so the banner never reads a stale set of
 * rows and a screen that unmounted never leaves a provider behind.
 */
export function registerExportProvider(tabId: string, provider: Provider): () => void {
  providers.set(tabId, provider);
  emit();
  return () => {
    if (providers.get(tabId) === provider) providers.delete(tabId);
    emit();
  };
}

/** Whether an Export for this tab would actually write something. The banner hides
 *  its button when this is false — a visible Export that does nothing silently is
 *  how the Audit Log button shipped, and it must not happen again by construction. */
export function hasExport(tabId: string): boolean {
  return providers.has(tabId);
}

/** React store source for `hasExport`, so the banner appears with the table. */
export function subscribeToExports(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** The payload currently published for a tab, or null when nothing registered. */
export function buildExport(tabId: string): ExportPayload | null {
  return providers.get(tabId)?.() ?? null;
}

/**
 * Build and download the active tab's export. Returns false when no provider is
 * registered, which the banner treats as "there was no button to click".
 */
export function runExport(tabId: string): boolean {
  const payload = buildExport(tabId);
  if (!payload) return false;
  downloadCsv(payload.filename, payload.headers, payload.rows);
  return true;
}

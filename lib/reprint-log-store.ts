/**
 * Reprint log — who put a finished ticket back on the paper, and when.
 *
 * In this domain a reprint is a control risk, not a convenience: a second copy
 * of a paid slip is how a kitchen double-serves a ticket or how a paper trail
 * gets manufactured after the fact. The audit trail records `logActivity`
 * events, but its entries carry free-text details only, coalesce repeats of
 * the same action inside 60s, and cap at 200 rows — a burst of reprints of one
 * invoice is exactly the shape it would flatten or evict. So this is a small
 * dedicated ledger: one row per reprint, written from the live print path
 * itself, never seeded, never edited afterwards.
 *
 * Rows carry the fields an order actually exposes — `orderNumber` and the
 * printed `BP-` invoice label (the same identity recall-screen bridges to
 * `pos:orders` with, never a raw `id`) — so every row resolves back to the
 * real ticket.
 *
 * The store validates at the boundary: a reprint with no invoice label or an
 * unknown kind is refused and writes nothing. A refusal must never leave a
 * half-row in an evidence log.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { getSession, actorName } from '@/lib/session-store';
import { invoiceLabel } from '@/lib/einvoice-store';

const KEY = 'rms:reprint-log';

/** Hard ceiling — newest rows win. Same shape as the audit trail's cap, big
 *  enough that a burst of reprints cannot evict its own start. */
const CAP = 5000;

/**
 * What was reprinted. Only kinds the live print path can actually produce:
 * the till's customer slip and the till's category-token stack. The KDS board
 * (components/foh/kitchen-screen.tsx `printKOT`) prints a third kind of ticket
 * and cannot be wired from here — see the screen's honesty note.
 */
export type ReprintKind = 'receipt' | 'token';

export const REPRINT_KIND_LABEL: Record<ReprintKind, string> = {
  receipt: 'Customer slip',
  token: 'Category tokens',
};

export interface ReprintEntry {
  id: string;
  /** Epoch ms of the reprint — the click, not the original sale. */
  ts: number;
  kind: ReprintKind;
  /** The order's own number, the way `pos:orders` keys it. */
  orderNumber: number;
  /** The printed invoice label ("BP-00049"), derived from `invoiceLabel`. */
  invoiceNo: string;
  orderType: 'dine-in' | 'takeaway' | 'delivery';
  tokenNumber: number | null;
  /** Sheets the click fired: one slip, or one ticket PER routed category. */
  tickets: number;
  /** The signed-in person. `actorName()` resolves through the live roster;
   *  'System' means nobody was signed in — pinning paper on an employee who
   *  wasn't there would be worse than an honest blank. */
  actor: string;
  actorId: string;
  /** Why, when the reprinter gave one. Nothing forces it yet, so it is null
   *  rather than an invented "customer asked for a copy". */
  reason: string | null;
}

export interface ReprintInput {
  kind: ReprintKind;
  orderNumber: number;
  orderType: ReprintEntry['orderType'];
  tokenNumber?: number | null;
  tickets?: number;
  reason?: string;
}

interface ReprintState {
  entries: ReprintEntry[];
}

const EMPTY: ReprintState = { entries: [] };

let state: ReprintState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function read(): ReprintState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<ReprintState>(window.localStorage.getItem(KEY), EMPTY);
    const entries = Array.isArray(stored?.entries) ? stored.entries : [];
    // A row that lost its identity on the way through storage is not a reprint
    // of anything; drop it rather than render an unresolvable line.
    return { entries: entries.filter((e) => typeof e?.invoiceNo === 'string' && e.invoiceNo && Number.isFinite(e.ts)) };
  } catch {
    return EMPTY;
  }
}

if (typeof window !== 'undefined') {
  state = read();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue) {
      state = read();
      emit();
    }
  });
}

function commit(next: ReprintState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the row still lives in this tab's memory */
  }
  emit();
}

/**
 * Record one reprint from the print path. Returns the row, or null when the
 * input was refused — a refusal writes nothing, anywhere (asserted in
 * __tests__/reprint-log.check.mjs).
 */
export function recordReprint(input: ReprintInput): ReprintEntry | null {
  if (!input || (input.kind !== 'receipt' && input.kind !== 'token')) return null;
  if (!Number.isInteger(input.orderNumber) || input.orderNumber <= 0) return null;
  const entry: ReprintEntry = {
    id: `rp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ts: Date.now(),
    kind: input.kind,
    orderNumber: input.orderNumber,
    invoiceNo: invoiceLabel(input.orderNumber),
    orderType: input.orderType,
    tokenNumber: Number.isInteger(input.tokenNumber) ? (input.tokenNumber as number) : null,
    tickets: Number.isInteger(input.tickets) && (input.tickets as number) > 0 ? (input.tickets as number) : 1,
    actor: actorName(),
    actorId: getSession()?.staffId ?? '',
    reason: input.reason?.trim() || null,
  };
  commit({ ...state, entries: [entry, ...state.entries].slice(0, CAP) });
  logActivity(
    'Reprinted a ticket',
    `${REPRINT_KIND_LABEL[entry.kind]} ${entry.invoiceNo} · ${entry.tickets} sheet${entry.tickets === 1 ? '' : 's'} · by ${entry.actor}`,
    { module: 'pos', severity: 'warning' },
  );
  return entry;
}

/**
 * Tag each entry with its print number for its invoice+kind: 1 is the first
 * RECORDED print, 2 is the first true reprint. One O(n log n) pass — computing
 * the ordinal per row would rescan the whole log for every line of the table.
 * Numbering runs over the full log, never a date-filtered slice: a reprint is
 * the third sheet whatever window is open, and renumbering it "1" because the
 * first two fell outside a period would be the log lying about itself.
 */
export interface PrintRow extends ReprintEntry {
  printNo: number;
  reprint: boolean;
}

export function annotatePrints(entries: ReprintEntry[]): PrintRow[] {
  const perKey = new Map<string, number>();
  const perEntry = new Map<string, number>();
  for (const e of [...entries].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id))) {
    const key = `${e.kind}|${e.invoiceNo}`;
    const n = (perKey.get(key) ?? 0) + 1;
    perKey.set(key, n);
    perEntry.set(e.id, n);
  }
  return entries.map((e) => {
    const n = perEntry.get(e.id) ?? 1;
    return { ...e, printNo: n, reprint: n > 1 };
  });
}

/** The four numbers the header strip shows, each a count of the rows it lists. */
export function summarisePrints(rows: PrintRow[]): {
  events: number;
  reprints: number;
  invoices: number;
  sheets: number;
} {
  return {
    events: rows.length,
    reprints: rows.filter((r) => r.reprint).length,
    invoices: new Set(rows.map((r) => r.invoiceNo)).size,
    sheets: rows.reduce((n, r) => n + r.tickets, 0),
  };
}

export const getReprints = (): ReprintState => state;

export function useReprintLog(): ReprintState {
  return useSyncExternalStore(subscribe, getReprints, () => EMPTY);
}

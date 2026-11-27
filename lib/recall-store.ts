/**
 * Lot Recall — the record a manager builds when a supplier issues a recall notice,
 * or when a batch is suspected bad.
 *
 * The lots are NOT ours: they live in the inventory batch ledger
 * (`lib/inventory-store.ts`), and this module only ever reads them through the
 * structural types below. A recall case therefore quotes real on-hand quantities
 * and real landed costs, and a venue that has never issued a notice has an honest
 * empty case list rather than a seeded one.
 *
 * Deliberately NOT done here: this store never mutates a batch. Rule 15 of the
 * inventory model says a lot's QUANTITY moves only through a typed adjustment
 * (`adjustBatchQuantity`) so the ledger stays reconciled — silently rewriting a
 * lot's `qtyRemaining` from a compliance screen would break that. The hold a recall
 * needs is a physical step plus a typed write-off/return, and the screen says so.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope via
 * staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { daysToExpiry } from '@/lib/batch-expiry';
import type { ItemBatch } from '@/lib/inventory-store';

const KEY = 'rms:recall';

/* ------------------------------ the vocabulary ----------------------------- */

/**
 * The three FDA/food-safety recall classes. They are fixtures of the domain, like
 * HACCP's legal temperature bands: a case cannot be filed without one, and the
 * class is what tells the venue whether to stop service now or fix a label.
 */
export const RECALL_SEVERITIES = ['Class I', 'Class II', 'Class III'] as const;
export type RecallSeverity = (typeof RECALL_SEVERITIES)[number];

export const SEVERITY_HELP: Record<RecallSeverity, string> = {
  'Class I': 'Reasonable probability of serious adverse health consequences or death.',
  'Class II': 'Temporary or medically reversible harm; remote probability of serious harm.',
  'Class III': 'Not likely to cause adverse health consequences — usually a labelling defect.',
};

/**
 * The lifecycle, in the only order it may run. `monitoring` is a suspicion,
 * `investigating` is a confirmed trace-back, `recalled` is stock held and product
 * withdrawn, `closed` is the documented end. A closed case is a legal record and
 * is never re-opened — a later problem on the same lot is a new case.
 */
export const RECALL_STATUSES = ['monitoring', 'investigating', 'recalled', 'closed'] as const;
export type RecallStatus = (typeof RECALL_STATUSES)[number];

export const RECALL_STATUS_LABEL: Record<RecallStatus, string> = {
  monitoring: 'Monitoring',
  investigating: 'Investigating',
  recalled: 'Recalled',
  closed: 'Closed',
};

/** What each stage means on the stepper, in the manager's words. */
export const RECALL_STATUS_STEP_HELP: Record<RecallStatus, string> = {
  monitoring: 'Watched, nothing confirmed yet.',
  investigating: 'Trace-back running: where the lot went, who was served.',
  recalled: 'Stock held and product withdrawn from service.',
  closed: 'Disposition documented. Record is final.',
};

/* -------------------------------- the model -------------------------------- */

export interface RecallAction {
  id: string;
  /** Epoch ms of the action, not of the screen that recorded it. */
  at: number;
  text: string;
}

export interface RecallCase {
  id: string;
  /** The lot code as written on the notice, so the case is re-searchable later. */
  lotQuery: string;
  reason: string;
  severity: RecallSeverity;
  status: RecallStatus;
  openedAt: number;
  closedAt: number | null;
  /** Products the matched lots belong to — deduped, for the "items affected" count. */
  affectedItemIds: number[];
  /** The exact lots the case was opened against. A snapshot, not a live query. */
  affectedBatchIds: number[];
  /** Units on hand across those lots at open time. Never negative, never NaN. */
  qtyAffected: number;
  /** What those units cost at their own landed cost. */
  valueAtRisk: number;
  notes: string;
  actions: RecallAction[];
}

interface RecallState {
  cases: RecallCase[];
}

const EMPTY: RecallState = { cases: [] };
const CASE_CAP = 500;

/** A lot can only be recalled if it can still reach anyone. */
export type RecallLot = Pick<ItemBatch, 'qtyRemaining' | 'qtyReceived' | 'receivedDate'> &
  Partial<Pick<ItemBatch, 'receiptStatus'>>;

/** The two numbers an exposure figure is built from. */
export type LotExposure = Pick<ItemBatch, 'qtyRemaining' | 'unitCost'>;

/**
 * How long a fully consumed lot stays worth chasing. A restaurant group's dry and
 * frozen store turns inside a quarter, so a lot emptied longer ago than this has
 * left the building and everyone who bought from it; recalling it would be theatre.
 */
export const RECALL_LOOKBACK_DAYS = 90;

/* ------------------------------- pure helpers ------------------------------ */

const safeQty = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0);

/**
 * Landed value of the stock a set of lots still holds. A negative unit cost would
 * otherwise hand a recall case a credit it cannot justify, so both factors are
 * floored at zero before multiplying.
 */
export function recallValueAtRisk(lots: readonly LotExposure[]): number {
  return +lots.reduce((sum, l) => sum + safeQty(l.qtyRemaining) * safeQty(l.unitCost), 0).toFixed(2);
}

/** Units on hand across a set of lots, at the ledger's own 3-dp precision. */
export function recallUnitsAtRisk(lots: readonly { qtyRemaining: number }[]): number {
  return +lots.reduce((sum, l) => sum + safeQty(l.qtyRemaining), 0).toFixed(3);
}

/**
 * Is this lot something a recall can act on?
 *
 * True when it still holds stock — including an expired or damaged lot, which is
 * exactly the kind still sitting in the walk-in. When it holds nothing, it only
 * qualifies if units were actually received into it and it was received inside the
 * lookback window, i.e. recently enough that the product may still be in a freezer,
 * another outlet, or a customer's hands.
 */
export function isRecallable(lot: RecallLot, today = new Date()): boolean {
  if (safeQty(lot.qtyRemaining) > 0) return true;
  // A PO placeholder carries demanded qty but was never delivered — nothing to recall.
  if (lot.receiptStatus === 'Pending') return false;
  if (safeQty(lot.qtyReceived) <= 0) return false;
  // daysToExpiry counts whole calendar days between two ISO dates against local
  // midnights, so negating it is the lot's age in days and DST cannot skew it.
  const ageDays = -daysToExpiry(lot.receivedDate, today);
  return ageDays >= 0 && ageDays <= RECALL_LOOKBACK_DAYS;
}

/** The next legal stage, or null when there is none (a closed case is terminal). */
export function nextRecallStatus(status: RecallStatus): RecallStatus | null {
  const at = RECALL_STATUSES.indexOf(status);
  if (at < 0 || at === RECALL_STATUSES.length - 1) return null;
  return RECALL_STATUSES[at + 1];
}

export function isRecallSeverity(value: string): value is RecallSeverity {
  return (RECALL_SEVERITIES as readonly string[]).includes(value);
}

/** Severity as a rail/chip tone — Class I is the only one that is unambiguously red. */
export function severityTone(severity: string): 'bad' | 'warn' | 'idle' {
  if (severity === 'Class I') return 'bad';
  if (severity === 'Class II') return 'warn';
  return 'idle';
}

export function statusTone(status: RecallStatus): 'bad' | 'warn' | 'idle' {
  if (status === 'recalled') return 'bad';
  if (status === 'investigating') return 'warn';
  return 'idle';
}

export const isOpenRecall = (c: RecallCase): boolean => c.status !== 'closed';

/**
 * Lots whose own batch number or supplier lot code contains the query,
 * case-insensitively. An empty query matches nothing: the search is only ever as
 * wide as the code on the notice.
 */
export function matchLots<T extends Pick<ItemBatch, 'batchNo'> & Partial<Pick<ItemBatch, 'supplierLotNumber'>>>(
  lots: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return lots.filter(
    (l) => l.batchNo.toLowerCase().includes(needle) || (l.supplierLotNumber ?? '').toLowerCase().includes(needle),
  );
}

/* -------------------------------- the store -------------------------------- */

let state: RecallState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Coerce anything read back into a case that cannot put NaN or a negative in a total. */
function sanitizeCase(raw: RecallCase): RecallCase {
  return {
    ...raw,
    qtyAffected: safeQty(raw.qtyAffected),
    valueAtRisk: safeQty(raw.valueAtRisk),
    affectedItemIds: Array.isArray(raw.affectedItemIds) ? raw.affectedItemIds.filter(Number.isFinite) : [],
    affectedBatchIds: Array.isArray(raw.affectedBatchIds) ? raw.affectedBatchIds.filter(Number.isFinite) : [],
    actions: Array.isArray(raw.actions) ? raw.actions.filter((a) => a && typeof a.text === 'string') : [],
    closedAt: typeof raw.closedAt === 'number' && raw.closedAt > 0 ? raw.closedAt : null,
  };
}

function read(): RecallState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<RecallState>(window.localStorage.getItem(KEY), EMPTY);
    if (!Array.isArray(stored?.cases)) return EMPTY;
    const known = new Set<string>(RECALL_STATUSES);
    return {
      cases: stored.cases
        .filter((c) => c && typeof c.id === 'string' && known.has(c.status) && isRecallSeverity(String(c.severity)))
        .map(sanitizeCase),
    };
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

function commit(next: RecallState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the case still lives in this tab's memory */
  }
  emit();
}

const actionId = (caseId: string, at: number) => `${caseId}-a${at.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const newCaseId = (at: number) => `rc-${at.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export type RecallMutation = { ok: true; recall: RecallCase } | { ok: false; error: string };

const NOT_FOUND = { ok: false, error: 'Unknown recall case.' } as const;
const CLOSED_ERROR = 'A closed recall is a final record. Open a new case if the lot turns up again.';

/**
 * File a case against the lots a lot query matched. Exposure figures are derived
 * here from the lots handed in — the caller cannot type a quantity or a value.
 */
export function openRecallCase(input: {
  lotQuery: string;
  reason: string;
  severity: string;
  lots: Array<RecallLot & LotExposure & Pick<ItemBatch, 'id' | 'itemId'>>;
  notes?: string;
  openedAt?: number;
}): RecallMutation {
  const query = input.lotQuery.trim();
  if (!query) return { ok: false, error: 'Enter the lot code printed on the notice.' };
  const severity = input.severity;
  if (!isRecallSeverity(severity)) return { ok: false, error: 'Choose a recall class: I, II or III.' };
  if (!input.lots.length) return { ok: false, error: 'No stock lots match that lot code.' };

  const lots = input.lots.filter((l) => isRecallable(l));
  if (!lots.length) {
    return { ok: false, error: 'None of those lots can still be reached — nothing was received, or it was received too long ago.' };
  }

  const openedAt = input.openedAt ?? Date.now();
  const id = newCaseId(openedAt);
  const recall: RecallCase = {
    id,
    lotQuery: query,
    reason: input.reason.trim(),
    severity,
    status: 'monitoring',
    openedAt,
    closedAt: null,
    affectedItemIds: [...new Set(lots.map((l) => l.itemId))],
    affectedBatchIds: lots.map((l) => l.id),
    qtyAffected: recallUnitsAtRisk(lots),
    valueAtRisk: recallValueAtRisk(lots),
    notes: input.notes?.trim() ?? '',
    actions: [{ id: actionId(id, openedAt), at: openedAt, text: `Case opened on "${query}" — ${lots.length} lot(s), ${recallUnitsAtRisk(lots)} units on hand.` }],
  };
  commit({ cases: [recall, ...state.cases].slice(0, CASE_CAP) });
  logActivity('Opened a lot recall case', `${severity} · ${query} · ${recall.qtyAffected} units at risk`, {
    module: 'inventory',
    severity: severity === 'Class I' ? 'critical' : 'warning',
  });
  return { ok: true, recall };
}

/** Move one stage forward. There is no backward move and no way out of `closed`. */
export function advanceRecall(id: string, at = Date.now()): RecallMutation {
  const found = state.cases.find((c) => c.id === id);
  if (!found) return NOT_FOUND;
  const next = nextRecallStatus(found.status);
  if (!next) return { ok: false, error: CLOSED_ERROR };
  const closing = next === 'closed';
  const text = closing
    ? 'Status → Closed. The lot is accounted for and the record is final.'
    : `Status → ${RECALL_STATUS_LABEL[next]}.`;
  const updated: RecallCase = {
    ...found,
    status: next,
    closedAt: closing ? at : found.closedAt,
    actions: [...found.actions, { id: actionId(id, at), at, text }],
  };
  commit({ cases: state.cases.map((c) => (c.id === id ? updated : c)) });
  logActivity(`Advanced a lot recall to ${RECALL_STATUS_LABEL[next].toLowerCase()}`, `${updated.severity} · ${updated.lotQuery}`, {
    module: 'inventory',
    severity: closing ? 'success' : 'warning',
  });
  return { ok: true, recall: updated };
}

/** Append a corrective-action entry. The trail is what makes the case defensible. */
export function addRecallAction(id: string, text: string, at = Date.now()): RecallMutation {
  const found = state.cases.find((c) => c.id === id);
  if (!found) return NOT_FOUND;
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: 'Write what was done.' };
  if (found.status === 'closed') return { ok: false, error: CLOSED_ERROR };
  const updated: RecallCase = { ...found, actions: [...found.actions, { id: actionId(id, at), at, text: trimmed }] };
  commit({ cases: state.cases.map((c) => (c.id === id ? updated : c)) });
  logActivity('Logged a recall action', `${found.lotQuery} · ${trimmed.slice(0, 80)}`, { module: 'inventory', severity: 'info' });
  return { ok: true, recall: updated };
}

/** Close from any stage — a notice can be withdrawn before anything is recalled. */
export function closeRecall(id: string, note?: string, at = Date.now()): RecallMutation {
  const found = state.cases.find((c) => c.id === id);
  if (!found) return NOT_FOUND;
  if (found.status === 'closed') return { ok: false, error: 'This recall is already closed.' };
  const trimmed = note?.trim();
  const updated: RecallCase = {
    ...found,
    status: 'closed',
    closedAt: at,
    actions: [...found.actions, { id: actionId(id, at), at, text: trimmed || 'Case closed.' }],
  };
  commit({ cases: state.cases.map((c) => (c.id === id ? updated : c)) });
  logActivity('Closed a lot recall case', `${updated.lotQuery} · ${trimmed?.slice(0, 80) || 'no disposition note'}`, {
    module: 'inventory',
    severity: 'success',
  });
  return { ok: true, recall: updated };
}

export function getRecall(id: string): RecallCase | undefined {
  return state.cases.find((c) => c.id === id);
}

export const getRecallCases = (): RecallState => state;

export function useRecall(): RecallState {
  return useSyncExternalStore(subscribe, getRecallCases, () => EMPTY);
}

/**
 * Staff expense claims — money a staff member fronted out of their own pocket
 * on the venue's behalf: ice during a machine failure, a taxi for a stuck
 * delivery, a courier to fetch a part.
 *
 * The register starts empty and seeds nothing. A claim is a record, not a
 * payment: filing and approval move no money. The ONE money path is
 * `settleClaim`, which appends exactly one bonus line to Staff ▸ Payroll
 * adjustments through the existing staff-store API (`setAdjustments`), tagged
 * with the claim id. It writes no other pay path. `rejected` and `paid` are
 * terminal, and settle only fires from `approved`, so no sequence of clicks
 * can pay the same claim twice.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, module-level state, listeners + emit + subscribe,
 * SSR-guarded read, cross-tab `storage` sync, useSyncExternalStore.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
// The settlement seam, option (a): staff-store already owns `rms:staff-adjustments`
// and the payroll engine already totals a bonus adjustment into gross pay, so the
// claim pays out through that one existing path instead of a second one invented here.
import { getStaffSnapshot, setAdjustments } from '@/lib/staff-store';
import { fullName, periodOf, todayISO, type PayrollAdjustment } from '@/components/staff/staff-data';
// Reuse the e-invoice register's paisa rule so a claim rounds exactly like an invoice.
import { roundMoney } from '@/lib/einvoice-store';

const KEY = 'rms:staff-expense-claims';
/** Same retention ceiling as the HACCP trail. */
const MAX_CLAIMS = 5000;

export const CLAIM_CATEGORIES = ['transport', 'supplies', 'emergency-repair', 'delivery', 'other'] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];

export const CLAIM_CATEGORY_LABEL: Record<ClaimCategory, string> = {
  transport: 'Transport',
  supplies: 'Supplies',
  'emergency-repair': 'Emergency repair',
  delivery: 'Delivery',
  other: 'Other',
};

export type ClaimStatus = 'submitted' | 'approved' | 'rejected' | 'paid';
export type ClaimAction = 'approve' | 'reject' | 'pay';

export interface ExpenseClaim {
  id: string;
  /** Claimant staff id — validated against the live roster at filing. */
  staffId: string;
  /** Rupees x 100, always a whole integer. Totals sum this and never drift. */
  paisa: number;
  description: string;
  category: ClaimCategory;
  /** ISO date (YYYY-MM-DD) the money was actually spent. */
  incurredDate: string;
  /** Epoch ms the claim entered the register. */
  filedAt: number;
  /** Receipt number / photo filename. null means "no receipt" — shown, not hidden. */
  receiptRef: string | null;
  status: ClaimStatus;
  /** Staff id who approved or rejected. Null while submitted. */
  decidedBy: string | null;
  decidedAt: number | null;
  rejectReason: string | null;
  paidAt: number | null;
  paidBy: string | null;
  /** The single payroll adjustment this claim settled into. Null until paid. */
  adjustmentId: string | null;
}

interface ExpenseClaimsState {
  claims: ExpenseClaim[];
}

const EMPTY: ExpenseClaimsState = { claims: [] };

let state: ExpenseClaimsState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): ExpenseClaimsState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<ExpenseClaimsState>(window.localStorage.getItem(KEY), EMPTY);
    return { claims: Array.isArray(stored?.claims) ? stored.claims : [] };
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

function commit(next: ExpenseClaimsState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the claim still lives in this tab's memory */
  }
  emit();
}

/* ------------------------------ money helpers ------------------------------ */

/** Integer paisa from anything the user typed; 0 for anything non-finite. */
export function toPaisa(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(roundMoney(amount) * 100);
}

export const fromPaisa = (paisa: number): number => paisa / 100;

/** Rupee value of a stored claim, for display. */
export const claimAmount = (c: ExpenseClaim): number => fromPaisa(c.paisa);

const currentMonth = (): string => periodOf(todayISO());

/** The month key (UTC) an epoch ms falls in — same clock as `todayISO`. */
const monthOf = (ts: number): string => periodOf(new Date(ts).toISOString());

const rosterName = (id: string): string => {
  const m = getStaffSnapshot().find((s) => s.id === id);
  return m ? fullName(m) : id;
};

const isClaimCategory = (v: string): v is ClaimCategory =>
  (CLAIM_CATEGORIES as readonly string[]).includes(v);

/* ------------------------------ state machine ------------------------------ */

/**
 * The legal edges of the register:
 *   submitted → approved | rejected
 *   approved  → paid
 *   rejected and paid are terminal — money never moves backwards here.
 * Anything else is null (an illegal request), never a silent overwrite.
 */
export function nextClaimStatus(from: ClaimStatus, action: ClaimAction): ClaimStatus | null {
  if (from === 'submitted' && action === 'approve') return 'approved';
  if (from === 'submitted' && action === 'reject') return 'rejected';
  if (from === 'approved' && action === 'pay') return 'paid';
  return null;
}

const terminalError = (status: ClaimStatus): string | null =>
  status === 'rejected'
    ? 'A rejected claim is final. The staff member files a new one if the spend needs re-testing.'
    : status === 'paid'
      ? 'Already settled — a claim pays out exactly once.'
      : null;

/* --------------------------------- actions --------------------------------- */

/** File a claim. Every refusal is a reason, never a crash and never a silent row. */
export function fileClaim(input: {
  staffId: string;
  amount: number;
  description: string;
  category: string;
  incurredDate: string;
  receiptRef?: string | null;
}): { ok: boolean; error?: string; claim?: ExpenseClaim } {
  const claimant = getStaffSnapshot().find((s) => s.id === input.staffId);
  if (!claimant) return { ok: false, error: 'Claimant is not on the staff roster.' };
  if (!Number.isFinite(input.amount)) return { ok: false, error: 'Enter an amount.' };
  const paisa = toPaisa(input.amount);
  if (paisa <= 0) return { ok: false, error: 'A claim must be above zero.' };
  const description = input.description.trim();
  if (!description) return { ok: false, error: 'Say what the money was spent on.' };
  if (!isClaimCategory(input.category)) return { ok: false, error: 'Unknown claim category.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.incurredDate)) return { ok: false, error: 'Pick the date the money was spent.' };
  if (input.incurredDate > todayISO()) return { ok: false, error: 'The spend date is in the future.' };

  const claim: ExpenseClaim = {
    id: `claim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    staffId: claimant.id,
    paisa,
    description,
    category: input.category,
    incurredDate: input.incurredDate,
    filedAt: Date.now(),
    receiptRef: (input.receiptRef ?? '').trim() || null,
    status: 'submitted',
    decidedBy: null,
    decidedAt: null,
    rejectReason: null,
    paidAt: null,
    paidBy: null,
    adjustmentId: null,
  };
  commit({ ...state, claims: [claim, ...state.claims].slice(0, MAX_CLAIMS) });
  logActivity('Filed a staff expense claim', `${fullName(claimant)} · ${description} · ${CLAIM_CATEGORY_LABEL[claim.category]} · ${claimAmount(claim)}`, {
    module: 'staff',
    severity: 'info',
  });
  return { ok: true, claim };
}

/**
 * Approve — creates the debt, moves no money. The approver must be a real
 * staff member and must not be the claimant: self-approval is the specific
 * fraud this register exists to catch, so it is refused (and audited as
 * critical), never merely warned about.
 */
export function approveClaim(id: string, approverId: string): { ok: boolean; error?: string } {
  const claim = state.claims.find((c) => c.id === id);
  if (!claim) return { ok: false, error: 'Claim not found.' };
  const approver = getStaffSnapshot().find((s) => s.id === approverId);
  if (!approver) return { ok: false, error: 'The approver must be a staff member on the roster.' };
  if (claim.staffId === approverId) {
    logActivity('Refused a self-approved expense claim', `${fullName(approver)} · ${claim.description} (${id})`, {
      module: 'staff',
      severity: 'critical',
    });
    return { ok: false, error: 'Self-approval refused — the approver cannot be the claimant.' };
  }
  const blocked = terminalError(claim.status);
  if (blocked) return { ok: false, error: blocked };
  if (claim.status === 'approved') return { ok: false, error: 'This claim is already approved — approving it twice would double the debt.' };
  if (nextClaimStatus(claim.status, 'approve') !== 'approved') return { ok: false, error: 'Only a freshly submitted claim can be approved.' };

  commit({
    ...state,
    claims: state.claims.map((c) => (c.id === id ? { ...c, status: 'approved' as const, decidedBy: approverId, decidedAt: Date.now() } : c)),
  });
  logActivity('Approved a staff expense claim', `${rosterName(claim.staffId)} · ${claim.description} · ${claimAmount(claim)} · by ${fullName(approver)}`, {
    module: 'staff',
    severity: 'success',
  });
  return { ok: true };
}

/**
 * Reject — terminal, and a reason is mandatory so the claimant knows why.
 * The claimant may withdraw their OWN claim by rejecting it: no money ever
 * moves on a rejection, so the independence rule protects approvals, not exits.
 */
export function rejectClaim(id: string, deciderId: string, reason: string): { ok: boolean; error?: string } {
  const claim = state.claims.find((c) => c.id === id);
  if (!claim) return { ok: false, error: 'Claim not found.' };
  const decider = getStaffSnapshot().find((s) => s.id === deciderId);
  if (!decider) return { ok: false, error: 'The rejecting manager must be a staff member on the roster.' };
  const trimmed = reason.trim();
  if (!trimmed) return { ok: false, error: 'A rejection needs a reason.' };
  const blocked = terminalError(claim.status);
  if (blocked) return { ok: false, error: blocked };
  if (nextClaimStatus(claim.status, 'reject') !== 'rejected') return { ok: false, error: 'Only a freshly submitted claim can be rejected — an approved one is owed and gets settled.' };

  commit({
    ...state,
    claims: state.claims.map((c) => (c.id === id ? { ...c, status: 'rejected' as const, decidedBy: deciderId, decidedAt: Date.now(), rejectReason: trimmed } : c)),
  });
  logActivity('Rejected a staff expense claim', `${rosterName(claim.staffId)} · ${claim.description} · ${trimmed}`, {
    module: 'staff',
    severity: 'warning',
  });
  return { ok: true };
}

/**
 * Settle — the ONE money step. Appends exactly one bonus adjustment for the
 * claimant into `rms:staff-adjustments` via the existing staff-store API, with
 * an id derived from the claim id, so even a replayed call cannot land a second
 * line. Then the claim is terminal `paid`. The payer must be a real staff
 * member and not the claimant.
 */
export function settleClaim(id: string, payerId: string): { ok: boolean; error?: string; adjustmentId?: string } {
  const claim = state.claims.find((c) => c.id === id);
  if (!claim) return { ok: false, error: 'Claim not found.' };
  const payer = getStaffSnapshot().find((s) => s.id === payerId);
  if (!payer) return { ok: false, error: 'The payer must be a staff member on the roster.' };
  if (claim.staffId === payerId) {
    logActivity('Refused a self-approved expense claim', `${fullName(payer)} tried to settle their own claim ${id}`, {
      module: 'staff',
      severity: 'critical',
    });
    return { ok: false, error: 'Self-settlement refused — the claimant cannot pay themselves out.' };
  }
  const blocked = terminalError(claim.status);
  if (blocked) return { ok: false, error: blocked };
  if (claim.status === 'submitted') return { ok: false, error: 'Only an approved claim reaches the payout stage — approve it first.' };

  const adjustmentId = `adj-claim-${claim.id}`;
  const period = currentMonth();
  const adjustment: PayrollAdjustment = {
    id: adjustmentId,
    staffId: claim.staffId,
    period,
    type: 'bonus',
    amount: claimAmount(claim),
    note: `Expense claim ${claim.id} — ${claim.description}`,
  };
  // Idempotent append through the existing API: deterministic id, and a list
  // that already carries it is returned untouched. Belt to the terminal-state braces.
  setAdjustments((prev) => (prev.some((a) => a.id === adjustmentId) ? prev : [...prev, adjustment]));

  const now = Date.now();
  commit({
    ...state,
    claims: state.claims.map((c) => (c.id === id ? { ...c, status: 'paid' as const, paidAt: now, paidBy: payerId, adjustmentId } : c)),
  });
  logActivity('Settled a staff expense claim', `${rosterName(claim.staffId)} · ${claim.description} · ${claimAmount(claim)} · bonus in payroll ${period} (${adjustmentId}) · paid by ${fullName(payer)}`, {
    module: 'staff',
    severity: 'success',
  });
  return { ok: true, adjustmentId };
}

/* --------------------------- derived, pure, assertable --------------------- */

/** Approved but not yet paid — what the venue currently owes. */
export function outstandingApprovedPaisa(claims: ExpenseClaim[]): number {
  return claims.reduce((sum, c) => (c.status === 'approved' ? sum + c.paisa : sum), 0);
}

/** Submitted claims: how many, and what they add up to. */
export function pendingTotals(claims: ExpenseClaim[]): { count: number; paisa: number } {
  return claims.reduce(
    (acc, c) => (c.status === 'submitted' ? { count: acc.count + 1, paisa: acc.paisa + c.paisa } : acc),
    { count: 0, paisa: 0 },
  );
}

/** Everything filed in the given "YYYY-MM" (defaults to this month), any status. */
export function claimedThisMonthPaisa(claims: ExpenseClaim[], month = currentMonth()): number {
  return claims.reduce((sum, c) => (monthOf(c.filedAt) === month ? sum + c.paisa : sum), 0);
}

/** Payouts that reached staff in the given month. */
export function paidThisMonthPaisa(claims: ExpenseClaim[], month = currentMonth()): number {
  return claims.reduce((sum, c) => (c.status === 'paid' && c.paidAt !== null && monthOf(c.paidAt) === month ? sum + c.paisa : sum), 0);
}

/** Filed with no receipt — legitimate, but a manager should see the count. */
export function noReceiptCount(claims: ExpenseClaim[]): number {
  return claims.filter((c) => c.receiptRef === null).length;
}

/**
 * Owed per claimant (approved, not yet paid), in paisa.
 * ponytail: single O(claims) pass; ceiling is the 5000-row cap. If the register
 * ever grows past it, key balances off an index instead of rescanning.
 */
export function balancesByClaimant(claims: ExpenseClaim[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of claims) {
    if (c.status !== 'approved') continue;
    out[c.staffId] = (out[c.staffId] ?? 0) + c.paisa;
  }
  return out;
}

/* --------------------------------- exports --------------------------------- */

export const getExpenseClaims = () => state;

export function useExpenseClaims(): ExpenseClaimsState {
  return useSyncExternalStore(subscribe, getExpenseClaims, () => EMPTY);
}

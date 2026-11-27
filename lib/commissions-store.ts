/**
 * Marketing commissions — the RULES the owner pays against. Nothing here moves
 * money: a payout is computed live from real till orders, and paying it stays a
 * Staff ▸ Payroll adjustment decision. That is deliberate — a second ledger that
 * records payments the till never saw would be exactly the kind of number that
 * starts disagreeing with the drawer.
 *
 * A rule attaches a percentage to ONE real thing the app already stores:
 *  · 'staff'   → a member of Staff ▸ My Team; orders attribute to them through
 *                the order's shiftId → RegisterShift.cashierId. No time-window
 *                guessing: an order whose drawer has no cashier is unattributed
 *                and SHOWN as unattributed, never quietly assigned.
 *  · 'channel' → one of the three order types the till records
 *                (dine-in / takeaway / delivery).
 *  · 'deal'    → a live deal from Catalog ▸ Combos; a ticket matches when it
 *                carries a deal line for that deal's current name.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope,
 * module-level state, listeners + emit + subscribe, SSR-guarded read, cross-tab
 * `storage` sync, useSyncExternalStore. The register starts EMPTY and seeds
 * nothing. Rules are never hard-deleted — they are disabled, HACCP-style, so
 * what a past payout was computed under stays readable.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { roundMoney } from '@/lib/einvoice-store';
import { getStaffSnapshot } from '@/lib/staff-store';
import type { StaffMember } from '@/components/staff/staff-data';
import { getDeals } from '@/lib/pos-deals';
import type { PosProduct } from '@/lib/pos-products';
import type { PosOrder, PosOrderItem } from '@/lib/pos-store';
import { isReportableOrder } from '@/lib/campaigns-store';

const KEY = 'rms:commissions';
const MAX_RULES = 1000;

export type CommissionKind = 'staff' | 'channel' | 'deal';
export type CommissionBasis = 'net' | 'total';

/** The only three channels a till ticket can have (PosOrder.orderType). */
export const CHANNEL_ORDER_TYPES = ['dine-in', 'takeaway', 'delivery'] as const;

export interface CommissionRule {
  id: string;
  kind: CommissionKind;
  /** Staff id · orderType string · String(dealId). Fixed after creation — the
   *  target of a money rule must never be retargeted under history's feet. */
  targetId: string;
  /** Percent, > 0 and <= 100, stored to at most 2 decimals. */
  ratePercent: number;
  /** 'net' = subtotal minus the order's discount; 'total' = the grand total. */
  basis: CommissionBasis;
  active: boolean;
  note: string;
  createdAt: number;
  updatedAt: number;
}

interface CommissionState {
  rules: CommissionRule[];
}

const EMPTY: CommissionState = { rules: [] };

let state: CommissionState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): CommissionState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<CommissionState>(window.localStorage.getItem(KEY), EMPTY);
    return { rules: Array.isArray(stored?.rules) ? stored.rules : [] };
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

function commit(next: CommissionState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the rule still lives in this tab's memory */
  }
  emit();
}

/* -------------------------------- validation ------------------------------- */

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface CommissionRuleFields {
  kind: CommissionKind;
  targetId: string;
  ratePercent: number;
  basis: CommissionBasis;
  note?: string;
}

/** Does the target exist in the real record it names? */
function targetExists(kind: CommissionKind, targetId: string): boolean {
  if (kind === 'staff') return getStaffSnapshot().some((s) => s.id === targetId);
  if (kind === 'channel') return (CHANNEL_ORDER_TYPES as readonly string[]).includes(targetId);
  if (kind === 'deal') return getDeals().some((d) => String(d.id) === targetId);
  return false;
}

function validateNew(f: CommissionRuleFields): string | null {
  if (!['staff', 'channel', 'deal'].includes(f.kind)) return 'Unknown commission type.';
  if (!f.targetId) {
    return f.kind === 'staff' ? 'Pick a real person from Staff ▸ My Team.'
      : f.kind === 'channel' ? 'A channel rule covers dine-in, takeaway or delivery — the only order types the till records.'
      : 'Pick a live deal from Catalog ▸ Combos.';
  }
  if (!targetExists(f.kind, f.targetId)) {
    return f.kind === 'staff' ? 'That person is not on the staff roster — commission pays real team members.'
      : f.kind === 'channel' ? 'That is not one of the till\'s three order types.'
      : 'That deal is not at the till anymore — commission follows live combos.';
  }
  if (!Number.isFinite(f.ratePercent) || f.ratePercent <= 0 || f.ratePercent > 100) {
    return 'Rate must be a number above 0 and at most 100 — a percentage of actual sales.';
  }
  if (f.basis !== 'net' && f.basis !== 'total') return 'Basis must be net sales or grand total.';
  const clash = state.rules.find((r) => r.active && r.kind === f.kind && r.targetId === f.targetId);
  if (clash) return `There is already an active ${f.kind} rule here (${clash.ratePercent}%). Edit or disable that one instead — two active rules on the same target would double-pay it.`;
  return null;
}

const newId = (): string =>
  `cru-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/* --------------------------------- actions --------------------------------- */

export function addRule(input: CommissionRuleFields): { ok: true; rule: CommissionRule } | { ok: false; error: string } {
  const error = validateNew(input);
  if (error) return { ok: false, error };
  const now = Date.now();
  const rule: CommissionRule = {
    id: newId(),
    kind: input.kind,
    targetId: input.targetId,
    ratePercent: round2(input.ratePercent),
    basis: input.basis,
    active: true,
    note: (input.note ?? '').trim(),
    createdAt: now,
    updatedAt: now,
  };
  commit({ ...state, rules: [...state.rules, rule].slice(0, MAX_RULES) });
  logActivity('Added a commission rule', `${ruleLabel(rule)} · ${rule.ratePercent}% of ${rule.basis} sales`, {
    module: 'finance',
    severity: 'info',
  });
  return { ok: true, rule };
}

/** Rate/basis/note are editable; kind and target are not — retargeting a paid
 *  rule would rewrite what past payouts were actually for. */
export function editRule(
  id: string,
  patch: { ratePercent?: number; basis?: CommissionBasis; note?: string },
): { ok: true; rule: CommissionRule } | { ok: false; error: string } {
  const found = state.rules.find((r) => r.id === id);
  if (!found) return { ok: false, error: 'Unknown rule.' };
  let rate = found.ratePercent;
  if (patch.ratePercent !== undefined) {
    if (!Number.isFinite(patch.ratePercent) || patch.ratePercent <= 0 || patch.ratePercent > 100) {
      return { ok: false, error: 'Rate must be a number above 0 and at most 100 — a percentage of actual sales.' };
    }
    rate = round2(patch.ratePercent);
  }
  const basis = patch.basis ?? found.basis;
  if (basis !== 'net' && basis !== 'total') return { ok: false, error: 'Basis must be net sales or grand total.' };
  const rule: CommissionRule = {
    ...found,
    ratePercent: rate,
    basis,
    note: patch.note !== undefined ? patch.note.trim() : found.note,
    updatedAt: Date.now(),
  };
  commit({ ...state, rules: state.rules.map((r) => (r.id === id ? rule : r)) });
  logActivity('Edited a commission rule', `${ruleLabel(found)} · ${found.ratePercent}% → ${rate}% of ${basis}`, {
    module: 'finance',
    severity: 'info',
  });
  return { ok: true, rule };
}

/** Rules are switched off, never deleted — history keeps what it was paid under.
 *  Re-activation must not collide with another active rule on the same target. */
export function setRuleActive(id: string, active: boolean): { ok: true } | { ok: false; error: string } {
  const found = state.rules.find((r) => r.id === id);
  if (!found) return { ok: false, error: 'Unknown rule.' };
  if (found.active === active) return { ok: false, error: active ? 'This rule is already active.' : 'This rule is already disabled.' };
  if (active) {
    const clash = state.rules.find((r) => r.active && r.kind === found.kind && r.targetId === found.targetId && r.id !== found.id);
    if (clash) return { ok: false, error: `Another active ${found.kind} rule already covers this target (${clash.ratePercent}%). Disable it first.` };
  }
  commit({
    ...state,
    rules: state.rules.map((r) => (r.id === id ? { ...r, active, updatedAt: Date.now() } : r)),
  });
  logActivity(active ? 'Re-activated a commission rule' : 'Disabled a commission rule', `${ruleLabel(found)} · ${found.ratePercent}% of ${found.basis}`, {
    module: 'finance',
    severity: 'info',
  });
  return { ok: true };
}

/* ------------------------ derived, pure, assertable ------------------------ */

/** Rupees a commission basis reads off one ticket — handles both discount shapes
 *  (the {type,value,amount} object and the legacy plain number) without lying. */
export function orderDiscountAmount(o: PosOrder): number {
  const d = o.discount as unknown;
  if (typeof d === 'number') return Number.isFinite(d) ? d : 0;
  if (d && typeof d === 'object') {
    const amount = (d as { amount?: unknown }).amount;
    return typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  }
  return 0;
}

export function orderBasisAmount(o: PosOrder, basis: CommissionBasis): number {
  if (basis === 'total') return roundMoney(o.total ?? 0);
  return Math.max(0, roundMoney((o.subtotal ?? 0) - orderDiscountAmount(o)));
}

/** staff id accountable for a ticket, or null — via shiftId → RegisterShift only. */
export function staffIdForOrder(o: PosOrder, shifts: { id: string; cashierId?: string }[]): string | null {
  if (!o.shiftId) return null;
  return shifts.find((s) => s.id === o.shiftId)?.cashierId ?? null;
}

/** Is this an order line for the named deal? Same match the campaigns store and
 *  the offers screen use, so the three views of a deal can never disagree. */
function isDealLine(item: PosOrderItem, dealName: string): boolean {
  const name = (dealName ?? '').trim().toLowerCase();
  return item.category === 'deals' && (item.name ?? '').trim().toLowerCase() === name && name !== '';
}

export interface CommissionRow {
  ruleId: string;
  orderId: string;
  /** Local YYYY-MM-DD of the ticket — the screen windows over this. */
  dayISO: string;
  /** Rupees the percentage was taken off. */
  basisAmount: number;
  /** This ticket's commission for this rule, integer paisa (house money rule). */
  payoutPaisa: number;
}

export interface CommissionInputs {
  orders: PosOrder[];
  shifts: { id: string; cashierId?: string }[];
  deals: { id: number; name: string }[];
}

const orderTimeMs = (o: PosOrder): number =>
  typeof o.createdAt === 'number' && o.createdAt > 0 ? o.createdAt : Date.parse(o.timestamp) || 0;

const dayKey = (o: PosOrder): string => {
  const d = new Date(orderTimeMs(o));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** One active rule × one real ticket it covers = one row. Every figure on the
 *  screen is the sum of these rows, so the totals foot to the table by
 *  construction (same proof style as expense-claims paisa sums). */
export function ruleMatchesOrder(rule: CommissionRule, o: PosOrder, ctx: CommissionInputs): boolean {
  if (!isReportableOrder(o)) return false;
  if (rule.kind === 'channel') return o.orderType === rule.targetId;
  if (rule.kind === 'staff') return staffIdForOrder(o, ctx.shifts) === rule.targetId;
  const deal = ctx.deals.find((d) => String(d.id) === rule.targetId);
  if (!deal) return false;
  return (o.items ?? []).some((it) => isDealLine(it, deal.name));
}

export function rulePayout(rule: CommissionRule, o: PosOrder, ctx: CommissionInputs): CommissionRow | null {
  if (!ruleMatchesOrder(rule, o, ctx)) return null;
  const basisAmount = orderBasisAmount(o, rule.basis);
  if (basisAmount <= 0) return null;
  const payoutPaisa = Math.round(roundMoney(basisAmount) * 100 * (rule.ratePercent / 100));
  // An in-flight ticket can still be id-less; the commission is earned either way,
  // so the row is kept rather than dropped.
  return { ruleId: rule.id, orderId: o.id ?? '', dayISO: dayKey(o), basisAmount, payoutPaisa };
}

/** All rows for the given rules over the given orders. Only ACTIVE rules count —
 *  a disabled rule earns nothing going forward; the screen shows it greyed. */
export function commissionRows(rules: CommissionRule[], ctx: CommissionInputs): CommissionRow[] {
  const rows: CommissionRow[] = [];
  for (const rule of rules) {
    if (!rule.active) continue;
    for (const o of ctx.orders) {
      const row = rulePayout(rule, o, ctx);
      if (row) rows.push(row);
    }
  }
  return rows;
}

/** Rupees from an integer-paisa sum — display goes through formatMoney on this. */
export const paisaToRupees = (paisa: number): number => Math.round(paisa) / 100;

/** Tickets no active rule could reach because their drawer has no cashier.
 *  Returned so the screen can show them; they are never assigned by guesswork. */
export function unattributedOrders(orders: PosOrder[], shifts: { id: string; cashierId?: string }[]): PosOrder[] {
  return orders.filter((o) => isReportableOrder(o) && staffIdForOrder(o, shifts) === null);
}

/* --------------------------------- labels ---------------------------------- */

export function ruleTargetLabel(
  rule: CommissionRule,
  opts: { staff: Pick<StaffMember, 'id' | 'firstName' | 'lastName'>[]; deals: { id: number; name: string }[] },
): string {
  if (rule.kind === 'channel') return rule.targetId;
  if (rule.kind === 'staff') {
    const s = opts.staff.find((m) => m.id === rule.targetId);
    return s ? `${s.firstName} ${s.lastName}` : 'a former team member';
  }
  return opts.deals.find((d) => String(d.id) === rule.targetId)?.name ?? 'a removed deal';
}

/** Audit-line / heading text. Falls back to a stable descriptor when the target
 *  record was removed — the rule still says what it pointed at. */
export function ruleLabel(rule: CommissionRule): string {
  const human = rule.kind === 'channel' ? `channel ${rule.targetId}` : rule.kind === 'staff' ? 'cashier' : 'deal';
  return `${human} commission`;
}

/* --------------------------------- exports --------------------------------- */

export const getCommissionRules = (): CommissionState => state;

export function useCommissionRules(): CommissionState {
  return useSyncExternalStore(subscribe, getCommissionRules, () => EMPTY);
}

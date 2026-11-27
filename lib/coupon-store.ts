/**
 * Coupon codes — the CRM's promotional register.
 *
 * A coupon is only worth having if the till can honour it and the ledger can
 * prove it was used. Two rules follow from that:
 *
 *  1. Nothing here discounts an order on its own. The till applies money off
 *     through a `PosDiscount` rule (`pos:discounts`), which `cashier-screen.tsx`
 *     lists at checkout and stamps onto the order as `discountId`. `issueTillRule`
 *     creates exactly one such rule for a coupon through the existing
 *     `setDiscounts` writer, so the code becomes redeemable at the terminal
 *     instead of remaining a decoration in an admin list.
 *
 *  2. Redemptions are counted from ORDERS, never from a counter on the coupon.
 *     `redemptionsFor` filters `pos:orders` by the linked rule id, so a number on
 *     this screen is a number that already exists on a settled ticket. A coupon
 *     with no linked rule reports zero redemptions and says why — it is never
 *     given an estimated take-up rate.
 *
 * The register starts empty and seeds nothing.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope via
 * staff-storage, module state, listeners + emit + subscribe, SSR-guarded read,
 * cross-tab `storage` sync, useSyncExternalStore.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { roundMoney } from '@/lib/einvoice-store';
// The one money-off path the till actually reads. Imported as a writer only —
// this module never re-defines a discount model of its own.
import { setDiscounts, type PosOrder } from '@/lib/pos-store';

const KEY = 'rms:coupons';
/** Same retention ceiling as the HACCP and claims registers. */
const MAX_COUPONS = 2000;

export type CouponType = 'percentage' | 'fixed';
export type CouponStatus = 'draft' | 'live' | 'retired';

/** A code only becomes measurable once it owns a till rule. Deterministic from
 *  the code so a replayed click cannot mint a second rule for one coupon. */
export const ruleIdFor = (code: string): string => `DISC-coupon-${code}`;

export interface Coupon {
  id: string;
  /** What the guest is handed. Normalized: A-Z, 0-9, dashes, 4-24 chars. */
  code: string;
  label: string;
  /**
   * `bogo` is deliberately absent: the cashier's picker only offers rules of
   * type percentage or fixed (`availableDiscountRules`), so a BOGO coupon could
   * never be redeemed and its stats would be fiction.
   */
  type: CouponType;
  /** 1-100 when type is `percentage`, else null. */
  percent: number | null;
  /** Rupees × 100 when type is `fixed`, else null. Integer, so totals foot. */
  fixedPaisa: number | null;
  /** Order subtotal the code needs, in paisa. 0 means no minimum. */
  minOrderPaisa: number;
  /** Inclusive validity as `yyyy-mm-dd`; null on either end means unbounded. */
  startDate: string | null;
  endDate: string | null;
  /** Cap on redemptions; null means unlimited. Compared against REAL orders. */
  maxUses: number | null;
  status: CouponStatus;
  /** The `PosDiscount.id` this code was issued as. Null = nothing can redeem it. */
  discountId: string | null;
  note: string;
  createdAt: number;
  createdBy: string;
  retiredAt: number | null;
}

interface CouponState {
  coupons: Coupon[];
}

const EMPTY: CouponState = { coupons: [] };

let state: CouponState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): CouponState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<CouponState>(window.localStorage.getItem(KEY), EMPTY);
    return { coupons: Array.isArray(stored?.coupons) ? stored.coupons : [] };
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

function commit(next: CouponState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the code still lives in this tab's memory */
  }
  emit();
}

/* ------------------------------ money helpers ------------------------------ */

/** Integer paisa from anything typed; 0 for anything non-finite. */
export function toPaisa(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(roundMoney(amount) * 100);
}

export const fromPaisa = (paisa: number): number => paisa / 100;

/* ------------------------------- code rules -------------------------------- */

/** `  friday-25 ` → `FRIDAY-25`. Anything the normalization cannot express is dropped. */
export function normalizeCode(raw: string): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Local YYYY-MM-DD; a UTC-based "today" would mislabel the day past midnight. */
function localTodayIso(today = new Date()): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

export interface CouponInput {
  code: string;
  label: string;
  type: CouponType;
  percent?: string | number | null;
  fixedAmount?: string | number | null;
  minOrderAmount?: string | number | null;
  startDate?: string;
  endDate?: string;
  maxUses?: string | number | null;
  note?: string;
}

/** Every rule a create or an edit must pass, before anything is written. */
export function validateCoupon(
  input: CouponInput,
  takenCodes: string[],
  today = new Date(),
): { ok: true; code: string; values: Pick<Coupon, 'percent' | 'fixedPaisa' | 'minOrderPaisa' | 'maxUses' | 'startDate' | 'endDate'> } | { ok: false; error: string } {
  const code = normalizeCode(input.code);
  if (code.length < 4) return { ok: false, error: 'A coupon code needs at least 4 characters (letters, digits or dashes).' };
  if (takenCodes.includes(code)) return { ok: false, error: `The code ${code} already exists in the register.` };
  if (!input.label.trim()) return { ok: false, error: 'Name the offer, e.g. "Friday 25% off".' };
  if (input.type !== 'percentage' && input.type !== 'fixed') return { ok: false, error: 'Unknown coupon type.' };

  const startDate = (input.startDate ?? '').trim() || null;
  const endDate = (input.endDate ?? '').trim() || null;
  if (startDate && !ISO_DATE.test(startDate)) return { ok: false, error: 'The start date must be YYYY-MM-DD.' };
  if (endDate && !ISO_DATE.test(endDate)) return { ok: false, error: 'The end date must be YYYY-MM-DD.' };
  if (startDate && endDate && startDate > endDate) return { ok: false, error: 'The coupon expires before it starts.' };
  if (endDate && endDate < localTodayIso(today)) return { ok: false, error: 'That expiry date has already passed.' };

  let percent: number | null = null;
  let fixedPaisa: number | null = null;
  if (input.type === 'percentage') {
    const pct = typeof input.percent === 'number' ? input.percent : Number.parseFloat(String(input.percent ?? '').replace(',', '.'));
    if (!Number.isFinite(pct) || pct <= 0) return { ok: false, error: 'Enter a percentage above zero.' };
    if (pct > 100) return { ok: false, error: 'A percentage off cannot exceed 100.' };
    percent = Math.round(pct * 100) / 100;
  } else {
    const amount = typeof input.fixedAmount === 'number' ? input.fixedAmount : Number.parseFloat(String(input.fixedAmount ?? '').replace(',', '.'));
    if (!Number.isFinite(amount)) return { ok: false, error: 'Enter the money-off amount.' };
    const paisa = toPaisa(amount);
    if (paisa <= 0) return { ok: false, error: 'The money-off amount must be above zero.' };
    fixedPaisa = paisa;
  }

  const minOrderPaisa = toPaisa(
    typeof input.minOrderAmount === 'number' ? input.minOrderAmount : Number.parseFloat(String(input.minOrderAmount ?? '0')) || 0,
  );
  if (minOrderPaisa < 0) return { ok: false, error: 'The minimum order cannot be negative.' };
  if (fixedPaisa !== null && minOrderPaisa > 0 && fixedPaisa >= minOrderPaisa) {
    return { ok: false, error: 'The money-off is at or above the minimum order — that ticket would settle for nothing.' };
  }

  let maxUses: number | null = null;
  const rawMax = input.maxUses;
  if (rawMax !== null && rawMax !== undefined && String(rawMax).trim() !== '') {
    const n = typeof rawMax === 'number' ? rawMax : Number(rawMax);
    if (!Number.isInteger(n) || n <= 0) return { ok: false, error: 'The usage cap must be a whole number above zero, or blank for unlimited.' };
    maxUses = n;
  }

  return { ok: true, code, values: { percent, fixedPaisa, minOrderPaisa, maxUses, startDate, endDate } };
}

/* --------------------------------- writes ---------------------------------- */

/** Issue a code. Nothing is written unless every check passes. */
export function createCoupon(input: CouponInput, actor: string): { ok: true; coupon: Coupon } | { ok: false; error: string } {
  const check = validateCoupon(input, state.coupons.map((c) => c.code));
  if (!check.ok) return check;

  const coupon: Coupon = {
    id: `cpn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    code: check.code,
    label: input.label.trim(),
    type: input.type,
    ...check.values,
    status: 'draft',
    discountId: null,
    note: (input.note ?? '').trim(),
    createdAt: Date.now(),
    createdBy: actor,
    retiredAt: null,
  };
  commit({ ...state, coupons: [coupon, ...state.coupons].slice(0, MAX_COUPONS) });
  logActivity('Created a coupon code', `${coupon.code} · ${describeOffer(coupon)} · draft`, { module: 'crm', severity: 'info' });
  return { ok: true, coupon };
}

/**
 * Edit a code's terms. The code itself is immutable — it is the join key between
 * the register and every order that used it, so renaming would silently orphan
 * the redemption history.
 */
export function updateCoupon(id: string, input: CouponInput, actor: string): { ok: true } | { ok: false; error: string } {
  const found = state.coupons.find((c) => c.id === id);
  if (!found) return { ok: false, error: 'Coupon not found.' };
  if (found.status === 'retired') return { ok: false, error: 'A retired coupon is final. Issue a new code if the offer continues.' };
  const check = validateCoupon({ ...input, code: found.code }, state.coupons.map((c) => c.code).filter((c) => c !== found.code));
  if (!check.ok) return check;

  const next: Coupon = {
    ...found,
    label: input.label.trim(),
    type: input.type,
    ...check.values,
    note: (input.note ?? '').trim(),
  };
  commit({ ...state, coupons: state.coupons.map((c) => (c.id === id ? next : c)) });
  logActivity('Edited a coupon code', `${next.code} · ${describeOffer(next)} · by ${actor}`, { module: 'crm', severity: 'info' });
  return { ok: true };
}

/**
 * Make the code real at the till: append one `PosDiscount` rule through the
 * existing single writer and link it. Idempotent on the deterministic rule id,
 * so pressing the button twice cannot put two money-off rules in the picker.
 */
export function issueTillRule(id: string, actor: string): { ok: true; discountId: string } | { ok: false; error: string } {
  const found = state.coupons.find((c) => c.id === id);
  if (!found) return { ok: false, error: 'Coupon not found.' };
  if (found.status === 'retired') return { ok: false, error: 'This coupon is retired; issuing a till rule for it would re-open a closed offer.' };
  if (found.discountId) return { ok: false, error: `Already issued — the till applies ${found.discountId}.` };

  const discountId = ruleIdFor(found.code);
  setDiscounts((prev) => {
    if (prev.some((d) => d.id === discountId)) return prev;
    return [
      ...prev,
      {
        id: discountId,
        name: `Coupon ${found.code}`,
        type: found.type,
        value: found.type === 'percentage' ? (found.percent ?? 0) : fromPaisa(found.fixedPaisa ?? 0),
        scope: 'all',
        ...(found.minOrderPaisa > 0 ? { minOrderAmount: fromPaisa(found.minOrderPaisa) } : {}),
        ...(found.startDate ? { startDate: found.startDate } : {}),
        ...(found.endDate ? { endDate: found.endDate } : {}),
        requiresManagerApproval: false,
        ...(found.maxUses !== null ? { maxUses: found.maxUses } : {}),
        usedCount: 0,
        active: true,
        archived: false,
        createdAt: Date.now(),
      },
    ];
  });

  const next: Coupon = { ...found, discountId, status: 'live' };
  commit({ ...state, coupons: state.coupons.map((c) => (c.id === id ? next : c)) });
  logActivity('Issued a coupon to the till', `${next.code} · ${describeOffer(next)} · applied as rule ${discountId}`, { module: 'crm', severity: 'success' });
  return { ok: true, discountId };
}

/** Live ⇄ draft. Retired is terminal, so nothing here can resurrect one. */
export function setCouponLive(id: string, live: boolean, actor: string): { ok: true } | { ok: false; error: string } {
  const found = state.coupons.find((c) => c.id === id);
  if (!found) return { ok: false, error: 'Coupon not found.' };
  if (found.status === 'retired') return { ok: false, error: 'A retired coupon stays retired.' };
  if (live && !found.discountId) return { ok: false, error: 'Issue this code to the till first — a coupon the till cannot apply has nothing to go live.' };
  const next: Coupon = { ...found, status: live ? 'live' : 'draft' };
  commit({ ...state, coupons: state.coupons.map((c) => (c.id === id ? next : c)) });
  logActivity(live ? 'Put a coupon live' : 'Paused a coupon', `${next.code} · ${describeOffer(next)} · by ${actor}`, {
    module: 'crm',
    severity: live ? 'success' : 'warning',
  });
  return { ok: true };
}

/**
 * Retire a code — terminal, and the linked rule is withdrawn from the till at the
 * same moment so the two stores cannot disagree about what is on offer.
 */
export function retireCoupon(id: string, actor: string): { ok: true } | { ok: false; error: string } {
  const found = state.coupons.find((c) => c.id === id);
  if (!found) return { ok: false, error: 'Coupon not found.' };
  if (found.status === 'retired') return { ok: false, error: 'This coupon is already retired.' };

  if (found.discountId) {
    const discountId = found.discountId;
    setDiscounts((prev) => prev.map((d) => (d.id === discountId ? { ...d, active: false } : d)));
  }
  const next: Coupon = { ...found, status: 'retired', retiredAt: Date.now() };
  commit({ ...state, coupons: state.coupons.map((c) => (c.id === id ? next : c)) });
  logActivity('Retired a coupon code', `${next.code} · ${describeOffer(next)} · by ${actor}`, { module: 'crm', severity: 'warning' });
  return { ok: true };
}

/* --------------------------- derived, pure, assertable --------------------- */

/**
 * A coupon is redeemable when its window is open today. The validity dates are
 * the ones stored on the code, so this never assumes a period that no record
 * supports.
 */
export function isWithinValidity(coupon: Coupon, today = localTodayIso()): boolean {
  if (coupon.status === 'retired') return false;
  if (coupon.startDate && coupon.startDate > today) return false;
  if (coupon.endDate && coupon.endDate < today) return false;
  return true;
}

/** An order that was cancelled or reversed gave nobody anything off. */
const isSettled = (o: PosOrder): boolean => o.status !== 'CANCELLED' && o.status !== 'REVERSED';

/** The stable identity of an order row, matching how the e-invoice register keys one. */
const orderKey = (o: PosOrder): string => o.id ?? `${o.orderNumber}-${o.createdAt}`;

export interface RedemptionStats {
  count: number;
  paisa: number;
  lastAt: number | null;
}

/**
 * Redemptions of ONE coupon, counted from the orders that reference its rule.
 * An unlinked coupon has no rule id to match, so it reports a hard zero — the
 * screen shows "no till rule" rather than guessing a take-up.
 */
export function redemptionsFor(coupon: Coupon, orders: PosOrder[]): RedemptionStats {
  if (!coupon.discountId) return { count: 0, paisa: 0, lastAt: null };
  const matched = orders.filter((o) => o.discountId === coupon.discountId && isSettled(o));
  return {
    count: matched.length,
    paisa: matched.reduce((sum, o) => sum + toPaisa(o.discount?.amount ?? 0), 0),
    lastAt: matched.length ? Math.max(...matched.map((o) => o.createdAt)) : null,
  };
}

/**
 * Register-wide redemption figures, counted over DISTINCT orders. Two coupons
 * pointing at the same rule therefore cannot count one ticket twice.
 */
export function redemptionTotals(
  coupons: Coupon[],
  orders: PosOrder[],
): { linkedCoupons: number; orders: number; paisa: number; perCoupon: Map<string, RedemptionStats> } {
  const linked = coupons.filter((c) => c.discountId);
  const perCoupon = new Map<string, RedemptionStats>();
  const seen = new Map<string, number>();
  let paisa = 0;
  for (const coupon of linked) {
    const stats = redemptionsFor(coupon, orders);
    perCoupon.set(coupon.id, stats);
    for (const o of orders) {
      if (o.discountId !== coupon.discountId || !isSettled(o)) continue;
      const key = orderKey(o);
      if (seen.has(key)) continue;
      seen.set(key, o.createdAt);
      paisa += toPaisa(o.discount?.amount ?? 0);
    }
  }
  return { linkedCoupons: linked.length, orders: seen.size, paisa, perCoupon };
}

/** How much of the cap is used, or null when the code is uncapped. */
export function capUsedPct(coupon: Coupon, stats: RedemptionStats): number | null {
  if (!coupon.maxUses) return null;
  return Math.min(100, Math.round((stats.count / coupon.maxUses) * 100));
}

/** The offer as the register and the till picker both show it. */
export function describeOffer(coupon: Coupon): string {
  return coupon.type === 'percentage' ? `${coupon.percent ?? 0}% off` : `${fromPaisa(coupon.fixedPaisa ?? 0)} off`;
}

/* --------------------------------- exports --------------------------------- */

export const getCoupons = () => state;

export function useCoupons(): CouponState {
  return useSyncExternalStore(subscribe, getCoupons, () => EMPTY);
}

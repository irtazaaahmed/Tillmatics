/**
 * FBR E-Invoice — the local submission register for point-of-sale invoices.
 *
 * Pakistan's Federal Board of Revenue requires POS invoices to be reported
 * digitally. There is NO live FBR API integration in this codebase, and this
 * module does not pretend there is: it builds the payload fields the board
 * expects, from REAL completed POS orders, and tracks each record's status in a
 * local register. Nothing here makes a network call; nothing here fabricates an
 * acknowledgement. The ids this store generates are local tracking ids, and the
 * UI says plainly that records stay local until a seller PIN/STN is configured.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, module-level state, cross-tab `storage` sync,
 * useSyncExternalStore for React, every sensitive write audited.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
// Type-only: the register must stay loadable by a plain-node check without
// booting the whole POS store, and PosOrder is the exact shape bound to.
import type { PosOrder } from '@/lib/pos-store';

const KEY = 'rms:einvoice';

/** Cap on retained records — same posture as the HACCP trail. */
const MAX_RECORDS = 5000;

export type EInvoiceStatus = 'pending' | 'queued' | 'accepted' | 'rejected' | 'retrying';

export interface EInvoiceLine {
  description: string;
  qty: number;
  rate: number;
  amount: number;
}

export interface EInvoiceRecord {
  id: string;
  /** The POS order this record was built from, by its order number + createdAt. */
  posOrderId: string;
  /** The invoice label as printed on the customer's receipt, e.g. "BP-00042". */
  invoiceNo: string;
  /** Snapshot of the seller identifiers at queue time. May be empty — that is
   *  the honest state of a venue that has not configured FBR yet. */
  sellerPin: string;
  sellerStn: string;
  amounts: { net: number; gst: number; gross: number };
  status: EInvoiceStatus;
  /** Epoch ms the record was created / last retried. */
  attemptedAt: number;
  /** Epoch ms the record reached a terminal accepted state. Null until then. */
  acknowledgedAt: number | null;
  errorCode: string | null;
  errorText: string | null;
  lines: EInvoiceLine[];
}

export interface FbrSettings {
  pin: string;
  stn: string;
}

interface EInvoiceState {
  settings: FbrSettings;
  records: EInvoiceRecord[];
}

/**
 * The documented identifier formats. An FBR NTN/PIN is issued as 7 digits, a
 * hyphen, and a check digit; the provincial/sales-tax registration number
 * follows the same printed pattern on receipts and returns here. Anything else
 * is a typing slip, and a wrong PIN on a submission is worse than none.
 */
export const FBR_PIN_PATTERN = /^\d{7}-\d$/;
export const FBR_STN_PATTERN = /^\d{7}-\d$/;

const EMPTY: EInvoiceState = { settings: { pin: '', stn: '' }, records: [] };

let state: EInvoiceState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): EInvoiceState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<EInvoiceState>(window.localStorage.getItem(KEY), EMPTY);
    const pin = typeof stored?.settings?.pin === 'string' ? stored.settings.pin : '';
    const stn = typeof stored?.settings?.stn === 'string' ? stored.settings.stn : '';
    return {
      settings: { pin, stn },
      records: Array.isArray(stored?.records) ? stored.records : [],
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

function commit(next: EInvoiceState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

/* -------------------------------- Money math ------------------------------- */

/**
 * Round to 2 decimal places (paisa) without float drift, half away from zero on
 * both sides. Why not plain Math.round: 1.005 * 100 is 100.49999999999999 in
 * binary, so Math.round drops a paisa that a shopkeeper charged; and
 * Math.round(-2.5) is -2, rounding refunds toward zero. So: (n * 100).toFixed(4)
 * neutralises the binary noise at a thousandth of a paisa (no real amount needs
 * more), then the absolute value is rounded and the sign is re-applied, so
 * ±x.005 always moves away from zero. Result is exact to the paisa.
 */
export function roundMoney(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const paisa = Number((n * 100).toFixed(4));
  const rounded = Math.round(Math.abs(paisa));
  return paisa < 0 ? -rounded / 100 : rounded / 100;
}

/* ------------------------------ State machine ------------------------------ */

/**
 * The legal transitions of the submission register:
 *   pending → queued → accepted | rejected
 *   rejected → retrying → accepted | rejected
 *   accepted is terminal — an accepted invoice is never re-opened or retried.
 * `ok` is the submission outcome; it decides the branch out of queued/retrying.
 * A retry of a rejected record is an operator action, so it ignores `ok`.
 * Returns null for an illegal request.
 */
export function nextStatus(status: EInvoiceStatus, ok: boolean): EInvoiceStatus | null {
  switch (status) {
    case 'pending': return 'queued';
    case 'queued': return ok ? 'accepted' : 'rejected';
    case 'rejected': return 'retrying';
    case 'retrying': return ok ? 'accepted' : 'rejected';
    case 'accepted': return null;
  }
}

/* -------------------------------- Payload ---------------------------------- */

export interface FbrPayload {
  sellerPin: string;
  sellerStn: string;
  invoiceNumber: string;
  invoiceDate: string;
  invoiceTime: string;
  currency: string;
  lineItems: EInvoiceLine[];
  taxableValue: number;
  taxAmount: number;
  grossTotal: number;
  /** A LOCAL tracking id generated by this register. It is not, and does not
   *  imitate, an FBR acknowledgement number. */
  localTrackingId: string;
}

/** Build the field map an FBR e-invoice submission expects from a record. */
export function buildFbrPayload(record: EInvoiceRecord, settings: FbrSettings): FbrPayload {
  const when = new Date(record.attemptedAt);
  const pad = (v: number) => String(v).padStart(2, '0');
  return {
    sellerPin: record.sellerPin || settings.pin,
    sellerStn: record.sellerStn || settings.stn,
    invoiceNumber: record.invoiceNo,
    invoiceDate: `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`,
    invoiceTime: `${pad(when.getHours())}:${pad(when.getMinutes())}:${pad(when.getSeconds())}`,
    currency: 'PKR',
    lineItems: record.lines,
    taxableValue: record.amounts.net,
    taxAmount: record.amounts.gst,
    grossTotal: record.amounts.gross,
    localTrackingId: record.id,
  };
}

/**
 * Human-readable problems with a payload, as data. Empty list means the record
 * is internally consistent and complete enough to sit in the queue.
 * `takenInvoiceNos` lets the caller (and the check) test the collision rule
 * without a store: any invoice number already in the register collides.
 */
export function validateFbrFields(payload: FbrPayload, takenInvoiceNos: string[] = []): string[] {
  const problems: string[] = [];
  if (!payload.sellerPin.trim()) problems.push('Seller PIN (NTN) is not configured.');
  else if (!FBR_PIN_PATTERN.test(payload.sellerPin.trim())) problems.push(`Seller PIN "${payload.sellerPin}" does not match the documented 7-digit + check-digit format (e.g. 1234567-8).`);
  if (!payload.sellerStn.trim()) problems.push('Seller STN is not configured.');
  else if (!FBR_STN_PATTERN.test(payload.sellerStn.trim())) problems.push(`Seller STN "${payload.sellerStn}" does not match the documented format (e.g. 1234567-8).`);
  for (const key of ['taxableValue', 'taxAmount', 'grossTotal'] as const) {
    if (payload[key] < 0) problems.push(`${key} is negative (${payload[key]}).`);
  }
  for (const line of payload.lineItems) {
    if (!line.description.trim()) problems.push('A line item has no description.');
    if (line.qty < 0) problems.push(`Line "${line.description}" has a negative quantity.`);
  }
  // A one-paisa difference is a rounding artefact; anything bigger means the
  // invoice does not reconcile, and a non-reconciling tax record must not sit
  // in the queue.
  if (Math.abs(roundMoney(payload.grossTotal) - roundMoney(payload.taxableValue + payload.taxAmount)) > 0.01) {
    problems.push(
      `Gross ${payload.grossTotal} does not equal taxable ${payload.taxableValue} + tax ${payload.taxAmount} ` +
      `(difference ${roundMoney(payload.grossTotal - payload.taxableValue - payload.taxAmount)}).`,
    );
  }
  if (takenInvoiceNos.includes(payload.invoiceNumber)) problems.push(`Invoice number ${payload.invoiceNumber} is already in the register.`);
  return problems;
}

/* ------------------------------- Store actions ----------------------------- */

/** The receipt's own label vocabulary (see components/cashier/ReceiptSlip.tsx). */
export function invoiceLabel(orderNumber: number): string {
  return `BP-${String(orderNumber).padStart(5, '0')}`;
}

/**
 * Build a record from a REAL completed POS order and put it in the register.
 * Amounts are derived so gross always equals net + gst to the paisa; if the
 * order's own total disagrees by more than a paisa, the queue is refused —
 * money errors in a tax screen are worse than no screen.
 */
export function queueInvoiceFromOrder(order: PosOrder): { ok: boolean; error?: string; id?: string } {
  if (order.status !== 'PAID') {
    return { ok: false, error: `Order ${invoiceLabel(order.orderNumber)} is not a settled PAID order (status: ${order.status}).` };
  }
  const invoiceNo = invoiceLabel(order.orderNumber);
  const posOrderId = order.id ?? `${order.orderNumber}-${order.createdAt}`;
  if (state.records.some((r) => r.posOrderId === posOrderId || r.invoiceNo === invoiceNo)) {
    return { ok: false, error: `${invoiceNo} is already in the register — an invoice number may be reported only once.` };
  }

  const discountAmount = order.discount?.amount ?? 0;
  const net = roundMoney((order.subtotal ?? 0) - discountAmount + (order.deliveryFee ?? 0));
  const gst = roundMoney(order.tax?.amount ?? 0);
  const gross = roundMoney(net + gst);
  if (Math.abs(gross - roundMoney(order.total)) > 0.01) {
    return {
      ok: false,
      error: `${invoiceNo} does not reconcile: order total ${order.total}, but net ${net} + GST ${gst} = ${gross}. Nothing was queued.`,
    };
  }

  const lines: EInvoiceLine[] = (order.items ?? []).map((item) => ({
    description: item.name,
    qty: item.quantity,
    rate: roundMoney(item.price),
    amount: roundMoney(item.total ?? item.price * item.quantity),
  }));
  if (discountAmount > 0) {
    lines.push({ description: 'Discount', qty: 1, rate: -roundMoney(discountAmount), amount: -roundMoney(discountAmount) });
  }

  const configured = !!state.settings.pin && !!state.settings.stn;
  const now = Date.now();
  const record: EInvoiceRecord = {
    id: `einv-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    posOrderId,
    invoiceNo,
    sellerPin: state.settings.pin,
    sellerStn: state.settings.stn,
    amounts: { net, gst, gross },
    status: configured ? 'queued' : 'pending',
    attemptedAt: now,
    acknowledgedAt: null,
    errorCode: null,
    errorText: null,
    lines,
  };
  commit({ ...state, records: [record, ...state.records].slice(0, MAX_RECORDS) });
  logActivity('Queued an FBR e-invoice record', `${invoiceNo} · ${gross} PKR · ${record.status}`, {
    module: 'administration',
    severity: 'info',
  });
  return { ok: true, id: record.id };
}

function move(id: string, to: EInvoiceStatus, patch: Partial<EInvoiceRecord>): { ok: boolean; error?: string } {
  const found = state.records.find((r) => r.id === id);
  if (!found) return { ok: false, error: 'Unknown e-invoice record' };
  const from = found.status;
  if (nextStatus(from, to === 'accepted') !== to) {
    return { ok: false, error: `Cannot move a ${from} record to ${to}.` };
  }
  commit({
    ...state,
    records: state.records.map((r) => (r.id === id ? { ...r, ...patch, status: to } : r)),
  });
  return { ok: true };
}

/**
 * Terminal seams for a future real connector. Nothing calls these today —
 * there is no live FBR integration, and inventing an accepted state would put
 * a false compliance claim in the register.
 */
export function markAccepted(id: string): { ok: boolean; error?: string } {
  const out = move(id, 'accepted', { acknowledgedAt: Date.now(), errorCode: null, errorText: null });
  if (out.ok) logActivity('Marked an FBR e-invoice accepted', id, { module: 'administration', severity: 'success' });
  return out;
}

export function markRejected(id: string, errorCode: string, errorText: string): { ok: boolean; error?: string } {
  const out = move(id, 'rejected', { errorCode: errorCode.trim() || 'LOCAL', errorText: errorText.trim() || 'No reason recorded.' });
  if (out.ok) logActivity('Marked an FBR e-invoice rejected', `${id} · ${errorCode}`, { module: 'administration', severity: 'warning' });
  return out;
}

/** Re-queue a FAILED invoice. An accepted invoice is never retried. */
export function retryInvoice(id: string): { ok: boolean; error?: string } {
  const found = state.records.find((r) => r.id === id);
  if (!found) return { ok: false, error: 'Unknown e-invoice record' };
  if (found.status === 'accepted') return { ok: false, error: `${found.invoiceNo} is accepted and final — it cannot be retried.` };
  if (found.status !== 'rejected') return { ok: false, error: `Only rejected invoices can be retried (this one is ${found.status}).` };
  const configured = !!state.settings.pin && !!state.settings.stn;
  commit({
    ...state,
    records: state.records.map((r) =>
      r.id === id
        ? { ...r, status: configured ? 'retrying' : 'pending', attemptedAt: Date.now(), errorCode: null, errorText: null }
        : r,
    ),
  });
  logActivity('Retried an FBR e-invoice record', found.invoiceNo, { module: 'administration', severity: 'warning' });
  return { ok: true };
}

/** Save the seller identifiers. Malformed values are refused, not stored. */
export function setFbrSettings(pin: string, stn: string): { ok: boolean; error?: string } {
  const nextPin = pin.trim();
  const nextStn = stn.trim();
  if (!FBR_PIN_PATTERN.test(nextPin)) return { ok: false, error: 'Seller PIN must be the documented format: 7 digits, hyphen, check digit (e.g. 1234567-8).' };
  if (!FBR_STN_PATTERN.test(nextStn)) return { ok: false, error: 'Seller STN must be the documented format: 7 digits, hyphen, check digit (e.g. 1234567-8).' };
  commit({ ...state, settings: { pin: nextPin, stn: nextStn } });
  logActivity('Configured FBR e-invoice seller details', `PIN ${nextPin} · STN ${nextStn}`, {
    module: 'administration',
    severity: 'critical',
  });
  return { ok: true };
}

/** Records move from pending to queued once the seller details are configured. */
export function requeuePending(): number {
  if (!state.settings.pin || !state.settings.stn) return 0;
  let moved = 0;
  commit({
    ...state,
    records: state.records.map((r) => {
      if (r.status !== 'pending') return r;
      moved += 1;
      return { ...r, status: 'queued' as EInvoiceStatus, sellerPin: state.settings.pin, sellerStn: state.settings.stn };
    }),
  });
  if (moved) logActivity('Re-queued pending FBR e-invoices', `${moved} records`, { module: 'administration', severity: 'info' });
  return moved;
}

export const getEInvoice = () => state;

export function useEInvoice(): EInvoiceState {
  return useSyncExternalStore(subscribe, getEInvoice, () => EMPTY);
}

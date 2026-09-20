'use client';

/**
 * Shared CRM & Credit Ledger Store for BistroOS.
 *
 * Provides a single source of truth for:
 * - Customer profiles & segments
 * - Customer credit ledgers (Udhaar tracking)
 * - Order & food consumption history per customer
 * - Real-time linkage between Cashier (Dine-In & Delivery) and CRM module
 */

import { useState, useEffect } from 'react';
import { actorName } from '@/lib/session-store';

/* ---------------------------------- Types --------------------------------- */

export type SegmentType = 'VIP' | 'Regular' | 'New' | 'At Risk' | 'Lost' | 'Corporate' | 'Family' | 'Custom';
export type CustomerStatus = 'Active' | 'Inactive' | 'Blacklisted';

export interface Customer {
  id: number;
  name: string;
  email: string;
  phone: string;
  avatar: string;
  dateOfBirth: string | null;
  anniversary: string | null;
  address: string;
  city: string;
  zipCode: string;
  segment: SegmentType;
  totalOrders: number;
  totalSpent: number;
  averageOrderValue: number;
  lastOrderDate: string | null;
  lastVisitDate: string | null;
  favoriteItems: string[];
  dietaryPreferences: string[];
  allergies: string[];
  creditBalance: number;
  creditLimit: number;
  loyaltyPoints: number;
  referralCount: number;
  notes: string;
  tags: string[];
  createdAt: string;
  status: CustomerStatus;
}

export type CreditType =
  | 'Credit Added'
  | 'Credit Used'
  | 'Payment Received'
  | 'Refund Issued'
  | 'Adjustment';

export interface CreditTransaction {
  id: number;
  customerId: number;
  date: string;
  type: CreditType;
  amount: number;
  balanceAfter: number;
  description: string;
  orderId: number | null;
  staffName: string;
}

export type SegmentDefType =
  | 'VIP'
  | 'Regular'
  | 'New'
  | 'At Risk'
  | 'Lost'
  | 'Corporate'
  | 'Family'
  | 'Custom';

export interface SegmentRule {
  field:
    | 'totalSpent'
    | 'totalOrders'
    | 'lastOrderDate'
    | 'averageOrderValue'
    | 'loyaltyPoints'
    | 'city'
    | 'tags';
  operator: '>' | '<' | '>=' | '<=' | '==' | 'contains';
  value: string | number;
}

export interface Segment {
  id: number;
  name: string;
  type: SegmentDefType;
  description: string;
  criteria: string;
  customerCount: number;
  totalRevenue: number;
  avgOrderValue: number;
  color: string;
  autoAssign: boolean;
  rules: SegmentRule[];
}

export type FeedbackCategory =
  | 'Food Quality'
  | 'Service'
  | 'Ambiance'
  | 'Delivery'
  | 'Value'
  | 'Overall';
export type Sentiment = 'Positive' | 'Neutral' | 'Negative';

export interface Feedback {
  id: number;
  customerId: number;
  customerName: string;
  orderId: string | null;
  date: string;
  rating: number;
  category: FeedbackCategory;
  comment: string;
  sentiment: Sentiment;
  isPublic: boolean;
  response: string | null;
  respondedBy: string | null;
  respondedAt: string | null;
  helpful: number;
}

export type ComplaintCategory =
  | 'Food Quality'
  | 'Service'
  | 'Delivery'
  | 'Billing'
  | 'Hygiene'
  | 'Other';
export type Priority = 'Low' | 'Medium' | 'High' | 'Critical';
export type ComplaintStatus =
  | 'Open'
  | 'In Progress'
  | 'Resolved'
  | 'Escalated'
  | 'Closed';

export interface Complaint {
  id: number;
  customerId: number;
  customerName: string;
  orderId: string | null;
  date: string;
  category: ComplaintCategory;
  priority: Priority;
  status: ComplaintStatus;
  subject: string;
  description: string;
  assignedTo: string | null;
  resolution: string | null;
  resolvedAt: string | null;
  compensation: number;
  followUpDate: string | null;
}

/* ------------------------------- Seed Data -------------------------------- */

/**
 * The seed scaffold stays wired into `loadState()` so a fresh install still
 * flows through the same seeding path as any future import/seed source — but
 * the seeds themselves are EMPTY. The CRM sub-tabs (Customers, Segments,
 * Credit Ledger, Feedback, Complaints) render real records only; the demo rows
 * that used to be defined here have been removed.
 */
const SEED_CUSTOMERS: Customer[] = [];
const SEED_SEGMENTS: Segment[] = [];
const SEED_CREDIT: CreditTransaction[] = [];
const SEED_FEEDBACK: Feedback[] = [];
const SEED_COMPLAINTS: Complaint[] = [];

/* ----------------------------- Store & State ------------------------------ */

interface CrmState {
  customers: Customer[];
  segments: Segment[];
  creditTransactions: CreditTransaction[];
  feedback: Feedback[];
  complaints: Complaint[];
}

const STORAGE_KEY = 'bistro_crm_state_v1';

/**
 * One-time purge marker. A device that used the app before the demo seed was
 * deleted still holds those rows in `localStorage`, and `loadState()` prefers a
 * persisted blob over the (now empty) seeds — so the marker below forces the
 * purge to run exactly once per device. Same pattern as SHIFT_SEED_KEY in
 * lib/pos-store.ts: a later deliberate deletion is never re-applied on reload.
 */
const SEED_MARKER_KEY = 'bistro_crm_seed';
const SEED_MARKER_VERSION = 'demo-rows-and-segments-purged';

/**
 * Identities that only ever shipped in the deleted demo seed, matched on the
 * EXACT email or phone. Deliberately not matched on name: the seed's
 * `Customer (...4708)` rows share the naming `upsertCustomer` generates for
 * real walk-ins, so a name pattern would delete real customers.
 */
const DEMO_CUSTOMER_EMAILS = new Set([
  'john@email.com',
  'jane@email.com',
  'mike@email.com',
  'sarah@email.com',
  'tom@email.com',
  'anna@email.com',
  'robert@email.com',
  'maria@email.com',
  'alex@email.com',
  'nina@email.com',
  'chris@email.com',
  'emma@email.com',
  'daniel@email.com',
  'lisa@email.com',
  'james@email.com',
  'customer4708@email.com',
  'customer4567@email.com',
]);

const DEMO_CUSTOMER_PHONES = new Set([
  '+15550101',
  '+15550102',
  '+15550103',
  '+15550104',
  '+15550105',
  '+15550106',
  '+15550107',
  '+15550108',
  '+15550109',
  '+15550110',
  '+15550111',
  '+15550112',
  '+15550113',
  '+15550114',
  '+15550115',
  '03164604708',
  '03001234567',
]);

function isDemoCustomer(c: Customer): boolean {
  return (
    DEMO_CUSTOMER_EMAILS.has((c.email || '').trim().toLowerCase()) ||
    DEMO_CUSTOMER_PHONES.has((c.phone || '').trim())
  );
}

/**
 * The five segments that shipped in the deleted demo seed, matched on the
 * exact name+description pair: a real segment a user later names "VIP" or
 * "New" carries their own description and must survive the purge.
 */
const DEMO_SEGMENT_SIGNS = new Set([
  'At Risk|Declining visit frequency',
  'Corporate|Business clients',
  'New|First-time or recent customers',
  'Regular|Consistent repeat customers',
  'VIP|High-value loyal customers',
]);

function isDemoSegment(s: Segment): boolean {
  return DEMO_SEGMENT_SIGNS.has(`${s.name}|${s.description}`);
}

/**
 * Strip every row that shipped in the deleted demo seed. Credit / feedback /
 * complaint rows are demo-only when they point at a demo customer, so they go
 * too rather than linger as orphans referencing a customer that no longer
 * exists. Returns `loaded` untouched when there is nothing to purge.
 */
function purgeDemoRows(loaded: CrmState): CrmState {
  const demoIds = new Set(loaded.customers.filter(isDemoCustomer).map((c) => c.id));
  const hasDemoSegments = loaded.segments.some(isDemoSegment);
  if (demoIds.size === 0 && !hasDemoSegments) return loaded;
  return {
    customers: loaded.customers.filter((c) => !demoIds.has(c.id)),
    segments: loaded.segments.filter((s) => !isDemoSegment(s)),
    creditTransactions: loaded.creditTransactions.filter((t) => !demoIds.has(t.customerId)),
    feedback: loaded.feedback.filter((f) => !demoIds.has(f.customerId)),
    complaints: loaded.complaints.filter((c) => !demoIds.has(c.customerId)),
  };
}

function loadState(): CrmState {
  if (typeof window === 'undefined') {
    return {
      customers: SEED_CUSTOMERS,
      segments: SEED_SEGMENTS,
      creditTransactions: SEED_CREDIT,
      feedback: SEED_FEEDBACK,
      complaints: SEED_COMPLAINTS,
    };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const loaded: CrmState = {
        customers: Array.isArray(parsed.customers) ? parsed.customers : SEED_CUSTOMERS,
        segments: Array.isArray(parsed.segments) ? parsed.segments : SEED_SEGMENTS,
        creditTransactions: Array.isArray(parsed.creditTransactions) ? parsed.creditTransactions : SEED_CREDIT,
        feedback: Array.isArray(parsed.feedback) ? parsed.feedback : SEED_FEEDBACK,
        complaints: Array.isArray(parsed.complaints) ? parsed.complaints : SEED_COMPLAINTS,
      };
      if (localStorage.getItem(SEED_MARKER_KEY) !== SEED_MARKER_VERSION) {
        const cleaned = purgeDemoRows(loaded);
        localStorage.setItem(SEED_MARKER_KEY, SEED_MARKER_VERSION);
        // The marker stops this purge from re-running, so the cleaned blob has
        // to replace the stale one NOW — otherwise the demo rows it just dropped
        // would simply load again on the next visit.
        localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
        return cleaned;
      }
      return loaded;
    }
  } catch (err) {
    console.error('[crm-store] Failed to load from localStorage:', err);
  }
  return {
    customers: SEED_CUSTOMERS,
    segments: SEED_SEGMENTS,
    creditTransactions: SEED_CREDIT,
    feedback: SEED_FEEDBACK,
    complaints: SEED_COMPLAINTS,
  };
}

let state: CrmState = loadState();
const listeners = new Set<() => void>();

function emit() {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.error('[crm-store] Failed to save to localStorage:', err);
    }
  }
  listeners.forEach((l) => l());
}

/* --------------------------------- Helpers -------------------------------- */

export function normalizePhone(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw.replace(/[^0-9+]/g, '').trim();
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return 'CU';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function computeSegment(totalSpent: number, totalOrders: number, existingSegment: SegmentType): SegmentType {
  if (existingSegment === 'Corporate' || existingSegment === 'Family' || existingSegment === 'Custom') {
    return existingSegment;
  }
  if (totalSpent >= 2000 || totalOrders >= 30) return 'VIP';
  if (totalOrders >= 5 || totalSpent >= 500) return 'Regular';
  return 'New';
}

/* ----------------------------- Selectors / APIs ---------------------------- */

export function getCustomers(): Customer[] {
  return state.customers;
}

export function getCustomerById(id: number): Customer | undefined {
  return state.customers.find((c) => c.id === id);
}

export function findCustomerByPhone(phone: string): Customer | undefined {
  const norm = normalizePhone(phone);
  if (!norm || norm.length < 3) return undefined;
  return state.customers.find((c) => {
    const cNorm = normalizePhone(c.phone);
    return cNorm === norm || cNorm.endsWith(norm) || norm.endsWith(cNorm);
  });
}

export function searchCustomers(query: string): Customer[] {
  const q = query.trim().toLowerCase();
  if (!q) return state.customers;
  const qNorm = normalizePhone(q);
  const qDigits = q.replace(/\D/g, '');
  return state.customers.filter((c) => {
    const nameMatch = c.name.toLowerCase().includes(q);
    const emailMatch = c.email.toLowerCase().includes(q);
    const cDigits = c.phone.replace(/\D/g, '');
    const phoneMatch =
      (qNorm && normalizePhone(c.phone).includes(qNorm)) ||
      (qDigits.length >= 3 && cDigits.includes(qDigits));
    return nameMatch || emailMatch || phoneMatch;
  });
}

export function getCreditTransactions(): CreditTransaction[] {
  return state.creditTransactions;
}

export function getSegments(): Segment[] {
  return state.segments;
}

export function getFeedback(): Feedback[] {
  return state.feedback;
}

export function getComplaints(): Complaint[] {
  return state.complaints;
}

/* -------------------------------- Mutations ------------------------------- */

export function upsertCustomer(input: Partial<Customer> & { phone: string; name?: string }): Customer {
  const phone = input.phone.trim();
  const existing = findCustomerByPhone(phone);
  const now = new Date().toISOString().split('T')[0];

  if (existing) {
    const updated: Customer = {
      ...existing,
      ...input,
      name: input.name?.trim() || existing.name,
      phone: phone || existing.phone,
      address: input.address !== undefined ? input.address : existing.address,
      avatar: getInitials(input.name || existing.name),
    };
    state.customers = state.customers.map((c) => (c.id === existing.id ? updated : c));
    emit();
    return updated;
  }

  const nextId = state.customers.length > 0 ? Math.max(...state.customers.map((c) => c.id)) + 1 : 1;
  const suffix = phone.length >= 4 ? phone.slice(-4) : phone || String(nextId);
  const displayName = input.name?.trim() || `Customer (...${suffix})`;
  const newCustomer: Customer = {
    id: nextId,
    name: displayName,
    email: input.email || '',
    phone: phone,
    avatar: getInitials(displayName),
    dateOfBirth: input.dateOfBirth || null,
    anniversary: input.anniversary || null,
    address: input.address || '',
    city: input.city || '',
    zipCode: input.zipCode || '',
    segment: input.segment || 'New',
    totalOrders: input.totalOrders || 0,
    totalSpent: input.totalSpent || 0,
    averageOrderValue: input.averageOrderValue || 0,
    lastOrderDate: input.lastOrderDate || now,
    lastVisitDate: input.lastVisitDate || now,
    favoriteItems: input.favoriteItems || [],
    dietaryPreferences: input.dietaryPreferences || [],
    allergies: input.allergies || [],
    creditBalance: input.creditBalance || 0,
    creditLimit: input.creditLimit ?? 10000,
    loyaltyPoints: input.loyaltyPoints || 0,
    referralCount: input.referralCount || 0,
    notes: input.notes || 'Created via POS',
    tags: input.tags || [],
    createdAt: now,
    status: input.status || 'Active',
  };

  state.customers = [newCustomer, ...state.customers];
  emit();
  return newCustomer;
}

export function updateCustomer(id: number, patch: Partial<Customer>): Customer | undefined {
  const existing = state.customers.find((c) => c.id === id);
  if (!existing) return undefined;
  const updated: Customer = {
    ...existing,
    ...patch,
    avatar: patch.name ? getInitials(patch.name) : existing.avatar,
  };
  state.customers = state.customers.map((c) => (c.id === id ? updated : c));
  emit();
  return updated;
}

export function deleteCustomer(id: number) {
  state.customers = state.customers.filter((c) => c.id !== id);
  state.creditTransactions = state.creditTransactions.filter((t) => t.customerId !== id);
  // Drop the customer's feedback/complaints too so no tab shows rows for a
  // customer that no longer exists (same dependency sweep the demo purge does).
  state.feedback = state.feedback.filter((f) => f.customerId !== id);
  state.complaints = state.complaints.filter((c) => c.customerId !== id);
  emit();
}

export function addCreditTransaction(input: {
  customerId: number;
  type: CreditType;
  amount: number;
  description: string;
  orderId?: number | null;
  staffName?: string;
}): CreditTransaction | undefined {
  const customer = state.customers.find((c) => c.id === input.customerId);
  if (!customer) return undefined;
  // Blacklisted customers are blocked from NEW credit (debt), but must still be
  // able to pay off what they already owe — otherwise the debt freezes forever.
  if (customer.status === 'Blacklisted' && input.type !== 'Payment Received') return undefined;

  // Sign convention per type:
  // creditBalance < 0: Customer owes money (debt / credit used)
  // creditBalance > 0: Customer has prepaid credit
  // 'Credit Used': Reduces balance (more negative / deeper debt) -> -Math.abs(amount)
  // 'Payment Received': Increases balance (pays off debt / adds prepaid) -> +Math.abs(amount)
  // 'Credit Added': Increases balance (prepaid/loyalty credit) -> +Math.abs(amount)
  // 'Refund Issued': Increases balance -> +Math.abs(amount)
  // 'Adjustment': Direct signed delta
  const signedDelta =
    input.type === 'Credit Used'      ? -Math.abs(input.amount) :
    input.type === 'Payment Received' ? Math.abs(input.amount) :
    input.type === 'Credit Added'     ? Math.abs(input.amount) :
    input.type === 'Refund Issued'    ? Math.abs(input.amount) :
    input.amount;

  const newBalance = +(customer.creditBalance + signedDelta).toFixed(2);
  if (newBalance < -customer.creditLimit) return undefined;

  const nextId = state.creditTransactions.length > 0
    ? Math.max(...state.creditTransactions.map((t) => t.id)) + 1
    : 1;

  const txn: CreditTransaction = {
    id: nextId,
    customerId: customer.id,
    date: new Date().toISOString().split('T')[0],
    type: input.type,
    amount: signedDelta,
    balanceAfter: newBalance,
    description: input.description,
    orderId: input.orderId ?? null,
    staffName: input.staffName || actorName(),
  };

  state.creditTransactions = [txn, ...state.creditTransactions];
  state.customers = state.customers.map((c) =>
    c.id === customer.id ? { ...c, creditBalance: newBalance } : c,
  );
  emit();
  return txn;
}

/**
 * Record a completed order against a customer.
 * - Auto-creates or finds the customer by phone.
 * - Increments totalOrders and totalSpent.
 * - Recalculates averageOrderValue and updates favorite items from real quantities.
 * - Recalculates auto-assigned segment.
 */
export function recordCustomerOrder(order: {
  orderNumber: number;
  phone?: string;
  customerName?: string;
  address?: string;
  total: number;
  credit?: number;
  items: { name: string; quantity: number }[];
  orderType?: string;
  staffName?: string;
}): Customer | undefined {
  const phone = normalizePhone(order.phone);
  if (!phone) return undefined;

  // 1. Find or create customer
  let customer = findCustomerByPhone(phone);
  if (!customer) {
    const suffix = phone.length >= 4 ? phone.slice(-4) : phone;
    const defaultName = (order.customerName && !order.customerName.startsWith('Customer'))
      ? order.customerName.trim()
      : `Customer ...${suffix}`;
    customer = upsertCustomer({
      phone: order.phone || phone,
      name: defaultName,
      address: order.address || undefined,
      notes: `First ordered via POS (${order.orderType || 'till'})`,
    });
  } else if (order.customerName && (!customer.name || customer.name.startsWith('Customer'))) {
    // Enrich previously anonymous customer
    customer = updateCustomer(customer.id, {
      name: order.customerName,
      address: order.address || customer.address,
    })!;
  }

  const today = new Date().toISOString().split('T')[0];
  const newTotalOrders = customer.totalOrders + 1;
  const newTotalSpent = +(customer.totalSpent + (order.total || 0)).toFixed(2);
  const newAov = +(newTotalSpent / newTotalOrders).toFixed(2);

  // Update favorite items with ordered quantities
  const itemCounts = new Map<string, number>();
  customer.favoriteItems.forEach((f) => itemCounts.set(f, 5)); // give existing favorites initial baseline
  order.items.forEach((it) => {
    if (it.name) {
      itemCounts.set(it.name, (itemCounts.get(it.name) ?? 0) + (it.quantity || 1));
    }
  });
  const updatedFavorites = Array.from(itemCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map((e) => e[0]);

  const updatedSegment = computeSegment(newTotalSpent, newTotalOrders, customer.segment);

  const updatedCustomer: Customer = {
    ...customer,
    totalOrders: newTotalOrders,
    totalSpent: newTotalSpent,
    averageOrderValue: newAov,
    lastOrderDate: today,
    lastVisitDate: today,
    favoriteItems: updatedFavorites,
    segment: updatedSegment,
    // Loyalty points are earned on collected money only — an order fully on
    // credit earns nothing until it's paid (points are not re-awarded on the
    // later settlement; that's the deliberate ceiling of this simplification).
    loyaltyPoints: customer.loyaltyPoints + Math.floor(Math.max(0, order.total - (order.credit ?? 0))),
  };

  state.customers = state.customers.map((c) => (c.id === customer!.id ? updatedCustomer : c));
  emit();

  // If order carries credit (unpaid amount), automatically record credit usage
  if (order.credit && order.credit > 0) {
    recordCreditUsedOnOrder(customer.id, order.orderNumber, order.credit, order.staffName || 'Cashier');
  }

  return state.customers.find((c) => c.id === customer!.id) ?? updatedCustomer;
}

/**
 * Reverse an order from a customer's record (e.g. on order cancellation or reversal).
 */
export function reverseCustomerOrder(order: {
  orderNumber: number;
  phone?: string;
  total: number;
  credit?: number;
  staffName?: string;
}): Customer | undefined {
  const phone = normalizePhone(order.phone);
  if (!phone) return undefined;

  const customer = findCustomerByPhone(phone);
  if (!customer) return undefined;

  // Idempotency guard: a second reversal of the same order must not
  // double-refund stats or double-credit the ledger.
  const alreadyReversed = state.creditTransactions.some(
    (t) => t.orderId === order.orderNumber && t.type === 'Adjustment' && t.description.endsWith('reversed'),
  );
  if (alreadyReversed) return customer;

  const newTotalOrders = Math.max(0, customer.totalOrders - 1);
  const newTotalSpent = Math.max(0, +(customer.totalSpent - (order.total || 0)).toFixed(2));
  const newAov = newTotalOrders > 0 ? +(newTotalSpent / newTotalOrders).toFixed(2) : 0;

  const updatedSegment = computeSegment(newTotalSpent, newTotalOrders, customer.segment);

  const updatedCustomer: Customer = {
    ...customer,
    totalOrders: newTotalOrders,
    totalSpent: newTotalSpent,
    averageOrderValue: newAov,
    segment: updatedSegment,
    // Claw back only the loyalty that was actually awarded at sale time —
    // credited orders earned points on (total - credit), so reversal must
    // subtract the same amount, not the full total.
    loyaltyPoints: Math.max(0, customer.loyaltyPoints - Math.floor(Math.max(0, (order.total || 0) - (order.credit ?? 0)))),
  };

  state.customers = state.customers.map((c) => (c.id === customer.id ? updatedCustomer : c));
  emit();

  if (order.credit && order.credit > 0) {
    addCreditTransaction({
      customerId: customer.id,
      type: 'Adjustment',
      amount: Math.abs(order.credit),
      description: `Order #${order.orderNumber} reversed`,
      orderId: order.orderNumber,
      staffName: order.staffName || actorName(),
    });
  }

  return state.customers.find((c) => c.id === customer.id) ?? updatedCustomer;
}

export function setFeedbackList(updater: (prev: Feedback[]) => Feedback[]) {
  state.feedback = updater(state.feedback);
  emit();
}

export function setComplaintsList(updater: (prev: Complaint[]) => Complaint[]) {
  state.complaints = updater(state.complaints);
  emit();
}

export function setSegmentsList(updater: (prev: Segment[]) => Segment[]) {
  state.segments = updater(state.segments);
  emit();
}

/* --------------------------- FIFO credit allocation ------------------------- */

/** Minimal order shape the FIFO walker needs. PosOrder from pos-store satisfies
 *  this structurally; we type the param as this so the walker stays in crm-store
 *  without a circular import. */
export interface FifoOrder {
  orderNumber: number;
  createdAt?: number;
  total: number;
  credit?: number;
  cash?: number;
  card?: number;
  online?: number;
  paidCredit?: number;
  status: string;
  phone?: string;
  customerPhone?: string;
  customer?: { phone?: string };
}

export interface FifoAllocation {
  orderNumber: number;
  amountApplied: number;
  resultingStatus: 'PAID' | 'PARTIAL';
}

export interface FifoResult<T extends FifoOrder = FifoOrder> {
  updatedOrders: T[];
  allocations: FifoAllocation[];
  excess: number;
}

/** Normalize a phone to digits-only so two orders with the same number in
 *  different formats (e.g. "0300-1234567" vs "03001234567") still match. */
function digits(s?: string | null): string {
  return (s || '').replace(/\D/g, '');
}

function remainingOf(o: FifoOrder): number {
  if (typeof o.credit === 'number') return Math.max(0, o.credit);
  const paid =
    (o.paidCredit ?? 0) +
    (o.cash ?? 0) +
    (o.card ?? 0) +
    (o.online ?? 0);
  return Math.max(0, (o.total ?? 0) - paid);
}

const FIFO_SKIP_STATUSES = new Set(['CANCELLED', 'REVERSED', 'REFUNDED', 'PAID']);

/**
 * Distribute a payment across a customer's outstanding credited orders,
 * oldest-first. Returns the mutated orders array plus a breakdown the caller
 * can use to build a ledger description. Doesn't write to the pos-store — the
 * caller is expected to push `updatedOrders` back through `setOrders`. This
 * keeps crm-store and pos-store decoupled (separate module-state singletons)
 * and the walker pure: same input, same output, easy to test.
 */
export function allocatePaymentToFifo<T extends FifoOrder>(
  orders: T[],
  customerPhone: string,
  amount: number,
): FifoResult<T> {
  if (amount <= 0) return { updatedOrders: orders, allocations: [], excess: 0 };
  const phoneKey = digits(customerPhone);
  if (!phoneKey) return { updatedOrders: orders, allocations: [], excess: amount };

  const isTarget = (o: FifoOrder) => {
    const phones = [
      o.customerPhone,
      o.phone,
      o.customer?.phone,
      (o as any).takeawayPhone,
      (o as any).dineInPhone,
      (o as any).deliveryPhone,
    ];
    return phones.some((item) => {
      const p = digits(item);
      if (!p) return false;
      if (p === phoneKey) return true;
      // Fuzzy suffix match only for long-enough numbers — a short fragment
      // (e.g. "1234") would otherwise allocate payments to a stranger's orders.
      const shorter = Math.min(p.length, phoneKey.length);
      return shorter >= 7 && (p.endsWith(phoneKey) || phoneKey.endsWith(p));
    });
  };

  const candidates = orders
    .filter((o) => !FIFO_SKIP_STATUSES.has(o.status) && isTarget(o))
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));

  if (candidates.length === 0) {
    return { updatedOrders: orders, allocations: [], excess: amount };
  }

  const allocations: FifoAllocation[] = [];
  let remaining = amount;
  const settled = new Set<number>();

  for (const o of candidates) {
    if (remaining <= 0) break;
    const owed = remainingOf(o);
    if (owed <= 0) continue;
    const applied = Math.min(owed, remaining);
    remaining = +(remaining - applied).toFixed(2);
    settled.add(o.orderNumber);
    allocations.push({
      orderNumber: o.orderNumber,
      amountApplied: applied,
      resultingStatus: applied >= owed ? 'PAID' : 'PARTIAL',
    });
  }

  if (allocations.length === 0) {
    return { updatedOrders: orders, allocations: [], excess: amount };
  }

  const updatedOrders = orders.map((o) => {
    const a = allocations.find((x) => x.orderNumber === o.orderNumber);
    if (!a) return o;
    const newCredit = Math.max(0, remainingOf(o) - a.amountApplied);
    return {
      ...o,
      credit: newCredit,
      paidCredit: (o.paidCredit ?? 0) + a.amountApplied,
      status: a.resultingStatus,
    } as T;
  });

  return { updatedOrders, allocations, excess: +remaining.toFixed(2) };
}

/** Result of a bulk bill settlement: the mutated orders (caller writes them
 *  back to whichever store it owns) plus whether any order was settled. */
export interface BillSettlement<T extends FifoOrder = FifoOrder> {
  result: FifoResult<T>;
  settled: boolean;
}

/**
 * Pay a customer's whole outstanding bill: FIFO-allocate `amount` across their
 * credited orders and write the matching ledger rows (one "Payment Received"
 * describing the settled orders, plus a "Credit Added" row for any excess).
 * Shared by the CRM Credit Ledger tab, the Order History credit drawer and the
 * cashier credit drawer so every bulk-payment path behaves identically.
 * Does NOT write orders anywhere — the caller pushes `result.updatedOrders`
 * back through its own store setter.
 */
export function settleCustomerBill<T extends FifoOrder>(input: {
  customerId: number;
  orders: T[];
  amount: number;
  staffName?: string;
  description?: string;
}): BillSettlement<T> {
  const { customerId, orders, amount, staffName = actorName(), description } = input;
  const customer = state.customers.find((c) => c.id === customerId);
  const phone = customer ? normalizePhone(customer.phone) : '';
  const rs = (n: number) => `Rs ${n.toLocaleString('en-US')}`;

  if (phone && amount > 0) {
    const result = allocatePaymentToFifo(orders, phone, amount);
    if (result.allocations.length > 0) {
      const summary = result.allocations
        .map((a) => `#${a.orderNumber} ${a.resultingStatus} (${rs(a.amountApplied)})`)
        .join(', ');
      const n = result.allocations.length;
      const finalDescription =
        description && description !== 'Payment Received'
          ? `${description} — settled ${n} order${n === 1 ? '' : 's'}: ${summary}`
          : `Settled ${n} order${n === 1 ? '' : 's'}: ${summary}`;
      addCreditTransaction({
        customerId,
        type: 'Payment Received',
        amount,
        description: finalDescription,
        orderId: null,
        staffName,
      });
      // Excess payment becomes positive credit (prepaid).
      if (result.excess > 0) {
        addCreditTransaction({
          customerId,
          type: 'Credit Added',
          amount: result.excess,
          description: 'Bulk payment overage — prepaid credit',
          orderId: null,
          staffName,
        });
      }
      return { result, settled: true };
    }
  }

  // Nothing to settle — the payment becomes balance-only prepaid credit.
  const noop: FifoResult<T> = { updatedOrders: orders, allocations: [], excess: amount };
  if (amount > 0) {
    addCreditTransaction({
      customerId,
      type: 'Credit Added',
      amount,
      description: description || 'Payment without outstanding orders',
      orderId: null,
      staffName,
    });
  }
  return { result: noop, settled: false };
}

/**
 * Record a "Credit Used" transaction for a specific order. Used by any
 * future per-order Pay Now button (or by callers that flip an order to
 * CREDITED outside the FIFO walker). Does not mutate the order's status —
 * that's the caller's job — only appends a ledger row and reduces the
 * customer's credit balance by `amount`.
 */
export function recordCreditUsedOnOrder(
  customerId: number,
  orderNumber: number,
  amount: number,
  staffName: string = actorName(),
): CreditTransaction | undefined {
  if (amount <= 0) return undefined;
  const customer = state.customers.find((c) => c.id === customerId);
  // ponytail: the credit limit is auto-raised to fit order-credit conversions.
  // Deliberate: rejecting here would flip orders to CREDITED with no ledger row
  // (balance/order drift), which is worse than a soft limit. Bounded: raises
  // only high enough to fit `amount`, floor 10000. Upgrade path: manager
  // approval prompt before raising.
  if (customer && customer.creditLimit < Math.abs(customer.creditBalance) + amount) {
    customer.creditLimit = Math.max(customer.creditLimit, Math.abs(customer.creditBalance) + amount, 10000);
  }
  return addCreditTransaction({
    customerId,
    type: 'Credit Used',
    amount,
    description: `Order #${orderNumber} credited`,
    orderId: orderNumber,
    staffName,
  });
}

/* -------------------------------- React Hooks ----------------------------- */

export function useCustomers(): Customer[] {
  const [customers, set] = useState<Customer[]>(state.customers);
  useEffect(() => {
    set(state.customers);
    const l = () => set([...state.customers]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return customers;
}

export function useCustomer(id: number | null): Customer | undefined {
  const [customer, set] = useState<Customer | undefined>(() =>
    id != null ? state.customers.find((c) => c.id === id) : undefined,
  );
  useEffect(() => {
    set(id != null ? state.customers.find((c) => c.id === id) : undefined);
    const l = () => {
      set(id != null ? state.customers.find((c) => c.id === id) : undefined);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, [id]);
  return customer;
}

export function useCreditTransactions(): CreditTransaction[] {
  const [txns, set] = useState<CreditTransaction[]>(state.creditTransactions);
  useEffect(() => {
    set(state.creditTransactions);
    const l = () => set([...state.creditTransactions]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return txns;
}

export function useSegments(): Segment[] {
  const [segments, set] = useState<Segment[]>(state.segments);
  useEffect(() => {
    set(state.segments);
    const l = () => set([...state.segments]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return segments;
}

export function useFeedback(): Feedback[] {
  const [feedback, set] = useState<Feedback[]>(state.feedback);
  useEffect(() => {
    set(state.feedback);
    const l = () => set([...state.feedback]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return feedback;
}

export function useComplaints(): Complaint[] {
  const [complaints, set] = useState<Complaint[]>(state.complaints);
  useEffect(() => {
    set(state.complaints);
    const l = () => set([...state.complaints]);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return complaints;
}

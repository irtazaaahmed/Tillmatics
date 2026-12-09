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
import { logActivity } from '@/lib/audit-store';
import { getCurrency } from '@/lib/pos-store';
import { invoiceLabel } from '@/lib/einvoice-store';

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
/**
 * Built-in segments, all editable. `autoSegment` takes the FIRST matching
 * autoAssign segment, so the recency bands sit ahead of VIP — a big spender who
 * has not been in for 200 days is a win-back, not a VIP.
 * Ids are re-issued on restore, so they only need to be distinct within this list.
 */
const SEED_SEGMENTS: Segment[] = [
  { id: 1, name: 'Lost', type: 'Lost', description: 'Not seen for six months', criteria: 'Last order more than 180 days ago', customerCount: 0, totalRevenue: 0, avgOrderValue: 0, color: '#6b7280', autoAssign: true, rules: [{ field: 'lastOrderDate', operator: '>', value: 180 }] },
  { id: 2, name: 'At Risk', type: 'At Risk', description: 'Going quiet', criteria: 'Last order more than 60 days ago', customerCount: 0, totalRevenue: 0, avgOrderValue: 0, color: '#f59e0b', autoAssign: true, rules: [{ field: 'lastOrderDate', operator: '>', value: 60 }] },
  { id: 3, name: 'VIP', type: 'VIP', description: 'High lifetime spend', criteria: 'Total spent over Rs 2,000', customerCount: 0, totalRevenue: 0, avgOrderValue: 0, color: '#7c3aed', autoAssign: true, rules: [{ field: 'totalSpent', operator: '>', value: 2000 }] },
  { id: 4, name: 'New', type: 'New', description: 'Two orders or fewer', criteria: 'Total orders 2 or fewer', customerCount: 0, totalRevenue: 0, avgOrderValue: 0, color: '#10b981', autoAssign: true, rules: [{ field: 'totalOrders', operator: '<=', value: 2 }] },
];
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
/**
 * Append any built-in segment the saved state does not already have. Runs once
 * per marker version, so edits and deletions a user makes afterwards survive.
 */
function withBuiltinSegments(segments: Segment[]): Segment[] {
  const have = new Set(segments.map((s) => s.name.trim().toLowerCase()));
  const missing = SEED_SEGMENTS.filter((s) => !have.has(s.name.trim().toLowerCase()));
  if (missing.length === 0) return segments;
  // Re-issue ids above the highest existing one — the seed ids are placeholders
  // and would otherwise collide with a user's own segments.
  let nextId = segments.reduce((m, s) => Math.max(m, s.id), 0) + 1;
  return [...segments, ...missing.map((s) => ({ ...s, id: nextId++ }))];
}

/**
 * Append any built-in segment that is missing. Idempotent — safe to call from
 * the UI repeatedly, and it never touches a segment the user already has.
 * Returns how many were added.
 */
export function restoreBuiltinSegments(): number {
  const before = state.segments.length;
  state.segments = withBuiltinSegments(state.segments);
  const added = state.segments.length - before;
  if (added > 0) emit();
  return added;
}

const SEED_MARKER_KEY = 'bistro_crm_seed';
const SEED_MARKER_VERSION = 'builtin-segments-appended-v2';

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
        const purged = purgeDemoRows(loaded);
        const cleaned = { ...purged, segments: withBuiltinSegments(purged.segments) };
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

/**
 * 'age' was a short-lived rule field that no longer exists. A saved segment
 * still referencing it can never match anything, so drop it on every load —
 * idempotent, and it cannot catch a segment built through the current picker.
 * Segments written before the rule editor existed carry no `rules` at all, and
 * localStorage is untyped, so the array is restored here once instead of being
 * guarded at every read.
 */
const RETIRED_RULE_FIELDS = new Set<string>(['age']);

function normalizeSegments(segments: Segment[]): Segment[] {
  return segments
    .map((s) => (Array.isArray(s.rules) ? s : { ...s, rules: [] }))
    .filter((s) => !s.rules.some((r) => RETIRED_RULE_FIELDS.has(String(r.field))));
}

/**
 * The POS-order sync used to write `Customer ...1922` while every other
 * auto-name site writes `Customer (...1922)`. Fold the old shape on every load
 * so one segment cannot show both formats. The avatar is recomputed because it
 * is derived from the name ('C.' vs 'C(').
 */
const PARENLESS_AUTO_NAME = /^Customer \.\.\.(\d+)$/;

function normalizeAutoNames(customers: Customer[]): Customer[] {
  return customers.map((c) => {
    const m = PARENLESS_AUTO_NAME.exec(c.name);
    if (!m) return c;
    const name = `Customer (...${m[1]})`;
    return { ...c, name, avatar: getInitials(name) };
  });
}

let state: CrmState = loadState();
state = { ...state, segments: normalizeSegments(state.segments), customers: normalizeAutoNames(state.customers) };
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

/** 0 means no cap — the same convention the supplier credit check uses. */
export const DEFAULT_CREDIT_LIMIT = 0;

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
    creditLimit: input.creditLimit ?? DEFAULT_CREDIT_LIMIT,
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
  const gone = state.customers.find((c) => c.id === id);
  state.customers = state.customers.filter((c) => c.id !== id);
  state.creditTransactions = state.creditTransactions.filter((t) => t.customerId !== id);
  // Drop the customer's feedback/complaints too so no tab shows rows for a
  // customer that no longer exists (same dependency sweep the demo purge does).
  state.feedback = state.feedback.filter((f) => f.customerId !== id);
  state.complaints = state.complaints.filter((c) => c.customerId !== id);
  emit();
  if (gone) {
    logActivity(
      'Customer deleted',
      `${gone.name} · ${gone.phone} · their credit ledger, feedback and complaints went with them`,
      { module: 'crm', severity: 'critical' },
    );
  }
}

export function addCreditTransaction(input: {
  customerId: number;
  type: CreditType;
  amount: number;
  description: string;
  orderId?: number | null;
  staffName?: string;
}, opts?: { allowOverLimit?: boolean }): CreditTransaction | undefined {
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
  // The till is what enforces the limit. A sale already committed as credit must
  // still write its ledger row, or the order and the balance drift apart.
  if (!opts?.allowOverLimit && customer.creditLimit > 0 && newBalance < -customer.creditLimit) return undefined;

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
  // Logged in the shared writer, so every credit movement is covered — including the
  // ones that arrive through recordCreditUsedOnOrder and the gift-card void.
  logActivity(
    'Credit ledger entry',
    `${customer.name} · ${input.type} · ${input.description} · balance ${newBalance}`,
    {
      module: 'crm',
      severity: input.type === 'Payment Received' || input.type === 'Credit Added' ? 'info' : 'warning',
    },
  );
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
      : `Customer (...${suffix})`;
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
  state.segments = normalizeSegments(updater(state.segments));
  emit();
}

/* ---------------------------- Segment membership -------------------------- */

// A new, additive read-side helper for screens OUTSIDE the CRM module (Marketing ▸
// Campaigns) that must bind an audience to a real segment instead of a stored
// count. It mirrors the CRM Segments tab's own matcher exactly — type-tagged
// segments read `customer.segment` as the store assigns it, rule segments match
// every rule — and changes nothing about existing behaviour.

const typeMatches = (field: number, operator: SegmentRule['operator'], num: number): boolean => {
  if (operator === '>') return field > num;
  if (operator === '<') return field < num;
  if (operator === '>=') return field >= num;
  if (operator === '<=') return field <= num;
  if (operator === '==') return field === num;
  return false;
};

/** Days since the customer last ordered; null when no order is recorded — same
 *  reading the CRM Segments tab applies to a `lastOrderDate` rule. */
function daysSinceLastOrder(c: Customer, now: Date): number | null {
  if (!c.lastOrderDate || c.lastOrderDate === 'Never') return null;
  const then = new Date(c.lastOrderDate).getTime();
  if (Number.isNaN(then)) return null;
  return Math.round((now.getTime() - then) / 86_400_000);
}

function matchesSegmentRule(c: Customer, rule: SegmentRule, now: Date): boolean {
  const v = rule.value;
  switch (rule.field) {
    case 'totalSpent':
    case 'totalOrders':
    case 'averageOrderValue':
    case 'loyaltyPoints':
      return typeMatches((c[rule.field] as number) ?? 0, rule.operator, Number(v));
    case 'lastOrderDate': {
      const days = daysSinceLastOrder(c, now);
      return days === null ? false : typeMatches(days, rule.operator, Number(v));
    }
    case 'city':
      return rule.operator === '==' ? c.city === v : String(c.city).toLowerCase().includes(String(v).toLowerCase());
    case 'tags':
      return c.tags.some((t) => t.toLowerCase() === String(v).toLowerCase());
    default:
      return false;
  }
}

/**
 * A segment's real members, live from the customer rows: the customers the store
 * tags with the segment's type for the five auto segments, otherwise everyone who
 * satisfies every rule. Never the stored `customerCount`, which is a snapshot.
 */
export function segmentMembers(seg: Segment, customers: Customer[], now: Date = new Date()): Customer[] {
  const own: SegmentType[] = ['VIP', 'Regular', 'New', 'At Risk', 'Lost'];
  if (own.includes(seg.type as SegmentType)) return customers.filter((c) => c.segment === seg.type);
  if (seg.rules.length > 0) return customers.filter((c) => seg.rules.every((r) => matchesSegmentRule(c, r, now)));
  return [];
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
  takeawayPhone?: string;
  dineInPhone?: string;
  deliveryPhone?: string;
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

/** One credit-carrying invoice, as the customer drawer's credit table shows it. */
export interface CreditInvoiceRow {
  orderNumber: number;
  status: string;
  /** What was placed on credit against this bill: still owed + already paid off. */
  amount: number;
  /** What is still owed on it right now. */
  balance: number;
}

/**
 * The credit tab is one row per INVOICE rather than per movement, so a payment
 * updates the line it settled instead of appending another row. `amount` is the
 * credit originally taken (`remainingOf` plus what has since been paid against it),
 * `balance` is `remainingOf` — the engine's own definition, never re-derived here.
 *
 * A bill only earns a line if credit was ever taken against it, and one later
 * cancelled, reversed or refunded owes nothing, so those three are skipped. Unlike
 * the FIFO allocator, a PAID bill is KEPT: showing it as Paid with a zero balance
 * is the whole point. Newest invoice first.
 */
export function creditInvoiceRows(orders: FifoOrder[]): CreditInvoiceRow[] {
  return orders
    .filter(
      (o) =>
        ((o.credit ?? 0) > 0 || (o.paidCredit ?? 0) > 0) &&
        !['CANCELLED', 'REVERSED', 'REFUNDED'].includes(o.status),
    )
    .map((o) => {
      const balance = remainingOf(o);
      return {
        orderNumber: o.orderNumber,
        status: o.status,
        amount: balance + (o.paidCredit ?? 0),
        balance,
      };
    })
    .sort((a, b) => b.orderNumber - a.orderNumber);
}

/** One line of the Credit Ledger: a credit-carrying invoice, or a recorded movement
 *  that belongs to no invoice at all. */
export interface LedgerLine {
  key: string;
  customerId: number;
  /** `BP-00009` on an invoice line; null on a movement that names no bill. */
  invoice: string | null;
  /** Invoice: the live order status. Movement: its credit type. */
  status: string;
  /** Invoice: the credit originally taken. Movement: the signed amount. */
  amount: number;
  /** Invoice: what is still owed on it. Movement: the account balance after it. */
  balance: number;
  /** Only a movement has a note; an invoice line has nothing beyond its status. */
  description: string | null;
  /** The bill's own day (epoch ms) or the movement's ISO date — what Period reads. */
  date: string | number;
}

/** The order fields the ledger needs. Kept structural so a POS order passes straight
 *  in without the ledger importing pos-store. */
interface CreditableOrder {
  orderNumber: number;
  status: string;
  total: number;
  credit?: number;
  paidCredit?: number;
  createdAt?: number;
  customerPhone?: string;
  phone?: string;
  takeawayPhone?: string;
  dineInPhone?: string;
  deliveryPhone?: string;
  customerName?: string;
}

/** The customer an order belongs to, by the same phone/name tolerance the customer
 *  drawer uses — numbers are stored both short and full, so either end may match. */
function customerForOrder(o: CreditableOrder, customers: Customer[]): number | null {
  const phones = [o.customerPhone, o.phone, o.takeawayPhone, o.dineInPhone, o.deliveryPhone]
    .map((p) => (p ? normalizePhone(p) : ''))
    .filter(Boolean);
  for (const c of customers) {
    const cNorm = normalizePhone(c.phone);
    if (cNorm && phones.some((p) => p === cNorm || cNorm.endsWith(p) || p.endsWith(cNorm))) return c.id;
  }
  const name = o.customerName?.trim().toLowerCase() ?? '';
  if (name) {
    const byName = customers.find((c) => c.name.trim().toLowerCase() === name);
    if (byName) return byName.id;
  }
  return null;
}

const lineTime = (d: string | number): number =>
  typeof d === 'number' ? d : new Date(d).getTime() || 0;

/**
 * The Credit Ledger as the customer drawer's credit tab already reads — one line per
 * credit-carrying invoice — PLUS every recorded movement that names no invoice at
 * all (a typed Refund, a manual Credit Added, a prepaid overage), so nothing the
 * owner records goes invisible.
 *
 * A movement that DOES name a bill is dropped: the invoice line already carries that
 * money, and showing both would count it twice. Bulk settlements store the bills in
 * the prose and write `orderId: null`, so the text is what is read. Newest line
 * first, by the bill's own day or the movement's date.
 */
export function creditLedgerLines(
  orders: CreditableOrder[],
  customers: Customer[],
  transactions: CreditTransaction[],
): LedgerLine[] {
  const byNumber = new Map(orders.map((o) => [o.orderNumber, o]));
  const lines: LedgerLine[] = [];

  for (const row of creditInvoiceRows(orders)) {
    const order = byNumber.get(row.orderNumber);
    const customerId = order ? customerForOrder(order, customers) : null;
    if (!order || customerId === null) continue;
    lines.push({
      key: `i${row.orderNumber}`,
      customerId,
      invoice: `BP-${String(row.orderNumber).padStart(5, '0')}`,
      status: row.status,
      amount: row.amount,
      balance: row.balance,
      description: null,
      date: order.createdAt ?? 0,
    });
  }

  for (const t of transactions) {
    if (t.orderId !== null || /#\d+/.test(t.description)) continue;
    lines.push({
      key: `t${t.id}`,
      customerId: t.customerId,
      invoice: null,
      status: t.type,
      amount: t.amount,
      balance: t.balanceAfter,
      description: t.description,
      date: t.date,
    });
  }

  return lines.sort((a, b) => lineTime(b.date) - lineTime(a.date));
}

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
      o.takeawayPhone,
      o.dineInPhone,
      o.deliveryPhone,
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
  const rs = (n: number) => `${getCurrency().symbol} ${n.toLocaleString('en-US')}`;

  if (phone && amount > 0) {
    const result = allocatePaymentToFifo(orders, phone, amount);
    if (result.allocations.length > 0) {
      const summary = result.allocations
        .map((a) => `${invoiceLabel(a.orderNumber)} ${a.resultingStatus} (${rs(a.amountApplied)})`)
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
  return addCreditTransaction({
    customerId,
    type: 'Credit Used',
    amount,
    description: `Invoice ${invoiceLabel(orderNumber)} credited`,
    orderId: orderNumber,
    staffName,
  }, { allowOverLimit: true });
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

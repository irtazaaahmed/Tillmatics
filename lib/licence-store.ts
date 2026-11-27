/**
 * Statutory documents — the register of papers a restaurant must be able to
 * produce on demand: food authority licence, fire safety certificate, FBR NTN
 * registration, trade licence, food handler health certificates, halal
 * certification, signage permits.
 *
 * The register starts EMPTY on purpose. Seeding invented reference numbers or
 * expiry dates is the one thing a compliance screen must never do — staff would
 * trust a plausible fake row and miss the real expiry. What is seeded here is
 * only real-world vocabulary: the document kinds this trade carries and a
 * sensible renewal lead time for each.
 *
 * Expiry banding reuses lib/batch-expiry's day maths so licences read exactly
 * the way shelf life does across the product: expired, due ≤7 days, due ≤30
 * days, fresh. An expired licence is a closure risk, so the band edges are
 * asserted as data in __tests__/licence-store.check.mjs.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { daysToExpiry } from '@/lib/batch-expiry';

const KEY = 'rms:licences';

/** The papers a Pakistani restaurant of this type actually carries. */
export type DocKind =
  | 'food-license'
  | 'fire-certificate'
  | 'fbr-ntn'
  | 'trade-license'
  | 'health-certificate'
  | 'halal-certification'
  | 'signage-permit'
  | 'other';

export type DocStatus = 'active' | 'pending-renewal' | 'expired' | 'withdrawn';

/** Derived banding of a document against today. Mirrors the shelf-life bands. */
export type DocState = 'expired' | 'due' | 'soon' | 'valid' | 'no-expiry' | 'withdrawn';

export interface StatutoryDoc {
  id: string;
  /** What the paper is called on file, e.g. "Food licence — Gulberg outlet". */
  name: string;
  kind: DocKind;
  /** The issuing body, e.g. the food authority or the cantonment board. Free text: this register records what the paper says. */
  authority: string;
  /** Reference number printed on the document. Null only when the paper genuinely has none. */
  referenceNo: string | null;
  /** Whose it is — the outlet or the person named on the licence. */
  holder: string;
  /** ISO date (yyyy-mm-dd) as printed on the document, or null if unknown. */
  issuedOn: string | null;
  /** ISO date the document stops being valid, or null for papers that never expire. */
  expiresOn: string | null;
  /** What renewal costs, in PKR, or null when not yet known. */
  renewalCost: number | null;
  /** How many days before expiry the renewal process must start. */
  renewalLeadDays: number;
  status: DocStatus;
  notes: string | null;
}

export type DocInput = Omit<StatutoryDoc, 'id'>;

/**
 * Bands match lib/batch-expiry: 'due' is ≤7 days out (0 = expiring today is
 * due, not fine), 'soon' is ≤30 days. Beyond that a licence is valid — unless
 * its renewal window has already opened, which the screens show via
 * renewalWindowStart.
 */
export const DUE_WITHIN_DAYS = 7;
export const SOON_WITHIN_DAYS = 30;

/** Real-world fixtures: every kind a restaurant carries, and a sane default lead time. */
export const DOC_KINDS: { id: DocKind; label: string; defaultLeadDays: number }[] = [
  { id: 'food-license', label: 'Food authority licence', defaultLeadDays: 30 },
  { id: 'fire-certificate', label: 'Fire safety certificate', defaultLeadDays: 30 },
  { id: 'fbr-ntn', label: 'FBR NTN registration', defaultLeadDays: 0 },
  { id: 'trade-license', label: 'Trade / business licence', defaultLeadDays: 30 },
  { id: 'health-certificate', label: 'Food handler health certificate', defaultLeadDays: 14 },
  { id: 'halal-certification', label: 'Halal certification', defaultLeadDays: 30 },
  { id: 'signage-permit', label: 'Signage permit', defaultLeadDays: 30 },
  { id: 'other', label: 'Other statutory document', defaultLeadDays: 14 },
];

export const kindLabel = (kind: DocKind): string =>
  DOC_KINDS.find((k) => k.id === kind)?.label ?? kind;

interface LicenceState {
  docs: StatutoryDoc[];
}

const EMPTY_DOCS: StatutoryDoc[] = [];

let state: LicenceState = { docs: EMPTY_DOCS };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): LicenceState {
  if (typeof window === 'undefined') return { docs: EMPTY_DOCS };
  try {
    const stored = readStored<LicenceState>(window.localStorage.getItem(KEY), { docs: [] });
    return { docs: Array.isArray(stored?.docs) ? stored.docs : [] };
  } catch {
    return { docs: EMPTY_DOCS };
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

function commit(next: LicenceState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The band a document sits in today. A withdrawn document is its own state:
 * it stays on the register for the inspector's sake but leaves the board.
 */
export function docState(doc: Pick<StatutoryDoc, 'status' | 'expiresOn'>, today = new Date()): DocState {
  if (doc.status === 'withdrawn') return 'withdrawn';
  if (!doc.expiresOn || !ISO_DATE.test(doc.expiresOn)) return 'no-expiry';
  const days = daysToExpiry(doc.expiresOn, today);
  if (days < 0) return 'expired';
  if (days <= DUE_WITHIN_DAYS) return 'due';
  if (days <= SOON_WITHIN_DAYS) return 'soon';
  return 'valid';
}

/** Whole calendar days until expiry; negative means already expired, null means undated. */
export function daysRemaining(doc: Pick<StatutoryDoc, 'expiresOn'>, today = new Date()): number | null {
  if (!doc.expiresOn || !ISO_DATE.test(doc.expiresOn)) return null;
  return daysToExpiry(doc.expiresOn, today);
}

/**
 * The ISO date the renewal process must start: expiry minus the lead time.
 * Null for documents that never expire. Local-midnight maths, so a DST
 * boundary inside the horizon cannot shift the date.
 */
export function renewalWindowStart(doc: Pick<StatutoryDoc, 'expiresOn' | 'renewalLeadDays'>, _today = new Date()): string | null {
  if (!doc.expiresOn || !ISO_DATE.test(doc.expiresOn)) return null;
  const d = new Date(`${doc.expiresOn}T00:00:00`);
  d.setDate(d.getDate() - doc.renewalLeadDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Human-readable problems, one per rule. Empty array means the document is fit to store. */
export function validateDoc(input: DocInput): string[] {
  const errors: string[] = [];
  if (!input.name.trim()) errors.push('Give the document a name.');
  if (!input.authority.trim()) errors.push('The issuing authority is required — an inspector asks who issued it.');
  if (input.expiresOn && !ISO_DATE.test(input.expiresOn)) errors.push('Expiry date must be a real date.');
  if (input.issuedOn && !ISO_DATE.test(input.issuedOn)) errors.push('Issue date must be a real date.');
  if (input.issuedOn && input.expiresOn && input.expiresOn < input.issuedOn) {
    errors.push('Expiry cannot come before the issue date.');
  }
  if (!Number.isInteger(input.renewalLeadDays) || input.renewalLeadDays < 0 || input.renewalLeadDays > 365) {
    errors.push('Renewal lead time must be a whole number of days between 0 and 365.');
  }
  if (input.renewalCost !== null && (!Number.isFinite(input.renewalCost) || input.renewalCost < 0)) {
    errors.push('Renewal cost cannot be negative — leave it blank if not yet known.');
  }
  if (input.kind === 'fbr-ntn' && !input.referenceNo?.trim()) {
    errors.push('An FBR NTN registration always carries a reference number — record it.');
  }
  return errors;
}

function normalize(input: DocInput): DocInput {
  return {
    ...input,
    name: input.name.trim(),
    authority: input.authority.trim(),
    holder: input.holder.trim(),
    referenceNo: input.referenceNo?.trim() || null,
    notes: input.notes?.trim() || null,
  };
}

export function addDoc(input: DocInput): { ok: true; id: string } | { ok: false; errors: string[] } {
  const doc = normalize(input);
  const errors = validateDoc(doc);
  if (errors.length) return { ok: false, errors };
  const id = `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  commit({ ...state, docs: [...state.docs, { ...doc, id }] });
  logActivity('Registered a statutory document', `${doc.name} · ${kindLabel(doc.kind)}`, {
    module: 'administration',
    severity: 'info',
  });
  return { ok: true, id };
}

export function updateDoc(id: string, patch: Partial<DocInput>): { ok: true } | { ok: false; errors: string[] } {
  const found = state.docs.find((d) => d.id === id);
  if (!found) return { ok: false, errors: ['Unknown document.'] };
  const next = normalize({ ...found, ...patch });
  const errors = validateDoc(next);
  if (errors.length) return { ok: false, errors };
  commit({ ...state, docs: state.docs.map((d) => (d.id === id ? { ...next, id } : d)) });
  logActivity('Updated a statutory document', next.name, { module: 'administration', severity: 'info' });
  return { ok: true };
}

/**
 * Record a completed renewal: the new expiry lands, the status returns to
 * active, and the cost paid (when known) is written down. This is the entry an
 * owner points at when asked "when did you fix that expired licence?".
 */
export function renewDoc(id: string, newExpiresOn: string, cost: number | null): boolean {
  const found = state.docs.find((d) => d.id === id);
  if (!found) return false;
  if (!ISO_DATE.test(newExpiresOn)) return false;
  if (newExpiresOn < (found.expiresOn ?? '')) return false;
  commit({
    ...state,
    docs: state.docs.map((d) =>
      d.id === id
        ? { ...d, expiresOn: newExpiresOn, renewalCost: cost ?? d.renewalCost, status: 'active' as DocStatus }
        : d,
    ),
  });
  logActivity('Renewed a statutory document', `${found.name} · valid until ${newExpiresOn}`, {
    module: 'administration',
    severity: 'success',
  });
  return true;
}

/** Manual status moves — chiefly "pending renewal" and "withdrawn". */
export function setDocStatus(id: string, status: DocStatus): boolean {
  const found = state.docs.find((d) => d.id === id);
  if (!found) return false;
  commit({ ...state, docs: state.docs.map((d) => (d.id === id ? { ...d, status } : d)) });
  logActivity('Changed a licence status', `${found.name} · ${status.replace('-', ' ')}`, {
    module: 'administration',
    severity: status === 'withdrawn' ? 'warning' : 'info',
  });
  return true;
}

export const getLicences = (): StatutoryDoc[] => state.docs;

export function useLicences(): StatutoryDoc[] {
  return useSyncExternalStore(subscribe, getLicences, () => EMPTY_DOCS);
}

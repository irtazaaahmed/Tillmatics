/**
 * Staff contracts — the employment TERMS the roster does not carry.
 *
 * StaffMember already owns pay: employmentType, rates, hireDate, CNIC. Nothing
 * here repeats any of it — two sources of truth for pay is how a payroll gets
 * paid wrong. This register holds only what the paper says: the reference
 * printed on the contract, its kind and term dates, probation and notice, and
 * — the reason the screen exists at all — whether the employee ever signed it.
 *
 * The register starts EMPTY on purpose. A seeded contract reference is a
 * compliance document that does not exist, and owners act on what they read
 * here. What is seeded is vocabulary only: the contract kinds this trade uses.
 *
 * Reuses lib/batch-expiry's day maths so a contract end reads exactly the way
 * a licence and shelf life do across the product. Date conflicts with the
 * roster's hireDate are surfaced, never silently corrected — the store holds
 * the paper's words, the roster holds the employment fact, only the owner can
 * say which is wrong.
 *
 * Follows the house store shape (see lib/licence-store.ts): versioned envelope
 * via staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 * Band edges and every refused write are asserted as data in
 * __tests__/contract-store.check.mjs.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { daysToExpiry } from '@/lib/batch-expiry';
import { getStaffSnapshot } from '@/lib/staff-store';
import type { StaffMember } from '@/components/staff/staff-data';

const KEY = 'rms:staff-contracts';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type ContractKind =
  | 'permanent'
  | 'fixed-term'
  | 'probationary'
  | 'seasonal'
  | 'intern'
  | 'agency';

export interface StaffContract {
  id: string;
  /** The reference printed on the paperwork, e.g. "CTR-2026-014". Unique on the register. */
  ref: string;
  /** Must reference a live StaffMember — enforced at the store boundary. */
  staffId: string;
  kind: ContractKind;
  /** ISO date the employment terms take effect, as printed on the contract. */
  startDate: string;
  /** ISO date the contract lapses; null for kinds that never end. */
  endDate: string | null;
  /** Months of probation from startDate. 0 = none. */
  probationMonths: number;
  noticePeriodDays: number;
  /** The day the paper was actually signed. Null means UNSIGNED — the exposure. */
  signedOn: string | null;
  notes: string | null;
}

export type ContractInput = Omit<StaffContract, 'id'>;

/** needsEnd: the kind is meaningless without a lapse date. allowsEnd: false only for permanent. */
export const CONTRACT_KINDS: { id: ContractKind; label: string; needsEnd: boolean; allowsEnd: boolean }[] = [
  { id: 'permanent', label: 'Permanent', needsEnd: false, allowsEnd: false },
  { id: 'fixed-term', label: 'Fixed-term', needsEnd: true, allowsEnd: true },
  { id: 'probationary', label: 'Probationary', needsEnd: false, allowsEnd: true },
  { id: 'seasonal', label: 'Seasonal', needsEnd: true, allowsEnd: true },
  { id: 'intern', label: 'Intern', needsEnd: true, allowsEnd: true },
  { id: 'agency', label: 'Agency-supplied', needsEnd: false, allowsEnd: true },
];

export const kindMeta = (kind: ContractKind) => CONTRACT_KINDS.find((k) => k.id === kind);

/** The owner's planning horizon: "who is about to leave" is asked in two months, not one. */
export const EXPIRING_WINDOW_DAYS = 60;

interface ContractState {
  contracts: StaffContract[];
}

const EMPTY_CONTRACTS: StaffContract[] = [];

let state: ContractState = { contracts: EMPTY_CONTRACTS };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): ContractState {
  if (typeof window === 'undefined') return { contracts: EMPTY_CONTRACTS };
  try {
    const stored = readStored<ContractState>(window.localStorage.getItem(KEY), { contracts: [] });
    return { contracts: Array.isArray(stored?.contracts) ? stored.contracts : [] };
  } catch {
    return { contracts: EMPTY_CONTRACTS };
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

function commit(next: ContractState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

/* ------------------------------- derived facts ------------------------------ */

const pad2 = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export type EndBand = 'ended' | 'due' | 'soon' | 'watch' | 'active' | 'open-ended';

/** Whole calendar days to the contract's end; null when the contract never ends. */
export function daysToEnd(contract: Pick<StaffContract, 'endDate'>, today = new Date()): number | null {
  if (!contract.endDate || !ISO_DATE.test(contract.endDate)) return null;
  return daysToExpiry(contract.endDate, today);
}

/**
 * Bands mirror lib/batch-expiry: the end day itself is due, not already past.
 * 'watch' (31-60 days) is what the expiring metric counts as well as 'due'/'soon'.
 */
export function endBand(contract: Pick<StaffContract, 'endDate'>, today = new Date()): EndBand {
  const days = daysToEnd(contract, today);
  if (days === null) return 'open-ended';
  if (days < 0) return 'ended';
  if (days <= 7) return 'due';
  if (days <= 30) return 'soon';
  if (days <= EXPIRING_WINDOW_DAYS) return 'watch';
  return 'active';
}

/**
 * The day probation runs out, local calendar maths.
 * ponytail: JS month rollover sends a 31st start to the 3rd of a short month;
 * ceiling is three lapsed probation dates a year across a venue this size.
 */
export function probationEndsOn(contract: Pick<StaffContract, 'startDate' | 'probationMonths'>): string | null {
  if (!contract.probationMonths || !ISO_DATE.test(contract.startDate)) return null;
  const d = new Date(`${contract.startDate}T00:00:00`);
  d.setMonth(d.getMonth() + contract.probationMonths);
  return isoOf(d);
}

export type ProbationState = 'none' | 'open' | 'lapsed';

/** On the end day itself probation is no longer open — that is the day to have decided. */
export function probationState(contract: Pick<StaffContract, 'startDate' | 'probationMonths'>, today = new Date()): ProbationState {
  const ends = probationEndsOn(contract);
  if (!ends) return 'none';
  return daysToExpiry(ends, today) > 0 ? 'open' : 'lapsed';
}

export function isUnsigned(contract: Pick<StaffContract, 'signedOn'>): boolean {
  return !contract.signedOn;
}

/**
 * True when the contract starts before the roster's hireDate. Surfaced, never
 * fixed here: only the owner knows whether the paper or the roster is wrong.
 */
export function hireDateConflict(contract: Pick<StaffContract, 'startDate'>, member: Pick<StaffMember, 'hireDate'> | undefined): boolean {
  if (!member?.hireDate || !ISO_DATE.test(member.hireDate) || !ISO_DATE.test(contract.startDate)) return false;
  return contract.startDate < member.hireDate;
}

export type AttentionReason = 'unsigned' | 'ended' | 'expiring' | 'probation-lapsed' | 'date-conflict';

/** Everything the owner can actually act on about this contract, as reasons. */
export function needsAttention(
  contract: StaffContract,
  member: Pick<StaffMember, 'hireDate'> | undefined,
  today = new Date(),
): AttentionReason[] {
  const reasons: AttentionReason[] = [];
  if (isUnsigned(contract)) reasons.push('unsigned');
  const band = endBand(contract, today);
  if (band === 'ended') reasons.push('ended');
  else if (band === 'due' || band === 'soon' || band === 'watch') reasons.push('expiring');
  if (probationState(contract, today) === 'lapsed') reasons.push('probation-lapsed');
  if (hireDateConflict(contract, member)) reasons.push('date-conflict');
  return reasons;
}

/* -------------------------------- validation -------------------------------- */

/** Human-readable problems, one per rule. Empty array means the contract is fit to store. */
export function validateContract(input: ContractInput, existing: StaffContract[], staffIds: string[]): string[] {
  const errors: string[] = [];
  const meta = kindMeta(input.kind);

  const ref = input.ref.trim();
  if (!ref) {
    errors.push('The contract reference printed on the paperwork is required.');
  } else if (existing.some((c) => c.ref.toLowerCase() === ref.toLowerCase())) {
    errors.push(`Reference "${ref}" is already on the register — two contracts cannot share one number.`);
  }
  if (!staffIds.includes(input.staffId)) {
    errors.push('This staff id is not on the roster — the employee must exist on the Staff tab before a contract can be filed.');
  }
  if (!meta) errors.push('Choose a contract kind.');
  if (!input.startDate || !ISO_DATE.test(input.startDate)) errors.push('Start date must be a real date.');
  if (input.endDate && !ISO_DATE.test(input.endDate)) errors.push('End date must be a real date.');
  if (input.signedOn && !ISO_DATE.test(input.signedOn)) errors.push('Signature date must be a real date.');
  if (input.endDate && ISO_DATE.test(input.startDate) && input.endDate <= input.startDate) {
    errors.push('End date must fall after the start date — a contract cannot end the day it starts or earlier.');
  }
  if (meta && !meta.allowsEnd && input.endDate) {
    errors.push('A permanent contract must not carry an end date — use fixed-term if the paper has one.');
  }
  if (meta?.needsEnd && !input.endDate) {
    errors.push(`A ${meta.label.toLowerCase()} contract always carries an end date on the paper — record it.`);
  }

  const probationValid = Number.isInteger(input.probationMonths) && input.probationMonths >= 0 && input.probationMonths <= 12;
  if (!probationValid) {
    errors.push('Probation must be a whole number of months between 0 and 12 (0 = none).');
  } else if (input.endDate && ISO_DATE.test(input.startDate) && ISO_DATE.test(input.endDate)) {
    const ends = probationEndsOn(input);
    if (ends && ends > input.endDate) {
      errors.push('Probation cannot run past the end of the contract — it would never close out.');
    }
  }

  if (!Number.isInteger(input.noticePeriodDays) || input.noticePeriodDays < 0) {
    errors.push('Notice period must be a whole number of days — record what the contract says (0 if it genuinely carries none).');
  } else if (input.noticePeriodDays > 365) {
    errors.push('A notice period over a year is a typo, not a term.');
  }

  return errors;
}

function normalize(input: ContractInput): ContractInput {
  return {
    ...input,
    ref: input.ref.trim(),
    startDate: input.startDate.trim(),
    endDate: input.endDate?.trim() || null,
    signedOn: input.signedOn?.trim() || null,
    notes: input.notes?.trim() || null,
  };
}

/* ---------------------------------- writes ---------------------------------- */

const rosterIds = () => getStaffSnapshot().map((m) => m.id);

export function addContract(input: ContractInput): { ok: true; id: string } | { ok: false; errors: string[] } {
  const contract = normalize(input);
  const errors = validateContract(contract, state.contracts, rosterIds());
  if (errors.length) return { ok: false, errors };
  const id = `ctr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  commit({ ...state, contracts: [...state.contracts, { ...contract, id }] });
  logActivity(
    'Filed a staff contract',
    `${contract.ref} · ${kindMeta(contract.kind)?.label ?? contract.kind}${contract.signedOn ? '' : ' · UNSIGNED'}`,
    { module: 'staff', severity: contract.signedOn ? 'info' : 'warning' },
  );
  return { ok: true, id };
}

export function updateContract(id: string, patch: Partial<ContractInput>): { ok: true } | { ok: false; errors: string[] } {
  const found = state.contracts.find((c) => c.id === id);
  if (!found) return { ok: false, errors: ['Unknown contract — it is not on the register.'] };
  const next = normalize({ ...found, ...patch });
  const errors = validateContract(next, state.contracts.filter((c) => c.id !== id), rosterIds());
  if (errors.length) return { ok: false, errors };
  commit({ ...state, contracts: state.contracts.map((c) => (c.id === id ? { ...next, id } : c)) });
  logActivity('Updated a staff contract', `${next.ref} · ${kindMeta(next.kind)?.label ?? next.kind}`, {
    module: 'staff',
    severity: next.signedOn ? 'info' : 'warning',
  });
  return { ok: true };
}

/* ----------------------------------- reads ---------------------------------- */

export const getContracts = (): StaffContract[] => state.contracts;

export function useContracts(): StaffContract[] {
  return useSyncExternalStore(subscribe, getContracts, () => EMPTY_CONTRACTS);
}

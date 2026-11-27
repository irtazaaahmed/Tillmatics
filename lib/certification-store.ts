/**
 * Staff certifications — the papers a PERSON must hold to legally do the job
 * they are doing tonight: Food Hygiene, Allergen Awareness, HACCP awareness,
 * First Aid at Work, Fire Marshal, a food handler card.
 *
 * This is deliberately NOT the licence register (`rms:licences`, venue documents
 * on the wall). A venue can be fully licensed and still be breaking the law
 * because the only trained person on shift let their certificate lapse — this
 * store closes that gap, and lib/certification-store's trained-hands helpers
 * answer which HACCP control points have no currently-certified staff member
 * who may log them.
 *
 * The register starts EMPTY, like the licence register: no fake reference
 * numbers, no pre-dated renewals. People come from the staff roster only; a
 * certificate for a person who is not on it is refused at the store boundary.
 *
 * Bands (expired / due ≤7 / due ≤30 / valid) are IMPORTED from
 * lib/licence-store rather than restated, so one manager sees one vocabulary
 * across the app. Renewal never moves a date in place: the old record stays as
 * `superseded` and the new one links back through `chainId`, so an EHO reads a
 * chain, not one row that silently jumped forward.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity, type AuditSeverity } from '@/lib/audit-store';
import { daysToExpiry } from '@/lib/batch-expiry';
// Band edges live with the licence register; importing them is what keeps the
// two vocabularies from drifting apart. See __tests__/certification-store.check.mjs.
import { DUE_WITHIN_DAYS, SOON_WITHIN_DAYS } from '@/lib/licence-store';
import { getStaffSnapshot } from '@/lib/staff-store';
import type { CcpKind, CcpPoint, TempReading } from '@/lib/haccp-store';

const KEY = 'rms:staff-certifications';

/** The papers a restaurant worker in this trade actually carries. */
export type CertKind =
  | 'food-hygiene'
  | 'allergen'
  | 'haccp'
  | 'first-aid'
  | 'fire-marshal'
  | 'food-handler-card'
  | 'other';

/**
 * `expiry` is the honest modelling of the paper, not a guess at a date:
 * awareness certificates (HACCP, allergen) are printed without an expiry, so
 * storing one would be inventing it. `required` papers always carry a printed
 * date; a dated kind stored without one is refused. `optional` lets a venue
 * record whatever the paper says.
 */
export type CertExpiryPolicy = 'required' | 'never' | 'optional';

export type CertStatus = 'active' | 'superseded' | 'withdrawn';

/** Same bands as the licence register's DocState, plus the chain state. */
export type CertState = 'expired' | 'due' | 'soon' | 'valid' | 'no-expiry' | 'withdrawn' | 'superseded';

export interface StaffCertification {
  id: string;
  /** Must exist in the staff roster — enforced in addCert/updateCert. */
  staffId: string;
  kind: CertKind;
  /** The issuing body, as printed on the paper. */
  issuer: string;
  /** Reference number on the certificate, null when the paper genuinely has none. */
  referenceNo: string | null;
  /** ISO date (yyyy-mm-dd) or null when unknown. */
  issuedOn: string | null;
  /** ISO date the paper stops being valid; null = this kind never expires. */
  expiresOn: string | null;
  /** What it cost, or null when not yet known. */
  cost: number | null;
  /** Days before expiry the renewal must start. 0 for kinds that never expire. */
  renewalLeadDays: number;
  notes: string | null;
  status: CertStatus;
  /** Shared by a certificate and every renewal of it, oldest chain link first. */
  chainId: string;
  /** The record this one replaced, null for a first registration. */
  supersedesId: string | null;
}

export type CertInput = Omit<StaffCertification, 'id' | 'chainId' | 'supersedesId'>;

export const CERT_KINDS: { id: CertKind; label: string; expiry: CertExpiryPolicy; defaultLeadDays: number }[] = [
  { id: 'food-hygiene', label: 'Food Hygiene Certificate (L1/L2)', expiry: 'required', defaultLeadDays: 30 },
  { id: 'allergen', label: 'Allergen Awareness', expiry: 'never', defaultLeadDays: 0 },
  { id: 'haccp', label: 'HACCP Awareness', expiry: 'never', defaultLeadDays: 0 },
  { id: 'first-aid', label: 'First Aid at Work', expiry: 'required', defaultLeadDays: 30 },
  { id: 'fire-marshal', label: 'Fire Marshal', expiry: 'required', defaultLeadDays: 30 },
  { id: 'food-handler-card', label: 'Food Handler Card', expiry: 'required', defaultLeadDays: 14 },
  { id: 'other', label: 'Other training certificate', expiry: 'optional', defaultLeadDays: 14 },
];

export const certKindMeta = (kind: CertKind) => CERT_KINDS.find((k) => k.id === kind);
export const kindLabel = (kind: CertKind): string => certKindMeta(kind)?.label ?? kind;

/** Kinds whose lapse puts FOOD handling at risk — these log as warnings, not notes. */
const FOOD_KINDS: CertKind[] = ['food-hygiene', 'food-handler-card', 'allergen', 'haccp'];

/** The kinds that keep a person lawful to handle food at all. */
export const HYGIENE_KINDS: CertKind[] = ['food-hygiene', 'food-handler-card'];

/** The kinds that qualify a person to judge a HACCP deviation. */
export const AWARENESS_KINDS: CertKind[] = ['haccp', 'allergen'];

interface CertificationState {
  certs: StaffCertification[];
}

const EMPTY_CERTS: StaffCertification[] = [];
let state: CertificationState = { certs: EMPTY_CERTS };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): CertificationState {
  if (typeof window === 'undefined') return { certs: EMPTY_CERTS };
  try {
    const stored = readStored<CertificationState>(window.localStorage.getItem(KEY), { certs: [] });
    return { certs: Array.isArray(stored?.certs) ? stored.certs : [] };
  } catch {
    return { certs: EMPTY_CERTS };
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

function commit(next: CertificationState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const pad2 = (n: number) => String(n).padStart(2, '0');
/** Local-midnight ISO day, so a DST boundary cannot shift a band. Same maths as the licence store. */
function dayOf(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Whole calendar days until expiry; negative is already past, null is undated. */
export function daysRemaining(cert: Pick<StaffCertification, 'expiresOn'>, today = new Date()): number | null {
  if (!cert.expiresOn || !ISO_DATE.test(cert.expiresOn)) return null;
  return daysToExpiry(cert.expiresOn, today);
}

/**
 * The band a certificate sits in today. Withdrawn and superseded are their own
 * states so the paper stays on the register for the inspector but leaves the
 * board. DUE_WITHIN_DAYS / SOON_WITHIN_DAYS come from the licence store —
 * the two registers cannot drift apart by construction, and the check file
 * asserts identical banding as data.
 */
export function certState(cert: Pick<StaffCertification, 'status' | 'expiresOn'>, today = new Date()): CertState {
  if (cert.status === 'withdrawn') return 'withdrawn';
  if (cert.status === 'superseded') return 'superseded';
  if (!cert.expiresOn || !ISO_DATE.test(cert.expiresOn)) return 'no-expiry';
  const days = daysToExpiry(cert.expiresOn, today);
  if (days < 0) return 'expired';
  if (days <= DUE_WITHIN_DAYS) return 'due';
  if (days <= SOON_WITHIN_DAYS) return 'soon';
  return 'valid';
}

/** Bands that mean "this person may work under this paper right now". */
const CURRENT: CertState[] = ['valid', 'due', 'soon', 'no-expiry'];

/** Does this person hold a current certificate of one of these kinds? */
export function holdsCurrent(
  certs: StaffCertification[],
  staffId: string,
  kinds: CertKind[],
  today = new Date(),
): boolean {
  return certs.some(
    (c) => c.staffId === staffId && c.status === 'active' && kinds.includes(c.kind) && CURRENT.includes(certState(c, today)),
  );
}

/**
 * Does each control-point kind ask for awareness training on top of hygiene?
 * A chiller either holds 0-5°C or it does not — handling it needs a current
 * Food Hygiene paper. Judging a deviation on cooking, hot holding or cooling
 * is a HACCP call (critical limit, corrective action), so that hand must also
 * hold a current HACCP or Allergen awareness certificate.
 */
export const pointNeedsAwareness = (kind: CcpKind): boolean =>
  kind === 'cooking' || kind === 'hot-holding' || kind === 'cooling';

/** Is this person, today, lawful to log a reading of this point kind? */
export function isTrainedFor(certs: StaffCertification[], staffId: string, kind: CcpKind, today = new Date()): boolean {
  if (!holdsCurrent(certs, staffId, HYGIENE_KINDS, today)) return false;
  return !pointNeedsAwareness(kind) || holdsCurrent(certs, staffId, AWARENESS_KINDS, today);
}

/**
 * The cross-module check this screen exists for: which ACTIVE control points
 * have no currently-certified ACTIVE staff member who may log them tonight.
 * ponytail: naive O(points × staff × certs) scan — the ceiling is a few hundred
 * roster members and eight points, well past anything this venue runs; the
 * upgrade path is an index keyed by staffId if that ever changes.
 */
export function pointsWithoutTrainedHands(
  certs: StaffCertification[],
  staff: { id: string; status: string }[],
  points: CcpPoint[],
  today = new Date(),
): CcpPoint[] {
  const hands = staff.filter((s) => s.status === 'active');
  return points.filter((p) => p.active && !hands.some((s) => isTrainedFor(certs, s.id, p.kind, today)));
}

/** Did this paper cover a given ISO day? Superseded records still cover their own past window. */
function coveredOn(cert: StaffCertification, day: string): boolean {
  if (cert.status === 'withdrawn') return false;
  if (cert.issuedOn && cert.issuedOn > day) return false;
  if (cert.expiresOn === null) return true;
  if (!ISO_DATE.test(cert.expiresOn)) return true; // undatable paper: never disprove a past reading
  return cert.expiresOn >= day;
}

function trainedOnDay(certs: StaffCertification[], staffId: string, kind: CcpKind, day: string): boolean {
  const mine = certs.filter((c) => c.staffId === staffId);
  const hygiene = mine.some((c) => HYGIENE_KINDS.includes(c.kind) && coveredOn(c, day));
  if (!hygiene) return false;
  return !pointNeedsAwareness(kind) || mine.some((c) => AWARENESS_KINDS.includes(c.kind) && coveredOn(c, day));
}

/**
 * Readings in the log attributed to a person who was NOT covered on the day
 * they took it. HACCP readings ARE attributed in this build — every TempReading
 * carries `byStaffId` (lib/haccp-store.ts) — so this ranks training against
 * the actual log, not just against the roster.
 */
export function readingsLoggedWhileUntrained(
  certs: StaffCertification[],
  points: CcpPoint[],
  readings: TempReading[],
  today = new Date(),
): TempReading[] {
  const byPoint = new Map(points.map((p) => [p.id, p]));
  return readings.filter((r) => {
    const point = byPoint.get(r.pointId);
    if (!point) return false;
    return !trainedOnDay(certs, r.byStaffId, point.kind, dayOf(new Date(r.loggedAt)));
  });
}

/** This certificate plus every paper that replaced it, newest first. */
export function renewalChain(certs: StaffCertification[], chainId: string): StaffCertification[] {
  const chain = certs.filter((c) => c.chainId === chainId);
  const supersededIds = new Set(chain.map((c) => c.supersedesId).filter(Boolean) as string[]);
  let head = chain.find((c) => !supersededIds.has(c.id));
  if (!head) head = chain[0]; // broken chain (a link was lost): read it by insertion order
  const out: StaffCertification[] = [];
  let cur: StaffCertification | undefined = head;
  const byId = new Map(chain.map((c) => [c.id, c]));
  while (cur && out.length <= chain.length) {
    out.push(cur);
    cur = cur.supersedesId ? byId.get(cur.supersedesId) : undefined;
  }
  return out;
}

/** Human-readable problems, one per rule. Empty array means the record is fit to store. */
export function validateCert(input: CertInput, opts: { staffIdExists?: boolean } = {}): string[] {
  const errors: string[] = [];
  const meta = certKindMeta(input.kind);
  if (!meta) errors.push('Unknown certificate kind.');
  if (!input.staffId.trim()) errors.push('Choose the person this certificate belongs to.');
  else if (opts.staffIdExists === false) errors.push('This person is not on the staff roster — add them in Staff first.');
  if (!input.issuer.trim()) errors.push('The issuing body is required — an inspector asks who signed it.');
  if (input.issuedOn && !ISO_DATE.test(input.issuedOn)) errors.push('Issue date must be a real date.');
  if (input.expiresOn && !ISO_DATE.test(input.expiresOn)) errors.push('Expiry date must be a real date.');
  if (meta) {
    if (meta.expiry === 'required' && !input.expiresOn) {
      errors.push(`${meta.label} always carries a printed expiry date — record the one on the paper.`);
    }
    if (meta.expiry === 'never' && input.expiresOn) {
      errors.push(`${meta.label} certificates do not expire — leave the expiry blank rather than inventing a date.`);
    }
  }
  // Dated kinds only: a paper cannot die the day it is born.
  if (input.issuedOn && input.expiresOn && ISO_DATE.test(input.issuedOn) && ISO_DATE.test(input.expiresOn) && input.expiresOn <= input.issuedOn) {
    errors.push('Expiry must be after the issue date.');
  }
  if (!Number.isInteger(input.renewalLeadDays) || input.renewalLeadDays < 0 || input.renewalLeadDays > 365) {
    errors.push('Renewal lead time must be a whole number of days between 0 and 365.');
  }
  if (input.cost !== null && (!Number.isFinite(input.cost) || input.cost < 0)) {
    errors.push('Cost cannot be negative — leave it blank if not yet known.');
  }
  return errors;
}

function normalize(input: CertInput): CertInput {
  return {
    ...input,
    issuer: input.issuer.trim(),
    referenceNo: input.referenceNo?.trim() || null,
    notes: input.notes?.trim() || null,
  };
}

function personName(staffId: string): string {
  const m = getStaffSnapshot().find((s) => s.id === staffId);
  return m ? `${m.firstName} ${m.lastName}` : staffId;
}

/** An expired FOOD certificate is a legal exposure, so its write is never a quiet "info". */
function writeSeverity(cert: StaffCertification, fallback: AuditSeverity): AuditSeverity {
  if (FOOD_KINDS.includes(cert.kind) && cert.status !== 'superseded' && certState(cert) === 'expired') return 'warning';
  return fallback;
}

const newId = () => `cert-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function addCert(input: CertInput): { ok: true; id: string } | { ok: false; errors: string[] } {
  const cert = normalize(input);
  const errors = validateCert(cert, { staffIdExists: getStaffSnapshot().some((s) => s.id === cert.staffId) });
  if (errors.length) return { ok: false, errors };
  const id = newId();
  commit({ ...state, certs: [...state.certs, { ...cert, id, chainId: id, supersedesId: null }] });
  logActivity('Registered a staff certificate', `${personName(cert.staffId)} · ${kindLabel(cert.kind)}`, {
    module: 'staff',
    severity: writeSeverity({ ...cert, id, chainId: id, supersedesId: null }, 'info'),
  });
  return { ok: true, id };
}

export function updateCert(id: string, patch: Partial<CertInput>): { ok: true } | { ok: false; errors: string[] } {
  const found = state.certs.find((c) => c.id === id);
  if (!found) return { ok: false, errors: ['Unknown certificate.'] };
  if (found.status === 'superseded') {
    return { ok: false, errors: ['Superseded records are history — renew or edit the current certificate instead.'] };
  }
  const next = normalize({ ...found, ...patch, id: found.id } as CertInput);
  const errors = validateCert(next, { staffIdExists: getStaffSnapshot().some((s) => s.id === next.staffId) });
  if (errors.length) return { ok: false, errors };
  // The edit keeps its place in the renewal chain: chainId/supersedesId are history.
  const merged: StaffCertification = { ...next, id, chainId: found.chainId, supersedesId: found.supersedesId };
  commit({ ...state, certs: state.certs.map((c) => (c.id === id ? merged : c)) });
  logActivity('Updated a staff certificate', `${personName(next.staffId)} · ${kindLabel(next.kind)}`, {
    module: 'staff',
    severity: writeSeverity(merged, 'info'),
  });
  return { ok: true };
}

/**
 * Record a completed renewal WITHOUT erasing the old paper: the prior record
 * stays on file as superseded, the new one joins the same chain. Refused —
 * not coerced — when the new expiry is not later than the current one, the
 * same no-back-dating rule the licence register enforces.
 */
export function renewCert(
  id: string,
  input: { issuedOn: string | null; expiresOn: string; cost: number | null },
): { ok: true; id: string } | { ok: false; errors: string[] } {
  const old = state.certs.find((c) => c.id === id);
  if (!old) return { ok: false, errors: ['Unknown certificate.'] };
  if (old.status === 'superseded') return { ok: false, errors: ['This record was already replaced — renew the current one.'] };
  if (old.status === 'withdrawn') return { ok: false, errors: ['A withdrawn certificate cannot be renewed — restore it first if that was a mistake.'] };
  const meta = certKindMeta(old.kind);
  if (meta?.expiry === 'never') {
    return { ok: false, errors: [`${meta.label} certificates never expire — there is nothing to renew.`] };
  }
  // The renewal inherits who issued it and the printed reference; the form
  // only asks for what changes on the paper: its dates and what it cost.
  const candidate: CertInput = {
    staffId: old.staffId,
    kind: old.kind,
    issuer: old.issuer,
    referenceNo: old.referenceNo,
    issuedOn: input.issuedOn,
    expiresOn: input.expiresOn,
    cost: input.cost ?? old.cost,
    renewalLeadDays: old.renewalLeadDays,
    notes: old.notes,
    status: 'active',
  };
  const errors = validateCert(normalize(candidate), { staffIdExists: true });
  if (!errors.length && old.expiresOn && ISO_DATE.test(old.expiresOn) && ISO_DATE.test(input.expiresOn) && input.expiresOn <= old.expiresOn) {
    errors.push('The new expiry must be later than the current one — a renewal cannot back-date the register.');
  }
  if (errors.length) return { ok: false, errors };
  const newIdValue = newId();
  const fresh: StaffCertification = {
    ...normalize(candidate),
    id: newIdValue,
    chainId: old.chainId,
    supersedesId: old.id,
  };
  commit({
    ...state,
    certs: state.certs.map((c) => (c.id === id ? { ...c, status: 'superseded' as CertStatus } : c)).concat(fresh),
  });
  logActivity('Renewed a staff certificate', `${personName(old.staffId)} · ${kindLabel(old.kind)} valid until ${input.expiresOn}`, {
    module: 'staff',
    severity: writeSeverity(fresh, 'success'),
  });
  return { ok: true, id: newIdValue };
}

/** Manual status moves: withdraw keeps the paper on the register but off the board. */
export function setCertStatus(id: string, status: 'active' | 'withdrawn'): { ok: true } | { ok: false; errors: string[] } {
  const found = state.certs.find((c) => c.id === id);
  if (!found) return { ok: false, errors: ['Unknown certificate.'] };
  if (found.status === 'superseded') return { ok: false, errors: ['Superseded records are history — they cannot be restored.'] };
  commit({ ...state, certs: state.certs.map((c) => (c.id === id ? { ...c, status } : c)) });
  logActivity(status === 'withdrawn' ? 'Withdrew a staff certificate' : 'Restored a staff certificate', `${personName(found.staffId)} · ${kindLabel(found.kind)}`, {
    module: 'staff',
    severity: writeSeverity({ ...found, status }, status === 'withdrawn' ? 'warning' : 'info'),
  });
  return { ok: true };
}

export const getCertifications = (): StaffCertification[] => state.certs;

export function useCertifications(): StaffCertification[] {
  return useSyncExternalStore(subscribe, getCertifications, () => EMPTY_CERTS);
}

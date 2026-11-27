/**
 * Performance reviews — one signed document per person per period, written by
 * a named reviewer and acknowledged by the employee.
 *
 * The store starts EMPTY, like the licence register: a review is about a real
 * person, so a plausible fake row is worse than no row. The roster is the only
 * source of subject/reviewer identity, and every mutator asserts membership at
 * this boundary rather than trusting the screen.
 *
 * Attendance figures are deliberately NOT copied into a review. The screen
 * reads them live via attendanceStatsFor (lib/staff-store) so an "8 days late"
 * line can never freeze into the record and become a lie after the next
 * attendance correction.
 *
 * Staleness banding reuses lib/batch-expiry's day maths and the licence
 * register's ≤7 / ≤30 day edges, so "due" reads the same everywhere in the app.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { daysToExpiry } from '@/lib/batch-expiry';
// The same urgency edges the licence register uses, so ≤7 / ≤30 mean one thing
// across the app rather than two subtly different ones.
import { DUE_WITHIN_DAYS, SOON_WITHIN_DAYS } from '@/lib/licence-store';
import type { StaffMember } from '@/components/staff/staff-data';

const KEY = 'rms:staff-reviews';

export type ReviewStatus = 'draft' | 'issued' | 'acknowledged';

export interface StaffReview {
  id: string;
  /** Subject — must be a staff id on the roster. */
  staffId: string;
  /** Author — a different staff id on the roster. Self-reviews are refused. */
  reviewerId: string;
  /** What the period is called, e.g. "2026-Q3". One review per person per label. */
  periodLabel: string;
  /** ISO date the reviewed period ended. Never in the future. */
  periodEnd: string;
  /** 1-5, whole numbers only. Null while the reviewer has not scored yet. */
  rating: number | null;
  strengths: string;
  improvements: string;
  goals: string;
  status: ReviewStatus;
  createdAt: number;
  updatedAt: number;
  issuedAt: number | null;
  acknowledgedAt: number | null;
}

export interface ReviewInput {
  staffId: string;
  reviewerId: string;
  periodLabel: string;
  periodEnd: string;
  rating: number | null;
  strengths: string;
  improvements: string;
  goals: string;
}

/** Only these two fields of a roster row are needed here; keep the coupling that small. */
export type ReviewRoster = Pick<StaffMember, 'id' | 'role'>[];

interface ReviewState {
  reviews: StaffReview[];
}

const EMPTY_REVIEWS: StaffReview[] = [];
const EMPTY: ReviewState = { reviews: EMPTY_REVIEWS };

let state: ReviewState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): ReviewState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<ReviewState>(window.localStorage.getItem(KEY), EMPTY);
    return { reviews: Array.isArray(stored?.reviews) ? stored.reviews : [] };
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

function commit(next: ReviewState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Local YYYY-MM-DD — staff-data's todayISO is UTC-based, which mislabels "today"
 *  for a manager past midnight local; the future-date guard needs the local one. */
function localTodayIso(today = new Date()): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

type WriteResult = { ok: true } | { ok: false; error: string };

/** Every trust-boundary rule that both create and update must pass. */
function validate(input: ReviewInput, roster: ReviewRoster, today = new Date()): string | null {
  if (!roster.some((s) => s.id === input.staffId)) return 'The review subject is not on the staff roster.';
  if (!roster.some((s) => s.id === input.reviewerId)) return 'The reviewer is not on the staff roster.';
  if (input.staffId === input.reviewerId) {
    return 'Reviewer and subject are the same person — a self-review is a different document.';
  }
  if (!input.periodLabel.trim()) return 'Name the period the review covers, e.g. 2026-Q3.';
  if (!ISO_DATE.test(input.periodEnd)) return 'The period end must be a real date (YYYY-MM-DD).';
  if (input.periodEnd > localTodayIso(today)) return 'The period cannot end in the future — review what has already happened.';
  if (input.rating !== null && (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5)) {
    return 'Rating must be a whole number from 1 to 5.';
  }
  return null;
}

function hasPeriodLabel(reviews: StaffReview[], staffId: string, periodLabel: string, exceptId?: string): boolean {
  const label = periodLabel.trim().toLowerCase();
  return reviews.some((r) => r.id !== exceptId && r.staffId === staffId && r.periodLabel.toLowerCase() === label);
}

/** Start a draft. A review becomes binding only when it is issued. */
export function createReview(input: ReviewInput, roster: ReviewRoster): { ok: true; id: string } | { ok: false; error: string } {
  const error = validate(input, roster);
  if (error) return { ok: false, error };
  const periodLabel = input.periodLabel.trim();
  if (hasPeriodLabel(state.reviews, input.staffId, periodLabel)) {
    return { ok: false, error: `${periodLabel} already has a review for this person — one review per person per period.` };
  }
  const now = Date.now();
  const review: StaffReview = {
    id: `rev-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    staffId: input.staffId,
    reviewerId: input.reviewerId,
    periodLabel,
    periodEnd: input.periodEnd,
    rating: input.rating,
    strengths: input.strengths.trim(),
    improvements: input.improvements.trim(),
    goals: input.goals.trim(),
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    issuedAt: null,
    acknowledgedAt: null,
  };
  commit({ ...state, reviews: [...state.reviews, review] });
  logActivity('Drafted a performance review', `${input.staffId} · ${periodLabel}`, { module: 'staff', severity: 'info' });
  return { ok: true, id: review.id };
}

export function updateReview(id: string, patch: Partial<ReviewInput>, roster: ReviewRoster): WriteResult {
  const found = state.reviews.find((r) => r.id === id);
  if (!found) return { ok: false, error: 'Unknown review.' };
  if (found.status === 'acknowledged') {
    return { ok: false, error: 'The employee signed this review — changes need a new period, not a silent overwrite.' };
  }
  const merged: ReviewInput = {
    staffId: patch.staffId ?? found.staffId,
    reviewerId: patch.reviewerId ?? found.reviewerId,
    periodLabel: patch.periodLabel ?? found.periodLabel,
    periodEnd: patch.periodEnd ?? found.periodEnd,
    rating: patch.rating !== undefined ? patch.rating : found.rating,
    strengths: patch.strengths ?? found.strengths,
    improvements: patch.improvements ?? found.improvements,
    goals: patch.goals ?? found.goals,
  };
  const error = validate(merged, roster);
  if (error) return { ok: false, error };
  if (hasPeriodLabel(state.reviews, merged.staffId, merged.periodLabel, id)) {
    return { ok: false, error: `${merged.periodLabel.trim()} already has a review for this person — one review per person per period.` };
  }
  commit({
    ...state,
    reviews: state.reviews.map((r) =>
      r.id === id
        ? {
            ...r,
            ...merged,
            periodLabel: merged.periodLabel.trim(),
            strengths: merged.strengths.trim(),
            improvements: merged.improvements.trim(),
            goals: merged.goals.trim(),
            updatedAt: Date.now(),
          }
        : r,
    ),
  });
  logActivity('Updated a performance review', `${merged.staffId} · ${merged.periodLabel.trim()}`, { module: 'staff', severity: 'info' });
  return { ok: true };
}

/** Hand the document to the employee. A blank review cannot be issued. */
export function issueReview(id: string): WriteResult {
  const found = state.reviews.find((r) => r.id === id);
  if (!found) return { ok: false, error: 'Unknown review.' };
  if (found.status === 'acknowledged') return { ok: false, error: 'This review is signed and closed.' };
  if (found.status === 'issued') return { ok: false, error: 'This review is already issued.' };
  if (found.rating === null) return { ok: false, error: 'Issuing needs an overall rating from 1 to 5.' };
  if (!Number.isInteger(found.rating) || found.rating < 1 || found.rating > 5) {
    return { ok: false, error: 'Rating must be a whole number from 1 to 5.' };
  }
  if (!found.strengths.trim() && !found.improvements.trim() && !found.goals.trim()) {
    return { ok: false, error: 'Issuing needs written feedback — a review with no text is not a review.' };
  }
  const now = Date.now();
  commit({ ...state, reviews: state.reviews.map((r) => (r.id === id ? { ...r, status: 'issued', issuedAt: now, updatedAt: now } : r)) });
  logActivity('Issued a performance review', `${found.staffId} · ${found.periodLabel}`, { module: 'staff', severity: 'success' });
  return { ok: true };
}

/** The employee signs. Only an issued review can be acknowledged. */
export function acknowledgeReview(id: string): WriteResult {
  const found = state.reviews.find((r) => r.id === id);
  if (!found) return { ok: false, error: 'Unknown review.' };
  if (found.status === 'acknowledged') return { ok: false, error: 'Already acknowledged.' };
  if (found.status === 'draft') return { ok: false, error: 'This draft was never issued — issue the review before it can be acknowledged.' };
  const now = Date.now();
  commit({ ...state, reviews: state.reviews.map((r) => (r.id === id ? { ...r, status: 'acknowledged', acknowledgedAt: now, updatedAt: now } : r)) });
  logActivity('Acknowledged a performance review', `${found.staffId} · ${found.periodLabel}`, { module: 'staff', severity: 'success' });
  return { ok: true };
}

/* -------------------------------- Derived ---------------------------------- */

const isCounted = (r: StaffReview) => r.status === 'issued' || r.status === 'acknowledged';

/** A venue opens one review per cycle per person; 365 days is the default assumption. */
export const DEFAULT_CYCLE_DAYS = 365;

/**
 * Bands mirror the licence register's DocState vocabulary and day edges:
 * `never` is the worst row (the register's "no-expiry" is neutral for undated
 * papers — here, no signed review ever is not neutral), `overdue` (past the
 * next due date), `due` (≤7 days), `soon` (≤30 days), `current`.
 */
export type ReviewBand = 'never' | 'overdue' | 'due' | 'soon' | 'current';

export interface StalenessRow {
  staffId: string;
  band: ReviewBand;
  /** Whole calendar days until the next review falls due; null = never issued. */
  daysUntilDue: number | null;
  /** The most recent review that was issued (an acknowledged one counts — it was issued first). */
  lastReview: StaffReview | null;
}

/** Latest review whose period was completed, by period end; drafts never count. */
export function latestIssuedFor(staffId: string, reviews: StaffReview[]): StaffReview | null {
  let best: StaffReview | null = null;
  for (const r of reviews) {
    if (r.staffId === staffId && isCounted(r) && (!best || r.periodEnd > best.periodEnd)) best = r;
  }
  return best;
}

/**
 * Rank the roster by how long each person has gone without an issued review —
 * the list a manager actually opens the screen for. A review covering a period
 * ending on `periodEnd` stays current for `cycleDays` after that date; the day
 * maths is batch-expiry's, against local midnights, so DST cannot shift a band.
 */
export function reviewStaleness(
  staff: ReviewRoster,
  reviews: StaffReview[],
  cycleDays = DEFAULT_CYCLE_DAYS,
  today = new Date(),
): StalenessRow[] {
  const rows = staff.map((member): StalenessRow => {
    const last = latestIssuedFor(member.id, reviews);
    if (!last) return { staffId: member.id, band: 'never', daysUntilDue: null, lastReview: null };
    const days = cycleDays + daysToExpiry(last.periodEnd, today);
    const band: ReviewBand = days < 0 ? 'overdue' : days <= DUE_WITHIN_DAYS ? 'due' : days <= SOON_WITHIN_DAYS ? 'soon' : 'current';
    return { staffId: member.id, band, daysUntilDue: days, lastReview: last };
  });
  // Never-reviewed first, then most-overdue first — same ordering rule the
  // licence board uses (rank, then day count).
  return rows.sort((a, b) => (a.daysUntilDue ?? Number.MIN_SAFE_INTEGER) - (b.daysUntilDue ?? Number.MIN_SAFE_INTEGER));
}

/** How many people are past due (or have no issued review at all) this cycle. */
export function countOverdueReviews(
  staff: ReviewRoster,
  reviews: StaffReview[],
  cycleDays = DEFAULT_CYCLE_DAYS,
  today = new Date(),
): number {
  return reviewStaleness(staff, reviews, cycleDays, today).filter((r) => r.band === 'never' || r.band === 'overdue').length;
}

/** Average of the issued ratings for one person; null when nobody has scored them yet. */
export function avgRatingFor(staffId: string, reviews: StaffReview[]): number | null {
  const scored = reviews.filter((r) => r.staffId === staffId && isCounted(r) && r.rating !== null);
  if (!scored.length) return null;
  return scored.reduce((sum, r) => sum + (r.rating ?? 0), 0) / scored.length;
}

/**
 * Average across every person holding a role — a venue reads "the kitchen" as
 * one group, and so does this screen's role rollup.
 */
export function avgRatingForRole(role: string, reviews: StaffReview[], roster: ReviewRoster): number | null {
  const ids = new Set(roster.filter((s) => s.role === role).map((s) => s.id));
  const scored = reviews.filter((r) => ids.has(r.staffId) && isCounted(r) && r.rating !== null);
  if (!scored.length) return null;
  return scored.reduce((sum, r) => sum + (r.rating ?? 0), 0) / scored.length;
}

export const getReviews = (): StaffReview[] => state.reviews;

export function useReviews(): StaffReview[] {
  return useSyncExternalStore(subscribe, getReviews, () => EMPTY_REVIEWS);
}

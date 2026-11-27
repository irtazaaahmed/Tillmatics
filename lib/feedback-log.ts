/**
 * Guest feedback and complaints — the write path.
 *
 * `lib/crm-store.ts` already OWNS these two tables: `bistro_crm_state_v1` holds
 * `feedback` and `complaints`, with readers (`useFeedback()`, `useComplaints()`) and
 * single writers (`setFeedbackList`, `setComplaintsList`). This module does NOT add a
 * third store or a parallel table — it is the validation and lifecycle layer on top of
 * those existing writers, plus the derived numbers the screen is allowed to show.
 *
 * Nothing here seeds a row. Both tables ship empty (the demo rows were deleted by the
 * owner on 2026-10-19, see .qoder-backups/crm-remove-feedback-complaints-20261019),
 * and no screen in the app had ever written one. That is why the screen built on this
 * module leads with intake: without a real writer the register can only ever show an
 * empty state.
 *
 * Conventions fixed here:
 *  - `customerId: 0` means "not on the CRM" (a walk-in). CRM customer ids start at 1
 *    (`lib/crm-store.ts:518`), so 0 can never collide with a real guest.
 *  - `sentiment` is derived from the stored rating, never typed. A guest cannot be
 *    "Positive" on a 2/5.
 *  - `respondedAt` / `resolvedAt` are ISO strings; `date` is a local `yyyy-mm-dd`.
 *  - Compensation is money, so it is validated and rounded through `roundMoney` and a
 *    total only ever comes from rows that exist.
 */

import { logActivity } from '@/lib/audit-store';
import { roundMoney } from '@/lib/einvoice-store';
import {
  getComplaints,
  getCustomers,
  getFeedback,
  setComplaintsList,
  setFeedbackList,
  type Complaint,
  type ComplaintCategory,
  type ComplaintStatus,
  type Feedback,
  type FeedbackCategory,
  type Priority,
  type Sentiment,
} from '@/lib/crm-store';

/* -------------------------------- vocabulary ------------------------------- */

export const FEEDBACK_CATEGORIES: FeedbackCategory[] = ['Food Quality', 'Service', 'Ambiance', 'Delivery', 'Value', 'Overall'];
export const COMPLAINT_CATEGORIES: ComplaintCategory[] = ['Food Quality', 'Service', 'Delivery', 'Billing', 'Hygiene', 'Other'];
export const PRIORITIES: Priority[] = ['Low', 'Medium', 'High', 'Critical'];

/** The guest is not on the CRM. Safe because customer ids begin at 1. */
export const NOT_ON_FILE = 0;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Local yyyy-mm-dd. `toISOString()` would file a pre-midnight entry a day early. */
function localToday(today = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
}

/** Whole days between a stored date and today — never negative, never estimated. */
export function ageDays(date: string, today = localToday()): number {
  if (!ISO_DATE.test(date ?? '')) return 0;
  const [y, m, d] = date.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const then = new Date(y, m - 1, d).getTime();
  const now = new Date(ty, tm - 1, td).getTime();
  if (!Number.isFinite(then) || !Number.isFinite(now)) return 0;
  return Math.max(0, Math.round((now - then) / 86_400_000));
}

/**
 * Sentiment is a function of the rating, so the two stored fields can never disagree.
 * 4+ reads as praise, 3 is neutral, below that is a problem worth a call.
 */
export function sentimentOf(rating: number): Sentiment {
  if (rating >= 4) return 'Positive';
  if (rating === 3) return 'Neutral';
  return 'Negative';
}

const nextRowId = (rows: { id: number }[]): number => (rows.length ? Math.max(...rows.map((r) => r.id)) + 1 : 1);

/** Reads go straight through to the CRM store — this module never keeps a copy. */
const getFeedbackRows = (): Feedback[] => getFeedback();
const getComplaintRows = (): Complaint[] => getComplaints();

/* ------------------------------- feedback ---------------------------------- */

export interface FeedbackInput {
  customerId: number;
  /** Only used when the guest is not on the CRM. */
  customerName?: string;
  rating: string | number;
  category: FeedbackCategory;
  comment: string;
  date?: string;
  /** Ticket number the guest quoted, if they quoted one. Stored as typed. */
  orderId?: string;
  isPublic?: boolean;
}

export type Check<T> = { ok: true; values: T } | { ok: false; error: string };

function resolveGuest(customerId: number, typedName?: string): { ok: true; name: string } | { ok: false; error: string } {
  if (customerId === NOT_ON_FILE) {
    const name = (typedName ?? '').trim();
    return { ok: true, name: name || 'Walk-in guest' };
  }
  const found = getCustomers().find((c) => c.id === customerId);
  if (!found) {
    return { ok: false, error: `No CRM customer with id ${customerId}. Save the guest first, or record this as a walk-in.` };
  }
  return { ok: true, name: found.name };
}

export function validateFeedback(input: FeedbackInput, today = new Date()): Check<Pick<Feedback, 'customerId' | 'customerName' | 'rating' | 'category' | 'comment' | 'date' | 'orderId' | 'sentiment' | 'isPublic'>> {
  const comment = (input.comment ?? '').trim();
  if (comment.length < 5) return { ok: false, error: 'Write down what the guest actually said — at least a few words.' };
  const raw = typeof input.rating === 'number' ? input.rating : Number(String(input.rating).trim());
  if (!Number.isInteger(raw) || raw < 1 || raw > 5) return { ok: false, error: 'The rating must be a whole number of stars from 1 to 5.' };
  const rating = raw;
  if (!FEEDBACK_CATEGORIES.includes(input.category)) return { ok: false, error: 'Pick one of the feedback categories.' };

  const date = (input.date ?? '').trim() || localToday(today);
  if (!ISO_DATE.test(date)) return { ok: false, error: 'The date must be YYYY-MM-DD.' };
  if (date > localToday(today)) return { ok: false, error: 'Feedback cannot be dated in the future.' };

  const guest = resolveGuest(input.customerId, input.customerName);
  if (!guest.ok) return guest;

  const orderId = (input.orderId ?? '').trim() || null;

  return {
    ok: true,
    values: {
      customerId: input.customerId,
      customerName: guest.name,
      rating,
      category: input.category,
      comment,
      date,
      orderId,
      sentiment: sentimentOf(rating),
      isPublic: input.isPublic === true,
    },
  };
}

/** Record a piece of feedback. The reply stays null until someone actually replies. */
export function recordFeedback(input: FeedbackInput, actor: string): { ok: true; row: Feedback } | { ok: false; error: string } {
  const check = validateFeedback(input);
  if (!check.ok) return check;

  let row: Feedback | null = null;
  setFeedbackList((prev) => {
    row = {
      id: nextRowId(prev),
      ...check.values,
      response: null,
      respondedBy: null,
      respondedAt: null,
      helpful: 0,
    };
    return [row, ...prev];
  });
  const saved = row as Feedback | null;
  if (!saved) return { ok: false, error: 'The feedback row was not written.' };

  logActivity('Recorded guest feedback', `${saved.rating}/5 · ${saved.category} · ${saved.customerName}`, { module: 'crm', severity: saved.sentiment === 'Negative' ? 'warning' : 'info' });
  return { ok: true, row: saved };
}

/**
 * Answer a guest. One public reply per record: rewriting it would let the last
 * responder claim the reply, which is exactly what the audit trail exists to prevent.
 */
export function respondToFeedback(id: number, response: string, actor: string): { ok: true } | { ok: false; error: string } {
  const text = (response ?? '').trim();
  if (text.length < 10) return { ok: false, error: 'A reply the guest can act on needs at least a sentence.' };
  const found = getFeedbackRows().find((f) => f.id === id);
  if (!found) return { ok: false, error: 'Feedback entry not found.' };
  if (found.response) return { ok: false, error: `${found.customerName} was already answered by ${found.respondedBy ?? 'the business'}.` };

  setFeedbackList((prev) => prev.map((f) => (f.id === id ? { ...f, response: text, respondedBy: actor, respondedAt: new Date().toISOString() } : f)));
  logActivity('Answered guest feedback', `${found.customerName} · ${found.rating}/5 · by ${actor}`, { module: 'crm', severity: 'success' });
  return { ok: true };
}

/* ------------------------------- complaints -------------------------------- */

export interface ComplaintInput {
  customerId: number;
  customerName?: string;
  category: ComplaintCategory;
  priority: Priority;
  subject: string;
  description: string;
  date?: string;
  orderId?: string;
  followUpDate?: string;
}

/** Where a complaint may legally go next. `Closed` is terminal by design. */
export const COMPLAINT_MOVES: Record<ComplaintStatus, ComplaintStatus[]> = {
  Open: ['In Progress', 'Escalated'],
  'In Progress': ['Resolved', 'Escalated'],
  Escalated: ['In Progress', 'Resolved'],
  Resolved: ['Closed', 'In Progress'],
  Closed: [],
};

export function validateComplaint(input: ComplaintInput, today = new Date()): Check<Pick<Complaint, 'customerId' | 'customerName' | 'category' | 'priority' | 'subject' | 'description' | 'date' | 'orderId' | 'followUpDate'> & { status: ComplaintStatus }> {
  const subject = (input.subject ?? '').trim();
  if (subject.length < 4) return { ok: false, error: 'Give the complaint a subject a colleague can read.' };
  const description = (input.description ?? '').trim();
  if (description.length < 10) return { ok: false, error: 'Describe what happened — ten words minimum, in the guest’s own terms.' };
  if (!COMPLAINT_CATEGORIES.includes(input.category)) return { ok: false, error: 'Pick one of the complaint categories.' };
  if (!PRIORITIES.includes(input.priority)) return { ok: false, error: 'Pick a priority.' };

  const date = (input.date ?? '').trim() || localToday(today);
  if (!ISO_DATE.test(date)) return { ok: false, error: 'The date must be YYYY-MM-DD.' };
  if (date > localToday(today)) return { ok: false, error: 'A complaint cannot be dated in the future.' };

  const followUpDate = (input.followUpDate ?? '').trim() || null;
  if (followUpDate && !ISO_DATE.test(followUpDate)) return { ok: false, error: 'The follow-up date must be YYYY-MM-DD.' };

  const guest = resolveGuest(input.customerId, input.customerName);
  if (!guest.ok) return guest;

  return {
    ok: true,
    values: {
      customerId: input.customerId,
      customerName: guest.name,
      category: input.category,
      priority: input.priority,
      subject,
      description,
      date,
      orderId: (input.orderId ?? '').trim() || null,
      followUpDate,
      status: 'Open',
    },
  };
}

/** Raise a complaint. Nothing is promised here: resolution and compensation stay null. */
export function openComplaint(input: ComplaintInput, actor: string): { ok: true; row: Complaint } | { ok: false; error: string } {
  const check = validateComplaint(input);
  if (!check.ok) return check;
  const { status, ...values } = check.values;

  let row: Complaint | null = null;
  setComplaintsList((prev) => {
    row = {
      id: nextRowId(prev),
      ...values,
      status,
      assignedTo: null,
      resolution: null,
      resolvedAt: null,
      compensation: 0,
    };
    return [row, ...prev];
  });
  const saved = row as Complaint | null;
  if (!saved) return { ok: false, error: 'The complaint row was not written.' };

  logActivity('Opened a complaint', `${saved.priority} · ${saved.category} · ${saved.subject}`, {
    module: 'crm',
    severity: saved.priority === 'Critical' ? 'critical' : 'warning',
  });
  return { ok: true, row: saved };
}

export interface ComplaintMoveOptions {
  resolution?: string;
  compensation?: string | number | null;
  followUpDate?: string;
}

/**
 * Move a complaint along the register. Two things are enforced rather than assumed:
 * a complaint can only be marked Resolved once the resolution is written down, and
 * compensation is only ever recorded at that moment — an unresolved complaint has
 * cost the business nothing, and the numbers on the screen reflect that.
 */
export function moveComplaint(
  id: number,
  next: ComplaintStatus,
  options: ComplaintMoveOptions,
  actor: string,
  today = new Date(),
): { ok: true } | { ok: false; error: string } {
  const found = getComplaintRows().find((c) => c.id === id);
  if (!found) return { ok: false, error: 'Complaint not found.' };
  if (!COMPLAINT_MOVES[found.status].includes(next)) {
    return { ok: false, error: next === 'Closed' && found.status !== 'Resolved'
      ? `A ${found.status.toLowerCase()} complaint cannot be closed — resolve it first.`
      : `${found.status} does not go straight to ${next}.` };
  }

  let resolution = found.resolution;
  let resolvedAt = found.resolvedAt;
  let compensation = found.compensation;
  if (next === 'Resolved') {
    const text = (options.resolution ?? '').trim();
    if (text.length < 10) return { ok: false, error: 'Write what actually resolved it — the guest and the manager both read this.' };
    resolution = text;
    resolvedAt = new Date(today).toISOString();
    const raw = options.compensation;
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      compensation = 0;
    } else {
      // Grouping commas are stripped ("1,500.50" = 1500.50); anything else that
      // will not parse is refused, because roundMoney() turns NaN into a quiet 0.
      const parsed = Number(String(raw).replace(/,/g, '').trim());
      if (!Number.isFinite(parsed)) return { ok: false, error: 'Compensation must be an amount, e.g. 1500 or 1500.50.' };
      if (parsed < 0) return { ok: false, error: 'Compensation cannot be negative — refunding is a separate entry.' };
      compensation = roundMoney(parsed);
    }
  }
  if (next === 'In Progress' && found.status === 'Resolved') {
    // Re-opened: the guest was not satisfied, so the earlier promise no longer stands.
    resolution = null;
    resolvedAt = null;
  }

  const followUp = options.followUpDate === undefined ? found.followUpDate : (options.followUpDate.trim() || null);
  if (followUp && !ISO_DATE.test(followUp)) return { ok: false, error: 'The follow-up date must be YYYY-MM-DD.' };

  setComplaintsList((prev) =>
    prev.map((c) => (c.id === id
      ? {
        ...c,
        status: next,
        resolution,
        resolvedAt,
        compensation,
        followUpDate: followUp,
        // Whoever moves an unassigned complaint owns it from that point on.
        assignedTo: c.assignedTo ?? actor,
      }
      : c)),
  );
  logActivity('Moved a complaint', `${found.subject} · ${found.status} → ${next}${next === 'Resolved' && compensation > 0 ? ` · ${compensation} compensated` : ''} · by ${actor}`, {
    module: 'crm',
    severity: next === 'Escalated' ? 'critical' : next === 'Closed' ? 'success' : 'info',
  });
  return { ok: true };
}

/** Put a name on a complaint. Blank refuses, so an unassigned queue stays visible. */
export function assignComplaint(id: number, assignedTo: string, actor: string): { ok: true } | { ok: false; error: string } {
  const name = (assignedTo ?? '').trim();
  if (!name) return { ok: false, error: 'Say who is handling it.' };
  const found = getComplaintRows().find((c) => c.id === id);
  if (!found) return { ok: false, error: 'Complaint not found.' };
  if (found.status === 'Closed') return { ok: false, error: 'This complaint is closed.' };
  setComplaintsList((prev) => prev.map((c) => (c.id === id ? { ...c, assignedTo: name } : c)));
  logActivity('Assigned a complaint', `${found.subject} → ${name} · by ${actor}`, { module: 'crm', severity: 'info' });
  return { ok: true };
}

/* --------------------------- derived, pure, assertable --------------------- */

export interface FeedbackStats {
  count: number;
  /** Mean of the stored ratings, 1 dp. Null when nothing is on file. */
  avg: number | null;
  negative: number;
  /** Ratings that were never answered — the number a manager owes somebody. */
  unanswered: number;
  byCategory: Map<FeedbackCategory, number>;
}

export function feedbackStats(rows: Feedback[]): FeedbackStats {
  const byCategory = new Map<FeedbackCategory, number>();
  let total = 0;
  let negative = 0;
  let unanswered = 0;
  for (const r of rows) {
    total += r.rating;
    // ponytail: counted negative when the stored label OR the score says so, so a
    // row written before sentiment was derived cannot hide a bad review.
    if (r.sentiment === 'Negative' || r.rating <= 2) negative += 1;
    if (!r.response) unanswered += 1;
    byCategory.set(r.category, (byCategory.get(r.category) ?? 0) + 1);
  }
  return {
    count: rows.length,
    avg: rows.length ? Math.round((total / rows.length) * 10) / 10 : null,
    negative,
    unanswered,
    byCategory,
  };
}

export interface ComplaintStats {
  count: number;
  active: number;
  escalated: number;
  awaitingClosure: number;
  closed: number;
  /** Follow-up dates that have passed on a complaint that is not closed. */
  followUpDue: number;
  compensation: number;
  criticalOpen: number;
}

export function complaintStats(rows: Complaint[], today = new Date()): ComplaintStats {
  const day = localToday(today);
  let followUpDue = 0;
  let compensation = 0;
  for (const r of rows) {
    if (r.followUpDate && r.followUpDate < day && r.status !== 'Closed') followUpDue += 1;
    // Only a resolved or closed complaint can have paid out anything.
    if (r.resolution) compensation += roundMoney(r.compensation || 0);
  }
  return {
    count: rows.length,
    active: rows.filter((r) => r.status === 'Open' || r.status === 'In Progress').length,
    escalated: rows.filter((r) => r.status === 'Escalated').length,
    awaitingClosure: rows.filter((r) => r.status === 'Resolved').length,
    closed: rows.filter((r) => r.status === 'Closed').length,
    followUpDue,
    compensation: roundMoney(compensation),
    criticalOpen: rows.filter((r) => r.priority === 'Critical' && r.status !== 'Closed').length,
  };
}

/**
 * Does the ticket the guest quoted exist in this till's own order list?
 * Matched on `orderNumber`, which is the number printed on the receipt. When it
 * does not match, the screen says "not on file" instead of linking to nothing.
 */
export function ticketOnFile(orderId: string | null, orders: { orderNumber: number }[]): boolean {
  if (!orderId) return false;
  // Receipts print the number with a prefix (see invoiceLabelOf in
  // lib/notification-sync.ts), so compare on the digits, not the whole string.
  const digits = orderId.replace(/\D/g, '');
  if (!digits) return false;
  const quoted = Number(digits);
  return Number.isFinite(quoted) && orders.some((o) => o.orderNumber === quoted);
}

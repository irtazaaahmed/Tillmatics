/**
 * Actions — the manager's to-do list, DERIVED.
 *
 * Nothing here stores anything. Each row is a live read of the store that owns
 * the underlying record, computed by the very export that store's own screen
 * uses: `isOverdue` for the HACCP board, `docState` / `certState` for the paper
 * registers, `pendingTotals` / `outstandingApprovedPaisa` for claims,
 * `computeSupplierAlerts`' rows for suppliers, `isOpenRecall` for recalls,
 * `countOverdueReviews` for reviews. A persisted checklist would be a second
 * source of truth about what is outstanding — and it would be the wrong one
 * within a day. A row disappears when the work behind it disappears; there is
 * nothing to tick off, and nothing to disagree with.
 *
 * Because the band edges arrive through docState/certState (which read
 * DUE_WITHIN_DAYS / SOON_WITHIN_DAYS from lib/licence-store), Actions cannot
 * report a licence as due that the Licences screen calls valid. Same rules
 * for the same paper, asserted in __tests__/action-rollup.check.mjs.
 *
 * Money is carried as rupees on `amount`, converted from paisa with the claim
 * store's own `fromPaisa`; this module never formats it (that is
 * `formatMoney`'s job in the screen) and never scales or estimates it. A row
 * with nothing behind it is not emitted at all — counts here are always equal
 * to the source rows, and a zero has no business on a to-do list.
 */

import { isOverdue, latestByPoint, type CcpPoint, type TempReading } from '@/lib/haccp-store';
import {
  certState,
  pointsWithoutTrainedHands,
  readingsLoggedWhileUntrained,
  type StaffCertification,
} from '@/lib/certification-store';
import { DUE_WITHIN_DAYS, SOON_WITHIN_DAYS, docState, type StatutoryDoc } from '@/lib/licence-store';
import { isOpenRecall, type RecallCase } from '@/lib/recall-store';
import {
  fromPaisa,
  outstandingApprovedPaisa,
  pendingTotals,
  type ExpenseClaim,
} from '@/lib/expense-claim-store';
import { countOverdueReviews, type StaffReview } from '@/lib/review-store';
import type { StaffMember } from '@/components/staff/staff-data';

export type ActionGroup = 'quality' | 'people' | 'stock' | 'till';

export const ACTION_GROUP_LABEL: Record<ActionGroup, string> = {
  quality: 'Compliance & quality',
  people: 'Staff admin',
  stock: 'Stock & suppliers',
  till: 'On the till',
};

export interface ActionRow {
  /** Stable id — the row's own signal, not a stored record id. */
  id: string;
  group: ActionGroup;
  tone: 'bad' | 'warn' | 'idle';
  title: string;
  /** One sentence naming the real records, so the count can be checked by eye. */
  detail: string;
  count: number;
  /** Rupees the row is about, when it is a money row; undefined otherwise. */
  amount?: number;
  /** The admin tab that owns the records — every row is navigable. */
  tab: string;
  actionLabel: string;
}

/**
 * Structural inputs on purpose: the screen hands each store's rows in, so this
 * module imports no store's runtime beyond the pure helpers it calls, and the
 * check can feed it exact rows and assert the counts match them.
 */
export interface ActionSources {
  points: CcpPoint[];
  readings: TempReading[];
  certs: StaffCertification[];
  staff: Pick<StaffMember, 'id' | 'role' | 'status'>[];
  licences: StatutoryDoc[];
  recalls: RecallCase[];
  claims: ExpenseClaim[];
  reviews: StaffReview[];
  /** Live inventory items; the predicate matches the one inventory-store's own
   *  reorder-alert site uses (`status === 'Low Stock' || 'Out of Stock'`). */
  stock: { name: string; status: string }[];
  /** The rows `useSupplierAlerts()` returns. */
  supplierAlerts: { kind: string; name: string; amount: number }[];
  /** Unread critical/warning checkout alerts — `urgent` is set by the caller
   *  through `resolveKind`, the same registry the Notifications screen reads. */
  tillAlerts: { ts: number; urgent: boolean }[];
}

export interface ActionOptions {
  now?: number;
  today?: Date;
  /** Header period, applied ONLY to dated-event signals (untrained readings,
   *  unread till alerts). Current-state signals — an expired licence, a claim
   *  awaiting payout — are always current; a period filter that hid them from
   *  a to-do list would be a hazard, not a feature. */
  eventWindow?: { start: number; end: number } | null;
}

/** A couple of names so the detail line is checkable, not just countable. */
function sampleNames(names: string[]): string {
  const head = names.slice(0, 2).join(', ');
  return names.length > 2 ? `${head} +${names.length - 2} more` : head;
}

export function deriveActions(sources: ActionSources, opts: ActionOptions = {}): ActionRow[] {
  const now = opts.now ?? Date.now();
  const today = opts.today ?? new Date(now);
  const win = opts.eventWindow ?? null;
  const rows: ActionRow[] = [];
  const push = (row: ActionRow) => {
    if (row.count > 0) rows.push(row);
  };

  // ---- HACCP: checks due, deviations open, training gaps -------------------
  const active = sources.points.filter((p) => p.active);
  const latest = latestByPoint(sources.readings);
  const checksDue = active.filter((p) => isOverdue(p, latest.get(p.id), now));
  push({
    id: 'haccp-checks',
    group: 'quality',
    tone: 'warn',
    title: 'Temperature checks due',
    detail: `${checksDue.length} of ${active.length} active control points are past their check interval`,
    count: checksDue.length,
    tab: 'haccp',
    actionLabel: 'Open HACCP',
  });

  const openDeviations = sources.readings.filter((r) => r.deviation && !r.correctiveAction);
  push({
    id: 'haccp-deviations',
    group: 'quality',
    tone: 'bad',
    title: 'Open HACCP deviations',
    detail: openDeviations.length
      ? `Readings on ${sampleNames(openDeviations.map((r) => r.pointId))} still have no corrective action`
      : '',
    count: openDeviations.length,
    tab: 'haccp',
    actionLabel: 'Open HACCP',
  });

  const untrainedReadings = readingsLoggedWhileUntrained(sources.certs, sources.points, sources.readings, today).filter(
    (r) => !win || (r.loggedAt >= win.start && r.loggedAt <= win.end),
  );
  push({
    id: 'haccp-untrained-readings',
    group: 'quality',
    tone: 'bad',
    title: 'Readings logged without cover',
    detail: `${untrainedReadings.length} logged by a hand whose paper was expired or never existed on the day`,
    count: untrainedReadings.length,
    tab: 'certifications',
    actionLabel: 'Open Training',
  });

  const unheld = pointsWithoutTrainedHands(sources.certs, sources.staff, sources.points, today);
  push({
    id: 'cert-trained-hands',
    group: 'quality',
    tone: 'bad',
    title: 'Control points with nobody trained',
    detail: `${unheld.length ? sampleNames(unheld.map((p) => p.name)) : ''} ${unheld.length === 1 ? 'has' : 'have'} no currently-certified active staff member who may log them`,
    count: unheld.length,
    tab: 'certifications',
    actionLabel: 'Open Training',
  });

  // ---- Paper registers: licences and certifications -------------------------
  // docState/certState ARE the band rules; calling them is the reuse.
  const expiredDocs = sources.licences.filter((d) => docState(d, today) === 'expired');
  const dueDocs = sources.licences.filter((d) => docState(d, today) === 'due');
  const soonDocs = sources.licences.filter((d) => docState(d, today) === 'soon');
  const oldestExpired = [...expiredDocs].sort((a, b) => (a.expiresOn ?? '').localeCompare(b.expiresOn ?? ''))[0];
  push({
    id: 'licence-expired',
    group: 'quality',
    tone: 'bad',
    title: 'Licences expired',
    detail: oldestExpired ? `Oldest: ${oldestExpired.name} — expired ${oldestExpired.expiresOn}` : '',
    count: expiredDocs.length,
    tab: 'documents',
    actionLabel: 'Open Licences',
  });
  push({
    id: 'licence-due',
    group: 'quality',
    tone: 'warn',
    title: 'Licences due for renewal',
    detail: `Expiring within ${DUE_WITHIN_DAYS} days`,
    count: dueDocs.length,
    tab: 'documents',
    actionLabel: 'Open Licences',
  });
  push({
    id: 'licence-soon',
    group: 'quality',
    tone: 'idle',
    title: 'Licences expiring soon',
    detail: `Expiring within ${SOON_WITHIN_DAYS} days — start the paperwork now`,
    count: soonDocs.length,
    tab: 'documents',
    actionLabel: 'Open Licences',
  });

  const expiredCerts = sources.certs.filter((c) => certState(c, today) === 'expired');
  const dueCerts = sources.certs.filter((c) => certState(c, today) === 'due');
  push({
    id: 'cert-expired',
    group: 'quality',
    tone: 'bad',
    title: 'Staff certificates expired',
    detail: `${expiredCerts.length} active paper${expiredCerts.length === 1 ? '' : 's'} past their expiry date`,
    count: expiredCerts.length,
    tab: 'certifications',
    actionLabel: 'Open Training',
  });
  push({
    id: 'cert-due',
    group: 'quality',
    tone: 'warn',
    title: 'Staff certificates due',
    detail: `Expiring within ${DUE_WITHIN_DAYS} days`,
    count: dueCerts.length,
    tab: 'certifications',
    actionLabel: 'Open Training',
  });

  // ---- Recalls --------------------------------------------------------------
  const openRecalls = sources.recalls.filter(isOpenRecall);
  const classI = openRecalls.filter((c) => c.severity === 'Class I').length;
  push({
    id: 'recall-open',
    group: 'quality',
    tone: classI > 0 ? 'bad' : 'warn',
    title: 'Open recall cases',
    detail: `${classI} Class I of ${openRecalls.length} open — stock from the matched lots is still on hand`,
    count: openRecalls.length,
    amount: openRecalls.reduce((sum, c) => sum + c.valueAtRisk, 0),
    tab: 'lot-recall',
    actionLabel: 'Open Recall',
  });

  // ---- Claims and reviews ---------------------------------------------------
  const pending = pendingTotals(sources.claims);
  push({
    id: 'claims-pending',
    group: 'people',
    tone: 'warn',
    title: 'Claims awaiting a decision',
    detail: `${pending.count} submitted claim${pending.count === 1 ? '' : 's'} in the register`,
    count: pending.count,
    amount: fromPaisa(pending.paisa),
    tab: 'expense-claims',
    actionLabel: 'Open Claims',
  });
  const approvedCount = sources.claims.filter((c) => c.status === 'approved').length;
  push({
    id: 'claims-payout',
    group: 'people',
    tone: 'warn',
    title: 'Approved claims awaiting payout',
    detail: `${approvedCount} approved but not yet settled — the staff money still owed`,
    count: approvedCount,
    amount: fromPaisa(outstandingApprovedPaisa(sources.claims)),
    tab: 'expense-claims',
    actionLabel: 'Open Claims',
  });
  const overdueReviews = countOverdueReviews(sources.staff, sources.reviews, undefined, today);
  push({
    id: 'reviews-overdue',
    group: 'people',
    tone: 'warn',
    title: 'Reviews past due',
    detail: `${overdueReviews} on the roster never reviewed or past their cycle date`,
    count: overdueReviews,
    tab: 'reviews',
    actionLabel: 'Open Reviews',
  });

  // ---- Stock and suppliers ----------------------------------------------------
  const out = sources.stock.filter((i) => i.status === 'Out of Stock');
  push({
    id: 'stock-out',
    group: 'stock',
    tone: 'bad',
    title: 'Items out of stock',
    detail: `${sampleNames(out.map((i) => i.name))} — sales are being blocked now`,
    count: out.length,
    tab: 'stock-levels',
    actionLabel: 'Open Stock',
  });
  const low = sources.stock.filter((i) => i.status === 'Low Stock');
  push({
    id: 'stock-low',
    group: 'stock',
    tone: 'warn',
    title: 'Items below reorder point',
    detail: `${sampleNames(low.map((i) => i.name))} at or under their reorder level`,
    count: low.length,
    tab: 'stock-levels',
    actionLabel: 'Open Stock',
  });
  const overdueSuppliers = sources.supplierAlerts.filter((a) => a.kind === 'overdue');
  push({
    id: 'supplier-overdue',
    group: 'stock',
    tone: 'bad',
    title: 'Supplier payments overdue',
    detail: `${sampleNames(overdueSuppliers.map((a) => a.name))} past their due dates`,
    count: overdueSuppliers.length,
    amount: overdueSuppliers.reduce((sum, a) => sum + a.amount, 0),
    tab: 'payments',
    actionLabel: 'Open Payments',
  });
  const overLimit = sources.supplierAlerts.filter((a) => a.kind === 'over-limit');
  const nearLimit = sources.supplierAlerts.filter((a) => a.kind === 'near-limit');
  push({
    id: 'supplier-credit',
    group: 'stock',
    tone: overLimit.length > 0 ? 'bad' : 'warn',
    title: 'Supplier credit at the limit',
    detail: `${overLimit.length} over their credit limit, ${nearLimit.length} at 90% or more`,
    count: overLimit.length + nearLimit.length,
    tab: 'payments',
    actionLabel: 'Open Payments',
  });

  // ---- The till ---------------------------------------------------------------
  const urgentTill = sources.tillAlerts.filter((a) => a.urgent && (!win || (a.ts >= win.start && a.ts <= win.end)));
  push({
    id: 'till-urgent',
    group: 'till',
    tone: 'bad',
    title: 'Unread critical till alerts',
    detail: `${urgentTill.length} unread payment / stock alert${urgentTill.length === 1 ? '' : 's'} from the checkout feed`,
    count: urgentTill.length,
    tab: 'notifications',
    actionLabel: 'Open Notifications',
  });

  return rows;
}

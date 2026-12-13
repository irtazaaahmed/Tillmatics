'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Staff ▸ Reviews — Performance Appraisals, Role Benchmarks, Staleness Alerts & Print Sheet.

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Plus,
  Printer,
  Search,
  Send,
  Star,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  Textarea,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  acknowledgeReview,
  avgRatingForRole,
  countOverdueReviews,
  createReview,
  issueReview,
  reviewStaleness,
  updateReview,
  useReviews,
  type ReviewStatus,
  type StaffReview,
} from '@/lib/review-store';
import { useCurrentUserId, useStaff } from '@/lib/staff-store';
import { fullName, todayISO } from '@/components/staff/staff-data';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const STATUS_OPTIONS: { key: 'all' | ReviewStatus; label: string }[] = [
  { key: 'all', label: 'All Statuses' },
  { key: 'draft', label: 'Draft' },
  { key: 'issued', label: 'Issued' },
  { key: 'acknowledged', label: 'Acknowledged' },
];

const STATUS_TONE: Record<ReviewStatus, string> = {
  draft: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
  issued: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  acknowledged: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
};

const STATUS_LABEL: Record<ReviewStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  acknowledged: 'Acknowledged',
};

const COL_WIDTHS = [215, 130, 105, 105, 125, 115, 160];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

function StarRow({ rating }: { rating: number | null }) {
  if (rating === null) return <span className="text-gray-400">Unscored</span>;
  return (
    <span className="inline-flex items-center gap-0.5" title={`${rating} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`h-3.5 w-3.5 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-gray-200'}`}
        />
      ))}
    </span>
  );
}

function printAppraisalSheet(r: StaffReview, subjectName: string, reviewerName: string, role: string) {
  const win = window.open('', '_blank', 'width=760,height=680');
  if (!win) return;
  const html = `<!doctype html><html><head><title>Appraisal ${subjectName} — ${r.periodLabel}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; padding: 36px; color: #111; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { color: #666; font-size: 12px; margin-bottom: 24px; }
    .meta { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; background: #f9fafb; padding: 14px; border-radius: 8px; font-size: 12.5px; margin-bottom: 20px; }
    .box { border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px; margin-bottom: 14px; }
    .box h3 { margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: #555; }
    .box p { margin: 0; font-size: 13px; line-height: 1.5; }
    .sig { margin-top: 40px; display: flex; justify-content: space-between; gap: 40px; }
    .sig div { flex: 1; border-top: 1px solid #111; padding-top: 8px; font-size: 12px; color: #555; }
  </style></head><body>
    <h1>Performance Appraisal — ${r.periodLabel}</h1>
    <div class="sub">Restaurant POS ERP HR · Status: ${STATUS_LABEL[r.status]}</div>
    <div class="meta">
      <div><strong>Employee:</strong> ${subjectName} (${role})</div>
      <div><strong>Reviewer:</strong> ${reviewerName}</div>
      <div><strong>Period Ending:</strong> ${r.periodEnd}</div>
      <div><strong>Overall Rating:</strong> ${r.rating !== null ? `${r.rating} / 5` : 'Unscored'}</div>
    </div>
    <div class="box"><h3>Key Strengths</h3><p>${r.strengths || '—'}</p></div>
    <div class="box"><h3>Areas to Improve</h3><p>${r.improvements || '—'}</p></div>
    <div class="box"><h3>Goals for Next Period</h3><p>${r.goals || '—'}</p></div>
    <div class="sig">
      <div>Employee Acknowledgement &amp; Date</div>
      <div>Reviewer Signature &amp; Date</div>
    </div>
    <script>window.print();</script>
  </body></html>`;
  win.document.write(html);
  win.document.close();
}

/* ---------------------------------- Root ---------------------------------- */

export default function ReviewsScreen() {
  const reviews = useReviews();
  const staff = useStaff();
  const actorId = useCurrentUserId();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReviewStatus>('all');
  const [statusOpen, setStatusOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StaffReview | null>(null);
  const [staffId, setStaffId] = useState('');
  const [reviewerId, setReviewerId] = useState('');
  const [periodLabel, setPeriodLabel] = useState('');
  const [periodEnd, setPeriodEnd] = useState(todayISO());
  const [rating, setRating] = useState('4');
  const [strengths, setStrengths] = useState('');
  const [improvements, setImprovements] = useState('');
  const [goals, setGoals] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const nameOf = (id: string) => {
    const m = staffById.get(id);
    return m ? fullName(m) : id;
  };

  const staleness = useMemo(() => reviewStaleness(staff, reviews), [staff, reviews]);
  const dueOrNever = useMemo(
    () => staleness.filter((s) => s.band === 'never' || s.band === 'overdue' || s.band === 'due'),
    [staleness],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reviews.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return [nameOf(r.staffId), nameOf(r.reviewerId), r.periodLabel, r.strengths, r.goals].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [reviews, statusFilter, search, staffById]);

  const draftCount = reviews.filter((r) => r.status === 'draft').length;
  const overdueCount = countOverdueReviews(staff, reviews);
  const rated = reviews.filter((r) => r.rating !== null);
  const avgRating =
    rated.length > 0 ? (rated.reduce((s, r) => s + (r.rating ?? 0), 0) / rated.length).toFixed(1) : '—';

  const ratingDist = useMemo(() => {
    const counts = [5, 4, 3, 2, 1].map((n) => ({
      stars: n,
      count: rated.filter((r) => r.rating === n).length,
    }));
    return counts;
  }, [rated]);

  useEffect(() => {
    return registerExportProvider('reviews', () => ({
      filename: 'staff-reviews',
      headers: ['Staff', 'Role', 'Reviewer', 'Period', 'Period End', 'Rating', 'Status', 'Strengths', 'Improvements', 'Goals'],
      rows: filtered.map((r) => [
        nameOf(r.staffId),
        staffById.get(r.staffId)?.role ?? 'staff',
        nameOf(r.reviewerId),
        r.periodLabel,
        r.periodEnd,
        r.rating ?? '',
        STATUS_LABEL[r.status],
        r.strengths,
        r.improvements,
        r.goals,
      ]),
    }));
  }, [filtered]);

  const openNew = (preselectStaffId?: string) => {
    const q = Math.ceil((new Date().getMonth() + 1) / 3);
    const defaultSubject = preselectStaffId ?? staff.find((s) => s.id !== actorId)?.id ?? staff[0]?.id ?? '';
    const defaultReviewer =
      actorId && actorId !== defaultSubject
        ? actorId
        : staff.find((s) => s.id !== defaultSubject)?.id ?? staff[0]?.id ?? '';
    setEditing(null);
    setStaffId(defaultSubject);
    setReviewerId(defaultReviewer);
    setPeriodLabel(`${new Date().getFullYear()}-Q${q}`);
    setPeriodEnd(todayISO());
    setRating('4');
    setStrengths('');
    setImprovements('');
    setGoals('');
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (r: StaffReview) => {
    setEditing(r);
    setStaffId(r.staffId);
    setReviewerId(r.reviewerId);
    setPeriodLabel(r.periodLabel);
    setPeriodEnd(r.periodEnd);
    setRating(r.rating !== null ? String(r.rating) : '');
    setStrengths(r.strengths);
    setImprovements(r.improvements);
    setGoals(r.goals);
    setFormErr(null);
    setModalOpen(true);
  };

  const handleSave = () => {
    setFormErr(null);
    const payload = {
      staffId,
      reviewerId,
      periodLabel: periodLabel.trim(),
      periodEnd,
      rating: rating ? Number.parseInt(rating, 10) : null,
      strengths: strengths.trim(),
      improvements: improvements.trim(),
      goals: goals.trim(),
    };
    const out = editing ? updateReview(editing.id, payload, staff) : createReview(payload, staff);
    if (!out.ok) {
      setFormErr(out.error);
      return;
    }
    push(editing ? `Updated review for ${nameOf(staffId)}` : `Created review for ${nameOf(staffId)}`, 'success');
    setModalOpen(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Appraisals"
          value={String(reviews.length)}
          delta=""
          positive
          hint={`${reviews.filter((r) => r.status === 'acknowledged').length} acknowledged by staff`}
          icon={FileText}
        />
        <StatCard
          label="Drafts Pending Issue"
          value={String(draftCount)}
          delta=""
          positive={draftCount === 0}
          hint="Review & issue to staff"
          icon={Send}
        />
        <StatCard
          label="Overdue / Unreviewed"
          value={String(dueOrNever.length)}
          delta=""
          positive={dueOrNever.length === 0}
          valueClassName={dueOrNever.length > 0 ? 'text-amber-700' : 'text-gray-900'}
          hint={`${overdueCount} past annual review cycle`}
          icon={AlertTriangle}
        />
        <StatCard
          label="Team Avg Rating"
          value={avgRating === '—' ? '—' : `${avgRating} / 5`}
          delta=""
          positive
          hint={`Across ${rated.length} scored reviews`}
          icon={Star}
        />
      </div>

      {/* Staleness & Calibration Strip */}
      {(dueOrNever.length > 0 || rated.length > 0) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            {dueOrNever.length > 0 && (
              <>
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span className="font-semibold text-gray-900">Due for review:</span>
                {dueOrNever.slice(0, 5).map((s) => (
                  <button
                    key={s.staffId}
                    type="button"
                    onClick={() => openNew(s.staffId)}
                    className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-800 hover:bg-gray-900 hover:text-white"
                  >
                    <Plus className="h-3 w-3" />
                    {nameOf(s.staffId)}
                  </button>
                ))}
              </>
            )}
          </div>
          {rated.length > 0 && (
            <div className="flex items-center gap-2 text-[11px] text-gray-500">
              <span className="font-semibold text-gray-700">Distribution:</span>
              {ratingDist
                .filter((d) => d.count > 0)
                .map((d) => (
                  <span key={d.stars} className="rounded bg-gray-100 px-1.5 py-0.5 font-medium tabular-nums text-gray-800">
                    {d.stars}★: {d.count}
                  </span>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Row 2: Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search staff member, reviewer, period, or goals..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{STATUS_OPTIONS.find((s) => s.key === statusFilter)?.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${statusOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={6} className="z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl">
            {STATUS_OPTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setStatusFilter(s.key);
                  setStatusOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  statusFilter === s.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {s.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        <Button onClick={() => openNew()} className="h-9 shrink-0">
          <Plus className="h-3.5 w-3.5" /> New Review
        </Button>
      </div>

      {/* Row 3: ERP Table with Expandable Appraisal Sheet */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Staff Member</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Reviewer</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Period</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Period End</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Rating</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={reviews.length === 0 ? 'No performance reviews yet' : 'No reviews match your filter'} />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const open = expandedId === r.id;
                  const role = staffById.get(r.staffId)?.role ?? 'staff';
                  const roleAvg = avgRatingForRole(role, reviews, staff);
                  return (
                    <Fragment key={r.id}>
                      <tr className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle">
                          <button
                            type="button"
                            onClick={() => setExpandedId(open ? null : r.id)}
                            className="flex w-full items-center gap-2 text-left"
                          >
                            {open ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-gray-900">{nameOf(r.staffId)}</p>
                              <p className="truncate text-[10px] capitalize text-gray-400">{role}</p>
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-2.5 align-middle text-gray-700">{nameOf(r.reviewerId)}</td>
                        <td className="px-3 py-2.5 align-middle font-medium text-gray-900">{r.periodLabel}</td>
                        <td className="px-3 py-2.5 align-middle text-[11px] tabular-nums text-gray-600">{r.periodEnd}</td>
                        <td className="px-3 py-2.5 align-middle">
                          <StarRow rating={r.rating} />
                          {roleAvg !== null && r.rating !== null && (
                            <p className="mt-0.5 text-[10px] text-gray-400">
                              Role avg {roleAvg.toFixed(1)}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span className={`inline-flex items-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[r.status]}`}>
                            {STATUS_LABEL[r.status]}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-1">
                            {r.status === 'draft' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEdit(r)}
                                  title="Edit draft"
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100"
                                >
                                  <img src="/icons/edit.png" alt="Edit" className="h-[15px] w-[15px] object-contain" />
                                </button>
                                <Button
                                  onClick={() => {
                                    const out = issueReview(r.id);
                                    push(out.ok ? `Issued review for ${nameOf(r.staffId)}` : out.error, out.ok ? 'success' : 'error');
                                  }}
                                  className="h-7 px-2.5 text-[11px]"
                                >
                                  Issue
                                </Button>
                              </>
                            )}
                            {r.status === 'issued' && (
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  const out = acknowledgeReview(r.id);
                                  push(out.ok ? `Marked ${nameOf(r.staffId)}'s review acknowledged` : out.error, out.ok ? 'success' : 'error');
                                }}
                                className="h-7 px-2.5 text-[11px]"
                              >
                                <CheckCircle2 className="h-3 w-3 text-emerald-700" /> Ack
                              </Button>
                            )}
                            <button
                              type="button"
                              onClick={() => printAppraisalSheet(r, nameOf(r.staffId), nameOf(r.reviewerId), role)}
                              title="Print appraisal sheet"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100"
                            >
                              <Printer className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {open && (
                        <tr className="bg-gray-50/80">
                          <td colSpan={COL_WIDTHS.length} className="px-6 py-3.5">
                            <div className="grid gap-3 text-xs sm:grid-cols-3">
                              <div className="rounded-lg border border-gray-200 bg-white p-3">
                                <p className="font-semibold text-gray-900">Key Strengths</p>
                                <p className="mt-1 text-gray-600">{r.strengths || '—'}</p>
                              </div>
                              <div className="rounded-lg border border-gray-200 bg-white p-3">
                                <p className="font-semibold text-gray-900">Areas to Improve</p>
                                <p className="mt-1 text-gray-600">{r.improvements || '—'}</p>
                              </div>
                              <div className="rounded-lg border border-gray-200 bg-white p-3">
                                <p className="font-semibold text-gray-900">Next Period Goals</p>
                                <p className="mt-1 text-gray-600">{r.goals || '—'}</p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > 0 && (
          <div className="shrink-0 border-t border-gray-200 bg-gray-50 px-4 py-2.5 text-xs font-semibold text-gray-700">
            Showing {filtered.length} of {reviews.length} reviews · Team avg: {avgRating} · {dueOrNever.length} staff due/unreviewed
          </div>
        )}
      </div>

      {/* Create / Edit Review Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={editing ? `Edit Review — ${editing.periodLabel}` : 'New Performance Review'}
          subtitle="Reviewer must be a different staff member than the subject."
          footer={
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{editing ? 'Save Draft' : 'Create Review'}</Button>
            </div>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Staff Member</FieldLabel>
                <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {fullName(s)} ({s.role})
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Reviewer</FieldLabel>
                <Select value={reviewerId} onChange={(e) => setReviewerId(e.target.value)}>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {fullName(s)} ({s.role})
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Period Label</FieldLabel>
                <Input value={periodLabel} onChange={(e) => setPeriodLabel(e.target.value)} placeholder="2026-Q4" />
              </div>
              <div>
                <FieldLabel>Period End</FieldLabel>
                <Input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Rating (1–5)</FieldLabel>
                <Select value={rating} onChange={(e) => setRating(e.target.value)}>
                  <option value="">Unscored</option>
                  <option value="5">5 — Exceptional</option>
                  <option value="4">4 — Exceeds</option>
                  <option value="3">3 — Meets</option>
                  <option value="2">2 — Developing</option>
                  <option value="1">1 — Needs Action</option>
                </Select>
              </div>
            </div>
            <div>
              <FieldLabel>Strengths</FieldLabel>
              <Textarea value={strengths} onChange={(e) => setStrengths(e.target.value)} rows={2} placeholder="Key strengths observed..." />
            </div>
            <div>
              <FieldLabel>Areas to Improve</FieldLabel>
              <Textarea value={improvements} onChange={(e) => setImprovements(e.target.value)} rows={2} placeholder="Focus areas..." />
            </div>
            <div>
              <FieldLabel>Goals for Next Period</FieldLabel>
              <Textarea value={goals} onChange={(e) => setGoals(e.target.value)} rows={2} placeholder="Measurable targets..." />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

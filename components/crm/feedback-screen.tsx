'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// CRM ▸ Feedback & Complaints — Guest Ratings, Replies, and Complaint Resolution Queue.

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCheck,
  ChevronDown,
  CircleDollarSign,
  Inbox,
  MessageSquare,
  Search,
  Send,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DateField } from '@/components/ui/date-field';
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
  ageDays,
  assignComplaint,
  COMPLAINT_CATEGORIES,
  COMPLAINT_MOVES,
  complaintStats,
  FEEDBACK_CATEGORIES,
  feedbackStats,
  moveComplaint,
  NOT_ON_FILE,
  openComplaint,
  PRIORITIES,
  recordFeedback,
  respondToFeedback,
  ticketOnFile,
} from '@/lib/feedback-log';
import {
  useComplaints,
  useCustomers,
  useFeedback,
  type Complaint,
  type ComplaintCategory,
  type ComplaintStatus,
  type Feedback,
  type FeedbackCategory,
  type Priority,
} from '@/lib/crm-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { useStaff } from '@/lib/staff-store';
import { fullName, todayISO } from '@/components/staff/staff-data';
import { actorName } from '@/lib/session-store';
import { registerExportProvider } from '@/lib/csv-export';
import { clickToChatLink } from '@/lib/whatsapp-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

type ViewMode = 'feedback' | 'complaints';

const SENTIMENT_TONE: Record<string, string> = {
  Positive: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  Neutral: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Negative: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
};

const PRIORITY_TONE: Record<Priority, string> = {
  Critical: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
  High: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Medium: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
  Low: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
};

const STATUS_TONE: Record<ComplaintStatus, string> = {
  Open: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  'In Progress': 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/15',
  Escalated: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
  Resolved: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  Closed: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
};

const FB_COLS = [165, 110, 120, 270, 105, 115, 105];
const FB_MIN_W = FB_COLS.reduce((a, b) => a + b, 0);

const CO_COLS = [230, 95, 115, 80, 125, 115, 120, 100];
const CO_MIN_W = CO_COLS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

/* ---------------------------------- Root ---------------------------------- */

export default function FeedbackScreen() {
  const feedbackRows = useFeedback();
  const complaintRows = useComplaints();
  const customers = useCustomers();
  const staff = useStaff();
  const orders = usePosOrders();
  const { push } = useToast();

  const [mode, setMode] = useState<ViewMode>('feedback');
  const [modeOpen, setModeOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [fbSentiment, setFbSentiment] = useState<'all' | 'Positive' | 'Neutral' | 'Negative'>('all');
  const [fbCatFilter, setFbCatFilter] = useState<string>('all');
  const [fbReplyFilter, setFbReplyFilter] = useState<'all' | 'unreplied' | 'replied'>('all');
  const [coStatusFilter, setCoStatusFilter] = useState<'all' | ComplaintStatus>('all');
  const [coPrioFilter, setCoPrioFilter] = useState<'all' | Priority>('all');
  const [coFocusFilter, setCoFocusFilter] = useState<'all' | 'overdue' | 'unassigned'>('all');
  const [insightsOpen, setInsightsOpen] = useState(false);

  // Log Feedback modal
  const [fbOpen, setFbOpen] = useState(false);
  const [fbCustomerId, setFbCustomerId] = useState(String(NOT_ON_FILE));
  const [fbName, setFbName] = useState('');
  const [fbRating, setFbRating] = useState('5');
  const [fbCategory, setFbCategory] = useState<FeedbackCategory>('Food Quality');
  const [fbComment, setFbComment] = useState('');
  const [fbDate, setFbDate] = useState(() => todayISO());
  const [fbOrderId, setFbOrderId] = useState('');
  const [fbErr, setFbErr] = useState<string | null>(null);

  // Log Complaint modal
  const [coOpen, setCoOpen] = useState(false);
  const [coCustomerId, setCoCustomerId] = useState(String(NOT_ON_FILE));
  const [coName, setCoName] = useState('');
  const [coCategory, setCoCategory] = useState<ComplaintCategory>('Food Quality');
  const [coPriority, setCoPriority] = useState<Priority>('Medium');
  const [coSubject, setCoSubject] = useState('');
  const [coDesc, setCoDesc] = useState('');
  const [coDate, setCoDate] = useState(() => todayISO());
  const [coOrderId, setCoOrderId] = useState('');
  const [coFollowUp, setCoFollowUp] = useState('');
  const [coErr, setCoErr] = useState<string | null>(null);

  // Reply modal
  const [replyTarget, setReplyTarget] = useState<Feedback | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyErr, setReplyErr] = useState<string | null>(null);

  // Manage Complaint modal
  const [manageTarget, setManageTarget] = useState<Complaint | null>(null);
  const [assignee, setAssignee] = useState('');
  const [nextStatus, setNextStatus] = useState<ComplaintStatus>('In Progress');
  const [resolution, setResolution] = useState('');
  const [compensation, setCompensation] = useState('0');
  const [manageErr, setManageErr] = useState<string | null>(null);

  useEffect(() => {
    const onFb = () => {
      setMode('feedback');
      setFbCustomerId(String(NOT_ON_FILE));
      setFbName('');
      setFbRating('5');
      setFbCategory('Food Quality');
      setFbComment('');
      setFbDate(todayISO());
      setFbOrderId('');
      setFbErr(null);
      setFbOpen(true);
    };
    const onCo = () => {
      setMode('complaints');
      setCoCustomerId(String(NOT_ON_FILE));
      setCoName('');
      setCoCategory('Food Quality');
      setCoPriority('Medium');
      setCoSubject('');
      setCoDesc('');
      setCoDate(todayISO());
      setCoOrderId('');
      setCoFollowUp('');
      setCoErr(null);
      setCoOpen(true);
    };
    window.addEventListener('pos:crm-log-feedback', onFb as EventListener);
    window.addEventListener('pos:crm-log-complaint', onCo as EventListener);
    return () => {
      window.removeEventListener('pos:crm-log-feedback', onFb as EventListener);
      window.removeEventListener('pos:crm-log-complaint', onCo as EventListener);
    };
  }, []);

  const stats = useMemo(() => feedbackStats(feedbackRows), [feedbackRows]);
  const cstats = useMemo(() => complaintStats(complaintRows), [complaintRows]);
  const onFile = useMemo(() => {
    const set = new Set<string>();
    for (const f of feedbackRows) if (f.orderId && ticketOnFile(f.orderId, orders)) set.add(f.orderId);
    for (const c of complaintRows) if (c.orderId && ticketOnFile(c.orderId, orders)) set.add(c.orderId);
    return set;
  }, [feedbackRows, complaintRows, orders]);

  const filteredFeedback = useMemo(() => {
    const q = search.trim().toLowerCase();
    return feedbackRows.filter((f) => {
      if (fbSentiment !== 'all' && f.sentiment !== fbSentiment) return false;
      if (fbCatFilter !== 'all' && f.category !== fbCatFilter) return false;
      if (fbReplyFilter === 'unreplied' && !!f.response) return false;
      if (fbReplyFilter === 'replied' && !f.response) return false;
      if (!q) return true;
      return [f.customerName, f.category, f.comment, f.sentiment, f.orderId ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [feedbackRows, fbSentiment, fbCatFilter, fbReplyFilter, search]);

  const filteredComplaints = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = todayISO();
    return complaintRows.filter((c) => {
      if (coStatusFilter !== 'all' && c.status !== coStatusFilter) return false;
      if (coPrioFilter !== 'all' && c.priority !== coPrioFilter) return false;
      if (coFocusFilter === 'overdue') {
        const active = c.status !== 'Resolved' && c.status !== 'Closed';
        if (!active || !c.followUpDate || c.followUpDate >= today) return false;
      }
      if (coFocusFilter === 'unassigned' && c.assignedTo) return false;
      if (!q) return true;
      return [c.customerName, c.subject, c.category, c.status, c.priority, c.assignedTo ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [complaintRows, coStatusFilter, coPrioFilter, coFocusFilter, search]);

  useEffect(() => {
    return registerExportProvider('feedback', () => {
      if (mode === 'feedback') {
        return {
          filename: 'crm-guest-feedback',
          headers: ['Date', 'Guest', 'Rating', 'Sentiment', 'Category', 'Comment', 'Ticket', 'Reply', 'Responded By'],
          rows: filteredFeedback.map((f) => [
            f.date,
            f.customerName,
            f.rating,
            f.sentiment,
            f.category,
            f.comment,
            f.orderId ?? '',
            f.response ?? '',
            f.respondedBy ?? '',
          ]),
        };
      }
      return {
        filename: 'crm-complaints-queue',
        headers: ['Date', 'Guest', 'Subject', 'Category', 'Priority', 'Status', 'Age (Days)', 'Owner', 'Follow-Up', 'Compensation'],
        rows: filteredComplaints.map((c) => [
          c.date,
          c.customerName,
          c.subject,
          c.category,
          c.priority,
          c.status,
          ageDays(c.date),
          c.assignedTo ?? 'Unassigned',
          c.followUpDate ?? '',
          c.compensation,
        ]),
      };
    });
  }, [mode, filteredFeedback, filteredComplaints]);

  const categoryInsights = useMemo(() => {
    const map = new Map<string, { category: string; count: number; ratingSum: number; neg: number; complaints: number }>();
    for (const f of feedbackRows) {
      const cur = map.get(f.category) ?? { category: f.category, count: 0, ratingSum: 0, neg: 0, complaints: 0 };
      cur.count += 1;
      cur.ratingSum += f.rating;
      if (f.sentiment === 'Negative') cur.neg += 1;
      map.set(f.category, cur);
    }
    for (const c of complaintRows) {
      const cur = map.get(c.category) ?? { category: c.category, count: 0, ratingSum: 0, neg: 0, complaints: 0 };
      cur.complaints += 1;
      map.set(c.category, cur);
    }
    return [...map.values()].sort((a, b) => b.count + b.complaints - (a.count + a.complaints));
  }, [feedbackRows, complaintRows]);

  const escalateFeedbackToComplaint = (f: Feedback) => {
    setMode('complaints');
    setCoCustomerId(String(f.customerId || NOT_ON_FILE));
    setCoName(f.customerName);
    setCoCategory(
      (COMPLAINT_CATEGORIES as readonly string[]).includes(f.category)
        ? (f.category as ComplaintCategory)
        : 'Food Quality',
    );
    setCoPriority(f.rating <= 1 ? 'Critical' : 'High');
    setCoSubject(`Escalated ${f.rating}★ review — ${f.category}`);
    setCoDesc(f.comment);
    setCoDate(todayISO());
    setCoOrderId(f.orderId ?? '');
    setCoFollowUp(todayISO());
    setCoErr(null);
    setCoOpen(true);
  };

  const totalComp = useMemo(
    () => filteredComplaints.reduce((s, c) => s + (c.compensation || 0), 0),
    [filteredComplaints],
  );

  const handleSaveFeedback = () => {
    setFbErr(null);
    const out = recordFeedback(
      {
        customerId: Number(fbCustomerId),
        customerName: fbName,
        rating: fbRating,
        category: fbCategory,
        comment: fbComment,
        date: fbDate,
        orderId: fbOrderId,
      },
      actorName(),
    );
    if (!out.ok) {
      setFbErr(out.error);
      return;
    }
    push(`Recorded ${out.row.rating}/5 feedback from ${out.row.customerName}`);
    setFbOpen(false);
  };

  const handleSaveComplaint = () => {
    setCoErr(null);
    const out = openComplaint(
      {
        customerId: Number(coCustomerId),
        customerName: coName,
        category: coCategory,
        priority: coPriority,
        subject: coSubject,
        description: coDesc,
        date: coDate,
        orderId: coOrderId,
        followUpDate: coFollowUp,
      },
      actorName(),
    );
    if (!out.ok) {
      setCoErr(out.error);
      return;
    }
    push(`Opened complaint "${out.row.subject}"`);
    setCoOpen(false);
  };

  const handleSendReply = () => {
    if (!replyTarget) return;
    setReplyErr(null);
    const out = respondToFeedback(replyTarget.id, replyText, actorName());
    if (!out.ok) {
      setReplyErr(out.error);
      return;
    }
    push(`Replied to ${replyTarget.customerName}`);
    setReplyTarget(null);
  };

  const openManage = (c: Complaint) => {
    const moves = COMPLAINT_MOVES[c.status];
    setManageTarget(c);
    setAssignee(c.assignedTo ?? '');
    setNextStatus(moves[0] ?? c.status);
    setResolution(c.resolution ?? '');
    setCompensation(String(c.compensation || 0));
    setManageErr(null);
  };

  const handleUpdateComplaint = () => {
    if (!manageTarget) return;
    setManageErr(null);
    if (assignee && assignee !== manageTarget.assignedTo) {
      const aOut = assignComplaint(manageTarget.id, assignee, actorName());
      if (!aOut.ok) {
        setManageErr(aOut.error);
        return;
      }
    }
    const moves = COMPLAINT_MOVES[manageTarget.status];
    if (moves.includes(nextStatus)) {
      const mOut = moveComplaint(
        manageTarget.id,
        nextStatus,
        {
          resolution: nextStatus === 'Resolved' ? resolution : undefined,
          compensation: nextStatus === 'Resolved' ? compensation : undefined,
        },
        actorName(),
      );
      if (!mOut.ok) {
        setManageErr(mOut.error);
        return;
      }
    }
    push(`Updated complaint "${manageTarget.subject}"`);
    setManageTarget(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {mode === 'feedback' ? (
          <>
            <StatCard
              label="Feedback Entries"
              value={String(stats.count)}
              delta=""
              positive
              hint={`${stats.unanswered} awaiting reply`}
              icon={Inbox}
            />
            <StatCard
              label="Average Rating"
              value={stats.avg !== null ? `${stats.avg.toFixed(1)} / 5` : '—'}
              delta=""
              positive={stats.avg === null || stats.avg >= 4}
              hint="Derived from logged guest stars"
              icon={Star}
            />
            <StatCard
              label="Negative Reviews"
              value={String(stats.negative)}
              delta=""
              positive={stats.negative === 0}
              hint={`${stats.count - stats.negative} positive or neutral`}
              icon={CheckCheck}
            />
            <StatCard
              label="Active Complaints"
              value={String(cstats.active + cstats.escalated)}
              delta=""
              positive={cstats.active + cstats.escalated === 0}
              hint={`${cstats.count} total complaints logged`}
              icon={AlertTriangle}
            />
          </>
        ) : (
          <>
            <StatCard
              label="Active Complaints"
              value={String(cstats.active + cstats.escalated)}
              delta=""
              positive={cstats.active + cstats.escalated === 0}
              hint={`${cstats.count} total logged`}
              icon={AlertTriangle}
            />
            <StatCard
              label="Escalated"
              value={String(cstats.escalated)}
              delta=""
              positive={cstats.escalated === 0}
              hint="Requires manager follow-up"
              icon={MessageSquare}
            />
            <StatCard
              label="Resolved / Closed"
              value={String(cstats.awaitingClosure + cstats.closed)}
              delta=""
              positive
              hint={`${cstats.awaitingClosure} resolved · ${cstats.closed} closed`}
              icon={CheckCheck}
            />
            <StatCard
              label="Compensation"
              value={rs(cstats.compensation)}
              delta=""
              positive={cstats.compensation === 0}
              hint="Total guest compensation issued"
              icon={CircleDollarSign}
            />
          </>
        )}
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              mode === 'feedback'
                ? 'Search guest, category, or comment...'
                : 'Search subject, guest, priority, or assignee...'
            }
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={modeOpen} onOpenChange={setModeOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{mode === 'feedback' ? 'Guest Feedback' : 'Complaints Queue'}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${modeOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                ['feedback', 'Guest Feedback'],
                ['complaints', 'Complaints Queue'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setMode(k);
                  setModeOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  mode === k ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {lbl}
              </button>
            ))}
          </PopoverContent>
        </Popover>
{(() => {
          const activeCount =
            mode === 'feedback'
              ? (fbSentiment !== 'all' ? 1 : 0) + (fbCatFilter !== 'all' ? 1 : 0) + (fbReplyFilter !== 'all' ? 1 : 0)
              : (coStatusFilter !== 'all' ? 1 : 0) + (coPrioFilter !== 'all' ? 1 : 0) + (coFocusFilter !== 'all' ? 1 : 0);
          return (
            <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    activeCount > 0
                      ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                      : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Filters</span>
                  {activeCount > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/20 px-1 text-[10px] font-semibold">
                      {activeCount}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={6}
                className="z-[120] w-68 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-900">
                    {mode === 'feedback' ? 'Filter Feedback' : 'Filter Complaints'}
                  </span>
                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (mode === 'feedback') {
                          setFbSentiment('all');
                          setFbCatFilter('all');
                          setFbReplyFilter('all');
                        } else {
                          setCoStatusFilter('all');
                          setCoPrioFilter('all');
                          setCoFocusFilter('all');
                        }
                      }}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                {mode === 'feedback' ? (
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Sentiment</label>
                      <select
                        value={fbSentiment}
                        onChange={(e) => setFbSentiment(e.target.value as typeof fbSentiment)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Sentiments</option>
                        <option value="Positive">Positive</option>
                        <option value="Neutral">Neutral</option>
                        <option value="Negative">Negative</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Category</label>
                      <select
                        value={fbCatFilter}
                        onChange={(e) => setFbCatFilter(e.target.value)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Categories</option>
                        {FEEDBACK_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Reply Status</label>
                      <select
                        value={fbReplyFilter}
                        onChange={(e) => setFbReplyFilter(e.target.value as typeof fbReplyFilter)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All</option>
                        <option value="unreplied">Awaiting Reply</option>
                        <option value="replied">Replied</option>
                      </select>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Status</label>
                      <select
                        value={coStatusFilter}
                        onChange={(e) => setCoStatusFilter(e.target.value as 'all' | ComplaintStatus)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Statuses</option>
                        <option value="Open">Open</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Escalated">Escalated</option>
                        <option value="Resolved">Resolved</option>
                        <option value="Closed">Closed</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Priority</label>
                      <select
                        value={coPrioFilter}
                        onChange={(e) => setCoPrioFilter(e.target.value as 'all' | Priority)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Priorities</option>
                        {PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">SLA / Focus</label>
                      <select
                        value={coFocusFilter}
                        onChange={(e) => setCoFocusFilter(e.target.value as typeof coFocusFilter)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Complaints</option>
                        <option value="overdue">Overdue Follow-Up</option>
                        <option value="unassigned">Unassigned</option>
                      </select>
                    </div>
                  </div>
                )}
              </PopoverContent>
            </Popover>
          );
        })()}
</SubtabFilters>

        

        <button
          type="button"
          onClick={() => setInsightsOpen(true)}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300 hover:bg-gray-50"
        >
          <BarChart3 className="h-3.5 w-3.5 text-gray-500" />
          Category Scores
        </button>
      </div>

      {/* Row 3: ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        {mode === 'feedback' ? (
          <>
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
              <table
                data-erp-table="true"
                className={`w-full border-collapse text-[12px]${filteredFeedback.length === 0 ? ' h-full' : ''}`}
                style={{ tableLayout: 'fixed', minWidth: FB_MIN_W }}
              >
                <ColGroup widths={FB_COLS} />
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Guest</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Rating</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Category</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Comment</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Date</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Ticket</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Reply</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredFeedback.length === 0 ? (
                    <tr>
                      <td colSpan={FB_COLS.length} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No guest feedback logged yet" />
                      </td>
                    </tr>
                  ) : (
                    filteredFeedback.map((f) => (
                      <tr key={f.id} className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle font-semibold text-gray-900">
                          {f.customerName}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span
                            className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${SENTIMENT_TONE[f.sentiment]}`}
                          >
                            {f.rating}/5 · {f.sentiment}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 align-middle text-gray-600">{f.category}</td>
                        <td className="px-3 py-2.5 align-middle">
                          <p className="truncate text-gray-800" title={f.comment}>
                            {f.comment}
                          </p>
                          {f.response && (
                            <p className="truncate text-[10px] text-emerald-700" title={f.response}>
                              Reply ({f.respondedBy}): {f.response}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle text-gray-500">{f.date}</td>
                        <td className="px-3 py-2.5 align-middle font-mono text-[11px] text-gray-500">
                          {f.orderId
                            ? onFile.has(f.orderId)
                              ? `#${f.orderId}`
                              : `${f.orderId} (unverified)`
                            : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-1">
                            {f.rating <= 2 && (
                              <button
                                type="button"
                                onClick={() => escalateFeedbackToComplaint(f)}
                                title="Escalate negative review to complaint"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-50"
                              >
                                <AlertTriangle className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {f.response ? (
                              <span className="inline-flex items-center justify-center rounded-sm bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/15">
                                Replied
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyTarget(f);
                                  setReplyText('');
                                  setReplyErr(null);
                                }}
                                title="Reply to guest"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100"
                              >
                                <Send className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {filteredFeedback.length > 0 && (
              <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
                <table
                  data-erp-table="true"
                  className="w-full border-collapse text-[12px]"
                  style={{ tableLayout: 'fixed', minWidth: FB_MIN_W }}
                >
                  <ColGroup widths={FB_COLS} />
                  <tfoot className="font-semibold">
                    <tr className="tabular-nums">
                      <td className="text-gray-900">Total ({filteredFeedback.length})</td>
                      <td className="text-gray-700">
                        {stats.avg !== null ? `Avg ${stats.avg.toFixed(1)}/5` : '—'}
                      </td>
                      <td />
                      <td />
                      <td />
                      <td />
                      <td className="text-right text-gray-500">
                        {filteredFeedback.filter((f) => !!f.response).length} replied
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
              <table
                data-erp-table="true"
                className={`w-full border-collapse text-[12px]${filteredComplaints.length === 0 ? ' h-full' : ''}`}
                style={{ tableLayout: 'fixed', minWidth: CO_MIN_W }}
              >
                <ColGroup widths={CO_COLS} />
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Complaint</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Priority</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Age</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Owner</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Follow-Up</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Compensation</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredComplaints.length === 0 ? (
                    <tr>
                      <td colSpan={CO_COLS.length} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No complaints logged" />
                      </td>
                    </tr>
                  ) : (
                    filteredComplaints.map((c) => (
                      <tr key={c.id} className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle">
                          <p className="truncate font-semibold text-gray-900">{c.subject}</p>
                          <p className="truncate text-[10px] text-gray-400">
                            {c.customerName} · {c.category}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span
                            className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${PRIORITY_TONE[c.priority]}`}
                          >
                            {c.priority}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span
                            className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[c.status]}`}
                          >
                            {c.status}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums">
                          {(() => {
                            const age = ageDays(c.date);
                            const active = c.status !== 'Resolved' && c.status !== 'Closed';
                            const slaBreach =
                              active &&
                              ((c.priority === 'Critical' && age >= 1) || (c.priority === 'High' && age >= 2));
                            return (
                              <span className={slaBreach ? 'font-semibold text-red-600' : 'text-gray-600'}>
                                {age}d{slaBreach ? ' !' : ''}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-2.5 align-middle truncate text-gray-700">
                          {c.assignedTo || 'Unassigned'}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          {c.followUpDate ? (
                            <span
                              className={
                                c.status !== 'Resolved' && c.status !== 'Closed' && c.followUpDate < todayISO()
                                  ? 'font-semibold text-red-600'
                                  : 'text-gray-500'
                              }
                            >
                              {c.followUpDate}
                            </span>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                          {c.compensation > 0 ? rs(c.compensation) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-1">
                            {(() => {
                              const cust = customers.find((x) => x.id === c.customerId);
                              if (!cust?.phone) return null;
                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const msg = `Hello ${c.customerName}, we are following up regarding your feedback ("${c.subject}"). Our manager is resolving this for you. Thank you for your patience!`;
                                    const url = clickToChatLink(cust.phone, msg);
                                    if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                  }}
                                  title="Send WhatsApp follow-up"
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                                >
                                  <Send className="h-3.5 w-3.5" />
                                </button>
                              );
                            })()}
                            <button
                              type="button"
                              disabled={c.status === 'Closed'}
                              onClick={() => openManage(c)}
                              title="Update complaint status"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-30"
                            >
                              <img src="/icons/edit.png" alt="Manage" className="h-[15px] w-[15px] object-contain" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {filteredComplaints.length > 0 && (
              <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
                <table
                  data-erp-table="true"
                  className="w-full border-collapse text-[12px]"
                  style={{ tableLayout: 'fixed', minWidth: CO_MIN_W }}
                >
                  <ColGroup widths={CO_COLS} />
                  <tfoot className="font-semibold">
                    <tr className="tabular-nums">
                      <td className="text-gray-900">Total ({filteredComplaints.length})</td>
                      <td />
                      <td />
                      <td />
                      <td />
                      <td />
                      <td className="text-gray-900">{rs(totalComp)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {/* Category Scores & Issue Breakdown Modal */}
      {insightsOpen && (
        <Modal
          open={insightsOpen}
          onClose={() => setInsightsOpen(false)}
          title="Guest Experience by Category"
          subtitle={`Average ratings and complaint volume across ${categoryInsights.length} categories`}
          maxWidth="540px"
          footer={<Button onClick={() => setInsightsOpen(false)}>Close</Button>}
        >
          {categoryInsights.length === 0 ? (
            <div className="py-8 text-center text-xs text-gray-400">No feedback or complaints logged yet.</div>
          ) : (
            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-xs">
              {categoryInsights.map((row) => {
                const avg = row.count > 0 ? row.ratingSum / row.count : null;
                return (
                  <div key={row.category} className="flex items-center justify-between gap-4 px-4 py-2.5">
                    <div>
                      <p className="font-semibold text-gray-900">{row.category}</p>
                      <p className="text-[11px] text-gray-400">
                        {row.count} review{row.count === 1 ? '' : 's'}
                        {row.neg > 0 ? ` · ${row.neg} negative` : ''}
                        {row.complaints > 0 ? ` · ${row.complaints} complaint${row.complaints === 1 ? '' : 's'}` : ''}
                      </p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="font-semibold text-gray-900">
                        {avg !== null ? `${avg.toFixed(1)} / 5` : '—'}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Modal>
      )}

      {/* Log Feedback Modal */}
      {fbOpen && (
        <Modal
          open={fbOpen}
          onClose={() => setFbOpen(false)}
          title="Log Guest Feedback"
          subtitle="Sentiment is derived automatically from the star rating"
          maxWidth="500px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setFbOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSaveFeedback}>Save Feedback</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {fbErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {fbErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Guest</FieldLabel>
                <Select value={fbCustomerId} onChange={(e) => setFbCustomerId(e.target.value)}>
                  <option value={String(NOT_ON_FILE)}>Walk-in / Not on CRM</option>
                  {customers.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              {Number(fbCustomerId) === NOT_ON_FILE ? (
                <div>
                  <FieldLabel>Guest Name</FieldLabel>
                  <Input
                    value={fbName}
                    onChange={(e) => setFbName(e.target.value)}
                    placeholder="Walk-in guest"
                  />
                </div>
              ) : (
                <div>
                  <FieldLabel>Ticket #</FieldLabel>
                  <Input
                    value={fbOrderId}
                    onChange={(e) => setFbOrderId(e.target.value)}
                    placeholder="Optional receipt #"
                  />
                </div>
              )}
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Rating *</FieldLabel>
                <Select value={fbRating} onChange={(e) => setFbRating(e.target.value)}>
                  {['5', '4', '3', '2', '1'].map((r) => (
                    <option key={r} value={r}>
                      {r} Stars
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Category *</FieldLabel>
                <Select
                  value={fbCategory}
                  onChange={(e) => setFbCategory(e.target.value as FeedbackCategory)}
                >
                  {FEEDBACK_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Date</FieldLabel>
                <DateField value={fbDate} onChange={setFbDate} />
              </div>
            </div>
            <div>
              <FieldLabel>What the Guest Said *</FieldLabel>
              <Textarea
                rows={3}
                value={fbComment}
                onChange={(e) => setFbComment(e.target.value)}
                placeholder="Write down the guest's actual comment..."
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Log Complaint Modal */}
      {coOpen && (
        <Modal
          open={coOpen}
          onClose={() => setCoOpen(false)}
          title="Log Guest Complaint"
          subtitle="Opens an actionable ticket in the complaints queue"
          maxWidth="520px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setCoOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSaveComplaint}>Open Complaint</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {coErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {coErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Guest</FieldLabel>
                <Select value={coCustomerId} onChange={(e) => setCoCustomerId(e.target.value)}>
                  <option value={String(NOT_ON_FILE)}>Walk-in / Not on CRM</option>
                  {customers.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              {Number(coCustomerId) === NOT_ON_FILE ? (
                <div>
                  <FieldLabel>Guest Name</FieldLabel>
                  <Input
                    value={coName}
                    onChange={(e) => setCoName(e.target.value)}
                    placeholder="Walk-in guest"
                  />
                </div>
              ) : (
                <div>
                  <FieldLabel>Ticket #</FieldLabel>
                  <Input
                    value={coOrderId}
                    onChange={(e) => setCoOrderId(e.target.value)}
                    placeholder="Optional receipt #"
                  />
                </div>
              )}
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Category *</FieldLabel>
                <Select
                  value={coCategory}
                  onChange={(e) => setCoCategory(e.target.value as ComplaintCategory)}
                >
                  {COMPLAINT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Priority *</FieldLabel>
                <Select
                  value={coPriority}
                  onChange={(e) => setCoPriority(e.target.value as Priority)}
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Follow-Up Date</FieldLabel>
                <DateField value={coFollowUp} onChange={setCoFollowUp} />
              </div>
            </div>
            <div>
              <FieldLabel>Subject *</FieldLabel>
              <Input
                value={coSubject}
                onChange={(e) => setCoSubject(e.target.value)}
                placeholder="e.g. Late delivery / cold food"
              />
            </div>
            <div>
              <FieldLabel>Description *</FieldLabel>
              <Textarea
                rows={3}
                value={coDesc}
                onChange={(e) => setCoDesc(e.target.value)}
                placeholder="Describe what happened in detail..."
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Reply Modal */}
      {replyTarget && (
        <Modal
          open={!!replyTarget}
          onClose={() => setReplyTarget(null)}
          title={`Reply to ${replyTarget.customerName}`}
          subtitle={`${replyTarget.rating}/5 · ${replyTarget.category}`}
          maxWidth="460px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setReplyTarget(null)}>
                Cancel
              </Button>
              <Button onClick={handleSendReply}>Send Reply</Button>
            </>
          }
        >
          <div className="space-y-3">
            {replyErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {replyErr}
              </div>
            )}
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700">
              “{replyTarget.comment}”
            </div>
            <div>
              <FieldLabel>Your Reply *</FieldLabel>
              <Textarea
                rows={3}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="Thank you for your feedback..."
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Manage Complaint Modal */}
      {manageTarget && (
        <Modal
          open={!!manageTarget}
          onClose={() => setManageTarget(null)}
          title={`Manage Complaint — ${manageTarget.subject}`}
          subtitle={`${manageTarget.customerName} · Currently ${manageTarget.status}`}
          maxWidth="480px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setManageTarget(null)}>
                Cancel
              </Button>
              <Button onClick={handleUpdateComplaint}>Save Update</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {manageErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {manageErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Assign Owner</FieldLabel>
                <Select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                  <option value="">Unassigned</option>
                  {staff.map((s) => (
                    <option key={s.id} value={fullName(s)}>
                      {fullName(s)}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Next Status</FieldLabel>
                <Select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as ComplaintStatus)}
                >
                  {COMPLAINT_MOVES[manageTarget.status].map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            {nextStatus === 'Resolved' && (
              <>
                <div>
                  <FieldLabel>Resolution *</FieldLabel>
                  <Textarea
                    rows={2}
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                    placeholder="What was done to resolve the issue..."
                  />
                </div>
                <div>
                  <FieldLabel>Compensation (Rs)</FieldLabel>
                  <Input
                    type="number"
                    min="0"
                    value={compensation}
                    onChange={(e) => setCompensation(e.target.value)}
                  />
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

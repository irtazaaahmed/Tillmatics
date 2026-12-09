'use client';

// CRM ▸ Coupons — Promotional Coupon Register & Live Till-Rule Sync.

import { useEffect, useMemo, useState } from 'react';
import {
  BadgePercent,
  Ban,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  Copy,
  Pause,
  Play,
  Search,
  Send,
  SlidersHorizontal,
  Ticket,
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
  capUsedPct,
  createCoupon,
  describeOffer,
  fromPaisa,
  isWithinValidity,
  issueTillRule,
  redemptionTotals,
  retireCoupon,
  setCouponLive,
  updateCoupon,
  useCoupons,
  type Coupon,
  type CouponType,
} from '@/lib/coupon-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { actorName } from '@/lib/session-store';
import { registerExportProvider } from '@/lib/csv-export';
import { invoiceLabel } from '@/lib/einvoice-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

type StatusFilter = 'all' | 'live' | 'draft' | 'retired';

const STATUS_OPTIONS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: 'All Statuses' },
  { key: 'live', label: 'Live' },
  { key: 'draft', label: 'Drafts' },
  { key: 'retired', label: 'Retired' },
];

const COL_WIDTHS = [165, 130, 150, 120, 110, 110, 105, 145];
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

const fmtDate = (ts: number) =>
  new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

function badgeOf(c: Coupon): { label: string; cls: string } {
  if (c.status === 'retired') {
    return { label: 'Retired', cls: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15' };
  }
  if (!c.discountId) {
    return { label: 'Draft', cls: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15' };
  }
  if (c.status === 'live') {
    return isWithinValidity(c)
      ? { label: 'Live', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15' }
      : { label: 'Out of Window', cls: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20' };
  }
  return { label: 'Paused', cls: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20' };
}

/* ---------------------------------- Root ---------------------------------- */

export default function CouponsScreen() {
  const { coupons } = useCoupons();
  const orders = usePosOrders();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [windowFilter, setWindowFilter] = useState<'all' | 'expiring' | 'capped'>('all');
  const [statusOpen, setStatusOpen] = useState(false);

  // Analytics drill-down modal
  const [inspectCoupon, setInspectCoupon] = useState<Coupon | null>(null);

  // Add / Edit Coupon modal
  const [addOpen, setAddOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<Coupon | null>(null);
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [type, setType] = useState<CouponType>('percentage');
  const [percent, setPercent] = useState('');
  const [fixedAmount, setFixedAmount] = useState('');
  const [minOrderAmount, setMinOrderAmount] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [note, setNote] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  useEffect(() => {
    const onAdd = () => {
      setEditingCoupon(null);
      setCode('');
      setLabel('');
      setType('percentage');
      setPercent('');
      setFixedAmount('');
      setMinOrderAmount('');
      setStartDate('');
      setEndDate('');
      setMaxUses('');
      setNote('');
      setFormErr(null);
      setAddOpen(true);
    };
    window.addEventListener('pos:crm-add-coupon', onAdd as EventListener);
    return () => window.removeEventListener('pos:crm-add-coupon', onAdd as EventListener);
  }, []);

  const openEdit = (c: Coupon) => {
    setEditingCoupon(c);
    setCode(c.code);
    setLabel(c.label);
    setType(c.type);
    setPercent(c.percent != null ? String(c.percent) : '');
    setFixedAmount(c.fixedPaisa != null ? String(fromPaisa(c.fixedPaisa)) : '');
    setMinOrderAmount(c.minOrderPaisa != null ? String(fromPaisa(c.minOrderPaisa)) : '');
    setStartDate(c.startDate ?? '');
    setEndDate(c.endDate ?? '');
    setMaxUses(c.maxUses != null ? String(c.maxUses) : '');
    setNote(c.note ?? '');
    setFormErr(null);
    setAddOpen(true);
  };

  const totals = useMemo(() => redemptionTotals(coupons, orders), [coupons, orders]);
  const zero = { count: 0, paisa: 0, lastAt: null } as const;
  const statsFor = (c: Coupon) => totals.perCoupon.get(c.id) ?? zero;

  const liveUsable = coupons.filter((c) => c.status === 'live' && isWithinValidity(c)).length;
  const unissued = coupons.filter((c) => c.status === 'draft' && !c.discountId).length;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const nowMs = Date.now();
    return coupons.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (windowFilter === 'expiring') {
        if (!c.endDate || c.status === 'retired') return false;
        const endMs = Date.parse(`${c.endDate}T23:59:59`);
        const diffDays = (endMs - nowMs) / 86_400_000;
        if (Number.isNaN(diffDays) || diffDays < 0 || diffDays > 7) return false;
      }
      if (windowFilter === 'capped') {
        const pct = capUsedPct(c, statsFor(c));
        if (pct === null || pct < 80) return false;
      }
      if (!q) return true;
      return [c.code, c.label, c.note ?? '', c.discountId ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [coupons, statusFilter, windowFilter, search, totals]);

  useEffect(() => {
    return registerExportProvider('coupons', () => ({
      filename: 'crm-coupons',
      headers: ['Code', 'Label', 'Offer', 'Start Date', 'End Date', 'Uses', 'Max Uses', 'Discount Given', 'Status'],
      rows: visible.map((c) => {
        const s = statsFor(c);
        return [
          c.code,
          c.label,
          describeOffer(c),
          c.startDate ?? '',
          c.endDate ?? '',
          s.count,
          c.maxUses ?? '',
          fromPaisa(s.paisa),
          badgeOf(c).label,
        ];
      }),
    }));
  }, [visible, totals]);

  const inspectOrders = useMemo(() => {
    if (!inspectCoupon?.discountId) return [];
    return orders
      .filter((o) => o.status !== 'CANCELLED' && o.discountId === inspectCoupon.discountId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [inspectCoupon, orders]);

  const footerTotals = useMemo(() => {
    let uses = 0;
    let paisa = 0;
    for (const c of visible) {
      const s = statsFor(c);
      uses += s.count;
      paisa += s.paisa;
    }
    return { uses, paisa };
  }, [visible, totals]);

  const handleCreate = (issueNow = false) => {
    setFormErr(null);
    const payload = {
      code,
      label,
      type,
      percent: type === 'percentage' ? percent : null,
      fixedAmount: type === 'fixed' ? fixedAmount : null,
      minOrderAmount,
      startDate,
      endDate,
      maxUses,
      note,
    };
    if (editingCoupon) {
      const out = updateCoupon(editingCoupon.id, payload, actorName());
      if (!out.ok) {
        setFormErr(out.error);
        return;
      }
      push(`Updated coupon ${code.trim().toUpperCase() || editingCoupon.code}`);
      setAddOpen(false);
      return;
    }
    const out = createCoupon(payload, actorName());
    if (!out.ok) {
      setFormErr(out.error);
      return;
    }
    if (issueNow) {
      const issued = issueTillRule(out.coupon.id, actorName());
      push(issued.ok ? `Created & issued ${out.coupon.code} live to till` : `Saved ${out.coupon.code} as draft`);
    } else {
      push(`Saved coupon ${out.coupon.code} as draft`);
    }
    setAddOpen(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Live at Till"
          value={String(liveUsable)}
          delta=""
          positive
          hint={`${coupons.length} total codes registered`}
          icon={Ticket}
        />
        <StatCard
          label="Tickets Redeemed"
          value={String(totals.orders)}
          delta=""
          positive
          hint="Counted directly from settled receipts"
          icon={BadgePercent}
        />
        <StatCard
          label="Discount Given"
          value={rs(fromPaisa(totals.paisa))}
          delta=""
          positive={totals.paisa === 0}
          hint="Total promotional value applied"
          icon={CircleDollarSign}
        />
        <StatCard
          label="Unissued Drafts"
          value={String(unissued)}
          delta=""
          positive={unissued === 0}
          hint="Not yet pushed to till discount picker"
          icon={Clock3}
        />
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search coupon code, label, or till rule..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {(() => {
          const activeCount = (statusFilter !== 'all' ? 1 : 0) + (windowFilter !== 'all' ? 1 : 0);
          return (
            <Popover open={statusOpen} onOpenChange={setStatusOpen}>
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
                className="z-[120] w-64 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-900">Filter Coupons</span>
                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter('all');
                        setWindowFilter('all');
                      }}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Status</label>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Focus</label>
                    <select
                      value={windowFilter}
                      onChange={(e) => setWindowFilter(e.target.value as 'all' | 'expiring' | 'capped')}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      <option value="all">All Offers</option>
                      <option value="expiring">Expiring Soon (≤7d)</option>
                      <option value="capped">Near / At Cap (80%+)</option>
                    </select>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          );
        })()}
      </div>

      {/* Row 3: ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${visible.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Code</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Offer</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Validity</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Uses</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Given Away</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Last Used</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel
                      row
                      title={coupons.length === 0 ? 'No coupons created yet' : 'No coupons match your filter'}
                    />
                  </td>
                </tr>
              ) : (
                visible.map((c) => {
                  const s = statsFor(c);
                  const badge = badgeOf(c);
                  const capPct = capUsedPct(c, s);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => setInspectCoupon(c)}
                      className="cursor-pointer transition-colors hover:bg-gray-50"
                    >
                      <td className="px-3 py-2.5 align-middle">
                        <p className="font-mono text-[11px] font-semibold text-gray-900">{c.code}</p>
                        <p className="truncate text-[10px] text-gray-400">{c.label}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle font-medium text-gray-900">
                        {describeOffer(c)}
                      </td>
                      <td className="px-3 py-2.5 align-middle text-[11px] text-gray-600">
                        {c.startDate || c.endDate
                          ? `${c.startDate || 'Now'} → ${c.endDate || 'Open'}`
                          : 'Always open'}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        <div>
                          <span>
                            {s.count}
                            {c.maxUses ? ` / ${c.maxUses}` : ''}
                          </span>
                          {capPct !== null && (
                            <div className="mt-1 h-1 w-16 overflow-hidden rounded-full bg-gray-100">
                              <div
                                className={`h-full rounded-full ${capPct >= 90 ? 'bg-red-600' : 'bg-black'}`}
                                style={{ width: `${Math.min(100, Math.max(4, capPct))}%` }}
                              />
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {s.paisa > 0 ? rs(fromPaisa(s.paisa)) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle text-gray-500">
                        {s.lastAt ? fmtDate(s.lastAt) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td
                        className="px-3 py-2.5 text-right align-middle"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(c.code).then(
                                () => push(`Copied code ${c.code}`, 'success'),
                                () => push('Could not copy code'),
                              );
                            }}
                            title="Copy coupon code"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          {c.status !== 'retired' && (
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              title="Edit coupon"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100"
                            >
                              <img src="/icons/edit.png" alt="Edit" className="h-4 w-4 object-contain" />
                            </button>
                          )}
                          {c.status !== 'retired' && !c.discountId && (
                            <button
                              type="button"
                              onClick={() => {
                                const out = issueTillRule(c.id, actorName());
                                push(out.ok ? `Issued ${c.code} to till` : out.error ?? 'Failed');
                              }}
                              title="Issue to till"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-700 transition-colors hover:bg-emerald-50"
                            >
                              <Send className="h-4 w-4" />
                            </button>
                          )}
                          {c.status !== 'retired' && c.discountId && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = c.status !== 'live';
                                const out = setCouponLive(c.id, next, actorName());
                                push(
                                  out.ok
                                    ? next
                                      ? `Resumed ${c.code}`
                                      : `Paused ${c.code}`
                                    : out.error ?? 'Failed',
                                );
                              }}
                              title={c.status === 'live' ? 'Pause coupon' : 'Resume coupon'}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100"
                            >
                              {c.status === 'live' ? (
                                <Pause className="h-4 w-4" />
                              ) : (
                                <Play className="h-4 w-4" />
                              )}
                            </button>
                          )}
                          {c.status !== 'retired' && (
                            <button
                              type="button"
                              onClick={() => {
                                const out = retireCoupon(c.id, actorName());
                                push(out.ok ? `Retired ${c.code}` : out.error ?? 'Failed');
                              }}
                              title="Retire coupon"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-50"
                            >
                              <Ban className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {visible.length > 0 && (
          <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({visible.length})</td>
                  <td />
                  <td />
                  <td className="text-gray-900">{footerTotals.uses}</td>
                  <td className="text-gray-900">{rs(fromPaisa(footerTotals.paisa))}</td>
                  <td />
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Coupon Analytics & Redemptions Drill-Down Modal */}
      {inspectCoupon && (
        <Modal
          open
          onClose={() => setInspectCoupon(null)}
          title={`${inspectCoupon.code} — ${inspectCoupon.label}`}
          subtitle={`${describeOffer(inspectCoupon)} · ${badgeOf(inspectCoupon).label}`}
          bodyClassName="flex flex-col overflow-hidden"
          footer={
            <Button onClick={() => setInspectCoupon(null)}>Close</Button>
          }
        >
          {(() => {
            const st = statsFor(inspectCoupon);
            const discVal = fromPaisa(st.paisa);
            const attrRev = inspectOrders.reduce((sum, o) => sum + (o.total || 0), 0);
            const avgTicket = inspectOrders.length > 0 ? Math.round(attrRev / inspectOrders.length) : 0;
            const roiPct = attrRev > 0 ? ((discVal / (attrRev + discVal)) * 100).toFixed(1) : '0.0';
            return (
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
                <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatCard compact label="Redemptions" value={String(st.count)} delta="" positive />
                  <StatCard compact label="Attributed Sales" value={rs(attrRev)} delta="" positive />
                  <StatCard compact label="Avg Ticket" value={rs(avgTicket)} delta="" positive />
                  <StatCard compact label="Discount Share" value={`${roiPct}%`} delta="" positive />
                </div>
                <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto rounded-lg border border-gray-200 bg-white">
                  {inspectOrders.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center p-8 text-xs text-gray-400">
                      No POS orders have redeemed {inspectCoupon.code} yet.
                    </div>
                  ) : (
                    <table role="grid" className="w-full border-collapse text-xs">
                      <thead className="sticky top-0 z-10">
                        <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[11px] text-white/90 shadow-sm">
                          <th className="px-3 py-2 font-medium">Invoice</th>
                          <th className="px-3 py-2 font-medium">Date</th>
                          <th className="px-3 py-2 font-medium">Channel</th>
                          <th className="px-3 py-2 text-right font-medium">Discount</th>
                          <th className="px-3 py-2 text-right font-medium">Order Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {inspectOrders.map((o) => (
                          <tr key={`${o.orderNumber}-${o.createdAt}`}>
                            <td className="px-3 py-2 font-mono font-semibold text-gray-900">
                              {invoiceLabel(o.orderNumber)}
                            </td>
                            <td className="px-3 py-2 text-gray-500">{fmtDate(o.createdAt)}</td>
                            <td className="px-3 py-2 capitalize text-gray-600">{o.orderType}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-red-600">
                              -{rs(o.discount?.amount ?? 0)}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                              {rs(o.total)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* Add / Edit Coupon Modal */}
      {addOpen && (
        <Modal
          open={addOpen}
          onClose={() => setAddOpen(false)}
          title={editingCoupon ? `Edit Coupon · ${editingCoupon.code}` : 'Create Coupon Code'}
          subtitle={
            editingCoupon
              ? 'Update offer details, validity dates, or redemption caps'
              : 'Save as a draft or push live to the till discount picker immediately'
          }
          maxWidth="520px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              {editingCoupon ? (
                <Button onClick={() => handleCreate(false)}>Save Changes</Button>
              ) : (
                <>
                  <Button variant="secondary" onClick={() => handleCreate(false)}>
                    Save Draft
                  </Button>
                  <Button onClick={() => handleCreate(true)}>Save &amp; Issue Live</Button>
                </>
              )}
            </>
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
                <FieldLabel>Coupon Code *</FieldLabel>
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="WELCOME15"
                />
              </div>
              <div>
                <FieldLabel>Label *</FieldLabel>
                <Input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Welcome 15% Off"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Offer Type</FieldLabel>
                <Select value={type} onChange={(e) => setType(e.target.value as CouponType)}>
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed">Fixed Amount (Rs)</option>
                </Select>
              </div>
              {type === 'percentage' ? (
                <div>
                  <FieldLabel>Percent Off *</FieldLabel>
                  <Input
                    type="number"
                    min="1"
                    max="100"
                    value={percent}
                    onChange={(e) => setPercent(e.target.value)}
                    placeholder="15"
                  />
                </div>
              ) : (
                <div>
                  <FieldLabel>Fixed Off (Rs) *</FieldLabel>
                  <Input
                    type="number"
                    min="1"
                    value={fixedAmount}
                    onChange={(e) => setFixedAmount(e.target.value)}
                    placeholder="250"
                  />
                </div>
              )}
              <div>
                <FieldLabel>Min Order (Rs)</FieldLabel>
                <Input
                  type="number"
                  min="0"
                  value={minOrderAmount}
                  onChange={(e) => setMinOrderAmount(e.target.value)}
                  placeholder="Optional"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Start Date</FieldLabel>
                <DateField value={startDate} onChange={setStartDate} />
              </div>
              <div>
                <FieldLabel>End Date</FieldLabel>
                <DateField value={endDate} onChange={setEndDate} />
              </div>
              <div>
                <FieldLabel>Max Uses</FieldLabel>
                <Input
                  type="number"
                  min="1"
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                  placeholder="Unlimited"
                />
              </div>
            </div>
            <div>
              <FieldLabel>Internal Note</FieldLabel>
              <Textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Campaign context or rules..."
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

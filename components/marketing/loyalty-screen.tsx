'use client';

// CRM ▸ Loyalty — Customer Points Balance, Grant & Redemption to Wallet Credit.

import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Coins,
  Gift,
  Percent,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Textarea,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  addCreditTransaction,
  updateCustomer,
  useCreditTransactions,
  useCustomers,
  type Customer,
  type SegmentType,
} from '@/lib/crm-store';
import { formatMoney, getCurrency } from '@/lib/pos-store';
import { actorName } from '@/lib/session-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

type SortKey = 'points' | 'spend' | 'orders' | 'name';
type LoyaltyTier = 'Bronze' | 'Silver' | 'Gold' | 'Platinum';

interface LoyaltyRules {
  rsPerPoint: number;
  silverSpend: number;
  goldSpend: number;
  platinumSpend: number;
}

const RULES_KEY = 'rms:loyalty-rules:v1';
const DEFAULT_RULES: LoyaltyRules = {
  rsPerPoint: 1,
  silverSpend: 5000,
  goldSpend: 15000,
  platinumSpend: 40000,
};

function readLoyaltyRules(): LoyaltyRules {
  if (typeof window === 'undefined') return DEFAULT_RULES;
  try {
    const raw = window.localStorage.getItem(RULES_KEY);
    if (!raw) return DEFAULT_RULES;
    const p = JSON.parse(raw) as Partial<LoyaltyRules>;
    return {
      rsPerPoint: Math.max(0.1, Number(p.rsPerPoint) || DEFAULT_RULES.rsPerPoint),
      silverSpend: Math.max(100, Number(p.silverSpend) || DEFAULT_RULES.silverSpend),
      goldSpend: Math.max(500, Number(p.goldSpend) || DEFAULT_RULES.goldSpend),
      platinumSpend: Math.max(1000, Number(p.platinumSpend) || DEFAULT_RULES.platinumSpend),
    };
  } catch {
    return DEFAULT_RULES;
  }
}

function tierOf(spend: number, rules: LoyaltyRules): LoyaltyTier {
  if (spend >= rules.platinumSpend) return 'Platinum';
  if (spend >= rules.goldSpend) return 'Gold';
  if (spend >= rules.silverSpend) return 'Silver';
  return 'Bronze';
}

const SEGMENTS: SegmentType[] = [
  'VIP',
  'Regular',
  'New',
  'At Risk',
  'Lost',
  'Corporate',
  'Family',
  'Custom',
];

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'points', label: 'Points' },
  { key: 'spend', label: 'Lifetime Spend' },
  { key: 'orders', label: 'Orders' },
  { key: 'name', label: 'Name' },
];

const COL_WIDTHS = [225, 105, 100, 80, 130, 115, 115, 105];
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

/* ---------------------------------- Root ---------------------------------- */

export default function LoyaltyScreen() {
  const customers = useCustomers();
  const creditTxns = useCreditTransactions();
  const { push } = useToast();

  const [rules, setRules] = useState<LoyaltyRules>(readLoyaltyRules);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesDraft, setRulesDraft] = useState<LoyaltyRules>(rules);

  const [query, setQuery] = useState('');
  const [segment, setSegment] = useState<'all' | SegmentType>('all');
  const [tierFilter, setTierFilter] = useState<'all' | LoyaltyTier>('all');
  const [sort, setSort] = useState<SortKey>('points');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Bulk bonus campaign modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkPts, setBulkPts] = useState('50');

  // Member history modal
  const [inspectMember, setInspectMember] = useState<Customer | null>(null);

  // Grant / Redeem modal
  const [target, setTarget] = useState<{ customer: Customer; kind: 'grant' | 'redeem' } | null>(null);
  const [ptsInput, setPtsInput] = useState('');
  const [rupeeValue, setRupeeValue] = useState('');
  const [reason, setReason] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  const openModal = (customer: Customer, kind: 'grant' | 'redeem') => {
    setTarget({ customer, kind });
    setPtsInput('');
    setRupeeValue('');
    setReason('');
    setFormErr(null);
  };

  const totals = useMemo(() => {
    const holders = customers.filter((c) => c.loyaltyPoints > 0);
    const points = holders.reduce((s, c) => s + c.loyaltyPoints, 0);
    const spend = customers.reduce((s, c) => s + (c.totalSpent || 0), 0);
    const repeat = customers.filter((c) => (c.totalOrders || 0) >= 2).length;
    return {
      members: customers.length,
      holders: holders.length,
      points,
      liability: Math.round(points * rules.rsPerPoint),
      rate: spend > 0 ? (points / spend) * 100 : 0,
      repeatRate: customers.length ? Math.round((repeat / customers.length) * 100) : 0,
      top: holders.reduce<Customer | null>(
        (best, c) => (!best || c.loyaltyPoints > best.loyaltyPoints ? c : best),
        null,
      ),
    };
  }, [customers, rules.rsPerPoint]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = customers.filter((c) => {
      if (segment !== 'all' && c.segment !== segment) return false;
      if (tierFilter !== 'all' && tierOf(c.totalSpent || 0, rules) !== tierFilter) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q);
    });
    const factor = dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name) * factor;
      const av = sort === 'points' ? a.loyaltyPoints : sort === 'spend' ? a.totalSpent : a.totalOrders;
      const bv = sort === 'points' ? b.loyaltyPoints : sort === 'spend' ? b.totalSpent : b.totalOrders;
      return (av - bv) * factor;
    });
  }, [customers, query, segment, tierFilter, rules, sort, dir]);

  useEffect(() => {
    return registerExportProvider('loyalty', () => ({
      filename: 'crm-loyalty-members',
      headers: ['Member', 'Phone', 'Tier', 'Segment', 'Orders', 'Lifetime Spend', 'Points', 'Est. Value', 'Last Order'],
      rows: rows.map((c) => [
        c.name,
        c.phone,
        tierOf(c.totalSpent || 0, rules),
        c.segment,
        c.totalOrders,
        c.totalSpent,
        c.loyaltyPoints,
        Math.round(c.loyaltyPoints * rules.rsPerPoint),
        c.lastOrderDate ?? '',
      ]),
    }));
  }, [rows, rules]);

  const footerTotals = useMemo(
    () => ({
      orders: rows.reduce((s, c) => s + (c.totalOrders || 0), 0),
      spend: rows.reduce((s, c) => s + (c.totalSpent || 0), 0),
      points: rows.reduce((s, c) => s + (c.loyaltyPoints || 0), 0),
    }),
    [rows],
  );

  const handleSubmit = () => {
    if (!target) return;
    const pts = Math.floor(Number(ptsInput));
    if (!Number.isFinite(pts) || pts <= 0) {
      setFormErr('Enter a positive whole number of points.');
      return;
    }

    if (target.kind === 'grant') {
      updateCustomer(target.customer.id, {
        loyaltyPoints: target.customer.loyaltyPoints + pts,
      });
      push(`Granted ${pts.toLocaleString('en-PK')} pts to ${target.customer.name}`);
      setTarget(null);
      return;
    }

    if (pts > target.customer.loyaltyPoints) {
      setFormErr(`${target.customer.name} only holds ${target.customer.loyaltyPoints} points.`);
      return;
    }
    const credit = Number(rupeeValue);
    if (!Number.isFinite(credit) || credit <= 0) {
      setFormErr('Enter the positive credit value to add to the customer wallet.');
      return;
    }
    const txn = addCreditTransaction({
      customerId: target.customer.id,
      type: 'Credit Added',
      amount: credit,
      description: `Redeemed ${pts} loyalty pts${reason.trim() ? ` — ${reason.trim()}` : ''}`,
      staffName: actorName(),
    });
    if (!txn) {
      setFormErr('Credit ledger refused this redemption.');
      return;
    }
    updateCustomer(target.customer.id, {
      loyaltyPoints: target.customer.loyaltyPoints - pts,
    });
    push(`Redeemed ${pts} pts for ${rs(credit)} wallet credit`);
    setTarget(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Loyalty Members"
          value={String(totals.members)}
          delta=""
          positive
          hint={`${totals.holders} holding points`}
          icon={Users}
        />
        <StatCard
          label="Points Outstanding"
          value={totals.points.toLocaleString('en-PK')}
          delta=""
          positive
          hint={`Est. liability ${rs(totals.liability)} (${rs(rules.rsPerPoint)}/pt)`}
          icon={Trophy}
        />
        <StatCard
          label="Earn Rate"
          value={`${totals.rate.toFixed(1)} pts`}
          delta=""
          positive
          hint={`Per ${getCurrency().symbol} 100 of collected spend`}
          icon={Coins}
        />
        <StatCard
          label="Repeat Guests"
          value={`${totals.repeatRate}%`}
          delta=""
          positive
          hint="Customers with two or more orders"
          icon={Percent}
        />
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search member name or phone..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {(() => {
          const activeCount =
            (segment !== 'all' ? 1 : 0) +
            (tierFilter !== 'all' ? 1 : 0) +
            (sort !== 'points' || dir !== 'desc' ? 1 : 0);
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
                className="z-[120] w-72 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-900">Filter &amp; Sort Members</span>
                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSegment('all');
                        setTierFilter('all');
                        setSort('points');
                        setDir('desc');
                      }}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Tier</label>
                      <select
                        value={tierFilter}
                        onChange={(e) => setTierFilter(e.target.value as 'all' | LoyaltyTier)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Tiers</option>
                        <option value="Platinum">Platinum</option>
                        <option value="Gold">Gold</option>
                        <option value="Silver">Silver</option>
                        <option value="Bronze">Bronze</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Segment</label>
                      <select
                        value={segment}
                        onChange={(e) => setSegment(e.target.value as 'all' | SegmentType)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Segments</option>
                        {SEGMENTS.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Sort By</label>
                      <select
                        value={sort}
                        onChange={(e) => setSort(e.target.value as SortKey)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        {SORT_OPTIONS.map((o) => (
                          <option key={o.key} value={o.key}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Order</label>
                      <select
                        value={dir}
                        onChange={(e) => setDir(e.target.value as 'asc' | 'desc')}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="desc">Highest First</option>
                        <option value="asc">Lowest First</option>
                      </select>
                    </div>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          );
        })()}

        <button
          type="button"
          onClick={() => {
            setRulesDraft(rules);
            setRulesOpen(true);
          }}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300 hover:bg-gray-50"
        >
          <Settings2 className="h-3.5 w-3.5 text-gray-500" />
          Rules
        </button>

        {rows.length > 0 && (
          <button
            type="button"
            onClick={() => setBulkOpen(true)}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-black px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Bulk Bonus
          </button>
        )}
      </div>

      {/* Row 3: ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${rows.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Member</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Tier</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Segment</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Orders</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Lifetime Spend</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Points</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Last Order</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={customers.length === 0 ? 'No loyalty members yet' : 'No members match your filter'} />
                  </td>
                </tr>
              ) : (
                rows.map((c) => {
                  const tier = tierOf(c.totalSpent || 0, rules);
                  return (
                  <tr
                    key={c.id}
                    onClick={() => setInspectMember(c)}
                    className="cursor-pointer transition-colors hover:bg-gray-50"
                  >
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-semibold text-gray-900">{c.name}</p>
                      <p className="text-[10px] text-gray-400">{c.phone || 'No phone'}</p>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                        {tier}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                        {c.segment}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                      {c.totalOrders}
                    </td>
                    <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                      {rs(c.totalSpent)}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold tabular-nums ${
                          c.loyaltyPoints > 0 ? 'text-gray-900' : 'text-gray-400'
                        }`}
                      >
                        <Coins className="h-3.5 w-3.5" />
                        {c.loyaltyPoints.toLocaleString('en-PK')}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle text-gray-500">
                      {c.lastOrderDate || '—'}
                    </td>
                    <td
                      className="px-3 py-2.5 text-right align-middle"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openModal(c, 'grant')}
                          title="Grant points"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100"
                        >
                          <Sparkles className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={c.loyaltyPoints <= 0}
                          onClick={() => openModal(c, 'redeem')}
                          title="Redeem points to wallet credit"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-30"
                        >
                          <Gift className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {rows.length > 0 && (
          <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({rows.length})</td>
                  <td />
                  <td />
                  <td className="text-gray-900">{footerTotals.orders}</td>
                  <td className="text-gray-900">{rs(footerTotals.spend)}</td>
                  <td className="text-gray-900">{footerTotals.points.toLocaleString('en-PK')}</td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Program Rules Modal */}
      {rulesOpen && (
        <Modal
          open={rulesOpen}
          onClose={() => setRulesOpen(false)}
          title="Loyalty Program Rules"
          subtitle="Configure redemption conversion rate and tier spend thresholds"
          maxWidth="440px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setRulesOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  setRules(rulesDraft);
                  try {
                    window.localStorage.setItem(RULES_KEY, JSON.stringify(rulesDraft));
                  } catch {
                    /* ignore */
                  }
                  push('Saved loyalty program rules', 'success');
                  setRulesOpen(false);
                }}
              >
                Save Rules
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <FieldLabel>Redemption Value ({getCurrency().symbol} per Point)</FieldLabel>
              <Input
                type="number"
                step="0.5"
                min="0.1"
                value={rulesDraft.rsPerPoint}
                onChange={(e) => setRulesDraft((r) => ({ ...r, rsPerPoint: Number(e.target.value) || 1 }))}
              />
            </div>
            <div>
              <FieldLabel>Silver Tier ({getCurrency().symbol})</FieldLabel>
              <Input
                type="number"
                min="100"
                value={rulesDraft.silverSpend}
                onChange={(e) => setRulesDraft((r) => ({ ...r, silverSpend: Number(e.target.value) || 0 }))}
              />
            </div>
            <div>
              <FieldLabel>Gold Tier ({getCurrency().symbol})</FieldLabel>
              <Input
                type="number"
                min="500"
                value={rulesDraft.goldSpend}
                onChange={(e) => setRulesDraft((r) => ({ ...r, goldSpend: Number(e.target.value) || 0 }))}
              />
            </div>
            <div className="col-span-2">
              <FieldLabel>Platinum Tier ({getCurrency().symbol})</FieldLabel>
              <Input
                type="number"
                min="1000"
                value={rulesDraft.platinumSpend}
                onChange={(e) => setRulesDraft((r) => ({ ...r, platinumSpend: Number(e.target.value) || 0 }))}
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Bulk Bonus Modal */}
      {bulkOpen && (
        <Modal
          open={bulkOpen}
          onClose={() => setBulkOpen(false)}
          title={`Bulk Bonus Points (${rows.length} members)`}
          subtitle="Grants bonus points to all currently filtered loyalty members"
          maxWidth="420px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setBulkOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  const pts = Math.floor(Number(bulkPts));
                  if (!Number.isFinite(pts) || pts <= 0) return;
                  for (const m of rows) {
                    updateCustomer(m.id, { loyaltyPoints: (m.loyaltyPoints || 0) + pts });
                  }
                  push(`Granted +${pts} bonus pts to ${rows.length} loyalty members`, 'success');
                  setBulkOpen(false);
                }}
              >
                Grant to {rows.length} Members
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="flex items-center gap-1.5">
              {[25, 50, 100, 250].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setBulkPts(String(v))}
                  className="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100"
                >
                  +{v} pts
                </button>
              ))}
            </div>
            <div>
              <FieldLabel>Points per Member *</FieldLabel>
              <Input
                type="number"
                min="1"
                value={bulkPts}
                onChange={(e) => setBulkPts(e.target.value)}
                placeholder="50"
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Member Points & Redemptions History Modal */}
      {inspectMember && (
        <Modal
          open
          onClose={() => setInspectMember(null)}
          title={`${inspectMember.name} — ${tierOf(inspectMember.totalSpent || 0, rules)} Tier`}
          subtitle={`${inspectMember.phone || 'No phone'} · ${inspectMember.loyaltyPoints.toLocaleString('en-PK')} pts (Est. ${rs(Math.round(inspectMember.loyaltyPoints * rules.rsPerPoint))})`}
          maxWidth="560px"
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  const m = inspectMember;
                  setInspectMember(null);
                  openModal(m, 'grant');
                }}
              >
                Grant Points
              </Button>
              <Button onClick={() => setInspectMember(null)}>Close</Button>
            </>
          }
        >
          {(() => {
            const redemptions = creditTxns.filter(
              (t) => t.customerId === inspectMember.id && /loyalty|redeem/i.test(t.description || ''),
            );
            if (redemptions.length === 0) {
              return (
                <div className="py-8 text-center text-xs text-gray-400">
                  No loyalty redemptions recorded for {inspectMember.name} yet.
                </div>
              );
            }
            return (
              <div className="max-h-72 overflow-y-auto rounded-lg border border-gray-200">
                <table role="grid" className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[11px] text-white/90 shadow-sm">
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Description</th>
                      <th className="px-3 py-2 text-right font-medium">Credit Added</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {redemptions.map((t) => (
                      <tr key={t.id}>
                        <td className="px-3 py-2 text-gray-500">{t.date}</td>
                        <td className="px-3 py-2 text-gray-700">{t.description}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">
                          +{rs(Math.abs(t.amount))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* Grant / Redeem Modal */}
      {target && (
        <Modal
          open={!!target}
          onClose={() => setTarget(null)}
          title={
            target.kind === 'grant'
              ? `Grant Points — ${target.customer.name}`
              : `Redeem Points — ${target.customer.name}`
          }
          subtitle={
            target.kind === 'grant'
              ? `Current balance: ${target.customer.loyaltyPoints.toLocaleString('en-PK')} points`
              : `Available to redeem: ${target.customer.loyaltyPoints.toLocaleString('en-PK')} points (credits customer wallet)`
          }
          maxWidth="440px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setTarget(null)}>
                Cancel
              </Button>
              <Button onClick={handleSubmit}>
                {target.kind === 'grant' ? 'Grant Points' : 'Redeem to Credit'}
              </Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div>
              <FieldLabel>Points *</FieldLabel>
              <Input
                type="number"
                min="1"
                value={ptsInput}
                onChange={(e) => {
                  const v = e.target.value;
                  setPtsInput(v);
                  if (target.kind === 'redeem') {
                    const n = Math.floor(Number(v));
                    if (Number.isFinite(n) && n > 0) {
                      setRupeeValue(String(Math.round(n * rules.rsPerPoint)));
                    }
                  }
                }}
                placeholder="100"
              />
            </div>
            {target.kind === 'redeem' && (
              <div>
                <FieldLabel>Credit Value ({getCurrency().symbol}) *</FieldLabel>
                <Input
                  type="number"
                  min="1"
                  value={rupeeValue}
                  onChange={(e) => setRupeeValue(e.target.value)}
                  placeholder="e.g. 250"
                />
              </div>
            )}
            <div>
              <FieldLabel>Note</FieldLabel>
              <Textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={target.kind === 'grant' ? 'Birthday bonus, apology points...' : 'Counter redemption'}
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

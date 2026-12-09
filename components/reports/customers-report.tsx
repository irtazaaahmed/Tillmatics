'use client';

/**
 * REPORTS — Customers.
 *
 * Every figure is the CRM store's own record (`lib/crm-store`): the totals the
 * till writes as orders settle against a phone number — spend, visit count,
 * credit balance, loyalty points, segment. The screen used to render ten
 * invented people with invented spend; they are gone.
 *
 * One limit is stated on screen rather than hidden: POS orders carry no customer
 * id — the CRM links by phone at settle time — so per-customer figures cannot be
 * sliced to a date window here. They are lifetime numbers, labeled as such.
 */

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CreditCard,
  Eye,
  Search,
  Star,
  Users,
} from 'lucide-react';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';
import { useCustomers, type Customer, type SegmentType } from '@/lib/crm-store';
import { businessDateOf, usePosOrders } from '@/lib/pos-store';
import { creditSummary, rosterCounts } from '@/lib/report-queries';
import { windowDays } from '@/lib/finance-rollup';

const SEGMENT_COLORS: Partial<Record<SegmentType, string>> = {
  VIP: '#7c3aed',
  Regular: '#2563eb',
  New: '#10b981',
  'At Risk': '#f59e0b',
  Lost: '#9ca3af',
};

const dayLabel = (iso: string | null) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : 'never';

export default function CustomersReport({ period = '7d' }: { period?: PeriodId }) {
  const customers = useCustomers();
  const orders = usePosOrders();

  // Lifetime screen: the roster has no window concept, so the page is empty
  // only when the CRM book itself has no records yet.
  const empty = customers.length === 0;

  const [range, setRange] = useState<PeriodId>(period);
  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const daySet = useMemo(
    () => new Set(windowDays(opt.startOffset, opt.endOffset)),
    [opt.startOffset, opt.endOffset],
  );

  // Orders → customers is a phone match, exactly as the CRM does it at settle
  // time. It answers one honest question: did this guest order inside the window?
  const phonesInWindow = useMemo(() => {
    const out = new Set<string>();
    for (const o of orders) {
      if (!daySet.has(businessDateOf(o.createdAt))) continue;
      const phone = (o.customerPhone || o.phone || o.takeawayPhone || o.deliveryPhone || '').replace(/\D/g, '');
      if (phone.length >= 3) out.add(phone);
    }
    return out;
  }, [orders, daySet]);

  const orderedInWindow = useMemo(
    () =>
      customers.filter((c) => {
        const digits = c.phone.replace(/\D/g, '');
        return digits.length >= 3 && [...phonesInWindow].some((p) => p.endsWith(digits) || digits.endsWith(p));
      }).length,
    [customers, phonesInWindow],
  );

  const [query, setQuery] = useState('');
  const [sortActive, setSortActive] = useState(false);

  const ordered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? customers.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.phone.includes(q) ||
            c.email.toLowerCase().includes(q),
        )
      : customers;
    return sortActive ? [...filtered].sort((a, b) => b.totalSpent - a.totalSpent) : filtered;
  }, [customers, query, sortActive]);

  const credit = useMemo(() => creditSummary(customers), [customers]);
  const roster = useMemo(() => rosterCounts(customers, daySet), [customers, daySet]);

  const kpis = [
    { label: 'Total Customers', value: String(customers.length), delta: `${roster.newInWindow} new in window`, positive: true, hint: 'Auto-created when tickets settle', icon: Users },
    { label: 'Active', value: String(customers.filter((c) => c.status === 'Active').length), delta: `${customers.filter((c) => c.status !== 'Active').length} other`, positive: true, hint: 'Status on the CRM record', icon: Eye },
    { label: 'VIP', value: String(customers.filter((c) => c.segment === 'VIP').length), delta: `${roster.returning} repeat`, positive: true, hint: 'CRM segment, earned by spend', icon: Star },
    { label: 'Credit Owed', value: currency(credit.outstanding), delta: `${credit.owing} on account`, positive: credit.owing === 0, hint: `${currency(credit.prepaid)} prepaid, not owed`, icon: CreditCard },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
          {kpis.map((c) => (
            <StatCard key={c.label} {...c} />
          ))}
        </div>

        <ReportControls
          description="The CRM roster exactly as the till maintains it: spend, visits, points and credit per customer, lifetime to date."
          period={range}
          onPeriodChange={setRange}
        />

        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search customers..."
              className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
            />
          </div>

          <button
            type="button"
            onClick={() => setSortActive((v) => !v)}
            aria-pressed={sortActive}
            className={`shrink-0 rounded-lg border px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 active:scale-[0.97] ${
              sortActive
                ? 'border-black bg-black text-white shadow-md ring-2 ring-black/10 hover:bg-gray-800'
                : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50 hover:shadow'
            }`}
          >
            {sortActive ? 'Finish Sorting' : 'Sort by Spend'}
          </button>

          <span className="rounded-lg bg-gray-100 px-3 py-2 text-xs font-semibold text-gray-600">
            {orderedInWindow} ordered in {opt.label}
          </span>
        </div>
      </div>

      {empty ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Customers appear here the first time an order is settled against their phone number at the till.
          </p>
        </div>
      ) : (
      <Panel title="Customers" subtitle="Lifetime totals the CRM maintains as each order settles">
        {ordered.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-400">No customer matches “{query}”.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {ordered.map((customer) => (
              <CustomerGridCard key={customer.id} customer={customer} />
            ))}
          </div>
        )}
        <p className="mt-4 flex items-start gap-2 text-[11px] text-gray-400">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Orders are linked to customers by phone at settle time and carry no customer id, so spend and
          visits here are lifetime figures — they cannot be filtered to the selected window. The window
          chip above counts customers whose phone matched a settled order inside it.
        </p>
      </Panel>
      )}
    </div>
  );
}

function CustomerGridCard({ customer }: { customer: Customer }) {
  const owes = customer.creditBalance < 0;
  const color = SEGMENT_COLORS[customer.segment] ?? '#525252';
  const lastVisit = customer.lastVisitDate ?? customer.lastOrderDate;

  return (
    <div
      className={`group relative flex flex-col rounded-xl border bg-white p-4 shadow-sm transition-all ${
        customer.status === 'Active' ? '' : 'opacity-60'
      } border-gray-200`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
            <p className="truncate text-lg font-bold text-gray-900" title={customer.name}>
              {customer.name}
            </p>
          </div>

          <div className="mt-1 flex items-center gap-1.5 text-xs text-gray-500">
            <span className="tabular-nums">{customer.phone}</span>
            {customer.email && <span className="truncate">· {customer.email}</span>}
          </div>

          <div className="mt-3 flex items-center gap-3 text-sm">
            <div className="flex flex-col">
              <span className="text-xs text-gray-400">Spend</span>
              <span className="font-semibold tabular-nums text-gray-900">{currency(customer.totalSpent)}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-xs text-gray-400">Visits</span>
              <span className="font-semibold tabular-nums text-gray-900">{customer.totalOrders}</span>
            </div>
            {owes && (
              <div className="flex flex-col">
                <span className="text-xs text-red-500">Owes</span>
                <span className="font-semibold tabular-nums text-red-600">{currency(-customer.creditBalance)}</span>
              </div>
            )}
          </div>
        </div>

        {customer.status !== 'Active' && (
          <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-600">
            {customer.status}
          </span>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between">
        <span
          className="inline-flex items-center rounded-full px-2 py-1 text-xs font-semibold"
          style={{ backgroundColor: `${color}15`, color }}
        >
          {customer.segment}
        </span>
        <span className="text-xs text-gray-400 tabular-nums" title={`Last visit: ${lastVisit ?? 'no order recorded'}`}>
          {customer.loyaltyPoints} pts · {dayLabel(lastVisit)}
        </span>
      </div>
    </div>
  );
}

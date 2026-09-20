'use client';

import { useMemo, useState } from 'react';
import {
  Pencil,
  Trash2,
  Search,
  MoreVertical,
  LayoutGrid,
  Eye,
  EyeOff,
  Phone,
  Mail,
  CreditCard,
  Star,
} from 'lucide-react';
import {
  currency,
  Panel,
  StatCard,
  type PeriodId,
  PERIOD_FACTOR,
} from '@/components/reports/report-ui';

type CustomerRow = {
  id: number;
  name: string;
  phone: string;
  email: string;
  visits: number;
  spend: number;
  credit: number;
  points: number;
  lastVisit: string;
  segment: 'VIP' | 'Regular' | 'New' | 'At Risk';
  isActive: boolean;
};

const BASE_CUSTOMERS: CustomerRow[] = [
  { id: 1, name: 'Zeeshan Ali', phone: '0300-1234567', email: 'zeeshan@email.com', visits: 34, spend: 128400, credit: 0, points: 1284, lastVisit: '2026-08-25', segment: 'VIP', isActive: true },
  { id: 2, name: 'Ayesha Khan', phone: '0311-2345678', email: 'ayesha@email.com', visits: 28, spend: 96200, credit: 4500, points: 962, lastVisit: '2026-08-24', segment: 'Regular', isActive: true },
  { id: 3, name: 'Hamza Iqbal', phone: '0322-3456789', email: 'hamza@email.com', visits: 41, spend: 152000, credit: 0, points: 1520, lastVisit: '2026-08-25', segment: 'VIP', isActive: true },
  { id: 4, name: 'Mariam Butt', phone: '0333-4567890', email: 'mariam@email.com', visits: 19, spend: 61800, credit: 12000, points: 618, lastVisit: '2026-08-20', segment: 'At Risk', isActive: true },
  { id: 5, name: 'Danish Sheikh', phone: '0344-5678901', email: 'danish@email.com', visits: 23, spend: 74300, credit: 0, points: 743, lastVisit: '2026-08-23', segment: 'Regular', isActive: true },
  { id: 6, name: 'Nida Aslam', phone: '0355-6789012', email: 'nida@email.com', visits: 16, spend: 48900, credit: 3200, points: 489, lastVisit: '2026-08-22', segment: 'New', isActive: true },
  { id: 7, name: 'Ali Raza', phone: '0366-7890123', email: 'ali@email.com', visits: 8, spend: 28400, credit: 0, points: 284, lastVisit: '2026-08-18', segment: 'New', isActive: true },
  { id: 8, name: 'Fatima Noor', phone: '0377-8901234', email: 'fatima@email.com', visits: 31, spend: 89500, credit: 0, points: 895, lastVisit: '2026-08-25', segment: 'VIP', isActive: true },
  { id: 9, name: 'Usman Tariq', phone: '0388-9012345', email: 'usman@email.com', visits: 12, spend: 35600, credit: 2100, points: 356, lastVisit: '2026-08-15', segment: 'At Risk', isActive: false },
  { id: 10, name: 'Sara Ahmed', phone: '0399-0123456', email: 'sara@email.com', visits: 27, spend: 78200, credit: 0, points: 782, lastVisit: '2026-08-24', segment: 'Regular', isActive: true },
];

const SEGMENT_COLORS: Record<CustomerRow['segment'], string> = {
  VIP: '#7c3aed',
  Regular: '#2563eb',
  New: '#10b981',
  'At Risk': '#f59e0b',
};

export default function CustomersReport({ period = '7d' }: { period?: PeriodId }) {
  const factor = PERIOD_FACTOR[period];

  const [customers, setCustomers] = useState<CustomerRow[]>(BASE_CUSTOMERS);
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
    return sortActive
      ? filtered.sort((a, b) => b.spend - a.spend)
      : filtered;
  }, [customers, query, sortActive]);

  const stats = useMemo(() => {
    const total = customers.length;
    const active = customers.filter((c) => c.isActive).length;
    const vip = customers.filter((c) => c.segment === 'VIP').length;
    const totalSpend = customers.reduce((s, c) => s + c.spend, 0);
    const totalCredit = customers.reduce((s, c) => s + c.credit, 0);
    return { total, active, hidden: total - active, vip, totalSpend, totalCredit };
  }, [customers]);

  const kpis = [
    { label: 'Total Customers', value: String(stats.total), delta: '', positive: true, hint: 'All customers', icon: CreditCard },
    { label: 'Active', value: String(stats.active), delta: '', positive: true, hint: 'Active customers', icon: Eye },
    { label: 'Inactive', value: String(stats.hidden), delta: '', positive: false, hint: 'Inactive customers', icon: EyeOff },
    { label: 'VIP', value: String(stats.vip), delta: '', positive: true, hint: 'High-value customers', icon: Star },
  ];

  const toggleActive = (id: number) =>
    setCustomers((prev) =>
      prev.map((c) => (c.id === id ? { ...c, isActive: !c.isActive } : c)),
    );

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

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
          className={`flex shrink-0 items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 active:scale-[0.97] ${
            sortActive
              ? 'border-black bg-black text-white shadow-md ring-2 ring-black/10 hover:bg-gray-800'
              : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50 hover:shadow'
          }`}
        >
          <LayoutGrid className="h-4 w-4" />
          {sortActive ? 'Finish Sorting' : 'Sort by Spend'}
        </button>
      </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {ordered.map((customer) => (
          <CustomerGridCard
            key={customer.id}
            customer={customer}
            onToggle={() => toggleActive(customer.id)}
          />
        ))}
      </div>
    </div>
  );
}

function CustomerGridCard({
  customer,
  onToggle,
}: {
  customer: CustomerRow;
  onToggle: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div
      className={`group relative flex flex-col rounded-xl border bg-white p-4 shadow-sm transition-all ${
        customer.isActive ? '' : 'opacity-60'
      } border-gray-200`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: SEGMENT_COLORS[customer.segment] }}
            />
            <p className="truncate text-lg font-bold text-gray-900">{customer.name}</p>
          </div>

          <div className="mt-1 flex items-center gap-1.5 text-xs text-gray-500">
            <Phone className="h-3 w-3" />
            <span>{customer.phone}</span>
          </div>

          <div className="mt-1 flex items-center gap-1.5 text-xs text-gray-500">
            <Mail className="h-3 w-3" />
            <span className="truncate">{customer.email}</span>
          </div>

          <div className="mt-3 flex items-center gap-3 text-sm">
            <div className="flex flex-col">
              <span className="text-xs text-gray-400">Spend</span>
              <span className="font-semibold text-gray-900">{currency(customer.spend)}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-xs text-gray-400">Visits</span>
              <span className="font-semibold text-gray-900">{customer.visits}</span>
            </div>
            {customer.credit > 0 && (
              <div className="flex flex-col">
                <span className="text-xs text-red-500">Credit</span>
                <span className="font-semibold text-red-600">{currency(customer.credit)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            aria-label={`Options for ${customer.name}`}
            onClick={() => setMenuOpen((v) => !v)}
            className="rounded-md p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-10"
                aria-hidden
                onClick={() => setMenuOpen(false)}
              />
              <div className="absolute right-0 z-20 mt-1 w-40 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100"
                >
                  <Pencil className="h-4 w-4" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onToggle();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100"
                >
                  {customer.isActive ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  {customer.isActive ? 'Deactivate' : 'Activate'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 transition-colors hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between">
        <span
          className="inline-flex items-center rounded-full px-2 py-1 text-xs font-semibold"
          style={{
            backgroundColor: `${SEGMENT_COLORS[customer.segment]}15`,
            color: SEGMENT_COLORS[customer.segment],
          }}
        >
          {customer.segment}
        </span>
        <span className="text-xs text-gray-400">
          {customer.points} pts
        </span>
      </div>
    </div>
  );
}

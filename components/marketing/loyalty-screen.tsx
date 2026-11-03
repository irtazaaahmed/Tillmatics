'use client';

// Marketing → Loyalty.
//
// Everything here is derived from the CRM's own customer rows: `loyaltyPoints` is
// already awarded at sale and clawed back on refund by `crm-store`, so this screen
// reports a real balance rather than a parallel tally. The two write actions —
// grant and redeem — go through `updateCustomer` and the same credit-ledger writer
// the till settles against, so redeemed points become money the customer can spend
// immediately. No tiers are invented: the app has no point-threshold policy, and a
// ladder the owner has not priced would be decoration.

import { useMemo, useState } from 'react';
import { getCurrency } from '@/lib/pos-store';
import {
  ArrowDown,
  ArrowUp,
  Coins,
  Gift,
  Search,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import {
  ActionCell,
  ActionIconBtn,
  Badge,
  Button,
  Card,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Textarea,
  money,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import { FilterSelect } from '@/components/marketing/filter-select';
import {
  addCreditTransaction,
  updateCustomer,
  useCustomers,
  type Customer,
} from '@/lib/crm-store';

type SortKey = 'points' | 'spend' | 'orders' | 'name';

const SEGMENTS = ['VIP', 'Regular', 'New', 'At Risk', 'Lost', 'Corporate', 'Family', 'Custom'] as const;

const COLS = [
  { key: 'member', label: 'Member', cls: 'text-left pl-16' },
  { key: 'segment', label: 'Segment', cls: 'text-center' },
  { key: 'orders', label: 'Orders', cls: 'text-center' },
  { key: 'spend', label: 'Lifetime spend', cls: 'text-center' },
  { key: 'points', label: 'Points', cls: 'text-center' },
  { key: 'last', label: 'Last order', cls: 'text-center' },
  { key: 'actions', label: 'Actions', cls: 'text-right pr-3' },
] as const;

const TABLE_MIN_WIDTH = 980;

function LoyaltyColGroup() {
  return (
    <colgroup>
      <col style={{ width: '26%' }} />
      <col style={{ width: '12%' }} />
      <col style={{ width: '9%' }} />
      <col style={{ width: '15%' }} />
      <col style={{ width: '11%' }} />
      <col style={{ width: '13%' }} />
      <col style={{ width: '14%' }} />
    </colgroup>
  );
}

export default function LoyaltyScreen() {
  const customers = useCustomers();

  const [query, setQuery] = useState('');
  const [segment, setSegment] = useState('all');
  const [sort, setSort] = useState<SortKey>('points');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [target, setTarget] = useState<{ customer: Customer; kind: 'grant' | 'redeem' } | null>(null);

  const totals = useMemo(() => {
    const holders = customers.filter((c) => c.loyaltyPoints > 0);
    const points = holders.reduce((s, c) => s + c.loyaltyPoints, 0);
    const spend = customers.reduce((s, c) => s + (c.totalSpent || 0), 0);
    const repeat = customers.filter((c) => (c.totalOrders || 0) >= 2).length;
    return {
      members: customers.length,
      holders: holders.length,
      points,
      // Points earned per Rs 100 of collected spend — the real earn rate, not a
      // posted policy number, because it is measured off what was actually awarded.
      rate: spend > 0 ? (points / spend) * 100 : 0,
      repeatRate: customers.length ? Math.round((repeat / customers.length) * 100) : 0,
      top: holders.reduce<Customer | null>((best, c) => (!best || c.loyaltyPoints > best.loyaltyPoints ? c : best), null),
    };
  }, [customers]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = customers.filter((c) => {
      if (segment !== 'all' && c.segment !== segment) return false;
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
  }, [customers, query, segment, sort, dir]);

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard
          label="Members"
          value={String(totals.members)}
          delta=""
          positive
          hint={`${totals.holders} holding points`}
        />
        <StatCard
          label="Points outstanding"
          value={totals.points.toLocaleString('en-PK')}
          delta=""
          positive
          hint={totals.top ? `Top holder: ${totals.top.name}` : 'No points awarded yet'}
        />
        <StatCard
          label="Earn rate"
          value={`${totals.rate.toFixed(1)} pts`}
          delta=""
          positive
          hint={`Per ${getCurrency().symbol} 100 of collected spend`}
        />
        <StatCard
          label="Repeat customers"
          value={`${totals.repeatRate}%`}
          delta=""
          positive
          hint="With two or more orders"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search member name or phone..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <FilterSelect
          value={segment}
          onChange={setSegment}
          options={[
            { key: 'all', label: 'All Segments' },
            ...SEGMENTS.map((s) => ({ key: s, label: s })),
          ]}
        />

        <FilterSelect
          value={sort}
          onChange={(k) => setSort(k as SortKey)}
          width="min-w-[10rem]"
          options={[
            { key: 'points', label: 'Sort: Points' },
            { key: 'spend', label: 'Sort: Lifetime spend' },
            { key: 'orders', label: 'Sort: Orders' },
            { key: 'name', label: 'Sort: Name' },
          ]}
        />

        <button
          type="button"
          onClick={() => setDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
          aria-label={dir === 'asc' ? 'Sort ascending' : 'Sort descending'}
          title={dir === 'asc' ? 'Sort ascending' : 'Sort descending'}
          className="rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-gray-900 transition-colors hover:border-gray-300 hover:bg-gray-50"
        >
          {dir === 'asc' ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
        </button>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {customers.length === 0 ? (
          <EmptyPanel
            icon={Users}
            title="No members yet"
            hint="Customers appear here automatically once they are saved at the till or in the CRM."
          />
        ) : rows.length === 0 ? (
          <EmptyPanel icon={Search} title="No members match your filters" />
        ) : (
          <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden" style={{ minWidth: TABLE_MIN_WIDTH }}>
            <table className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: TABLE_MIN_WIDTH }}>
              <LoyaltyColGroup />
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  {COLS.map((c) => (
                    <th key={c.key} className={`whitespace-nowrap px-3 py-3 font-normal ${c.cls}`}>
                      <div className={`flex items-center ${c.cls.startsWith('text-left') ? 'justify-start' : c.cls.startsWith('text-right') ? 'justify-end' : 'justify-center'}`}>
                        {c.label}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
            </table>

            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={{ minWidth: TABLE_MIN_WIDTH }}>
              <table className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: TABLE_MIN_WIDTH }}>
                <LoyaltyColGroup />
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id} className="group cursor-default border-b border-gray-100 transition-colors hover:bg-gray-50">
                      <td className="px-3 py-3 pl-16 text-left">
                        <div className="truncate text-[12px] font-semibold text-gray-900">{c.name}</div>
                        <div className="text-[11px] text-gray-500">{c.phone || 'No phone'}</div>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <Badge className="bg-gray-100 text-gray-700">{c.segment}</Badge>
                      </td>
                      <td className="px-3 py-3 text-center tabular-nums text-gray-700">{c.totalOrders}</td>
                      <td className="px-3 py-3 text-center tabular-nums text-gray-900">{money(c.totalSpent)}</td>
                      <td className="px-3 py-3 text-center">
                        <span className={`inline-flex items-center gap-1 font-bold tabular-nums ${c.loyaltyPoints > 0 ? 'text-gray-900' : 'text-gray-400'}`}>
                          <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                          {c.loyaltyPoints.toLocaleString('en-PK')}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center text-gray-500">{c.lastOrderDate || '—'}</td>
                      <td className="px-3 py-3 text-right">
                        <ActionCell>
                          <ActionIconBtn
                            label="Grant points"
                            tone="primary"
                            onClick={() => setTarget({ customer: c, kind: 'grant' })}
                          >
                            <Gift className="h-3.5 w-3.5" />
                          </ActionIconBtn>
                          <ActionIconBtn
                            label="Redeem points for credit"
                            tone="success"
                            disabled={c.loyaltyPoints <= 0}
                            onClick={() => setTarget({ customer: c, kind: 'redeem' })}
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                          </ActionIconBtn>
                        </ActionCell>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>

      {target && <PointsModal customer={target.customer} kind={target.kind} onClose={() => setTarget(null)} />}
    </div>
  );
}

/* -------------------------------- the write -------------------------------- */

function PointsModal({
  customer,
  kind,
  onClose,
}: {
  customer: Customer;
  kind: 'grant' | 'redeem';
  onClose: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [credit, setCredit] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const grant = kind === 'grant';
  const points = Number(amount);

  const submit = () => {
    setError('');
    if (!Number.isFinite(points) || points <= 0) {
      setError(grant ? 'Enter how many points to add.' : 'Enter how many points to redeem.');
      return;
    }
    if (!grant && points > customer.loyaltyPoints) {
      setError(`${customer.name} holds ${customer.loyaltyPoints.toLocaleString('en-PK')} points — that is the most that can be redeemed.`);
      return;
    }

    if (grant) {
      updateCustomer(customer.id, { loyaltyPoints: customer.loyaltyPoints + points });
      onClose();
      return;
    }

    const value = Number(credit);
    if (!Number.isFinite(value) || value <= 0) {
      setError('Enter the credit value to put on their account.');
      return;
    }
    // Money first: if the ledger refuses (blacklisted, or the credit limit would be
    // breached) the points must stay where they are, so nothing is deducted until the
    // credit row exists.
    const txn = addCreditTransaction({
      customerId: customer.id,
      type: 'Credit Added',
      amount: value,
      description: `Loyalty redemption — ${points} points${note.trim() ? ` (${note.trim()})` : ''}`,
    });
    if (!txn) {
      setError('The credit ledger refused this redemption, so no points were taken.');
      return;
    }
    updateCustomer(customer.id, { loyaltyPoints: customer.loyaltyPoints - points });
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      icon={grant ? <Gift className="h-5 w-5" /> : <Sparkles className="h-5 w-5" />}
      title={grant ? `Grant points to ${customer.name}` : `Redeem ${customer.loyaltyPoints.toLocaleString('en-PK')} points`}
      subtitle={grant ? 'Adds to the points they already hold.' : 'Takes points off and puts spendable credit on their account.'}
      panelClassName="mt-12"
      bodyClassName="overflow-hidden"
      maxWidth="420px"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit}>{grant ? 'Grant points' : 'Redeem'}</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div>
          <FieldLabel className="text-[10px]">
            {grant ? 'Points to add' : 'Points to redeem'} <span className="text-red-500">*</span>
          </FieldLabel>
          <Input
            type="number"
            min={1}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={grant ? '250' : '500'}
            autoFocus
          />
        </div>

        {!grant && (
          <div>
            <FieldLabel className="text-[10px]">
              Credit to issue (Rs) <span className="text-red-500">*</span>
            </FieldLabel>
            <Input
              type="number"
              min={1}
              value={credit}
              onChange={(e) => setCredit(e.target.value)}
              placeholder="500"
            />
          </div>
        )}

        <div>
          <FieldLabel className="text-[10px]">Note</FieldLabel>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder={grant ? 'Why the points are being granted' : 'What the points were redeemed against'}
          />
        </div>

        <div className="flex items-start gap-2 rounded-lg bg-gray-50 px-3 py-2 text-[11px] text-gray-500">
          <Trophy className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" aria-hidden="true" />
          <span>
            {customer.name} · {customer.phone || 'no phone'} · holds{' '}
            {customer.loyaltyPoints.toLocaleString('en-PK')} points
            {!grant && ` · account credit ${money(customer.creditBalance)}`}
          </span>
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-semibold text-red-700">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

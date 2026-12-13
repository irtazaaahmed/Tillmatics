'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Accounting ▸ Chart of Accounts — Seeded & Custom Accounts Tree + Period Close Control.

import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  CircleCheck,
  Layers3,
  Lock,
  Scale,
  Search,
  Unlock,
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
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  addAccount,
  closePeriod,
  reopenPeriod,
  trialBalance,
  useAccounting,
  type AccountType,
} from '@/lib/accounting-store';
import { formatMoney } from '@/lib/pos-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (paisa: number) => formatMoney(paisa / 100, true);

type TypeFilter = 'all' | AccountType;

const TYPE_OPTIONS: { key: TypeFilter; label: string }[] = [
  { key: 'all', label: 'All Types' },
  { key: 'asset', label: 'Asset' },
  { key: 'liability', label: 'Liability' },
  { key: 'revenue', label: 'Revenue' },
  { key: 'expense', label: 'Expense' },
];

const TYPE_LABEL: Record<AccountType, string> = {
  asset: 'Asset',
  liability: 'Liability',
  revenue: 'Revenue',
  expense: 'Expense',
};

const TYPE_TONE: Record<AccountType, string> = {
  asset: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  liability: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  revenue: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/15',
  expense: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
};

const COL_WIDTHS = [100, 290, 120, 135, 135, 145];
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

export default function ChartOfAccountsScreen() {
  const { accounts, entries, closedPeriods, costCentres } = useAccounting();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [typeOpen, setTypeOpen] = useState(false);

  // Add Account modal
  const [addOpen, setAddOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('expense');
  const [isHeader, setIsHeader] = useState(false);
  const [parentCode, setParentCode] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  // Period Close modal
  const [periodsOpen, setPeriodsOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));

  useEffect(() => {
    const onNew = () => {
      setCode('');
      setName('');
      setType('expense');
      setIsHeader(false);
      setParentCode('');
      setFormErr(null);
      setAddOpen(true);
    };
    const onPeriods = () => setPeriodsOpen(true);
    window.addEventListener('pos:acc-new-account', onNew as EventListener);
    window.addEventListener('pos:acc-periods', onPeriods as EventListener);
    return () => {
      window.removeEventListener('pos:acc-new-account', onNew as EventListener);
      window.removeEventListener('pos:acc-periods', onPeriods as EventListener);
    };
  }, []);

  const tb = useMemo(() => trialBalance(entries, null), [entries]);
  const byCode = useMemo(() => new Map(tb.rows.map((r) => [r.account.code, r])), [tb]);
  const headerTotals = useMemo(() => {
    const map = new Map<string, { debit: number; credit: number }>();
    for (const a of accounts) {
      if (a.isHeader || !a.parentCode) continue;
      const row = byCode.get(a.code);
      if (!row) continue;
      const cur = map.get(a.parentCode) ?? { debit: 0, credit: 0 };
      cur.debit += row.debit;
      cur.credit += row.credit;
      map.set(a.parentCode, cur);
    }
    return map;
  }, [accounts, byCode]);
  const leaves = accounts.filter((a) => !a.isHeader).length;
  const headerOptions = useMemo(
    () => accounts.filter((a) => a.isHeader && a.type === type),
    [accounts, type],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
      if (typeFilter !== 'all' && a.type !== typeFilter) return false;
      if (!q) return true;
      return [a.code, a.name, TYPE_LABEL[a.type]].some((v) => v.toLowerCase().includes(q));
    });
  }, [accounts, typeFilter, search]);

  const handleAddAccount = () => {
    const out = addAccount({
      code: code.trim(),
      name: name.trim(),
      type,
      isHeader,
      parentCode: isHeader ? null : parentCode || null,
    });
    if (!out.ok) {
      setFormErr(out.error ?? 'Could not add account.');
      return;
    }
    push(`Added account ${code.trim()} ${name.trim()}`);
    setAddOpen(false);
  };

  const handleCloseMonth = () => {
    const out = closePeriod(month.trim());
    if (!out.ok) {
      push(out.error ?? 'Could not close period.');
      return;
    }
    push(`Closed accounting period ${month.trim()}`);
  };

  const handleReopenMonth = (m: string) => {
    const out = reopenPeriod(m);
    if (!out.ok) {
      push(out.error ?? 'Could not reopen period.');
      return;
    }
    push(`Reopened accounting period ${m}`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Posting Accounts"
          value={String(leaves)}
          delta=""
          positive
          hint={`${accounts.length - leaves} header groups · ${accounts.length} total`}
          icon={Layers3}
        />
        <StatCard
          label="Journal Entries"
          value={String(entries.length)}
          delta=""
          positive
          hint="All balances derived live from journal"
          icon={CircleCheck}
        />
        <StatCard
          label="Total Debits"
          value={rs(tb.debitTotal)}
          delta=""
          positive={tb.debitTotal === tb.creditTotal}
          hint={`Credits ${rs(tb.creditTotal)}`}
          icon={Scale}
        />
        <StatCard
          label="Closed Periods"
          value={String(closedPeriods.length)}
          delta=""
          positive
          hint={`${costCentres.filter((c) => c.active).length} active cost centres`}
          icon={Lock}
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
            placeholder="Search account code, name, or type..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={typeOpen} onOpenChange={setTypeOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{TYPE_OPTIONS.find((t) => t.key === typeFilter)?.label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${typeOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {TYPE_OPTIONS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setTypeFilter(t.key);
                  setTypeOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  typeFilter === t.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {t.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>
      </div>

      {/* Row 3: Clean ERP Table with Pinned Bottom Total */}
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Code</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Account</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Type</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Debits</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Credits</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Net Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No accounts match your filter" />
                  </td>
                </tr>
              ) : (
                filtered.map((a) => {
                  const row = a.isHeader ? headerTotals.get(a.code) : byCode.get(a.code);
                  const debit = row?.debit ?? 0;
                  const credit = row?.credit ?? 0;
                  const net = debit - credit;
                  return (
                    <tr
                      key={a.code}
                      onClick={() => {
                        if (!a.isHeader) {
                          window.dispatchEvent(
                            new CustomEvent('pos:acc-open-ledger', { detail: { accountCode: a.code } }),
                          );
                        }
                      }}
                      title={a.isHeader ? undefined : 'View General Ledger for this account'}
                      className={`transition-colors hover:bg-gray-50 ${
                        a.isHeader ? 'bg-gray-50/70' : 'cursor-pointer'
                      }`}
                    >
                      <td className="px-3 py-2.5 align-middle font-mono text-[11px] font-semibold text-gray-900">
                        {a.code}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`block truncate ${
                            a.isHeader ? 'font-bold text-gray-900' : 'pl-3 font-medium text-gray-800'
                          }`}
                        >
                          {a.name}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${TYPE_TONE[a.type]}`}
                        >
                          {TYPE_LABEL[a.type]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {debit > 0 ? rs(debit) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {credit > 0 ? rs(credit) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                        {debit === 0 && credit === 0 ? '—' : rs(net)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
          <table
            data-erp-table="true"
            className="w-full border-collapse text-[12px]"
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <tfoot className="font-semibold">
              <tr className="tabular-nums">
                <td className="text-gray-900">Total ({filtered.length})</td>
                <td />
                <td />
                <td className="text-gray-900">{rs(tb.debitTotal)}</td>
                <td className="text-gray-900">{rs(tb.creditTotal)}</td>
                <td className="text-right text-emerald-700">{rs(tb.debitTotal - tb.creditTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Add Account Modal */}
      {addOpen && (
        <Modal
          open={addOpen}
          onClose={() => setAddOpen(false)}
          title="Add Account"
          subtitle="Extend the chart of accounts with a new header or posting account"
          maxWidth="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleAddAccount}>Add Account</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Account Code *</FieldLabel>
                <Input
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setFormErr(null);
                  }}
                  placeholder="e.g. 5210"
                />
              </div>
              <div>
                <FieldLabel>Account Type *</FieldLabel>
                <Select
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value as AccountType);
                    setParentCode('');
                  }}
                >
                  <option value="asset">Asset</option>
                  <option value="liability">Liability</option>
                  <option value="revenue">Revenue</option>
                  <option value="expense">Expense</option>
                </Select>
              </div>
            </div>
            <div>
              <FieldLabel>Account Name *</FieldLabel>
              <Input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFormErr(null);
                }}
                placeholder="e.g. Generator Diesel & Fuel"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                checked={isHeader}
                onChange={(e) => setIsHeader(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 accent-black"
              />
              Header group (cannot receive direct journal postings)
            </label>
            {!isHeader && headerOptions.length > 0 && (
              <div>
                <FieldLabel>Parent Group (Optional)</FieldLabel>
                <Select value={parentCode} onChange={(e) => setParentCode(e.target.value)}>
                  <option value="">None</option>
                  {headerOptions.map((h) => (
                    <option key={h.code} value={h.code}>
                      {h.code} — {h.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {formErr && <p className="text-xs font-medium text-red-600">{formErr}</p>}
          </div>
        </Modal>
      )}

      {/* Period Close / Reopen Modal */}
      {periodsOpen && (
        <Modal
          open={periodsOpen}
          onClose={() => setPeriodsOpen(false)}
          title="Accounting Periods"
          subtitle="Lock a month to prevent backdated journal postings, or reopen to adjust"
          maxWidth="max-w-md"
          footer={
            <Button variant="secondary" onClick={() => setPeriodsOpen(false)}>
              Close
            </Button>
          }
        >
          <div className="space-y-4">
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <FieldLabel>Month (YYYY-MM)</FieldLabel>
                <Input value={month} onChange={(e) => setMonth(e.target.value)} placeholder="2026-12" />
              </div>
              <Button onClick={handleCloseMonth}>
                <Lock className="h-3.5 w-3.5" />
                Close Month
              </Button>
            </div>

            {closedPeriods.length === 0 ? (
              <p className="rounded-lg border border-gray-200 bg-gray-50 py-6 text-center text-xs text-gray-400">
                No periods are closed yet.
              </p>
            ) : (
              <div className="divide-y divide-gray-100 rounded-lg border border-gray-200">
                {closedPeriods.map((m) => (
                  <div key={m} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                    <span className="font-mono font-semibold text-gray-900">{m}</span>
                    <button
                      type="button"
                      onClick={() => handleReopenMonth(m)}
                      className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                    >
                      <Unlock className="h-3 w-3" />
                      Reopen
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

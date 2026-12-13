'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Accounting ▸ Journal — Double-Entry Journal Register, Posting Bridge Proposals & Manual Entry.

import { useEffect, useMemo, useState } from 'react';
import { BookOpen,
  CheckCircle2,
  ChevronDown,
  Plus,
  Scale,
  Search,
  Sparkles } from 'lucide-react';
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
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  buildProposals,
  entryTotals,
  postEntry,
  postProposal,
  useAccounting,
  type EntrySource,
  type JournalEntry,
  type Proposal,
} from '@/lib/accounting-store';
import { RANGE_OPTIONS, type RangeId } from '@/lib/dashboard-filters';
import { dayShort } from '@/lib/expense-model';
import { windowDays } from '@/lib/finance-rollup';
import { useExpenses, useSupplierPayments } from '@/lib/inventory-store';
import { businessDateOf, formatMoney, usePosOrders } from '@/lib/pos-store';
import { useSession } from '@/lib/session-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const parsePaisa = (v: string): number | null => {
  const n = Number.parseFloat(v.replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

type SourceFilter = 'all' | EntrySource;

const SOURCE_OPTIONS: { key: SourceFilter; label: string }[] = [
  { key: 'all', label: 'All Sources' },
  { key: 'manual', label: 'Manual' },
  { key: 'sales-day', label: 'Sales Day' },
  { key: 'expense', label: 'Expense' },
  { key: 'supplier-payment', label: 'Supplier Payment' },
];

const SOURCE_LABEL: Record<EntrySource, string> = {
  manual: 'Manual',
  'sales-day': 'Sales Day',
  expense: 'Expense',
  'supplier-payment': 'Supplier Payment',
};

interface DraftLine {
  accountId: string;
  debit: string;
  credit: string;
  centreId: string;
}

const COL_WIDTHS = [115, 290, 145, 80, 135, 135, 68];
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

export default function JournalScreen({ range = '7d' }: { range?: RangeId }) {
  const { accounts, entries, costCentres } = useAccounting();
  const orders = usePosOrders();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const session = useSession();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [sourceOpen, setSourceOpen] = useState(false);

  const [inspectEntry, setInspectEntry] = useState<JournalEntry | null>(null);
  const [newEntryOpen, setNewEntryOpen] = useState(false);
  const [proposalsOpen, setProposalsOpen] = useState(false);

  // Manual entry form
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    { accountId: '', debit: '', credit: '', centreId: '' },
    { accountId: '', debit: '', credit: '', centreId: '' },
  ]);
  const [formErr, setFormErr] = useState<string | null>(null);

  // Proposal picks & skips
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<Set<string>>(new Set());

  const leafAccounts = useMemo(() => accounts.filter((a) => !a.isHeader), [accounts]);
  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.code, a])), [accounts]);
  const activeCentres = useMemo(() => costCentres.filter((c) => c.active), [costCentres]);

  useEffect(() => {
    const onNew = () => {
      setDate(new Date().toISOString().slice(0, 10));
      setMemo('');
      setLines([
        { accountId: leafAccounts[0]?.code ?? '', debit: '', credit: '', centreId: '' },
        { accountId: leafAccounts[1]?.code ?? leafAccounts[0]?.code ?? '', debit: '', credit: '', centreId: '' },
      ]);
      setFormErr(null);
      setNewEntryOpen(true);
    };
    const onProposals = () => setProposalsOpen(true);
    window.addEventListener('pos:acc-new-entry', onNew as EventListener);
    window.addEventListener('pos:acc-proposals', onProposals as EventListener);
    return () => {
      window.removeEventListener('pos:acc-new-entry', onNew as EventListener);
      window.removeEventListener('pos:acc-proposals', onProposals as EventListener);
    };
  }, [leafAccounts]);

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => new Set(windowDays(startOffset, endOffset)), [startOffset, endOffset]);

  const proposals = useMemo<Proposal[]>(() => {
    const all = buildProposals({
      orders: orders.filter((o) => o.status !== 'CANCELLED'),
      expenses,
      payments,
      payrollPrefix: PAYROLL_EXPENSE_PREFIX,
    }).filter((p) => !skipped.has(p.sourceRef));
    const inRange = all.filter((p) => days.has(p.date));
    return inRange.some((p) => !p.alreadyImported) ? inRange : all;
  }, [days, orders, expenses, payments, entries, skipped]);

  const pendingProposals = useMemo(() => proposals.filter((p) => !p.alreadyImported), [proposals]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const inRange = entries.filter((e) => days.has(e.date));
    return [...inRange]
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
      .filter((e) => {
        if (sourceFilter !== 'all' && e.source !== sourceFilter) return false;
        if (!q) return true;
        return [e.memo, e.date, SOURCE_LABEL[e.source], e.createdBy].some((v) =>
          (v || '').toLowerCase().includes(q),
        );
      });
  }, [entries, days, sourceFilter, search]);

  const totalPostedDebit = useMemo(
    () => filteredEntries.reduce((s, e) => s + entryTotals(e.lines).debit, 0),
    [filteredEntries],
  );
  const totalPostedCredit = useMemo(
    () => filteredEntries.reduce((s, e) => s + entryTotals(e.lines).credit, 0),
    [filteredEntries],
  );

  // Manual draft live balance
  const draftBalance = useMemo(() => {
    let d = 0;
    let c = 0;
    for (const l of lines) {
      d += parsePaisa(l.debit) ?? 0;
      c += parsePaisa(l.credit) ?? 0;
    }
    return { d, c, diff: d - c };
  }, [lines]);

  const handlePostManual = () => {
    if (!memo.trim()) {
      setFormErr('Entry memo is required.');
      return;
    }
    const built = lines
      .map((l) => ({
        accountId: l.accountId,
        debit: parsePaisa(l.debit) ?? 0,
        credit: parsePaisa(l.credit) ?? 0,
        costCentreId: l.centreId || null,
      }))
      .filter((l) => l.debit > 0 || l.credit > 0);
    const out = postEntry({
      date,
      memo: memo.trim(),
      lines: built,
      source: 'manual',
      createdBy: session?.name ?? 'Manager',
    });
    if (!out.ok) {
      setFormErr(out.error ?? 'Could not post journal entry.');
      return;
    }
    push(`Posted journal entry "${memo.trim()}"`);
    setNewEntryOpen(false);
  };

  const handlePostProposal = (p: Proposal) => {
    const out = postProposal(p, picks, session?.name ?? 'Manager');
    if (!out.ok) {
      push(out.error ?? 'Complete missing account selections first.');
      return;
    }
    push(`Posted "${p.memo}" to journal`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Posted Entries"
          value={String(entries.length)}
          delta=""
          positive
          hint="Immutable double-entry ledger"
          icon={BookOpen}
        />
        <StatCard
          label="Total Debits"
          value={rs(totalPostedDebit)}
          delta=""
          positive={totalPostedDebit === totalPostedCredit}
          hint={`Credits ${rs(totalPostedCredit)}`}
          icon={Scale}
        />
        <StatCard
          label="Pending Proposals"
          value={String(pendingProposals.length)}
          delta=""
          positive={pendingProposals.length === 0}
          hint="Ready to post from till & expenses"
          icon={Sparkles}
        />
        <StatCard
          label="Ledger Balance"
          value={totalPostedDebit === totalPostedCredit ? 'Balanced' : 'Unbalanced'}
          delta=""
          positive={totalPostedDebit === totalPostedCredit}
          hint="Σ Debits = Σ Credits"
          icon={CheckCircle2}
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
            placeholder="Search journal memo, date, source, or staff..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={sourceOpen} onOpenChange={setSourceOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{SOURCE_OPTIONS.find((s) => s.key === sourceFilter)?.label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${sourceOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {SOURCE_OPTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setSourceFilter(s.key);
                  setSourceOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  sourceFilter === s.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {s.label}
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
            className={`w-full border-collapse text-[12px]${filteredEntries.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Date</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Memo</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Source</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Lines</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Debit</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Credit</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No journal entries posted yet" />
                  </td>
                </tr>
              ) : (
                filteredEntries.map((e) => {
                  const tot = entryTotals(e.lines);
                  return (
                    <tr key={e.id} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="font-medium text-gray-900">{dayShort(e.date)}</p>
                        <p className="text-[10px] leading-tight text-gray-400">{e.date}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <p className="truncate font-semibold text-gray-900" title={e.memo}>
                          {e.memo}
                        </p>
                        <p className="text-[10px] text-gray-400">By {e.createdBy}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                          {SOURCE_LABEL[e.source]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">{e.lines.length}</td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {rs(tot.debit)}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {rs(tot.credit)}
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle">
                        <button
                          type="button"
                          onClick={() => setInspectEntry(e)}
                          aria-label={`Inspect entry ${e.memo}`}
                          title="Inspect journal lines"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <img src="/link.png" alt="Inspect" className="h-4 w-4 object-contain" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filteredEntries.length > 0 && (
          <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({filteredEntries.length})</td>
                  <td />
                  <td />
                  <td />
                  <td className="text-gray-900">{rs(totalPostedDebit)}</td>
                  <td className="text-gray-900">{rs(totalPostedCredit)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Inspect Entry Modal */}
      {inspectEntry && (
        <Modal
          open={!!inspectEntry}
          onClose={() => setInspectEntry(null)}
          title={`Journal Entry · ${dayShort(inspectEntry.date)}`}
          subtitle={`${inspectEntry.memo} · ${SOURCE_LABEL[inspectEntry.source]}`}
          maxWidth="max-w-2xl"
          footer={
            <Button variant="secondary" onClick={() => setInspectEntry(null)}>
              Close
            </Button>
          }
        >
          <div className="overflow-hidden rounded-lg border border-gray-200">
            <table role="grid" className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="bg-gradient-to-b from-neutral-900 to-black text-[11px] text-white/90">
                  <th className="px-3 py-2.5 text-left font-normal">Account</th>
                  <th className="px-3 py-2.5 text-left font-normal">Memo</th>
                  <th className="px-3 py-2.5 text-right font-normal">Debit</th>
                  <th className="px-3 py-2.5 text-right font-normal">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {inspectEntry.lines.map((l, idx) => {
                  const acc = accountMap.get(l.accountId);
                  return (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-medium text-gray-900">
                        <span className="font-mono text-[11px] text-gray-500">{l.accountId}</span>{' '}
                        {acc?.name ?? ''}
                      </td>
                      <td className="px-3 py-2 text-gray-500">{l.memo ?? '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-900">
                        {l.debit > 0 ? rs(l.debit) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-900">
                        {l.credit > 0 ? rs(l.credit) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Modal>
      )}

      {/* Manual Journal Entry Modal */}
      {newEntryOpen && (
        <Modal
          open={newEntryOpen}
          onClose={() => setNewEntryOpen(false)}
          title="New Manual Journal Entry"
          subtitle="Debits and credits must balance to exact paisa"
          maxWidth="max-w-2xl"
          footer={
            <>
              <Button variant="secondary" onClick={() => setNewEntryOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handlePostManual} disabled={draftBalance.diff !== 0 || draftBalance.d === 0}>
                Post Entry
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <FieldLabel>Date *</FieldLabel>
                <DateField value={date} onChange={setDate} placeholder="Pick date" ariaLabel="Entry date" />
              </div>
              <div className="sm:col-span-2">
                <FieldLabel>Memo *</FieldLabel>
                <Input
                  value={memo}
                  onChange={(e) => {
                    setMemo(e.target.value);
                    setFormErr(null);
                  }}
                  placeholder="e.g. Opening cash balance, bank fee adjustment"
                />
              </div>
            </div>

            <div className="space-y-2">
              {lines.map((l, idx) => (
                <div key={idx} className="grid grid-cols-12 items-end gap-2">
                  <div className="col-span-5">
                    {idx === 0 && <FieldLabel>Account</FieldLabel>}
                    <Select
                      value={l.accountId}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, accountId: e.target.value } : row)),
                        )
                      }
                    >
                      {leafAccounts.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="col-span-2">
                    {idx === 0 && <FieldLabel>Debit</FieldLabel>}
                    <Input
                      type="number"
                      min="0"
                      value={l.debit}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, debit: e.target.value } : row)),
                        )
                      }
                      placeholder="0"
                    />
                  </div>
                  <div className="col-span-2">
                    {idx === 0 && <FieldLabel>Credit</FieldLabel>}
                    <Input
                      type="number"
                      min="0"
                      value={l.credit}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, credit: e.target.value } : row)),
                        )
                      }
                      placeholder="0"
                    />
                  </div>
                  <div className="col-span-2">
                    {idx === 0 && <FieldLabel>Centre</FieldLabel>}
                    <Select
                      value={l.centreId}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, centreId: e.target.value } : row)),
                        )
                      }
                    >
                      <option value="">None</option>
                      {activeCentres.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <button
                      type="button"
                      disabled={lines.length <= 2}
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                    >
                      <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { accountId: leafAccounts[0]?.code ?? '', debit: '', credit: '', centreId: '' },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-gray-700 hover:text-black"
              >
                <Plus className="h-3.5 w-3.5" />
                Add line
              </button>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-xs">
              <span className="text-gray-600">
                Debits <strong className="text-gray-900">{rs(draftBalance.d)}</strong> · Credits{' '}
                <strong className="text-gray-900">{rs(draftBalance.c)}</strong>
              </span>
              <span
                className={`font-semibold ${
                  draftBalance.diff === 0 && draftBalance.d > 0 ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {draftBalance.diff === 0 && draftBalance.d > 0
                  ? 'Balanced'
                  : `Diff ${rs(Math.abs(draftBalance.diff))}`}
              </span>
            </div>

            {formErr && <p className="text-xs font-medium text-red-600">{formErr}</p>}
          </div>
        </Modal>
      )}

      {/* Posting Bridge Proposals Modal */}
      {proposalsOpen && (
        <Modal
          open={proposalsOpen}
          onClose={() => setProposalsOpen(false)}
          title="Posting Bridge Proposals"
          subtitle="Review and post settled sales, expenses, and supplier payments into the journal"
          maxWidth="max-w-2xl"
          footer={
            <Button variant="secondary" onClick={() => setProposalsOpen(false)}>
              Close
            </Button>
          }
        >
          {pendingProposals.length === 0 ? (
            <div className="py-8 text-center text-xs text-gray-400">
              All proposals in this window are already posted to the journal.
            </div>
          ) : (
            <div className="space-y-3">
              {pendingProposals.map((p) => (
                <div key={p.sourceRef} className="rounded-lg border border-gray-200 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-gray-900">{p.memo}</p>
                      <p className="text-[11px] text-gray-500">
                        {dayShort(p.date)} · {SOURCE_LABEL[p.kind]}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="secondary"
                        onClick={() => setSkipped((prev) => new Set([...prev, p.sourceRef]))}
                        className="px-2.5 py-1 text-[11px]"
                      >
                        Skip
                      </Button>
                      <Button onClick={() => handlePostProposal(p)} className="px-2.5 py-1 text-[11px]">
                        Post
                      </Button>
                    </div>
                  </div>
                  {p.problems.length > 0 && (
                    <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
                      {p.problems[0]}
                    </div>
                  )}
                  <div className="mt-2.5 space-y-1.5 border-t border-gray-100 pt-2">
                    {p.lines.map((l) => {
                      const picked = l.accountId ?? picks[l.id] ?? '';
                      const eligible = l.needs
                        ? leafAccounts.filter((a) => a.type === l.needs)
                        : leafAccounts;
                      return (
                        <div key={l.id} className="flex items-center justify-between gap-2 text-[11px]">
                          {l.accountId ? (
                            <span className="truncate text-gray-700">
                              <span className="font-mono text-gray-400">{l.accountId}</span>{' '}
                              {accountMap.get(l.accountId)?.name ?? l.label}
                            </span>
                          ) : (
                            <div className="w-56">
                              <Select
                                value={picked}
                                onChange={(e) =>
                                  setPicks((prev) => ({ ...prev, [l.id]: e.target.value }))
                                }
                              >
                                <option value="">
                                  Pick {l.needs ?? 'ledger'} account…
                                </option>
                                {eligible.map((a) => (
                                  <option key={a.code} value={a.code}>
                                    {a.code} — {a.name}
                                  </option>
                                ))}
                              </Select>
                            </div>
                          )}
                          <span className="shrink-0 font-semibold tabular-nums text-gray-900">
                            {l.debit > 0 ? `Dr ${rs(l.debit)}` : `Cr ${rs(l.credit)}`}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

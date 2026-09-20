'use client';

import { useMemo, useState } from 'react';
import { Receipt, Layers, Hash, Divide, Pencil, Trash2, Plus, Download, Search } from 'lucide-react';
import {
  useExpenses,
  useSuppliers,
  saveExpense,
  deleteExpense,
  type Expense,
  type ExpenseCategory,
  type ExpenseStatus,
} from '@/lib/inventory-store';
import {
  Badge,
  Button,
  Card,
  EmptyPanel,
  FieldLabel,
  ActionCell,
  ActionIconBtn,
  Input,
  MiniBar,
  Modal,
  Select,
  EXPENSE_BADGE,
  EXPENSE_STATUS_BADGE,
  money,
  moneyExact,
  useToast,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';

const CATEGORIES: ExpenseCategory[] = ['Rent', 'Utilities', 'Supplies', 'Maintenance', 'Marketing', 'Payroll', 'Insurance', 'Other'];
const METHODS = ['Cash', 'Card', 'Bank Transfer', 'Check'] as const;
const STATUSES: ExpenseStatus[] = ['Paid', 'Pending', 'Overdue'];

const monthKey = (date: string) => date.slice(0, 7);
const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short', year: 'numeric' });
};

export default function Expenses() {
  const expenses = useExpenses();
  const suppliers = useSuppliers();
  const [category, setCategory] = useState('All');
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [supplier, setSupplier] = useState('All');
  const [query, setQuery] = useState('');
  const [edit, setEdit] = useState<Expense | 'new' | null>(null);
  const toast = useToast();

  const supplierName = useMemo(() => {
    const map = new Map<number, string>();
    suppliers.forEach((s) => map.set(s.id, s.name));
    return map;
  }, [suppliers]);

  // Month options are derived from the data plus the current month, newest first.
  const monthOptions = useMemo(() => {
    const set = new Set<string>([new Date().toISOString().slice(0, 7)]);
    expenses.forEach((e) => set.add(monthKey(e.date)));
    return [...set].sort().reverse();
  }, [expenses]);

  // All filtering is derived; every downstream total reads from this set only.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return expenses.filter(
      (e) =>
        (category === 'All' || e.category === category) &&
        (month === 'All' || monthKey(e.date) === month) &&
        (supplier === 'All' || String(e.supplierId ?? '') === supplier) &&
        (!q || e.description.toLowerCase().includes(q) || e.vendor.toLowerCase().includes(q)),
    );
  }, [expenses, category, month, supplier, query]);

  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    filtered.forEach((e) => map.set(e.category, (map.get(e.category) ?? 0) + e.amount));
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [filtered]);

  const total = filtered.reduce((s, e) => s + e.amount, 0);
  const count = filtered.length;
  const avg = count ? total / count : 0;
  const topCategory = byCategory[0];
  const maxCat = byCategory[0]?.[1] ?? 1;

  const exportCSV = () => {
    const header = 'Date,Category,Description,Vendor,Supplier,Amount,Payment Method,Status,Approved By\n';
    const rows = filtered
      .map(
        (e) =>
          `${e.date},${e.category},"${e.description}",${e.vendor},${e.supplierId ? supplierName.get(e.supplierId) ?? '' : ''},${e.amount},${e.paymentMethod},${e.status},${e.approvedBy}`,
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'expenses.csv'; a.click();
    URL.revokeObjectURL(url);
    toast.push('Exported CSV', 'info');
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Total This Month" value={money(total)} delta="" positive hint={`${monthOptions.includes(month) ? monthLabel(month) : 'All months'} · filtered`} icon={Receipt} />
        <StatCard label="Top Category" value={topCategory ? topCategory[0] : '—'} delta="" positive hint={topCategory ? money(topCategory[1]) : 'No expenses'} icon={Layers} />
        <StatCard label="Count" value={String(count)} delta="" positive hint="Expenses in view" icon={Hash} />
        <StatCard label="Avg / Expense" value={money(avg)} delta="" positive hint="Across filtered set" icon={Divide} />
      </div>
      </div>

      <Card className="flex flex-col gap-2 p-4">
        <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">By Category</span>
        {byCategory.length === 0 ? (
          <p className="py-2 text-xs text-gray-400">No expenses match the current filters.</p>
        ) : (
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 md:grid-cols-4">
            {byCategory.slice(0, 8).map(([cat, amt]) => (
              <div key={cat} className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-gray-600">{cat}</span>
                  <span className="font-semibold text-gray-900">{money(amt)}</span>
                </div>
                <MiniBar value={amt} max={maxCat} />
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-auto">
          <option value="All">All Categories</option>
          {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </Select>
        <Select value={month} onChange={(e) => setMonth(e.target.value)} className="w-auto">
          <option value="All">All Months</option>
          {monthOptions.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </Select>
        <Select value={supplier} onChange={(e) => setSupplier(e.target.value)} className="w-auto">
          <option value="All">All Suppliers</option>
          {suppliers.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
        </Select>
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-gray-400" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search..." className="w-56 pl-9" />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="secondary" onClick={exportCSV}><Download className="h-3.5 w-3.5" />Export CSV</Button>
          <Button onClick={() => setEdit('new')}><Plus className="h-3.5 w-3.5" />Add Expense</Button>
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="inv-no-scrollbar overflow-x-auto">
          <table className="w-full min-w-[960px] table-fixed border-collapse text-sm">
            <colgroup>
              {[90, 120, 200, 140, 100, 110, 110, 90].map((w, i) => (
                <col key={i} style={{ width: w }} />
              ))}
            </colgroup>
            <thead>
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[13px] text-white/90 shadow-sm">
                {['Date', 'Category', 'Description', 'Supplier', 'Amount', 'Method', 'Status', 'Actions'].map((h) => (
                  <th key={h} className={`text-[11px] whitespace-nowrap px-3 py-3 font-normal ${h === 'Actions' ? 'text-right' : ''}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id} className="group border-b border-gray-100 last:border-0 hover:bg-gray-50/60">
                  <td className="text-[13px] font-normal px-3 py-2.5 text-gray-500">{e.date}</td>
                  <td className="text-[13px] font-normal px-3 py-2.5"><Badge className={EXPENSE_BADGE[e.category]}>{e.category}</Badge></td>
                  <td className="text-[13px] font-normal px-3 py-2.5">
                    <span className="font-normal text-gray-900">{e.description}</span>
                    {e.vendor && <span className="block text-[13px] text-gray-400">{e.vendor}</span>}
                  </td>
                  <td className="text-[13px] font-normal px-3 py-2.5">
                    {e.supplierId ? (
                      <span className="font-normal text-gray-700">{supplierName.get(e.supplierId) ?? 'Unknown'}</span>
                    ) : (
                      <span className="text-gray-300">—</span>
                    )}
                  </td>
                  <td className="text-[13px] font-normal px-3 py-2.5 tabular-nums text-gray-900">{money(e.amount)}</td>
                  <td className="text-[13px] font-normal px-3 py-2.5 text-gray-500">{e.paymentMethod}</td>
                  <td className="text-[13px] font-normal px-3 py-2.5"><Badge className={EXPENSE_STATUS_BADGE[e.status]}>{e.status}</Badge></td>
                  <td className="text-[13px] font-normal px-3 py-2.5">
                    <ActionCell>
                      <ActionIconBtn label="Edit expense" onClick={() => setEdit(e)}><Pencil /></ActionIconBtn>
                      <ActionIconBtn label="Delete expense" tone="danger" onClick={() => { deleteExpense(e.id); toast.push('Expense deleted', 'error'); }}><Trash2 /></ActionIconBtn>
                    </ActionCell>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtered.length === 0 && <EmptyPanel icon={Receipt} title="No expenses found" />}
      </Card>

      {edit && <ExpenseModal expense={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function ExpenseModal({ expense, onClose }: { expense: Expense | null; onClose: () => void }) {
  const suppliers = useSuppliers();
  const toast = useToast();
  const [form, setForm] = useState({
    date: expense?.date ?? new Date().toISOString().slice(0, 10),
    category: expense?.category ?? ('Supplies' as ExpenseCategory),
    description: expense?.description ?? '',
    vendor: expense?.vendor ?? '',
    amount: expense?.amount ?? 0,
    paymentMethod: expense?.paymentMethod ?? ('Cash' as Expense['paymentMethod']),
    approvedBy: expense?.approvedBy ?? 'Manager',
    supplierId: expense?.supplierId ?? null,
    status: expense?.status ?? ('Pending' as ExpenseStatus),
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((p) => ({ ...p, [k]: v }));

  const save = () => {
    saveExpense({ ...form, id: expense?.id });
    toast.push(expense ? 'Expense updated' : 'Expense added');
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={expense ? 'Edit Expense' : 'Add Expense'}
      maxWidth="max-w-md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={!form.description.trim() || form.amount <= 0}>Save</Button></>}
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <div><FieldLabel>Date</FieldLabel><Input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} /></div>
          <div><FieldLabel>Category</FieldLabel><Select value={form.category} onChange={(e) => set('category', e.target.value as ExpenseCategory)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></div>
        </div>
        <div><FieldLabel>Description</FieldLabel><Input value={form.description} onChange={(e) => set('description', e.target.value)} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><FieldLabel>Vendor</FieldLabel><Input value={form.vendor} onChange={(e) => set('vendor', e.target.value)} /></div>
          <div><FieldLabel>Amount (Rs)</FieldLabel><Input type="number" step="0.01" value={form.amount} onChange={(e) => set('amount', Number(e.target.value))} /></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <FieldLabel>Supplier (optional)</FieldLabel>
            <Select value={form.supplierId ?? ''} onChange={(e) => set('supplierId', e.target.value ? Number(e.target.value) : null)}>
              <option value="">No supplier</option>
              {suppliers.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
            </Select>
          </div>
          <div><FieldLabel>Status</FieldLabel><Select value={form.status} onChange={(e) => set('status', e.target.value as ExpenseStatus)}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</Select></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><FieldLabel>Payment Method</FieldLabel><Select value={form.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value as Expense['paymentMethod'])}>{METHODS.map((m) => <option key={m}>{m}</option>)}</Select></div>
          <div><FieldLabel>Approved By</FieldLabel><Input value={form.approvedBy} onChange={(e) => set('approvedBy', e.target.value)} /></div>
        </div>
        {form.supplierId != null && form.status !== 'Paid' && (
          <p className="rounded-lg bg-gray-50 px-3 py-2 text-[11px] text-gray-500">
            This unpaid, supplier-linked expense adds to that supplier&apos;s outstanding balance.
          </p>
        )}
        <div>
          <FieldLabel>Receipt</FieldLabel>
          <label className="flex cursor-pointer items-center justify-center rounded-lg border border-dashed border-gray-300 px-3 py-4 text-xs text-gray-400 hover:bg-gray-50">
            <input type="file" className="hidden" />
            Click to upload receipt (optional)
          </label>
        </div>
        {form.amount > 0 && <p className="text-xs text-gray-400">Total: {moneyExact(form.amount)}</p>}
      </div>
    </Modal>
  );
}

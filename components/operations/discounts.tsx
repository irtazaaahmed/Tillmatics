'use client';
import { Input } from '@/components/ui/input';

import { useMemo, useState } from 'react';
import {
  Percent,
  Wallet,
  Tag,
  Gift,
  Plus,
  Pencil,
  Trash2,
  X,
  BarChart3,
  ExternalLink,
  ShieldCheck,
  CheckCircle2,
} from 'lucide-react';
import { currency, Panel, StatCard } from '@/components/reports/report-ui';
import {
  usePosDiscounts,
  usePosOrders,
  setDiscounts,
  isDiscountAvailable,
  type PosDiscount,
  type DiscountType,
  type DiscountScope,
} from '@/lib/pos-store';
import {
  StatusBadge,
  FilterBar,
  FilterSelect,
  SearchInput,
  ResultCount,
  orderLabel,
  dateTimeLabel,
} from '@/components/operations/operations-ui';
import { EmptyPanel } from '@/components/inventory/inventory-ui';

/**
 * Discounts — Operations management screen.
 *
 * This is the MANAGEMENT layer for the shared `discounts` rule list in the POS
 * store. Every rule created / edited / toggled / archived here is written back
 * to that single source of truth, which the cashier's checkout discount picker
 * reads live — so a rule turned on here shows up at the till with no redeploy,
 * and one turned off disappears from it.
 *
 * Deleting a rule that has already been used soft-deletes it (active=false,
 * archived=true) instead of hard-deleting, to preserve the integrity of the
 * historical orders that reference it by id.
 */

/* ------------------------------ Label helpers ----------------------------- */

const TYPE_LABEL: Record<DiscountType, string> = {
  percentage: 'Percentage',
  fixed: 'Fixed Amount',
  bogo: 'BOGO',
};

function valueLabel(d: PosDiscount): string {
  if (d.type === 'percentage') return `${d.value}% off`;
  if (d.type === 'fixed') return `${currency(d.value)} off`;
  return 'Buy 1 Get 1';
}

function scopeLabel(d: PosDiscount): string {
  if (d.scope === 'all') return 'All items';
  if (d.scope === 'category') return `Category · ${d.scopeRef || '—'}`;
  return `Item · ${d.scopeRef || '—'}`;
}

const prettyDate = (iso?: string) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    : '';

function datesLabel(d: PosDiscount): string {
  if (d.startDate && d.endDate) return `${prettyDate(d.startDate)} → ${prettyDate(d.endDate)}`;
  if (d.startDate) return `From ${prettyDate(d.startDate)}`;
  if (d.endDate) return `Until ${prettyDate(d.endDate)}`;
  return 'Always';
}

/** Current lifecycle label + tone for a rule. */
function statusOf(d: PosDiscount): { label: string; tone: 'success' | 'neutral' | 'warning' | 'danger' } {
  if (d.archived) return { label: 'Archived', tone: 'neutral' };
  if (!d.active) return { label: 'Inactive', tone: 'warning' };
  if (!isDiscountAvailable(d)) return { label: 'Not Live', tone: 'danger' };
  return { label: 'Live', tone: 'success' };
}

/* -------------------------------- Toggle ---------------------------------- */

function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
        checked ? 'bg-black' : 'bg-gray-300'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-sm transition duration-200 ease-in-out ${
          checked ? 'translate-x-3.5' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

/* ------------------------------- Icon per type ---------------------------- */

const TYPE_ICON: Record<DiscountType, React.ComponentType<{ className?: string }>> = {
  percentage: Percent,
  fixed: Wallet,
  bogo: Gift,
};

/* ------------------------------- Form modal ------------------------------- */

type DraftDiscount = Omit<PosDiscount, 'usedCount' | 'archived' | 'createdAt'> & {
  usedCount?: number;
};

function emptyDraft(): DraftDiscount {
  return {
    id: '',
    name: '',
    type: 'percentage',
    value: 10,
    scope: 'all',
    scopeRef: '',
    minOrderAmount: undefined,
    startDate: '',
    endDate: '',
    requiresManagerApproval: false,
    maxUses: undefined,
    active: true,
  };
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-gray-500">{children}</span>;
}

const inputClass =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black/10';

function DiscountForm({
  initial,
  onClose,
  onSave,
}: {
  initial: DraftDiscount;
  onClose: () => void;
  onSave: (d: DraftDiscount) => void;
}) {
  const [draft, setDraft] = useState<DraftDiscount>(initial);
  const isEdit = Boolean(initial.id);
  const set = <K extends keyof DraftDiscount>(key: K, value: DraftDiscount[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const nameError = !draft.name.trim();
  const valueError = draft.type !== 'bogo' && (!Number.isFinite(draft.value) || draft.value <= 0);
  const scopeError = draft.scope !== 'all' && !((draft.scopeRef || '').trim());
  const dateError = Boolean(draft.startDate && draft.endDate && draft.endDate < draft.startDate);
  const hasError = nameError || valueError || scopeError || dateError;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="discount-form-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-black px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <Tag className="h-5 w-5" aria-hidden />
            <h2 id="discount-form-title" className="text-base font-bold leading-tight">
              {isEdit ? 'Edit Discount' : 'New Discount'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Name */}
          <label className="block">
            <FieldLabel>Name</FieldLabel>
            <input
              autoFocus
              value={draft.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="e.g. Weekend Pizza 15%"
              className={inputClass}
            />
          </label>

          {/* Type + Value */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <FieldLabel>Type</FieldLabel>
              <select
                value={draft.type}
                onChange={(e) => set('type', e.target.value as DiscountType)}
                className={`${inputClass} cursor-pointer`}
              >
                <option value="percentage">Percentage</option>
                <option value="fixed">Fixed Amount</option>
                <option value="bogo">BOGO (Buy 1 Get 1)</option>
              </select>
            </label>
            <label className="block">
              <FieldLabel>{draft.type === 'percentage' ? 'Value (%)' : draft.type === 'fixed' ? 'Value (Rs)' : 'Value'}</FieldLabel>
              <input
                type="number"
                min={0}
                disabled={draft.type === 'bogo'}
                value={draft.type === 'bogo' ? '' : String(draft.value)}
                onChange={(e) => set('value', parseFloat(e.target.value) || 0)}
                placeholder={draft.type === 'bogo' ? 'N/A for BOGO' : draft.type === 'percentage' ? '15' : '100'}
                className={`${inputClass} disabled:bg-gray-100 disabled:text-gray-400`}
              />
            </label>
          </div>

          {/* Scope */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <FieldLabel>Applies To</FieldLabel>
              <select
                value={draft.scope}
                onChange={(e) => set('scope', e.target.value as DiscountScope)}
                className={`${inputClass} cursor-pointer`}
              >
                <option value="all">All items</option>
                <option value="category">Category</option>
                <option value="item">Specific item</option>
              </select>
            </label>
            {draft.scope !== 'all' && (
              <label className="block">
                <FieldLabel>{draft.scope === 'category' ? 'Category name' : 'Item name'}</FieldLabel>
                <input
                  value={draft.scopeRef || ''}
                  onChange={(e) => set('scopeRef', e.target.value)}
                  placeholder={draft.scope === 'category' ? 'e.g. regular pizza' : 'e.g. Spin Roll'}
                  className={inputClass}
                />
              </label>
            )}
          </div>

          {/* Min order + Max uses */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <FieldLabel>Min order amount (optional)</FieldLabel>
              <input
                type="number"
                min={0}
                value={draft.minOrderAmount ?? ''}
                onChange={(e) => set('minOrderAmount', e.target.value === '' ? undefined : parseFloat(e.target.value))}
                placeholder="No minimum"
                className={inputClass}
              />
            </label>
            <label className="block">
              <FieldLabel>Max uses (optional)</FieldLabel>
              <input
                type="number"
                min={0}
                value={draft.maxUses ?? ''}
                onChange={(e) => set('maxUses', e.target.value === '' ? undefined : parseInt(e.target.value, 10))}
                placeholder="Unlimited"
                className={inputClass}
              />
            </label>
          </div>

          {/* Dates */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <FieldLabel>Start date (optional)</FieldLabel>
              <Input
                type="date"
                value={draft.startDate || ''}
                onChange={(e) => set('startDate', e.target.value)}
                className={`${inputClass} cursor-pointer`}
              />
            </label>
            <label className="block">
              <FieldLabel>End date (optional)</FieldLabel>
              <Input
                type="date"
                value={draft.endDate || ''}
                onChange={(e) => set('endDate', e.target.value)}
                className={`${inputClass} cursor-pointer`}
              />
            </label>
          </div>
          {dateError && <p className="-mt-2 text-xs font-semibold text-red-600">End date must be on or after the start date.</p>}

          {/* Toggles */}
          <div className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-sm font-semibold text-gray-800">
                <ShieldCheck className="h-4 w-4 text-gray-500" /> Requires manager approval
              </span>
              <Toggle
                checked={draft.requiresManagerApproval}
                onChange={(v) => set('requiresManagerApproval', v)}
                label="Requires manager approval"
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-sm font-semibold text-gray-800">
                <CheckCircle2 className="h-4 w-4 text-gray-500" /> Active
              </span>
              <Toggle checked={draft.active} onChange={(v) => set('active', v)} label="Active" />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-gray-100 bg-white px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-800 transition-colors hover:border-black"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={hasError}
            onClick={() => onSave(draft)}
            className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-gray-900 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isEdit ? 'Save Changes' : 'Create Discount'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- Usage modal ------------------------------ */

/** Deep-link to Order History pre-filtered to a discount's redemptions. */
function goToOrderHistoryForDiscount(d: PosDiscount) {
  (window as unknown as { __posOrderHistoryDiscount?: { id: string; name: string } }).__posOrderHistoryDiscount = {
    id: d.id,
    name: d.name,
  };
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab: 'order-history' } }));
  window.dispatchEvent(new CustomEvent('pos:filter-discount', { detail: { id: d.id, name: d.name } }));
}

function UsageModal({ discount, onClose }: { discount: PosDiscount; onClose: () => void }) {
  const orders = usePosOrders();
  const applied = useMemo(
    () => orders.filter((o) => o.discountId === discount.id).sort((a, b) => b.createdAt - a.createdAt),
    [orders, discount.id],
  );
  const totalGiven = applied.reduce((s, o) => s + (o.discount?.amount || 0), 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="usage-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between gap-3 bg-black px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5" aria-hidden />
            <div>
              <h2 id="usage-title" className="text-base font-bold leading-tight">
                Usage · {discount.name}
              </h2>
              <p className="text-xs text-white/60">
                {applied.length} order{applied.length === 1 ? '' : 's'} · {currency(totalGiven)} given away
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="overflow-hidden rounded-xl border border-gray-200">
            <table data-erp-table="true" className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-gray-50 text-left text-xs font-bold uppercase tracking-wide text-gray-500">
                  <th className="px-3 py-2">Order #</th>
                  <th className="px-3 py-2">Date / Time</th>
                  <th className="px-3 py-2 text-right">Discount</th>
                  <th className="px-3 py-2 text-right">Order Total</th>
                </tr>
              </thead>
              <tbody>
                {applied.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No redemptions yet" />
                    </td>
                  </tr>
                )}
                {applied.map((o) => (
                  <tr key={`${o.orderNumber}-${o.createdAt}`} className="border-t border-gray-100">
                    <td className="px-3 py-2 font-semibold text-gray-900">{orderLabel(o.orderNumber)}</td>
                    <td className="px-3 py-2 text-gray-500">{dateTimeLabel(o.createdAt)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-red-600">
                      -{currency(o.discount?.amount || 0)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-900">{currency(o.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => goToOrderHistoryForDiscount(discount)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3.5 py-2 text-sm font-semibold text-gray-800 transition-colors hover:border-black"
            >
              <ExternalLink className="h-4 w-4" /> Open in Order History
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ Delete dialog ----------------------------- */

function DeleteDialog({
  discount,
  onCancel,
  onConfirm,
}: {
  discount: PosDiscount;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const used = discount.usedCount > 0;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      onClick={onCancel}
    >
      <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2.5 bg-black px-5 py-4 text-white">
          <Trash2 className="h-5 w-5" aria-hidden />
          <h2 className="text-base font-bold">{used ? 'Archive Discount' : 'Delete Discount'}</h2>
        </div>
        <div className="space-y-4 p-5">
          <p className="text-sm text-gray-700">
            {used ? (
              <>
                <span className="font-semibold">{discount.name}</span> has been used{' '}
                <span className="font-semibold">{discount.usedCount}</span> time
                {discount.usedCount === 1 ? '' : 's'}. To preserve historical order integrity it will be{' '}
                <span className="font-semibold">archived</span> (deactivated and hidden) rather than permanently deleted.
              </>
            ) : (
              <>
                Permanently delete <span className="font-semibold">{discount.name}</span>? This rule has never been used, so
                it can be safely removed.
              </>
            )}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-800 transition-colors hover:border-black"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700"
            >
              {used ? 'Archive' : 'Delete'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* --------------------------------- Screen --------------------------------- */

export default function Discounts() {
  const discounts = usePosDiscounts();

  const [statusFilter, setStatusFilter] = useState('active');
  const [typeFilter, setTypeFilter] = useState('all');
  const [query, setQuery] = useState('');

  const [formFor, setFormFor] = useState<DraftDiscount | null>(null);
  const [usageFor, setUsageFor] = useState<PosDiscount | null>(null);
  const [deleteFor, setDeleteFor] = useState<PosDiscount | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return discounts
      .filter((d) => {
        if (statusFilter === 'active' && (!d.active || d.archived)) return false;
        if (statusFilter === 'inactive' && (d.active || d.archived)) return false;
        if (statusFilter === 'archived' && !d.archived) return false;
        // 'all' shows everything
        if (typeFilter !== 'all' && d.type !== typeFilter) return false;
        if (q && !d.name.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [discounts, statusFilter, typeFilter, query]);

  const stats = useMemo(() => {
    const live = discounts.filter((d) => isDiscountAvailable(d)).length;
    const total = discounts.filter((d) => !d.archived).length;
    const redemptions = discounts.reduce((s, d) => s + d.usedCount, 0);
    const archived = discounts.filter((d) => d.archived).length;
    return { live, total, redemptions, archived };
  }, [discounts]);

  const kpis = [
    { label: 'Live Now', value: String(stats.live), delta: '', positive: true, hint: 'Currently applicable at the till', icon: Tag },
    { label: 'Total Rules', value: String(stats.total), delta: '', positive: true, hint: 'Active + inactive (excludes archived)', icon: Percent },
    { label: 'Redemptions', value: String(stats.redemptions), delta: '', positive: true, hint: 'Times discounts have been applied', icon: BarChart3 },
    { label: 'Archived', value: String(stats.archived), delta: '', positive: false, hint: 'Soft-deleted, kept for history', icon: Trash2 },
  ];

  /* ------------------------------- Mutations ------------------------------ */

  const toggleActive = (id: string, active: boolean) =>
    setDiscounts((prev) => prev.map((d) => (d.id === id ? { ...d, active } : d)));

  const handleSave = (draft: DraftDiscount) => {
    if (draft.id) {
      setDiscounts((prev) => prev.map((d) => (d.id === draft.id ? { ...d, ...draft } : d)));
    } else {
      const id = `DISC-${Date.now().toString(36)}`;
      const created: PosDiscount = {
        ...(draft as Omit<PosDiscount, 'usedCount' | 'archived' | 'createdAt'>),
        id,
        usedCount: 0,
        archived: false,
        createdAt: Date.now(),
      };
      setDiscounts((prev) => [created, ...prev]);
    }
    setFormFor(null);
  };

  const handleDelete = (d: PosDiscount) => {
    if (d.usedCount > 0) {
      // Soft-delete: preserve historical order integrity.
      setDiscounts((prev) => prev.map((x) => (x.id === d.id ? { ...x, active: false, archived: true } : x)));
    } else {
      setDiscounts((prev) => prev.filter((x) => x.id !== d.id));
    }
    setDeleteFor(null);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-gray-600">
          Create and manage discount rules. Active rules appear live in the cashier&apos;s checkout discount picker.
        </p>
        <button
          type="button"
          onClick={() => setFormFor(emptyDraft())}
          className="inline-flex items-center gap-1.5 rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-gray-900"
        >
          <Plus className="h-4 w-4" /> New Discount
        </button>
      </div>

      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
      {/* KPIs */}
      <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      {/* Filters */}
      <FilterBar>
        <FilterSelect
          label="Status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Inactive' },
            { value: 'archived', label: 'Archived' },
            { value: 'all', label: 'All' },
          ]}
        />
        <FilterSelect
          label="Type"
          value={typeFilter}
          onChange={setTypeFilter}
          options={[
            { value: 'all', label: 'All Types' },
            { value: 'percentage', label: 'Percentage' },
            { value: 'fixed', label: 'Fixed Amount' },
            { value: 'bogo', label: 'BOGO' },
          ]}
        />
        <SearchInput value={query} onChange={setQuery} placeholder="Search discounts" className="ml-auto" />
      </FilterBar>
      </div>

      {/* Table */}
      <Panel
        title="Discount Rules"
        subtitle="Managed rules shared live with the cashier checkout"
        action={<ResultCount shown={filtered.length} total={discounts.filter((d) => !d.archived || statusFilter === 'archived' || statusFilter === 'all').length} noun="rules" />}
      >
        <div className="-mx-1 overflow-x-auto">
          <table data-erp-table="true" className="w-full min-w-[880px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-3 py-2.5">Name</th>
                <th className="px-3 py-2.5">Type</th>
                <th className="px-3 py-2.5">Value</th>
                <th className="px-3 py-2.5">Applies To</th>
                <th className="px-3 py-2.5 text-center">Active</th>
                <th className="px-3 py-2.5 text-right">Usage</th>
                <th className="px-3 py-2.5">Valid Dates</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={discounts.length === 0 ? 'No discounts yet' : 'No matching discounts'} />
                  </td>
                </tr>
              )}
              {filtered.map((d) => {
                  const TypeIcon = TYPE_ICON[d.type];
                  const st = statusOf(d);
                  return (
                    <tr key={d.id} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-gray-900">{d.name}</span>
                          {d.requiresManagerApproval && (
                            <ShieldCheck className="h-3.5 w-3.5 text-amber-600" aria-label="Requires manager approval" />
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <StatusBadge label={st.label} tone={st.tone} />
                          {d.minOrderAmount ? (
                            <span className="text-xs text-gray-400">min {currency(d.minOrderAmount)}</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1.5 text-gray-700">
                          <TypeIcon className="h-4 w-4 text-gray-400" />
                          {TYPE_LABEL[d.type]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-gray-900">{valueLabel(d)}</td>
                      <td className="px-3 py-2.5 text-gray-700">{scopeLabel(d)}</td>
                      <td className="px-3 py-2.5 text-center">
                        <div className="flex justify-center">
                          <Toggle
                            checked={d.active}
                            disabled={d.archived}
                            onChange={(v) => toggleActive(d.id, v)}
                            label={`Toggle ${d.name}`}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setUsageFor(d)}
                          className="inline-flex items-center gap-1 font-semibold tabular-nums text-gray-900 underline-offset-2 hover:underline"
                          title="View usage"
                        >
                          {d.usedCount}
                          {d.maxUses != null && <span className="text-gray-400">/{d.maxUses}</span>}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-gray-600">{datesLabel(d)}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setUsageFor(d)}
                            aria-label={`View usage for ${d.name}`}
                            className="rounded-md p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
                            title="Usage"
                          >
                            <BarChart3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setFormFor({
                                id: d.id,
                                name: d.name,
                                type: d.type,
                                value: d.value,
                                scope: d.scope,
                                scopeRef: d.scopeRef,
                                minOrderAmount: d.minOrderAmount,
                                startDate: d.startDate,
                                endDate: d.endDate,
                                requiresManagerApproval: d.requiresManagerApproval,
                                maxUses: d.maxUses,
                                active: d.active,
                                usedCount: d.usedCount,
                              })
                            }
                            aria-label={`Edit ${d.name}`}
                            className="rounded-md p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
                            title="Edit"
                          >
                            <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteFor(d)}
                            aria-label={`Delete ${d.name}`}
                            className="rounded-md p-1.5 text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600"
                            title="Delete"
                          >
                            <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
      </Panel>

      {formFor && <DiscountForm initial={formFor} onClose={() => setFormFor(null)} onSave={handleSave} />}
      {usageFor && <UsageModal discount={usageFor} onClose={() => setUsageFor(null)} />}
      {deleteFor && (
        <DeleteDialog discount={deleteFor} onCancel={() => setDeleteFor(null)} onConfirm={() => handleDelete(deleteFor)} />
      )}
    </div>
  );
}

'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Inventory ▸ Suppliers — rebuilt cleanly from scratch.
//
// Store-backed supplier directory linked to Inventory Items (preferredSupplierId),
// Purchase Orders, Expenses, and Supplier Payments. Tracks per-supplier stock value,
// Paid / Due balances, order history, returns, and printable joint thermal receipts.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Boxes,
  ChevronDown,
  ClipboardList,
  Eye,
  Pencil,
  Printer,
  Search,
  Truck,
  Wallet } from 'lucide-react';
import { registerExportProvider } from '@/lib/csv-export';
import { getCurrency } from '@/lib/pos-store';
import { useBrand } from '@/lib/brand-store';
import { printScreenNode } from '@/components/cashier/direct-printer';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ReceiptIcon } from '@/components/inventory/receipt-icon';
import { ReturnActionButton } from '@/components/inventory/return-to-supplier-shared';
import { SupplierIntelPanel } from '@/components/shared/decision-panels';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  money,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  ITEM_CATEGORIES,
  computeReceiptSettlements,
  computeSupplierBalance,
  deleteSupplier,
  receiptLineAccepted,
  recordSupplierPayment,
  saveSupplier,
  useExpenses,
  useInventoryItems,
  usePurchaseOrders,
  useReceipts,
  useSupplierPayments,
  useSupplierReturns,
  useSuppliers,
  type ItemCategory,
  type PaymentMethod,
  type PurchaseOrder,
  type ReceivingLog,
  type Supplier,
  type SupplierBalance,
  type SupplierReturn,
} from '@/lib/inventory-store';

/* --------------------------------- Helpers -------------------------------- */

const PAYMENT_TERMS = ['Prepaid', 'Net 7', 'Net 15', 'Net 30', 'Net 45', 'Net 60'];

const STATUS_OPTIONS = [
  { key: 'all', label: 'All Statuses' },
  { key: 'active', label: 'Active' },
  { key: 'inactive', label: 'Inactive' },
] as const;

const RANGE_OPTIONS = [
  { label: 'All time', days: 0 },
  { label: 'Last 7 days', days: 7 },
  { label: 'Last 30 days', days: 30 },
  { label: 'Last 90 days', days: 90 },
  { label: 'Last year', days: 365 },
];

const SUPPLIER_COL_WIDTHS = [215, 165, 70, 114, 108, 112, 92, 206];
const SUPPLIER_TABLE_MIN_W = SUPPLIER_COL_WIDTHS.reduce((a, b) => a + b, 0);

function SupplierColGroup() {
  return (
    <colgroup>
      {SUPPLIER_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

const isOpenPO = (p: PurchaseOrder) =>
  ['Sent', 'Acknowledged', 'Partially Received'].includes(p.status) &&
  p.items.some((it) => it.qtyOrdered - it.qtyReceived - (it.qtyCancelled ?? 0) > 0);

function buildSupplierOrderData(
  purchaseOrders: PurchaseOrder[],
  receipts: ReceivingLog[],
  ids: number[],
  rangeDays: number,
) {
  const idSet = new Set(ids);
  let cutoff = '';
  if (rangeDays > 0) {
    const d = new Date();
    d.setDate(d.getDate() - rangeDays);
    cutoff = d.toISOString().slice(0, 10);
  }
  const pos = purchaseOrders
    .filter(
      (p) =>
        idSet.has(p.supplierId) &&
        p.status !== 'Cancelled' &&
        (!cutoff || p.createdAt.slice(0, 10) >= cutoff),
    )
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  const directGrns = receipts
    .filter(
      (r) =>
        r.poId === null &&
        idSet.has(r.supplierId) &&
        (!cutoff || r.dateReceived.slice(0, 10) >= cutoff),
    )
    .sort((a, b) => (a.dateReceived < b.dateReceived ? 1 : -1));

  const byItem = new Map<
    number,
    {
      itemName: string;
      qtyOrdered: number;
      qtyReceived: number;
      qtyDelivered: number;
      qtyAccepted: number;
      unitCost: number;
      total: number;
    }
  >();

  for (const p of pos) {
    for (const it of p.items) {
      const row = byItem.get(it.itemId) ?? {
        itemName: it.itemName,
        qtyOrdered: 0,
        qtyReceived: 0,
        qtyDelivered: 0,
        qtyAccepted: 0,
        unitCost: it.unitCost,
        total: 0,
      };
      row.qtyOrdered += it.qtyOrdered;
      row.qtyReceived += it.qtyReceived;
      row.qtyDelivered += it.qtyDelivered ?? it.qtyReceived;
      row.qtyAccepted += it.qtyAccepted ?? it.qtyReceived;
      row.total += it.total;
      row.unitCost = row.qtyOrdered > 0 ? row.total / row.qtyOrdered : it.unitCost;
      byItem.set(it.itemId, row);
    }
  }
  for (const r of directGrns) {
    for (const it of r.items) {
      const accepted = receiptLineAccepted(it);
      const lineVal = accepted * it.unitCost;
      const row = byItem.get(it.itemId) ?? {
        itemName: it.itemName,
        qtyOrdered: 0,
        qtyReceived: 0,
        qtyDelivered: 0,
        qtyAccepted: 0,
        unitCost: it.unitCost,
        total: 0,
      };
      row.qtyOrdered += it.qtyReceived;
      row.qtyReceived += it.qtyReceived;
      row.qtyDelivered += it.qtyReceived;
      row.qtyAccepted += accepted;
      row.total += lineVal;
      row.unitCost = row.qtyOrdered > 0 ? row.total / row.qtyOrdered : it.unitCost;
      byItem.set(it.itemId, row);
    }
  }
  const rows = Array.from(byItem.values()).sort((a, b) => b.total - a.total);
  const grandTotal = rows.reduce((s, r) => s + r.total, 0);
  return { pos, directGrns, rows, grandTotal };
}

type FormState = Omit<Supplier, 'id' | 'totalOrders' | 'totalSpend' | 'outstanding'> & {
  id?: number;
};

const emptyForm = (): FormState => ({
  name: '',
  contactPerson: '',
  email: '',
  phone: '',
  address: '',
  rating: 4,
  paymentTerms: 'Net 30',
  leadTime: 2,
  categories: [],
  active: true,
  creditLimit: 0,
});

/* ---------------------------------- Root ---------------------------------- */

export default function Suppliers() {
  const suppliers = useSuppliers();
  const items = useInventoryItems();
  const purchaseOrders = usePurchaseOrders();
  const receipts = useReceipts();
  const returns = useSupplierReturns();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [statusOpen, setStatusOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'All' | ItemCategory>('All');
  const [categoryOpen, setCategoryOpen] = useState(false);

  const [editing, setEditing] = useState<FormState | null>(null);
  const [viewing, setViewing] = useState<{ rep: Supplier; ids: number[] } | null>(null);
  const [payingFor, setPayingFor] = useState<{
    rep: Supplier;
    ids: number[];
    outstanding: number;
    returnCredit: number;
  } | null>(null);
  const [receiptFor, setReceiptFor] = useState<{
    name: string;
    ids: number[];
    billed: number;
    paid: number;
    outstanding: number;
    returnCredit: number;
  } | null>(null);
  const [showReliability, setShowReliability] = useState(false);

  useEffect(() => {
    const onNew = () => setEditing(emptyForm());
    const onRel = () => setShowReliability(true);
    window.addEventListener('pos:new-supplier', onNew);
    window.addEventListener('pos:supplier-reliability', onRel);
    return () => {
      window.removeEventListener('pos:new-supplier', onNew);
      window.removeEventListener('pos:supplier-reliability', onRel);
    };
  }, []);

  const itemsBySupplier = useMemo(() => {
    const map = new Map<number, typeof items>();
    for (const it of items) {
      const arr = map.get(it.preferredSupplierId) ?? [];
      arr.push(it);
      map.set(it.preferredSupplierId, arr);
    }
    return map;
  }, [items]);

  const allCategories = useMemo(
    () =>
      Array.from(
        new Set<string>([
          ...ITEM_CATEGORIES,
          ...items.map((i) => i.category),
          ...suppliers.flatMap((s) => s.categories),
        ]),
      ).sort((a, b) => a.localeCompare(b)) as ItemCategory[],
    [items, suppliers],
  );

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter === 'active' && !s.active) return false;
      if (statusFilter === 'inactive' && s.active) return false;
      if (categoryFilter !== 'All' && !s.categories.includes(categoryFilter)) return false;
      if (!q) return true;
      return [s.name, s.contactPerson, s.phone, s.email, ...s.categories].some((v) =>
        (v || '').toLowerCase().includes(q),
      );
    });
  }, [suppliers, search, statusFilter, categoryFilter]);

  /** Cluster same-named supplier records into a single combined row. */
  const clusteredRows = useMemo(() => {
    const groups = new Map<string, { rep: Supplier; ids: number[] }>();
    for (const s of filteredSuppliers) {
      const key = s.name.trim().toLowerCase();
      const g = groups.get(key);
      if (g) g.ids.push(s.id);
      else groups.set(key, { rep: s, ids: [s.id] });
    }
    return Array.from(groups.values()).map(({ rep, ids }) => {
      const linked = ids.flatMap((id) => itemsBySupplier.get(id) ?? []);
      const balance = ids.reduce<SupplierBalance>(
        (acc, id) => {
          const b = computeSupplierBalance(suppliers, expenses, payments, id);
          return {
            fromReceiving: acc.fromReceiving + b.fromReceiving,
            billedExpenses: acc.billedExpenses + b.billedExpenses,
            outstandingExpenses: acc.outstandingExpenses + b.outstandingExpenses,
            paid: acc.paid + b.paid,
            billed: acc.billed + b.billed,
            outstanding: acc.outstanding + b.outstanding,
            returnCredit: +((acc.returnCredit ?? 0) + (b.returnCredit ?? 0)).toFixed(2),
          };
        },
        { fromReceiving: 0, billedExpenses: 0, outstandingExpenses: 0, paid: 0, billed: 0, outstanding: 0, returnCredit: 0 },
      );
      const itemsValue = linked.reduce((sum, it) => sum + it.currentStock * it.unitCost, 0);
      const idSet = new Set(ids);
      const openPOs = purchaseOrders.filter((p) => idSet.has(p.supplierId) && isOpenPO(p)).length;
      return { rep, ids, linked, balance, itemsValue: +itemsValue.toFixed(2), openPOs };
    });
  }, [filteredSuppliers, itemsBySupplier, suppliers, expenses, payments, purchaseOrders]);

  const stats = useMemo(() => {
    const active = clusteredRows.filter((r) => r.rep.active).length;
    const linkedItems = clusteredRows.reduce((s, r) => s + r.linked.length, 0);
    const openPOs = clusteredRows.reduce((s, r) => s + r.openPOs, 0);
    const outstanding = clusteredRows.reduce((s, r) => s + r.balance.outstanding, 0);
    return {
      total: clusteredRows.length,
      active,
      linkedItems,
      openPOs,
      outstanding: +outstanding.toFixed(2),
    };
  }, [clusteredRows]);

  useEffect(
    () =>
      registerExportProvider('suppliers', () => ({
        filename: 'suppliers',
        headers: ['Supplier', 'Contact', 'Categories', 'Items', 'Items Value', 'Paid', 'Due', 'Status'],
        rows: clusteredRows.map(({ rep: s, linked, balance, itemsValue }) => [
          s.name,
          s.contactPerson || '',
          s.categories.join('; '),
          linked.length,
          itemsValue,
          +balance.paid.toFixed(2),
          +balance.outstanding.toFixed(2),
          s.active ? 'Active' : 'Inactive',
        ]),
      })),
    [clusteredRows],
  );

  const handleDelete = (s: Supplier) => {
    const linked = itemsBySupplier.get(s.id)?.length ?? 0;
    if (linked > 0) {
      push(`Can't delete — ${linked} inventory item${linked === 1 ? '' : 's'} still sourced from ${s.name}`, 'error');
      return;
    }
    deleteSupplier(s.id);
    push(`${s.name} removed`, 'success');
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* KPI Summary */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Suppliers"
          value={String(stats.total)}
          delta=""
          positive
          hint={`${stats.active} active`}
          icon={Truck}
        />
        <StatCard
          label="Linked Items"
          value={String(stats.linkedItems)}
          delta=""
          positive
          hint="Sourced from shown suppliers"
          icon={Boxes}
        />
        <StatCard
          label="Open POs"
          value={String(stats.openPOs)}
          delta=""
          positive
          hint="Awaiting receipt"
          icon={ClipboardList}
        />
        <StatCard
          label="Total Outstanding"
          value={money(stats.outstanding)}
          delta=""
          positive={stats.outstanding === 0}
          hint="Payable to suppliers"
          icon={Wallet}
        />
      </div>

      {/* Search & Filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier, contact, phone or category..."
            aria-label="Search suppliers"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* Status filter */}
        <SubtabFilters>
<Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by status"
              className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {STATUS_OPTIONS.find((o) => o.key === statusFilter)?.label ?? 'All Statuses'}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="start"
            side="bottom"
            sideOffset={4}
          >
            {STATUS_OPTIONS.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => {
                  setStatusFilter(o.key);
                  setStatusOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  statusFilter === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {o.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<Popover open={categoryOpen} onOpenChange={setCategoryOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by category"
              className="relative w-auto min-w-[10.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {categoryFilter === 'All' ? 'All Categories' : categoryFilter}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] max-h-64 w-auto min-w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="end"
            side="bottom"
            sideOffset={4}
          >
            <button
              type="button"
              onClick={() => {
                setCategoryFilter('All');
                setCategoryOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                categoryFilter === 'All' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              All Categories
            </button>
            {allCategories.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setCategoryFilter(c);
                  setCategoryOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  categoryFilter === c ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {c}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        {/* Category filter */}
        
      </div>

      {/* Suppliers Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${clusteredRows.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: SUPPLIER_TABLE_MIN_W }}
          >
            <SupplierColGroup />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Supplier</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Categories</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Items</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Items Value</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Paid</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Due</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {clusteredRows.length === 0 ? (
                <tr>
                  <td colSpan={SUPPLIER_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={suppliers.length === 0 ? 'No suppliers yet' : 'No suppliers match your filters'} />
                  </td>
                </tr>
              ) : (
                clusteredRows.map(({ rep: s, ids, linked, balance, itemsValue }) => (
                  <tr key={s.id} className="text-center transition-colors hover:bg-gray-50">
                    <td className="px-3 py-2.5 text-left align-middle">
                      <p className="truncate font-semibold text-gray-900" title={s.name}>
                        {s.name}
                      </p>
                      <p className="truncate text-[11px] leading-tight text-gray-400">
                        {s.contactPerson || s.phone || '—'}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      {s.categories.length > 0 ? (
                        <div className="flex flex-wrap items-center justify-center gap-1">
                          {s.categories.slice(0, 2).map((c) => (
                            <span
                              key={c}
                              className="inline-flex items-center rounded-sm bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700"
                            >
                              {c}
                            </span>
                          ))}
                          {s.categories.length > 2 && (
                            <span className="inline-flex items-center rounded-sm bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">
                              +{s.categories.length - 2}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums text-gray-900">
                      {linked.length}
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums whitespace-nowrap text-gray-900">
                      {money(itemsValue)}
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums whitespace-nowrap text-emerald-700">
                      {money(balance.paid)}
                    </td>
                    <td
                      className={`px-3 py-2.5 align-middle tabular-nums whitespace-nowrap font-medium ${
                        (balance.returnCredit ?? 0) > 0
                          ? 'text-emerald-700'
                          : balance.outstanding > 0
                            ? 'text-red-600'
                            : 'text-gray-500'
                      }`}
                    >
                      {(balance.returnCredit ?? 0) > 0
                        ? `Cr ${money(balance.returnCredit ?? 0)}`
                        : money(balance.outstanding)}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`inline-flex w-[84px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${
                          s.active ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        {s.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 align-middle">
                      <div className="flex items-center justify-center gap-1">
                        {(balance.outstanding > 0 || (balance.returnCredit ?? 0) > 0) && (
                          <button
                            type="button"
                            onClick={() =>
                              setPayingFor({
                                rep: s,
                                ids,
                                outstanding: balance.outstanding,
                                returnCredit: balance.returnCredit ?? 0,
                              })
                            }
                            title={
                              (balance.returnCredit ?? 0) > 0
                                ? `Record refund from ${s.name}`
                                : `Pay receipts for ${s.name}`
                            }
                            aria-label={`Pay receipts for ${s.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-700 transition-colors hover:bg-emerald-50 hover:text-emerald-800"
                          >
                            <Wallet className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setViewing({ rep: s, ids })}
                          title={`Orders placed with ${s.name}`}
                          aria-label={`Orders placed with ${s.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100 hover:text-black"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setReceiptFor({
                              name: s.name,
                              ids,
                              billed: balance.billed,
                              paid: balance.paid,
                              outstanding: balance.outstanding,
                              returnCredit: balance.returnCredit ?? 0,
                            })
                          }
                          title={`Joint receipt for ${s.name}`}
                          aria-label={`Joint receipt for ${s.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100 hover:text-black"
                        >
                          <ReceiptIcon className="h-4 w-4" />
                        </button>
                        <ReturnActionButton
                          scope={{ kind: 'supplier', id: s.id, ids }}
                          label={`Return goods to ${s.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100 hover:text-black"
                        />
                        <button
                          type="button"
                          onClick={() => setEditing({ ...s })}
                          title={`Edit ${s.name}`}
                          aria-label={`Edit ${s.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-900 transition-colors hover:bg-gray-100"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(s)}
                          title={`Delete ${s.name}`}
                          aria-label={`Delete ${s.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-900 transition-colors hover:bg-red-50"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Supplier Modal */}
      {editing && (
        <SupplierFormModal
          initial={editing}
          allCategories={allCategories}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            push(msg, 'success');
            setEditing(null);
          }}
        />
      )}

      {/* Orders History Modal */}
      {viewing && (
        <SupplierOrdersModal
          supplier={viewing.rep}
          ids={viewing.ids}
          purchaseOrders={purchaseOrders}
          receipts={receipts}
          onClose={() => setViewing(null)}
        />
      )}

      {/* Pay Supplier / Settle Receipts Modal */}
      {payingFor && (
        <SupplierPayModal
          supplier={payingFor.rep}
          ids={payingFor.ids}
          outstanding={payingFor.outstanding}
          returnCredit={payingFor.returnCredit}
          receipts={receipts}
          payments={payments}
          returns={returns}
          purchaseOrders={purchaseOrders}
          onClose={() => setPayingFor(null)}
          onPaid={(msg) => {
            push(msg, 'success');
            setPayingFor(null);
          }}
        />
      )}

      {/* Printable Joint Receipt Modal */}
      {receiptFor && (
        <SupplierReceiptModal
          supplierName={receiptFor.name}
          ids={receiptFor.ids}
          billed={receiptFor.billed}
          paid={receiptFor.paid}
          outstanding={receiptFor.outstanding}
          returnCredit={receiptFor.returnCredit}
          onClose={() => setReceiptFor(null)}
        />
      )}

      {/* Supplier Reliability Modal */}
      {showReliability && (
        <Modal
          open
          onClose={() => setShowReliability(false)}
          title="Supplier Reliability & Delivery Performance"
          subtitle="Computed from PO fulfillment rates, GRN delivery dates, damaged lines, and unit-cost movement"
          maxWidth="max-w-4xl"
          footer={
            <Button variant="secondary" onClick={() => setShowReliability(false)}>
              Close
            </Button>
          }
        >
          <SupplierIntelPanel />
        </Modal>
      )}
    </div>
  );
}

/* ----------------------------- Form Modal --------------------------------- */

function SupplierFormModal({
  initial,
  allCategories,
  onClose,
  onSaved,
}: {
  initial: FormState;
  allCategories: ItemCategory[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [form, setForm] = useState<FormState>(initial);
  const [termsOpen, setTermsOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = () => {
    setError('');
    if (!form.name.trim()) {
      setError('Supplier name is required.');
      return;
    }
    saveSupplier({
      ...form,
      name: form.name.trim(),
      contactPerson: form.contactPerson.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      address: form.address.trim(),
    });
    onSaved(form.id ? `${form.name.trim()} updated` : `${form.name.trim()} added`);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={form.id ? 'Edit Supplier' : 'New Supplier'}
      subtitle="Shared across Procurement, Receiving, and Payments"
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit}>{form.id ? 'Save Changes' : 'Add Supplier'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FieldLabel>Supplier Name *</FieldLabel>
            <Input
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Fresh Valley Farms"
            />
          </div>

          <div>
            <FieldLabel>Contact Person</FieldLabel>
            <Input
              value={form.contactPerson}
              onChange={(e) => setForm((f) => ({ ...f, contactPerson: e.target.value }))}
              placeholder="e.g. Imran Sheikh"
            />
          </div>

          <div>
            <FieldLabel>Phone</FieldLabel>
            <Input
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              placeholder="e.g. +92 300 1234567"
            />
          </div>

          <div>
            <FieldLabel>Email</FieldLabel>
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              placeholder="sales@example.pk"
            />
          </div>

          <div>
            <FieldLabel>Address</FieldLabel>
            <Input
              value={form.address}
              onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
              placeholder="City, area"
            />
          </div>

          <div>
            <FieldLabel>Payment Terms</FieldLabel>
            <Popover open={termsOpen} onOpenChange={setTermsOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span>{form.paymentTerms}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[160] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {PAYMENT_TERMS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setForm((f) => ({ ...f, paymentTerms: t }));
                      setTermsOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      form.paymentTerms === t ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          <div>
            <FieldLabel>Lead Time (Days)</FieldLabel>
            <Input
              type="number"
              min={0}
              value={form.leadTime}
              onChange={(e) => setForm((f) => ({ ...f, leadTime: Math.max(0, Number(e.target.value)) }))}
            />
          </div>

          <div>
            <FieldLabel>Credit Limit (Rs)</FieldLabel>
            <Input
              type="number"
              min={0}
              value={form.creditLimit}
              onChange={(e) => setForm((f) => ({ ...f, creditLimit: Math.max(0, Number(e.target.value)) }))}
            />
          </div>

          <div>
            <FieldLabel>Status</FieldLabel>
            <Popover open={statusOpen} onOpenChange={setStatusOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span>{form.active ? 'Active' : 'Inactive'}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[160] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {[
                  { val: true, label: 'Active' },
                  { val: false, label: 'Inactive' },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => {
                      setForm((f) => ({ ...f, active: opt.val }));
                      setStatusOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      form.active === opt.val ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>
        </div>

        <div>
          <FieldLabel>Supplies Categories</FieldLabel>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {allCategories.map((c) => {
              const on = form.categories.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      categories: on ? f.categories.filter((x) => x !== c) : [...f.categories, c],
                    }))
                  }
                  className={`flex h-9 items-center justify-center rounded-lg border px-2 text-center text-[12px] font-medium transition-colors ${
                    on
                      ? 'border-black bg-black text-white'
                      : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <p role="alert" className="text-[12px] text-red-600">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/* ----------------------------- Orders Modal ------------------------------- */

function SupplierOrdersModal({
  supplier,
  ids,
  purchaseOrders,
  receipts,
  onClose,
}: {
  supplier: Supplier;
  ids: number[];
  purchaseOrders: PurchaseOrder[];
  receipts: ReceivingLog[];
  onClose: () => void;
}) {
  const [rangeDays, setRangeDays] = useState(0);
  const [rangeOpen, setRangeOpen] = useState(false);

  const data = useMemo(
    () => buildSupplierOrderData(purchaseOrders, receipts, ids, rangeDays),
    [purchaseOrders, receipts, ids, rangeDays],
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={`Orders — ${supplier.name}`}
      subtitle="Aggregated items and purchase orders · view only"
      maxWidth="max-w-3xl"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="w-52">
          <FieldLabel>Ordered In</FieldLabel>
          <Popover open={rangeOpen} onOpenChange={setRangeOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
              >
                <span>{RANGE_OPTIONS.find((o) => o.days === rangeDays)?.label ?? 'All time'}</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[160] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="start"
              side="bottom"
              sideOffset={4}
            >
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.days}
                  type="button"
                  onClick={() => {
                    setRangeDays(opt.days);
                    setRangeOpen(false);
                  }}
                  className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                    rangeDays === opt.days ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        </div>

        {data.rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-200 py-10 text-center text-[12px] text-gray-400">
            {rangeDays === 0
              ? 'No purchase orders have been raised for this supplier yet.'
              : 'No purchase orders from this supplier in the selected period.'}
          </div>
        ) : (
          <>
            <div className="inv-no-scrollbar max-h-64 overflow-y-auto rounded-lg border border-gray-200">
              <table data-erp-table="true" className="w-full border-collapse text-[12px]">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-white/90">
                    <th className="px-3 py-2.5 text-left font-normal">Item</th>
                    <th className="px-3 py-2.5 text-center font-normal">Ordered</th>
                    <th className="px-3 py-2.5 text-center font-normal">Delivered</th>
                    <th className="px-3 py-2.5 text-center font-normal">Accepted</th>
                    <th className="px-3 py-2.5 text-right font-normal">Avg Cost</th>
                    <th className="px-3 py-2.5 text-right font-normal">Total Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {data.rows.map((r, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 font-medium text-gray-900">{r.itemName}</td>
                      <td className="px-3 py-2 text-center tabular-nums text-gray-700">{r.qtyOrdered}</td>
                      <td className="px-3 py-2 text-center tabular-nums text-gray-500">{r.qtyDelivered}</td>
                      <td className="px-3 py-2 text-center tabular-nums text-emerald-700">{r.qtyAccepted}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-700">{money(r.unitCost)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium text-gray-900">{money(r.total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-gray-200 bg-gray-50 font-semibold text-gray-900">
                    <td className="px-3 py-2.5" colSpan={5}>
                      Total Ordered Value
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{money(data.grandTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="space-y-2">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                Purchase Orders ({data.pos.length})
              </p>
              <div className="inv-no-scrollbar max-h-44 space-y-1.5 overflow-y-auto">
                {data.pos.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border border-gray-200 px-3.5 py-2 text-[12px]"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900">{p.poNumber}</p>
                      <p className="text-[11px] text-gray-400">
                        {p.createdAt} · {p.items.length} item{p.items.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="inline-flex w-[112px] items-center justify-center rounded-sm bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700">
                        {p.status}
                      </span>
                      <span className="font-semibold tabular-nums text-gray-900">{money(p.totalCost)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/* ----------------------------- Receipt Modal ------------------------------ */

function SupplierReceiptModal({
  supplierName,
  ids,
  billed,
  paid,
  outstanding,
  returnCredit = 0,
  onClose,
}: {
  supplierName: string;
  ids: number[];
  billed: number;
  paid: number;
  outstanding: number;
  returnCredit?: number;
  onClose: () => void;
}) {
  const payments = useSupplierPayments();
  const brand = useBrand();
  const purchaseOrders = usePurchaseOrders();
  const receipts = useReceipts();
  const returns = useSupplierReturns();
  const printRef = useRef<HTMLDivElement>(null);
  const sym = getCurrency().symbol;

  const idSet = useMemo(() => new Set(ids), [ids]);
  const supplierOrders = useMemo(
    () => purchaseOrders.filter((p) => idSet.has(p.supplierId) && p.status !== 'Cancelled'),
    [purchaseOrders, idSet],
  );
  const supplierReceipts = useMemo(
    () => receipts.filter((r) => idSet.has(r.supplierId)),
    [receipts, idSet],
  );
  const supplierReturns = useMemo(
    () => returns.filter((rt) => idSet.has(rt.supplierId)),
    [returns, idSet],
  );
  const orderCount =
    supplierOrders.length + supplierReceipts.filter((r) => r.poId === null).length;

  // Canonical line items from ALL received GRNs (PO-linked + Direct Receive),
  // honoring damaged exclusion identically to receiveGoods & Procurement.
  const lineItems = useMemo(() => {
    const byName = new Map<
      string,
      { name: string; qtyReceived: number; unitCost: number; total: number }
    >();
    for (const r of supplierReceipts) {
      for (const it of r.items) {
        if (r.excludeDamagedFromPayable && it.condition === 'Damaged') continue;
        const accepted = receiptLineAccepted(it);
        if (accepted <= 0) continue;
        const key = it.itemName;
        const prev = byName.get(key) ?? {
          name: it.itemName,
          qtyReceived: 0,
          unitCost: it.unitCost,
          total: 0,
        };
        prev.qtyReceived += accepted;
        prev.total += accepted * it.unitCost;
        prev.unitCost = prev.qtyReceived > 0 ? prev.total / prev.qtyReceived : it.unitCost;
        byName.set(key, prev);
      }
    }
    return Array.from(byName.values())
      .map((r) => ({ ...r, total: +r.total.toFixed(2) }))
      .sort((a, b) => b.total - a.total);
  }, [supplierReceipts]);

  const itemsSubtotal = +lineItems.reduce((s, it) => s + it.total, 0).toFixed(2);
  const returnsTotal = +supplierReturns.reduce((s, rt) => s + rt.creditAmount, 0).toFixed(2);

  const installments = useMemo(
    () =>
      payments
        .filter((p) => idSet.has(p.supplierId))
        .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.id - b.id)),
    [payments, idSet],
  );

  const total = +Math.max(0, billed).toFixed(2);
  const balance = +Math.max(0, outstanding).toFixed(2);
  const netGoods = +Math.max(0, itemsSubtotal - returnsTotal).toFixed(2);
  const otherCharges = +(total - netGoods).toFixed(2);
  const statusLabel =
    returnCredit > 0
      ? 'Refund Due'
      : balance <= 0 && total > 0
        ? 'Settled'
        : paid > 0
          ? 'Partial'
          : 'Unpaid';

  let running = total;
  const schedule = installments.map((p) => {
    running = +Math.max(0, running - p.amount).toFixed(2);
    return { ...p, balanceAfter: running };
  });
  const lastId = schedule[schedule.length - 1]?.id ?? null;

  const today = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const fmtDMY = (iso: string) => {
    const ms = Date.parse(`${iso.slice(0, 10)}T00:00:00`);
    if (Number.isNaN(ms)) return iso;
    return new Date(ms).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const handlePrint = () => {
    if (printRef.current) {
      void printScreenNode(
        printRef.current,
        `Joint Receipt — ${supplierName}`,
        undefined,
        undefined,
        'Poppins, sans-serif',
      );
    } else {
      window.print();
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Joint Receipt"
      subtitle={supplierName}
      panelClassName="!w-[360px] !max-w-[94vw] !h-auto !max-h-[92vh] overflow-y-auto"
      hideCloseButton
      headerAction={
        <button
          type="button"
          onClick={handlePrint}
          aria-label="Print Receipt"
          title="Print Receipt"
          className="flex items-center gap-1.5 rounded-[4px] bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/20"
        >
          <Printer className="h-4 w-4" />
          <span>Print</span>
        </button>
      }
    >
      <div className="flex flex-col gap-3">
        <div
          ref={printRef}
          className="rounded-[4px] border border-gray-200 bg-white py-1"
        >
          <div className="mx-auto w-full max-w-[300px] bg-white py-2 text-black">
            {/* Store Branding — mirrors Procurement / Cashier ReceiptSlip */}
            <div className="mx-2 mt-1 border-b-2 border-black px-2 pb-2 text-center">
              <div className="mb-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/bro%20food-lpfl4fSz3d69nbbkHys7noMoXxbSvE.png"
                  alt="Logo"
                  width={40}
                  height={40}
                  className="mx-auto"
                />
              </div>
              <h2 className="text-[10px] font-bold">{brand.name.toUpperCase()}</h2>
              <p className="text-[10px] text-black">&quot;{brand.tagline}&quot;</p>
            </div>

            {/* Meta */}
            <div className="mx-2 mb-0.5 mt-1 border-b-2 border-black p-2">
              <div className="space-y-1 text-[11px] font-semibold">
                <div className="flex justify-between">
                  <span>Orders</span>
                  <span className="font-semibold tabular-nums">{orderCount}</span>
                </div>
                <div className="flex justify-between">
                  <span>Date</span>
                  <span className="font-semibold tabular-nums">{today}</span>
                </div>
                <div className="flex justify-between">
                  <span>Status</span>
                  <span className="font-semibold tabular-nums">{statusLabel}</span>
                </div>
              </div>
            </div>

            {/* Statement Banner */}
            <div className="mx-2 mb-0.5 border-b-2 border-black">
              <div className="p-1 text-center">
                <p className="mb-0 text-[11px] font-semibold text-black">SUPPLIER STATEMENT</p>
                <p className="truncate text-[11px] font-bold">{supplierName}</p>
              </div>
            </div>

            {/* Supplier & Payer Info */}
            <div className="mx-2 space-y-1 border-b-2 border-black p-2">
              <div className="flex justify-between gap-2 text-[11px] font-semibold text-black">
                <span>Supplier: {supplierName}</span>
              </div>
              <div className="flex justify-between gap-2 text-[11px] font-semibold text-black">
                <span>Paid By: {brand.name}</span>
              </div>
            </div>

            {/* 4-column Item Header */}
            <div className="mx-2 border-b-2 border-black p-2">
              <div
                className="grid gap-1 text-[11px] font-semibold text-black"
                style={{ gridTemplateColumns: '2fr 0.65fr 0.75fr 0.8fr' }}
              >
                <span>ITEM</span>
                <span className="text-center">QTY</span>
                <span className="text-center">RATE</span>
                <span className="text-right">TOTAL</span>
              </div>
            </div>

            {/* Item Rows */}
            <div className="mx-2 border-b-2 border-black">
              {lineItems.length === 0 ? (
                <p className="px-2 py-2 text-center text-[10px] font-semibold text-gray-500">
                  No items on record
                </p>
              ) : (
                <div className="divide-y divide-gray-200 px-2 py-1">
                  {lineItems.map((it) => (
                    <div key={it.name} className="py-1">
                      <div
                        className="grid gap-1 text-[11px] font-semibold tabular-nums"
                        style={{ gridTemplateColumns: '2fr 0.65fr 0.75fr 0.8fr' }}
                      >
                        <span className="truncate font-semibold">{it.name}</span>
                        <span className="text-center font-semibold">
                          {(+it.qtyReceived.toFixed(2)).toLocaleString()}
                        </span>
                        <span className="text-center font-semibold">
                          {sym}
                          {Math.round(it.unitCost)}
                        </span>
                        <span className="text-right font-semibold">
                          {sym}
                          {Math.round(it.total)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Totals Breakdown */}
            <div className="mx-2 space-y-0.5 px-2 py-1">
              <div className="flex justify-between text-[11px] font-semibold tabular-nums">
                <span>Goods Received</span>
                <span>{money(itemsSubtotal)}</span>
              </div>
              {returnsTotal > 0 && (
                <div className="flex justify-between text-[11px] font-semibold tabular-nums">
                  <span>Returns Credit</span>
                  <span>-{money(returnsTotal)}</span>
                </div>
              )}
              {Math.abs(otherCharges) >= 0.01 && (
                <div className="flex justify-between text-[11px] font-semibold tabular-nums">
                  <span>{otherCharges > 0 ? 'Other Charges' : 'Adjustment'}</span>
                  <span>{money(otherCharges)}</span>
                </div>
              )}
              <div className="flex justify-between text-[11px] font-semibold tabular-nums">
                <span>Net Billed</span>
                <span>{money(total)}</span>
              </div>
              <div className="flex justify-between text-[11px] font-semibold tabular-nums">
                <span>Total Paid</span>
                <span>{money(paid)}</span>
              </div>
            </div>

            {/* Balance Due */}
            <div className="mx-2 border-b-2 border-t-2 border-black p-2">
              <div className="flex justify-between text-[11px] font-bold tabular-nums">
                <span>{returnCredit > 0 ? 'Refund Due' : 'Balance Due'}</span>
                <span>
                  {returnCredit > 0
                    ? money(returnCredit)
                    : balance <= 0
                      ? `${sym} 0 (SETTLED)`
                      : money(balance)}
                </span>
              </div>
            </div>

            {/* Payments */}
            {schedule.length > 0 && (
              <div className="mx-2 border-b-2 border-black px-2 py-1.5">
                <p className="mb-1 text-[10px] font-bold uppercase text-black">
                  Payments ({schedule.length})
                </p>
                <div className="space-y-1">
                  {schedule.map((p, i) => (
                    <div
                      key={p.id}
                      className={`flex justify-between gap-2 text-[10px] tabular-nums ${
                        lastId === p.id ? 'font-bold' : 'font-semibold'
                      }`}
                    >
                      <span className="truncate">
                        #{i + 1} · {fmtDMY(p.date)}
                        {p.reference ? ` (${p.reference})` : ''}
                      </span>
                      <span className="shrink-0">{money(p.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Footer */}
            <div className="flex flex-col justify-center space-y-1 px-2 pt-2 text-center text-[10px]">
              <p className="font-semibold">Thank you for choosing {brand.name}!</p>
              <p className="text-[10px] text-gray-600">
                Powered by <span className="font-semibold text-black">dev2desk</span>
              </p>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ----------------------------- Pay Receipts Modal ------------------------- */

const PAY_METHODS: PaymentMethod[] = ['Cash', 'Bank Transfer', 'Cheque', 'Card'];

function SupplierPayModal({
  supplier,
  ids,
  outstanding,
  returnCredit,
  receipts,
  payments,
  returns,
  purchaseOrders,
  onClose,
  onPaid,
}: {
  supplier: Supplier;
  ids: number[];
  outstanding: number;
  returnCredit: number;
  receipts: ReceivingLog[];
  payments: ReturnType<typeof useSupplierPayments>;
  returns: SupplierReturn[];
  purchaseOrders: PurchaseOrder[];
  onClose: () => void;
  onPaid: (message: string) => void;
}) {
  const isRefund = returnCredit > 0 && outstanding <= 0.005;

  // Build every unpaid GRN across all clustered supplier account IDs using the
  // exact same computeReceiptSettlements() engine used by Receiving & Payments.
  const openReceipts = useMemo(() => {
    const poById = new Map(purchaseOrders.map((p) => [p.id, p]));
    const rows: {
      receipt: ReceivingLog;
      poNumber: string;
      billed: number;
      paid: number;
      balance: number;
    }[] = [];
    for (const sid of ids) {
      const settlements = computeReceiptSettlements(receipts, payments, sid, returns);
      const mine = receipts
        .filter((r) => r.supplierId === sid)
        .sort((a, b) => (a.dateReceived < b.dateReceived ? -1 : a.dateReceived > b.dateReceived ? 1 : a.id - b.id));
      for (const r of mine) {
        const s = settlements.get(r.id);
        if (!s || s.balance <= 0.005) continue;
        const po = r.poId != null ? poById.get(r.poId) : undefined;
        rows.push({
          receipt: r,
          poNumber: po?.poNumber ?? 'Direct Receive',
          billed: s.billed,
          paid: s.paid,
          balance: s.balance,
        });
      }
    }
    return rows;
  }, [ids, receipts, payments, returns, purchaseOrders]);

  const [selectedIds, setSelectedIds] = useState<number[]>(() =>
    openReceipts.map((r) => r.receipt.id),
  );
  const selectedTotal = useMemo(
    () =>
      +openReceipts
        .filter((r) => selectedIds.includes(r.receipt.id))
        .reduce((s, r) => s + r.balance, 0)
        .toFixed(2),
    [openReceipts, selectedIds],
  );

  const [amount, setAmount] = useState<string>(() =>
    isRefund
      ? String(returnCredit)
      : String(selectedTotal > 0 ? selectedTotal : outstanding),
  );
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [methodOpen, setMethodOpen] = useState(false);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  const toggleReceipt = (id: number) => {
    setSelectedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      const nextSum = +openReceipts
        .filter((r) => next.includes(r.receipt.id))
        .reduce((s, r) => s + r.balance, 0)
        .toFixed(2);
      setAmount(nextSum > 0 ? String(nextSum) : '');
      return next;
    });
  };

  const handleSubmit = () => {
    setError('');
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError('Enter a valid amount greater than zero.');
      return;
    }

    if (isRefund) {
      if (parsed > returnCredit + 0.01) {
        setError(`Refund cannot exceed credit due (${money(returnCredit)}).`);
        return;
      }
      recordSupplierPayment({
        supplierId: supplier.id,
        amount: -parsed,
        method,
        date,
        reference: reference.trim() || 'Supplier Refund',
        notes: notes.trim() || `Refund received from ${supplier.name}`,
        linkedReceiptIds: [],
      });
      onPaid(`Recorded ${money(parsed)} refund from ${supplier.name}`);
      return;
    }

    const chosen = openReceipts.filter((r) => selectedIds.includes(r.receipt.id));
    if (chosen.length === 0) {
      // No receipts selected — apply as general supplier payment against outstanding.
      if (parsed > outstanding + 0.01) {
        setError(`Payment cannot exceed outstanding balance (${money(outstanding)}).`);
        return;
      }
      recordSupplierPayment({
        supplierId: supplier.id,
        amount: parsed,
        method,
        date,
        reference: reference.trim() || 'Supplier Payment',
        notes: notes.trim() || `Payment to ${supplier.name}`,
        linkedReceiptIds: [],
      });
      onPaid(`Recorded ${money(parsed)} payment to ${supplier.name}`);
      return;
    }

    // Allocate across selected receipts oldest-first, grouping by receipt.supplierId
    // so every chosen GRN immediately settles in Procurement, Receiving, and Payments.
    let remaining = parsed;
    const bySupplier = new Map<number, { amount: number; receiptIds: number[]; singleLine?: { poId: number; itemId: number } }>();
    for (const row of chosen) {
      if (remaining <= 0.005) break;
      const take = +Math.min(remaining, row.balance).toFixed(2);
      if (take <= 0) continue;
      remaining = +(remaining - take).toFixed(2);
      const sid = row.receipt.supplierId;
      const entry = bySupplier.get(sid) ?? { amount: 0, receiptIds: [] };
      entry.amount = +(entry.amount + take).toFixed(2);
      entry.receiptIds.push(row.receipt.id);
      if (
        chosen.length === 1 &&
        row.receipt.poId != null &&
        row.receipt.items.length === 1
      ) {
        entry.singleLine = { poId: row.receipt.poId, itemId: row.receipt.items[0].itemId };
      }
      bySupplier.set(sid, entry);
    }

    // If user paid slightly more than selected receipts (within total outstanding), put remainder on primary supplier.
    if (remaining > 0.005) {
      const entry = bySupplier.get(supplier.id) ?? { amount: 0, receiptIds: [] };
      entry.amount = +(entry.amount + remaining).toFixed(2);
      bySupplier.set(supplier.id, entry);
    }

    const refLabel =
      reference.trim() ||
      (chosen.length === 1
        ? `Settlement — ${chosen[0].receipt.receiptNumber}`
        : `Settlement — ${chosen.length} receipts`);
    const noteLabel =
      notes.trim() ||
      `Paid from Suppliers (${chosen.map((c) => c.receipt.receiptNumber).join(', ')})`;

    for (const [sid, entry] of bySupplier.entries()) {
      recordSupplierPayment({
        supplierId: sid,
        amount: entry.amount,
        method,
        date,
        reference: refLabel,
        notes: noteLabel,
        linkedReceiptIds: entry.receiptIds,
        poId: entry.singleLine?.poId ?? null,
        itemId: entry.singleLine?.itemId ?? null,
      });
    }

    onPaid(
      `Paid ${money(parsed)} to ${supplier.name} — synced to Procurement & Receiving`,
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isRefund ? `Record Refund — ${supplier.name}` : `Pay Supplier — ${supplier.name}`}
      subtitle={
        isRefund
          ? 'Reconciles supplier return credit across Suppliers and Procurement'
          : 'Select receipts to settle — paid receipts update immediately in Procurement & Receiving'
      }
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit}>
            {isRefund ? 'Record Refund' : 'Record Payment'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Open Receipts Checklist */}
        {!isRefund && openReceipts.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <FieldLabel>Unpaid Receipts ({openReceipts.length})</FieldLabel>
              <button
                type="button"
                onClick={() => {
                  const all = selectedIds.length === openReceipts.length;
                  const next = all ? [] : openReceipts.map((r) => r.receipt.id);
                  setSelectedIds(next);
                  const sum = +openReceipts
                    .filter((r) => next.includes(r.receipt.id))
                    .reduce((s, r) => s + r.balance, 0)
                    .toFixed(2);
                  setAmount(sum > 0 ? String(sum) : '');
                }}
                className="text-[11px] font-medium text-gray-600 hover:text-black"
              >
                {selectedIds.length === openReceipts.length ? 'Clear all' : 'Select all'}
              </button>
            </div>
            <div className="inv-no-scrollbar max-h-48 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 bg-white">
              {openReceipts.map((row) => {
                const checked = selectedIds.includes(row.receipt.id);
                return (
                  <label
                    key={row.receipt.id}
                    className={`flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-[12px] transition-colors ${
                      checked ? 'bg-gray-50' : 'hover:bg-gray-50/60'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleReceipt(row.receipt.id)}
                        className="h-4 w-4 shrink-0 accent-black"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-gray-900">
                          {row.receipt.receiptNumber}{' '}
                          <span className="font-normal text-gray-400">· {row.poNumber}</span>
                        </p>
                        <p className="truncate text-[11px] text-gray-500">
                          {row.receipt.dateReceived} · {row.receipt.items.map((i) => i.itemName).join(', ')}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="font-semibold text-gray-900">{money(row.balance)}</p>
                      {row.paid > 0 && (
                        <p className="text-[10px] text-emerald-700">Paid {money(row.paid)}</p>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Payment Details */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <FieldLabel>{isRefund ? 'Refund Amount (Rs)' : 'Amount (Rs)'}</FieldLabel>
            <Input
              type="number"
              min={0}
              step="any"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </div>

          <div>
            <FieldLabel>Method</FieldLabel>
            <Popover open={methodOpen} onOpenChange={setMethodOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span>{method}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[160] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {PAY_METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setMethod(m);
                      setMethodOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      method === m ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          <div>
            <FieldLabel>Date</FieldLabel>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel>Reference</FieldLabel>
            <Input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. Slip #, Bank Ref, Cheque #"
            />
          </div>
          <div>
            <FieldLabel>Notes</FieldLabel>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional payment note"
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-[12px] text-red-600">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

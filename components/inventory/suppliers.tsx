'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { registerExportProvider } from '@/lib/csv-export';
import { LiveEmptyState } from '@/components/operations/live-orders';
import {
  Plus,
  Truck,
  Wallet,
  Boxes,
  ClipboardList,
  Search,
  ChevronDown,
  Eye,
} from 'lucide-react';
import { ReceiptIcon } from '@/components/inventory/receipt-icon';
import { useBrand } from '@/lib/brand-store';
import {
  useSuppliers,
  useInventoryItems,
  usePurchaseOrders,
  useExpenses,
  useSupplierPayments,
  saveSupplier,
  deleteSupplier,
  computeSupplierBalance,
  ITEM_CATEGORIES,
  type Supplier,
  type ItemCategory,
  type SupplierBalance,
  type PurchaseOrder,
} from '@/lib/inventory-store';
import {
  Button,
  Card,
  Select,
  Input,
  Modal,
  Badge,
  FieldLabel,
  money,
  useToast,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import { ReturnActionButton } from '@/components/inventory/return-to-supplier-shared';

/* -------------------------------------------------------------------------- */
/* The Suppliers tab is a store-backed supplier DIRECTORY. It is linked to the */
/* shared inventory store the same way every other tab is: it reads suppliers, */
/* items, POs, expenses and payments straight from `lib/inventory-store.ts`.    */
/*                                                                              */
/* The concrete Supplier ⇄ Inventory relationship is `InventoryItem            */
/* .preferredSupplierId === supplier.id` — so each supplier row shows the       */
/* inventory items sourced from it, plus the joint Paid / Outstanding balance   */
/* across all of that supplier's POs and expenses. Placing purchase orders      */
/* lives on the Procurement tab, not here.                                      */
/* -------------------------------------------------------------------------- */

const PAYMENT_TERMS = ['Prepaid', 'Net 7', 'Net 15', 'Net 30', 'Net 45', 'Net 60'];

/* Shared column widths so the fixed header and the scrollable body stay aligned.
   Using table-fixed with an identical colgroup keeps the two tables in lockstep,
   matching the Stock Levels screen. */
const SUPPLIER_COL_WIDTHS = [210, 150, 80, 120, 110, 110, 100, 120];

const RANGE_OPTIONS = [
  { label: 'All time', days: 0 },
  { label: 'Last 7 days', days: 7 },
  { label: 'Last 30 days', days: 30 },
  { label: 'Last 90 days', days: 90 },
  { label: 'Last year', days: 365 },
];
const SUPPLIER_TABLE_MIN_WIDTH = SUPPLIER_COL_WIDTHS.reduce((a, b) => a + b, 0);
function SupplierColGroup() {
  return (
    <colgroup>
      {SUPPLIER_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

/* Shared, purely-derived order summary for a (clustered) supplier: every item
   ever ordered from it aggregated across POs, plus the PO list. Used by both the
   read-only Eye popup and the Purchase Orders / Items toggle view. */
function buildSupplierOrderData(
  purchaseOrders: PurchaseOrder[],
  ids: number[],
  rangeDays: number,
) {
  const idSet = new Set(ids);
  // Lower bound (inclusive) as a YYYY-MM-DD string; empty = no lower bound.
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
  const byItem = new Map<
    number,
    { itemName: string; qtyOrdered: number; qtyReceived: number; qtyDelivered: number; qtyAccepted: number; unitCost: number; total: number }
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
      // Weighted-average unit cost across this supplier's orders of the item.
      row.unitCost = row.qtyOrdered > 0 ? row.total / row.qtyOrdered : it.unitCost;
      byItem.set(it.itemId, row);
    }
  }
  const rows = Array.from(byItem.values()).sort((a, b) => b.total - a.total);
  const grandTotal = rows.reduce((s, r) => s + r.total, 0);
  return { pos, rows, grandTotal };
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

export default function Suppliers() {
  const suppliers = useSuppliers();
  const items = useInventoryItems();
  const purchaseOrders = usePurchaseOrders();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const { push } = useToast();

  const [editing, setEditing] = useState<FormState | null>(null);
  // Read-only "ordered items" popup for a (clustered) supplier.
  const [viewing, setViewing] = useState<{ rep: Supplier; ids: number[] } | null>(null);
  // Joint receipt slip for a (clustered) supplier — settles the whole deal.
  const [receiptFor, setReceiptFor] = useState<
    { name: string; ids: number[]; billed: number; paid: number; outstanding: number } | null
  >(null);
  // Time window for the orders popup (days back; 0 = all time).
  const [viewRange, setViewRange] = useState(0);
  const [rangeDropdownOpen, setRangeDropdownOpen] = useState(false);

  const [activeDropdownOpen, setActiveDropdownOpen] = useState(false);
  const [query, setQuery] = useState('');

  // Status filter — detached custom dropdown, matching the Stock Levels toolbar.
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [statusDropdownOpen, setStatusDropdownOpen] = useState(false);
  const statusDropdownRef = useRef<HTMLDivElement>(null);

  // Category filter — detached custom dropdown across every supplier category.
  const [categoryFilter, setCategoryFilter] = useState<'All' | ItemCategory>('All');
  const [categoryDropdownOpen, setCategoryDropdownOpen] = useState(false);
  const categoryDropdownRef = useRef<HTMLDivElement>(null);

  // Header "New Supplier" button (admin panel + inventory page) dispatches this.
  useEffect(() => {
    const open = () => setEditing(emptyForm());
    window.addEventListener('pos:new-supplier', open);
    return () => window.removeEventListener('pos:new-supplier', open);
  }, []);

  // Close the status dropdown when clicking outside of it.
  useEffect(() => {
    if (!statusDropdownOpen) return;
    function onClick(e: MouseEvent) {
      if (statusDropdownRef.current && !statusDropdownRef.current.contains(e.target as Node)) {
        setStatusDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [statusDropdownOpen]);

  // Close the category dropdown when clicking outside of it.
  useEffect(() => {
    if (!categoryDropdownOpen) return;
    function onClick(e: MouseEvent) {
      if (categoryDropdownRef.current && !categoryDropdownRef.current.contains(e.target as Node)) {
        setCategoryDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [categoryDropdownOpen]);

  /* Supplier ⇄ inventory link: items whose preferred source is this supplier. */
  const itemsBySupplier = useMemo(() => {
    const map = new Map<number, typeof items>();
    for (const it of items) {
      const arr = map.get(it.preferredSupplierId) ?? [];
      arr.push(it);
      map.set(it.preferredSupplierId, arr);
    }
    return map;
  }, [items]);

  /* Every category the supplier UI should offer: the built-in list plus any
     custom categories created in the Add Item form (stored on items) and any
     already assigned to a supplier. Keeps the filter + picker in sync with
     Stock Levels so new categories show up here immediately. */
  const allCategories = useMemo(
    () =>
      Array.from(
        new Set<string>([
          ...ITEM_CATEGORIES,
          ...items.map((i) => i.category),
          ...suppliers.flatMap((s) => s.categories),
        ]),
      ) as ItemCategory[],
    [items, suppliers],
  );

  // A PO is "open" only when it is out with the supplier AND still has goods
  // outstanding — matching the Receiving queue's definition. This excludes
  // Drafts, fully received / over-received orders, and Partially Received POs
  // whose remaining quantity was cancelled (rule 17), so the count agrees with
  // what actually shows up to receive against.
  const isOpenPO = (p: PurchaseOrder) =>
    ['Sent', 'Acknowledged', 'Partially Received'].includes(p.status) &&
    p.items.some((it) => it.qtyOrdered - it.qtyReceived - (it.qtyCancelled ?? 0) > 0);

  const openPOCount = (supplierId: number) =>
    purchaseOrders.filter((p) => p.supplierId === supplierId && isOpenPO(p)).length;

  const balanceOf = (supplierId: number) =>
    computeSupplierBalance(suppliers, expenses, payments, supplierId).outstanding;

  const totalOutstanding = useMemo(
    () => suppliers.reduce((s, sup) => s + balanceOf(sup.id), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [suppliers, expenses, payments],
  );
  const linkedItemCount = items.filter((i) =>
    suppliers.some((s) => s.id === i.preferredSupplierId),
  ).length;
  const activeCount = suppliers.filter((s) => s.active).length;

  const filteredSuppliers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter === 'active' && !s.active) return false;
      if (statusFilter === 'inactive' && s.active) return false;
      if (categoryFilter !== 'All' && !s.categories.includes(categoryFilter)) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.contactPerson.toLowerCase().includes(q) ||
        s.categories.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [suppliers, query, statusFilter, categoryFilter]);

  /* Cluster suppliers sourced from the same person — batches purchased under the
     same supplier name collapse into a single row whose Paid / Outstanding are
     the combined totals across every linked account. */
  const clusteredSuppliers = useMemo(() => {
    const groups = new Map<string, { rep: Supplier; ids: number[] }>();
    for (const s of filteredSuppliers) {
      const key = s.name.trim().toLowerCase();
      const g = groups.get(key);
      if (g) g.ids.push(s.id);
      else groups.set(key, { rep: s, ids: [s.id] });
    }
    return Array.from(groups.values());
  }, [filteredSuppliers]);

  /* The banner's Export writes the same clustered rows the table shows. The Paid /
     Due figures the row computes inline are rebuilt here through the SAME
     computeSupplierBalance() helper — no second copy of the payable maths. */
  useEffect(
    () =>
      registerExportProvider('suppliers', () => ({
        filename: 'suppliers',
        headers: ['Supplier', 'Contact', 'Categories', 'Items', 'Items Value', 'Paid', 'Due', 'Status'],
        rows: clusteredSuppliers.map(({ rep: s, ids }) => {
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
              };
            },
            { fromReceiving: 0, billedExpenses: 0, outstandingExpenses: 0, paid: 0, billed: 0, outstanding: 0 },
          );
          const itemsValue = linked.reduce((sum, it) => sum + it.currentStock * it.unitCost, 0);
          return [
            s.name,
            s.contactPerson || '',
            s.categories.join('; '),
            linked.length,
            +itemsValue.toFixed(2),
            +balance.paid.toFixed(2),
            +balance.outstanding.toFixed(2),
            s.active ? 'Active' : 'Inactive',
          ];
        }),
      })),
    [clusteredSuppliers, itemsBySupplier, suppliers, expenses, payments],
  );

  /* Read-only order summary for the supplier open in the View popup: every item
     ever ordered from it, aggregated across all POs (qty ordered / received and
     spend), plus the PO list. Purely derived — nothing here is editable. */
  const viewData = useMemo(() => {
    if (!viewing) return null;
    return buildSupplierOrderData(purchaseOrders, viewing.ids, viewRange);
  }, [viewing, purchaseOrders, viewRange]);

  const submitForm = () => {
    if (!editing) return;
    if (!editing.name.trim()) {
      push('Supplier name is required', 'error');
      return;
    }
    saveSupplier({
      ...editing,
      name: editing.name.trim(),
      contactPerson: editing.contactPerson.trim(),
      email: editing.email.trim(),
      phone: editing.phone.trim(),
      address: editing.address.trim(),
    });
    push(editing.id ? 'Supplier updated' : 'Supplier added', 'success');
    setEditing(null);
  };

  const removeSupplier = (s: Supplier) => {
    const linked = itemsBySupplier.get(s.id)?.length ?? 0;
    if (linked > 0) {
      push(`Can't delete — ${linked} inventory item${linked === 1 ? '' : 's'} still sourced from ${s.name}`, 'error');
      return;
    }
    deleteSupplier(s.id);
    push('Supplier removed', 'success');
  };

  return (
    <div className="flex h-full flex-col gap-5">
      {/* Summary */}
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Suppliers" value={String(suppliers.length)} delta="" positive hint={`${activeCount} active`} icon={Truck} />
        <StatCard label="Linked Items" value={String(linkedItemCount)} delta="" positive hint="Sourced from a supplier" icon={Boxes} />
        <StatCard label="Open POs" value={String(purchaseOrders.filter(isOpenPO).length)} delta="" positive hint="Awaiting receipt" icon={ClipboardList} />
        <StatCard label="Total Outstanding" value={money(totalOutstanding)} delta="" positive={totalOutstanding === 0} hint="Payable to suppliers" icon={Wallet} />
      </div>

      {/* Toolbar — unified card matching the Stock Levels screen: flexing search
          on the left, the primary action on the right. */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, contact or category..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* Status filter — detached custom dropdown, matching Stock Levels */}
        <div className="relative" ref={statusDropdownRef}>
          <button
            type="button"
            onClick={() => setStatusDropdownOpen((o) => !o)}
            className="w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
          >
            {statusFilter === 'all' ? 'All Statuses' : statusFilter === 'active' ? 'Active' : 'Inactive'}
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          </button>
          {statusDropdownOpen && (
            <div className="scrollbar-hide absolute top-full left-0 right-0 z-50 mt-1 max-h-60 min-w-[9rem] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              {([
                { key: 'all', label: 'All Statuses' },
                { key: 'active', label: 'Active' },
                { key: 'inactive', label: 'Inactive' },
              ] as const).map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(o.key);
                    setStatusDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    statusFilter === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Category filter — detached custom dropdown across supplier categories */}
        <div className="relative" ref={categoryDropdownRef}>
          <button
            type="button"
            onClick={() => setCategoryDropdownOpen((o) => !o)}
            className="w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
          >
            {categoryFilter === 'All' ? 'All Categories' : categoryFilter}
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          </button>
          {categoryDropdownOpen && (
            <div className="absolute top-full left-0 right-0 z-50 mt-1 min-w-[9rem] rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('All');
                  setCategoryDropdownOpen(false);
                }}
                className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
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
                    setCategoryDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    categoryFilter === c ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Directory */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/*
          The black column header stays mounted when the directory is empty, the
          same way Stock Levels does it: the header row renders and the message
          sits below the table, instead of replacing the whole table.
        */}
          <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden">
            {/* Fixed header — the vertical scrollbar below affects only the supplier rows */}
            <table className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: SUPPLIER_TABLE_MIN_WIDTH }}>
              <SupplierColGroup />
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  {['Supplier', 'Categories', 'Items', 'Items Value', 'Paid', 'Due', 'Status', 'Actions'].map((h, idx) => (
                    <th key={`${h}-${idx}`} className={`text-[12px] whitespace-nowrap px-3 py-3 font-normal ${h === 'Supplier' ? 'text-left pl-16' : 'text-center'}`}>
                      <div className={`flex items-center ${h === 'Supplier' ? 'justify-start' : 'justify-center'}`}>{h}</div>
                    </th>
                  ))}
                </tr>
              </thead>
            </table>
            {/* Scrollable body — vertical scrollbar starts here, below the header */}
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={{ minWidth: SUPPLIER_TABLE_MIN_WIDTH }}>
              <table className={`w-full table-fixed border-collapse text-[12px]${clusteredSuppliers.length === 0 ? ' h-full' : ''}`} style={{ minWidth: SUPPLIER_TABLE_MIN_WIDTH }}>
                <SupplierColGroup />
                <tbody>
                  {clusteredSuppliers.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-3 py-0 align-middle">
                        <LiveEmptyState
                          filtered={suppliers.length > 0}
                          title="No suppliers yet"
                          filteredTitle="No suppliers match your search"
                          body="Suppliers created with New Supplier appear here."
                          filteredBody={<>No suppliers match the current search.<br />Try clearing the filters.</>}
                          glyph={<img src="/icons/supplier-handover.png" alt="" aria-hidden="true" className="w-8 h-8" />}
                        />
                      </td>
                    </tr>
                  )}
                  {clusteredSuppliers.map(({ rep: s, ids }) => {
                  const linked = ids.flatMap((id) => itemsBySupplier.get(id) ?? []);
                  // Combine every linked account into one payable balance.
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
                      };
                    },
                    {
                      fromReceiving: 0,
                      billedExpenses: 0,
                      outstandingExpenses: 0,
                      paid: 0,
                      billed: 0,
                      outstanding: 0,
                    },
                  );
                  const outstanding = balance.outstanding;
                  // Stock-Levels link: combined on-hand value (currentStock ×
                  // unitCost) of every item sourced from this supplier.
                  const itemsValue = linked.reduce((s, it) => s + it.currentStock * it.unitCost, 0);
                  return (
                    <tr key={s.id} className="group border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50">
                      <td className="text-[12px] font-normal px-3 py-3">
                        <div className="flex items-center gap-3 pl-3">
                          <div className="min-w-0">
                            <div className="block truncate font-normal text-gray-900">{s.name}</div>
                            <div className="truncate text-[12px] text-gray-400">{s.contactPerson || '—'}</div>
                          </div>
                        </div>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3">
                      <div className="flex flex-col items-center gap-1">
                        {s.categories.length ? (
                          s.categories.map((c) => (
                            <Badge key={c} className="w-full justify-center bg-gray-100 text-gray-600 text-[12px]">{c}</Badge>
                          ))
                        ) : (
                          <span className="text-gray-400">—</span>
                          )}
                        </div>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center">
                        <span className="inline-flex items-center gap-1.5 font-normal text-gray-700">
                          {linked.length}
                        </span>
                      </td>
                      <td className="text-[12px] font-normal whitespace-nowrap px-3 py-3 text-center tabular-nums text-gray-900">
                        {money(itemsValue)}
                      </td>
                      <td className="text-[12px] font-normal whitespace-nowrap px-3 py-3 text-center tabular-nums text-emerald-600">
                        {money(balance.paid)}
                      </td>
                      <td className={`text-[12px] font-normal whitespace-nowrap px-3 py-3 text-center tabular-nums ${outstanding > 0 ? 'text-red-600' : 'text-gray-500'}`}>
                        {money(outstanding)}
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center">
                        <Badge className={`w-28 justify-center !px-1 !py-1 text-[12px] ${s.active ? 'bg-emerald-600 text-white' : 'bg-gray-500 text-white'}`}>
                          {s.active ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3">
                        <div className="flex items-center justify-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100 [&>*]:shrink-0">
                          <button onClick={() => setViewing({ rep: s, ids })} aria-label={`Orders placed with ${s.name}`} title="Orders" className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"><Eye className="h-[15px] w-[15px]" /></button>
                          <button onClick={() => setReceiptFor({ name: s.name, ids, billed: balance.billed, paid: balance.paid, outstanding })} aria-label={`Joint receipt for ${s.name}`} title="Joint receipt" className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"><ReceiptIcon className="h-[15px] w-[15px]" /></button>
                          {/* §18 Return to supplier — only shows when this
                              supplier still has unused (available) batch stock
                              from a GRN; consumed stock is excluded automatically. */}
                          <ReturnActionButton
                            scope={{ kind: 'supplier', id: s.id, ids }}
                  label={`Return goods to ${s.name}`}
                  className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
                          />
                          <button onClick={() => setEditing({ ...s })} aria-label={`Edit ${s.name}`} title="Edit" className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"><img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                          <button onClick={() => removeSupplier(s)} aria-label={`Delete ${s.name}`} title="Delete" className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-red-50"><img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                </tbody>
              </table>
            </div>
          </div>
      </Card>

      {/* Add / edit supplier */}
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? 'Edit Supplier' : 'New Supplier'}
        subtitle="Suppliers are shared across Procurement, Receiving and Payments"
        icon={<Truck className="h-5 w-5" />}
        panelClassName="mt-12"
        bodyClassName="overflow-hidden"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={submitForm}>
              <Plus className="h-4 w-4" />
              {editing?.id ? 'Save Changes' : 'Add Supplier'}
            </Button>
          </>
        }
      >
        {editing && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Supplier name" className="sm:col-span-2">
              <Input value={editing.name} onChange={(e) => setEditing((f) => ({ ...f!, name: e.target.value }))} placeholder="e.g. Fresh Valley Farms" />
            </Field>
            <Field label="Contact person">
              <Input value={editing.contactPerson} onChange={(e) => setEditing((f) => ({ ...f!, contactPerson: e.target.value }))} placeholder="e.g. Imran Sheikh" />
            </Field>
            <Field label="Phone">
              <Input value={editing.phone} onChange={(e) => setEditing((f) => ({ ...f!, phone: e.target.value }))} placeholder="e.g. +92 300 1234567" />
            </Field>
            <Field label="Email">
              <Input value={editing.email} onChange={(e) => setEditing((f) => ({ ...f!, email: e.target.value }))} placeholder="sales@example.pk" />
            </Field>
            <Field label="Address">
              <Input value={editing.address} onChange={(e) => setEditing((f) => ({ ...f!, address: e.target.value }))} placeholder="City, area" />
            </Field>
            <Field label="Payment terms">
              <Select value={editing.paymentTerms} onChange={(e) => setEditing((f) => ({ ...f!, paymentTerms: e.target.value }))}>
                {PAYMENT_TERMS.map((t) => <option key={t}>{t}</option>)}
              </Select>
            </Field>
            <Field label="Lead time (days)">
              <Input type="number" min={0} value={editing.leadTime} onChange={(e) => setEditing((f) => ({ ...f!, leadTime: Math.max(0, Number(e.target.value)) }))} />
            </Field>
            <Field label="Credit limit (Rs)">
              <Input type="number" min={0} value={editing.creditLimit} onChange={(e) => setEditing((f) => ({ ...f!, creditLimit: Math.max(0, Number(e.target.value)) }))} />
            </Field>

            <Field label="Active supplier">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setActiveDropdownOpen((o) => !o)}
                  className="w-full px-3 py-2 pr-9 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20 bg-white text-black text-[13px] font-normal transition-colors cursor-pointer text-left"
                >
                  {editing.active ? 'Active' : 'Inactive'}
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black" />
                </button>
                {activeDropdownOpen && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-300 rounded-[7px] shadow-lg z-50">
                    <button
                      type="button"
                      onClick={() => {
                        setEditing((f) => ({ ...f!, active: true }));
                        setActiveDropdownOpen(false);
                      }}
                      className="w-full px-3 py-2 text-left text-black text-[13px] hover:bg-gray-100"
                    >
                      Active
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing((f) => ({ ...f!, active: false }));
                        setActiveDropdownOpen(false);
                      }}
                      className="w-full px-3 py-2 text-left text-black text-[13px] hover:bg-gray-100"
                    >
                      Inactive
                    </button>
                  </div>
                )}
              </div>
            </Field>

            <Field label="Supplies categories" className="sm:col-span-2">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {allCategories.map((c) => {
                  const on = editing.categories.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() =>
                        setEditing((f) => ({
                          ...f!,
                          categories: on ? f!.categories.filter((x) => x !== c) : [...f!.categories, c as ItemCategory],
                        }))
                      }
                      className={`flex h-10 items-center justify-center rounded-lg border text-center text-[13px] font-normal transition-colors ${
                        on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
            </Field>
          </div>
        )}
      </Modal>

      {/* Read-only ordered-items summary */}
      <Modal
        open={!!viewing}
        onClose={() => setViewing(null)}
        title={viewing ? `Orders — ${viewing.rep.name}` : 'Orders'}
        subtitle="Everything ordered from this supplier · view only"
        icon={<Eye className="h-5 w-5" />}
        footer={<Button variant="secondary" onClick={() => setViewing(null)}>Close</Button>}
      >
        {viewing && viewData && (
          <div className="flex h-full min-h-0 flex-col gap-4">
            {/* Time window filter — cashier-style dropdown */}
            <div className="space-y-1.5">
              <label className="block text-[13px] font-normal uppercase text-gray-600">Ordered in</label>
              <div className="relative w-56">
                <button
                  onClick={() => setRangeDropdownOpen(!rangeDropdownOpen)}
                  className="w-full cursor-pointer rounded-lg border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-[13px] font-normal text-black shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-black/20"
                >
                  {RANGE_OPTIONS.find((o) => o.days === viewRange)?.label ?? 'All time'}
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black" />
                </button>
                {rangeDropdownOpen && (
                  <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-y-auto rounded-[7px] border border-gray-300 bg-white shadow-lg" style={{ maxHeight: '360px' }}>
                    {RANGE_OPTIONS.map((opt) => (
                      <button
                        key={opt.days}
                        onClick={() => {
                          setViewRange(opt.days);
                          setRangeDropdownOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-[13px] ${
                          viewRange === opt.days
                            ? 'bg-gray-100 font-normal text-black'
                            : 'text-black hover:bg-gray-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {viewData.rows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-gray-200 py-10 text-center text-[13px] text-gray-400">
                {viewRange === 0
                  ? 'No purchase orders have been raised for this supplier yet.'
                  : 'No purchase orders from this supplier in the selected period.'}
              </div>
            ) : (
              <>
                {/* Aggregated per-item order totals */}
                <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-xl border border-gray-200">
                  <table className="w-full border-collapse text-[12px]">
                    <thead>
                      <tr className="sticky top-0 z-10 border-b border-gray-200 bg-gray-50 text-left text-[12px] font-normal text-gray-500 shadow-[inset_0_-1px_0_0_rgb(229,231,235)]">
                        <th className="text-[12px] font-normal px-4 py-2.5">Item</th>
                        <th className="text-[12px] font-normal px-4 py-2.5 text-center">Ordered</th>
                        <th className="text-[12px] font-normal px-4 py-2.5 text-center">Delivered</th>
                        <th className="text-[12px] font-normal px-4 py-2.5 text-center" title="Accepted into stock (net of returns) — the basis for your dues">Accepted</th>
                        <th className="text-[12px] font-normal px-4 py-2.5 text-right">Avg Unit Cost</th>
                        <th className="text-[12px] font-normal px-4 py-2.5 text-right">Total Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewData.rows.map((r, i) => (
                        <tr key={i} className="border-b border-gray-100 last:border-0">
                          <td className="text-[12px] font-normal px-4 py-2.5 text-gray-900">{r.itemName}</td>
                          <td className="text-[12px] font-normal px-4 py-2.5 text-center tabular-nums text-gray-700">{r.qtyOrdered}</td>
                          <td className="text-[12px] font-normal px-4 py-2.5 text-center tabular-nums text-gray-500">{r.qtyDelivered}</td>
                          <td className="text-[12px] font-normal px-4 py-2.5 text-center tabular-nums text-emerald-600">{r.qtyAccepted}</td>
                          <td className="text-[12px] font-normal whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-gray-700">{money(r.unitCost)}</td>
                          <td className="text-[12px] font-normal whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-gray-900">{money(r.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="sticky bottom-0 z-10 border-t border-gray-200 bg-gray-50 shadow-[inset_0_1px_0_0_rgb(229,231,235)]">
                        <td className="text-[12px] font-normal px-4 py-2.5 text-gray-900" colSpan={4}>Total ordered value</td>
                        <td className="text-[12px] font-normal whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-gray-900">{money(viewData.grandTotal)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Individual purchase orders */}
                <div>
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    Purchase orders ({viewData.pos.length})
                  </div>
                  <div className="flex flex-col gap-2">
                    {viewData.pos.map((p) => (
                      <div key={p.id} className="flex items-center justify-between rounded-lg border border-gray-200 px-4 py-2.5 text-sm">
                        <div className="min-w-0">
                          <div className="font-semibold text-gray-900">{p.poNumber}</div>
                          <div className="text-[11px] text-gray-400">{p.createdAt} · {p.items.length} item{p.items.length === 1 ? '' : 's'}</div>
                        </div>
                        <div className="flex items-center gap-3">
                          <Badge className="w-28 justify-center !px-1 !py-1 text-[12px] bg-gray-100 text-gray-600">{p.status}</Badge>
                          <span className="font-semibold tabular-nums text-gray-900">{money(p.totalCost)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* Joint supplier receipt slip */}
      {receiptFor && (
        <SupplierReceiptModal
          supplierName={receiptFor.name}
          ids={receiptFor.ids}
          billed={receiptFor.billed}
          paid={receiptFor.paid}
          outstanding={receiptFor.outstanding}
          onClose={() => setReceiptFor(null)}
        />
      )}

    </div>
  );
}

/* ------------------------------- small bits ------------------------------- */

/**
 * Joint supplier RECEIPT — mirrors the procurement receipt slip, but settles the
 * WHOLE supplier deal on one slip: every item ordered from this supplier rolled
 * up by name (combined quantity + cost), the joint total across all orders, the
 * payment installments recorded against it with their running balance, and the
 * remaining due — all in the exact same printed slip look.
 */
function SupplierReceiptModal({
  supplierName,
  ids,
  billed,
  paid,
  outstanding,
  onClose,
}: {
  supplierName: string;
  ids: number[];
  billed: number;
  paid: number;
  outstanding: number;
  onClose: () => void;
}) {
  const payments = useSupplierPayments();
  const brand = useBrand();
  const purchaseOrders = usePurchaseOrders();

  const idSet = useMemo(() => new Set(ids), [ids]);
  const supplierOrders = useMemo(
    () => purchaseOrders.filter((p) => idSet.has(p.supplierId) && p.status !== 'Cancelled'),
    [purchaseOrders, idSet],
  );
  const orderCount = supplierOrders.length;

  // Roll every line across all of this supplier's orders up by item name. AP is
  // billed for goods RECEIVED (qtyReceived × unitCost) — the same basis that
  // feeds stock batches and the supplier payable — NOT the ordered quantity, so
  // the item subtotal here reconciles to Total Billed instead of drifting when
  // received ≠ ordered.
  const lineItems = useMemo(() => {
    const byName = new Map<
      string,
      { name: string; qtyOrdered: number; qtyReceived: number; unitCost: number; total: number }
    >();
    for (const po of supplierOrders) {
      for (const it of po.items) {
        const key = it.itemName;
        const prev =
          byName.get(key) ?? { name: it.itemName, qtyOrdered: 0, qtyReceived: 0, unitCost: it.unitCost, total: 0 };
        prev.qtyOrdered += it.qtyOrdered;
        prev.qtyReceived += it.qtyReceived;
        prev.total += it.qtyReceived * it.unitCost;
        prev.unitCost = prev.qtyReceived > 0 ? prev.total / prev.qtyReceived : it.unitCost;
        byName.set(key, prev);
      }
    }
    return Array.from(byName.values())
      .map((r) => ({ ...r, total: +r.total.toFixed(2) }))
      .sort((a, b) => b.total - a.total);
  }, [supplierOrders]);
  const itemsSubtotal = +lineItems.reduce((s, it) => s + it.total, 0).toFixed(2);

  // Every payment recorded against this supplier, oldest first — these become
  // the receipt's installment lines.
  const installments = useMemo(
    () =>
      payments
        .filter((p) => idSet.has(p.supplierId))
        .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.id - b.id)),
    [payments, idSet],
  );

  const total = +Math.max(0, billed).toFixed(2);
  const balance = +Math.max(0, outstanding).toFixed(2);
  // Anything billed beyond received goods (e.g. linked expenses) — shown as a
  // reconciling line so goods + other charges always equals Total Billed.
  const otherCharges = +(total - itemsSubtotal).toFixed(2);

  // Carry the running balance down so each installment shows what it left owing.
  let running = total;
  const schedule = installments.map((p) => {
    running = +Math.max(0, running - p.amount).toFixed(2);
    return { ...p, balanceAfter: running };
  });

  const today = new Date().toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="Joint Receipt"
      subtitle={supplierName}
      panelClassName="!absolute !right-4 !top-[calc(6rem+7px)] !bottom-auto !h-[calc(100vh-6rem)] !max-h-[calc(100vh-7.5rem)] !w-[400px] !max-w-[92vw] !overflow-hidden !rounded-2xl"
    >
      <div className="mx-auto w-full max-w-[360px] bg-white text-[11px] leading-relaxed text-black" style={{ fontFamily: '"Poppins", sans-serif' }}>
        <div className="px-4 pb-6 pt-0">
          {/* Brand header — matches the procurement / cashier receipt branding */}
          <div className="mb-3 px-2 pb-2 pt-0 text-center border-b-2 border-black">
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
            <h2 className="font-bold text-[10px]">{brand.name.toUpperCase()}</h2>
            <p className="text-[10px] text-black">{`"${brand.tagline}"`}</p>
          </div>

          {/* Meta */}
          <div className="flex flex-col gap-0.5">
            <div className="flex justify-between gap-3"><span className="uppercase tracking-wide text-black">Supplier</span><span className="min-w-0 truncate text-right font-semibold text-black">{supplierName}</span></div>
            <div className="flex justify-between gap-3"><span className="uppercase tracking-wide text-black">Paid By</span><span className="min-w-0 truncate text-right font-semibold text-black">{brand.name}</span></div>
            <div className="flex justify-between"><span className="uppercase tracking-wide text-black">Orders</span><span className="tabular-nums text-black">{orderCount}</span></div>
            <div className="flex justify-between"><span className="uppercase tracking-wide text-black">Date</span><span className="tabular-nums text-black">{today}</span></div>
          </div>

          <div className="my-2.5 border-t-2 border-black" />

          {/* Itemized breakdown — every item across all this supplier's orders,
              rolled up by name with its combined quantity and cost. */}
          <div className="mb-1 flex items-baseline justify-between">
            <p className="text-[9px] font-semibold uppercase tracking-[0.25em] text-black">Items</p>
            <p className="text-[9px] tabular-nums text-black">{lineItems.length} item{lineItems.length === 1 ? '' : 's'}</p>
          </div>
          {lineItems.length === 0 ? (
            <p className="py-1 text-center text-[10px] text-gray-500">No items on record</p>
          ) : (
            <div className="flex flex-col">
              {lineItems.map((it) => (
                <div key={it.name} className="-mx-1 flex items-start justify-between gap-2 px-1 py-1">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-black">{it.name}</p>
                    <p className="text-[9px] tabular-nums text-gray-600">
                      {(+it.qtyReceived.toFixed(2)).toLocaleString()} recv × {money(+it.unitCost.toFixed(2))}
                      {it.qtyOrdered !== it.qtyReceived ? ` · ${(+it.qtyOrdered.toFixed(2)).toLocaleString()} ordered` : ''}
                    </p>
                  </div>
                  <span className="whitespace-nowrap tabular-nums font-semibold text-black">{money(+it.total.toFixed(2))}</span>
                </div>
              ))}
            </div>
          )}

          <div className="my-2.5 border-t border-dashed border-black" />
          <div className="flex justify-between gap-3">
            <span className="min-w-0 truncate font-semibold text-black">Goods received ({orderCount} order{orderCount === 1 ? '' : 's'})</span>
            <span className="whitespace-nowrap font-semibold tabular-nums text-black">{money(itemsSubtotal)}</span>
          </div>
          {Math.abs(otherCharges) >= 0.01 && (
            <div className="mt-0.5 flex justify-between gap-3">
              <span className="min-w-0 truncate text-black">{otherCharges > 0 ? 'Other charges' : 'Adjustment'}</span>
              <span className="whitespace-nowrap tabular-nums text-black">{money(otherCharges)}</span>
            </div>
          )}

          {/* Installments — every payment recorded against this supplier */}
          {schedule.length === 0 ? null : (
            <>
              <div className="my-2.5 border-t-2 border-black" />
              <div className="mb-1 flex items-baseline justify-between">
                <p className="text-[9px] font-semibold uppercase tracking-[0.25em] text-black">Installments</p>
                <p className="text-[9px] tabular-nums text-black">{schedule.length} paid</p>
              </div>
              <div className="flex flex-col">
                {schedule.map((p, i) => (
                  <div key={p.id} className="-mx-1 px-1 py-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-black">Installment {i + 1}</span>
                      <span className="tabular-nums font-bold text-black">{money(p.amount)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[9px] text-black">
                      <span className="min-w-0 truncate pr-2 tabular-nums">
                        {p.date}{p.reference ? ` · ${p.reference}` : ''}
                      </span>
                      <span className="whitespace-nowrap tabular-nums">Due {money(p.balanceAfter)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="my-2.5 border-t-2 border-black" />

          {/* Totals */}
          <div className="flex flex-col gap-0.5">
            <div className="flex justify-between"><span className="uppercase tracking-wide text-black">Total Billed</span><span className="tabular-nums text-black">{money(total)}</span></div>
            <div className="flex justify-between"><span className="uppercase tracking-wide text-black">Total Paid ({schedule.length} installment{schedule.length === 1 ? '' : 's'})</span><span className="tabular-nums text-black">{money(paid)}</span></div>
          </div>

          {/* Remaining balance — the headline number of the slip */}
          <div className="mt-2.5 flex items-center justify-between border-y-2 border-double border-black py-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-black">Due</span>
            <span className="text-sm font-bold tabular-nums text-black">{money(balance)}</span>
          </div>

          {/* Footer */}
          <div className="px-2 py-0.5 text-[10px] space-y-1 flex flex-col justify-center">
            <p className="font-semibold mt-0.5 text-center text-black">Thank you for choosing {brand.name}!</p>
            <p className="text-gray-600 text-[10px] mt-0.5 text-center">Powered by <span className="text-black font-semibold">dev2desk</span></p>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function Field({ label, className = '', children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <FieldLabel>{label}</FieldLabel>
      {children}
    </div>
  );
}

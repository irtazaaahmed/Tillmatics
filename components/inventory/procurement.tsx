'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { registerExportProvider } from '@/lib/csv-export';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { getCurrency } from '@/lib/pos-store';
import {
  ClipboardList, Search, AlertTriangle, ChevronDown, Trash2, Archive, X, CalendarDays, Lock, PackageX, History, Minus, Plus, Package,
  CheckCircle2, FileText, Printer, ArrowDownLeft, ShieldCheck, DollarSign, Undo2, Receipt, Send,
} from 'lucide-react';
import { ReceiveInboxIcon } from '@/components/inventory/receive-inbox-icon';
import { useBrand } from '@/lib/brand-store';
import { ReceiptIcon } from '@/components/inventory/receipt-icon';
import { WalletIcon } from '@/components/inventory/wallet-icon';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import {
  usePurchaseOrders,
  useSuppliers,
  useInventoryItems,
  useExpenses,
  useSupplierPayments,
  useReceipts,
  useBatches,
  useTransactions,
  useRestockRequests,
  useSupplierReturns,
  createPurchaseOrder,
  receiveGoods,
  recordDeliveryAttempt,
  checkCredit,
  reorderShortfall,
  findShortfallReorder,
  closePOLineShortfall,
  createShortfallPO,
  recordSupplierPayment,
  deleteSupplierPayment,
  fifoNextUnitCost,
  type PurchaseOrder,
  type InventoryItem,
  type RestockRequest,
  type ReceivingLog,
} from '@/lib/inventory-store';
import { actorName } from '@/lib/session-store';
import {
  Badge,
  Button,
  Card,
  FieldLabel,
  IconButton,
  Input,
  Modal,
  Select,
  TabLink,
  Textarea,
  PO_BADGE,
  CATEGORY_BADGE,
  goToInventoryTab,
  money,
  useToast,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';

/**
 * Static printer glyph shown in the Invoice modal header in place of the close
 * (X) button. Intentionally non-interactive — it renders the icon and does
 * nothing on click. The modal still dismisses via Esc or the backdrop.
 */
function PrinterGlyph() {
  return (
    <span
      aria-hidden="true"
      className="flex items-center justify-center rounded-lg p-1.5 text-gray-300"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="currentColor"
        className="h-5 w-5"
      >
        <path d="M7 3h10a1 1 0 0 1 1 1v3H6V4a1 1 0 0 1 1-1z" />
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M5 8a3 3 0 0 0-3 3v5a1 1 0 0 0 1 1h2v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3h2a1 1 0 0 0 1-1v-5a3 3 0 0 0-3-3H5zm2 12v-5h10v5H7zm-1-8.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z"
        />
        <path d="M9 16.5h6M9 18.5h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/** Parse a yyyy-mm-dd string into a local-time Date (no timezone drift). */
function isoToDate(value: string): Date | undefined {
  if (!value) return undefined;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d);
}

/** Format a local Date back to a yyyy-mm-dd string. */
function dateToISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Format a yyyy-mm-dd string as DD-MON-YY (e.g. "2026-08-30" → "30-AUG-26"). */
function fmtDMY(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${d}-${MONTHS[Number(m) - 1]}-${y.slice(2)}`;
}

/** Calendar-backed date field exchanging plain yyyy-mm-dd strings — mirrors the Wastage Start date field. */
function DateField({
  value,
  onChange,
  placeholder = 'Pick a date',
  ariaLabel,
}: {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = isoToDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={`flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-black/10 ${selected ? 'text-gray-900' : 'text-gray-400'}`}
        >
          <span className="tabular-nums">
            {selected ? selected.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : placeholder}
          </span>
          <CalendarDays className="h-4 w-4 shrink-0 text-gray-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="z-[120] w-auto overflow-hidden rounded-3xl border-black bg-black p-0 shadow-2xl" align="end" side="top">
        <Calendar
          mode="single"
          className="rounded-3xl border !border-black !bg-black p-4 pr-[calc(1rem+10px)] pl-[calc(1rem+10px)] text-white [--cell-size:--spacing(7)] [&_.rdp-caption_label]:font-semibold [&_.rdp-caption_label]:text-white [&_.rdp-day_button]:text-white [&_.rdp-day_button:hover]:!bg-white/10 [&_.rdp-weekday]:text-white/40 [&_thead]:hidden [&_.rdp-weekdays]:!hidden [&_.rdp-month]:gap-2 [&_.rdp-month_grid]:-mt-2 [&_button]:text-white [&_[data-selected-single=true]]:!bg-white [&_[data-selected-single=true]]:!text-black [&_[data-today=true]]:!bg-white/10 [&_[data-today=true]]:!text-white"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => {
            onChange(date ? dateToISO(date) : '');
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/* Shared column widths so the fixed header and the scrollable body stay aligned.
   Using table-fixed with an identical colgroup keeps the two tables in lockstep —
   the exact same technique the Stock Levels table uses. Fixed pixel widths + a
   computed table min-width mirror Stock Levels' CSS so both tables size, scroll
   and manage columns identically on screen.
   Columns: Item · PO No · Received · + / − · Total · Paid · Due · Date · Actions */
const PO_COL_WIDTHS = [200, 104, 110, 70, 104, 104, 104, 104, 152];
const PO_TABLE_MIN_WIDTH = PO_COL_WIDTHS.reduce((a, b) => a + b, 0);
function PoColGroup() {
  return (
    <colgroup>
      {PO_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

/**
 * Ordered-vs-received condition of a line once its receipt is closed:
 * `short` = received LESS than ordered (shortfall must be reordered),
 * `over` = received MORE than ordered (over-delivery, flagged for review),
 * `complete` = received exactly what was ordered, `pending` = not received yet.
 */
type DeliveryCondition = 'pending' | 'complete' | 'short' | 'over';

/** One procurement row = one purchase line resolved to its own batch. */
interface PoRow {
  key: string;
  poId: number;
  itemId: number;
  supplierId: number;
  batchNo: string | null;
  poNumber: string;
  itemName: string;
  supplier: string;
  date: string;
  qtyOrdered: number;
  /** Accepted quantity remaining after returns — the ACCEPTED basis (net). */
  qtyReceived: number;
  /** Gross units the supplier physically delivered (accepted + rejected). */
  qtyDelivered: number;
  /** Accepted units into stock, net of returns — always == qtyReceived. */
  qtyAccepted: number;
  /**
   * GROSS accepted quantity across every GRN (never reduced by returns).
   * The original amount you took in — e.g. 25 when you demanded 20 — so the
   * receipt still reads "25" even after goods went back.
   */
  qtyAcceptedGross: number;
  unitCost: number;
  total: number;
  billed: number;
  paid: number;
  balance: number;
  receiptNo: string | null;
  receivedBy: string | null;
  /** Every batch this line landed into — one per GRN received against it. */
  batchNos: string[];
  /** Every GRN (receipt number) logged against this line, oldest first. */
  receiptNos: string[];
  /** How many separate receipts (GRNs) this line has been received across. */
  receiptCount: number;
  /** Units still outstanding on the order (ordered − total received, min 0). */
  pending: number;
  createdAt: string;
  /** How this demand was raised — a brand-new item's opening stock or a restock. */
  kind: 'restock' | 'new';
  delivery: DeliveryCondition;
  /** Units still undelivered (short) or delivered in excess (over). */
  variance: number;
  /** Units returned to the supplier against this line (all resolutions). */
  returnedQty: number;
  /**
   * Money the owner already PAID for goods that have since been returned for
   * credit — i.e. a credit the supplier owes back to us. 0 when the returned
   * goods were never paid for (the return simply lowers the amount due).
   */
  returnCredit: number;
  /** Breakdown of returned units by condition (damaged / expired) — wastage sync. */
  returnedConditions?: { condition: 'Good' | 'Damaged' | 'Expired'; qty: number }[];
  /** True when the accepted goods were ALL sent back (nothing kept). */
  fullyReturned: boolean;
  /** Units the supplier still OWES back as replacements (a return-for-replacement
      that has not been redelivered yet). They arrive as a GRN against this line,
      so they keep the receive-goods window open even when pending == 0. */
  replacementPending: number;
}

export default function Procurement({ range }: { range?: RangeId }) {
  const pos = usePurchaseOrders();
  const suppliers = useSuppliers();
  const items = useInventoryItems();
  const receipts = useReceipts();
  const payments = useSupplierPayments();
  const batches = useBatches();
  const transactions = useTransactions();
  const restockRequests = useRestockRequests();
  const returns = useSupplierReturns();
  const [status, setStatus] = useState('All');
  const [statusOpen, setStatusOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('All');
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [create, setCreate] = useState(false);
  const [receive, setReceive] = useState<{ po: PurchaseOrder; focusItemId?: number } | null>(null);
  // Which row's goods-receipt modal is open, and which view it opens into:
  // 'detail' (management: ordered vs received + payment model) or 'receipt'
  // (the printable cashier-style slip). Each row exposes BOTH actions.
  const [receiptRow, setReceiptRow] = useState<{ row: PoRow; view: 'detail' | 'receipt' } | null>(null);

  // The "New PO" action also lives in the admin panel header. It fires a
  // `pos:new-po` event which we handle here to open the create modal,
  // matching the behaviour of the in-page "New PO" button.
  useEffect(() => {
    const onNew = () => setCreate(true);
    window.addEventListener('pos:new-po', onNew as EventListener);
    return () => window.removeEventListener('pos:new-po', onNew as EventListener);
  }, []);

  const supplierName = (id: number) => suppliers.find((s) => s.id === id)?.name ?? '—';

  const filtered = useMemo(
    () =>
      pos.filter((p) => {
        const matchesStatus = status === 'All' || p.status === status;
        const matchesSupplier = supplierId === 'All' || p.supplierId === Number(supplierId);
        const matchesPeriod = isDayInListWindow(p.createdAt, range);
        const q = query.trim().toLowerCase();
        const matchesQuery =
          !q ||
          p.poNumber.toLowerCase().includes(q) ||
          supplierName(p.supplierId).toLowerCase().includes(q);
        return matchesStatus && matchesSupplier && matchesQuery && matchesPeriod;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pos, status, supplierId, query, suppliers, range],
  );

  // One row per received lot. Each purchase line resolves to its OWN inventory
  // batch — so ordering the same item again produces a new row with a distinct
  // batch number (e.g. MILK-B3, MILK-B4). The link is: PO → receipt (GRN) →
  // the PURCHASE_RECEIPT movement for that item → the batch it created. Money is
  // billed per line (only received qty is payable). Paid per line comes from the
  // payments the OWNER actually recorded: a payment earmarked to a receipt
  // settles THAT receipt's lines; general supplier payments settle the oldest
  // unpaid bills first (FIFO). Balance = Billed − Paid, always auto-calculated.
  const rows = useMemo(() => {
    // ---- Per-line paid allocation (owner-driven, no smeared ratios) --------
    type BillLine = {
      key: string;
      supplierId: number;
      poId: number;
      billed: number;
      createdAt: string;
      receiptId: number | null;
    };
    // Payable value of ONE received line, honoring the receipt's damaged
    // exclusion EXACTLY as the supplier accrual does (a Damaged line on a
    // receipt flagged `excludeDamagedFromPayable` still enters stock but bills
    // nothing). This is the single rule that keeps Procurement's "billed" in
    // lock-step with the supplier's outstanding balance.
    const linePayable = (r: ReceivingLog, l: ReceivingLog['items'][number]) =>
      r.excludeDamagedFromPayable && l.condition === 'Damaged'
        ? 0
        : (l.qtyAccepted ?? l.qtyReceived) * l.unitCost;

    // Damaged-excluded, credit-return-netted billed for one PO line, summed
    // across EVERY GRN logged against it (receipts are additive). Matches the
    // accrual, so Σ billed for a supplier === their receiving payable.
    const billedForPoLine = (poId: number, itemId: number) => {
      let gross = 0;
      for (const r of receipts) {
        if (r.poId !== poId) continue;
        for (const l of r.items) if (l.itemId === itemId) gross += linePayable(r, l);
      }
      const credit = creditReturnedByLine.get(`${poId}-${itemId}`) ?? 0;
      return +Math.max(0, gross - credit).toFixed(2);
    };

    // ---- Supplier returns, rolled up per PO line ---------------------------
    // Two facts per line, keyed `${poId}-${itemId}`:
    //   returnedQtyByLine   — total units sent back (ANY resolution). Used so a
    //                         fully-returned line never falls back to the gross
    //                         receipt quantity and keeps billing for goods that
    //                         are no longer here.
    //   creditReturnedByLine — VALUE of goods returned (qty × cost), ANY
    //                          resolution. The store credits the supplier's
    //                          balance the moment a return is raised — for a
    //                          replacement too — and re-bills only when the
    //                          replacement GRN actually lands. Netting BOTH
    //                          resolutions here keeps the row's Total/Balance
    //                          equal to what the supplier is really owed at
    //                          every instant: no leftover due for quantity
    //                          that has gone back while its replacement is
    //                          still in transit.
    const returnedQtyByLine = new Map<string, number>();
    const creditReturnedByLine = new Map<string, number>();
    for (const ret of returns) {
      if (ret.poId == null) continue;
      for (const l of ret.lines) {
        const key = `${ret.poId}-${l.itemId}`;
        returnedQtyByLine.set(key, +((returnedQtyByLine.get(key) ?? 0) + l.qty).toFixed(3));
        creditReturnedByLine.set(
          key,
          +((creditReturnedByLine.get(key) ?? 0) + l.qty * l.unitCost).toFixed(2),
        );
      }
    }

    // A supplier is "settled" on a line when the goods are paid at (or before)
    // delivery and never carried as a balance: opening-stock loads and Prepaid
    // suppliers. These are excluded from the payment pool so a real payment is
    // never absorbed by an already-settled line — mirroring the Suppliers tab.
    const isSettled = (po: PurchaseOrder) =>
      po.notes === 'Opening stock load' ||
      suppliers.find((s) => s.id === po.supplierId)?.paymentTerms === 'Prepaid';
    const supplierPrepaid = (sid: number) =>
      suppliers.find((s) => s.id === sid)?.paymentTerms === 'Prepaid';

    const billLines: BillLine[] = [];
    for (const po of pos) {
      if (po.status === 'Cancelled' || isSettled(po)) continue;
      const firstReceipt = receipts.find((r) => r.poId === po.id) ?? null;
      for (const it of po.items) {
        const billed = billedForPoLine(po.id, it.itemId);
        if (billed <= 0) continue;
        billLines.push({
          key: `${po.id}-${it.itemId}`,
          supplierId: po.supplierId,
          poId: po.id,
          billed,
          createdAt: po.createdAt,
          receiptId: firstReceipt?.id ?? null,
        });
      }
    }
    // Direct-receive GRNs (no PO) accrue to the supplier exactly like PO
    // receipts, so they belong in the payment pool too — otherwise a general
    // payment against such a supplier would have nowhere to land and the
    // Procurement total would overstate what is owed versus the Suppliers tab.
    for (const r of receipts) {
      if (r.poId !== null || supplierPrepaid(r.supplierId)) continue;
      for (const l of r.items) {
        const billed = +linePayable(r, l).toFixed(2);
        if (billed <= 0) continue;
        billLines.push({
          key: `direct-${r.id}-${l.itemId}`,
          supplierId: r.supplierId,
          poId: -r.id,
          billed,
          createdAt: r.dateReceived,
          receiptId: r.id,
        });
      }
    }
    const linePaid = new Map<string, number>();
    const lineRemaining = new Map(billLines.map((l) => [l.key, l.billed]));
    const settle = (l: BillLine, amt: number) => {
      const rem = lineRemaining.get(l.key) ?? 0;
      const take = Math.min(rem, amt);
      if (take <= 0) return 0;
      lineRemaining.set(l.key, +(rem - take).toFixed(2));
      linePaid.set(l.key, +((linePaid.get(l.key) ?? 0) + take).toFixed(2));
      return take;
    };
    // Oldest bills first, oldest payments first — deterministic FIFO.
    const linesAsc = [...billLines].sort((a, b) =>
      a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? -1 : 1) : a.poId - b.poId,
    );
    const paymentsAsc = [...payments].sort((a, b) =>
      a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.id - b.id,
    );
    for (const p of paymentsAsc) {
      let pool = p.amount;
      // 0) Line-earmarked payment — the exact batch row the owner paid from
      //    is settled first, so their amount lands precisely where they put it.
      if (p.poId != null && p.itemId != null) {
        const exact = linesAsc.find((l) => l.key === `${p.poId}-${p.itemId}`);
        if (exact) pool -= settle(exact, pool);
      }
      // 1) Receipt-earmarked payment — settles the linked receipt's lines next.
      if (pool > 0.005 && p.linkedReceiptIds.length > 0) {
        for (const l of linesAsc) {
          if (pool <= 0.005) break;
          if (l.receiptId != null && p.linkedReceiptIds.includes(l.receiptId)) pool -= settle(l, pool);
        }
      }
      // 2) General remainder — a plain supplier payment with NO line/receipt
      //    earmark (e.g. a prepayment) is deliberately NOT spread across the
      //    supplier's lines. Auto-applying it FIFO used to settle the OLDEST
      //    open line, so a freshly received FIRST batch showed up paid /
      //    half-paid on its own while later batches stayed open. Each line now
      //    stays unpaid until the user records a payment against it in Receipt
      //    Details. (The Suppliers tab still nets every payment off the
      //    supplier's overall balance, so the money is never lost — it simply
      //    isn't forced onto an arbitrary line here.)
      void pool;
    }

    // Every order line ALWAYS shows a batch number — no "Pending" state. Lines
    // whose goods haven't arrived yet get the batch number RESERVED for them:
    // the next B-number in that item's lot sequence (SKU-B{n}), assigned in the
    // order the POs were raised, so it matches the number the lot will actually
    // get in Stock Levels when the goods are received.
    const nextOrdinal = new Map<number, number>();
    const takeOrdinal = (itemId: number) => {
      if (!nextOrdinal.has(itemId)) {
        const nums = batches
          .filter((b) => b.itemId === itemId)
          .map((b) => Number(/-B(\d+)$/.exec(b.batchNo)?.[1] ?? 0));
        nextOrdinal.set(itemId, Math.max(1, ...nums) + 1);
      }
      const n = nextOrdinal.get(itemId)!;
      nextOrdinal.set(itemId, n + 1);
      return n;
    };
    const reserved = new Map<string, string>();
    [...pos]
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id - b.id))
      .forEach((po) => {
        if (po.status === 'Cancelled') return;
        if (receipts.some((r) => r.poId === po.id)) return;
        po.items.forEach((it) => {
          const sku = items.find((i) => i.id === it.itemId)?.sku;
          if (sku) reserved.set(`${po.id}-${it.itemId}`, `${sku}-B${takeOrdinal(it.itemId)}`);
        });
      });

    // Resolve the batch a single GRN line landed into: prefer the batch THIS GRN
    // created (sourceReceiptId — the strongest, collision-proof link: every GRN
    // writes its own batch, and that batch remembers its GRN even across
    // same-day deliveries and replacement-after-return), then the ledger txn,
    // then a same-day lot match, then the item's opening lot.
    const resolveBatchNo = (receipt: ReceivingLog, itemId: number): string | null => {
      const direct = batches.find((b) => b.sourceReceiptId === receipt.id && b.itemId === itemId);
      if (direct?.batchNo) return direct.batchNo;
      const txn = transactions.find(
        (t) => t.type === 'PURCHASE_RECEIPT' && t.referenceId === receipt.receiptNumber && t.itemId === itemId,
      );
      if (txn?.batchId != null) {
        const bn = batches.find((b) => b.id === txn.batchId)?.batchNo;
        if (bn) return bn;
      }
      const candidates = batches.filter((b) => b.itemId === itemId && b.receivedDate === receipt.dateReceived);
      const line = receipt.items.find((r) => r.itemId === itemId);
      const exact = line ? candidates.find((b) => b.qtyReceived === line.qtyReceived) : undefined;
      if ((exact ?? candidates[0])?.batchNo) return (exact ?? candidates[0]).batchNo;
      const sku = items.find((i) => i.id === itemId)?.sku;
      return sku ? `${sku}-B1` : null;
    };

    const out = filtered.flatMap((po) => {
      // EVERY GRN logged against this PO, oldest first. Multiple receipts against
      // the same PO are additive and each keeps its own batch/date — a later
      // receipt is never merged into or replaces an earlier one.
      const poReceipts = receipts
        .filter((r) => r.poId === po.id)
        .sort((a, b) => (a.dateReceived !== b.dateReceived ? (a.dateReceived < b.dateReceived ? -1 : 1) : a.id - b.id));
      // Historical opening-stock loads and prepaid suppliers are settled at (or
      // before) delivery — they are never carried as an owed balance. This is the
      // same treatment the Suppliers tab applies to its "Outstanding" total, so
      // keeping it here holds the Procurement payable in lock-step with Suppliers.
      const poSettled =
        po.notes === 'Opening stock load' ||
        suppliers.find((s) => s.id === po.supplierId)?.paymentTerms === 'Prepaid';
      return po.items.map((it) => {
        // Walk each receipt that touched this item ��� its own batch number, so a
        // line received across GRN-1/2/3 shows all three lots, not just one.
        const lineReceipts = poReceipts.filter((r) => r.items.some((l) => l.itemId === it.itemId));
        // De-dupe — two GRNs can legitimately resolve to the same batch number
        // (e.g. both hitting the same-day fallback); duplicate chips would crash
        // React with "two children with the same key".
        const batchNos = Array.from(new Set(lineReceipts.map((r) => resolveBatchNo(r, it.itemId)).filter((b): b is string => !!b)));
        const receiptNos = lineReceipts.map((r) => r.receiptNumber);
        const lastReceipt = lineReceipts[lineReceipts.length - 1] ?? null;

        // Not received yet (or cancelled before receipt): show the batch number
        // reserved for this order line so the column never reads "Pending".
        if (batchNos.length === 0) {
          const sku = items.find((i) => i.id === it.itemId)?.sku;
          batchNos.push(reserved.get(`${po.id}-${it.itemId}`) ?? (sku ? `${sku}-B1` : po.poNumber));
        }

        // Total received = SUM across every GRN (roll-forward, additive). Falls
        // back to the receipts themselves for seed POs never rolled forward.
        const receiptQty = +lineReceipts
          .reduce((s, r) => s + r.items.filter((l) => l.itemId === it.itemId).reduce((a, l) => a + l.qtyReceived, 0), 0)
          .toFixed(2);
        const lineKey = `${po.id}-${it.itemId}`;
        const returnedQty = returnedQtyByLine.get(lineKey) ?? 0;
        // Net received. `it.qtyReceived` is already rolled back by the store when
        // goods are returned, so it is the source of truth whenever it is set.
        // The gross receipt fallback is ONLY safe when nothing was returned —
        // otherwise a fully-returned line (net 0) would wrongly bill the gross
        // quantity again.
        const qtyReceivedEff = it.qtyReceived > 0 ? it.qtyReceived : returnedQty > 0 ? 0 : receiptQty;
        // Gross ACCEPTED across the GRNs — the UNION of the receipts' accepted
        // figures, never reduced by returns (the store keeps receipts pristine).
        // This is the number a human means by "I accepted 25" even after sending
        // part or all of it back.
        const qtyAcceptedGross = +lineReceipts
          .reduce((s, r) => s + r.items.filter((l) => l.itemId === it.itemId).reduce((a, l) => a + (l.qtyAccepted ?? l.qtyReceived), 0), 0)
          .toFixed(2);
        // Fully-returned: accepted goods were ALL sent back (nothing retained).
        // Drives the "Returned" status badge, the clean "—" variance cell, and a
        // zero Total — nothing is being held, so nothing remains billable/owed.
        const fullyReturned = returnedQty > 0 && qtyReceivedEff <= 0;
        // Replacement-owed pool: units the supplier still owes BACK as replacements
        // (a return-for-replacement that has not been redelivered yet). They arrive
        // as a GRN against this line, so they must keep the receive window open
        // even when `pending` is 0 (kept ≥ ordered).
        const replacementPending = returns.reduce(
          (s, rt) =>
            rt.poId === po.id && rt.resolution === 'Replacement' && rt.status === 'Replacement Pending'
              ? s + rt.lines.filter((rl) => rl.itemId === it.itemId && rl.mode !== 'used').reduce((a, rl) => a + rl.qty, 0)
              : s,
          0,
        );
        // Billed = damaged-excluded, credit-return-netted payable (matches the
        // supplier accrual). NOT simply qty × cost, so a Damaged-and-excluded
        // line bills nothing here just as it does on the Suppliers tab.
        const billed = billedForPoLine(po.id, it.itemId);
        // Paid = what the owner actually recorded against this line (earmarked
        // payments first, then FIFO). Opening-stock loads and prepaid suppliers
        // (poSettled) are treated as paid-in-full. Balance auto-calculates as
        // Billed − Paid.
        const paidRaw = po.status === 'Cancelled'
          ? 0
          : poSettled
            ? billed
            : linePaid.get(lineKey) ?? 0;
        const paid = +Math.min(billed, paidRaw).toFixed(2);
        const balance = +Math.max(0, billed - paid).toFixed(2);
        // Returns handled BOTH ways:
        //   • not yet paid → `billed` already dropped (net received fell), so the
        //     amount due is automatically lower. Nothing more to do.
        //   • already paid → the money paid now sits against goods that went back
        //     for credit. That surplus is a credit the supplier owes us, bounded
        //     by the credit-returned value so a plain overpayment never counts.
        const excessPaid = +Math.max(0, paidRaw - billed).toFixed(2);
        const returnCredit = +Math.min(excessPaid, creditReturnedByLine.get(lineKey) ?? 0).toFixed(2);
        // Wastage sync — how many returned units were damaged / expired (each
        // return line carries a condition tag; only non-good conditions surface).
        const returnedConditions: { condition: 'Good' | 'Damaged' | 'Expired'; qty: number }[] = [];
        for (const rt of returns) {
          if (rt.poId !== po.id) continue;
          for (const rl of rt.lines) {
            if (rl.itemId !== it.itemId || !rl.condition || rl.condition === 'Good') continue;
            const hit = returnedConditions.find((c) => c.condition === rl.condition);
            if (hit) hit.qty += rl.qty;
            else returnedConditions.push({ condition: rl.condition, qty: rl.qty });
          }
        }
        // Ordered-vs-received condition, measured against the CUMULATIVE received
        // quantity.
        let delivery: DeliveryCondition = 'pending';
        let variance = 0;
        if (lineReceipts.length > 0) {
          if (qtyReceivedEff < it.qtyOrdered) {
            delivery = 'short';
            variance = +(it.qtyOrdered - qtyReceivedEff).toFixed(2);
          } else if (qtyReceivedEff > it.qtyOrdered) {
            delivery = 'over';
            variance = +(qtyReceivedEff - it.qtyOrdered).toFixed(2);
          } else {
            delivery = 'complete';
          }
        }
        // Units still outstanding on the order after all receipts so far.
        const pending = fullyReturned && replacementPending <= 0
          ? 0
          : +Math.max(0, it.qtyOrdered - qtyReceivedEff).toFixed(2);
        return {
          key: `${po.id}-${it.itemId}`,
          poId: po.id,
          itemId: it.itemId,
          supplierId: po.supplierId,
          batchNo: batchNos[0],
          batchNos,
          receiptNos,
          receiptCount: lineReceipts.length,
          pending,
          poNumber: po.poNumber,
          itemName: it.itemName,
          supplier: supplierName(po.supplierId),
          // Date shown per row: the day the LATEST GRN was received, or the PO
          // creation date while the order is still pending delivery.
          date: lastReceipt?.dateReceived ?? po.createdAt,
          qtyOrdered: it.qtyOrdered,
          qtyReceived: qtyReceivedEff,
          qtyDelivered: it.qtyDelivered ?? receiptQty,
          qtyAccepted: it.qtyAccepted ?? qtyReceivedEff,
          qtyAcceptedGross,
          unitCost: it.unitCost,
          // Once goods are received, Total is the ACTUAL cost of the goods
          // (received qty × unit cost) so Paid + Balance always tie to it;
          // before receipt it shows the ordered value. When the line was FULLY
          // returned (nothing kept), `billed` nets to 0 — and falling back to
          // `it.total` would re-show the original ordered value (e.g. Rs 1,000)
          // even though every unit went back. A fully-returned line totals 0.
          total: fullyReturned
            ? 0
            : billed > 0 ? billed : it.total,
          billed,
          paid,
          balance,
          receiptNo: lastReceipt?.receiptNumber ?? null,
          receivedBy: lastReceipt?.receivedBy ?? null,
          createdAt: po.createdAt,
          kind: po.kind ?? 'restock',
          delivery,
          variance,
          returnedQty,
          returnCredit,
          returnedConditions,
          fullyReturned,
          replacementPending,
        };
      });
    });

    // Direct-receive GRNs have no purchase order, so they never appear in the
    // PO-driven rows above — yet they DO accrue to the supplier's payable and
    // show up on the Suppliers tab. Emit one row per direct-receipt line so both
    // tabs list (and total) exactly the same goods. Respect the active filters.
    const q = query.trim().toLowerCase();
    const directRows = receipts
      .filter((r) => r.poId === null)
      .filter((r) => supplierId === 'All' || r.supplierId === Number(supplierId))
      .filter((r) => status === 'All' || status === 'Received')
      .filter((r) => isDayInListWindow(r.dateReceived, range))
      .filter((r) => !q || r.receiptNumber.toLowerCase().includes(q) || supplierName(r.supplierId).toLowerCase().includes(q))
      .flatMap((r) =>
        r.items.map((l) => {
          const prepaid = suppliers.find((s) => s.id === r.supplierId)?.paymentTerms === 'Prepaid';
          const billed = +linePayable(r, l).toFixed(2);
          const lineKey = `direct-${r.id}-${l.itemId}`;
          const paidRaw = prepaid ? billed : linePaid.get(lineKey) ?? 0;
          const paid = +Math.min(billed, paidRaw).toFixed(2);
          const balance = +Math.max(0, billed - paid).toFixed(2);
          const batchNo = resolveBatchNo(r, l.itemId) ?? '—';
          return {
            key: lineKey,
            poId: -r.id,
            itemId: l.itemId,
            supplierId: r.supplierId,
            batchNo,
            batchNos: [batchNo],
            receiptNos: [r.receiptNumber],
            receiptCount: 1,
            pending: 0,
            poNumber: r.receiptNumber,
            itemName: l.itemName,
            supplier: supplierName(r.supplierId),
            date: r.dateReceived,
            qtyOrdered: l.qtyReceived,
            qtyReceived: l.qtyReceived,
            qtyDelivered: l.qtyReceived,
            qtyAccepted: l.qtyAccepted ?? l.qtyReceived,
            qtyAcceptedGross: l.qtyAccepted ?? l.qtyReceived,
            unitCost: l.unitCost,
            total: billed > 0 ? billed : (l.qtyAccepted ?? l.qtyReceived) * l.unitCost,
            billed,
            paid,
            balance,
            receiptNo: r.receiptNumber,
            receivedBy: r.receivedBy,
            createdAt: r.dateReceived,
            kind: 'restock' as const,
            delivery: 'complete' as DeliveryCondition,
            variance: 0,
            returnedQty: 0,
            returnCredit: 0,
            returnedConditions: [],
            fullyReturned: false,
            replacementPending: 0,
          };
        }),
      );

    // Newest first, then by PO number so repeat orders read top-to-bottom.
    return [...out, ...directRows].sort((a, b) =>
      a.createdAt !== b.createdAt
        ? a.createdAt < b.createdAt ? 1 : -1
        : a.poNumber < b.poNumber ? 1 : -1,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, pos, receipts, transactions, batches, suppliers, payments, items, returns, query, status, supplierId, range]);

  // The banner's Export writes the received-lot rows the Period window and the
  // status / supplier / search filters leave on screen. The table's "PO No" column
  // actually prints the BATCH number, so the file carries both, and money is raw.
  useEffect(
    () =>
      registerExportProvider('purchase-orders', () => ({
        filename: 'procurement',
        headers: ['PO No', 'Batch', 'Item', 'SKU', 'Supplier', 'Status', 'Variance', 'Qty Ordered', 'Qty Received', 'Total', 'Billed', 'Paid', 'Due', 'Date'],
        rows: rows.map((row) => [
          row.poNumber,
          row.batchNo ?? (row.batchNos.length ? row.batchNos.join('; ') : ''),
          row.itemName,
          items.find((i) => i.id === row.itemId)?.sku ?? '',
          row.supplier,
          row.delivery === 'pending'
            ? 'Pending'
            : row.fullyReturned
              ? 'Returned'
              : row.delivery === 'short'
                ? 'Partial'
                : 'Received',
          row.delivery === 'short' ? -row.variance : row.variance,
          row.qtyOrdered,
          row.qtyReceived,
          row.total,
          row.billed,
          row.paid,
          row.balance,
          row.date,
        ]),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, items],
  );

  const summary = useMemo(() => {
    // Pending Delivery: sent and awaiting (or partially) received — not drafts, not done.
    const pending = pos.filter((p) => ['Sent', 'Acknowledged', 'Partially Received'].includes(p.status));
    // Committed Value: every PO not fully received and not cancelled (includes drafts).
    const committed = pos
      .filter((p) => p.status !== 'Received' && p.status !== 'Over Received' && p.status !== 'Cancelled')
      .reduce((s, p) => s + p.totalCost, 0);
    // Payment management: what is still owed to suppliers across every billed line.
    const outstanding = rows.reduce((s, r) => s + r.balance, 0);
    // Credit management: money already paid for goods returned for credit — the
    // suppliers owe this back to us.
    const credits = +rows.reduce((s, r) => s + r.returnCredit, 0).toFixed(2);
    // Delivery management: lines received short (reorder needed) or over (review).
    const short = rows.filter((r) => r.delivery === 'short').length;
    const over = rows.filter((r) => r.delivery === 'over').length;
    return { total: pos.length, pending: pending.length, committed, outstanding, credits, short, over };
  }, [pos, rows]);

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Total POs" value={String(summary.total)} delta="" positive hint="All purchase orders" icon={ClipboardList} />
        <StatCard label="Pending Delivery" value={String(summary.pending)} delta="" positive={summary.pending === 0} hint="Awaiting receipt" />
        <StatCard
          label="Outstanding Balance"
          value={money(summary.outstanding)}
          delta=""
          positive={summary.outstanding === 0}
          hint={summary.credits > 0 ? `Billed, not yet paid · ${money(summary.credits)} credit due back` : 'Billed, not yet paid'}
        />
        <StatCard
          label="Delivery Issues"
          value={`${summary.short + summary.over}`}
          delta=""
          positive={summary.short + summary.over === 0}
          hint={`${summary.short} short · ${summary.over} over`}
        />
      </div>

      {/* Toolbar — unified card matching the Stock Levels screen: flexing search
          on the left, filters and the primary action on the right. */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search PO number or supplier..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        <Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by status"
              className="relative w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
            >
              {status === 'All' ? 'All Statuses' : status}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="z-[120] w-44 overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg" align="start" side="bottom" sideOffset={4}>
            {['All', 'Draft', 'Sent', 'Acknowledged', 'Partially Received', 'Received', 'Over Received', 'Cancelled'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => { setStatus(s); setStatusOpen(false); }}
                className={`flex w-full items-center rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${status === s ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
              >
                {s === 'All' ? 'All Statuses' : s}
              </button>
            ))}
          </PopoverContent>
        </Popover>
        <Popover open={supplierOpen} onOpenChange={setSupplierOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by supplier"
              className="relative w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
            >
              {supplierId === 'All' ? 'All Suppliers' : (suppliers.find((s) => String(s.id) === String(supplierId))?.name ?? 'All Suppliers')}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="z-[120] max-h-72 w-48 overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg" align="start" side="bottom" sideOffset={4}>
            <button
              type="button"
              onClick={() => { setSupplierId('All'); setSupplierOpen(false); }}
              className={`flex w-full items-center rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${supplierId === 'All' ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
            >
              All Suppliers
            </button>
            {suppliers.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => { setSupplierId(String(s.id)); setSupplierOpen(false); }}
                className={`flex w-full items-center rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${String(supplierId) === String(s.id) ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
              >
                {s.name}
              </button>
            ))}
          </PopoverContent>
        </Popover>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden">
          {/* Fixed header — the vertical scrollbar below affects only the PO rows */}
          <table className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: PO_TABLE_MIN_WIDTH }}>
            <PoColGroup />
            <thead>
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-left pl-16">Item</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">PO No</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Status</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center" title="Received more (+) or less (−) than ordered">{'+ / −'}</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Total</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Paid</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Due</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Date</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Actions</th>
              </tr>
            </thead>
          </table>
          {/* Scrollable body — vertical scrollbar starts here, below the header */}
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={{ minWidth: PO_TABLE_MIN_WIDTH }}>
            <table className={`w-full table-fixed border-collapse text-[12px]${rows.length === 0 ? ' h-full' : ''}`} style={{ minWidth: PO_TABLE_MIN_WIDTH }}>
              <PoColGroup />
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-0 align-middle">
                      <LiveEmptyState filtered={false} title="No purchase orders found" body="Purchase orders created with New PO appear here." glyph={<img src="/icons/procurement-basket.png" alt="" aria-hidden="true" className="w-7 h-7" />} />
                    </td>
                  </tr>
                )}
                {rows.map((row) => (
                  <tr key={row.key} className="group border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50">
                    <td className="text-[12px] font-normal px-3 py-3">
                      <div className="flex items-center gap-3">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${CATEGORY_BADGE}`}>
                          <Package className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate font-normal text-gray-900" title={row.itemName}>{row.itemName}</div>
                          <div className="font-mono text-[12px] text-gray-400">{items.find((i) => i.id === row.itemId)?.sku ?? '—'}</div>
                        </div>
                      </div>
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center align-middle">
                      {row.receiptCount === 0 ? (
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 font-mono text-[12px] font-normal text-amber-600" title={`Not yet received · reserved ${row.batchNo}`}>{row.batchNo}</span>
                      ) : row.batchNos.length === 1 ? (
                        <span
                          className={`rounded-md bg-gray-100 px-2 py-0.5 font-mono text-[12px] font-normal ${row.fullyReturned ? 'text-gray-300 line-through' : 'text-gray-700'}`}
                          title={row.fullyReturned ? `${row.batchNo} — returned to supplier` : undefined}
                        >
                          {row.batchNo}
                        </span>
                      ) : (
                        /* Multiple GRNs against this line — one batch per receipt.
                           Each lot keeps its own number, cost and expiry. */
                        <span
                          className="inline-flex flex-wrap items-center justify-center gap-1"
                          title={`${row.receiptCount} receipts · ${row.batchNos.join(', ')}`}
                        >
                          {row.batchNos.map((bn) => (
                            <span
                              key={bn}
                              className={`rounded-md px-2 py-0.5 font-mono text-[12px] font-normal ${row.fullyReturned ? 'bg-gray-100 text-gray-300 line-through' : 'bg-gray-100 text-gray-700'}`}
                              title={row.fullyReturned ? `${bn} — returned to supplier` : undefined}
                            >
                              {bn}
                            </span>
                          ))}
                        </span>
                      )}
                    </td>
                    {/* Status — its own column so it's scannable at a glance.
                      Shows the delivery state AND the return state: a line whose
                      accepted goods were ALL sent back reads "Returned"; a line
                      that kept something shows the returned qty under the badge. */}
                    <td className="text-[12px] font-normal px-3 py-3 text-center align-middle">
                      <div className="inline-flex flex-col items-center gap-0.5 leading-tight">
                        {(() => {
                          const fullyReturned = row.returnedQty > 0 && row.qtyReceived <= 0;
                          const retained = Math.max(0, row.qtyReceived);
                          if (row.delivery === 'pending') {
                            return (
                              <span className="inline-flex w-24 items-center justify-center rounded-sm bg-amber-500 px-2.5 py-1 text-[12px] font-normal text-white ring-1 ring-amber-500" title={`Not yet received — ordered ${row.qtyOrdered}`}>Pending</span>
                            );
                          }
                          if (fullyReturned) {
                            return (
                              <span className="inline-flex w-24 items-center justify-center rounded-sm bg-red-600 px-2.5 py-1 text-[12px] font-normal text-white ring-1 ring-red-600" title={`${row.returnedQty} accepted unit(s) sent back to supplier — nothing kept`}>Returned</span>
                            );
                          }
                          if (row.delivery === 'short') {
                            return (
                              <span className="inline-flex w-24 items-center justify-center rounded-sm bg-indigo-600 px-2.5 py-1 text-[12px] font-normal text-white ring-1 ring-indigo-600" title={`Received ${retained} of ${row.qtyOrdered} ordered · ${row.pending} pending${row.returnedQty > 0 ? ` · ${row.returnedQty} returned` : ''}`}>Partial</span>
                            );
                          }
                          return (
                            <span className="inline-flex w-24 items-center justify-center rounded-sm bg-emerald-600 px-2.5 py-1 text-[12px] font-normal text-white ring-1 ring-emerald-600" title={`Received ${retained} of ${row.qtyOrdered} ordered${row.returnedQty > 0 ? ` · ${row.returnedQty} returned` : ''}`}>Received</span>
                          );
                        })()}
                        {row.returnedQty > 0 && row.delivery !== 'pending' && (
                          <span className="text-[11px] font-normal tabular-nums text-red-500" title="Units sent back to supplier">
                            {row.returnedQty} returned
                          </span>
                        )}
                        {row.delivery !== 'pending' && (
                          <span className="hidden text-[12px] font-normal tabular-nums text-gray-500">
                            {row.qtyReceived}/{row.qtyOrdered}
                            {row.receiptCount > 1 && <span className="text-gray-400"> · {row.receiptCount} GRNs</span>}
                          </span>
                        )}
                      </div>
                    </td>
                    {/* + / − variance — qty received over (+) or under (−) the order, with its price impact.
                      Once the line is FULLY returned there is nothing kept anymore, so a leftover
                      "short/over vs ordered" figure would be wrong — the supplier took it all back
                      and the row reads clean instead. */}
                    <td className="text-[12px] font-normal px-3 py-3 text-center align-middle">
                      {row.delivery === 'pending' || row.qtyOrdered <= 0 || row.fullyReturned ? (
                        <span className="text-gray-400">—</span>
                      ) : row.delivery === 'short' ? (
                        <span className="inline-flex flex-col items-center leading-tight" title={`${row.variance} undelivered — ${money(row.variance * row.unitCost)} less than ordered`}>
                          <span className="text-[12px] font-normal tabular-nums text-amber-600">−{row.variance}</span>
                        </span>
                      ) : row.delivery === 'over' ? (
                        <span className="inline-flex flex-col items-center leading-tight" title={`${row.variance} in excess — ${money(row.variance * row.unitCost)} more than ordered`}>
                          <span className="text-[12px] font-normal tabular-nums text-blue-600">+{row.variance}</span>
                        </span>
                      ) : (
                        <span className="text-[12px] font-normal tabular-nums text-gray-400" title="Received exactly what was ordered">0</span>
                      )}
                    </td>
                    <td className="text-[12px] font-normal whitespace-nowrap px-3 py-3 text-center align-middle text-gray-900 tabular-nums">{money(row.total)}</td>
                    <td className="text-[12px] font-normal whitespace-nowrap px-3 py-3 text-center align-middle tabular-nums">
                      {row.paid > 0 ? <span className="font-normal text-emerald-600">{money(row.paid)}</span> : <span className="text-gray-400">—</span>}
                    </td>
                    <td className="text-[12px] font-normal whitespace-nowrap px-3 py-3 text-center align-middle tabular-nums">
                      {row.balance > 0 ? (
                        row.receiptNo ? (
                          /* Due amount — click to open the payment entry for this
                             exact batch and record what you paid. */
                          <button
                            type="button"
                            onClick={() => setReceiptRow({ row, view: 'detail' })}
                            title={`${money(row.balance)} due — click to record a payment`}
                            className="rounded-md px-2 py-0.5 font-normal text-red-600"
                          >
                            {money(row.balance)}
                          </button>
                        ) : (
                          <span className="font-normal text-gray-900">{money(row.balance)}</span>
                        )
                      ) : row.returnCredit > 0 ? (
                        /* Paid for goods that were later returned for credit — the
                           supplier owes this amount back to us. */
                        <button
                          type="button"
                          onClick={() => setReceiptRow({ row, view: 'detail' })}
                          title={`${money(row.returnCredit)} credit due back — click to view settlement or record refund`}
                          className="rounded-md bg-indigo-50 px-2 py-0.5 text-[12px] font-normal text-indigo-600 hover:bg-indigo-100"
                        >
                          {money(row.returnCredit)} Cr
                        </button>
                      ) : row.returnedQty > 0 && row.paid <= 0 && row.balance <= 0 ? (
                        <span className="rounded-md bg-purple-50 px-2 py-0.5 text-[12px] font-normal text-purple-600" title="Goods returned prior to payment; invoice cleared">Credited</span>
                      ) : row.billed > 0 ? (
                        <span className="rounded-md px-2 py-0.5 text-[12px] font-normal text-emerald-600">Settled</span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center align-middle">
                      <span
                        className="text-[12px] font-normal text-gray-900 tabular-nums"
                        title={
                          row.receiptCount > 1
                            ? `Latest of ${row.receiptCount} receipts (${row.receiptNos.join(', ')})`
                            : row.receiptNo
                              ? 'Received date'
                              : 'Order date'
                        }
                      >
                        {fmtDMY(row.date)}
                      </span>
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center align-middle">
                      <span className="inline-flex items-center justify-center gap-0.5">
                        {/* Receive goods — appears on EVERY line still awaiting
                          delivery, whatever the PO's stage (Draft, Sent,
                          Acknowledged, Partially Received). Only cancelled or
                          fully-received orders have nothing left to receive —
                          and a line whose ACCEPTED goods were ALL returned is
                          also closed for receiving: the supplier took it back,
                          so there is nothing left to book against it. */}
                        {(() => {
                          const po = pos.find((p) => p.id === row.poId);
                          const canReceive =
                            !!po &&
                            (row.pending > 0 || row.replacementPending > 0) &&
                            !row.fullyReturned &&
                            po.status !== 'Cancelled' &&
                            po.status !== 'Received' &&
                            po.status !== 'Over Received';
                          return (
                            <button
                              type="button"
                              disabled={!canReceive}
                              aria-disabled={!canReceive}
                              onClick={() => {
                                if (!canReceive) return;
                                setReceive({ po: po!, focusItemId: row.itemId });
                              }}
                              title={
                                canReceive
                                  ? row.replacementPending > 0
                                    ? `Receive goods — ${row.replacementPending} replacement unit(s) owed${row.pending > 0 ? ` · ${row.pending} outstanding` : ''}`
                                    : `Receive goods — ${row.pending} outstanding`
                                  : row.fullyReturned
                                    ? 'Returned — nothing to receive'
                                    : 'Receive goods — nothing outstanding'
                              }
                              aria-label={`Receive goods for ${row.poNumber}`}
                              className={`rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100${canReceive ? '' : ' pointer-events-none cursor-not-allowed opacity-40'}`}
                            >
                              <ReceiveInboxIcon className="h-[15px] w-[15px]" />
                            </button>
                          );
                        })()}
                        {/* Details opens the management view (ordered vs received +
                          payment model); the receipt-number button opens the
                          printable cashier-style slip directly. Both stay present
                          on every row and mute when there's no receipt yet. */}
                        <button
                          type="button"
                          disabled={!row.receiptNo}
                          aria-disabled={!row.receiptNo}
                          onClick={() => {
                            if (!row.receiptNo) return;
                            setReceiptRow({ row, view: 'detail' });
                          }}
                          title={row.receiptNo ? 'Receipt details — delivery & payment breakdown' : 'Receipt details — no receipt yet'}
                          aria-label={row.receiptNo ? `View details for receipt ${row.receiptNo}` : 'Receipt details (unavailable — no receipt yet)'}
                          className={`rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100${row.receiptNo ? '' : ' pointer-events-none cursor-not-allowed opacity-40'}`}
                        >
                          <WalletIcon className="h-[15px] w-[15px]" />
                        </button>
                        <button
                          type="button"
                          disabled={!row.receiptNo}
                          aria-disabled={!row.receiptNo}
                          onClick={() => {
                            if (!row.receiptNo) return;
                            setReceiptRow({ row, view: 'receipt' });
                          }}
                          title={row.receiptNo ? 'Open printable receipt slip' : 'Printable receipt slip — no receipt yet'}
                          className={`rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100${row.receiptNo ? '' : ' pointer-events-none cursor-not-allowed opacity-40'}`}
                        >
                          <ReceiptIcon className="h-[15px] w-[15px]" />
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      {create && <CreatePOModal onClose={() => setCreate(false)} />}
      {receive && <ReceivePOModal po={receive.po} focusItemId={receive.focusItemId} onClose={() => setReceive(null)} />}
      {/* Two SEPARATE popup screens: payment details vs the receipt slip.
          Both always receive the LIVE row so Total/Paid/Balance update the
          moment a receipt is generated or deleted, without closing the popup. */}
      {receiptRow && (() => {
        const live = rows.find((r) => r.key === receiptRow.row.key) ?? receiptRow.row;
        return receiptRow.view === 'detail' ? (
          <ReceiptDetailModal row={live} onClose={() => setReceiptRow(null)} />
        ) : (
          <ReceiptSlipModal
            row={live}
            onClose={() => setReceiptRow(null)}
          />
        );
      })()}
    </div>
  );
}

/* ---------------------------- Receipt Detail ------------------------------ */

/**
 * One installment paid against a procurement line — a single row in the
 * invoice's payment schedule. Amounts are cumulative: Installment 1, 2, 3…
 * each draw the balance down until the invoice is fully settled.
 */
interface Installment {
  id: number;
  date: string;
  /** Wall-clock time the payment was recorded (from createdAt), e.g. "14:32". */
  time: string;
  amount: number;
  note: string;
}

/** Format the time portion of a payment's ISO createdAt as HH:MM (24h). */
function receiptTime(createdAt?: string): string {
  if (!createdAt) return '';
  const t = Date.parse(createdAt);
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/**
 * The full procurement INVOICE / receipt for one line — not a single payment
 * slip. It shows the supplier header, the invoice meta (invoice ref, PO, item,
 * date), the billed Procurement Total, then the PAYMENT SCHEDULE listing every
 * installment (Installment 1, Installment 2, …) with each one's date, note,
 * amount paid and the running balance it left behind. The footer ties it all
 * together — Total Billed, Total Paid, Balance Due — and stamps the status.
 * As each new installment is recorded the same invoice simply gains another
 * schedule row and the balance steps down, so it always reflects live state.
 */
function ReceiptView({
  row,
  installments,
  total,
  highlightId,
}: {
  row: PoRow;
  installments: Installment[];
  total: number;
  highlightId?: number | null;
}) {
  const items = useInventoryItems();
  const brand = useBrand();
  const unit = items.find((i) => i.id === row.itemId)?.unit ?? '';
  const paid = +installments.reduce((sum, p) => sum + p.amount, 0).toFixed(2);
  const balance = +Math.max(0, total - paid).toFixed(2);
  const isFullyReturned = row.returnedQty > 0 && row.qtyReceived <= 0;
  const isReturnedUnpaid = isFullyReturned && row.paid <= 0.005;
  const isRefundDue = row.returnCredit > 0;

  // Walk the installments oldest→newest, carrying the running balance down
  let running = total;
  const schedule = installments.map((p) => {
    const before = running;
    running = +Math.max(0, running - p.amount).toFixed(2);
    return { ...p, balanceAfter: running, balanceBefore: before };
  });

  const invoiceNo = row.receiptNo ?? row.poNumber;
  const lastInstallment = schedule[schedule.length - 1];
  const issuedDate = lastInstallment?.date ?? row.date;

  return (
    <div className="mx-auto w-full max-w-[380px] bg-white text-[11px] leading-relaxed text-slate-900 shadow-sm rounded-2xl border border-slate-200 overflow-hidden" style={{ fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif' }}>
      {/* Thermal Top Accent Strip */}
      <div className="h-2 w-full bg-gradient-to-r from-slate-900 via-amber-500 to-slate-900" />

      <div className="px-5 py-5 space-y-4">
        {/* Brand Header */}
        <div className="text-center pb-3 border-b border-dashed border-slate-300">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/bro%20food-lpfl4fSz3d69nbbkHys7noMoXxbSvE.png"
            alt="Logo"
            width={44}
            height={44}
            className="mx-auto drop-shadow-sm mb-1"
          />
          <h2 className="font-extrabold text-sm tracking-wide text-slate-900">{brand.name.toUpperCase()}</h2>
          <p className="text-[10px] text-amber-600 font-medium tracking-wide uppercase">{brand.tagline}</p>
          <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 text-[10px] font-semibold text-slate-700 uppercase tracking-wider">
            <Receipt className="w-3 h-3 text-slate-500" />
            Procurement Voucher / Invoice
          </div>
        </div>

        {/* Metadata Grid */}
        <div className="bg-slate-50/80 rounded-xl p-3 border border-slate-200/70 text-[11px] space-y-1.5">
          <div className="flex justify-between items-center">
            <span className="text-slate-500 font-medium text-[10px] uppercase tracking-wider">Supplier</span>
            <span className="font-semibold text-slate-900 truncate max-w-[200px]">{row.supplier}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-slate-500 font-medium text-[10px] uppercase tracking-wider">PO / Batch No.</span>
            <span className="font-mono font-medium text-slate-800">{row.poNumber} {row.batchNo ? `· ${row.batchNo}` : ''}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-slate-500 font-medium text-[10px] uppercase tracking-wider">Voucher / Receipt</span>
            <span className="font-mono font-semibold text-slate-900">{invoiceNo}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-slate-500 font-medium text-[10px] uppercase tracking-wider">Date</span>
            <span className="text-slate-800 tabular-nums">{issuedDate}</span>
          </div>
        </div>

        {/* Line Items Details */}
        <div>
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 px-0.5">Item Summary</p>
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100">
            <div className="p-3 bg-slate-50/50 flex justify-between items-start">
              <div>
                <p className="font-bold text-slate-900 text-xs">{row.itemName}</p>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Gross Accepted: <span className="font-semibold text-slate-700">{row.qtyAcceptedGross} {unit}</span> @ {money(row.unitCost)}/{unit}
                </p>
              </div>
              <span className="font-bold text-slate-900 tabular-nums text-xs">
                {money(row.qtyAcceptedGross * row.unitCost)}
              </span>
            </div>

            {/* If any returns occurred */}
            {row.returnedQty > 0 && (
              <div className="p-2.5 bg-amber-50/40 text-[10px] flex justify-between items-center text-amber-900">
                <span className="flex items-center gap-1">
                  <Undo2 className="w-3 h-3 text-amber-600" />
                  <span>Returned to Supplier ({row.returnedQty} {unit})</span>
                </span>
                <span className="font-semibold text-amber-700 tabular-nums">
                  −{money(row.returnedQty * row.unitCost)}
                </span>
              </div>
            )}

            {/* Net Kept */}
            {row.returnedQty > 0 && (
              <div className="p-2 bg-emerald-50/30 text-[10px] flex justify-between items-center text-emerald-900">
                <span className="font-medium text-emerald-800">Net Stock Kept</span>
                <span className="font-semibold text-emerald-700 tabular-nums">
                  {Math.max(0, row.qtyReceived)} {unit}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Installment History (if payments made) */}
        {schedule.length > 0 && (
          <div>
            <div className="flex justify-between items-baseline mb-1.5 px-0.5">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Installments ({schedule.length})</p>
              <span className="text-[10px] font-medium text-emerald-600">Paid: {money(paid)}</span>
            </div>
            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
              {schedule.map((p, i) => (
                <div
                  key={p.id}
                  className={`p-2.5 text-[10px] flex justify-between items-center transition-colors ${highlightId === p.id ? 'bg-amber-50/70 font-semibold' : 'bg-white'
                    }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-600 text-[9px] font-bold flex items-center justify-center">
                      {i + 1}
                    </span>
                    <div>
                      <p className="text-slate-800 font-medium">{p.date} {p.note ? `· ${p.note}` : ''}</p>
                      <p className="text-slate-400 text-[9px]">Balance after: {money(p.balanceAfter)}</p>
                    </div>
                  </div>
                  <span className="font-bold text-slate-900 tabular-nums">{money(p.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Financial Summary Card */}
        <div className="rounded-xl bg-slate-900 text-white p-3.5 space-y-2">
          <div className="flex justify-between items-center text-[10px] text-slate-400">
            <span className="uppercase tracking-wider">Total Net Billed</span>
            <span className="font-semibold text-white tabular-nums text-xs">{money(total)}</span>
          </div>
          <div className="flex justify-between items-center text-[10px] text-slate-400">
            <span className="uppercase tracking-wider">Total Amount Paid</span>
            <span className="font-semibold text-emerald-400 tabular-nums text-xs">{money(paid)}</span>
          </div>
          {row.returnCredit > 0 && (
            <div className="flex justify-between items-center text-[10px] text-indigo-300">
              <span className="uppercase tracking-wider">Credit Owed by Supplier</span>
              <span className="font-bold text-indigo-300 tabular-nums text-xs">{money(row.returnCredit)}</span>
            </div>
          )}

          <div className="pt-2 border-t border-slate-800 flex justify-between items-center">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                {isRefundDue ? 'Supplier Refund Due' : isReturnedUnpaid ? 'Account Status' : 'Outstanding Due'}
              </p>
            </div>
            <p className={`text-base font-extrabold tabular-nums ${isRefundDue ? 'text-indigo-400' : isReturnedUnpaid ? 'text-purple-400' : balance <= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}>
              {isRefundDue ? money(row.returnCredit) : isReturnedUnpaid ? 'CREDITED' : balance <= 0 ? `${getCurrency().symbol} 0 · SETTLED` : money(balance)}
            </p>
          </div>
        </div>

        {/* Watermark / Stamp Badge */}
        <div className="flex justify-center pt-1">
          {isRefundDue ? (
            <div className="border-2 border-indigo-600 border-dashed rounded-lg px-4 py-1 text-center bg-indigo-50/80">
              <p className="text-[11px] font-extrabold text-indigo-700 tracking-wider uppercase">REFUND DUE FROM SUPPLIER</p>
              <p className="text-[9px] text-indigo-600 font-medium">Reversal Amount: {money(row.returnCredit)}</p>
            </div>
          ) : isReturnedUnpaid ? (
            <div className="border-2 border-purple-600 border-dashed rounded-lg px-4 py-1 text-center bg-purple-50/80">
              <p className="text-[11px] font-extrabold text-purple-700 tracking-wider uppercase">INVOICE CLEARED · RETURNED</p>
              <p className="text-[9px] text-purple-600 font-medium">No Cash Outflow · Account Reconciled</p>
            </div>
          ) : balance <= 0 && paid > 0 ? (
            <div className="border-2 border-emerald-600 border-dashed rounded-lg px-4 py-1 text-center bg-emerald-50/80">
              <p className="text-[11px] font-extrabold text-emerald-700 tracking-wider uppercase">PAID IN FULL · SETTLED</p>
            </div>
          ) : (
            <div className="border-2 border-rose-500 border-dashed rounded-lg px-4 py-1 text-center bg-rose-50/80">
              <p className="text-[11px] font-extrabold text-rose-700 tracking-wider uppercase">PAYMENT DUE: {money(balance)}</p>
            </div>
          )}
        </div>

        {/* Footer Note & Simulated Barcode */}
        <div className="text-center pt-3 border-t border-dashed border-slate-300 space-y-1">
          <div className="flex justify-center gap-0.5 opacity-60">
            {Array.from({ length: 32 }).map((_, i) => (
              <div key={i} className={`h-4 bg-slate-900 ${i % 3 === 0 ? 'w-1' : i % 2 === 0 ? 'w-0.5' : 'w-1.5'}`} />
            ))}
          </div>
          <p className="text-[10px] font-bold text-slate-800">Thank you for choosing {brand.name}!</p>
          <p className="text-[9px] text-slate-400">Powered by <span className="font-semibold text-slate-600">dev2desk ERP</span></p>
        </div>
      </div>
    </div>
  );
}

function ReceiptSlipModal({ row, onClose }: { row: PoRow; onClose: () => void }) {
  const payments = useSupplierPayments();
  const receipts = useReceipts();
  const total = row.billed > 0 ? row.billed : row.total;

  const receiptId = receipts.find((rc) => rc.receiptNumber === row.receiptNo)?.id ?? null;
  const lineReceipts = useMemo(
    () =>
      payments
        .filter(
          (p) =>
            (p.poId === row.poId && p.itemId === row.itemId) ||
            (p.poId == null && receiptId != null && p.linkedReceiptIds.includes(receiptId)),
        )
        .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.id - b.id)),
    [payments, row.poId, row.itemId, receiptId],
  );

  const installments: Installment[] = lineReceipts.map((p) => ({
    id: p.id,
    date: p.date,
    time: receiptTime(p.createdAt),
    amount: p.amount,
    note: p.reference,
  }));
  const last = lineReceipts[lineReceipts.length - 1] ?? null;

  return (
    <Modal
      open
      onClose={onClose}
      title="Official Invoice Voucher"
      subtitle={row.receiptNo ?? row.poNumber}
      panelClassName="!w-[420px] !max-w-[94vw] !h-auto !max-h-[92vh] overflow-y-auto"
      hideCloseButton
      headerAction={
        <button
          type="button"
          onClick={() => window.print()}
          aria-label="Print Invoice"
          title="Print Invoice"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium transition-colors"
        >
          <Printer className="w-4 h-4" />
          <span>Print</span>
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        <ReceiptView row={row} installments={installments} total={total} highlightId={last?.id ?? null} />
        <Button variant="secondary" onClick={onClose} className="w-full justify-center text-xs">
          Close Voucher
        </Button>
      </div>
    </Modal>
  );
}

/**
 * Receipt Details — the payment & settlement control panel for a procurement line:
 * Beautiful KPI overview, journey progression, return breakdown, and clear human-like actions.
 */
function ReceiptDetailModal({ row, onClose }: { row: PoRow; onClose: () => void }) {
  const payments = useSupplierPayments();
  const receipts = useReceipts();
  const pos = usePurchaseOrders();
  const toast = useToast();
  const items = useInventoryItems();
  const unit = items.find((i) => i.id === row.itemId)?.unit ?? '';

  const isFullyReturned = row.returnedQty > 0 && row.qtyReceived <= 0;
  const isRefundDue = row.returnCredit > 0;
  const isReturnedUnpaid = isFullyReturned && row.paid <= 0.005;
  const isActuallyPaid = row.paid >= (row.billed > 0 ? row.billed : row.total) && (row.billed > 0 || row.paid > 0) && !isRefundDue;
  const total = isReturnedUnpaid ? 0 : row.billed > 0 ? row.billed : row.total;
  const settled = isActuallyPaid || isReturnedUnpaid;

  const receiptId = receipts.find((rc) => rc.receiptNumber === row.receiptNo)?.id ?? null;
  const lineReceipts = useMemo(
    () =>
      payments
        .filter(
          (p) =>
            (p.poId === row.poId && p.itemId === row.itemId) ||
            (p.poId == null && receiptId != null && p.linkedReceiptIds.includes(receiptId)),
        )
        .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.id - b.id)),
    [payments, row.poId, row.itemId, receiptId],
  );

  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [viewing, setViewing] = useState<number | 'all' | null>(null);

  const LOCK_MS = 5 * 60 * 1000;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);
  const isLocked = (p: { createdAt?: string }) => {
    const created = p.createdAt ? Date.parse(p.createdAt) : NaN;
    return !Number.isFinite(created) || now - created > LOCK_MS;
  };

  const parsed = Number(amount);
  const valid = Number.isFinite(parsed) && parsed > 0 && parsed <= row.balance + 0.005;

  const installments: Installment[] = lineReceipts.map((p) => ({
    id: p.id,
    date: p.date,
    time: receiptTime(p.createdAt),
    amount: p.amount,
    note: p.reference,
  }));

  const generate = () => {
    if (!valid || settled) return;
    recordSupplierPayment({
      supplierId: row.supplierId,
      amount: parsed,
      method: 'Cash',
      reference: note.trim() || 'Installment Payment',
      notes: `Payment against ${row.receiptNo ?? row.poNumber} — ${row.itemName}`,
      date,
      linkedReceiptIds: receiptId != null ? [receiptId] : [],
      poId: row.poId,
      itemId: row.itemId,
    });
    const after = +Math.max(0, row.balance - parsed).toFixed(2);
    setAmount('');
    setNote('');
    toast.push(after <= 0 ? `${money(parsed)} recorded — fully settled` : `${money(parsed)} recorded — ${money(after)} balance remaining`);
  };

  const handleRecordRefund = () => {
    if (!isRefundDue) return;
    recordSupplierPayment({
      supplierId: row.supplierId,
      amount: -row.returnCredit,
      method: 'Cash',
      reference: 'Supplier Refund / Payment Reversal',
      notes: `Refund received for returned goods against ${row.receiptNo ?? row.poNumber} — ${row.itemName}`,
      date: new Date().toISOString().slice(0, 10),
      linkedReceiptIds: receiptId != null ? [receiptId] : [],
      poId: row.poId,
      itemId: row.itemId,
    });
    toast.push(`Recorded supplier refund of ${money(row.returnCredit)} — account reconciled`);
  };

  const removeReceipt = (p: { id: number; amount: number; createdAt?: string }) => {
    if (isLocked(p)) {
      toast.push('Receipt locked — it can no longer be changed after 5 minutes');
      return;
    }
    deleteSupplierPayment(p.id);
    toast.push(`Payment removed — ${money(p.amount)} restored to balance`);
  };

  const existingReorder = useMemo(
    () => findShortfallReorder(pos, row.poNumber, row.itemId),
    [pos, row.poNumber, row.itemId],
  );
  const handleReorder = () => {
    const created = reorderShortfall(row.poId, row.itemId);
    if (created) toast.push(`Reorder raised — ${created.poNumber} for ${row.variance} units`);
    else toast.push('Nothing to reorder for this line');
  };

  // Full Invoice Modal takeover
  if (viewing != null) {
    return (
      <Modal
        open
        onClose={onClose}
        title="Official Invoice Voucher"
        subtitle={row.receiptNo ?? row.poNumber}
        panelClassName="!w-[420px] !max-w-[94vw] !h-auto !max-h-[92vh] overflow-y-auto"
        hideCloseButton
        headerAction={
          <button
            type="button"
            onClick={() => window.print()}
            aria-label="Print"
            title="Print"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium transition-colors"
          >
            <Printer className="w-4 h-4" />
            <span>Print</span>
          </button>
        }
      >
        <div className="flex flex-col gap-4">
          <ReceiptView
            row={row}
            installments={installments}
            total={total}
            highlightId={viewing === 'all' ? null : viewing}
          />
          <Button variant="secondary" onClick={() => setViewing(null)} className="w-full justify-center text-xs">
            Back to Details
          </Button>
        </div>
      </Modal>
    );
  }

  // Monochrome emphasis: the Balance card is solid black while money is outstanding.
  const balanceCleared = !isRefundDue && row.balance <= 0.005;

  return (
    <Modal
      open
      onClose={onClose}
      title="Receipt Details & Settlement"
      subtitle={`${row.poNumber} · ${row.itemName} · ${row.supplier}`}
      hideCloseButton
      headerAction={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setViewing('all')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium transition-colors"
            title="View full invoice voucher"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Invoice</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            aria-label="Print"
            title="Print"
            className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Printer className="w-4 h-4" />
          </button>
        </div>
      }
    >
      <div className="flex min-h-full flex-col gap-4 font-sans text-gray-800">
        {/* Goods Flow Journey + Financial KPI Summary — single row */}
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-1.5 items-stretch">
          {/* Ordered */}
          <div className="flex flex-col rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
            <p className="text-[11px] font-semibold text-gray-900">Ordered</p>
            <p className="mt-1 text-base font-semibold text-gray-900 tabular-nums">{row.qtyOrdered}</p>
            <p className="mt-1 text-[11px] font-normal text-gray-500">Orders</p>
          </div>

          {/* Delivered */}
          <div className="flex flex-col rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
            <p className="text-[11px] font-semibold text-gray-900">Delivered</p>
            <p className="mt-1 text-base font-semibold text-gray-900 tabular-nums">{row.qtyDelivered}</p>
            <p className="mt-1 text-[11px] font-normal text-gray-500">Delivered</p>
          </div>

          {/* Accepted */}
          <div className="flex flex-col rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
            <p className="text-[11px] font-semibold text-gray-900">Accepted</p>
            <p className="mt-1 text-base font-semibold text-gray-900 tabular-nums">{row.qtyAcceptedGross}</p>
            <p className="mt-1 text-[11px] font-normal text-gray-500">Accepted</p>
          </div>

          {/* Total Value */}
          <div className="flex flex-col rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
            <p className="text-[11px] font-semibold text-gray-900">{isReturnedUnpaid ? 'Net Billed' : 'Total Value'}</p>
            <p className="mt-1 text-base font-semibold text-gray-900 tabular-nums truncate">
              {isReturnedUnpaid ? `${money(0)}` : money(total)}
            </p>
            <p className="mt-1 text-[11px] font-normal text-gray-500 truncate">
              {isReturnedUnpaid ? 'Credited' : `@ ${money(row.unitCost)} / ${unit}`}
            </p>
          </div>

          {/* Paid */}
          <div className="flex flex-col rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
            <p className="text-[11px] font-semibold text-gray-900">Total Paid</p>
            <p className="mt-1 text-base font-semibold text-gray-900 tabular-nums truncate">
              {money(row.paid)}
            </p>
            <p className="mt-1 text-[11px] font-normal text-gray-500 truncate">
              {lineReceipts.length} payment{lineReceipts.length === 1 ? '' : 's'}
            </p>
          </div>

          {/* Balance / Refund */}
          <div className={`flex flex-col rounded-xl border p-3 shadow-sm ${balanceCleared ? 'border-gray-200 bg-white' : 'border-gray-900 bg-gray-900 text-white'}`}>
            <p className={`text-[11px] font-semibold ${balanceCleared ? 'text-gray-900' : 'text-gray-400'}`}>
              {isRefundDue ? 'Refund Owed' : 'Balance'}
            </p>
            <p className={`mt-1 text-base font-semibold tabular-nums truncate ${balanceCleared ? 'text-gray-900' : 'text-white'}`}>
              {isRefundDue ? money(row.returnCredit) : isReturnedUnpaid ? `${money(0)}` : money(row.balance)}
            </p>
            <p className={`mt-1 text-[11px] font-normal truncate ${balanceCleared ? 'text-gray-500' : 'text-gray-400'}`}>
              {isRefundDue ? 'Refund due' : isReturnedUnpaid ? 'Cleared' : row.balance <= 0.005 ? 'Settled' : 'Due'}
            </p>
          </div>
        </div>

        {/* Returns & Credits Callout Card (if returned) */}
        {(row.returnedQty > 0 || row.returnCredit > 0) && (
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-900">
                <Undo2 className="w-3.5 h-3.5 text-gray-700" />
                Goods Returned ({row.returnedQty} {unit})
              </span>
              <span className="text-xs font-bold text-gray-800 tabular-nums">
                Credit Value: {money(row.returnedQty * row.unitCost)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-gray-200 text-[11px] text-gray-700">
              {(row.returnedConditions?.length ?? 0) > 0 ? (
                row.returnedConditions!.map((c) => (
                  <span
                    key={c.condition}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${c.condition === 'Damaged' ? 'bg-gray-900 text-white' : 'bg-gray-200 text-gray-800'
                      }`}
                  >
                    {c.qty} {unit} {c.condition.toLowerCase()}
                  </span>
                ))
              ) : (
                <span className="text-[10px] text-gray-600">Condition: Good</span>
              )}

              <span className="ml-auto text-[11px] font-medium text-gray-700">
                {isRefundDue ? `Supplier owes refund of ${money(row.returnCredit)}` : 'Deducted directly from payable'}
              </span>
            </div>
          </div>
        )}

        {/* Recorded Installments Ledger List — grows to fill the space above the
            Record Payment form, which is why its inner list scrolls on its own. */}
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex items-center justify-between px-0.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-gray-900">
              Payment Installments ({lineReceipts.length})
            </p>
            {lineReceipts.length > 0 && (
              <button
                type="button"
                onClick={() => setViewing('all')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-gray-300 bg-white text-[11px] font-semibold text-gray-700 hover:bg-gray-50 hover:text-gray-900 transition-colors"
              >
                <Receipt className="w-3 h-3 text-gray-500" />
                <span>View Full Invoice</span>
              </button>
            )}
          </div>

          {lineReceipts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-200 p-6 text-center bg-gray-50/60">
              <DollarSign className="w-5 h-5 mx-auto text-gray-300 mb-1.5" />
              <p className="text-xs font-medium text-gray-500">No installments recorded yet</p>
              <p className="text-[10px] text-gray-400 mt-0.5">Record a payment below to settle this balance.</p>
            </div>
          ) : (
            <div className="flex min-h-0 flex-col rounded-xl border border-gray-200 bg-white overflow-hidden">
              <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-gray-100">
                {lineReceipts.map((p, i) => (
                  <div key={p.id} className="flex items-center justify-between px-3.5 py-2.5 hover:bg-gray-50 transition-colors text-xs">
                    <button
                      type="button"
                      onClick={() => setViewing(p.id)}
                      className="flex items-center gap-2.5 min-w-0 text-left"
                      title="Click to view invoice with this installment"
                    >
                      <span className="w-6 h-6 rounded-full bg-gray-900 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                        {i + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold text-gray-900 truncate">{p.reference || `Installment ${i + 1}`}</p>
                        <p className="text-[10px] text-gray-400">{p.date}</p>
                      </div>
                    </button>

                    <div className="flex items-center gap-3">
                      <span className="font-extrabold text-gray-900 tabular-nums text-sm">{money(p.amount)}</span>
                      {isLocked(p) ? (
                        <span title="Locked after 5 minutes" className="text-gray-300">
                          <Lock className="w-3.5 h-3.5" />
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => removeReceipt(p)}
                          title="Delete this payment"
                          className="text-gray-400 hover:text-gray-900 p-1 rounded transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Short-delivery Reorder Callout */}
        {row.delivery === 'short' && !row.replacementPending && (
          existingReorder ? (
            <div className="rounded-xl bg-gray-100 border border-gray-200 p-2.5 text-center text-xs font-semibold text-gray-800">
              Shortfall reordered: {existingReorder.poNumber}
            </div>
          ) : (
            <Button variant="secondary" onClick={handleReorder} className="w-full justify-center text-xs">
              Reorder {row.variance} undelivered units
            </Button>
          )
        )}

        {/* Action Bottom Section */}
        <div className="pt-2 border-t border-gray-200">
          {isRefundDue ? (
            <div className="rounded-xl border border-gray-300 bg-gray-100 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-lg bg-gray-900 text-white shrink-0">
                  <ArrowDownLeft className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs font-bold text-gray-900">Supplier Refund Due: {money(row.returnCredit)}</p>
                  <p className="text-[11px] text-gray-600 mt-0.5">
                    Goods already paid for were returned for credit. Settle this by recording the cash/cheque refund from the supplier.
                  </p>
                </div>
              </div>
              <Button
                onClick={handleRecordRefund}
                className="w-full justify-center bg-gray-900 hover:bg-black text-white font-bold text-xs h-10 shadow-xs"
              >
                Record Supplier Refund Received ({money(row.returnCredit)})
              </Button>
            </div>
          ) : isReturnedUnpaid ? (
            <div className="rounded-xl border border-gray-300 bg-gray-100 p-3.5 text-center space-y-1">
              <div className="inline-flex items-center gap-1 text-gray-900 font-bold text-xs">
                <ShieldCheck className="w-4 h-4 text-gray-700" />
                <span>INVOICE CLEARED BY RETURN</span>
              </div>
              <p className="text-[11px] text-gray-600">
                All goods were returned prior to payment. No balance is owed or was paid.
              </p>
            </div>
          ) : settled ? (
            <div className="rounded-xl border border-gray-900 bg-gray-900 p-3.5 text-center space-y-1">
              <div className="inline-flex items-center gap-1 text-white font-bold text-xs">
                <CheckCircle2 className="w-4 h-4 text-white" />
                <span>FULLY SETTLED & RECONCILED</span>
              </div>
              <p className="text-[11px] text-gray-300">
                Invoice is paid in full. Zero remaining balance.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-gray-900">Record Payment / Installment</p>
                {row.balance > 0 && (
                  <button
                    type="button"
                    onClick={() => setAmount(String(row.balance))}
                    className="text-[11px] font-semibold text-gray-900 hover:text-black underline"
                  >
                    Pay Full Balance ({money(row.balance)})
                  </button>
                )}
              </div>

              {/* ---------- 3 fields, single row, same components ---------- */}
              <div className="flex items-end gap-3">
                <div className="flex-1">
                  <DateField value={date} onChange={setDate} placeholder="Payment date" ariaLabel="Payment date" />
                </div>
                <div className="flex-1">
                  <Input
                    type="number"
                    min={0}
                    max={row.balance}
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={`Up to ${money(row.balance)}`}
                    aria-label="Payment amount"
                  />
                </div>
                <div className="flex-1">
                  <Input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Cash / Cheque # / IBFT / Reference"
                    aria-label="Note or reference"
                  />
                </div>
              </div>

              {amount !== '' && !valid && (
                <p className="flex items-center gap-1.5 text-[10px] font-medium text-black">
                  <Minus className="h-3 w-3 shrink-0" />
                  Amount must be between {getCurrency().symbol} 0.01 and {money(row.balance)}.
                </p>
              )}

              <Button
                onClick={generate}
                disabled={!valid}
                className="w-full justify-center bg-black hover:bg-gray-900 text-white font-bold text-[11px] h-10 shadow-xs"
                type="button"
              >
                Record Payment {valid ? `— ${money(parsed)}` : ''}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------ Create PO --------------------------------- */

interface Prefill { item: InventoryItem; qty: number }

export function CreatePOModal({ onClose, prefill, supplierId: initialSupplierId }: { onClose: () => void; prefill?: Prefill; supplierId?: number }) {
  const suppliers = useSuppliers().filter((s) => s.active);
  const items = useInventoryItems();
  // Subscribe to the live batch ledger so PO lines default to the price of the
  // lot we're consuming right now (in-use FIFO cost), matching Restock/Adjust.
  const batches = useBatches();
  // Subscribe so the credit check re-derives when balances change elsewhere.
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const toast = useToast();
  const [supplierId, setSupplierId] = useState<number>(
    initialSupplierId ?? prefill?.item.preferredSupplierId ?? suppliers[0]?.id ?? 0,
  );
  const [lines, setLines] = useState<{ itemId: number; qty: number; unitCost: number }[]>(
    prefill ? [{ itemId: prefill.item.id, qty: prefill.qty, unitCost: fifoNextUnitCost(batches, prefill.item.id, prefill.item.unitCost) }] : [],
  );
  const [expected, setExpected] = useState('');
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [approved, setApproved] = useState(false);

  const addItem = (item: InventoryItem) => {
    if (lines.some((l) => l.itemId === item.id)) return;
    setLines((prev) => [...prev, { itemId: item.id, qty: Math.max(1, item.parLevel - item.currentStock), unitCost: fifoNextUnitCost(batches, item.id, item.unitCost) }]);
    setSearch('');
  };
  const total = lines.reduce((s, l) => s + l.qty * l.unitCost, 0);
  const results = search.trim() ? items.filter((i) => i.name.toLowerCase().includes(search.toLowerCase()) && !lines.some((l) => l.itemId === i.id)).slice(0, 6) : [];

  // Credit-limit check before the PO can be confirmed. Re-derived on every
  // supplier/line change (and whenever balances change in the store).
  const credit = useMemo(
    () => (supplierId ? checkCredit(supplierId, total) : null),
    [supplierId, total, expenses, payments, suppliers],
  );
  // An over-limit PO is blocked from being sent until the owner approves it.
  const blocked = !!credit?.overLimit && !approved;

  const submit = (status: 'Draft' | 'Sent') => {
    if (!supplierId || lines.length === 0) return;
    if (status === 'Sent' && blocked) return;
    createPurchaseOrder({
      supplierId,
      expectedDelivery: expected || 'TBD',
      notes: credit?.overLimit && approved ? `${notes}${notes ? '\n' : ''}[Owner-approved over credit limit]` : notes,
      status,
      items: lines.map((l) => ({ itemId: l.itemId, itemName: items.find((i) => i.id === l.itemId)!.name, qtyOrdered: l.qty, unitCost: l.unitCost })),
    });
    toast.push(status === 'Sent' ? 'Purchase order sent' : 'Draft saved');
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Create Purchase Order"
      maxWidth="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={() => submit('Draft')} disabled={!supplierId || lines.length === 0}>Save Draft</Button>
          <Button onClick={() => submit('Sent')} disabled={!supplierId || lines.length === 0 || blocked}>
            {credit?.overLimit ? (approved ? 'Approve & Send' : 'Send Now') : 'Send Now'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <FieldLabel>Supplier</FieldLabel>
          <Select value={supplierId} onChange={(e) => { setSupplierId(Number(e.target.value)); setApproved(false); }}>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </div>

        {credit && !credit.unlimited && (credit.nearLimit || credit.overLimit) && (
          <div className={`flex flex-col gap-2 rounded-xl border p-3 ${credit.overLimit ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'}`}>
            <div className="flex items-start gap-2">
              <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${credit.overLimit ? 'text-red-500' : 'text-amber-500'}`} />
              <div className="text-[13px]">
                <p className={`font-normal ${credit.overLimit ? 'text-red-700' : 'text-amber-700'}`}>
                  {credit.overLimit ? 'Credit limit exceeded' : 'Approaching credit limit'}
                </p>
                <p className={credit.overLimit ? 'text-red-600' : 'text-amber-700'}>
                  Outstanding {money(credit.outstanding)} + this PO {money(credit.poAmount)} = {money(credit.projected)} vs limit {money(credit.creditLimit)} ({Math.round(credit.utilization * 100)}%).
                </p>
              </div>
            </div>
            {credit.overLimit && (
              <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-white/70 px-2.5 py-2 text-[13px] font-normal text-red-700">
                <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} className="h-4 w-4 accent-red-600" />
                Owner approval to place this order over the credit limit
              </label>
            )}
          </div>
        )}

        <div>
          <FieldLabel>Add Items</FieldLabel>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search inventory..." className="pl-9" />
            {results.length > 0 && (
              <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
                {results.map((i) => (
                  <button key={i.id} onClick={() => addItem(i)} className="flex w-full items-center justify-between px-3 py-2 text-left text-[13px] hover:bg-gray-50">
                    <span className="font-normal text-gray-900">{i.name}</span>
                    <span className="text-[13px] text-gray-400">{money(fifoNextUnitCost(batches, i.id, i.unitCost))}/{i.unit}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {lines.length > 0 && (
          <div className="rounded-xl border border-gray-200">
            {lines.map((l) => {
              const item = items.find((i) => i.id === l.itemId)!;
              return (
                <div key={l.itemId} className="flex items-center gap-2 border-b border-gray-100 px-3 py-2 last:border-0">
                  <span className="flex-1 text-[13px] font-normal text-gray-900">{item.name}</span>
                  <input type="number" value={l.qty} onChange={(e) => setLines((p) => p.map((x) => x.itemId === l.itemId ? { ...x, qty: Number(e.target.value) } : x))} className="w-16 rounded-lg border border-gray-200 px-2 py-1 text-center text-[13px]" />
                  <input type="number" value={l.unitCost} onChange={(e) => setLines((p) => p.map((x) => x.itemId === l.itemId ? { ...x, unitCost: Number(e.target.value) } : x))} className="w-20 rounded-lg border border-gray-200 px-2 py-1 text-center text-[13px]" />
                  <span className="w-24 text-right text-[13px] font-normal tabular-nums text-gray-900">{money(l.qty * l.unitCost)}</span>
                  <IconButton label="Remove" onClick={() => setLines((p) => p.filter((x) => x.itemId !== l.itemId))}><Trash2 className="h-4 w-4" /></IconButton>
                </div>
              );
            })}
            <div className="flex items-center justify-between px-3 py-2.5">
              <span className="text-[13px] font-normal uppercase tracking-widest text-gray-500">PO Total</span>
              <span className="text-[13px] font-normal text-gray-900 tabular-nums">{money(total)}</span>
            </div>
          </div>
        )}

        <div>
          <FieldLabel>Expected Delivery</FieldLabel>
          <Input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} />
        </div>
        <div>
          <FieldLabel>Notes</FieldLabel>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional..." />
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------ Receive PO -------------------------------- */

/* ------------------------- §20 Receiving interface ------------------------ */

/** One editable receiving line on the §20 worksheet. Accepted + Damaged both
 *  enter stock (the GRN); Rejected units are refused at the door and never
 *  stocked. Every other column is derived from these three inputs. */
type RecvLine = { itemId: number; accepted: number; damaged: number; rejected: number };

const RECV_COLS = [
  'Item', 'Outstanding', 'Accepted', 'Damaged', 'Rejected', 'Receiving Now', 'Variance', 'Status',
];

export function ReceivePOModal({ po, focusItemId, onClose }: { po: PurchaseOrder; focusItemId?: number; onClose: () => void }) {
  const toast = useToast();
  const suppliers = useSuppliers();
  const restocks = useRestockRequests();
  const receipts = useReceipts();
  const batches = useBatches();
  const supplierName = suppliers.find((s) => s.id === po.supplierId)?.name ?? '—';

  // When opened from a specific procurement row, receive only that item.
  // The PO-level "Receive Goods" action (no focus) still shows every line.
  const poItems = focusItemId != null ? po.items.filter((it) => it.itemId === focusItemId) : po.items;

  // Editing quantities default to the outstanding demand as fully accepted.
  const [lines, setLines] = useState<RecvLine[]>(
    poItems.map((it) => ({
      itemId: it.itemId,
      accepted: Math.max(0, +(it.qtyOrdered - it.qtyReceived - (it.qtyCancelled ?? 0)).toFixed(2)),
      damaged: 0,
      rejected: 0,
    })),
  );
  const [notes, setNotes] = useState('');
  const [receivedBy, setReceivedBy] = useState(actorName());

  // Apply a patch. Quantities are only floored at 0 — the supplier may deliver
  // less than ordered (short) or more than ordered (over), so we never cap the
  // total at the outstanding quantity. Over/short is surfaced in the status
  // column instead of being silently trimmed.
  const set = (itemId: number, patch: Partial<RecvLine>) =>
    setLines((p) =>
      p.map((x) => {
        if (x.itemId !== itemId) return x;
        const next = { ...x, ...patch };
        next.accepted = Math.max(0, next.accepted);
        next.damaged = Math.max(0, next.damaged);
        next.rejected = Math.max(0, next.rejected);
        return next;
      }),
    );
  const num = (v: string) => Math.max(0, Number(v) || 0);

  // Per-line receiving maths. §20 columns are all derived here.
  const detail = poItems.map((it) => {
    const line = lines.find((l) => l.itemId === it.itemId)!;
    const restock = restocks.find((r) => r.id === po.restockRequestId && r.itemId === it.itemId);
    const demand = restock?.qtyRequested ?? it.qtyOrdered;
    const prevReceived = +it.qtyReceived.toFixed(2);
    const outstanding = Math.max(0, +(it.qtyOrdered - it.qtyReceived - (it.qtyCancelled ?? 0)).toFixed(2));
    const accepted = line.accepted;
    const damaged = line.damaged;
    const rejected = line.rejected;
    // Only ACCEPTED units enter usable inventory and fulfil the order.
    // Damaged + rejected are physically handled but quarantined/returned, so
    // they never enter stock and they keep the PO line open (supplier owes them).
    const intoStock = +accepted.toFixed(2);                    // enters the GRN/batch
    const quarantined = +(damaged + rejected).toFixed(2);      // handled but not stocked
    const receivingNow = +(accepted + damaged + rejected).toFixed(2); // physically delivered
    const totalReceived = intoStock;
    // Outstanding balance the supplier still owes — only accepted units close it,
    // so damaged/rejected units leave the line partially open for replacements.
    const pending = Math.max(0, +(outstanding - accepted).toFixed(2));
    // Fulfilment variance: accepted vs what was outstanding.
    //   − short  = supplier fulfilled fewer usable units than ordered
    //   + over   = supplier delivered more usable units than ordered
    const variance = +(accepted - outstanding).toFixed(2);
    const overDelivered = Math.max(0, +(receivingNow - outstanding).toFixed(2)); // total shipped beyond order
    const cond: 'Good' | 'Damaged' = damaged > 0 ? 'Damaged' : 'Good';
    const status: 'nothing' | 'short' | 'exact' | 'over' =
      receivingNow <= 0 ? 'nothing' : variance > 0 ? 'over' : variance < 0 ? 'short' : 'exact';
    return { it, line, demand, prevReceived, outstanding, accepted, damaged, rejected, intoStock, quarantined, receivingNow, totalReceived, pending, variance, overDelivered, cond, status };
  });

  const anyReceiving = detail.some((d) => d.intoStock > 0);
  const anyRejected = detail.some((d) => d.rejected > 0);
  const anyPending = detail.some((d) => d.pending > 0);
  const anyOver = detail.some((d) => d.variance > 0);
  const anyPosted = receipts.some((r) => r.poId === po.id);
  // A receipt can be saved whenever units were physically handled — including a
  // delivery that was entirely damaged/rejected (records the bad delivery even
  // though nothing entered usable stock).
  const canSave = detail.some((d) => d.receivingNow > 0);
  // §9 — nothing arrived at all (no accepted, damaged or rejected units).
  const nothingReceived = detail.every((d) => d.receivingNow <= 0);

  // Roll-up analysis of the receiving worksheet above.
  const summary = {
    accepted: +detail.reduce((s, d) => s + d.accepted, 0).toFixed(2),
    damaged: +detail.reduce((s, d) => s + d.damaged, 0).toFixed(2),
    rejected: +detail.reduce((s, d) => s + d.rejected, 0).toFixed(2),
    intoStock: +detail.reduce((s, d) => s + d.intoStock, 0).toFixed(2),
    outstanding: +detail.reduce((s, d) => s + d.outstanding, 0).toFixed(2),
    exactLines: detail.filter((d) => d.status === 'exact').length,
    shortLines: detail.filter((d) => d.status === 'short').length,
    overLines: detail.filter((d) => d.status === 'over').length,
  };
  const fulfillPct = summary.outstanding > 0
    ? Math.min(100, Math.round((summary.intoStock / summary.outstanding) * 100))
    : 0;

  // --- Actions -------------------------------------------------------------
  const buildItems = () =>
    detail
      .filter((d) => d.receivingNow > 0)
      .map((d) => ({
        itemId: d.it.itemId,
        itemName: d.it.itemName,
        qtyReceived: d.receivingNow,     // total arriving quantity: receiveGoods routes intoStock to inventory and qtyRejected to quarantine
        qtyRejected: d.quarantined,     // damaged + rejected, kept out of stock
        unitCost: d.it.unitCost,
        condition: d.cond,
      }));

  const confirmGRN = (partial = false) => {
    if (!canSave) return;
    receiveGoods({
      poId: po.id,
      supplierId: po.supplierId,
      dateReceived: new Date().toISOString().slice(0, 10),
      receivedBy,
      notes,
      items: buildItems(),
    });
    const shorts = detail.filter((d) => d.status === 'short').length;
    const overs = detail.filter((d) => d.status === 'over').length;
    const tag = partial ? ' (partial receipt)' : shorts || overs ? ` (${[shorts && `${shorts} short`, overs && `${overs} over`].filter(Boolean).join(', ')})` : '';
    toast.push(`GRN confirmed for ${po.poNumber}${tag}`);
    onClose();
  };

  const cell = 'whitespace-nowrap px-2.5 py-2 text-center text-[12px] font-normal tabular-nums';
  const qtyInput = 'w-14 rounded-md border border-gray-200 px-1.5 py-1 text-center text-[13px] tabular-nums outline-none focus:border-gray-400';

  return (
    <Modal
      open
      onClose={onClose}
      title="Goods Receiving"
      icon={<Archive className="h-5 w-5" />}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => confirmGRN(false)} disabled={!canSave}>Confirm Receipt</Button>
        </div>
      }
    >
      <div className="flex h-full flex-col gap-4">
        {/* Header summary */}
        <div className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-gradient-to-r from-gray-50 to-white px-3 py-2.5 shadow-sm">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-black text-[13px] font-normal uppercase text-white">
              {supplierName
                .split(' ')
                .filter(Boolean)
                .slice(0, 2)
                .map((w) => w[0])
                .join('')}
            </div>
            <div className="flex min-w-0 flex-col">
              <span className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Supplier</span>
              <span className="truncate text-[13px] font-normal text-gray-900">{supplierName}</span>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Badge className={`${PO_BADGE[po.status]} w-28 justify-center !px-1 !py-1 text-[12px]`}>{po.status}</Badge>
            <span className="font-mono text-[13px] text-gray-500">{po.poNumber}</span>
          </div>
        </div>

        {/* Receiving worksheet — core columns only */}
        <div className="inv-no-scrollbar overflow-x-auto rounded-xl border border-gray-200">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-black text-[12px] font-normal text-white">
                {RECV_COLS.map((h) => (
                  <th key={h} className={`text-[12px] font-normal whitespace-nowrap px-2.5 py-2.5 ${h === 'Item' ? 'text-left' : 'text-center'}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {detail.map((d) => (
                <tr key={d.it.itemId} className="border-b border-gray-100 last:border-0">
                  <td className="text-[13px] font-normal whitespace-nowrap px-2.5 py-2 text-left text-[13px] text-gray-900">{d.it.itemName}</td>
                  <td className={`text-[13px] font-normal ${cell} text-gray-900`}>{d.outstanding}</td>
                  <td className={cell}>
                    <div className="flex items-center justify-center">
                      <div className="flex items-center rounded-lg border border-gray-200 bg-white">
                        <button
                          type="button"
                          disabled={d.accepted <= 0}
                          onClick={() => set(d.it.itemId, { accepted: Math.max(0, d.accepted - 1) })}
                          className="flex h-6 w-6 items-center justify-center rounded-l-lg text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
                          aria-label={`Decrease accepted for ${d.it.itemName}`}
                        >
                          <Minus className="h-2.5 w-2.5" strokeWidth={2.5} />
                        </button>
                        <input
                          type="number"
                          min={0}
                          value={d.accepted}
                          onChange={(e) => set(d.it.itemId, { accepted: num(e.target.value) })}
                          className="h-6 w-10 border-x border-gray-200 text-center text-[13px] tabular-nums focus:outline-none focus:ring-2 focus:ring-inset focus:ring-gray-300 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          aria-label={`Accepted for ${d.it.itemName}`}
                        />
                        <button
                          type="button"
                          onClick={() => set(d.it.itemId, { accepted: d.accepted + 1 })}
                          className="flex h-6 w-6 items-center justify-center rounded-r-lg text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
                          aria-label={`Increase accepted for ${d.it.itemName}`}
                        >
                          <Plus className="h-2.5 w-2.5" strokeWidth={2.5} />
                        </button>
                      </div>
                    </div>
                  </td>
                  <td className={cell}>
                    <div className="flex items-center justify-center">
                      <div className="flex items-center rounded-lg border border-gray-200 bg-white">
                        <button
                          type="button"
                          disabled={d.damaged <= 0}
                          onClick={() => set(d.it.itemId, { damaged: Math.max(0, d.damaged - 1) })}
                          className="flex h-6 w-6 items-center justify-center rounded-l-lg text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
                          aria-label={`Decrease damaged for ${d.it.itemName}`}
                        >
                          <Minus className="h-2.5 w-2.5" strokeWidth={2.5} />
                        </button>
                        <input
                          type="number"
                          min={0}
                          value={d.damaged}
                          onChange={(e) => set(d.it.itemId, { damaged: num(e.target.value) })}
                          className="h-6 w-10 border-x border-gray-200 text-center text-[13px] tabular-nums focus:outline-none focus:ring-2 focus:ring-inset focus:ring-gray-300 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          aria-label={`Damaged for ${d.it.itemName}`}
                        />
                        <button
                          type="button"
                          onClick={() => set(d.it.itemId, { damaged: d.damaged + 1 })}
                          className="flex h-6 w-6 items-center justify-center rounded-r-lg text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
                          aria-label={`Increase damaged for ${d.it.itemName}`}
                        >
                          <Plus className="h-2.5 w-2.5" strokeWidth={2.5} />
                        </button>
                      </div>
                    </div>
                  </td>
                  <td className={cell}>
                    <div className="flex items-center justify-center">
                      <div className="flex items-center rounded-lg border border-gray-200 bg-white">
                        <button
                          type="button"
                          disabled={d.rejected <= 0}
                          onClick={() => set(d.it.itemId, { rejected: Math.max(0, d.rejected - 1) })}
                          className="flex h-6 w-6 items-center justify-center rounded-l-lg text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
                          aria-label={`Decrease rejected for ${d.it.itemName}`}
                        >
                          <Minus className="h-2.5 w-2.5" strokeWidth={2.5} />
                        </button>
                        <input
                          type="number"
                          min={0}
                          value={d.rejected}
                          onChange={(e) => set(d.it.itemId, { rejected: num(e.target.value) })}
                          className="h-6 w-10 border-x border-gray-200 text-center text-[13px] tabular-nums focus:outline-none focus:ring-2 focus:ring-inset focus:ring-gray-300 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          aria-label={`Rejected for ${d.it.itemName}`}
                        />
                        <button
                          type="button"
                          onClick={() => set(d.it.itemId, { rejected: d.rejected + 1 })}
                          className="flex h-6 w-6 items-center justify-center rounded-r-lg text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
                          aria-label={`Increase rejected for ${d.it.itemName}`}
                        >
                          <Plus className="h-2.5 w-2.5" strokeWidth={2.5} />
                        </button>
                      </div>
                    </div>
                  </td>
                  <td className={`text-[13px] font-normal ${cell} text-gray-900`}>{d.receivingNow}</td>
                  <td className={`text-[13px] font-normal ${cell} ${d.variance > 0 ? 'text-blue-600' : d.variance < 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                    {d.variance > 0 ? `+${d.variance}` : d.variance}
                  </td>
                  <td className={cell}>
                    <div className="flex flex-col items-center gap-0.5">
                      {d.status === 'nothing' ? (
                        <span className="text-[13px] font-normal text-gray-400">Nothing Received</span>
                      ) : d.status === 'short' ? (
                        <span className="text-[13px] font-normal text-amber-600">−{Math.abs(d.variance)} Short</span>
                      ) : d.status === 'over' ? (
                        <span className="text-[13px] font-normal text-blue-600">+{d.variance} Over</span>
                      ) : (
                        <span className="text-[13px] font-normal text-emerald-600">Exact</span>
                      )}
                      {d.quarantined > 0 && d.status !== 'nothing' && (
                        <span
                          className="text-[13px] font-normal text-gray-400"
                          title={`${d.damaged} damaged + ${d.rejected} rejected held out of stock — supplier still owes these`}
                        >
                          {d.quarantined} not stocked
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Analysis — roll-up of the worksheet above */}
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-3 py-2">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Receiving Analysis</span>
            <span className="font-mono text-[11px] font-semibold tabular-nums text-gray-900">
              {summary.intoStock}/{summary.outstanding} units
            </span>
          </div>

          <div className="p-3">
            {/* Fulfilment bar */}
            <div className="mb-4">
              <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                <span>Fulfilment</span>
                <span className="tabular-nums text-gray-900">{fulfillPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                <div
                  className="h-full rounded-full bg-black transition-all"
                  style={{ width: `${fulfillPct}%` }}
                />
              </div>
            </div>

            {/* Unit disposition */}
            <div className="grid grid-cols-4 divide-x divide-gray-100 rounded-lg border border-gray-100">
              <div className="px-3 py-2">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400">Accepted</span>
                <span className="text-base font-bold tabular-nums text-gray-900">{summary.accepted}</span>
              </div>
              <div className="px-3 py-2">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400">Damaged</span>
                <span className="text-base font-bold tabular-nums text-gray-900">{summary.damaged}</span>
              </div>
              <div className="px-3 py-2">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400">Rejected</span>
                <span className="text-base font-bold tabular-nums text-gray-900">{summary.rejected}</span>
              </div>
              <div className="px-3 py-2">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400">Outstanding</span>
                <span className="text-base font-bold tabular-nums text-gray-900">{summary.outstanding}</span>
              </div>
            </div>

            {/* Line status breakdown */}
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-gray-100 pt-3 text-[11px] font-medium text-gray-500">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Lines</span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-black" />
                <span className="tabular-nums text-gray-900">{summary.exactLines}</span> exact
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-gray-400" />
                <span className="tabular-nums text-gray-900">{summary.shortLines}</span> short
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full border border-gray-400 bg-white" />
                <span className="tabular-nums text-gray-900">{summary.overLines}</span> over
              </span>
            </div>
          </div>
        </div>

        {nothingReceived && (
          <div className="flex gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <PackageX className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <p className="text-xs leading-relaxed text-amber-800">
              Every line is zero, so no receipt is confirmed and
              <span className="font-medium"> {po.poNumber} stays pending</span>.
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <FieldLabel>Received By</FieldLabel>
            <Input value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} />
          </div>
          <div>
            <FieldLabel>Notes</FieldLabel>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional..." />
          </div>
        </div>
      </div>
    </Modal>
  );
}

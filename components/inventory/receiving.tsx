'use client';

import { useMemo, useState } from 'react';
import {
  Archive,
  Eye,
  Printer,
  Plus,
  Search,
  PackageX,
  TriangleAlert,
  ClipboardList,
  History,
  FileText,
  Boxes,
  RotateCcw,
  Pencil,
  Undo2,
  Scissors,
  X,
  ClipboardCheck,
  Import,
} from 'lucide-react';
import {
  useReceipts,
  useSuppliers,
  usePurchaseOrders,
  useInventoryItems,
  useDeliveryAttempts,
  useBatches,
  useRestockRequests,
  useSupplierReturns,
  receiveGoods,
  recordDeliveryAttempt,
  correctReceipt,
  returnToSupplier,
  closePOLineShortfall,
  createShortfallPO,
  batchReturnableQty,
  receiptPayable,
  receiptLineAccepted,
  useReceiptSettlements,
  type ReceivingLog,
  type DeliveryAttempt,
  type PurchaseOrder,
  type POItem,
} from '@/lib/inventory-store';
import { actorName } from '@/lib/session-store';
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyPanel,
  FieldLabel,
  IconButton,
  Input,
  Modal,
  Select,
  Textarea,
  Toggle,
  CONDITION_BADGE,
  PO_BADGE,
  money,
  useToast,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';

const today = () => new Date().toISOString().slice(0, 10);

/* -------------------------------------------------------------------------- */
/*  §20 worksheet math — one place that turns a PO line + the keyed-in         */
/*  receiving figures into every derived column the interface shows.           */
/* -------------------------------------------------------------------------- */

interface LineEntry {
  now: number; // Receiving Now (gross units that turned up for this line)
  damaged: number; // of `now`, how many arrived damaged (flags the batch)
  rejected: number; // of `now`, how many were refused at the door (never stocked)
  expiry: string; // lot expiry for the accepted batch
  /**
   * Spec §3 — landed price per unit actually charged on this delivery. Editable
   * per line; `undefined` means "use the PO's ordered unit cost as the default".
   * Feeds the reconciled actual amount (accepted × price) and the stock batch.
   */
  price?: number;
}

const emptyEntry = (): LineEntry => ({ now: 0, damaged: 0, rejected: 0, expiry: '', price: undefined });

type LineStatus = 'Nothing Received' | 'Short' | 'Exact' | 'Over' | 'Complete' | 'Partial';

interface DerivedLine {
  it: POItem;
  demand: number;
  ordered: number;
  prevReceived: number;
  cancelled: number;
  outstanding: number;
  now: number;
  accepted: number;
  damaged: number;
  rejected: number;
  totalReceived: number;
  pending: number;
  variance: number;
  /** Landed price per unit used for this line (entered price, or PO default). */
  unitCost: number;
  /**
   * Spec §4 — reconciled actual amount for this line = accepted × unitCost.
   * A short delivery naturally subtracts the shortfall (fewer units × price);
   * an over-receipt naturally adds the surplus (extra units × price).
   */
  actualAmount: number;
  /** Ordered baseline value (ordered × price), for the adjustment display. */
  orderedAmount: number;
  /** Signed adjustment vs the ordered baseline (variance × price). */
  amountAdjustment: number;
  condition: 'Good' | 'Damaged';
  status: LineStatus;
}

function deriveLine(it: POItem, entry: LineEntry, demand: number): DerivedLine {
  const ordered = it.qtyOrdered;
  const prevReceived = it.qtyReceived;
  const cancelled = it.qtyCancelled ?? 0;
  const outstanding = Math.max(0, +(ordered - prevReceived - cancelled).toFixed(2));
  const now = Math.max(0, entry.now || 0);
  const rejected = Math.min(Math.max(0, entry.rejected || 0), now);
  const damaged = Math.min(Math.max(0, entry.damaged || 0), now);
  const accepted = +Math.max(0, now - rejected).toFixed(2);
  const totalReceived = +(prevReceived + accepted).toFixed(2);
  const pending = Math.max(0, +(ordered - totalReceived - cancelled).toFixed(2));
  const variance = +(totalReceived - ordered).toFixed(2);
  const unitCost = entry.price != null && entry.price >= 0 ? entry.price : it.unitCost;
  const actualAmount = +(accepted * unitCost).toFixed(2);
  const orderedAmount = +(ordered * unitCost).toFixed(2);
  const amountAdjustment = +(variance * unitCost).toFixed(2);

  let status: LineStatus;
  if (accepted === 0 && prevReceived === 0) status = 'Nothing Received';
  else if (variance > 0) status = 'Over';
  else if (pending === 0) status = variance === 0 && accepted > 0 && prevReceived === 0 ? 'Exact' : 'Complete';
  else if (accepted > 0 && variance < 0) status = 'Short';
  else status = 'Partial';

  return {
    it,
    demand,
    ordered,
    prevReceived,
    cancelled,
    outstanding,
    now,
    accepted,
    damaged,
    rejected,
    totalReceived,
    pending,
    variance,
    unitCost,
    actualAmount,
    orderedAmount,
    amountAdjustment,
    condition: damaged > 0 ? 'Damaged' : 'Good',
    status,
  };
}

/* Shared column widths for the receipt-history table (fixed header + body). */
const REC_COL_WIDTHS = [130, 100, 180, 100, 220, 120, 140, 100];
const REC_TABLE_MIN_WIDTH = REC_COL_WIDTHS.reduce((a, b) => a + b, 0);
function ReceivingColGroup() {
  return (
    <colgroup>
      {REC_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

/* -------------------------------------------------------------------------- */
/*  Root                                                                       */
/* -------------------------------------------------------------------------- */

export default function Receiving() {
  const receipts = useReceipts();
  const suppliers = useSuppliers();
  const pos = usePurchaseOrders();
  const attempts = useDeliveryAttempts();
  const returns = useSupplierReturns();

  const [tab, setTab] = useState<'receive' | 'history'>('receive');
  const [worksheetLine, setWorksheetLine] = useState<{ poId: number; itemId: number } | null>(null);
  const [detail, setDetail] = useState<ReceivingLog | null>(null);
  const [showAttempts, setShowAttempts] = useState(false);
  const [directReceive, setDirectReceive] = useState(false);
  const [query, setQuery] = useState('');

  const supplierName = (id: number) => suppliers.find((s) => s.id === id)?.name ?? '—';
  const poNumber = (id: number | null) => (id ? pos.find((p) => p.id === id)?.poNumber ?? 'Direct' : 'Direct');

  // POs that still have goods outstanding — the receiving queue.
  const openPOs = useMemo(
    () =>
      pos.filter(
        (p) =>
          ['Sent', 'Acknowledged', 'Partially Received'].includes(p.status) &&
          p.items.some((it) => it.qtyOrdered - it.qtyReceived - (it.qtyCancelled ?? 0) > 0),
      ),
    [pos],
  );

  const filteredPOs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return openPOs;
    return openPOs.filter(
      (p) => p.poNumber.toLowerCase().includes(q) || supplierName(p.supplierId).toLowerCase().includes(q),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPOs, query, suppliers]);

  const filteredReceipts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return receipts;
    return receipts.filter(
      (r) =>
        r.receiptNumber.toLowerCase().includes(q) ||
        supplierName(r.supplierId).toLowerCase().includes(q) ||
        poNumber(r.poId).toLowerCase().includes(q),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipts, query, suppliers, pos]);

  const summary = useMemo(() => {
    const damaged = receipts.reduce((s, r) => s + r.items.filter((i) => i.condition === 'Damaged').length, 0);
    // Received value = the canonical billed payable (accepted units, damaged-aware),
    // consistent with what each GRN actually adds to its supplier's balance.
    const value = receipts.reduce((s, r) => s + receiptPayable(r), 0);
    return { open: openPOs.length, receipts: receipts.length, damaged, value };
  }, [receipts, openPOs]);

  const activePO = worksheetLine != null ? pos.find((p) => p.id === worksheetLine.poId) ?? null : null;
  // The single line whose own receive popup is open — never expose sibling lines.
  const activeLineExists =
    activePO != null && activePO.items.some((it) => it.itemId === worksheetLine!.itemId);

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Awaiting Receipt" value={String(summary.open)} delta="" positive={summary.open === 0} hint="Open purchase orders" icon={ClipboardList} />
        <StatCard label="Total Receipts" value={String(summary.receipts)} delta="" positive hint="All GRNs logged" icon={Archive} />
        <StatCard label="Damaged Lines" value={String(summary.damaged)} delta="" positive={summary.damaged === 0} hint="Flagged on receipt" />
        <StatCard label="Received Value" value={money(summary.value)} delta="" positive hint="Total goods value" />
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5">
          <button
            onClick={() => setTab('receive')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${tab === 'receive' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            To Receive
            {openPOs.length > 0 && (
              <span className="ml-0.5 inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-gray-900 px-1 text-[10px] font-bold text-white">{openPOs.length}</span>
            )}
          </button>
          <button
            onClick={() => setTab('history')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${tab === 'history' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
          >
            <History className="h-3.5 w-3.5" />
            Receipt History
          </button>
        </div>
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tab === 'receive' ? 'Search open PO or supplier...' : 'Search receipt, PO or supplier...'}
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        <Button variant="secondary" onClick={() => setShowAttempts(true)}>
          <PackageX className="h-3.5 w-3.5" />
          Delivery Attempts
          {attempts.length > 0 && (
            <span className="ml-1 inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-gray-900 px-1.5 text-[11px] font-semibold text-white">{attempts.length}</span>
          )}
        </Button>
        <Button variant="secondary" onClick={() => setDirectReceive(true)}>
          <Plus className="h-3.5 w-3.5" />
          Direct Receive
        </Button>
      </div>

      {tab === 'receive' ? (
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="inv-scroll min-h-0 flex-1 overflow-y-auto">
            {filteredPOs.length === 0 ? (
              <EmptyPanel icon={ClipboardCheck} title={openPOs.length === 0 ? 'Nothing awaiting receipt' : 'No open POs match your search'} hint="Confirmed and sent purchase orders with outstanding quantity show up here to receive against." />
            ) : (
              <ul className="divide-y divide-gray-100">
                {filteredPOs.flatMap((p) =>
                  // One row per outstanding LINE — every item gets its own receive
                  // popup, even when several lines share the same PO/supplier.
                  p.items
                    .filter((it) => it.qtyOrdered - it.qtyReceived - (it.qtyCancelled ?? 0) > 0)
                    .map((it) => {
                      const outstanding = Math.max(0, it.qtyOrdered - it.qtyReceived - (it.qtyCancelled ?? 0));
                      return (
                        <li key={`${p.id}-${it.itemId}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-gray-50/60">
                          <div className="min-w-[10rem] flex-1">
                            <p className="text-sm font-semibold text-gray-900">{it.itemName}</p>
                            <div className="mt-0.5 flex items-center gap-2">
                              <span className="font-mono text-[11px] text-gray-500">{p.poNumber}</span>
                              <Badge className={PO_BADGE[p.status]}>{p.status}</Badge>
                              {p.overReceived && <Badge className="bg-orange-100 text-orange-700">Over</Badge>}
                              <span className="text-[11px] text-gray-400">{supplierName(p.supplierId)}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-5 text-xs tabular-nums text-gray-500">
                            <span>Ordered <strong className="text-gray-900">{it.qtyOrdered}</strong></span>
                            <span>Received <strong className="text-gray-900">{it.qtyReceived}</strong></span>
                            <span>Outstanding <strong className="text-amber-600">{outstanding}</strong></span>
                          </div>
                          <Button onClick={() => setWorksheetLine({ poId: p.id, itemId: it.itemId })}>
                            <Import className="h-3.5 w-3.5" />
                            Receive Item
                          </Button>
                        </li>
                      );
                    }),
                )}
              </ul>
            )}
          </div>
        </Card>
      ) : (
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden">
            <table className="w-full table-fixed border-collapse text-sm" style={{ minWidth: REC_TABLE_MIN_WIDTH }}>
              <ReceivingColGroup />
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[13px] font-normal text-white/90 shadow-sm">
                  {['Receipt', 'PO', 'Supplier', 'Date', 'Items', 'Condition', 'Received By', 'Actions'].map((h) => (
                    <th key={h} className={`text-[11px] font-normal whitespace-nowrap px-3 py-3 ${h === 'Actions' ? 'text-right' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
            </table>
            <div className="inv-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={{ minWidth: REC_TABLE_MIN_WIDTH }}>
              <table className="w-full table-fixed border-collapse text-sm" style={{ minWidth: REC_TABLE_MIN_WIDTH }}>
                <ReceivingColGroup />
                <tbody>
                  {filteredReceipts.map((r) => (
                    <tr key={r.id} className="group border-b border-gray-100 last:border-0 hover:bg-gray-50/60">
                      <td className="text-[13px] font-normal px-3 py-2.5 font-mono text-[13px] text-gray-500">{r.receiptNumber}</td>
                      <td className="text-[13px] font-normal px-3 py-2.5 text-gray-500">{poNumber(r.poId)}</td>
                      <td className="text-[13px] font-normal px-3 py-2.5 text-gray-900">{supplierName(r.supplierId)}</td>
                      <td className="text-[13px] font-normal px-3 py-2.5 text-gray-500">{r.dateReceived}</td>
                      <td className="text-[13px] font-normal px-3 py-2.5 text-gray-600">
                        <ul className="flex flex-col gap-0.5">
                          {r.items.map((it) => (
                            <li key={it.itemId} className="flex items-center justify-between gap-2 tabular-nums">
                              <span className="truncate">{it.itemName}</span>
                              <span className="shrink-0 text-gray-400">x{it.qtyReceived}</span>
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td className="text-[13px] font-normal px-3 py-2.5">
                        <span className="flex items-center gap-1">
                          <Badge className={CONDITION_BADGE[r.condition]}>{r.condition}</Badge>
                          {r.corrected && <Badge className="bg-blue-100 text-blue-700">Corrected</Badge>}
                        </span>
                      </td>
                      <td className="text-[13px] font-normal px-3 py-2.5 text-gray-500">{r.receivedBy}</td>
                      <td className="text-[13px] font-normal px-3 py-2.5">
                        <div className="flex items-center justify-end gap-0.5 opacity-60 transition-opacity duration-150 group-hover:opacity-100">
                          <IconButton label="View" onClick={() => setDetail(r)}><Eye className="h-4 w-4" /></IconButton>
                          <IconButton label="Print" onClick={() => window.print()}><Printer className="h-4 w-4" /></IconButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {filteredReceipts.length === 0 && <EmptyPanel icon={Archive} title={receipts.length === 0 ? 'No receipts yet' : 'No receipts match your search'} />}
        </Card>
      )}

      {activePO && activeLineExists && (
        <ReceivingWorksheetModal
          po={activePO}
          focusItemId={worksheetLine!.itemId}
          onClose={() => setWorksheetLine(null)}
        />
      )}
      {directReceive && <DirectReceiveModal onClose={() => setDirectReceive(false)} />}
      {detail && (
        <ReceiptDrawer
          receipt={detail}
          supplierName={supplierName(detail.supplierId)}
          poNumber={poNumber(detail.poId)}
          returnsForReceipt={returns.filter((rt) => rt.receiptId === detail.id)}
          onClose={() => setDetail(null)}
        />
      )}
      {showAttempts && (
        <DeliveryAttemptsDrawer attempts={attempts} supplierName={supplierName} poNumber={poNumber} onClose={() => setShowAttempts(false)} />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  §20 Receiving worksheet                                                    */
/* -------------------------------------------------------------------------- */

function statusChip(d: DerivedLine): { label: string; cls: string } {
  switch (d.status) {
    case 'Nothing Received':
      return { label: 'Nothing Received', cls: 'bg-gray-100 text-gray-600' };
    case 'Short':
      return { label: `${d.variance} Short`, cls: 'bg-amber-100 text-amber-700' };
    case 'Exact':
      return { label: 'Exact', cls: 'bg-emerald-100 text-emerald-700' };
    case 'Over':
      return { label: `+${d.variance} Over`, cls: 'bg-orange-100 text-orange-700' };
    case 'Complete':
      return { label: 'Complete', cls: 'bg-emerald-100 text-emerald-700' };
    default:
      return { label: `Pending ${d.pending}`, cls: 'bg-blue-100 text-blue-700' };
  }
}

function ReceivingWorksheetModal({
  po,
  focusItemId,
  onClose,
}: {
  po: PurchaseOrder;
  /** When set, the popup receives ONLY this one line — sibling lines are hidden. */
  focusItemId?: number;
  onClose: () => void;
}) {
  const suppliers = useSuppliers();
  const restocks = useRestockRequests();
  const batches = useBatches();
  const toast = useToast();

  const supplier = suppliers.find((s) => s.id === po.supplierId);
  const req = po.restockRequestId != null ? restocks.find((r) => r.id === po.restockRequestId) ?? null : null;
  const demandFor = (it: POItem) => (req && req.itemId === it.itemId ? req.qtyRequested : it.qtyOrdered);

  // Only the focused line is worked on in this popup (falls back to all lines
  // if no focus is provided, e.g. legacy callers).
  const lineItems = focusItemId != null ? po.items.filter((it) => it.itemId === focusItemId) : po.items;
  const focusItem = focusItemId != null ? po.items.find((it) => it.itemId === focusItemId) : undefined;

  // Draft is keyed per line so each item's popup keeps its own in-progress figures.
  const draftKey = focusItemId != null ? `${po.id}:${focusItemId}` : `${po.id}`;
  const [entries, setEntries] = useState<Record<number, LineEntry>>(() => {
    const draft = draftStore.get(draftKey);
    if (draft) return { ...draft };
    return Object.fromEntries(lineItems.map((it) => [it.itemId, emptyEntry()]));
  });
  const [receivedBy, setReceivedBy] = useState(actorName());
  const [notes, setNotes] = useState('');
  // Flips true the moment a GRN is confirmed so the action button reads
  // "Received" before the worksheet closes.
  const [submitted, setSubmitted] = useState(false);

  const patch = (itemId: number, p: Partial<LineEntry>) =>
    setEntries((prev) => ({ ...prev, [itemId]: { ...(prev[itemId] ?? emptyEntry()), ...p } }));

  const derived = lineItems.map((it) => deriveLine(it, entries[it.itemId] ?? emptyEntry(), demandFor(it)));

  const receivedTotal = derived.reduce((s, d) => s + d.accepted, 0);
  const rejectedTotal = derived.reduce((s, d) => s + d.rejected, 0);
  const overTotal = derived.reduce((s, d) => s + Math.max(0, d.variance), 0);
  const anyOverBeyondOutstanding = derived.some((d) => d.now > d.outstanding);
  const hasReceipt = receivedTotal > 0 || rejectedTotal > 0;
  const payablePreview = derived
    .filter((d) => d.accepted > 0)
    .reduce((s, d) => s + d.actualAmount, 0);

  const buildItems = () =>
    derived
      .filter((d) => d.now > 0)
      .map((d) => ({
        itemId: d.it.itemId,
        itemName: d.it.itemName,
        qtyReceived: d.now,
        qtyRejected: d.rejected,
        unitCost: d.unitCost,
        condition: d.condition,
        expiryDate: entries[d.it.itemId]?.expiry ? entries[d.it.itemId]!.expiry : undefined,
      }));

  const submit = () => {
    if (!hasReceipt) return;
    const res = receiveGoods({
      poId: po.id,
      supplierId: po.supplierId,
      dateReceived: today(),
      receivedBy,
      notes,
      items: buildItems(),
      excludeDamagedFromPayable: false,
    });
    if (res.duplicate) {
      toast.push('An identical GRN already exists — nothing was double-counted.', 'error');
      return;
    }
    if (!res.ok) {
      toast.push('Could not confirm the receipt.', 'error');
      return;
    }
    draftStore.delete(draftKey);
    setSubmitted(true);
    if (res.overReceived) toast.push(`GRN ${res.receiptNumber} confirmed with an over-receipt (+${res.overVariance ?? overTotal}).`, 'info');
    else toast.push(`GRN ${res.receiptNumber} confirmed — stock, batches & ledger updated.`);
    // Let the button read "Received" briefly before the worksheet closes.
    setTimeout(onClose, 550);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={focusItem ? `Receive ${focusItem.itemName}` : `Receive against ${po.poNumber}`}
      subtitle={`${po.poNumber} · ${supplier?.name ?? ''}`}
      icon={<PackageX className="h-5 w-5" />}
      panelClassName="w-[840px] font-rubik"
      bodyClassName="overflow-hidden bg-gray-50/60"
      footer={
        <>
          <div className="mr-auto flex items-center gap-2 rounded-full bg-gray-100 px-3.5 py-1.5 text-[13px] text-gray-500">
            {hasReceipt ? (
              <>
                <span className="tabular-nums font-normal text-gray-900">{receivedTotal}</span>
                <span>accepted ·</span>
                <span className="tabular-nums font-normal text-gray-900">{money(payablePreview)}</span>
                <span>payable</span>
              </>
            ) : (
              <span>Enter received quantities to confirm</span>
            )}
          </div>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={!hasReceipt || submitted}>
            {submitted ? 'Received' : 'Confirm Receive'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Receiving table — core columns only */}
        <div className="inv-no-scrollbar overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-gray-900 bg-gray-900 text-left text-[13px] text-white">
                <th className="text-[11px] px-3 py-3 font-normal">Item</th>
                <th className="text-[11px] px-2 py-3 text-right font-normal">Outstanding</th>
                <th className="text-[11px] px-2 py-3 text-center font-normal">Receiving Now</th>
                <th className="text-[11px] px-2 py-3 text-center font-normal">Damaged</th>
                <th className="text-[11px] px-2 py-3 text-center font-normal">Rejected</th>
                <th className="text-[11px] px-2 py-3 text-right font-normal">Accepted</th>
                <th className="text-[11px] px-2 py-3 text-right font-normal">Variance</th>
                <th className="text-[11px] px-2 py-3 font-normal">Status</th>
              </tr>
            </thead>
            <tbody>
              {derived.map((d) => {
                const chip = statusChip(d);
                const entry = entries[d.it.itemId] ?? emptyEntry();
                return (
                  <tr key={d.it.itemId} className="border-t border-gray-100 align-middle">
                    <td className="text-[13px] font-normal px-3 py-2">
                      <div className="font-normal text-gray-900">{d.it.itemName}</div>
                      <div className="text-[13px] text-gray-400">{money(d.it.unitCost)}/unit</div>
                    </td>
                    <td className="text-[13px] font-normal px-2 py-2 text-right tabular-nums text-amber-600">{d.outstanding}</td>
                    <td className="text-[13px] font-normal px-2 py-2">
                      <input
                        type="number"
                        min={0}
                        value={entry.now || ''}
                        onChange={(e) => patch(d.it.itemId, { now: Number(e.target.value) })}
                        placeholder="0"
                        aria-label={`Receiving now for ${d.it.itemName}`}
                        className="w-16 rounded-lg border border-gray-200 px-2 py-1 text-center text-[13px] tabular-nums focus:border-gray-400 focus:outline-none"
                      />
                    </td>
                    <td className="text-[13px] font-normal px-2 py-2">
                      <input
                        type="number"
                        min={0}
                        max={d.now}
                        value={entry.damaged || ''}
                        onChange={(e) => patch(d.it.itemId, { damaged: Number(e.target.value) })}
                        placeholder="0"
                        aria-label={`Damaged units for ${d.it.itemName}`}
                        className="w-14 rounded-lg border border-gray-200 px-2 py-1 text-center text-[13px] tabular-nums focus:border-gray-400 focus:outline-none"
                      />
                    </td>
                    <td className="text-[13px] font-normal px-2 py-2">
                      <input
                        type="number"
                        min={0}
                        max={d.now}
                        value={entry.rejected || ''}
                        onChange={(e) => patch(d.it.itemId, { rejected: Number(e.target.value) })}
                        placeholder="0"
                        aria-label={`Rejected units for ${d.it.itemName}`}
                        className="w-14 rounded-lg border border-gray-200 px-2 py-1 text-center text-[13px] tabular-nums focus:border-gray-400 focus:outline-none"
                      />
                    </td>
                    <td className="text-[13px] font-normal px-2 py-2 text-right tabular-nums text-emerald-700">{d.accepted}</td>
                    <td className={`text-[13px] font-normal px-2 py-2 text-right tabular-nums ${d.variance > 0 ? 'text-orange-600' : d.variance < 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                      {d.variance > 0 ? `+${d.variance}` : d.variance}
                    </td>
                    <td className="text-[13px] font-normal px-2 py-2"><Badge className={chip.cls}>{chip.label}</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {anyOverBeyondOutstanding && (
          <div className="flex gap-2.5 rounded-xl border border-orange-200 bg-orange-50 p-3">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-orange-600" />
            <p className="text-[13px] leading-relaxed text-orange-800">
              One or more lines are receiving more than the outstanding quantity. Confirming will flag this receipt as over-received.
            </p>
          </div>
        )}

        <div className="flex items-center justify-between rounded-xl border border-gray-200 bg-white px-3 py-2.5 shadow-sm">
          <span className="text-[13px] font-normal text-gray-600">
            Accepted into stock: <span className="font-normal text-gray-900">{receivedTotal}</span>
          </span>
          <span className="text-[13px] font-normal text-gray-600">
            Supplier payable: <span className="text-[13px] font-normal tabular-nums text-gray-900">{money(payablePreview)}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm sm:grid-cols-2">
          <div><FieldLabel>Received By</FieldLabel><Input value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} /></div>
          <div><FieldLabel>Notes</FieldLabel><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional GRN note..." /></div>
        </div>
      </div>
    </Modal>
  );
}

/* A small in-cell popover of the per-line §20 actions. */
function LineActions({
  line,
  hasRestock,
  batchId,
  onViewPO,
  onViewRestock,
  onViewBatch,
  onViewHistory,
  onCloseRemaining,
  onCreateShortfall,
}: {
  poId: number;
  line: DerivedLine;
  hasRestock: boolean;
  batchId: number | null;
  onViewPO: () => void;
  onViewRestock: () => void;
  onViewBatch: () => void;
  onViewHistory: () => void;
  onCloseRemaining: () => void;
  onCreateShortfall: () => void;
}) {
  const [open, setOpen] = useState(false);
  const canCloseRemaining = line.pending > 0;
  const canShortfall = (line.it.qtyCancelled ?? 0) > 0;
  const item = (label: string, icon: React.ReactNode, onClick: () => void, disabled = false) => (
    <button
      onClick={() => {
        setOpen(false);
        onClick();
      }}
      disabled={disabled}
      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div className="relative flex justify-end">
      <IconButton label="Line actions" onClick={() => setOpen((v) => !v)}>
        <FileText className="h-4 w-4" />
      </IconButton>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-8 z-20 w-52 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-xl">
            {item('View Purchase Order', <FileText className="h-3.5 w-3.5" />, onViewPO)}
            {item('View Restock Request', <ClipboardList className="h-3.5 w-3.5" />, onViewRestock, !hasRestock)}
            {item('View Stock Batch', <Boxes className="h-3.5 w-3.5" />, onViewBatch, batchId == null)}
            {item('View Receipt History', <History className="h-3.5 w-3.5" />, onViewHistory)}
            <div className="my-1 border-t border-gray-100" />
            {item('Close Remaining Qty', <Scissors className="h-3.5 w-3.5" />, onCloseRemaining, !canCloseRemaining)}
            {item('Create PO for Shortfall', <Plus className="h-3.5 w-3.5" />, onCreateShortfall, !canShortfall)}
          </div>
        </>
      )}
    </div>
  );
}

function MiniStat({ label, value, tone }: { label: string; value: string; tone: 'emerald' | 'red' | 'amber' | 'gray' }) {
  const TONE = {
    emerald: 'text-emerald-700',
    red: 'text-red-600',
    amber: 'text-amber-600',
    gray: 'text-gray-900',
  };
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-3 py-2">
      <span className="block text-[13px] font-normal uppercase tracking-widest text-gray-400">{label}</span>
      <span className={`mt-0.5 block text-[13px] font-normal tabular-nums ${TONE[tone]}`}>{value}</span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  §17 Close remaining quantity                                               */
/* -------------------------------------------------------------------------- */

function CloseRemainingModal({ poId, line, onClose }: { poId: number; line: POItem; onClose: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [alsoReorder, setAlsoReorder] = useState(true);
  const pending = +(line.qtyOrdered - line.qtyReceived - (line.qtyCancelled ?? 0)).toFixed(2);

  const confirm = () => {
    const res = closePOLineShortfall(poId, line.itemId, reason);
    if (!res.ok) {
      toast.push(res.reason ?? 'Could not close the line.', 'error');
      return;
    }
    if (alsoReorder) {
      const created = createShortfallPO(poId, line.itemId);
      toast.push(created ? `Closed ${pending} short · shortfall PO ${created.poNumber} raised.` : `Closed ${pending} short — previously received stock is preserved.`);
    } else {
      toast.push(`Closed ${pending} short — previously received stock is preserved.`);
    }
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Close Remaining Quantity"
      subtitle={line.itemName}
      icon={<Scissors className="h-5 w-5" />}
      panelClassName="w-[520px]"
      bodyClassName="overflow-y-auto"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={confirm} disabled={!reason.trim() || pending <= 0}>Close {pending} Short</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] leading-relaxed text-amber-800">
          The supplier cannot deliver the remaining <strong>{pending}</strong> unit(s). Closing cancels the pending
          quantity and records the reason. Previously received batches are <strong>preserved</strong> — no stock is reversed.
        </div>
        <div>
          <FieldLabel>Reason (required)</FieldLabel>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Supplier out of stock, discontinued line, partial delivery only..." />
        </div>
        <label className="flex items-center justify-between rounded-xl border border-gray-200 bg-gray-50 p-3">
          <span className="text-[13px] text-gray-600">Raise a replacement PO for the shortfall (linked to the original request)</span>
          <Toggle checked={alsoReorder} onChange={setAlsoReorder} label="Create shortfall PO" />
        </label>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/*  §16 Correct receipt                                                        */
/* -------------------------------------------------------------------------- */

function CorrectReceiptModal({ receipt, onClose }: { receipt: ReceivingLog; onClose: () => void }) {
  const toast = useToast();
  const [values, setValues] = useState<Record<number, { qty: number; cost: number }>>(() =>
    Object.fromEntries(receipt.items.map((l) => [l.itemId, { qty: l.qtyReceived, cost: l.unitCost }])),
  );

  const confirm = () => {
    const corrections = receipt.items
      .map((l) => {
        const v = values[l.itemId];
        const c: { itemId: number; newQty?: number; newUnitCost?: number } = { itemId: l.itemId };
        if (v.qty !== l.qtyReceived) c.newQty = v.qty;
        if (v.cost !== l.unitCost) c.newUnitCost = v.cost;
        return c;
      })
      .filter((c) => c.newQty != null || c.newUnitCost != null);
    if (corrections.length === 0) {
      toast.push('Nothing changed to correct.', 'info');
      return;
    }
    const res = correctReceipt(receipt.id, corrections);
    if (!res.ok) {
      toast.push(res.reason ?? 'Could not correct the receipt.', 'error');
      return;
    }
    toast.push(`${receipt.receiptNumber} corrected — batch, stock, PO & payable re-derived.`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Correct Receipt"
      subtitle={receipt.receiptNumber}
      icon={<Pencil className="h-5 w-5" />}
      panelClassName="w-[620px]"
      bodyClassName="overflow-y-auto"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={confirm}>Apply Correction</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-[13px] leading-relaxed text-blue-800">
          Corrections cascade to the batch created by this receipt, re-derive on-hand stock and weighted-average cost,
          roll the linked PO back consistently and adjust the supplier payable. A line can never be corrected below the
          quantity already consumed from its batch.
        </p>
        <div className="overflow-hidden rounded-xl border border-gray-200">
          <table className="w-full border-collapse text-[13px]">
            <thead className="bg-gray-50 text-[11px] uppercase tracking-wider text-gray-500">
              <tr>
                <th className="text-[11px] font-normal px-3 py-2 text-left">Item</th>
                <th className="text-[11px] font-normal px-3 py-2 text-right">Received</th>
                <th className="text-[11px] font-normal px-3 py-2 text-center">Corrected Qty</th>
                <th className="text-[11px] font-normal px-3 py-2 text-center">Corrected Cost</th>
              </tr>
            </thead>
            <tbody>
              {receipt.items.map((l) => (
                <tr key={l.itemId} className="border-t border-gray-100">
                  <td className="text-[13px] font-normal px-3 py-2 text-gray-900">{l.itemName}</td>
                  <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-500">{l.qtyReceived}</td>
                  <td className="text-[13px] font-normal px-3 py-2 text-center">
                    <input
                      type="number"
                      min={0}
                      value={values[l.itemId].qty}
                      onChange={(e) => setValues((p) => ({ ...p, [l.itemId]: { ...p[l.itemId], qty: Number(e.target.value) } }))}
                      className="w-20 rounded-lg border border-gray-200 px-2 py-1 text-center tabular-nums focus:border-gray-400 focus:outline-none"
                      aria-label={`Corrected quantity for ${l.itemName}`}
                    />
                  </td>
                  <td className="text-[13px] font-normal px-3 py-2 text-center">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={values[l.itemId].cost}
                      onChange={(e) => setValues((p) => ({ ...p, [l.itemId]: { ...p[l.itemId], cost: Number(e.target.value) } }))}
                      className="w-24 rounded-lg border border-gray-200 px-2 py-1 text-center tabular-nums focus:border-gray-400 focus:outline-none"
                      aria-label={`Corrected unit cost for ${l.itemName}`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/*  §18 Return to supplier                                                     */
/* -------------------------------------------------------------------------- */

function ReturnToSupplierModal({ receipt, onClose }: { receipt: ReceivingLog; onClose: () => void }) {
  const toast = useToast();
  const batches = useBatches();
  const returns = useSupplierReturns();
  const returnable = receipt.items
    .filter((l) => l.batchId != null)
    .map((l) => {
      const batch = batches.find((b) => b.id === l.batchId);
      if (!batch) return { line: l, batch, available: 0 };
      // Accepted-basis visibility (mirrors the shared return modal): a lot is
      // returnable while it has free on-hand stock OR accepted quantity not yet
      // returned/credited — reserved/allocated stock is never the deciding factor.
      const priorReturned = +returns
        .reduce((s, rt) => s + rt.lines.filter((rl) => rl.batchId === batch.id).reduce((a, rl) => a + rl.qty, 0), 0)
        .toFixed(3);
      const acceptedRemaining = +Math.max(0, +Number(batch.qtyReceived).toFixed(3) - priorReturned).toFixed(3);
      return { line: l, batch, available: +Math.max(batchReturnableQty(batch), acceptedRemaining).toFixed(3) };
    })
    .filter((r) => r.batch != null && r.available > 0);

  const [qty, setQty] = useState<Record<number, number>>({});
  const [reason, setReason] = useState('');
  const [resolution, setResolution] = useState<'Credit' | 'Replacement'>('Credit');

  const lines = returnable
    .map((r) => {
      const q = Math.min(qty[r.line.itemId] ?? 0, r.available);
      // Free on-hand stock ships back physically; anything beyond that is the
      // already-consumed / committed portion — credited on the ACCEPTED basis
      // (the same 'Full' semantics as the shared return modal).
      const mode: 'unused' | 'full' = q <= batchReturnableQty(r.batch!) ? 'unused' : 'full';
      return { itemId: r.line.itemId, batchId: r.batch!.id, qty: q, mode };
    })
    .filter((l) => l.qty > 0);
  const creditPreview = returnable.reduce((s, r) => s + Math.min(qty[r.line.itemId] ?? 0, r.available) * (r.batch?.unitCost ?? 0), 0);

  const confirm = () => {
    const res = returnToSupplier({ receiptId: receipt.id, lines, reason, resolution });
    if (!res.ok) {
      toast.push(res.reason ?? 'Could not create the return.', 'error');
      return;
    }
    toast.push(`Return ${res.ret?.returnNumber} created · ${money(res.ret?.creditAmount ?? 0)} ${resolution === 'Credit' ? 'credit pending' : 'replacement pending'}.`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Return to Supplier"
      subtitle={receipt.receiptNumber}
      icon={<Undo2 className="h-5 w-5" />}
      panelClassName="w-[640px]"
      bodyClassName="overflow-y-auto"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={confirm} disabled={lines.length === 0 || !reason.trim()}>
            Return {lines.reduce((s, l) => s + l.qty, 0)} · {money(creditPreview)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-[13px] leading-relaxed text-gray-600">
          A return references the original GRN &amp; batch. Free on-hand stock ships back physically;
          already-consumed or reserved units are credited on the accepted basis without moving stock; returns
          above the accepted quantity not yet returned to the supplier are blocked.
        </p>
        {returnable.length === 0 ? (
          <EmptyPanel icon={Undo2} title="No returnable batch stock on this receipt" />
        ) : (
          <div className="overflow-hidden rounded-xl border border-gray-200">
            <table className="w-full border-collapse text-[13px]">
              <thead className="bg-gray-50 text-[11px] uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="text-[11px] font-normal px-3 py-2 text-left">Item / Batch</th>
                  <th className="text-[11px] font-normal px-3 py-2 text-right">Returnable</th>
                  <th className="text-[11px] font-normal px-3 py-2 text-center">Return Qty</th>
                </tr>
              </thead>
              <tbody>
                {returnable.map((r) => (
                  <tr key={r.line.itemId} className="border-t border-gray-100">
                    <td className="text-[13px] font-normal px-3 py-2">
                      <div className="font-normal text-gray-900">{r.line.itemName}</div>
                      <div className="font-mono text-[13px] text-gray-400">{r.batch?.batchNo} · {money(r.batch?.unitCost ?? 0)}/unit</div>
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-600">{r.available}</td>
                    <td className="text-[13px] font-normal px-3 py-2 text-center">
                      <input
                        type="number"
                        min={0}
                        max={r.available}
                        value={qty[r.line.itemId] || ''}
                        onChange={(e) => setQty((p) => ({ ...p, [r.line.itemId]: Math.min(Number(e.target.value), r.available) }))}
                        placeholder="0"
                        className="w-20 rounded-lg border border-gray-200 px-2 py-1 text-center tabular-nums focus:border-gray-400 focus:outline-none"
                        aria-label={`Return quantity for ${r.line.itemName}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel>Resolution</FieldLabel>
            <Select value={resolution} onChange={(e) => setResolution(e.target.value as 'Credit' | 'Replacement')}>
              <option value="Credit">Supplier Credit</option>
              <option value="Replacement">Replacement Delivery</option>
            </Select>
          </div>
          <div className="flex items-end">
            <p className="text-[13px] text-gray-500">Credit value: <strong className="tabular-nums text-gray-900">{money(creditPreview)}</strong></p>
          </div>
        </div>
        <div>
          <FieldLabel>Reason (required)</FieldLabel>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Damaged in transit, wrong item, quality reject..." />
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/*  Direct receive (no PO) — simple path preserved from before                 */
/* -------------------------------------------------------------------------- */

function DirectReceiveModal({ onClose }: { onClose: () => void }) {
  const suppliers = useSuppliers();
  const items = useInventoryItems();
  const toast = useToast();

  const [supplierId, setSupplierId] = useState<number>(suppliers[0]?.id ?? 0);
  const [receivedBy, setReceivedBy] = useState(actorName());
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<{ itemId: number; qty: number; unitCost: number; condition: 'Good' | 'Damaged'; expiry: string }[]>([]);

  const results = search.trim()
    ? items.filter((i) => i.name.toLowerCase().includes(search.toLowerCase()) && !lines.some((l) => l.itemId === i.id)).slice(0, 6)
    : [];
  const receivedTotal = lines.reduce((s, l) => s + Math.max(0, l.qty || 0), 0);
  const payable = lines.reduce((s, l) => s + Math.max(0, l.qty || 0) * l.unitCost, 0);

  const save = () => {
    if (receivedTotal <= 0) return;
    const res = receiveGoods({
      poId: null,
      supplierId,
      dateReceived: today(),
      receivedBy,
      notes,
      items: lines
        .filter((l) => l.qty > 0)
        .map((l) => ({ itemId: l.itemId, itemName: items.find((i) => i.id === l.itemId)!.name, qtyReceived: l.qty, unitCost: l.unitCost, condition: l.condition, expiryDate: l.expiry || undefined })),
    });
    if (res.duplicate) {
      toast.push('An identical receipt already exists.', 'error');
      return;
    }
    toast.push(`Receipt ${res.receiptNumber} created & stock updated.`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Direct Receive (no PO)"
      panelClassName="w-[620px]"
      bodyClassName="overflow-y-auto"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={receivedTotal <= 0}>Save Receipt · {money(payable)}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <FieldLabel>Supplier</FieldLabel>
          <Select value={supplierId} onChange={(e) => setSupplierId(Number(e.target.value))}>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </div>
        <div>
          <FieldLabel>Add Items</FieldLabel>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search inventory..." className="pl-9" />
            {results.length > 0 && (
              <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
                {results.map((i) => (
                  <button key={i.id} onClick={() => { setLines((p) => [...p, { itemId: i.id, qty: 1, unitCost: i.unitCost, condition: 'Good', expiry: '' }]); setSearch(''); }} className="flex w-full items-center justify-between px-3 py-2 text-left text-[13px] hover:bg-gray-50">
                    <span className="font-normal text-gray-900">{i.name}</span>
                    <span className="text-[13px] text-gray-400">{money(i.unitCost)}/{i.unit}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {lines.length > 0 && (
          <div className="rounded-xl border border-gray-200">
            {lines.map((l) => (
              <div key={l.itemId} className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-3 py-2 last:border-0">
                <span className="min-w-[7rem] flex-1 text-[13px] font-normal text-gray-900">{items.find((i) => i.id === l.itemId)!.name}</span>
                <input type="number" min={0} defaultValue={l.qty} onChange={(e) => setLines((p) => p.map((x) => x.itemId === l.itemId ? { ...x, qty: Number(e.target.value) } : x))} className="w-16 rounded-lg border border-gray-200 px-2 py-1 text-center text-[13px]" aria-label="Quantity" />
                <input type="date" defaultValue={l.expiry} onChange={(e) => setLines((p) => p.map((x) => x.itemId === l.itemId ? { ...x, expiry: e.target.value } : x))} className="w-[8.5rem] rounded-lg border border-gray-200 px-2 py-1 text-center text-[13px] text-gray-600" aria-label="Lot expiry" />
                <Select defaultValue={l.condition} onChange={(e) => setLines((p) => p.map((x) => x.itemId === l.itemId ? { ...x, condition: e.target.value as 'Good' | 'Damaged' } : x))} className="w-auto">
                  <option>Good</option><option>Damaged</option>
                </Select>
                <IconButton label="Remove" onClick={() => setLines((p) => p.filter((x) => x.itemId !== l.itemId))}><X className="h-4 w-4" /></IconButton>
              </div>
            ))}
          </div>
        )}
        <div><FieldLabel>Received By</FieldLabel><Input value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} /></div>
        <div><FieldLabel>Notes</FieldLabel><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional..." /></div>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/*  Drawers preserved from the original screen                                 */
/* -------------------------------------------------------------------------- */

function DeliveryAttemptsDrawer({
  attempts,
  supplierName,
  poNumber,
  onClose,
}: {
  attempts: DeliveryAttempt[];
  supplierName: (id: number) => string;
  poNumber: (id: number | null) => string;
  onClose: () => void;
}) {
  return (
    <Drawer open onClose={onClose} width="w-[420px]" title="Delivery Attempts">
      {attempts.length === 0 ? (
        <EmptyPanel icon={PackageX} title="No delivery attempts logged" />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-[13px] text-gray-500">
            Visits where nothing was received. These do not create a receipt, add stock, or change the linked PO — the order stays pending.
          </p>
          {attempts.map((a) => (
            <div key={a.id} className="rounded-xl border border-gray-200 p-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[13px] text-gray-500">{a.attemptNumber}</span>
                <Badge className="bg-amber-100 text-amber-700">Nothing received</Badge>
              </div>
              <p className="mt-1.5 text-[13px] font-normal text-gray-900">{supplierName(a.supplierId)}</p>
              <p className="text-[13px] text-gray-500">PO: {poNumber(a.poId)} · {a.date} · by {a.recordedBy}</p>
              {a.notes && <p className="mt-2 text-[13px] text-gray-600">{a.notes}</p>}
            </div>
          ))}
        </div>
      )}
    </Drawer>
  );
}

function ReceiptDrawer({
  receipt,
  supplierName,
  poNumber,
  returnsForReceipt,
  onClose,
}: {
  receipt: ReceivingLog;
  supplierName: string;
  poNumber: string;
  returnsForReceipt: ReturnType<typeof useSupplierReturns>;
  onClose: () => void;
}) {
  const [correct, setCorrect] = useState(false);
  const [ret, setRet] = useState(false);
  // Single source of truth for this GRN's bill and how much of it is settled —
  // billed uses the canonical accepted-value payable (never gross qty × cost)
  // and paid is the deterministic allocation shared with the Payments ledger,
  // so the drawer, the ledger and the supplier balance can never disagree.
  const settlements = useReceiptSettlements(receipt.supplierId);
  const settlement = settlements.get(receipt.id);
  const batchTotal = settlement?.billed ?? receiptPayable(receipt);
  const paidForReceipt = settlement?.paid ?? 0;
  const remainingForReceipt = settlement?.balance ?? batchTotal;
  const batches = useBatches();

  // A GRN is "fully returned" when every item line on the receipt has had its
  // entire accepted quantity sent back across one or more return records.
  // We compare the gross accepted qty on each receipt line against all return
  // lines that reference a batch originating from this receipt — when the sums
  // match (or exceed) there is nothing left to return and the button must
  // be disabled so the user can't accidentally open an empty return modal.
  const isFullyReturned = useMemo(() => {
    // Total accepted across all lines on this receipt
    const totalAccepted = receipt.items.reduce(
      (s, it) => s + (it.qtyAccepted ?? it.qtyReceived),
      0,
    );
    if (totalAccepted <= 0) return true; // nothing was ever accepted
    // Batch ids that belong to this receipt
    const receiptBatchIds = new Set(
      batches.filter((b) => b.sourceReceiptId === receipt.id).map((b) => b.id),
    );
    // Total physically returned from those batches
    const totalReturned = returnsForReceipt.reduce(
      (s, rt) =>
        s + rt.lines
          .filter((l) => receiptBatchIds.has(l.batchId))
          .reduce((a, l) => a + l.qty, 0),
      0,
    );
    return +totalReturned.toFixed(3) >= +totalAccepted.toFixed(3);
  }, [receipt, batches, returnsForReceipt]);

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        width="w-[420px]"
        title={<div className="flex items-center gap-2"><span className="font-mono text-[13px]">{receipt.receiptNumber}</span><Badge className={CONDITION_BADGE[receipt.condition]}>{receipt.condition}</Badge>{receipt.corrected && <Badge className="bg-blue-100 text-blue-700">Corrected</Badge>}{isFullyReturned && <Badge className="bg-amber-100 text-amber-700">Returned</Badge>}</div>}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCorrect(true)}><Pencil className="h-3.5 w-3.5" />Correct</Button>
            <Button
              variant="secondary"
              disabled={isFullyReturned}
              title={isFullyReturned ? 'All goods on this receipt have already been returned' : 'Return goods to supplier'}
              onClick={() => { if (!isFullyReturned) setRet(true); }}
            >
              <Undo2 className="h-3.5 w-3.5" />Return
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <div className="rounded-xl bg-gray-50 p-3">
            <FieldLabel>Supplier</FieldLabel>
            <p className="text-[13px] font-normal text-gray-900">{supplierName}</p>
            <p className="mt-1 text-[13px] text-gray-500">PO: {poNumber} · {receipt.dateReceived}</p>
            <p className="text-[13px] text-gray-500">Received by {receipt.receivedBy}</p>
          </div>
          <div>
            <FieldLabel>Batch-wise Cost & Payment</FieldLabel>
            <div className="overflow-hidden rounded-lg border border-gray-200">
              <table className="w-full border-collapse text-[13px]">
                <thead className="bg-gray-50 text-[11px] uppercase tracking-wider text-gray-500">
                  <tr><th className="text-[11px] font-normal px-2 py-2 text-left">Batch / Item</th><th className="text-[11px] font-normal px-2 py-2 text-right">Value</th><th className="text-[11px] font-normal px-2 py-2 text-right">Paid</th><th className="text-[11px] font-normal px-2 py-2 text-right">Balance</th></tr>
                </thead>
                <tbody>
                  {receipt.items.map((it) => {
                    // Billable value = accepted units × cost, dropping damaged
                    // lines when the GRN excludes them — matches the payable so
                    // the item rows sum exactly to the batch total.
                    const excluded = !!receipt.excludeDamagedFromPayable && it.condition === 'Damaged';
                    const value = excluded ? 0 : receiptLineAccepted(it) * it.unitCost;
                    const share = batchTotal > 0 ? value / batchTotal : 0;
                    const paid = paidForReceipt * share;
                    const returnedQty = +returnsForReceipt
                      .flatMap((rt) => rt.lines)
                      .filter((l) => l.itemId === it.itemId)
                      .reduce((s, l) => s + l.qty, 0)
                      .toFixed(3);
                    return (
                      <tr key={it.itemId} className="border-t border-gray-100">
                        <td className="text-[13px] font-normal px-2 py-2"><div className="font-normal text-gray-900">{it.itemName}</div><div className="text-[13px] text-gray-500">{it.qtyReceived} × {money(it.unitCost)}{(it.qtyRejected ?? 0) > 0 && <span className="text-red-500"> · {it.qtyRejected} rej</span>}{returnedQty > 0 && <span className="text-amber-600"> · {returnedQty} ret</span>}</div></td>
                        <td className="text-[13px] font-normal px-2 py-2 text-right tabular-nums text-gray-700">{money(value)}</td>
                        <td className="text-[13px] font-normal px-2 py-2 text-right tabular-nums text-emerald-700">{money(paid)}</td>
                        <td className="text-[13px] font-normal px-2 py-2 text-right tabular-nums text-amber-700">{money(Math.max(0, value - paid))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <div><span className="block text-gray-500">Batch total</span><strong>{money(batchTotal)}</strong></div>
              <div><span className="block text-gray-500">Paid</span><strong className="text-emerald-700">{money(paidForReceipt)}</strong></div>
              <div><span className="block text-gray-500">Balance</span><strong className="text-amber-700">{money(remainingForReceipt)}</strong></div>
            </div>
          </div>
          {returnsForReceipt.length > 0 && (
            <div>
              <FieldLabel>Returns to Supplier</FieldLabel>
              <div className="flex flex-col gap-2">
                {returnsForReceipt.map((rt) => (
                  <div key={rt.id} className="rounded-lg border border-gray-200 text-xs">
                    <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-3 py-2">
                      <span className="font-mono text-gray-500">{rt.returnNumber}</span>
                      <span className="text-gray-600">{rt.lines.reduce((s, l) => s + l.qty, 0)} units · {money(rt.creditAmount)} {rt.resolution.toLowerCase()}</span>
                      <Badge className="bg-amber-100 text-amber-700">{rt.status}</Badge>
                    </div>
                    <div className="flex flex-col gap-1 px-3 py-2">
                      {rt.lines.map((l, i) => (
                        <div key={`${l.itemId}-${l.batchId}-${i}`} className="flex items-center justify-between gap-2">
                          <span className="text-gray-900">{l.itemName}</span>
                          <span className="text-gray-500">
                            <span className="font-mono">B#{l.batchId}</span> · {l.qty} × {money(l.unitCost)}
                            <span className="ml-1 tabular-nums text-amber-700">= {money(+(l.qty * l.unitCost).toFixed(2))}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-gray-100 px-3 py-1.5 text-[10px] text-gray-400">
                      <span>{new Date(rt.date).toLocaleDateString()}</span>
                      {rt.reason && <span className="truncate">{rt.reason}</span>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {receipt.notes && <div><FieldLabel>Notes</FieldLabel><p className="text-sm text-gray-600">{receipt.notes}</p></div>}
        </div>
      </Drawer>
      {correct && <CorrectReceiptModal receipt={receipt} onClose={() => setCorrect(false)} />}
      {ret && <ReturnToSupplierModal receipt={receipt} onClose={() => setRet(false)} />}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*  Local draft store — Save Draft on the worksheet parks the keyed-in figures */
/*  so they survive reopening the worksheet within the session.                */
/* -------------------------------------------------------------------------- */

const draftStore = new Map<string, Record<number, LineEntry>>();

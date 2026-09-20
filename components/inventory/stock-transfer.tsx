'use client';

// Stock Transfer (Multi-Location).
//
// Move stock between physical locations through a controlled workflow:
// Draft -> Pending -> Approved -> In Transit -> Completed (with Cancel available
// any time before completion). A transfer only touches the ledger when it is
// COMPLETED, posting one TRANSFER_OUT (source) and one TRANSFER_IN (destination)
// per line through the shared audit ledger (see lib/inventory-store.ts). A move
// is net-zero on item totals, so it can never double-count on-hand stock, and
// batch identity is preserved (batches are never mutated by a move). This screen
// only reads/writes the shared store.

import { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Plus,
  Trash2,
  MapPin,
  Layers,
  ArrowRight,
  ShieldCheck,
  Truck,
  PackageCheck,
  Ban,
  Search,
  Warehouse,
  Send,
  CheckCircle2,
  X,
} from 'lucide-react';

import {
  useStockTransfers,
  useInventoryLocations,
  useInventoryItems,
  useBatches,
  createStockTransfer,
  submitStockTransfer,
  approveStockTransfer,
  dispatchStockTransfer,
  completeStockTransfer,
  cancelStockTransfer,
  saveLocation,
  setLocationActive,
  itemStockAtLocation,
  LOCATION_TYPES,
  type StockTransfer,
  type TransferStatus,
  type CreateTransferLineInput,
  type InventoryLocation,
  type LocationType,
} from '@/lib/inventory-store';
import {
  Button,
  Card,
  SummaryCard,
  Badge,
  Input,
  Textarea,
  Select,
  Modal,
  EmptyPanel,
  Toggle,
  FieldLabel,
  useToast,
  money,
  moneyExact,
} from '@/components/inventory/inventory-ui';
import ManagerPinDialog from '@/components/operations/manager-pin-dialog';

/* --------------------------------- Helpers -------------------------------- */

const STATUS_BADGE: Record<TransferStatus, string> = {
  Draft: 'bg-gray-100 text-gray-600',
  Pending: 'bg-amber-100 text-amber-700',
  Approved: 'bg-blue-100 text-blue-700',
  'In Transit': 'bg-violet-100 text-violet-700',
  Completed: 'bg-emerald-100 text-emerald-700',
  Cancelled: 'bg-gray-100 text-gray-400',
};

const ALL_STATUSES: TransferStatus[] = [
  'Draft',
  'Pending',
  'Approved',
  'In Transit',
  'Completed',
  'Cancelled',
];

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: '2-digit' });
}

function transferQty(t: StockTransfer): number {
  return +t.lines.reduce((s, l) => s + l.qty, 0).toFixed(2);
}

function transferValue(t: StockTransfer): number {
  return +t.lines.reduce((s, l) => s + l.qty * l.unitCost, 0).toFixed(2);
}

/* -------------------------------- Component ------------------------------- */

export default function StockTransferTab() {
  const transfers = useStockTransfers();
  const locations = useInventoryLocations();
  const { push } = useToast();

  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [showLocations, setShowLocations] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const locName = useMemo(() => {
    const m = new Map(locations.map((l) => [l.id, l]));
    return (id: string) => m.get(id)?.name ?? id;
  }, [locations]);

  const open = transfers.find((t) => t.id === openId) ?? null;

  const stats = useMemo(() => {
    const pending = transfers.filter((t) => t.status === 'Pending').length;
    const inTransit = transfers.filter((t) => t.status === 'In Transit').length;
    const completed = transfers.filter((t) => t.status === 'Completed').length;
    const activeValue = transfers
      .filter((t) => t.status === 'Pending' || t.status === 'Approved' || t.status === 'In Transit')
      .reduce((s, t) => s + transferValue(t), 0);
    return { pending, inTransit, completed, activeValue: +activeValue.toFixed(2) };
  }, [transfers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transfers.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (q) {
        const hay = [
          t.transferNumber,
          locName(t.sourceLocationId),
          locName(t.destinationLocationId),
          t.requestedBy,
          t.reason,
          ...t.lines.map((l) => l.itemName),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transfers, statusFilter, search, locName]);

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-20 -mb-4 flex flex-col gap-4 bg-gray-50 pb-4">
      {/* SUMMARY */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard label="Pending Approval" value={stats.pending} hint="awaiting sign-off" icon={ShieldCheck} />
        <SummaryCard label="In Transit" value={stats.inTransit} hint="moving between sites" icon={Truck} />
        <SummaryCard label="Completed" value={stats.completed} hint="posted to ledger" icon={PackageCheck} />
        <SummaryCard label="In-Flight Value" value={money(stats.activeValue)} hint="not yet completed" icon={ArrowLeftRight} />
      </div>

      {/* TOOLBAR */}
      <Card className="p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search transfer no., location, item, staff…"
              className="pl-9"
              aria-label="Search transfers"
            />
          </div>
          <div className="flex items-center gap-2">
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
              className="w-40"
            >
              <option value="all">All Statuses</option>
              {ALL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <Button variant="secondary" onClick={() => setShowLocations(true)}>
              <Warehouse className="h-4 w-4" />
              Locations
            </Button>
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" />
              New Transfer
            </Button>
          </div>
        </div>
      </Card>
      </div>

      {/* LIST / HISTORY */}
      {filtered.length === 0 ? (
        <EmptyPanel
          icon={ArrowLeftRight}
          title={transfers.length === 0 ? 'No stock transfers yet' : 'No transfers match your filters'}
          hint={
            transfers.length === 0
              ? 'Move stock between locations with a controlled workflow. Completed transfers post to the ledger and update per-location stock.'
              : 'Try clearing the search or status filter.'
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="inv-no-scrollbar overflow-x-auto">
            <table className="w-full min-w-[950px] table-fixed border-collapse text-left">
              <colgroup>
                {[150, 200, 110, 70, 100, 120, 110, 90].map((w, i) => (
                  <col key={i} style={{ width: w }} />
                ))}
              </colgroup>
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[13px] text-white/90 shadow-sm">
                  <th className="text-[11px] px-3 py-3 font-normal">Transfer</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Route</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Status</th>
                  <th className="text-[11px] px-3 py-3 text-right font-normal">Items</th>
                  <th className="text-[11px] px-3 py-3 text-right font-normal">Value</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Requested</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Created</th>
                  <th className="text-[11px] font-normal px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((t) => (
                  <tr key={t.id} className="text-[13px] text-gray-700 transition-colors hover:bg-gray-50">
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <div className="font-mono text-[13px] font-normal text-gray-900">{t.transferNumber}</div>
                      <div className="text-[13px] text-gray-400">
                        {t.lines.length} line{t.lines.length === 1 ? '' : 's'} · {transferQty(t)} units
                      </div>
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-gray-600">
                        <MapPin className="h-3.5 w-3.5 text-gray-400" />
                        {locName(t.sourceLocationId)}
                        <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
                        {locName(t.destinationLocationId)}
                      </span>
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <Badge className={STATUS_BADGE[t.status]}>{t.status}</Badge>
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right tabular-nums text-gray-500">{t.lines.length}</td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right tabular-nums text-gray-900">
                      {money(transferValue(t))}
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-gray-600">{t.requestedBy}</td>
                    <td className="text-[13px] font-normal whitespace-nowrap px-3 py-2.5 text-gray-500">{fmtDate(t.createdAt)}</td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right">
                      <Button variant="secondary" onClick={() => setOpenId(t.id)}>
                        Open
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {creating && (
        <NewTransferModal
          onClose={() => setCreating(false)}
          onCreated={(t) => {
            setCreating(false);
            setOpenId(t.id);
            push(`Created ${t.transferNumber} with ${t.lines.length} line(s)`, 'success');
          }}
        />
      )}

      {open && <TransferDetail transfer={open} onClose={() => setOpenId(null)} />}

      {showLocations && <LocationsModal onClose={() => setShowLocations(false)} />}
    </div>
  );
}

/* ------------------------------ Create wizard ----------------------------- */

interface DraftLine {
  itemId: number;
  qty: string;
  batchId: number | null;
}

function NewTransferModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (t: StockTransfer) => void;
}) {
  const locations = useInventoryLocations();
  const items = useInventoryItems();
  const batches = useBatches();
  const transfers = useStockTransfers();
  const { push } = useToast();

  const activeLocations = useMemo(() => locations.filter((l) => l.active), [locations]);

  const [sourceId, setSourceId] = useState<string>(activeLocations[0]?.id ?? '');
  const [destId, setDestId] = useState<string>(activeLocations[1]?.id ?? '');
  const [batchLevel, setBatchLevel] = useState(false);
  const [reason, setReason] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);

  // Items that hold stock at the chosen source location.
  const sourceItems = useMemo(() => {
    if (!sourceId) return [];
    return items
      .map((i) => ({ item: i, avail: itemStockAtLocation(i, sourceId, transfers) }))
      .filter((x) => x.avail > 0);
  }, [items, sourceId, transfers]);

  const availById = useMemo(() => {
    const m = new Map<number, number>();
    for (const s of sourceItems) m.set(s.item.id, s.avail);
    return m;
  }, [sourceItems]);

  const addLine = () => {
    const first = sourceItems.find((s) => !lines.some((l) => l.itemId === s.item.id));
    if (!first) {
      push('No more items available at this source', 'info');
      return;
    }
    setLines((prev) => [...prev, { itemId: first.item.id, qty: '', batchId: null }]);
  };

  const removeLine = (idx: number) => setLines((prev) => prev.filter((_, i) => i !== idx));

  const patchLine = (idx: number, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  // Reset lines when the source changes (availability is source-specific).
  const changeSource = (id: string) => {
    setSourceId(id);
    setLines([]);
    if (id === destId) setDestId(activeLocations.find((l) => l.id !== id)?.id ?? '');
  };

  const lineErrors = useMemo(
    () =>
      lines.map((l) => {
        const qty = Number(l.qty);
        const avail = availById.get(l.itemId) ?? 0;
        if (!l.qty || !Number.isFinite(qty) || qty <= 0) return 'Enter a quantity';
        if (qty > avail) return `Only ${avail} available`;
        if (batchLevel && l.batchId != null) {
          const b = batches.find((x) => x.id === l.batchId);
          if (b && qty > b.qtyRemaining) return `Lot has ${b.qtyRemaining}`;
        }
        return '';
      }),
    [lines, availById, batchLevel, batches],
  );

  const valid =
    sourceId !== '' &&
    destId !== '' &&
    sourceId !== destId &&
    lines.length > 0 &&
    lineErrors.every((e) => e === '');

  const totalValue = useMemo(
    () =>
      lines.reduce((s, l) => {
        const item = items.find((i) => i.id === l.itemId);
        const b = l.batchId != null ? batches.find((x) => x.id === l.batchId) : null;
        const unitCost = b ? b.unitCost : item?.unitCost ?? 0;
        return s + (Number(l.qty) || 0) * unitCost;
      }, 0),
    [lines, items, batches],
  );

  const submit = () => {
    if (!valid) {
      push('Fix the highlighted lines before creating', 'error');
      return;
    }
    const payload: CreateTransferLineInput[] = lines.map((l) => ({
      itemId: l.itemId,
      qty: Number(l.qty),
      batchId: batchLevel ? l.batchId : null,
    }));
    const t = createStockTransfer({
      sourceLocationId: sourceId,
      destinationLocationId: destId,
      lines: payload,
      reason: reason.trim() || undefined,
      requestedBy: requestedBy.trim() || undefined,
      notes: notes.trim() || undefined,
    });
    if (!t) {
      push('Could not create transfer', 'error');
      return;
    }
    onCreated(t);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="New Stock Transfer"
      subtitle="Move stock from one location to another"
      icon={<ArrowLeftRight className="h-5 w-5" />}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!valid}>
            Create Transfer{lines.length > 0 ? ` · ${money(totalValue)}` : ''}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {/* Route */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
          <div>
            <FieldLabel>Source Location</FieldLabel>
            <Select value={sourceId} onChange={(e) => changeSource(e.target.value)}>
              <option value="">Select source…</option>
              {activeLocations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.code})
                </option>
              ))}
            </Select>
          </div>
          <div className="hidden pb-2.5 sm:block">
            <ArrowRight className="h-5 w-5 text-gray-400" />
          </div>
          <div>
            <FieldLabel>Destination Location</FieldLabel>
            <Select value={destId} onChange={(e) => setDestId(e.target.value)}>
              <option value="">Select destination…</option>
              {activeLocations
                .filter((l) => l.id !== sourceId)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
            </Select>
          </div>
        </div>

        {/* Batch-level */}
        <div className="flex items-center justify-between rounded-xl border border-gray-200 px-3 py-2.5">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-normal text-gray-800">
              <Layers className="h-4 w-4 text-gray-400" />
              Batch-specific transfer
            </div>
            <div className="text-[13px] text-gray-400">Move a specific lot so its cost and expiry travel with it</div>
          </div>
          <Toggle checked={batchLevel} onChange={setBatchLevel} label="Batch-specific transfer" />
        </div>

        {/* Lines */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <FieldLabel>Items to Transfer</FieldLabel>
            <Button variant="secondary" onClick={addLine} disabled={!sourceId}>
              <Plus className="h-4 w-4" />
              Add Item
            </Button>
          </div>

          {!sourceId ? (
            <div className="rounded-xl border border-dashed border-gray-200 px-3 py-6 text-center text-[13px] text-gray-400">
              Select a source location to pick items.
            </div>
          ) : lines.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-200 px-3 py-6 text-center text-[13px] text-gray-400">
              {sourceItems.length === 0
                ? 'No stock available at this location.'
                : 'Add one or more items to transfer.'}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {lines.map((l, idx) => {
                const item = items.find((i) => i.id === l.itemId);
                const avail = availById.get(l.itemId) ?? 0;
                const openBatches = batches.filter((b) => b.itemId === l.itemId && b.qtyRemaining > 0);
                const err = lineErrors[idx];
                return (
                  <div key={idx} className="rounded-xl border border-gray-200 p-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={String(l.itemId)}
                        onChange={(e) => patchLine(idx, { itemId: Number(e.target.value), batchId: null })}
                        className="min-w-[160px] flex-1"
                        aria-label="Item"
                      >
                        {sourceItems.map((s) => (
                          <option
                            key={s.item.id}
                            value={s.item.id}
                            disabled={lines.some((x, i) => i !== idx && x.itemId === s.item.id)}
                          >
                            {s.item.name}
                          </option>
                        ))}
                      </Select>
                      <div className="w-28">
                        <Input
                          type="number"
                          step="any"
                          min={0}
                          value={l.qty}
                          onChange={(e) => patchLine(idx, { qty: e.target.value })}
                          placeholder={`Max ${avail}`}
                          aria-label="Quantity"
                          className="text-right tabular-nums"
                        />
                      </div>
                      <span className="w-10 text-[13px] text-gray-400">{item?.unit}</span>
                      {batchLevel && (
                        <Select
                          value={l.batchId == null ? '' : String(l.batchId)}
                          onChange={(e) => patchLine(idx, { batchId: e.target.value ? Number(e.target.value) : null })}
                          className="min-w-[150px]"
                          aria-label="Batch/lot"
                        >
                          <option value="">Any lot (FIFO)</option>
                          {openBatches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.batchNo} · {b.qtyRemaining} left
                            </option>
                          ))}
                        </Select>
                      )}
                      <button
                        type="button"
                        onClick={() => removeLine(idx)}
                        aria-label="Remove item"
                        className="ml-auto rounded-lg p-2 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-1 flex items-center justify-between px-1 text-[13px]">
                      <span className="text-gray-400">
                        Available at source: <span className="tabular-nums text-gray-600">{avail} {item?.unit}</span>
                      </span>
                      {err ? (
                        <span className="font-normal text-red-600">{err}</span>
                      ) : (
                        <span className="tabular-nums text-gray-500">
                          {moneyExact((Number(l.qty) || 0) * (l.batchId != null ? openBatches.find((b) => b.id === l.batchId)?.unitCost ?? item?.unitCost ?? 0 : item?.unitCost ?? 0))}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Meta */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel>Requested By</FieldLabel>
            <Input value={requestedBy} onChange={(e) => setRequestedBy(e.target.value)} placeholder="Staff member" />
          </div>
          <div>
            <FieldLabel>Reason</FieldLabel>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Restock the bar" />
          </div>
        </div>
        <div>
          <FieldLabel>Notes</FieldLabel>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------- Detail view ------------------------------ */

const WORKFLOW: TransferStatus[] = ['Draft', 'Pending', 'Approved', 'In Transit', 'Completed'];

function TransferDetail({ transfer, onClose }: { transfer: StockTransfer; onClose: () => void }) {
  const locations = useInventoryLocations();
  const { push } = useToast();
  const [pin, setPin] = useState(false);

  const locName = (id: string) => locations.find((l) => l.id === id)?.name ?? id;

  const total = transferValue(transfer);
  const qty = transferQty(transfer);
  const cancelled = transfer.status === 'Cancelled';
  const stepIndex = cancelled ? -1 : WORKFLOW.indexOf(transfer.status);

  const doCancel = () => {
    cancelStockTransfer(transfer.id);
    push(`${transfer.transferNumber} cancelled`, 'info');
    onClose();
  };

  const footer = (() => {
    switch (transfer.status) {
      case 'Draft':
        return (
          <>
            <Button variant="danger" onClick={doCancel}>
              <Ban className="h-4 w-4" />
              Cancel
            </Button>
            <Button
              onClick={() => {
                submitStockTransfer(transfer.id);
                push(`${transfer.transferNumber} submitted for approval`, 'success');
              }}
            >
              <Send className="h-4 w-4" />
              Submit for Approval
            </Button>
          </>
        );
      case 'Pending':
        return (
          <>
            <Button variant="danger" onClick={doCancel}>
              <Ban className="h-4 w-4" />
              Cancel
            </Button>
            <Button onClick={() => setPin(true)}>
              <ShieldCheck className="h-4 w-4" />
              Approve
            </Button>
          </>
        );
      case 'Approved':
        return (
          <>
            <Button variant="danger" onClick={doCancel}>
              <Ban className="h-4 w-4" />
              Cancel
            </Button>
            <Button
              onClick={() => {
                dispatchStockTransfer(transfer.id);
                push(`${transfer.transferNumber} dispatched — in transit`, 'success');
              }}
            >
              <Truck className="h-4 w-4" />
              Dispatch
            </Button>
          </>
        );
      case 'In Transit':
        return (
          <>
            <Button variant="danger" onClick={doCancel}>
              <Ban className="h-4 w-4" />
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!completeStockTransfer(transfer.id)) {
                  push(`${transfer.transferNumber} rejected — source location does not hold the stock`, 'error');
                  return;
                }
                push(`${transfer.transferNumber} completed — posted to ledger`, 'success');
                onClose();
              }}
            >
              <PackageCheck className="h-4 w-4" />
              Complete Transfer
            </Button>
          </>
        );
      default:
        return (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        );
    }
  })();

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={transfer.transferNumber}
        subtitle={`${locName(transfer.sourceLocationId)} → ${locName(transfer.destinationLocationId)}`}
        icon={<ArrowLeftRight className="h-5 w-5" />}
        bodyClassName="overflow-hidden flex flex-col p-0"
        footer={footer}
      >
        <div className="flex flex-col overflow-hidden">
          {/* Meta strip */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-gray-100 px-6 py-3 text-[13px]">
            <Meta label="Status" value={<Badge className={STATUS_BADGE[transfer.status]}>{transfer.status}</Badge>} />
            <Meta label="Requested by" value={transfer.requestedBy} />
            {transfer.approvedBy && <Meta label="Approved by" value={`${transfer.approvedBy} · ${fmtDate(transfer.approvedAt)}`} />}
            <Meta label="Created" value={fmtDate(transfer.createdAt)} />
            {transfer.completedAt && <Meta label="Completed" value={fmtDate(transfer.completedAt)} />}
          </div>

          {/* Workflow strip */}
          {!cancelled ? (
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-gray-100 px-6 py-3">
              {WORKFLOW.map((s, i) => (
                <span key={s} className="flex shrink-0 items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-normal ${
                      i < stepIndex
                        ? 'bg-emerald-100 text-emerald-700'
                        : i === stepIndex
                          ? 'bg-gray-900 text-white'
                          : 'bg-gray-100 text-gray-400'
                    }`}
                  >
                    {i < stepIndex && <CheckCircle2 className="h-3 w-3" />}
                    {s}
                  </span>
                  {i < WORKFLOW.length - 1 && <ArrowRight className="h-3 w-3 text-gray-300" />}
                </span>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2 border-b border-gray-100 bg-gray-50 px-6 py-3 text-[13px] font-normal text-gray-500">
              <Ban className="h-4 w-4" />
              This transfer was cancelled{transfer.cancelledAt ? ` on ${fmtDate(transfer.cancelledAt)}` : ''}. No stock moved.
            </div>
          )}

          {/* Lines */}
          <div className="inv-scroll min-h-0 flex-1 overflow-y-auto px-6 py-4">
            {transfer.reason && (
              <p className="mb-3 text-[13px] text-gray-600">
                <span className="font-normal text-gray-800">Reason: </span>
                {transfer.reason}
              </p>
            )}
            <div className="inv-no-scrollbar overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left">
                <thead>
                  <tr className="bg-gray-900 text-[13px] text-gray-300">
                    <th className="text-[11px] px-3 py-2.5 font-normal">Item</th>
                    <th className="text-[11px] px-3 py-2.5 font-normal">Lot</th>
                    <th className="text-[11px] px-3 py-2.5 text-right font-normal">Qty</th>
                    <th className="text-[11px] px-3 py-2.5 text-right font-normal">Unit Cost</th>
                    <th className="text-[11px] px-3 py-2.5 text-right font-normal">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {transfer.lines.map((l, i) => (
                    <tr key={i} className="text-[13px] text-gray-700">
                      <td className="text-[13px] font-normal px-3 py-2 text-gray-900">{l.itemName}</td>
                      <td className="text-[13px] font-normal px-3 py-2">
                        {l.batchNo ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-1.5 py-0.5 font-mono text-[13px] text-gray-600">
                            <Layers className="h-3 w-3 text-gray-400" />
                            {l.batchNo}
                          </span>
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                      </td>
                      <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-900">
                        {l.qty} {l.unit}
                      </td>
                      <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-500">{moneyExact(l.unitCost)}</td>
                      <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-900">
                        {moneyExact(l.qty * l.unitCost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-gray-200 text-[13px] font-normal text-gray-900">
                    <td className="text-[13px] font-normal px-3 py-2.5" colSpan={2}>
                      Total
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right tabular-nums">{qty}</td>
                    <td className="text-[13px] font-normal px-3 py-2.5" />
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right tabular-nums">{moneyExact(total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      </Modal>

      <ManagerPinDialog
        open={pin}
        title="Approve Stock Transfer"
        subtitle={`Authorize moving ${qty} unit(s) worth ${money(total)}`}
        onApprove={() => {
          approveStockTransfer(transfer.id);
          push(`${transfer.transferNumber} approved`, 'success');
          setPin(false);
        }}
        onCancel={() => setPin(false)}
      />
    </>
  );
}

function Meta({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="text-[13px] font-normal uppercase tracking-wide text-gray-400">{label}</span>
      <span className="font-normal text-gray-700">{value}</span>
    </span>
  );
}

/* --------------------------- Locations management ------------------------- */

const LOCATION_TYPE_BADGE: Record<LocationType, string> = {
  STORE: 'bg-slate-100 text-slate-700',
  KITCHEN: 'bg-orange-100 text-orange-700',
  FREEZER: 'bg-sky-100 text-sky-700',
  FRIDGE: 'bg-cyan-100 text-cyan-700',
  BAR: 'bg-violet-100 text-violet-700',
  PREP: 'bg-amber-100 text-amber-700',
  COUNTER: 'bg-emerald-100 text-emerald-700',
  OTHER: 'bg-gray-100 text-gray-600',
};

function LocationsModal({ onClose }: { onClose: () => void }) {
  const locations = useInventoryLocations();
  const { push } = useToast();
  const [editing, setEditing] = useState<InventoryLocation | null>(null);
  const [adding, setAdding] = useState(false);

  return (
    <Modal
      open
      onClose={onClose}
      title="Inventory Locations"
      subtitle="Stores, kitchens, fridges and other physical stock locations"
      icon={<Warehouse className="h-5 w-5" />}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex justify-end">
          <Button onClick={() => { setAdding(true); setEditing(null); }}>
            <Plus className="h-4 w-4" />
            Add Location
          </Button>
        </div>

        {(adding || editing) && (
          <LocationForm
            key={editing?.id ?? 'new'}
            location={editing}
            onSaved={(l) => {
              setAdding(false);
              setEditing(null);
              push(`Location "${l.name}" saved`, 'success');
            }}
            onCancel={() => {
              setAdding(false);
              setEditing(null);
            }}
          />
        )}

        <Card className="overflow-hidden">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-gray-900 text-[13px] text-gray-300">
                <th className="text-[11px] px-3 py-2.5 font-normal">Location</th>
                <th className="text-[11px] px-3 py-2.5 font-normal">Code</th>
                <th className="text-[11px] px-3 py-2.5 font-normal">Type</th>
                <th className="text-[11px] px-3 py-2.5 font-normal">Active</th>
                <th className="text-[11px] font-normal px-3 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {locations.map((l) => (
                <tr key={l.id} className="text-[13px] text-gray-700">
                  <td className="text-[13px] font-normal px-3 py-2.5">
                    <div className="font-normal text-gray-900">{l.name}</div>
                    {l.description && <div className="text-[13px] text-gray-400">{l.description}</div>}
                  </td>
                  <td className="text-[13px] font-normal px-3 py-2.5 font-mono text-[13px] text-gray-500">{l.code}</td>
                  <td className="text-[13px] font-normal px-3 py-2.5">
                    <Badge className={LOCATION_TYPE_BADGE[l.type]}>{l.type}</Badge>
                  </td>
                  <td className="text-[13px] font-normal px-3 py-2.5">
                    <Toggle
                      checked={l.active}
                      onChange={(v) => setLocationActive(l.id, v)}
                      label={`Toggle ${l.name}`}
                      activeClassName="bg-emerald-500"
                    />
                  </td>
                  <td className="text-[13px] font-normal px-3 py-2.5 text-right">
                    <Button variant="secondary" onClick={() => { setEditing(l); setAdding(false); }}>
                      Edit
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </Modal>
  );
}

function LocationForm({
  location,
  onSaved,
  onCancel,
}: {
  location: InventoryLocation | null;
  onSaved: (l: InventoryLocation) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(location?.name ?? '');
  const [code, setCode] = useState(location?.code ?? '');
  const [type, setType] = useState<LocationType>(location?.type ?? 'STORE');
  const [active, setActive] = useState(location?.active ?? true);
  const [description, setDescription] = useState(location?.description ?? '');

  const save = () => {
    if (!name.trim()) return;
    const saved = saveLocation({
      id: location?.id,
      name,
      code,
      type,
      active,
      description,
    });
    onSaved(saved);
  };

  return (
    <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4">
      <div className="mb-3 text-[13px] font-bold text-gray-900">
        {location ? `Edit ${location.name}` : 'New Location'}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FieldLabel>Name</FieldLabel>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Main Kitchen" />
        </div>
        <div>
          <FieldLabel>Code</FieldLabel>
          <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Auto from name" />
        </div>
        <div>
          <FieldLabel>Type</FieldLabel>
          <Select value={type} onChange={(e) => setType(e.target.value as LocationType)}>
            {LOCATION_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </div>
        <div className="sm:col-span-2">
          <FieldLabel>Description</FieldLabel>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" />
        </div>
        <div className="flex items-center gap-2">
          <Toggle checked={active} onChange={setActive} label="Active" activeClassName="bg-emerald-500" />
          <span className="text-[13px] text-gray-600">Active</span>
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={save} disabled={!name.trim()}>
          Save Location
        </Button>
      </div>
    </div>
  );
}

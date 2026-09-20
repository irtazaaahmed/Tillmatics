'use client';

// Restock Requests tab.
//
// The FRONT of the procurement chain: demand signals raised before any Purchase
// Order exists (from Low Stock, a manual request, or a newly-added item). Each
// request carries its own status flow and, once converted, links forward to the
// PO it spawned (request → PO → GRN → batch → item).

import { useMemo, useState } from 'react';
import { ClipboardCheck, Search, Plus, Check, ArrowRight, Ban } from 'lucide-react';

import {
  useRestockRequests,
  useInventoryItems,
  useSuppliers,
  createRestockRequest,
  approveRestockRequest,
  cancelRestockRequest,
  convertRestockToPO,
  type RestockRequest,
  type RestockStatus,
  type RestockReason,
} from '@/lib/inventory-store';
import {
  Badge,
  Button,
  Card,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  NumberStepper,
  Select,
  TabLink,
  Textarea,
  goToInventoryTab,
  money,
  useToast,
  RESTOCK_BADGE,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';

const STATUS_FILTERS: (RestockStatus | 'All')[] = [
  'All',
  'Requested',
  'Approved',
  'Ordered',
  'Partially Received',
  'Received',
  'Cancelled',
];

const REASON_BADGE: Record<RestockReason, string> = {
  'Low Stock': 'bg-amber-100 text-amber-700',
  Manual: 'bg-gray-100 text-gray-600',
  'New Item': 'bg-blue-100 text-blue-700',
};

function fmtDate(iso: string): string {
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: '2-digit' });
}

/* Deliberate, fixed column widths so every column sizes predictably instead of
   stretching to fit content. Mirrors the table-fixed + colgroup technique used
   by Stock Levels / Procurement / Receiving so all inventory tables read alike.
   Columns: Request · Item · Qty · Reason · Supplier · Status · Created · Actions */
const RESTOCK_COL_WIDTHS = [132, 190, 88, 132, 160, 128, 104, 208];
const RESTOCK_TABLE_MIN_WIDTH = RESTOCK_COL_WIDTHS.reduce((a, b) => a + b, 0);
function RestockColGroup() {
  return (
    <colgroup>
      {RESTOCK_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

export default function RestockRequests() {
  const requests = useRestockRequests();
  const items = useInventoryItems();
  const suppliers = useSuppliers();
  const { push } = useToast();

  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<RestockStatus | 'All'>('All');
  const [create, setCreate] = useState(false);

  const supplierName = (id: number) => suppliers.find((s) => s.id === id)?.name ?? '—';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return requests.filter((r) => {
      if (status !== 'All' && r.status !== status) return false;
      if (!q) return true;
      return (
        r.requestNumber.toLowerCase().includes(q) ||
        r.itemName.toLowerCase().includes(q) ||
        supplierName(r.supplierId).toLowerCase().includes(q)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requests, query, status, suppliers]);

  const summary = useMemo(() => {
    const open = requests.filter((r) => r.status === 'Requested' || r.status === 'Approved').length;
    const ordered = requests.filter(
      (r) => r.status === 'Ordered' || r.status === 'Partially Received',
    ).length;
    const received = requests.filter((r) => r.status === 'Received').length;
    return { total: requests.length, open, ordered, received };
  }, [requests]);

  const onApprove = (r: RestockRequest) => {
    approveRestockRequest(r.id);
    push(`${r.requestNumber} approved`, 'success');
  };

  const onConvert = (r: RestockRequest) => {
    const po = convertRestockToPO(r.id);
    if (po) push(`${r.requestNumber} ordered as ${po.poNumber}`, 'success');
    else push('Could not convert this request', 'error');
  };

  const onCancel = (r: RestockRequest) => {
    const res = cancelRestockRequest(r.id);
    if (res.ok) push(`${r.requestNumber} cancelled`, 'info');
    else push(res.reason ?? 'Cannot cancel', 'error');
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
      {/* SUMMARY */}
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Requests" value={String(summary.total)} delta="" positive hint="all time" />
        <StatCard label="Open" value={String(summary.open)} delta="" positive={summary.open === 0} hint="requested / approved" />
        <StatCard label="Ordered" value={String(summary.ordered)} delta="" positive hint="awaiting delivery" />
        <StatCard label="Received" value={String(summary.received)} delta="" positive hint="fulfilled" />
      </div>

      {/* TOOLBAR */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search request, item or supplier…"
            className="pl-9"
            aria-label="Search restock requests"
          />
        </div>
        <Select
          value={status}
          onChange={(e) => setStatus(e.target.value as RestockStatus | 'All')}
          aria-label="Filter by status"
          className="w-[180px]"
        >
          {STATUS_FILTERS.map((s) => (
            <option key={s} value={s}>
              {s === 'All' ? 'All statuses' : s}
            </option>
          ))}
        </Select>
        <TabLink onClick={() => goToInventoryTab('procurement')}>
          Procurement
          <ArrowRight className="h-3.5 w-3.5" />
        </TabLink>
        <Button onClick={() => setCreate(true)}>
          <Plus className="h-4 w-4" />
          New Request
        </Button>
      </div>
      </div>

      {/* TABLE */}
      {filtered.length === 0 ? (
        <Card className="p-0">
          <EmptyPanel
            icon={ClipboardCheck}
            title={requests.length === 0 ? 'No restock requests yet' : 'No requests match your filters'}
            hint={
              requests.length === 0
                ? 'Raise a request from Low Stock or with New Request to start the procurement chain.'
                : 'Try clearing or widening the filters above.'
            }
          />
          {requests.length === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2 px-4 pb-6">
              <TabLink onClick={() => goToInventoryTab('lowstock')}>
                Go to Low Stock
                <ArrowRight className="h-3.5 w-3.5" />
              </TabLink>
            </div>
          )}
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="inv-no-scrollbar overflow-x-auto">
            <table className="w-full table-fixed border-collapse text-left" style={{ minWidth: RESTOCK_TABLE_MIN_WIDTH }}>
              <RestockColGroup />
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[13px] text-white/90 shadow-sm">
                  <th className="text-[11px] px-3 py-3 font-normal">Request</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Item</th>
                  <th className="text-[11px] px-3 py-3 text-right font-normal">Qty</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Reason</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Supplier</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Status</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Created</th>
                  <th className="text-[11px] px-3 py-3 text-right font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((r) => (
                  <tr key={r.id} className="text-[13px] text-gray-700 transition-colors hover:bg-gray-50">
                    <td className="text-[13px] font-normal truncate px-3 py-2.5 text-gray-900" title={r.requestNumber}>{r.requestNumber}</td>
                    <td className="text-[13px] font-normal truncate px-3 py-2.5" title={r.itemName}>{r.itemName}</td>
                    <td className="text-[13px] font-normal whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                      {r.qtyRequested} {r.unit}
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <Badge className={REASON_BADGE[r.reason]}>{r.reason}</Badge>
                    </td>
                    <td className="text-[13px] font-normal truncate px-3 py-2.5 text-gray-500" title={supplierName(r.supplierId)}>{supplierName(r.supplierId)}</td>
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <Badge className={RESTOCK_BADGE[r.status]}>{r.status}</Badge>
                    </td>
                    <td className="text-[13px] font-normal whitespace-nowrap px-3 py-2.5 text-gray-500">{fmtDate(r.createdAt)}</td>
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        {r.status === 'Requested' && (
                          <button
                            onClick={() => onApprove(r)}
                            title="Approve"
                            className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-[13px] font-normal text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve
                          </button>
                        )}
                        {(r.status === 'Requested' || r.status === 'Approved') && (
                          <button
                            onClick={() => onConvert(r)}
                            title="Convert to purchase order"
                            className="inline-flex items-center gap-1 rounded-md bg-gray-900 px-2 py-1 text-[13px] font-normal text-white transition-colors hover:bg-black"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                            To PO
                          </button>
                        )}
                        {r.status !== 'Cancelled' && r.status !== 'Received' && (
                          <button
                            onClick={() => onCancel(r)}
                            title="Cancel request"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600"
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <NewRequestModal open={create} onClose={() => setCreate(false)} />
    </div>
  );
}

/* ---------------------------- New request modal --------------------------- */

function NewRequestModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const items = useInventoryItems();
  const suppliers = useSuppliers();
  const { push } = useToast();

  const [itemId, setItemId] = useState<number | null>(null);
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState<RestockReason>('Manual');
  const [supplierId, setSupplierId] = useState<number | null>(null);
  const [notes, setNotes] = useState('');

  const item = items.find((i) => i.id === itemId) ?? null;
  const effectiveSupplier = supplierId ?? item?.preferredSupplierId ?? null;

  const reset = () => {
    setItemId(null);
    setQty(1);
    setReason('Manual');
    setSupplierId(null);
    setNotes('');
  };

  const submit = () => {
    if (itemId == null) {
      push('Pick an item to restock', 'error');
      return;
    }
    if (qty <= 0) {
      push('Quantity must be greater than zero', 'error');
      return;
    }
    const req = createRestockRequest({
      itemId,
      qtyRequested: qty,
      reason,
      supplierId: effectiveSupplier ?? undefined,
      notes,
    });
    push(`${req.requestNumber} raised`, 'success');
    reset();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New Restock Request"
      subtitle="Raise demand at the front of the procurement chain"
      icon={<ClipboardCheck className="h-5 w-5" />}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit}>Raise Request</Button>
        </>
      }
    >
      <div className="grid gap-5">
        <div>
          <FieldLabel>Item</FieldLabel>
          <Select
            value={itemId ?? ''}
            onChange={(e) => setItemId(e.target.value ? Number(e.target.value) : null)}
            aria-label="Item"
          >
            <option value="">Select an item…</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} — {i.currentStock} {i.unit} on hand
              </option>
            ))}
          </Select>
          {item && (
            <p className="mt-1.5 text-xs text-gray-400">
              Reorder point {item.reorderPoint} {item.unit} · par {item.parLevel} {item.unit} · est {money(item.unitCost)}/unit
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <FieldLabel>Quantity</FieldLabel>
            <NumberStepper value={qty} onChange={setQty} min={0} />
          </div>
          <div>
            <FieldLabel>Reason</FieldLabel>
            <Select value={reason} onChange={(e) => setReason(e.target.value as RestockReason)} aria-label="Reason">
              <option value="Manual">Manual</option>
              <option value="Low Stock">Low Stock</option>
              <option value="New Item">New Item</option>
            </Select>
          </div>
        </div>

        <div>
          <FieldLabel>Supplier</FieldLabel>
          <Select
            value={effectiveSupplier ?? ''}
            onChange={(e) => setSupplierId(e.target.value ? Number(e.target.value) : null)}
            aria-label="Supplier"
          >
            <option value="">Preferred / unassigned</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <FieldLabel>Notes</FieldLabel>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional context for this request…" />
        </div>
      </div>
    </Modal>
  );
}

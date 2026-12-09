'use client';

import { useState } from 'react';
import { Archive, Minus, Plus, PackageX, TriangleAlert } from 'lucide-react';
import {
  useSuppliers,
  useInventoryItems,
  useSupplierReturns,
  receiveGoods,
  type PurchaseOrder,
} from '@/lib/inventory-store';
import { actorName } from '@/lib/session-store';
import {
  Button,
  FieldLabel,
  Input,
  Modal,
  money,
  useToast,
} from '@/components/inventory/inventory-ui';
import { DateField } from '@/components/ui/date-field';

interface RecvLineState {
  itemId: number;
  accepted: number;
  damaged: number;
  rejected: number;
  unitCost: number;
  expiryDate: string;
}

const todayISO = () => new Date().toISOString().slice(0, 10);

function Stepper({
  label,
  hint,
  value,
  onChange,
  ariaLabel,
}: {
  label: string;
  hint: string;
  value: number;
  onChange: (next: number) => void;
  ariaLabel: string;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-[4px] border border-gray-200 bg-gray-50/60 p-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-semibold text-gray-800">{label}</span>
        <span className="text-[10px] text-gray-400">{hint}</span>
      </div>
      <div className="flex h-9 items-center overflow-hidden rounded-[4px] border border-gray-200 bg-white focus-within:border-black">
        <button
          type="button"
          disabled={value <= 0}
          onClick={() => onChange(Math.max(0, +(value - 1).toFixed(2)))}
          aria-label={`Decrease ${ariaLabel}`}
          className="flex h-full w-9 shrink-0 items-center justify-center border-r border-gray-200 text-gray-600 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <input
          type="number"
          min={0}
          step="any"
          value={value}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
          aria-label={ariaLabel}
          className="h-full w-full bg-transparent text-center text-xs font-bold tabular-nums text-gray-900 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <button
          type="button"
          onClick={() => onChange(+(value + 1).toFixed(2))}
          aria-label={`Increase ${ariaLabel}`}
          className="flex h-full w-9 shrink-0 items-center justify-center border-l border-gray-200 text-gray-600 transition-colors hover:bg-gray-50"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/**
 * Unified Goods Receiving modal shared by both Procurement and Receiving screens.
 * Supports receiving a single focused item line or all outstanding lines on a PO,
 * with clean Accepted / Damaged / Rejected steppers, optional unit cost & expiry,
 * replacement-pending support, and live fulfilment & payable math.
 */
export function ReceiveGoodsModal({
  po,
  focusItemId,
  onClose,
}: {
  po: PurchaseOrder;
  focusItemId?: number;
  onClose: () => void;
}) {
  const toast = useToast();
  const suppliers = useSuppliers();
  const items = useInventoryItems();
  const returns = useSupplierReturns();

  const supplierName = suppliers.find((s) => s.id === po.supplierId)?.name ?? '—';
  const poItems = focusItemId != null ? po.items.filter((it) => it.itemId === focusItemId) : po.items;

  const replacementOwedFor = (itemId: number) =>
    returns.reduce(
      (s, rt) =>
        rt.poId === po.id && rt.resolution === 'Replacement' && rt.status === 'Replacement Pending'
          ? s + rt.lines.filter((rl) => rl.itemId === itemId && rl.mode !== 'used').reduce((a, rl) => a + rl.qty, 0)
          : s,
      0,
    );

  const [lines, setLines] = useState<RecvLineState[]>(() =>
    poItems.map((it) => {
      const outstanding = Math.max(0, +(it.qtyOrdered - it.qtyReceived - (it.qtyCancelled ?? 0)).toFixed(2));
      const repOwed = replacementOwedFor(it.itemId);
      const target = outstanding > 0 ? outstanding : repOwed;
      return {
        itemId: it.itemId,
        accepted: target,
        damaged: 0,
        rejected: 0,
        unitCost: it.unitCost,
        expiryDate: '',
      };
    }),
  );
  const [receivedBy, setReceivedBy] = useState(actorName());
  const [notes, setNotes] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const patch = (itemId: number, update: Partial<RecvLineState>) =>
    setLines((prev) =>
      prev.map((x) => {
        if (x.itemId !== itemId) return x;
        const next = { ...x, ...update };
        next.accepted = Math.max(0, next.accepted);
        next.damaged = Math.max(0, next.damaged);
        next.rejected = Math.max(0, next.rejected);
        next.unitCost = Math.max(0, next.unitCost);
        return next;
      }),
    );

  const detail = poItems.map((it) => {
    const line = lines.find((l) => l.itemId === it.itemId)!;
    const invItem = items.find((i) => i.id === it.itemId);
    const unit = invItem?.unit ?? '';
    const outstanding = Math.max(0, +(it.qtyOrdered - it.qtyReceived - (it.qtyCancelled ?? 0)).toFixed(2));
    const replacementOwed = replacementOwedFor(it.itemId);
    const target = outstanding > 0 ? outstanding : replacementOwed;
    const accepted = line.accepted;
    const damaged = line.damaged;
    const rejected = line.rejected;
    const quarantined = +(damaged + rejected).toFixed(2);
    const receivingNow = +(accepted + quarantined).toFixed(2);
    const remaining = Math.max(0, +(target - accepted).toFixed(2));
    const variance = +(accepted - target).toFixed(2);
    const payable = +(accepted * line.unitCost).toFixed(2);
    const condition: 'Good' | 'Damaged' = damaged > 0 ? 'Damaged' : 'Good';
    const status: 'nothing' | 'short' | 'exact' | 'over' =
      receivingNow <= 0 ? 'nothing' : variance > 0 ? 'over' : variance < 0 ? 'short' : 'exact';

    return {
      it,
      line,
      unit,
      outstanding,
      replacementOwed,
      target,
      accepted,
      damaged,
      rejected,
      quarantined,
      receivingNow,
      remaining,
      variance,
      payable,
      condition,
      status,
    };
  });

  const canSave = detail.some((d) => d.receivingNow > 0) && !submitted;
  const nothingReceived = detail.every((d) => d.receivingNow <= 0);
  const anyOver = detail.some((d) => d.variance > 0);

  const totals = {
    accepted: +detail.reduce((s, d) => s + d.accepted, 0).toFixed(2),
    quarantined: +detail.reduce((s, d) => s + d.quarantined, 0).toFixed(2),
    remaining: +detail.reduce((s, d) => s + d.remaining, 0).toFixed(2),
    target: +detail.reduce((s, d) => s + d.target, 0).toFixed(2),
    payable: +detail.reduce((s, d) => s + d.payable, 0).toFixed(2),
  };
  const fulfillPct = totals.target > 0 ? Math.min(100, Math.round((totals.accepted / totals.target) * 100)) : 0;

  const confirmGRN = () => {
    if (!canSave) return;
    const payloadItems = detail
      .filter((d) => d.receivingNow > 0)
      .map((d) => ({
        itemId: d.it.itemId,
        itemName: d.it.itemName,
        qtyReceived: d.receivingNow,
        qtyRejected: d.quarantined,
        unitCost: d.line.unitCost,
        condition: d.condition,
        expiryDate: d.line.expiryDate || undefined,
      }));

    const res = receiveGoods({
      poId: po.id,
      supplierId: po.supplierId,
      dateReceived: todayISO(),
      receivedBy,
      notes,
      items: payloadItems,
    });

    if (res.duplicate) {
      toast.push('An identical GRN already exists — nothing was double-counted.', 'error');
      return;
    }
    if (!res.ok) {
      toast.push('Could not confirm the receipt.', 'error');
      return;
    }

    setSubmitted(true);
    const shorts = detail.filter((d) => d.status === 'short').length;
    const overs = detail.filter((d) => d.status === 'over').length;
    const tag =
      shorts || overs
        ? ` (${[shorts && `${shorts} short`, overs && `${overs} over`].filter(Boolean).join(', ')})`
        : '';
    toast.push(`GRN ${res.receiptNumber ?? ''} confirmed for ${po.poNumber}${tag}`.trim());
    onClose();
  };

  const singleItem = detail.length === 1 ? detail[0] : null;

  return (
    <Modal
      open
      onClose={onClose}
      title={singleItem ? `Receive ${singleItem.it.itemName}` : 'Goods Receiving'}
      subtitle={`${po.poNumber} · ${supplierName}`}
      icon={<Archive className="h-5 w-5" />}
      panelClassName="!w-[680px] !max-w-[95vw]"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <div className="flex items-center gap-2 rounded-sm border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs tabular-nums text-gray-600">
            <span>
              Into stock: <strong className="text-gray-900">{totals.accepted}</strong>
            </span>
            <span className="text-gray-300">·</span>
            <span>
              Payable: <strong className="text-gray-900">{money(totals.payable)}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={confirmGRN} disabled={!canSave}>
              {submitted ? 'Confirmed' : 'Confirm Receipt'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3.5">
        {/* Supplier & PO strip */}
        <div className="flex items-center justify-between gap-3 rounded-[4px] border border-gray-200 bg-gray-50/70 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-black text-xs font-bold uppercase text-white">
              {supplierName
                .split(' ')
                .filter(Boolean)
                .slice(0, 2)
                .map((w) => w[0])
                .join('')}
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-medium uppercase tracking-wider text-gray-400">Supplier</div>
              <div className="truncate text-xs font-semibold text-gray-900">{supplierName}</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-sm border border-gray-200 bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-gray-700">
              {po.poNumber}
            </span>
            <span className="rounded-sm bg-black px-2.5 py-1 text-[10.5px] font-semibold text-white">
              {po.status}
            </span>
          </div>
        </div>

        {/* Line item receiving cards */}
        <div className="inv-no-scrollbar flex max-h-[340px] flex-col gap-3 overflow-y-auto">
          {detail.map((d) => (
            <div
              key={d.it.itemId}
              className="rounded-[4px] border border-gray-200 bg-white p-3.5"
            >
              {/* Item header + status + ordered/received/pending */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate text-xs font-semibold text-gray-900">{d.it.itemName}</span>
                  <span
                    className={`rounded-sm px-2 py-0.5 text-[10px] font-semibold ${
                      d.status === 'exact'
                        ? 'bg-black text-white'
                        : d.status === 'nothing'
                          ? 'border border-gray-200 bg-gray-50 text-gray-500'
                          : 'border border-gray-300 bg-gray-100 text-gray-900'
                    }`}
                  >
                    {d.status === 'nothing'
                      ? 'Nothing Received'
                      : d.status === 'short'
                        ? `−${Math.abs(d.variance)} Short`
                        : d.status === 'over'
                          ? `+${d.variance} Over`
                          : 'Exact'}
                  </span>
                  {d.replacementOwed > 0 && d.outstanding === 0 && (
                    <span className="rounded-sm border border-gray-300 bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-800">
                      Replacement ({d.replacementOwed})
                    </span>
                  )}
                </div>

                <div className="flex items-center divide-x divide-gray-200 rounded-sm border border-gray-200 bg-gray-50/70 text-[10.5px] tabular-nums">
                  <span className="px-2 py-0.5 text-gray-500">
                    Ord <strong className="text-gray-900">{d.it.qtyOrdered}</strong>
                  </span>
                  <span className="px-2 py-0.5 text-gray-500">
                    Prev <strong className="text-gray-900">{d.it.qtyReceived}</strong>
                  </span>
                  <span className="px-2 py-0.5 text-gray-500">
                    Due <strong className="text-gray-900">{d.target}</strong>
                  </span>
                </div>
              </div>

              {/* Accepted / Damaged / Rejected steppers */}
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <Stepper
                  label={`Accepted${d.unit ? ` (${d.unit})` : ''}`}
                  hint="Into stock"
                  value={d.accepted}
                  onChange={(v) => patch(d.it.itemId, { accepted: v })}
                  ariaLabel={`accepted quantity for ${d.it.itemName}`}
                />
                <Stepper
                  label="Damaged"
                  hint="Not stocked"
                  value={d.damaged}
                  onChange={(v) => patch(d.it.itemId, { damaged: v })}
                  ariaLabel={`damaged quantity for ${d.it.itemName}`}
                />
                <Stepper
                  label="Rejected"
                  hint="Refused"
                  value={d.rejected}
                  onChange={(v) => patch(d.it.itemId, { rejected: v })}
                  ariaLabel={`rejected quantity for ${d.it.itemName}`}
                />
              </div>

              {/* Optional unit cost & expiry date */}
              <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-[11px] font-medium text-gray-600">
                  Unit Cost
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={d.line.unitCost}
                    onChange={(e) => patch(d.it.itemId, { unitCost: Math.max(0, Number(e.target.value) || 0) })}
                    className="h-9 w-full rounded-[4px] border border-gray-200 bg-white px-2.5 text-xs tabular-nums text-gray-900 focus:border-black focus:outline-none"
                  />
                </label>
                <div className="flex flex-col gap-1">
                  <FieldLabel>Expiry Date (optional)</FieldLabel>
                  <DateField
                    value={d.line.expiryDate}
                    onChange={(iso) => patch(d.it.itemId, { expiryDate: iso })}
                    placeholder="Pick expiry date"
                    className="h-9"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Live Receiving Summary */}
        <div className="rounded-[4px] border border-gray-200 bg-white p-3">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-gray-700">Fulfilment</span>
            <span className="font-bold tabular-nums text-gray-900">
              {totals.accepted} / {totals.target} units ({fulfillPct}%)
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-black transition-all" style={{ width: `${fulfillPct}%` }} />
          </div>
          <div className="mt-2.5 grid grid-cols-4 divide-x divide-gray-200 rounded-[4px] border border-gray-200 bg-gray-50/70 tabular-nums">
            <div className="px-2.5 py-1.5">
              <span className="block text-[9.5px] font-medium uppercase tracking-wide text-gray-400">Into Stock</span>
              <span className="text-xs font-bold text-gray-900">{totals.accepted}</span>
            </div>
            <div className="px-2.5 py-1.5">
              <span className="block text-[9.5px] font-medium uppercase tracking-wide text-gray-400">Not Stocked</span>
              <span className="text-xs font-bold text-gray-900">{totals.quarantined}</span>
            </div>
            <div className="px-2.5 py-1.5">
              <span className="block text-[9.5px] font-medium uppercase tracking-wide text-gray-400">Remaining</span>
              <span className="text-xs font-bold text-gray-900">{totals.remaining}</span>
            </div>
            <div className="px-2.5 py-1.5">
              <span className="block text-[9.5px] font-medium uppercase tracking-wide text-gray-400">Payable</span>
              <span className="text-xs font-bold text-gray-900">{money(totals.payable)}</span>
            </div>
          </div>
        </div>

        {anyOver && (
          <div className="flex items-center gap-2 rounded-[4px] border border-gray-300 bg-gray-50 px-3 py-2 text-xs text-gray-800">
            <TriangleAlert className="h-4 w-4 shrink-0 text-gray-900" />
            <span>Accepted quantity exceeds pending demand — this GRN will be flagged as over-received.</span>
          </div>
        )}

        {nothingReceived && (
          <div className="flex items-center gap-2 rounded-[4px] border border-gray-300 bg-gray-50 px-3 py-2 text-xs text-gray-700">
            <PackageX className="h-4 w-4 shrink-0 text-gray-700" />
            <span>Enter accepted, damaged, or rejected quantities to confirm a receipt.</span>
          </div>
        )}

        {/* Received By & Notes */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel>Received By</FieldLabel>
            <Input value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} />
          </div>
          <div>
            <FieldLabel>Notes</FieldLabel>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional GRN note..." />
          </div>
        </div>
      </div>
    </Modal>
  );
}

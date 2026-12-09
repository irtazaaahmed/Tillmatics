'use client';

/* -------------------------------------------------------------------------- */
/*  §18 Return to supplier — SHARED, scope-aware modal + action-icon trigger   */
/*                                                                             */
/*  The store's returnToSupplier() is anchored to a GRN (receipt) + batch and  */
/*  lets you send back RETURNABLE batch stock (batchReturnableQty): qtyRemaining */
/*  minus reserved & allocated. Consumed stock is already gone, and reserved /  */
/*  allocated stock is promised elsewhere so it is excluded — but damaged / QA- */
/*  hold (quarantined) units ARE returnable, since sending defects back is the  */
/*  main reason to return. A return is possible regardless of paid status.      */
/*                                                                             */
/*  This component lets procurement (PO scope), stock levels (item scope) and  */
/*  suppliers (supplier scope) all raise a return through the exact same flow  */
/*  as receiving (receipt scope). A scope may span several receipts, so on     */
/*  confirm we group the picked lines by their source GRN and call the store   */
/*  once per receipt.                                                          */
/* -------------------------------------------------------------------------- */

import { useMemo, useState } from 'react';
import { Undo2, Check, Plus, Minus } from 'lucide-react';
import {
  useReceipts,
  useBatches,
  useInventoryItems,
  useSupplierReturns,
  usePurchaseOrders,
  batchReturnableQty,
  batchQuarantinedQty,
  returnToSupplier,
  type ReturnLineMode,
} from '@/lib/inventory-store';
import { Modal, Button, EmptyPanel, useToast, money } from './inventory-ui';
import {
  groupReturnRows,
  rowModeCap,
  fanOutReturnQty,
  type ReturnableLine,
  type ReturnRow,
} from '@/lib/return-rows';

export type ReturnScope =
  | { kind: 'receipt'; id: number }
  /** A PO, optionally narrowed to one of its lines via `itemId`. */
  | { kind: 'po'; id: number; itemId?: number }
  | { kind: 'item'; id: number }
  /** A supplier; `ids` optionally covers merged/clustered accounts of the same supplier. */
  | { kind: 'supplier'; id: number; ids?: number[] };

/**
 * Returnable batch stock for a scope: every open lot with a source GRN that has
 * returnable quantity left. "Returnable" is NOT the same as freely-available:
 * damaged / quarantined (defective) units ARE returnable — sending defects back
 * is the main reason to raise a supplier return — while stock that is reserved
 * or allocated (promised to sale orders / in-flight transfers) is excluded
 * because it is not ours to hand back. Batches with no source receipt
 * (opening/adjustment lots) can never be returned because a return must
 * reference a real GRN.
 */
function useReturnableLines(scope: ReturnScope): ReturnableLine[] {
  const receipts = useReceipts();
  const batches = useBatches();
  const items = useInventoryItems();
  const returns = useSupplierReturns();
  const pos = usePurchaseOrders();

  return useMemo(() => {
    const receiptById = new Map(receipts.map((r) => [r.id, r]));
    const poById = new Map(pos.map((p) => [p.id, p]));
    return batches
      .filter((b) => {
        if (b.sourceReceiptId == null) return false;
        // A lot stays returnable while it still has PHYSICAL free stock on hand
        // or any ACCEPTED quantity that has not been returned/credited yet.
        // Consumed / reserved units are creditable through the 'Used' and 'Full'
        // paper-credit modes below — always measured against what was ACCEPTED
        // for the purchase, never the demanded quantity. Without this a
        // fully-consumed (or fully-reserved) lot would vanish from the modal
        // and its accepted quantity could never be returned.
        const priorReturned = +returns
          .reduce((s, rt) => s + rt.lines.filter((rl) => rl.batchId === b.id).reduce((a, rl) => a + rl.qty, 0), 0)
          .toFixed(3);
        const unReturnedAccepted = +Math.max(0, +Number(b.qtyReceived).toFixed(3) - priorReturned).toFixed(3);
        if (batchReturnableQty(b) <= 0 && unReturnedAccepted <= 0) return false;
        switch (scope.kind) {
          case 'receipt':
            return b.sourceReceiptId === scope.id;
          case 'po':
            return b.poId === scope.id && (scope.itemId == null || b.itemId === scope.itemId);
          case 'item':
            return b.itemId === scope.id;
          case 'supplier': {
            const r = receiptById.get(b.sourceReceiptId);
            if (r == null) return false;
            const ids = scope.ids && scope.ids.length ? scope.ids : [scope.id];
            return ids.includes(r.supplierId);
          }
          default:
            return false;
        }
      })
      .map((b) => {
        const receipt = receiptById.get(b.sourceReceiptId as number)!;
        const itemName = items.find((i) => i.id === b.itemId)?.name ?? `Item #${b.itemId}`;
        const returnable = batchReturnableQty(b);
        // Per-batch usage split. `qtyRemaining` is the UNUSED (not-yet-consumed)
        // stock; the rest of what was received has been used and is gone for good,
        // so it can never be returned. Of the unused stock, whatever is reserved /
        // allocated is promised elsewhere and is carved out too — leaving
        // `returnable` as the free, unused pieces the user may actually send back.
        const received = +Number(b.qtyReceived).toFixed(3);
        const onHand = +Number(b.qtyRemaining).toFixed(3);
        const used = +Math.max(0, received - onHand).toFixed(3);
        const committed = +Math.max(0, onHand - returnable).toFixed(3);
        // How much of what we can return is defective (damaged / quarantined),
        // capped by the returnable qty so it never exceeds what's shown.
        const defective = +Math.min(returnable, batchQuarantinedQty(b)).toFixed(3);
        // Everything already sent back for this lot (physical AND paper credits)
        // and the used portion that has never been credited — the 'Used' pool.
        const priorReturned = +returns
          .reduce((s, rt) => s + rt.lines.filter((rl) => rl.batchId === b.id).reduce((a, rl) => a + rl.qty, 0), 0)
          .toFixed(3);
        const usedNotCredited = +Math.max(0, received - priorReturned - onHand).toFixed(3);
        return { batch: b, receipt, itemName, poId: b.poId ?? null, poNumber: b.poId != null ? (poById.get(b.poId)?.poNumber ?? null) : null, received, used, onHand, committed, returnable, defective, priorReturned, usedNotCredited };
      })
      .filter((l) => l.receipt != null)
      .sort((a, b) => a.itemName.localeCompare(b.itemName) || a.batch.batchNo.localeCompare(b.batch.batchNo));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    batches,
    receipts,
    items,
    returns,
    pos,
    scope.kind,
    scope.id,
    scope.kind === 'po' ? scope.itemId : undefined,
    scope.kind === 'supplier' ? (scope.ids ?? []).join(',') : undefined,
  ]);
}

/** True when the given scope has any unused batch stock that can be returned. */
export function useHasReturnableStock(scope: ReturnScope): boolean {
  return useReturnableLines(scope).length > 0;
}

function scopeTitle(scope: ReturnScope, lines: ReturnableLine[]): string {
  switch (scope.kind) {
    case 'item':
      return lines[0]?.itemName ?? 'Return to Supplier';
    case 'po':
      return lines[0]?.receipt.receiptNumber ? `PO · ${lines[0]?.receipt.receiptNumber}` : 'Return to Supplier';
    case 'supplier':
      return 'Return to Supplier';
    default:
      return lines[0]?.receipt.receiptNumber ?? 'Return to Supplier';
  }
}

/**
 * The scope-aware return modal. Renders every returnable lot in the scope,
 * grouped visually by GRN, and lets the user enter a quantity per lot. Because
 * a scope can cover several GRNs, confirming groups the picked lines by receipt
 * and calls returnToSupplier once per receipt with the shared reason/resolution.
 */
export function SharedReturnModal({ scope, onClose }: { scope: ReturnScope; onClose: () => void }) {
  const toast = useToast();
  // Per-LOT lines (one per returnable lot) are grouped up to ITEM-level rows so
  // "Full" = everything ACTUALLY received for the item — even when one delivery
  // landed as several GRNs (e.g. 30 partial + 8 top-up = 38). Each row's mode
  // cap is the sum of the per-lot caps; on confirm the quantity is fanned back
  // out across the lots and the store is called once per source receipt.
  const lines = useReturnableLines(scope);
  const rows = groupReturnRows(lines);

  // NOTHING is selected up front — the user explicitly picks which item(s) to
  // send back by ticking each row. Selecting an item fills its full cap for the
  // active mode (still editable for a partial return); clearing the tick drops it.
  const rowKey = (r: ReturnRow): string => `${r.itemId}:${r.poId ?? r.receiptNumbers.join('-')}`;
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [qty, setQty] = useState<Record<string, number>>({});
  // Per-ITEM return MODE — the dynamic "what am I sending back" choice:
  //   unused    → only free unused stock (reserved/allocated stays promised)
  //   used      → credit for pieces already consumed (paper credit, no stock)
  //   full      → everything received for the item (on-hand part + used part)
  //   remaining → everything still physically on hand (holds release with it)
  const [modes, setModes] = useState<Record<string, ReturnLineMode>>({});
  const [reason, setReason] = useState('');
  const [resolution, setResolution] = useState<'Credit' | 'Replacement'>('Credit');

  const modeOf = (r: ReturnRow): ReturnLineMode => modes[rowKey(r)] ?? 'unused';
  // What the user MAY send back for the whole purchase under each mode — the
  // SUM of the per-lot ACCEPTED caps, so "Full" covers every lot of the
  // purchase (never the demand, never other purchases' lots). Store re-validates.
  const capOf = (r: ReturnRow, m: ReturnLineMode): number => rowModeCap(r, m);

  // Picking a mode selects the item and pre-fills its cap — one tap returns
  // Used / Unused / the Full item / whatever Remains (all still editable).
  const setMode = (r: ReturnRow, m: ReturnLineMode) => {
    const k = rowKey(r);
    setModes((p) => ({ ...p, [k]: m }));
    setSelected((p) => ({ ...p, [k]: true }));
    setQty((p) => ({ ...p, [k]: capOf(r, m) }));
  };
  // Ticking a row must ALWAYS do something visible. When the active mode's cap
  // is 0 — a fully-consumed or fully-reserved lot with no free stock — the tick
  // raises to the accepted-basis 'full' (then 'used', then 'remaining') so it
  // prefills a real return quantity instead of a silent no-op. Mode and
  // quantity stay fully editable afterwards.
  const bestCapMode = (r: ReturnRow): ReturnLineMode => {
    if (capOf(r, modeOf(r)) > 0) return modeOf(r);
    if (capOf(r, 'full') > 0) return 'full';
    if (capOf(r, 'used') > 0) return 'used';
    if (capOf(r, 'remaining') > 0) return 'remaining';
    return modeOf(r);
  };
  const toggleOne = (r: ReturnRow, on: boolean) => {
    const k = rowKey(r);
    const mode = bestCapMode(r);
    if (on && mode !== modeOf(r)) setModes((p) => ({ ...p, [k]: mode }));
    setSelected((p) => ({ ...p, [k]: on }));
    setQty((p) => ({ ...p, [k]: on ? capOf(r, mode) : 0 }));
  };
  const toggleAll = (on: boolean) => {
    setSelected(Object.fromEntries(rows.map((r) => [rowKey(r), on])));
    setQty(Object.fromEntries(rows.map((r) => [rowKey(r), on ? capOf(r, bestCapMode(r)) : 0])));
    if (on) {
      const raised = rows.filter((r) => capOf(r, modeOf(r)) <= 0 && bestCapMode(r) !== modeOf(r));
      if (raised.length) setModes((p) => ({ ...p, ...Object.fromEntries(raised.map((r) => [rowKey(r), bestCapMode(r)])) }));
    }
  };

  const pickedRows = rows
    .map((r) => ({ row: r, qty: selected[rowKey(r)] ? Math.min(qty[rowKey(r)] ?? 0, capOf(r, modeOf(r))) : 0 }))
    .filter((p) => p.qty > 0);
  const totalQty = pickedRows.reduce((s, p) => s + p.qty, 0);
  const creditPreview = +pickedRows.reduce((s, p) => s + p.qty * p.row.unitCost, 0).toFixed(2);
  const allSelected = rows.length > 0 && rows.every((r) => selected[rowKey(r)]);
  const someSelected = rows.some((r) => selected[rowKey(r)]);

  const confirm = () => {
    if (pickedRows.length === 0) return;
    // Reason is optional — fall back to a sensible default so the return can be
    // raised purely by picking a batch + quantity.
    const finalReason = reason.trim() || 'Returned to supplier';
    // Fan each item-level quantity back out across its lots (deterministic,
    // lot caps respected), then group the resulting per-lot lines by their
    // source GRN — the store returns once per receipt.
    const byReceipt = new Map<number, { itemId: number; batchId: number; qty: number; mode?: ReturnLineMode }[]>();
    for (const p of pickedRows) {
      const m = modeOf(p.row);
      for (const f of fanOutReturnQty(p.row, p.qty, m)) {
        const rid = f.lot.receipt.id;
        const arr = byReceipt.get(rid) ?? [];
        arr.push({ itemId: f.lot.batch.itemId, batchId: f.lot.batch.id, qty: f.qty, mode: m });
        byReceipt.set(rid, arr);
      }
    }

    let created = 0;
    let credited = 0;
    let failure: string | null = null;
    for (const [receiptId, groupLines] of Array.from(byReceipt.entries())) {
      const res = returnToSupplier({ receiptId, lines: groupLines, reason: finalReason, resolution });
      if (!res.ok) {
        failure = res.reason ?? 'Could not create the return.';
        break;
      }
      created += 1;
      credited += res.ret?.creditAmount ?? 0;
    }

    if (failure) {
      toast.push(failure, 'error');
      return;
    }
    toast.push(
      `${created} return${created > 1 ? 's' : ''} created · ${money(credited)} ${resolution === 'Credit' ? 'credited back to supplier' : 'replacement pending'}.`,
    );
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Return to Supplier"
      subtitle={scopeTitle(scope, lines)}
      icon={<Undo2 className="h-5 w-5" />}
      panelClassName="font-rubik"
      bodyClassName="overflow-hidden bg-gray-50/60"
      footer={
        <>
          <div className="mr-auto flex items-center gap-2 rounded-full bg-gray-100 px-3.5 py-1.5 text-xs text-gray-500">
            {pickedRows.length > 0 ? (
              <>
                <span className="tabular-nums font-semibold text-gray-900">{totalQty}</span>
                <span>unit{totalQty === 1 ? '' : 's'} across</span>
                <span className="tabular-nums font-semibold text-gray-900">{pickedRows.length}</span>
                <span>item{pickedRows.length === 1 ? '' : 's'}</span>
              </>
            ) : (
              <span>Select an item to return</span>
            )}
          </div>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={confirm} disabled={pickedRows.length === 0}>
            <Undo2 className="mr-1.5 h-4 w-4" />
            Return · {money(creditPreview)}
          </Button>
        </>
      }
    >
      <div className="flex h-full flex-col gap-4">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          {/* Fixed-layout table: columns share the container width, no horizontal scroll */}
          {/* Header lives in its own table so the scrollbar starts strictly below it */}
          <table data-erp-table="true" className="w-full table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-10" />
              <col className="w-[20%]" />
              <col className="w-[9%]" />
              <col className="w-[6%]" />
              <col className="w-[6%]" />
              <col className="w-[7%]" />
              <col className="w-[8%]" />
              <col className="w-[152px]" />
              <col className="w-[124px]" />
              <col className="w-[10%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-gray-900 bg-black text-[12px] text-white">
                <th className="text-[12px] font-normal px-3 py-3 text-center" />
                <th className="text-[12px] px-3 py-3 text-left font-normal">Item / Batch</th>
                <th className="text-[12px] px-3 py-3 text-center font-normal">Per unit</th>
                <th className="text-[12px] px-3 py-3 text-center font-normal">Qty</th>
                <th className="text-[12px] px-3 py-3 text-center font-normal">Used</th>
                <th className="text-[12px] px-3 py-3 text-center font-normal">Unused</th>
                <th className="text-[12px] px-3 py-3 text-center font-normal">Returnable</th>
                <th className="text-[12px] px-3 py-3 text-center font-normal">Mode</th>
                <th className="text-[12px] px-3 py-3 text-center font-normal">Return qty</th>
                <th className="text-[12px] px-3 py-3 text-center font-normal">Amount</th>
              </tr>
            </thead>
          </table>
          {/* Scrollable body: only the rows scroll, so the scrollbar sits below the header */}
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto">
            <table data-erp-table="true" className={`w-full table-fixed border-collapse text-sm${rows.length === 0 ? ' h-full' : ''}`}>
              <colgroup>
                <col className="w-10" />
                <col className="w-[20%]" />
                <col className="w-[9%]" />
                <col className="w-[6%]" />
                <col className="w-[6%]" />
                <col className="w-[7%]" />
                <col className="w-[8%]" />
                <col className="w-[152px]" />
                <col className="w-[124px]" />
                <col className="w-[10%]" />
              </colgroup>
              <tbody className="divide-y divide-gray-100">
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No returnable batch stock for this selection" />
                    </td>
                  </tr>
                )}
                {rows.map((r) => {
                  const k = rowKey(r);
                  const isSel = !!selected[k];
                  const cap = capOf(r, modeOf(r));
                  const lineQty = isSel ? Math.min(qty[k] ?? 0, cap) : 0;
                  const lineCredit = +(lineQty * r.unitCost).toFixed(2);
                  const setLineQty = (v: number) =>
                    setQty((p) => ({ ...p, [k]: Math.max(0, Math.min(v, cap)) }));
                  const itemDefective = +r.lots.reduce((s, l) => s + l.defective, 0).toFixed(3);
                  const itemCommitted = +r.lots.reduce((s, l) => s + l.committed, 0).toFixed(3);
                  return (
                    <tr
                      key={k}
                      className={`transition-colors ${isSel ? 'bg-gray-50' : 'hover:bg-gray-50/60'}`}
                    >
                      <td className="text-[12px] font-normal px-3 py-3 align-middle">
                        <button
                          type="button"
                          onClick={() => toggleOne(r, !isSel)}
                          aria-label={isSel ? `Deselect ${r.itemName}` : `Select ${r.itemName}`}
                          className={`mx-auto mt-0.5 flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${isSel ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 text-transparent hover:border-gray-400'}`}
                        >
                          <Check className="h-3.5 w-3.5" strokeWidth={3} />
                        </button>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 align-middle">
                        <div className="flex flex-col items-start gap-1.5">
                          <span className="block w-full truncate text-[12px] font-semibold text-gray-900">{r.itemName}</span>
                          {itemDefective > 0 && (
                            <span className="inline-flex items-center rounded-full bg-gray-900 px-2 py-0.5 text-[12px] font-normal text-white">
                              {itemDefective} defective
                            </span>
                          )}
                          {itemCommitted > 0 && (
                            <span className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-[12px] font-normal text-gray-500">
                              {itemCommitted} reserved
                            </span>
                          )}
                          {r.lots.length > 1 && (
                            <span className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-[12px] font-normal text-gray-500">
                              {r.lots.length} lots
                            </span>
                          )}
                          {r.poNumber ? (
                            <span className="inline-flex max-w-full items-center truncate whitespace-nowrap rounded-md border border-gray-200 bg-gray-50 px-2 py-0.5 text-[10px] font-medium text-gray-600">
                              {r.poNumber}
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-[12px] font-normal text-gray-500">
                              Manual GRN
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[12px] text-gray-400">
                          {r.lots.map((l) => l.batch.batchNo).join(' · ')}
                        </div>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center align-middle tabular-nums text-gray-900">
                        {money(r.unitCost)}
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center align-middle tabular-nums text-gray-500">{r.received}</td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center align-middle tabular-nums text-gray-400">{r.used}</td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center align-middle tabular-nums text-gray-600">{r.onHand}</td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center align-middle tabular-nums text-gray-900">
                        {r.returnable}
                      </td>
                      <td className="text-[12px] font-normal px-2 py-3 align-middle">
                        <div className="grid grid-cols-2 gap-1.5">
                          {([
                            ['unused', 'Unused'],
                            ['used', 'Used'],
                            ['full', 'Full'],
                            ['remaining', 'Left'],
                          ] as [ReturnLineMode, string][]).map(([m, label]) => (
                            <button
                              key={m}
                              type="button"
                              disabled={capOf(r, m) <= 0}
                              onClick={() => setMode(r, m)}
                              title={
                                m === 'unused'
                                  ? 'Return free unused stock (reserved/allocated stays promised)'
                                  : m === 'used'
                                    ? 'Credit pieces already consumed (paper credit — no stock moves)'
                                    : m === 'full'
                                      ? 'Everything ACCEPTED for this purchase order — on-hand part plus the used part as credit (never the demanded qty)'
                                      : 'Everything left on hand, releasing reserved/allocated holds'
                              }
                              aria-pressed={modeOf(r) === m && isSel}
                              className={`whitespace-nowrap rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:border-gray-100 disabled:bg-gray-50 disabled:text-gray-300 ${
                                modeOf(r) === m && isSel
                                  ? 'border-black bg-black text-white shadow-xs'
                                  : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400 hover:bg-gray-50'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 align-middle">
                        <div className="flex items-center justify-center gap-1.5">
                          <div className="flex items-center rounded-lg border border-gray-200 bg-white">
                            <button
                              type="button"
                              disabled={!isSel || lineQty <= 0}
                              onClick={() => setLineQty(lineQty - 1)}
                              className="flex h-8 w-6 items-center justify-center rounded-l-lg text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
                              aria-label="Decrease return quantity"
                            >
                              <Minus className="h-2.5 w-2.5" strokeWidth={2.5} />
                            </button>
                            <input
                              type="number"
                              min={0}
                              max={cap}
                              disabled={!isSel}
                              value={isSel ? qty[rowKey(r)] || '' : ''}
                              onChange={(e) => setLineQty(Number(e.target.value))}
                              placeholder={isSel ? '0' : '—'}
                              className="h-8 w-10 border-x border-gray-200 text-center text-[12px] tabular-nums focus:outline-none focus:ring-2 focus:ring-inset focus:ring-gray-300 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-300 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                              aria-label={`Return quantity for ${r.itemName}`}
                            />
                            <button
                              type="button"
                              disabled={!isSel || lineQty >= cap}
                              onClick={() => setLineQty(lineQty + 1)}
                              className="flex h-8 w-6 items-center justify-center rounded-r-lg text-gray-500 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
                              aria-label="Increase return quantity"
                            >
                              <Plus className="h-2.5 w-2.5" strokeWidth={2.5} />
                            </button>
                          </div>
                        </div>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center align-middle">
                        <span
                          className={`text-[12px] font-normal tabular-nums ${lineQty > 0 ? 'text-gray-900' : 'text-gray-300'}`}
                        >
                          {lineQty > 0 ? money(lineCredit) : '—'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Compact action-icon trigger. The icon is ALWAYS rendered on every row so the
 * action is consistently discoverable. When the scope recognises unused
 * received batch stock (a real GRN with available units) the icon is active and
 * opens the shared modal; when there is nothing returnable it stays visible but
 * disabled (greyed out, non-interactive) rather than disappearing.
 */
export function ReturnActionButton({
  scope,
  label = 'Return to supplier',
  className,
}: {
  scope: ReturnScope;
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const hasReturnable = useHasReturnableStock(scope);
  const activeClass =
    className ??
    'inline-flex h-7 w-7 items-center justify-center rounded-lg text-gray-900 transition-colors hover:text-gray-900';
  // When there's nothing returnable the icon stays put but is visibly muted and
  // non-interactive (hover styles are irrelevant because pointer events are off).
  const buttonClass = hasReturnable
    ? activeClass
    : `${activeClass} pointer-events-none cursor-not-allowed opacity-40`;
  return (
    <>
      <button
        type="button"
        disabled={!hasReturnable}
        aria-disabled={!hasReturnable}
        onClick={(e) => {
          e.stopPropagation();
          if (!hasReturnable) return;
          setOpen(true);
        }}
        title={hasReturnable ? label : `${label} — no unused received stock to return`}
        aria-label={hasReturnable ? label : `${label} (unavailable — no unused received stock)`}
        className={buttonClass}
      >
        <Undo2 className="h-[15px] w-[15px]" />
      </button>
      {open && hasReturnable && <SharedReturnModal scope={scope} onClose={() => setOpen(false)} />}
    </>
  );
}

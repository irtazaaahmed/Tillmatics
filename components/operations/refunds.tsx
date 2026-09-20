'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Undo2,
  Wallet,
  Clock,
  CheckCircle2,
  Plus,
  X,
  Search,
  ShieldCheck,
  Minus,
  Ban,
} from 'lucide-react';
import { currency, Panel, StatCard } from '@/components/reports/report-ui';
import { usePosOrders, usePosRefunds, type PosOrder, type PosRefund, type RefundMethod, type RefundReason } from '@/lib/pos-store';
import {
  StatusBadge,
  EmptyState,
  orderLabel,
  dateTimeLabel,
  PAYMENT_LABEL,
  type BadgeTone,
} from '@/components/operations/operations-ui';
import {
  REFUND_REASONS,
  REFUND_REASON_LABEL,
  REFUND_METHODS,
  REFUND_METHOD_LABEL,
  REFUND_STATUS_LABEL,
  refundLabel,
  orderKeyOf,
  nextRefundNumber,
  createRefundRequest,
  decideRefund,
  finalizeRefund,
} from '@/lib/refund-service';
import { verifyApproverPin } from '@/lib/manager-store';
import { actorName } from '@/lib/session-store';

/**
 * Refunds — Operations screen.
 *
 * A full refund workflow (pending -> approved -> completed / rejected) backed
 * by the shared `refunds` store. All money movement goes through the single
 * shared refund service (`@/lib/refund-service`) which the cashier's own
 * in-transaction refunds also use — completing a refund runs the gateway
 * money-return and writes a linked record visible in Order History.
 */

// Manager PIN required to release a refund above the configurable threshold:
// any active owner/manager's saved 6-digit Staff password (see verifyApproverPin).
const DEFAULT_THRESHOLD = 2000;

const STATUS_TONE: Record<PosRefund['status'], BadgeTone> = {
  pending: 'warning',
  approved: 'info',
  rejected: 'neutral',
  completed: 'success',
};

/** Remaining refundable value on an order (total − already refunded). */
const remainingRefundable = (o: PosOrder) =>
  Math.max(0, (o.total ?? 0) - ((o.refundAmount as number) || 0));

export default function Refunds() {
  const orders = usePosOrders();
  const refunds = usePosRefunds();

  const [tab, setTab] = useState<'pending' | 'processed'>('pending');
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD);
  const [query, setQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [prefillOrder, setPrefillOrder] = useState<PosOrder | null>(null);
  const [pinGate, setPinGate] = useState<PosRefund | null>(null);

  // Deep-link from Order History's [Refund] shortcut: open the New Refund modal
  // pre-selected to the order it was launched for.
  useEffect(() => {
    const openFor = (label?: string) => {
      if (!label) return;
      const match = orders.find((o) => orderLabel(o.orderNumber) === label && o.status === 'PAID');
      if (match) {
        setPrefillOrder(match);
        setModalOpen(true);
      } else {
        setQuery(label);
      }
    };
    const slot = (window as unknown as { __posRefundPrefill?: { label?: string } }).__posRefundPrefill;
    if (slot?.label) {
      openFor(slot.label);
      (window as unknown as { __posRefundPrefill?: unknown }).__posRefundPrefill = undefined;
    }
    const onPrefill = (e: Event) => openFor((e as CustomEvent<{ label?: string }>).detail?.label);
    window.addEventListener('pos:prefill-refund', onPrefill as EventListener);
    return () => window.removeEventListener('pos:prefill-refund', onPrefill as EventListener);
  }, [orders]);

  const pendingCount = refunds.filter((r) => r.status === 'pending').length;

  const stats = useMemo(() => {
    const approved = refunds.filter((r) => r.status === 'approved').length;
    const completed = refunds.filter((r) => r.status === 'completed');
    const totalRefunded = completed.reduce((s, r) => s + r.amount, 0);
    return { pending: pendingCount, approved, completed: completed.length, totalRefunded };
  }, [refunds, pendingCount]);

  const kpis = [
    { label: 'Pending Requests', value: String(stats.pending), delta: '', positive: false, hint: 'Awaiting manager approval', icon: Clock },
    { label: 'Approved', value: String(stats.approved), delta: '', positive: true, hint: 'Approved, awaiting completion', icon: ShieldCheck },
    { label: 'Completed', value: String(stats.completed), delta: '', positive: true, hint: 'Refunds fully processed', icon: CheckCircle2 },
    { label: 'Total Refunded', value: currency(stats.totalRefunded), delta: '', positive: false, hint: 'Money returned to customers', icon: Wallet },
  ];

  const inTab = useMemo(() => {
    const belongs = (r: PosRefund) =>
      tab === 'pending'
        ? r.status === 'pending' || r.status === 'approved'
        : r.status === 'completed' || r.status === 'rejected';
    const q = query.trim().toLowerCase();
    return refunds
      .filter(belongs)
      .filter((r) => {
        if (!q) return true;
        return (
          refundLabel(r.refundNumber).toLowerCase().includes(q) ||
          orderLabel(r.orderNumber).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [refunds, tab, query]);

  const handleComplete = (r: PosRefund) => {
    if (r.amount > threshold) {
      setPinGate(r);
    } else {
      finalizeRefund(r);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-black text-white">
            <Undo2 className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-base font-bold text-gray-900">Refunds</h1>
            <p className="text-xs text-gray-500">
              {pendingCount} refund{pendingCount === 1 ? '' : 's'} pending approval
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-600">
            Approval threshold
            <span className="text-gray-400">≥</span>
            <input
              type="number"
              min={0}
              step={100}
              value={threshold}
              onChange={(e) => setThreshold(Math.max(0, Number(e.target.value) || 0))}
              className="w-20 rounded-md border border-gray-200 bg-gray-50 px-2 py-1 text-right tabular-nums text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              setPrefillOrder(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-black px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-gray-800"
          >
            <Plus className="h-4 w-4" /> New Refund
          </button>
        </div>
      </div>

      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
      {/* KPIs */}
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white p-1 shadow-sm">
        {(
          [
            { id: 'pending', label: 'Pending Approval', count: stats.pending + stats.approved },
            { id: 'processed', label: 'Processed', count: refunds.length - stats.pending - stats.approved },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                active ? 'bg-black text-white' : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              {t.label}
              <span
                className={`rounded-full px-1.5 text-xs tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-600'
                }`}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Table */}
      <Panel
        title={tab === 'pending' ? 'Pending Approval' : 'Processed Refunds'}
        subtitle={
          tab === 'pending'
            ? 'Requests awaiting manager approval or completion'
            : 'Completed and rejected refunds'
        }
        action={
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-gray-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search refund # or order #"
              className="w-full min-w-[180px] rounded-lg border border-gray-300 bg-white py-1.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black/10 sm:w-64"
            />
          </div>
        }
      >
        {refunds.length === 0 ? (
          <EmptyState
            icon={Undo2}
            title="No refunds yet"
            message="Start a refund with the New Refund button. Requests appear here and flow through approval to completion."
          />
        ) : inTab.length === 0 ? (
          <EmptyState
            icon={Undo2}
            title={tab === 'pending' ? 'Nothing pending' : 'Nothing processed yet'}
            message={
              tab === 'pending'
                ? 'There are no refunds awaiting approval or completion.'
                : 'Completed and rejected refunds will be listed here.'
            }
          />
        ) : (
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                  <th className="px-3 py-2.5">Refund #</th>
                  <th className="px-3 py-2.5">Original Order #</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5 text-right">Amount</th>
                  <th className="px-3 py-2.5">Reason</th>
                  <th className="px-3 py-2.5">Requested by</th>
                  <th className="px-3 py-2.5 text-center">Status</th>
                  <th className="px-3 py-2.5 text-center">Action</th>
                </tr>
              </thead>
              <tbody>
                {inTab.map((r) => (
                  <tr key={r.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-2.5 font-semibold text-gray-900">{refundLabel(r.refundNumber)}</td>
                    <td className="px-3 py-2.5 text-gray-700">{orderLabel(r.orderNumber)}</td>
                    <td className="px-3 py-2.5 text-gray-500">{dateTimeLabel(r.createdAt)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-gray-900">
                      {currency(r.amount)}
                      <span className="ml-1 text-[11px] font-normal text-gray-400">
                        {r.isPartial ? 'partial' : 'full'} · {REFUND_METHOD_LABEL[r.method]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-gray-700">{REFUND_REASON_LABEL[r.reason]}</td>
                    <td className="px-3 py-2.5 text-gray-700">{r.requestedBy}</td>
                    <td className="px-3 py-2.5 text-center">
                      <StatusBadge label={REFUND_STATUS_LABEL[r.status]} tone={STATUS_TONE[r.status]} />
                    </td>
                    <td className="px-3 py-2.5">
                      <RowActions
                        refund={r}
                        threshold={threshold}
                        onApprove={() => decideRefund(r.id, 'approved', actorName())}
                        onReject={() => decideRefund(r.id, 'rejected', actorName())}
                        onComplete={() => handleComplete(r)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {modalOpen && (
        <NewRefundModal
          orders={orders}
          existingRefunds={refunds}
          initialOrder={prefillOrder}
          onClose={() => {
            setModalOpen(false);
            setPrefillOrder(null);
          }}
        />
      )}

      {pinGate && (
        <ManagerPinModal
          amount={pinGate.amount}
          threshold={threshold}
          onCancel={() => setPinGate(null)}
          onVerified={() => {
            finalizeRefund(pinGate);
            setPinGate(null);
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------- Row actions ------------------------------ */

function RowActions({
  refund,
  threshold,
  onApprove,
  onReject,
  onComplete,
}: {
  refund: PosRefund;
  threshold: number;
  onApprove: () => void;
  onReject: () => void;
  onComplete: () => void;
}) {
  if (refund.status === 'completed') {
    return <span className="block text-center text-xs text-gray-400">Processed</span>;
  }
  if (refund.status === 'rejected') {
    return <span className="block text-center text-xs text-gray-400">Rejected</span>;
  }
  return (
    <div className="flex items-center justify-center gap-1.5">
      {refund.status === 'pending' && (
        <button
          type="button"
          onClick={onApprove}
          className="inline-flex items-center gap-1 rounded-lg bg-black px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-gray-800"
        >
          <ShieldCheck className="h-3.5 w-3.5" /> Approve
        </button>
      )}
      {refund.status === 'approved' && (
        <button
          type="button"
          onClick={onComplete}
          title={refund.amount > threshold ? 'Requires manager PIN' : undefined}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700"
        >
          <CheckCircle2 className="h-3.5 w-3.5" /> Complete
        </button>
      )}
      <button
        type="button"
        onClick={onReject}
        className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-semibold text-gray-700 transition-colors hover:border-red-400 hover:text-red-600"
      >
        <Ban className="h-3.5 w-3.5" /> Reject
      </button>
    </div>
  );
}

/* ---------------------------- Manager PIN modal --------------------------- */

function ManagerPinModal({
  amount,
  threshold,
  onCancel,
  onVerified,
}: {
  amount: number;
  threshold: number;
  onCancel: () => void;
  onVerified: () => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);

  const submit = () => {
    if (verifyApproverPin(pin)) onVerified();
    else setError(true);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onCancel}>
      <div
        className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-black text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-gray-900">Manager Approval</h2>
            <p className="text-xs text-gray-500">Refund of {currency(amount)} exceeds the {currency(threshold)} threshold</p>
          </div>
        </div>
        <label className="mt-5 block text-xs font-semibold text-gray-600">Enter manager PIN</label>
        <input
          autoFocus
          type="password"
          inputMode="numeric"
          value={pin}
          onChange={(e) => {
            setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 6));
            setError(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit();
          }}
          placeholder="••••••"
          className={`mt-1.5 w-full rounded-lg border bg-white px-3 py-2 text-center text-lg tracking-[0.5em] text-gray-900 focus:outline-none focus:ring-2 ${
            error ? 'border-red-500 focus:ring-red-200' : 'border-gray-300 focus:ring-black/10'
          }`}
        />
        {error && <p className="mt-1.5 text-xs font-medium text-red-500">Invalid manager PIN. Please try again.</p>}
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={pin.length < 6}
            className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-gray-800 disabled:opacity-40"
          >
            Approve &amp; Complete
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------- New Refund modal ---------------------------- */

function NewRefundModal({
  orders,
  existingRefunds,
  initialOrder,
  onClose,
}: {
  orders: PosOrder[];
  existingRefunds: PosRefund[];
  initialOrder: PosOrder | null;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<PosOrder | null>(initialOrder);
  const [scope, setScope] = useState<'full' | 'partial'>('full');
  const [lineQty, setLineQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<RefundReason>('wrong-item');
  const [notes, setNotes] = useState('');
  const [method, setMethod] = useState<RefundMethod>('original');

  // Only settled orders with refundable value remaining can be refunded.
  const refundable = useMemo(
    () => orders.filter((o) => o.status === 'PAID' && remainingRefundable(o) > 0),
    [orders],
  );

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = refundable.sort((a, b) => b.createdAt - a.createdAt);
    if (!q) return base.slice(0, 8);
    return base
      .filter(
        (o) =>
          orderLabel(o.orderNumber).toLowerCase().includes(q) ||
          String((o.customerName as string) || '').toLowerCase().includes(q) ||
          String((o.customerPhone as string) || '').toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [refundable, search]);

  const remaining = selected ? remainingRefundable(selected) : 0;

  const partialLines = useMemo(() => {
    if (!selected) return [];
    return (selected.items || []).map((it) => {
      const qty = lineQty[it.id] || 0;
      return { id: it.id, name: it.name, price: it.price, quantity: qty, total: it.price * qty };
    });
  }, [selected, lineQty]);

  const partialAmount = partialLines.reduce((s, l) => s + l.total, 0);
  const amount = scope === 'full' ? remaining : Math.min(partialAmount, remaining);
  const canSubmit = !!selected && amount > 0 && amount <= remaining + 0.001;

  const pickOrder = (o: PosOrder) => {
    setSelected(o);
    setScope('full');
    setLineQty({});
  };

  const stepQty = (itemId: string, max: number, delta: number) =>
    setLineQty((prev) => {
      const next = Math.max(0, Math.min(max, (prev[itemId] || 0) + delta));
      return { ...prev, [itemId]: next };
    });

  const submit = () => {
    if (!selected || !canSubmit) return;
    createRefundRequest({
      order: selected,
      amount,
      isPartial: scope === 'partial',
      lines: scope === 'partial' ? partialLines.filter((l) => l.quantity > 0) : undefined,
      reason,
      notes: notes.trim() || undefined,
      method,
      requestedBy: actorName(),
      refundNumber: nextRefundNumber(existingRefunds),
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-black text-white">
              <Undo2 className="h-4 w-4" />
            </div>
            <h2 className="text-base font-bold text-gray-900">New Refund</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {/* Step 1 — pick the original order */}
          <p className="text-xs font-bold uppercase tracking-wide text-gray-400">1 · Original order</p>
          {!selected ? (
            <div className="mt-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-3 h-4 w-4 text-gray-400" />
                <input
                  autoFocus
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search order # or customer…"
                  className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black/10"
                />
              </div>
              <div className="mt-2 flex flex-col gap-1.5">
                {results.length === 0 ? (
                  <p className="rounded-lg bg-gray-50 px-3 py-4 text-center text-sm text-gray-500">
                    No refundable orders found. Only settled orders with a remaining balance can be refunded.
                  </p>
                ) : (
                  results.map((o) => (
                    <button
                      key={orderKeyOf(o)}
                      type="button"
                      onClick={() => pickOrder(o)}
                      className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2 text-left transition-colors hover:border-black"
                    >
                      <span>
                        <span className="font-semibold text-gray-900">{orderLabel(o.orderNumber)}</span>
                        <span className="ml-2 text-xs text-gray-500">{dateTimeLabel(o.createdAt)}</span>
                      </span>
                      <span className="text-sm font-semibold tabular-nums text-gray-900">
                        {currency(remainingRefundable(o))}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="mt-2 flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
              <div>
                <p className="font-semibold text-gray-900">{orderLabel(selected.orderNumber)}</p>
                <p className="text-xs text-gray-500">
                  {dateTimeLabel(selected.createdAt)} · {PAYMENT_LABEL[selected.paymentMethod]} · Refundable{' '}
                  {currency(remaining)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setLineQty({});
                }}
                className="text-xs font-semibold text-gray-500 underline-offset-2 hover:text-black hover:underline"
              >
                Change
              </button>
            </div>
          )}

          {selected && (
            <>
              {/* Step 2 — full or partial */}
              <p className="mt-5 text-xs font-bold uppercase tracking-wide text-gray-400">2 · Amount</p>
              <div className="mt-2 flex gap-2">
                {(['full', 'partial'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setScope(s)}
                    className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold capitalize transition-colors ${
                      scope === s ? 'border-black bg-black text-white' : 'border-gray-300 text-gray-700 hover:border-gray-400'
                    }`}
                  >
                    {s === 'full' ? `Full refund (${currency(remaining)})` : 'Partial refund'}
                  </button>
                ))}
              </div>

              {scope === 'partial' && (
                <div className="mt-2 flex flex-col gap-1.5">
                  {(selected.items || []).map((it) => {
                    const qty = lineQty[it.id] || 0;
                    return (
                      <div
                        key={it.id}
                        className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-gray-800">{it.name}</p>
                          <p className="text-xs text-gray-500">
                            {currency(it.price)} · up to {it.quantity}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => stepQty(it.id, it.quantity, -1)}
                            disabled={qty <= 0}
                            aria-label={`Reduce ${it.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-md border border-gray-300 text-gray-700 transition-colors hover:border-black disabled:opacity-30"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-6 text-center text-sm font-semibold tabular-nums text-gray-900">{qty}</span>
                          <button
                            type="button"
                            onClick={() => stepQty(it.id, it.quantity, 1)}
                            disabled={qty >= it.quantity}
                            aria-label={`Add ${it.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-md border border-gray-300 text-gray-700 transition-colors hover:border-black disabled:opacity-30"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Step 3 — reason */}
              <p className="mt-5 text-xs font-bold uppercase tracking-wide text-gray-400">3 · Reason</p>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {REFUND_REASONS.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    onClick={() => setReason(r.value)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      reason === r.value ? 'border-black bg-black text-white' : 'border-gray-300 text-gray-700 hover:border-gray-400'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              {/* Step 4 — notes */}
              <p className="mt-5 text-xs font-bold uppercase tracking-wide text-gray-400">4 · Notes</p>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="Optional details for the record…"
                className="mt-2 w-full resize-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black/10"
              />

              {/* Step 5 — method */}
              <p className="mt-5 text-xs font-bold uppercase tracking-wide text-gray-400">5 · Refund method</p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {REFUND_METHODS.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => setMethod(m.value)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      method === m.value ? 'border-black bg-black text-white' : 'border-gray-300 text-gray-700 hover:border-gray-400'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-gray-200 px-5 py-4">
          <div className="text-sm">
            <span className="text-gray-500">Refund amount</span>
            <span className="ml-2 text-lg font-bold tabular-nums text-gray-900">{currency(amount)}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-gray-800 disabled:opacity-40"
            >
              Create Refund Request
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

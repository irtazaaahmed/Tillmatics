'use client';

import React, { useMemo, useState } from 'react';
import {
  useOpenShift,
  salesForShift,
  expectedCashOf,
  movementTotals,
  addMovement,
  closeShift,
  CASH_DENOMINATIONS,
  denominationTotal,
  type DenominationCount,
  type MovementType,
} from '@/lib/shift-store';
import { getCurrency, type PosOrder } from '@/lib/pos-store';
import { ShiftGateDialog } from '@/components/operations/shift-gate';
import { StatCard } from '@/components/reports/report-ui';
import {
  Wallet,
  Lock,
  Play,
  CheckCircle2,
} from 'lucide-react';

interface ShiftDrawerModalProps {
  open: boolean;
  onClose: () => void;
  orders: PosOrder[];
  operatorName: string;
  operatorId?: string;
  onNotify?: (title: string, message: string) => void;
}

type TabKey = 'summary' | 'movement' | 'close';

export default function ShiftDrawerModal({
  open,
  onClose,
  orders,
  operatorName,
  operatorId,
  onNotify,
}: ShiftDrawerModalProps) {
  const openShift = useOpenShift();
  const [tab, setTab] = useState<TabKey>('summary');
  const [showOpenGate, setShowOpenGate] = useState(false);

  // Cash movement form
  const [moveType, setMoveType] = useState<MovementType>('drop');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveReason, setMoveReason] = useState('');
  const [moveError, setMoveError] = useState('');

  // Close shift form
  const [useDenoms, setUseDenoms] = useState(true);
  const [denoms, setDenoms] = useState<DenominationCount>({});
  const [directCount, setDirectCount] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [closeDone, setCloseDone] = useState<{ number: string; variance: number } | null>(null);

  const sym = getCurrency().symbol;
  const fmt = (n: number) => `${sym} ${Math.round(n).toLocaleString('en-US')}`;

  const shiftStats = useMemo(() => {
    if (!openShift) return null;
    const sales = salesForShift(orders, openShift);
    const moves = movementTotals(openShift.movements);
    const expected = expectedCashOf(openShift.openingFloat, sales.cash, openShift.movements);
    const cashInCount = openShift.movements.filter((m) => m.type === 'cash-in').length;
    return { sales, moves, expected, cashInCount };
  }, [openShift, orders]);

  const handleDismiss = () => {
    setCloseDone(null);
    setShowOpenGate(false);
    setTab('summary');
    onClose();
  };

  if (!open) return null;

  if (!openShift && !closeDone) {
    return (
      <div style={{ zoom: 0.93 }}>
        <ShiftGateDialog onClose={handleDismiss} />
      </div>
    );
  }

  if (showOpenGate) {
    return (
      <div style={{ zoom: 0.93 }}>
        <ShiftGateDialog
          onClose={() => {
            setShowOpenGate(false);
            setCloseDone(null);
            setTab('summary');
          }}
        />
      </div>
    );
  }

  const countedCash = useDenoms
    ? denominationTotal(denoms)
    : parseFloat(directCount) || 0;

  const handleRecordMovement = () => {
    if (!openShift) return;
    const amt = parseFloat(moveAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setMoveError('Enter a valid amount greater than 0.');
      return;
    }
    if (!moveReason.trim()) {
      setMoveError('Enter a reason for the cash movement.');
      return;
    }
    addMovement(openShift.id, {
      type: moveType,
      amount: amt,
      reason: moveReason.trim(),
      byId: operatorId,
      byName: operatorName,
    });
    const label = moveType === 'drop' ? 'Cash Drop' : moveType === 'payout' ? 'Paid-Out' : 'Cash-In';
    onNotify?.(`${label} Recorded`, `${fmt(amt)} — ${moveReason.trim()}`);
    setMoveAmount('');
    setMoveReason('');
    setMoveError('');
  };

  const handleCloseShift = () => {
    if (!openShift || !shiftStats) return;
    const variance = countedCash - shiftStats.expected;
    const shiftNumber = openShift.number;
    closeShift(openShift.id, shiftStats.sales, countedCash, closeNote.trim(), {
      closedById: operatorId,
      denominations: useDenoms ? denoms : undefined,
      countedFromDenoms: useDenoms,
    });
    onNotify?.(
      'Shift Closed',
      `${shiftNumber} closed · Counted ${fmt(countedCash)} (Variance: ${variance >= 0 ? '+' : ''}${fmt(variance)})`,
    );
    setCloseDone({ number: shiftNumber, variance });
    setDenoms({});
    setDirectCount('');
    setCloseNote('');
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={handleDismiss}
    >
      <div
        className="flex h-[min(770px,88vh)] w-full max-w-xl flex-col overflow-hidden rounded-lg bg-white shadow-2xl"
        style={{ zoom: 0.93 }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between bg-black px-4 py-3.5 text-white">
          <div className="flex items-center gap-2.5">
            <Wallet className="h-4 w-4 text-white" />
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white">Shift &amp; Cash Drawer</h3>
                {openShift ? (
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 border border-emerald-400/30">
                    {openShift.number} · OPEN
                  </span>
                ) : (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 border border-amber-400/30">
                    CLOSED
                  </span>
                )}
              </div>
              <p className="text-[11px] text-white/60">
                {openShift
                  ? `${openShift.cashierName || openShift.cashier} · ${openShift.period} · Opened ${new Date(openShift.openedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : 'No active register shift open on this terminal'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white transition-colors"
            aria-label="Close shift modal"
          >
            &times;
          </button>
        </div>

        {/* Body */}
        {!openShift ? (
          <div className="p-6 text-center space-y-4">
            {closeDone ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-left">
                <div className="flex items-center gap-2 text-emerald-800 font-bold text-xs">
                  <CheckCircle2 className="h-4 w-4" />
                  Shift {closeDone.number} Closed Successfully
                </div>
                <p className="mt-1 text-xs text-emerald-700">
                  Z-Report saved to Register Shifts ledger. Variance:{' '}
                  <span className="font-bold">
                    {closeDone.variance >= 0 ? '+' : ''}
                    {fmt(closeDone.variance)}
                  </span>
                </p>
              </div>
            ) : null}
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-700">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-gray-900">Register Shift is Closed</h4>
              <p className="mt-1 text-xs text-gray-500">
                Open a register shift with an opening cash float to track live drawer cash, safe drops, paid-outs, and Z-Report variance.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowOpenGate(true)}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-black px-5 py-2.5 text-xs font-bold text-white hover:bg-gray-800 transition-colors"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Open Register Shift
            </button>
          </div>
        ) : (
          <>
            {/* Tabs */}
            <div className="flex shrink-0 gap-1.5 border-b border-gray-200 bg-gray-50 px-4 py-2">
              {(
                [
                  { id: 'summary', label: 'X-Report' },
                  { id: 'movement', label: 'Cash Drop / Paid-Out' },
                  { id: 'close', label: 'Close Shift' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                    tab === t.id
                      ? 'bg-black text-white shadow-sm'
                      : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-1 flex-col overflow-y-auto px-4 py-2 space-y-4">
              {tab === 'summary' && shiftStats && (
                <>
                  {/* Expected cash + paid orders */}
                  <div className="mt-auto grid grid-cols-2 gap-2.5">
                    <StatCard compact className="!shadow-none" label="Expected Cash in Drawer" value={fmt(shiftStats.expected)} delta="" positive hint="Float + cash sales + cash-ins − drops − payouts" />
                    <StatCard compact className="!shadow-none" label="Paid Orders" value={shiftStats.sales.orderCount} delta="" positive hint="Paid tickets since the shift opened" />
                  </div>

                  {/* Breakdown grid */}
                  <div className="mb-auto grid gap-2.5">
                    <StatCard compact className="!shadow-none" label="Opening Float" value={fmt(openShift.openingFloat)} delta="" positive hint="Set when the shift opened" />
                    <StatCard compact className="!shadow-none" label="Gross Sales" value={fmt(shiftStats.sales.gross)} delta="" positive hint={`${shiftStats.sales.orderCount} paid ${shiftStats.sales.orderCount === 1 ? 'order' : 'orders'}`} />
                    <StatCard compact className="!shadow-none" label="Cash Sales" value={fmt(shiftStats.sales.cash)} delta="" positive valueClassName="text-emerald-700" hint={`${shiftStats.sales.gross > 0 ? Math.round((shiftStats.sales.cash / shiftStats.sales.gross) * 100) : 0}% of gross sales`} />
                    <StatCard compact className="!shadow-none" label="Card / Online" value={fmt(shiftStats.sales.card + shiftStats.sales.online)} delta="" positive hint={`Card ${fmt(shiftStats.sales.card)} · Online ${fmt(shiftStats.sales.online)}`} />
                    <StatCard compact className="!shadow-none" label="Safe Drops / Paid-Outs" value={`−${fmt(shiftStats.moves.drops + shiftStats.moves.payouts)}`} delta="" positive valueClassName="text-red-600" hint={`Drops ${fmt(shiftStats.moves.drops)} · Paid-outs ${fmt(shiftStats.moves.payouts)}`} />
                    <StatCard compact className="!shadow-none" label="Cash-In Added" value={`+${fmt(shiftStats.moves.cashIns)}`} delta="" positive valueClassName="text-emerald-700" hint={`${shiftStats.cashInCount} ${shiftStats.cashInCount === 1 ? 'entry' : 'entries'}`} />
                  </div>
                </>
              )}

              {tab === 'movement' && (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'drop', label: 'Safe Drop' },
                        { id: 'payout', label: 'Paid-Out' },
                        { id: 'cash-in', label: 'Cash-In' },
                      ] as const
                    ).map((m) => {
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setMoveType(m.id);
                            setMoveError('');
                          }}
                          className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                            moveType === m.id
                              ? 'border-black bg-black text-white'
                              : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                          }`}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-semibold uppercase text-gray-500 mb-1">
                        Amount ({sym})
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={moveAmount}
                        onChange={(e) => {
                          setMoveAmount(e.target.value);
                          setMoveError('');
                        }}
                        placeholder="e.g. 5000"
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-900 focus:border-black focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold uppercase text-gray-500 mb-1">
                        Reason / Note
                      </label>
                      <input
                        type="text"
                        value={moveReason}
                        onChange={(e) => {
                          setMoveReason(e.target.value);
                          setMoveError('');
                        }}
                        placeholder={
                          moveType === 'drop'
                            ? 'Mid-shift safe drop'
                            : moveType === 'payout'
                              ? 'Ice / supplier cash paid'
                              : 'Extra change float'
                        }
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-900 focus:border-black focus:outline-none"
                      />
                    </div>
                  </div>

                  {moveError && <p className="text-[11px] font-semibold text-red-600">{moveError}</p>}

                  <button
                    type="button"
                    onClick={handleRecordMovement}
                    className="w-full rounded-lg bg-black py-2 text-xs font-bold text-white hover:bg-gray-800 transition-colors"
                  >
                    Record {moveType === 'drop' ? 'Safe Drop' : moveType === 'payout' ? 'Paid-Out' : 'Cash-In'}
                  </button>

                  {/* Recent movements */}
                  <div className="pt-2 border-t border-gray-200">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-2">
                      Shift Cash Movements ({openShift.movements.length})
                    </p>
                    {openShift.movements.length === 0 ? (
                      <p className="text-xs text-gray-400 py-2 text-center">No cash movements yet</p>
                    ) : (
                      <div className="space-y-1.5 max-h-36 overflow-y-auto">
                        {[...openShift.movements].reverse().map((mv) => (
                          <div
                            key={mv.id}
                            className="flex items-center justify-between rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-gray-900 capitalize">
                                {mv.type.replace('-', ' ')}
                              </span>
                              <span className="text-gray-500"> · {mv.reason}</span>
                            </div>
                            <span
                              className={`font-bold shrink-0 ml-2 ${
                                mv.type === 'cash-in' ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              {mv.type === 'cash-in' ? '+' : '−'}
                              {fmt(mv.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'close' && shiftStats && (
                <div className="flex flex-1 flex-col justify-center space-y-2.5">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setUseDenoms(true)}
                      className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                        useDenoms ? 'bg-black text-white' : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                      }`}
                    >
                      Notes Tally
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseDenoms(false)}
                      className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                        !useDenoms ? 'bg-black text-white' : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                      }`}
                    >
                      Direct Total
                    </button>
                  </div>

                  {useDenoms ? (
                    <div>
                      <label className="mb-2.5 block text-[10px] font-semibold uppercase text-gray-500">
                        Notes &amp; Coins Tally
                      </label>
                      <div className="grid gap-[7px]">
                      {CASH_DENOMINATIONS.map((d) => (
                        <div
                          key={d.key}
                          className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs transition-colors hover:border-gray-300 hover:bg-gray-50"
                        >
                          <span className="font-bold tabular-nums text-gray-800">{d.label}</span>
                          <div className="flex items-center self-stretch border-l border-gray-300 pl-2.5">
                            <input
                              type="number"
                              min={0}
                              value={denoms[d.key] ?? ''}
                              onChange={(e) =>
                                setDenoms((prev) => ({
                                  ...prev,
                                  [d.key]: Math.max(0, parseInt(e.target.value, 10) || 0),
                                }))
                              }
                              placeholder="0"
                              className="w-20 rounded-md px-2 py-1 text-right text-xs font-bold tabular-nums text-gray-900 transition-colors placeholder:text-gray-400 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none focus:outline-none"
                            />
                          </div>
                        </div>
                      ))}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[10px] font-semibold uppercase text-gray-500 mb-2.5">
                        Counted Cash in Drawer ({sym})
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={directCount}
                        onChange={(e) => setDirectCount(e.target.value)}
                        placeholder={`Expected ${Math.round(shiftStats.expected)}`}
                        className="w-full rounded-lg border border-gray-200 bg-gray-50 px-4 py-4 text-lg font-bold tabular-nums text-gray-900 transition-colors placeholder:text-gray-400 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none focus:border-black focus:bg-white focus:ring-2 focus:ring-black focus:outline-none"
                      />
                    </div>
                  )}

                  {/* Live variance summary */}
                  {(() => {
                    const variance = countedCash - shiftStats.expected;
                    return (
                      <div>
                        <label className="mb-2.5 block text-[10px] font-semibold uppercase text-gray-500">
                          Cash Summary
                        </label>
                        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs space-y-0">
                        <div className="flex justify-between">
                          <span className="text-gray-500">Expected Cash</span>
                          <span className="font-bold tabular-nums text-gray-900">{fmt(shiftStats.expected)}</span>
                        </div>
                        <div className="flex justify-between pt-1.5">
                          <span className="text-gray-500">Counted Cash</span>
                          <span className="font-bold tabular-nums text-gray-900">{fmt(countedCash)}</span>
                        </div>
                        <div className="flex justify-between pt-1.5">
                          <span className="text-gray-500">Cash In</span>
                          <span className="font-bold tabular-nums text-emerald-700">+{fmt(shiftStats.moves.cashIns)}</span>
                        </div>
                        <div className="flex justify-between pt-1.5">
                          <span className="text-gray-500">Cash Out</span>
                          <span className="font-bold tabular-nums text-red-600">−{fmt(shiftStats.moves.drops + shiftStats.moves.payouts)}</span>
                        </div>
                        <div className="flex justify-between pt-2">
                          <span className="font-bold text-gray-900">Variance</span>
                          <span
                            className={`font-bold tabular-nums ${
                              variance === 0
                                ? 'text-emerald-700'
                                : variance > 0
                                  ? 'text-blue-700'
                                  : 'text-red-600'
                            }`}
                          >
                            {variance >= 0 ? '+' : ''}
                            {fmt(variance)}
                          </span>
                        </div>
                        </div>
                      </div>
                    );
                  })()}

                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-gray-500 mb-2.5">
                      Closing Note (Optional)
                    </label>
                    <input
                      type="text"
                      value={closeNote}
                      onChange={(e) => setCloseNote(e.target.value)}
                      placeholder="Any variance note or handover comment"
                      className="w-full rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-900 transition-colors placeholder:text-gray-400 focus:border-black focus:bg-white focus:ring-1 focus:ring-black focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleCloseShift}
                    className="w-full rounded-lg bg-black py-2.5 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 active:scale-[0.99]"
                  >
                    Close Shift &amp; Save Z-Report
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

'use client';

/**
 * RESTAURANT SHIFT MANAGEMENT — register / till sessions on the single POS.
 *
 * This is NOT staff scheduling. A "shift" here is a cash session on the one
 * POS register: it is opened with a float, accumulates sales (read live from
 * the shared POS order store), records cash drops / payouts, and is closed
 * with a blind count that produces an expected-vs-counted variance (the
 * Z-report). Closed shifts are reconciled by a manager and then locked.
 *
 * Rules enforced:
 *  - Only ONE open shift at a time (single POS, no terminals).
 *  - Opening float is required to open.
 *  - Closing requires a counted amount; a non-zero variance requires a note.
 *  - Reconciled shifts are locked (read-only, audit trail).
 */

import { useEffect, useMemo, useState } from 'react';
import { getCurrency,
  usePosOrders,
  usePosShiftDefinitions,
  setShiftDefinitions,
  usePosOwnShiftWindow,
  setOwnShiftWindow,
  usePosShiftEnablement,
  setShiftEnablement,
  detectShift,
  type PosOrder,
  type ShiftDefinition,
} from '@/lib/pos-store';
import {
  useRegisterShifts,
  openShift as openShiftRecord,
  addMovement as addMovementRecord,
  closeShift as closeShiftRecord,
  reconcileShift,
  salesForShift,
  movementTotals,
  expectedCashOf,
  denominationTotal,
  CASH_DENOMINATIONS,
  DAY,
  type RegisterShift,
  type MovementType,
  type ShiftStatus,
  type ShiftSales,
  type DenominationCount,
} from '@/lib/shift-store';
import { useStaff, useShifts, useLeave, isOnPaidLeave } from '@/lib/staff-store';
import { useSession, canApprove, accessLevelFor } from '@/lib/session-store';
import { fullName, staffInShift, ROLE_META, type StaffMember } from '@/components/staff/staff-data';
import {
  FinanceTable,
  FINANCE_TABLE_CELL,
  FINANCE_TABLE_ROW,
  FinanceEmptyState,
  FinanceScroll,
} from '@/components/finance/finance-ui';
import {
  Banknote,
  ArrowDownToLine,
  ArrowUpFromLine,
  Lock,
  Unlock,
  AlertTriangle,
  CheckCircle2,
  X,
  Clock,
  Receipt,
  Wallet,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  CircleDollarSign,
  Plus,
  Trash2,
  SlidersHorizontal,
  Save,
} from 'lucide-react';

/* ---------------------------------------------------------------- types --- */

// `RegisterShift`, `CashMovement`, `MovementType`, `ShiftStatus`, the seed
// history and every mutator now live in `lib/shift-store.ts` (imported above).
// They used to be declared here AND there, both writing `pos:register-shifts`
// in slightly different shapes — so the cashier terminal and this screen could
// disagree about whether a shift was open. This file is now purely the admin
// view over that one ledger.

/* -------------------------------------------------------------- helpers --- */

const rs = (n: number) =>
  `${getCurrency().symbol} ${Math.round(Math.abs(n)).toLocaleString('en-PK')}`;
const rsSigned = (n: number) =>
  `${n < 0 ? '-' : n > 0 ? '+' : ''}${getCurrency().symbol} ${Math.round(Math.abs(n)).toLocaleString('en-PK')}`;

const timeOf = (ts: number) =>
  new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const dateOf = (ts: number) =>
  new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/* --- shift-window time helpers (minutes-from-local-midnight, 0–1439) --- */

/** 12-hour clock parts used by the Start/End picker UI. */
type TimeParts = { h: number; m: number; mer: 'AM' | 'PM' };

/** minute-of-day -> 12-hour picker parts. */
const minToParts = (min: number): TimeParts => {
  const h24 = Math.floor(((min % 1440) + 1440) % 1440 / 60);
  const m = ((min % 60) + 60) % 60;
  const mer: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  return { h, m, mer };
};

/** 12-hour picker parts -> minute-of-day. */
const partsToMin = ({ h, m, mer }: TimeParts) => {
  const h24 = mer === 'AM' ? (h === 12 ? 0 : h) : h === 12 ? 12 : h + 12;
  return h24 * 60 + m;
};

/** "6:00 AM" style label for a minute-of-day value. */
const minLabel = (min: number) => {
  const h = Math.floor(min / 60) % 24;
  const m = ((min % 60) + 60) % 60;
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
};
/** "6:00 AM – 2:00 PM (+1 crosses midnight)" style label from minute-of-day pair. */
const rangeLabel = (startMin: number, endMin: number) =>
  `${minLabel(startMin)} – ${minLabel(endMin)}${endMin <= startMin ? ' +1' : ''}`;
/** Same label for a stored shift definition. */
const windowLabel = (def: ShiftDefinition) => rangeLabel(def.startMin, def.endMin);
/** Same label for a picker-parts window (drafts, custom shift). */
const partsLabel = (w: { start: TimeParts; end: TimeParts }) =>
  rangeLabel(partsToMin(w.start), partsToMin(w.end));
/** minute-of-day -> "HH:MM" for a native <input type="time">. */
const toTimeInput = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(((min % 60) + 60) % 60).padStart(2, '0')}`;
/** "HH:MM" from a native <input type="time"> -> minute-of-day. */
const fromTimeInput = (v: string) => {
  const [h, m] = v.split(':').map((n) => Number.parseInt(n, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.min(1439, Math.max(0, h * 60 + m));
};

function durationLabel(from: number, to: number) {
  const mins = Math.max(0, Math.round((to - from) / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/**
 * Planned-hours label for a saved session, e.g. "6:00 AM – 2:00 PM". Returns
 * null for legacy rows saved before the window was stamped, so the UI falls
 * back to the period name alone rather than inventing hours.
 */
function shiftWindowLabel(s: RegisterShift) {
  if (s.periodStartMin === undefined || s.periodEndMin === undefined) return null;
  return rangeLabel(s.periodStartMin, s.periodEndMin);
}

// `nextShiftNumber`, `cashPortion`, `movementTotals`, `expectedCashOf` and the
// sales roll-up are imported from `lib/shift-store` — the cashier screen has to
// compute the exact same expected-cash figure, and a second copy here is how
// the two drift apart.

/**
 * Everything the Open Shift dialog collects.
 *
 * It carries the cashier's staff *id* (not just a typed name) plus the manager
 * who authorized an off-roster open, which is what lets the session be tied to
 * a real employee record, an attendance clock-in and an approval trail.
 */
export interface OpenShiftDraft {
  cashierId: string;
  cashierName: string;
  period: string;
  openingFloat: number;
  note: string;
  /** Planned hours of the picked period, stamped onto the session. */
  window?: { startMin: number; endMin: number };
  windowId?: string;
  approvedById?: string;
  approvedByName?: string;
  rosterOverride?: boolean;
}

/* ------------------------------------------------------------ UI atoms --- */

export function StatusBadge({ status }: { status: ShiftStatus }) {
  if (status === 'OPEN')
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-900">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
        Open
      </span>
    );
  if (status === 'CLOSED')
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900">
        <Unlock className="h-3 w-3" />
        Closed
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground ring-1 ring-border">
      <Lock className="h-3 w-3" />
      Reconciled
    </span>
  );
}

export function VarianceBadge({ variance }: { variance: number | undefined }) {
  if (variance === undefined) return <span className="text-muted-foreground">—</span>;
  if (variance === 0)
    return (
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Balanced
      </span>
    );
  return (
    <span
      className={`inline-flex items-center gap-1 text-[13px] font-semibold tabular-nums ${
        variance > 0 ? 'text-sky-600 dark:text-sky-400' : 'text-red-600 dark:text-red-400'
      }`}
    >
      <AlertTriangle className="h-3.5 w-3.5" />
      {variance > 0 ? 'Over ' : 'Short '}
      {rs(variance)}
    </span>
  );
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
  size = 'md',
  icon,
  footer,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  /** Match the product popup footprint (fixed 640×880 with a scrollable body). */
  wide?: boolean;
  /** Width of the standard (non-wide) dialog. Defaults to `md`. */
  size?: 'md' | 'lg' | 'xl';
  /** Icon shown in the dark header tile — product-popup styling. */
  icon?: React.ReactNode;
  /** Pinned action bar at the bottom, like the product popup footer. */
  footer?: React.ReactNode;
}) {
  const sizeCls = size === 'xl' ? 'max-w-2xl' : size === 'lg' ? 'max-w-lg' : 'max-w-md';
  // Keep the product-popup chrome, but cap the shell to the dynamic viewport so
  // short screens scroll the body instead of clipping the footer.
  if (wide) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
        <button type="button" aria-label="Close dialog" onClick={onClose} className="absolute inset-0 bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/50" />
        <div className="relative z-10 flex h-[640px] max-h-[calc(100dvh-2rem)] w-[880px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl [&_button:focus-visible]:outline-none [&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-ring [&_button:focus-visible]:ring-offset-2 [&_button:focus-visible]:ring-offset-background">
          <div className="flex shrink-0 items-center justify-between bg-black px-4 py-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
                {icon ?? <Clock className="h-5 w-5 text-white" />}
              </div>
              <div className="min-w-0">
                <h2 className="text-[13px] font-bold text-white">{title}</h2>
                {subtitle && <p className="mt-0.5 text-[11px] text-gray-300">{subtitle}</p>}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="ml-3 shrink-0 rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <FinanceScroll className="min-h-0 flex-1 px-4 py-5 sm:px-6">{children}</FinanceScroll>

          {footer && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-border bg-muted/40 px-4 py-4 sm:px-6">
              {footer}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`flex max-h-[calc(100dvh-2rem)] w-full ${sizeCls} flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl [&_button:focus-visible]:outline-none [&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-ring [&_button:focus-visible]:ring-offset-2 [&_button:focus-visible]:ring-offset-background`}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[13px] font-bold text-foreground">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[11px] text-muted-foreground">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <FinanceScroll className="min-h-0 flex-1 px-5 py-4">{children}</FinanceScroll>
      </div>
    </div>
  );
}

export const inputCls =
  'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/15';
export const labelCls = 'mb-1 block text-[11px] font-semibold text-muted-foreground';

/* Money / time formatters shared with the unified Shifts tab. */
export { rs as formatRs, rsSigned as formatRsSigned, timeOf as formatTime, durationLabel };

/* ------------------------------------------------------------ main view --- */

export default function RegisterShifts() {
  const orders = usePosOrders();
  const shiftDefs = usePosShiftDefinitions();

  // The ledger is read from the shared store, so a shift opened at the cashier
  // terminal shows here (and vice versa) without a reload.
  const shifts = useRegisterShifts();
  const session = useSession();
  const [openDialog, setOpenDialog] = useState(false);
  const [closeDialog, setCloseDialog] = useState(false);
  const [movementDialog, setMovementDialog] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const current = shifts.find((s) => s.status === 'OPEN') ?? null;

  // Header "Open Shift" button (admin shell) dispatches this event.
  useEffect(() => {
    const handler = () => {
      if (!current) setOpenDialog(true);
      else setCloseDialog(true);
    };
    window.addEventListener('pos:open-shift', handler);
    return () => window.removeEventListener('pos:open-shift', handler);
  }, [current]);

  // Live sales for the open session, read from the shared POS order store.
  // Matched on the `shiftId` stamped at checkout, with a time-window fallback
  // for orders that predate stamping.
  const liveSales = useMemo(
    () => (current ? salesForShift(orders, current) : null),
    [orders, current],
  );
  const liveExpected = current && liveSales
    ? expectedCashOf(current.openingFloat, liveSales.cash, current.movements)
    : 0;

  const weekVariance = useMemo(
    () =>
      shifts
        .filter((s) => s.status !== 'OPEN' && (s.closedAt ?? 0) >= Date.now() - 7 * DAY)
        .reduce((sum, s) => sum + (s.variance ?? 0), 0),
    [shifts],
  );

  const history = useMemo(
    () => shifts.filter((s) => s.status !== 'OPEN').sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0)),
    [shifts],
  );

  /* ------------------------------------------------------------ actions --- */

  const openShift = (draft: OpenShiftDraft) => {
    openShiftRecord({
      period: draft.period,
      periodStartMin: draft.window?.startMin,
      periodEndMin: draft.window?.endMin,
      openingFloat: draft.openingFloat,
      note: draft.note,
      cashierId: draft.cashierId,
      cashierName: draft.cashierName,
      approvedById: draft.approvedById,
      approvedByName: draft.approvedByName,
      rosterOverride: draft.rosterOverride,
      windowId: draft.windowId,
    });
    setOpenDialog(false);
  };

  const addMovement = (type: MovementType, amount: number, reason: string) => {
    if (!current) return;
    addMovementRecord(current.id, {
      type,
      amount,
      reason,
      byId: current.cashierId,
      byName: current.cashierName ?? current.cashier,
      approvedByName: session && canApprove(session.role) ? session.name : undefined,
    });
    setMovementDialog(false);
  };

  const closeShift = (
    countedCash: number,
    closeNote: string,
    denominations?: DenominationCount,
  ) => {
    if (!current || !liveSales) return;
    closeShiftRecord(current.id, liveSales, countedCash, closeNote, {
      closedById: session?.staffId ?? current.cashierId,
      denominations,
      countedFromDenoms: denominations !== undefined,
    });
    setCloseDialog(false);
  };

  // Reconciling locks the session for good, so it is attributed to the manager
  // signed in on this terminal.
  const reconcile = (id: string) => reconcileShift(id, session?.staffId, session?.name);

  /* --------------------------------------------------------------- render --- */

  return (
    <div className="flex flex-col gap-4">
      <div className="xl:sticky xl:top-0 xl:z-20 xl:-mb-4 xl:bg-background xl:pb-4">
      {/* KPI strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          icon={Clock}
          label="Register status"
          value={current ? 'Shift open' : 'Register closed'}
          hint={current ? `${current.number} · since ${timeOf(current.openedAt)}` : 'Open a shift to start selling'}
          accent={current ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}
        />
        <KpiCard
          icon={Wallet}
          label="Cash in drawer (expected)"
          value={current ? rs(liveExpected) : '—'}
          hint={current ? `Float ${rs(current.openingFloat)} + cash sales − drops` : 'No open session'}
        />
        <KpiCard
          icon={Receipt}
          label="Shift sales so far"
          value={current && liveSales ? rs(liveSales.gross) : '—'}
          hint={current && liveSales ? `${liveSales.orderCount} paid orders` : 'No open session'}
        />
        <KpiCard
          icon={CircleDollarSign}
          label="Variance — last 7 days"
          value={rsSigned(weekVariance)}
          hint={weekVariance === 0 ? 'Drawers balanced' : weekVariance > 0 ? 'Net over' : 'Net short'}
          accent={weekVariance === 0 ? 'text-emerald-600 dark:text-emerald-400' : weekVariance > 0 ? 'text-sky-600 dark:text-sky-400' : 'text-red-600 dark:text-red-400'}
        />
      </div>
      </div>

      {/* Current session */}
      {current && liveSales ? (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/40 px-4 py-4 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
                <Banknote className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-[13px] font-semibold text-foreground">{current.number}</h2>
                  <StatusBadge status="OPEN" />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {current.period}
                  {shiftWindowLabel(current) ? ` (${shiftWindowLabel(current)})` : ''} · Cashier{' '}
                  <span className="font-semibold text-foreground">{current.cashier}</span>
                  {' · '}opened {timeOf(current.openedAt)} ({durationLabel(current.openedAt, Date.now())} ago)
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMovementDialog(true)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-[13px] font-semibold text-foreground transition-colors hover:bg-muted"
              >
                <ArrowDownToLine className="h-4 w-4" />
                Cash In / Out
              </button>
              <button
                type="button"
                onClick={() => setCloseDialog(true)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-foreground px-3.5 py-2 text-[13px] font-semibold text-background transition-colors hover:opacity-90"
              >
                <Lock className="h-4 w-4" />
                Close Shift
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-px bg-border md:grid-cols-3 lg:grid-cols-6">
            <SessionStat label="Opening float" value={rs(current.openingFloat)} />
            <SessionStat label="Cash sales" value={rs(liveSales.cash)} />
            <SessionStat label="Card sales" value={rs(liveSales.card)} />
            <SessionStat label="Online / wallet" value={rs(liveSales.online)} />
            <SessionStat
              label="Drops / payouts"
              value={rs(movementTotals(current.movements).drops + movementTotals(current.movements).payouts)}
            />
            <SessionStat label="Expected in drawer" value={rs(liveExpected)} bold />
          </div>

          {current.movements.length > 0 && (
            <div className="border-t border-border px-4 py-3 sm:px-5">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Cash movements this shift
              </p>
              <ul className="flex flex-col gap-1.5">
                {current.movements.map((m) => (
                  <li key={m.id} className="flex items-center gap-2 text-[13px]">
                    {m.type === 'cash-in' ? (
                      <ArrowDownToLine className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : (
                      <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0 text-red-400" />
                    )}
                    <span className={`font-semibold tabular-nums ${m.type === 'cash-in' ? 'text-emerald-600' : 'text-red-600'}`}>
                      {m.type === 'cash-in' ? '+' : '-'}
                      {rs(m.amount)}
                    </span>
                    <span className="min-w-0 flex-1 text-muted-foreground">
                      {m.type === 'drop' ? 'Drop to safe' : m.type === 'payout' ? 'Payout' : 'Cash in'} · {m.reason}
                    </span>
                    <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">{timeOf(m.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border bg-card">
          <FinanceEmptyState
            icon={Banknote}
            title="Register is closed"
            description="No shift is open on the POS. Open a shift with a starting float to begin taking orders."
            action={
              <button
                type="button"
                onClick={() => setOpenDialog(true)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-foreground px-4 py-2.5 text-[13px] font-semibold text-background transition-colors hover:opacity-90"
              >
                <Unlock className="h-4 w-4" />
                Open Shift
              </button>
            }
          />
        </div>
      )}

      {/* History */}
      <FinanceTable
        columns={[
          { label: 'Shift', width: 120, align: 'left' },
          { label: 'Cashier', width: 80, align: 'left' },
          { label: 'When', width: 100, align: 'left' },
          { label: 'Sales', width: 85, align: 'right' },
          { label: 'Expected', width: 85, align: 'right' },
          { label: 'Counted', width: 85, align: 'right' },
          { label: 'Variance', width: 105, align: 'right' },
          { label: 'Status', width: 100, align: 'left' },
          { label: 'Actions', width: 120, align: 'right', srLabel: 'Actions' },
        ]}
        caption="Closed register shift history"
        ariaLabel="Register shift history"
        empty={history.length === 0}
        className="h-full"
      >
        {history.length === 0 && (
          <tr>
            <td colSpan={9} className="px-5 py-10 text-center text-[11px] text-muted-foreground">
              No closed shifts yet — the Z-report ledger will appear here.
            </td>
          </tr>
        )}
        {history.map((s) => (
          <HistoryRow
            key={s.id}
            shift={s}
            expanded={expandedId === s.id}
            onToggle={() => setExpandedId((prev) => (prev === s.id ? null : s.id))}
            onReconcile={() => reconcile(s.id)}
          />
        ))}
      </FinanceTable>

      {/* Dialogs */}
      {openDialog && (
        <OpenShiftDialog
            defs={shiftDefs}
            onCancel={() => setOpenDialog(false)}
          onOpen={openShift}
          onWindowChange={(id, which, update) =>
            setShiftDefinitions((prev) =>
              prev.map((d) => {
                if (d.id !== id) return d;
                const key = which === 'start' ? 'startMin' : 'endMin';
                return { ...d, [key]: partsToMin(update(minToParts(d[key]))) };
              }),
            )
          }
        />
      )}
      {closeDialog && current && liveSales && (
        <CloseShiftDialog
          shift={current}
          sales={liveSales}
          expected={liveExpected}
          onCancel={() => setCloseDialog(false)}
          onClose={closeShift}
        />
      )}
      {movementDialog && current && (
        <MovementDialog
          drawerExpected={liveExpected}
          onCancel={() => setMovementDialog(false)}
          onSave={addMovement}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------ sub-parts --- */

function KpiCard({
  icon: Icon,
  label,
  value,
  hint,
  accent,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint: string;
  accent?: string;
}) {
  return (
    <div className="flex min-h-[132px] flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <p className={`text-[22px] font-bold leading-none tracking-tight tabular-nums ${accent ?? 'text-foreground'}`}>{value}</p>
      <p className="text-[11px] leading-relaxed text-muted-foreground">{hint}</p>
    </div>
  );
}

function SessionStat({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="bg-card px-4 py-3.5 sm:px-5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-1 text-right tabular-nums ${bold ? 'text-base font-bold text-foreground' : 'text-sm font-semibold text-foreground'}`}>
        {value}
      </p>
    </div>
  );
}

function HistoryRow({
  shift,
  expanded,
  onToggle,
  onReconcile,
}: {
  shift: RegisterShift;
  expanded: boolean;
  onToggle: () => void;
  onReconcile: () => void;
}) {
  const { drops, payouts, cashIns } = movementTotals(shift.movements);
  // Planned hours of the period, as stamped when the drawer was opened. The
  // "When" column beside it stays the actual open/close times, so a session run
  // outside its window reads as a real difference instead of a wrong label.
  const windowLabelText = shiftWindowLabel(shift);
  return (
    <>
      <tr className={FINANCE_TABLE_ROW}>
        <td className={FINANCE_TABLE_CELL}>
          <p className="font-semibold text-foreground">{shift.number}</p>
          <p className="text-[11px] text-muted-foreground">
            {shift.period}
            {windowLabelText && (
              <span className="text-muted-foreground"> · {windowLabelText}</span>
            )}
          </p>
        </td>
        <td className={`${FINANCE_TABLE_CELL} text-foreground`}>{shift.cashier}</td>
        <td className={FINANCE_TABLE_CELL}>
          <p className="text-foreground">{dateOf(shift.openedAt)}</p>
          <p className="text-[11px] tabular-nums text-muted-foreground">
            {timeOf(shift.openedAt)} – {shift.closedAt ? timeOf(shift.closedAt) : '—'}
          </p>
        </td>
        <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>
          {shift.grossSales !== undefined ? rs(shift.grossSales) : '—'}
          <p className="text-[11px] text-muted-foreground">{shift.orderCount ?? 0} orders</p>
        </td>
        <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>
          {shift.expectedCash !== undefined ? rs(shift.expectedCash) : '—'}
        </td>
        <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>
          {shift.countedCash !== undefined ? rs(shift.countedCash) : '—'}
        </td>
        <td className={`${FINANCE_TABLE_CELL} text-right`}>
          <VarianceBadge variance={shift.variance} />
        </td>
        <td className={FINANCE_TABLE_CELL}>
          <StatusBadge status={shift.status} />
        </td>
        <td className={`${FINANCE_TABLE_CELL} text-right`}>
          <div className="flex items-center justify-end gap-2">
            {shift.status === 'CLOSED' && (
              <button
                type="button"
                onClick={onReconcile}
                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Reconcile
              </button>
            )}
            <button
              type="button"
              onClick={onToggle}
              aria-label={expanded ? 'Hide Z-report' : 'Show Z-report'}
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className={`${FINANCE_TABLE_ROW} bg-muted/40`}>
          <td colSpan={9} className="px-5 py-4">
            <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-[13px] md:grid-cols-4">
              <ZLine label="Opening float" value={rs(shift.openingFloat)} />
              <ZLine label="Cash sales" value={rs(shift.cashSales ?? 0)} />
              <ZLine label="Card sales" value={rs(shift.cardSales ?? 0)} />
              <ZLine label="Online / wallet" value={rs(shift.onlineSales ?? 0)} />
              <ZLine label="Cash in" value={rs(cashIns)} />
              <ZLine label="Drops to safe" value={rs(drops)} />
              <ZLine label="Payouts" value={rs(payouts)} />
              <ZLine
                label="Variance"
                value={shift.variance !== undefined ? rsSigned(shift.variance) : '—'}
                accent={
                  (shift.variance ?? 0) === 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : (shift.variance ?? 0) > 0
                      ? 'text-sky-600 dark:text-sky-400'
                      : 'text-red-600 dark:text-red-400'
                }
              />
            </div>
            {shift.closeNote && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900">
                <span className="font-bold">Close note: </span>
                {shift.closeNote}
              </p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function ZLine({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-dashed border-border pb-1">
      <span className="text-muted-foreground">{label}</span>
      <span className={`text-right font-semibold tabular-nums ${accent ?? 'text-foreground'}`}>{value}</span>
    </div>
  );
}

/* -------------------------------------------------------------- dialogs --- */

/* ------------------------------------------------ shift-window manager --- */

/**
 * Owner-editable list of shift windows. The three built-ins (morning/evening/
 * night) can be retuned to the venue's real hours, and any number of extra
 * "custom" windows can be added or removed. Every change writes straight to the
 * shared POS store (`setShiftDefinitions`), which persists and re-renders the
 * period picker in the Open Shift dialog — no separate save step.
 */
function ShiftWindowsCard({ defs }: { defs: ShiftDefinition[] }) {
  const activeId = detectShift(defs)?.id;

  const patchDef = (id: string, patch: Partial<ShiftDefinition>) =>
    setShiftDefinitions((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));

  const addDef = () =>
    setShiftDefinitions((prev) => [
      ...prev,
      {
        id: `shift-custom-${Date.now()}`,
        kind: 'custom',
        name: `Custom ${prev.filter((d) => d.kind === 'custom').length + 1}`,
        startMin: 9 * 60,
        endMin: 17 * 60,
      },
    ]);

  // Never let the venue delete its last window — the Open Shift picker needs at
  // least one option to remain usable.
  const removeDef = (id: string) =>
    setShiftDefinitions((prev) => (prev.length > 1 ? prev.filter((d) => d.id !== id) : prev));

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-muted-foreground" />
          <div>
            <h2 className="text-[13px] font-semibold text-foreground">Shift windows</h2>
            <p className="text-[11px] text-muted-foreground">
              Set your own timings and add custom shifts — used to auto-pick the period when opening a shift.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={addDef}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-[13px] font-semibold text-foreground transition-colors hover:bg-muted"
        >
          <Plus className="h-4 w-4" />
          Add window
        </button>
      </div>

      <ul className="divide-y divide-border">
        {defs.map((d) => {
          const isActive = d.id === activeId;
          const crosses = d.endMin <= d.startMin;
          return (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="flex min-w-[140px] flex-1 items-center gap-2">
                <input
                  aria-label="Shift name"
                  className={`${inputCls} font-semibold`}
                  value={d.name}
                  onChange={(e) => patchDef(d.id, { name: e.target.value })}
                  placeholder="Shift name"
                />
                {isActive && (
                  <span className="shrink-0 rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                    Now
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <label className="flex flex-col">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Start</span>
                  <input
                    aria-label={`${d.name} start time`}
                    type="time"
                    className={`${inputCls} tabular-nums`}
                    value={toTimeInput(d.startMin)}
                    onChange={(e) => patchDef(d.id, { startMin: fromTimeInput(e.target.value) })}
                  />
                </label>
                <label className="flex flex-col">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">End</span>
                  <input
                    aria-label={`${d.name} end time`}
                    type="time"
                    className={`${inputCls} tabular-nums`}
                    value={toTimeInput(d.endMin)}
                    onChange={(e) => patchDef(d.id, { endMin: fromTimeInput(e.target.value) })}
                  />
                </label>
              </div>

              <div className="flex items-center gap-2">
                {crosses && (
                  <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                    Crosses midnight
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => removeDef(d.id)}
                  disabled={defs.length <= 1}
                  aria-label={`Remove ${d.name}`}
                  className="rounded-md p-1.5 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-gray-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function OpenShiftDialog({
  defs,
  onCancel,
  onOpen,
  onWindowChange,
}: {
  defs: ShiftDefinition[];
  onCancel: () => void;
  onOpen: (draft: OpenShiftDraft) => void;
  onWindowChange: (id: string, which: 'start' | 'end', update: (cur: TimeParts) => TimeParts) => void;
}) {
  // Cashier on duty is chosen from the real staff roster, not free text, so the
  // shift is linked to an actual employee record.
  const allStaff = useStaff();
  const rosterShifts = useShifts();
  const leave = useLeave();
  const [cashier, setCashier] = useState('');
  // No period is pre-armed: the picker starts with nothing selected and the
  // selection is only set by enabling/choosing an option below.
  const [period, setPeriod] = useState('');
  const [float, setFloat] = useState('5000');
  const [note, setNote] = useState('');
  // Extra session details captured at open time. They are folded into the note so
  // the saved shift keeps a record without changing the shift data model.
  const [supervisor, setSupervisor] = useState('');
  // One-off custom period typed straight in the picker — separate from the saved
  // shift windows, it only names the shift for this session.
  const [customMode, setCustomMode] = useState(false);
  // Which options this register may open. This is an explicit allow-list held in
  // the shared POS store: every shift starts DISABLED and stays that way until
  // someone switches it on, so the dialog never silently arms a period nobody
  // picked (and a newly added shift window is off too, not auto-enabled).
  // Persisting it means a shift enabled once stays enabled after a reload.
  const enablement = usePosShiftEnablement();
  const isEnabled = (id: string) => enablement.ids.includes(id);
  const customEnabled = enablement.own;
  const toggleShift = (id: string) => {
    const turningOff = isEnabled(id);
    setShiftEnablement((prev) => ({
      ...prev,
      ids: turningOff ? prev.ids.filter((x) => x !== id) : [...prev.ids, id],
    }));
    const def = defs.find((d) => d.id === id);
    if (!def) return;
    if (turningOff) {
      // Disabling the picked shift clears the selection rather than jumping to
      // another period — nothing is chosen on the operator's behalf.
      if (def.name === period) setPeriod('');
    } else if (!customMode && period === '') {
      // Enabling the only armed option selects it, so a single switch is enough.
      setPeriod(def.name);
    }
  };
  // Window for the one-off custom shift. Like the built-in shifts it lives in the
  // shared POS store, so a saved retune survives closing this dialog instead of
  // snapping back to the previous hours.
  const savedOwn = usePosOwnShiftWindow();
  const customTime = useMemo(
    () => ({ start: minToParts(savedOwn.startMin), end: minToParts(savedOwn.endMin) }),
    [savedOwn],
  );
  // Staged own-shift edits, mirroring draftWindows for the built-in shifts: the
  // picker writes here first and customTime is only rewritten on Save.
  const [customDraft, setCustomDraft] = useState<{ start: TimeParts; end: TimeParts } | null>(
    null,
  );
  // Pending window edits per shift id. Picker changes land here first so a saved
  // shift is only rewritten when the cashier presses that shift's Save button.
  const [draftWindows, setDraftWindows] = useState<
    Record<string, { start: TimeParts; end: TimeParts }>
  >({});
  const savedParts = (d: ShiftDefinition) => ({
    start: minToParts(d.startMin),
    end: minToParts(d.endMin),
  });
  /** True once a shift's staged window differs from what is stored. */
  const isDirty = (d: ShiftDefinition) => {
    const draft = draftWindows[d.id];
    return (
      !!draft && (partsToMin(draft.start) !== d.startMin || partsToMin(draft.end) !== d.endMin)
    );
  };
  /** Commit a shift's staged window, then drop the draft. */
  const saveWindow = (d: ShiftDefinition) => {
    const draft = draftWindows[d.id];
    if (!draft) return;
    onWindowChange(d.id, 'start', () => draft.start);
    onWindowChange(d.id, 'end', () => draft.end);
    setDraftWindows(({ [d.id]: _saved, ...rest }) => rest);
  };
  /** True once the own-shift staged window differs from the applied one. */
  const customDirty =
    !!customDraft &&
    (partsToMin(customDraft.start) !== partsToMin(customTime.start) ||
      partsToMin(customDraft.end) !== partsToMin(customTime.end));
  /** Commit the own-shift staged window to the store, mirroring saveWindow. */
  const saveCustom = () => {
    if (!customDraft) return;
    setOwnShiftWindow({
      startMin: partsToMin(customDraft.start),
      endMin: partsToMin(customDraft.end),
    });
    setCustomDraft(null);
  };

  const floatNum = Number(float);
  const floatValid = float.trim() !== '' && Number.isFinite(floatNum) && floatNum >= 0;
  // The one-off shift is always recorded as "Own shift" with whatever start/end
  // the cashier set on the picker — no separate name to type.
  const customLabel = 'Own shift';
  const effectivePeriod = customMode ? customLabel : period;

  // Which shift the Start/End picker currently edits: the custom option, or the
  // shift selected above. Real shifts show and edit their own saved window.
  const selectedDef = defs.find((d) => d.name === period);

  /**
   * Hours recorded on the session. It reads the window exactly as the picked
   * card renders it (staged draft first, then the stored value), so "Own shift"
   * keeps its ad-hoc hours and a built-in period keeps the hours that were on
   * screen when the drawer was opened.
   */
  const effectiveWindow = (): { startMin: number; endMin: number } | undefined => {
    const parts = customMode
      ? (customDraft ?? customTime)
      : selectedDef
        ? (draftWindows[selectedDef.id] ?? {
            start: minToParts(selectedDef.startMin),
            end: minToParts(selectedDef.endMin),
          })
        : null;
    if (!parts) return undefined;
    return { startMin: partsToMin(parts.start), endMin: partsToMin(parts.end) };
  };

  // The picker always follows the shift card selected above: pick a card to load
  // its window, retune it, then use that card's own Save to commit the hours.
  const editingDef = customMode ? null : (selectedDef ?? null);

  // Cashier roster split by shift linkage: employees assigned to the selected
  // shift window surface first (the shift↔employee wiring), everyone else who is
  // active follows. Only active staff can be put on the drawer.
  const activeStaff = useMemo(
    () => allStaff.filter((s) => s.status === 'active'),
    [allStaff],
  );
  const assignedToShift = useMemo(
    // Membership is a list (an employee can hold Morning + Night), so match on
    // the full assignment rather than the legacy single `shiftId`.
    () => (customMode || !selectedDef ? [] : activeStaff.filter((s) => staffInShift(s, selectedDef.id))),
    [activeStaff, customMode, selectedDef],
  );
  const assignedIds = new Set(assignedToShift.map((s) => s.id));
  const otherStaff = activeStaff.filter((s) => !assignedIds.has(s.id));
  const roleLabelFor = (s: StaffMember) => ROLE_META[s.role]?.label ?? s.role;

  /* ---- roster / leave gate -------------------------------------------- */
  // Who is actually rostered on the floor today, and who is on approved leave.
  // A drawer handed to someone who isn't scheduled (or is on leave) is the
  // classic hole in cash control, so it is allowed but never silent: it needs a
  // manager on record and the session is flagged as an override.
  const today = new Date();
  const todayKey = today.toLocaleDateString('en-US', { weekday: 'short' });
  const todayIso = today.toISOString().slice(0, 10);
  const rosteredToday = useMemo(
    () => new Set(rosterShifts.filter((sh) => sh.day === todayKey && sh.active !== false).map((sh) => sh.staffId)),
    [rosterShifts, todayKey],
  );
  const picked = activeStaff.find((s) => s.id === cashier) ?? null;
  const pickedOnLeave = picked ? isOnPaidLeave(picked, todayIso, leave) : false;
  const pickedRostered = picked ? rosteredToday.has(picked.id) : false;
  const needsApproval = !!picked && (pickedOnLeave || !pickedRostered);
  const approvers = useMemo(
    () => activeStaff.filter((s) => canApprove(s.role)),
    [activeStaff],
  );
  const [approverId, setApproverId] = useState('');
  const approver = approvers.find((s) => s.id === approverId) ?? null;
  const activeTime: { start: TimeParts; end: TimeParts } = editingDef
    ? (draftWindows[editingDef.id] ?? savedParts(editingDef))
    : (customDraft ?? customTime);
  // Picker edits go to the own-shift window, or to the targeted shift's draft so
  // its card previews the change until Save commits it to the shared store.
  // `update` receives the field's current value, so rapid clicks never read a
  // stale render and each step lands on top of the previous one.
  const patchTime = (which: 'start' | 'end', update: (cur: TimeParts) => TimeParts) => {
    if (!editingDef) {
      setCustomDraft((prev) => {
        const cur = prev ?? customTime;
        return { ...cur, [which]: update(cur[which]) };
      });
      return;
    }
    setDraftWindows((prev) => {
      const cur = prev[editingDef.id] ?? savedParts(editingDef);
      return { ...prev, [editingDef.id]: { ...cur, [which]: update(cur[which]) } };
    });
  };
  const stepHour = (d: 1 | -1) => (cur: TimeParts) => ({
    ...cur,
    h: d === 1 ? (cur.h % 12) + 1 : cur.h === 1 ? 12 : cur.h - 1,
  });
  const stepMin = (d: 1 | -1) => (cur: TimeParts) => ({
    ...cur,
    m: d === 1 ? (cur.m + 5) % 60 : cur.m === 0 ? 55 : cur.m - 5,
  });
  // A shift can only be opened once its option has actually been enabled, so
  // "nothing enabled" blocks the Open button instead of falling back to a
  // period the operator never turned on.
  const periodEnabled = customMode
    ? customEnabled
    : period.length > 0 && defs.some((d) => d.name === period && isEnabled(d.id));
  // An off-roster or on-leave cashier cannot be put on the drawer until a
  // manager is named — the warning is not dismissible by ignoring it.
  const valid = !!picked && floatValid && periodEnabled && (!needsApproval || !!approver);

  // Fold the extra open-time details into the note so nothing is lost on save.
  const composedNote = () =>
    [
      note.trim(),
      needsApproval
        ? `${pickedOnLeave ? 'On-leave' : 'Off-roster'} open approved by ${approver ? fullName(approver) : ''}`
        : '',
    ]
      .filter(Boolean)
      .join(' • ');

  return (
    <Modal
      title="Open Shift"
      subtitle="Start a new cash session on the POS register."
      onClose={onCancel}
      wide
      icon={<Clock className="h-5 w-5 text-white" />}
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid}
            onClick={() =>
              valid &&
              picked &&
              onOpen({
                cashierId: picked.id,
                cashierName: fullName(picked),
                period: effectivePeriod,
                openingFloat: floatNum,
                note: composedNote(),
                window: effectiveWindow(),
                windowId: customMode ? undefined : selectedDef?.id,
                approvedById: needsApproval ? approver?.id : undefined,
                approvedByName: needsApproval && approver ? fullName(approver) : undefined,
                rosterOverride: needsApproval,
              })
            }
            className="rounded-lg bg-black px-5 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:shadow-sm"
          >
            Open Shift
          </button>
        </>
      }
    >
      <div className="flex min-h-full flex-col gap-4">
        {/* Who is on the drawer. Single POS — no terminal selection. */}
        <div>
          <label htmlFor="rs-cashier" className={labelCls}>
            Cashier on duty <span className="text-red-500">*</span>
          </label>
          {activeStaff.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 px-3 py-2 text-xs text-gray-400">
              No active employees — add or reactivate staff in the Staff module first.
            </p>
          ) : (
            <select
              id="rs-cashier"
              className={`${inputCls} appearance-none bg-white`}
              value={cashier}
              onChange={(e) => setCashier(e.target.value)}
              autoFocus
            >
              <option value="" disabled>
                Select an employee…
              </option>
              {assignedToShift.length > 0 && (
                <optgroup label={`Assigned to ${period}`}>
                  {assignedToShift.map((s) => (
                    <option key={s.id} value={s.id}>
                      {fullName(s)} — {roleLabelFor(s)}
                      {rosteredToday.has(s.id) ? '' : ' · not on today’s roster'}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={assignedToShift.length > 0 ? 'Other active staff' : 'Active staff'}>
                {otherStaff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)} — {roleLabelFor(s)}
                    {rosteredToday.has(s.id) ? '' : ' · not on today’s roster'}
                  </option>
                ))}
              </optgroup>
            </select>
          )}

          {/* Warn-and-approve, not block: the venue still has to be able to put
              someone on the drawer when a rostered cashier doesn't show up. */}
          {needsApproval && picked && (
            <div className="mt-2 flex flex-col gap-2 rounded-lg bg-amber-50 px-3 py-2.5 ring-1 ring-amber-200">
              <p className="flex items-start gap-1.5 text-[12px] font-semibold text-amber-800">
                <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
                {pickedOnLeave
                  ? `${fullName(picked)} is on approved leave today.`
                  : `${fullName(picked)} is not on today’s roster.`}{' '}
                A manager must authorize this open.
              </p>
              <div>
                <label htmlFor="rs-approver" className={labelCls}>
                  Authorized by <span className="text-red-500">*</span>
                </label>
                {approvers.length === 0 ? (
                  <p className="text-[11px] font-semibold text-red-600">
                    No manager or owner on staff to authorize this — pick a rostered cashier instead.
                  </p>
                ) : (
                  <select
                    id="rs-approver"
                    className={`${inputCls} appearance-none bg-white`}
                    value={approverId}
                    onChange={(e) => setApproverId(e.target.value)}
                  >
                    <option value="" disabled>
                      Select a manager…
                    </option>
                    {approvers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {fullName(s)} — {roleLabelFor(s)}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl bg-gray-50/40">
          <span className={labelCls}>Shift period</span>
          {defs.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 px-3 py-2 text-xs text-gray-400">
              No shift windows configured — add one under “Shift windows” below.
            </p>
          ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {defs.map((d) => {
                const enabled = isEnabled(d.id);
                const selected = !customMode && period === d.name && enabled;
                return (
                  <div
                    key={d.id}
                    className={`flex flex-col overflow-hidden rounded-xl border bg-white transition-all ${
                      selected
                        ? 'border-gray-900 shadow-sm ring-1 ring-gray-900'
                        : 'border-gray-200 hover:border-gray-300 hover:shadow-sm'
                    } ${!enabled ? 'opacity-40 hover:border-gray-200 hover:shadow-none' : ''}`}
                  >
                    {/* Header carries the selected background so the Save control
                        beside the select button blends into the same surface. */}
                    <div
                      className={`flex w-full items-start transition-colors ${
                        selected ? 'bg-black' : 'bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={!enabled}
                        onClick={() => {
                          setCustomMode(false);
                          setPeriod(d.name);
                        }}
                        className={`flex min-w-0 flex-1 flex-col items-start gap-0.5 px-3 py-2.5 text-left ${
                          selected ? 'text-white' : 'text-gray-700'
                        } ${!enabled ? 'cursor-not-allowed' : ''}`}
                      >
                        <span className="w-full truncate text-sm font-semibold">{d.name}</span>
                        <span
                          className={`text-[10px] tabular-nums ${selected ? 'text-white/70' : 'text-gray-400'}`}
                        >
                          {partsLabel(draftWindows[d.id] ?? savedParts(d))}
                        </span>
                      </button>
                      {/* Always mounted so it can fade in with unsaved picker
                          edits and fade back out once the shift is saved. */}
                      <button
                        type="button"
                        onClick={() => saveWindow(d)}
                        aria-label={`Save ${d.name} shift window`}
                        aria-hidden={!isDirty(d)}
                        tabIndex={isDirty(d) ? 0 : -1}
                        className={`mr-2 mt-2 flex shrink-0 items-center justify-center rounded-md p-1.5 transition-opacity duration-300 ${
                          isDirty(d) ? 'opacity-100' : 'pointer-events-none opacity-0'
                        } ${
                          selected
                            ? 'bg-white/20 text-white hover:bg-white/30'
                            : 'bg-gray-900 text-white hover:bg-gray-700'
                        }`}
                      >
                        <Save className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Label left, enable/disable toggle right — one per shift. */}
                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-gray-200 bg-gray-50/60 px-3 py-1.5">
                      <span className="flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors ${
                            enabled ? 'bg-emerald-500' : 'bg-gray-300'
                          }`}
                        />
                        <span
                          className={`text-[10px] font-semibold uppercase tracking-wider transition-colors ${
                            enabled ? 'text-gray-600' : 'text-gray-400'
                          }`}
                        >
                          {enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                          aria-label={`${enabled ? 'Disable' : 'Enable'} ${d.name} shift`}
                          onClick={() => toggleShift(d.id)}
                          className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                            enabled ? 'bg-black' : 'bg-gray-300'
                          }`}
                      >
                        <span
                          className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                            enabled ? 'translate-x-3.5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                );
              })}

              {/* One-off custom shift name, entered inline for this session only. */}
              <div
                className={`flex flex-col overflow-hidden rounded-xl border border-dashed bg-white transition-all ${
                  customMode
                    ? 'border-gray-900 shadow-sm ring-1 ring-gray-900'
                    : 'border-gray-300 hover:border-gray-400 hover:shadow-sm'
                } ${!customEnabled ? 'opacity-40 hover:border-gray-300 hover:shadow-none' : ''}`}
              >
                {/* Header carries the active background so the Save control
                    beside the select button blends into the same surface. */}
                <div
                  className={`flex w-full items-start transition-colors ${
                    customMode ? 'bg-black' : 'bg-white'
                  }`}
                >
                  <button
                    type="button"
                    disabled={!customEnabled}
                    onClick={() => setCustomMode(true)}
                    className={`flex min-w-0 flex-1 flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors ${
                      customMode ? 'bg-black text-white' : 'bg-white text-gray-700'
                    } ${!customEnabled ? 'cursor-not-allowed' : ''}`}
                  >
                    <span className="flex w-full items-center gap-1 text-sm font-semibold">
                      <Plus className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{customLabel}</span>
                    </span>
                    <span
                      className={`text-[10px] tabular-nums ${customMode ? 'text-white/70' : 'text-gray-400'}`}
                    >
                      {partsLabel(customDraft ?? customTime)}
                    </span>
                  </button>
                  {/* Fades in with unsaved own-shift edits, fades out once applied. */}
                  <button
                    type="button"
                    onClick={saveCustom}
                    aria-label="Save own shift window"
                    aria-hidden={!customDirty}
                    tabIndex={customDirty ? 0 : -1}
                    className={`mr-2 mt-2 flex shrink-0 items-center justify-center rounded-md p-1.5 transition-opacity duration-300 ${
                      customDirty ? 'opacity-100' : 'pointer-events-none opacity-0'
                    } ${
                      customMode
                        ? 'bg-white/20 text-white hover:bg-white/30'
                        : 'bg-gray-900 text-white hover:bg-gray-700'
                    }`}
                  >
                    <Save className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Label left, enable/disable toggle right — matches the shift buttons. */}
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-dashed border-gray-300 bg-gray-50/60 px-3 py-1.5">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors ${
                        customEnabled ? 'bg-emerald-500' : 'bg-gray-300'
                      }`}
                    />
                    <span
                      className={`text-[10px] font-semibold uppercase tracking-wider transition-colors ${
                        customEnabled ? 'text-gray-600' : 'text-gray-400'
                      }`}
                    >
                      {customEnabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={customEnabled}
                      aria-label={`${customEnabled ? 'Disable' : 'Enable'} own shift`}
                      onClick={() => {
                        // Turning it off also drops out of custom entry mode so the
                        // dialog isn't left sitting on a disabled option.
                        if (customEnabled) setCustomMode(false);
                        setShiftEnablement((prev) => ({ ...prev, own: !prev.own }));
                      }}
                      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                        customEnabled ? 'bg-black' : 'bg-gray-300'
                      }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                        customEnabled ? 'translate-x-3.5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Window start / end — hour + minute steppers with an AM/PM toggle.
              The picker edits whichever shift card is selected above; that card's
              own Save commits the window to the shared shift definitions. */}
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            {([
              {
                label: 'Start',
                which: 'start' as const,
                hour: activeTime.start.h,
                min: activeTime.start.m,
                meridiem: activeTime.start.mer,
              },
              {
                label: 'End',
                which: 'end' as const,
                hour: activeTime.end.h,
                min: activeTime.end.m,
                meridiem: activeTime.end.mer,
              },
            ]).map((f) => (
              <div key={f.label} className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-gray-700">{f.label}</span>
                <div className="flex h-[38px] items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2">
                  {/* Hour stepper (1–12) */}
                  <div className="flex items-center gap-0.5">
                    <span className="w-6 text-center text-sm font-normal tabular-nums text-gray-900">
                      {String(f.hour).padStart(2, '0')}
                    </span>
                    <div className="flex flex-col">
                      <button
                        type="button"
                        aria-label={`Increase window ${f.label.toLowerCase()} hour`}
                        onClick={() => patchTime(f.which, stepHour(1))}
                        className="text-gray-400 transition-colors hover:text-gray-900"
                      >
                        <ChevronUp className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Decrease window ${f.label.toLowerCase()} hour`}
                        onClick={() => patchTime(f.which, stepHour(-1))}
                        className="text-gray-400 transition-colors hover:text-gray-900"
                      >
                        <ChevronDown className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>

                  <span className="text-sm font-normal text-gray-300">:</span>

                  {/* Minute stepper (0–55, 5-min steps) */}
                  <div className="flex items-center gap-0.5">
                    <span className="w-6 text-center text-sm font-normal tabular-nums text-gray-900">
                      {String(f.min).padStart(2, '0')}
                    </span>
                    <div className="flex flex-col">
                      <button
                        type="button"
                        aria-label={`Increase window ${f.label.toLowerCase()} minute`}
                        onClick={() => patchTime(f.which, stepMin(1))}
                        className="text-gray-400 transition-colors hover:text-gray-900"
                      >
                        <ChevronUp className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Decrease window ${f.label.toLowerCase()} minute`}
                        onClick={() => patchTime(f.which, stepMin(-1))}
                        className="text-gray-400 transition-colors hover:text-gray-900"
                      >
                        <ChevronDown className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>

                  {/* AM / PM toggle */}
                  <div className="ml-auto flex items-center gap-0.5 rounded-md bg-gray-100 p-0.5">
                    {(['AM', 'PM'] as const).map((mer) => (
                      <button
                        key={mer}
                        type="button"
                        onClick={() => patchTime(f.which, (cur) => ({ ...cur, mer }))}
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                          f.meridiem === mer ? 'bg-black text-white' : 'text-gray-400 hover:text-gray-700'
                        }`}
                      >
                        {mer}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>

        </div>

        {/* Float and note sit side by side so the whole form fits the dialog height. */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="rs-float" className={labelCls}>
              Opening float (cash in drawer) <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-semibold text-gray-400">
                Rs
              </span>
              <input
                id="rs-float"
                className={`${inputCls} pl-9 tabular-nums`}
                inputMode="numeric"
                value={float}
                onChange={(e) => setFloat(e.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
            {!floatValid && float.trim() !== '' && (
              <p className="mt-1 text-[11px] font-semibold text-red-600">Enter a valid amount of 0 or more.</p>
            )}
          </div>

          <div>
            <span className={labelCls}>Roster check</span>
            <p
              className={`rounded-lg px-3 py-2 text-xs font-semibold ring-1 ${
                !picked
                  ? 'bg-gray-50 text-gray-400 ring-gray-200'
                  : needsApproval
                    ? 'bg-amber-50 text-amber-800 ring-amber-200'
                    : 'bg-emerald-50 text-emerald-700 ring-emerald-200'
              }`}
            >
              {!picked
                ? 'Pick a cashier to check the roster.'
                : needsApproval
                  ? approver
                    ? `Override authorized by ${fullName(approver)}.`
                    : 'Manager approval required above.'
                  : `Rostered on ${todayKey} — no approval needed.`}
            </p>
          </div>
        </div>

        {/* Note grows to fill the space the opening checklist used to occupy. */}
        <div className="flex min-h-0 flex-1 flex-col">
          <label htmlFor="rs-note" className={labelCls}>
            Note (optional)
          </label>
          <textarea
            id="rs-note"
            className={`${inputCls} min-h-24 flex-1 resize-none py-2.5 leading-relaxed`}
            placeholder="e.g. Float verified by manager"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>
    </Modal>
  );
}

function MovementDialog({
  drawerExpected,
  onCancel,
  onSave,
}: {
  drawerExpected: number;
  onCancel: () => void;
  onSave: (type: MovementType, amount: number, reason: string) => void;
}) {
  const [type, setType] = useState<MovementType>('drop');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');

  const amountNum = Number(amount);
  const amountValid = amount.trim() !== '' && Number.isFinite(amountNum) && amountNum > 0;
  const overDrawer = (type === 'drop' || type === 'payout') && amountValid && amountNum > drawerExpected;
  const valid = amountValid && reason.trim().length > 0 && !overDrawer;

  const TYPES: { key: MovementType; label: string; hint: string }[] = [
    { key: 'drop', label: 'Drop to safe', hint: 'Move excess cash out of the drawer' },
    { key: 'payout', label: 'Payout', hint: 'Petty cash / supplier paid from drawer' },
    { key: 'cash-in', label: 'Cash in', hint: 'Add cash into the drawer' },
  ];

  return (
    <Modal
      title="Cash In / Out"
      subtitle={`Expected in drawer right now: ${rs(drawerExpected)}`}
      onClose={onCancel}
    >
      <div className="flex flex-col gap-3.5">
        <div>
          <span className={labelCls}>Movement type</span>
          <div className="flex flex-col gap-1.5">
            {TYPES.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setType(t.key)}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors ${
                  type === t.key ? 'border-foreground bg-muted ring-1 ring-foreground' : 'border-border hover:bg-muted'
                }`}
              >
                <span className="text-sm font-semibold text-foreground">{t.label}</span>
                <span className="text-[11px] text-muted-foreground">{t.hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="rs-mv-amount" className={labelCls}>
            Amount <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-semibold text-gray-400">
              Rs
            </span>
            <input
              id="rs-mv-amount"
              className={`${inputCls} pl-9 tabular-nums`}
              inputMode="numeric"
              placeholder="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
              autoFocus
            />
          </div>
          {overDrawer && (
            <p className="mt-1 text-[11px] font-semibold text-red-600">
              Cannot take more than the expected drawer cash ({rs(drawerExpected)}).
            </p>
          )}
        </div>

        <div>
          <label htmlFor="rs-mv-reason" className={labelCls}>
            Reason <span className="text-red-500">*</span>
          </label>
          <input
            id="rs-mv-reason"
            className={inputCls}
            placeholder="e.g. Safe drop — drawer over limit"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>

        <div className="mt-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid}
            onClick={() => valid && onSave(type, amountNum, reason.trim())}
            className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-gray-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Record Movement
          </button>
        </div>
      </div>
    </Modal>
  );
}

function CloseShiftDialog({
  shift,
  sales,
  expected,
  onCancel,
  onClose,
}: {
  shift: RegisterShift;
  sales: { orderCount: number; gross: number; cash: number; card: number; online: number };
  expected: number;
  onCancel: () => void;
  onClose: (countedCash: number, closeNote: string) => void;
}) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');

  const countedNum = Number(counted);
  const countedValid = counted.trim() !== '' && Number.isFinite(countedNum) && countedNum >= 0;
  const variance = countedValid ? countedNum - expected : undefined;
  const needsNote = variance !== undefined && variance !== 0;
  const valid = countedValid && (!needsNote || note.trim().length > 0);

  return (
    <Modal
      title={`Close Shift — ${shift.number}`}
      subtitle={`${shift.period} shift · Cashier ${shift.cashier}`}
      onClose={onCancel}
    >
      <div className="flex flex-col gap-3.5">
        {/* Z summary */}
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-[13px]">
          <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
            <ZLine label={`Sales (${sales.orderCount} orders)`} value={rs(sales.gross)} />
            <ZLine label="Cash sales" value={rs(sales.cash)} />
            <ZLine label="Card sales" value={rs(sales.card)} />
            <ZLine label="Online / wallet" value={rs(sales.online)} />
            <ZLine label="Opening float" value={rs(shift.openingFloat)} />
            <ZLine label="Expected cash" value={rs(expected)} accent="text-foreground font-bold" />
          </div>
        </div>

        <div>
          <label htmlFor="rs-counted" className={labelCls}>
            Counted cash in drawer <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-semibold text-gray-400">
              Rs
            </span>
            <input
              id="rs-counted"
              className={`${inputCls} pl-9 tabular-nums`}
              inputMode="numeric"
              placeholder="Physically count the drawer"
              value={counted}
              onChange={(e) => setCounted(e.target.value.replace(/[^\d.]/g, ''))}
              autoFocus
            />
          </div>
        </div>

        {variance !== undefined && (
          <div
            className={`flex items-center justify-between rounded-lg px-3 py-2.5 ring-1 ${
              variance === 0
                ? 'bg-emerald-50 ring-emerald-200'
                : variance > 0
                  ? 'bg-sky-50 ring-sky-200'
                  : 'bg-red-50 ring-red-200'
            }`}
          >
            <span className="text-sm font-semibold text-gray-700">Variance</span>
            <VarianceBadge variance={variance} />
          </div>
        )}

        {needsNote && (
          <div>
            <label htmlFor="rs-close-note" className={labelCls}>
              Variance reason <span className="text-red-500">*</span>
            </label>
            <input
              id="rs-close-note"
              className={inputCls}
              placeholder="Required when the drawer is over or short"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        )}

        <div className="mt-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid}
            onClick={() => valid && onClose(countedNum, note.trim())}
            className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-gray-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Close &amp; Print Z-Report
          </button>
        </div>
      </div>
    </Modal>
  );
}

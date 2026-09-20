'use client';

/**
 * SELL GATE — the cashier terminal cannot settle a payment until a register
 * shift is open.
 *
 * The rule itself lives in `lib/shift-store` (one ledger); this file is only
 * the terminal-side surface of it:
 *
 *   • `ShiftClosedPanel` replaces "Proceed to Payment" while the register is
 *     closed, so the block is visible *before* the cashier has rung anything
 *     up rather than being an alert at the till.
 *   • `ShiftGateDialog` opens a session inline — same lane / cashier / roster
 *     / manager-mode / max-shifts / 6-digit-PIN rules as the admin Shifts tab,
 *     so a cashier never has to leave the terminal to start their drawer.
 *
 * Deliberately standalone rather than reusing `unified-shifts.tsx`: that module
 * pulls in the whole roster + ledger UI (including StaffManagement), and none
 * of that belongs in the POS bundle. It writes through the same store actions,
 * so a shift opened here is byte-identical to one opened in Admin.
 *
 * The cart is never touched. Only settling is held.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  openShift as openShiftRecord,
  useRegisterShifts,
  distinctWindowCountForCashierToday,
  salesForShift,
  expectedCashOf,
  movementTotals,
  DAY,
} from '@/lib/shift-store';
import { usePosOrders } from '@/lib/pos-store';
import {
  useShiftWindows,
  windowLabel,
  minToHhmm,
  detectWindow,
  type ShiftWindow,
} from '@/lib/shift-windows';
import {
  useManagers,
  validateManagerAuth,
  eligibleManagers,
} from '@/lib/manager-store';
import {
  useStaff,
  useShifts,
  useLeave,
  setAttendance,
  isOnPaidLeave,
  getLatenessRule,
  rangesOverlap,
} from '@/lib/staff-store';
import { stampLateness } from '@/lib/attendance-rule';
import { canApprove, useSession } from '@/lib/session-store';
import {
  fullName,
  staffInShift,
  type AttendanceRecord,
  type StaffMember,
} from '@/components/staff/staff-data';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  Play,
  ShieldCheck,
  Wallet,
  Receipt,
  ArrowDownToLine,
} from 'lucide-react';
import { formatRs as rs } from '@/components/operations/register-shifts';
import { OtpPinField } from '@/components/ui/otp-pin-field';

/* ------------------------------------------------------------- helpers --- */

const DAY_ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad2 = (n: number) => String(n).padStart(2, '0');
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const nowHhmm = () => {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

const inputCls =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition focus:border-black';
const labelCls = 'mb-1 block text-xs font-semibold text-gray-700';

/**
 * Opening a drawer is also the cashier's clock-in — that linkage is what makes
 * Attendance and Payroll hours real instead of hand-entered. The window being
 * opened is the yardstick, so the record carries it (and the planned hours
 * snapshotted) rather than whatever start time the employee profile happens to
 * cache.
 */
function attendanceClockIn(member: StaffMember, win: ShiftWindow) {
  const date = todayIso();
  const now = nowHhmm();
  const rule = getLatenessRule();
  setAttendance((prev) => {
    const existing = prev.find((a) => a.staffId === member.id && a.date === date);
    if (existing) {
      // A day already stamped to its window keeps that stamp — opening a second
      // drawer must not re-judge an arrival against a different start time. Rows
      // saved before this linkage existed are stamped here so they cost correctly.
      const stamped = existing.plannedStart
        ? existing
        : stampLateness(member, existing, [win], rule);
      return prev.map((a) =>
        a === existing ? { ...stamped, clockIn: stamped.clockIn ?? now } : a,
      );
    }
    const rec: AttendanceRecord = {
      id: `att-${Date.now()}`,
      staffId: member.id,
      date,
      clockIn: now,
      clockOut: null,
      totalHours: 0,
      status: 'on-time',
      note: 'Opened register shift at terminal',
      markedAt: Date.now(),
    };
    return [...prev, stampLateness(member, rec, [win], rule)];
  });
}

/* ==================================================== closed panel === */

/**
 * Shown in place of the pay action while the register is closed. Says what is
 * wrong and offers the one action that fixes it.
 */
export function ShiftClosedPanel({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
      <div className="flex items-start gap-2">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-amber-900">Register closed</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-amber-800">
            Open a shift to start selling. Your cart is saved — only payment is held.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-black py-2 text-[13px] font-semibold text-white transition-colors hover:bg-gray-900"
      >
        <Play className="h-3.5 w-3.5" />
        Open Shift
      </button>
    </div>
  );
}

/* ===================================================== gate dialog === */

export function ShiftGateDialog({ onClose }: { onClose: () => void }) {
  const staff = useStaff();
  const shifts = useShifts();
  const leave = useLeave();
  const allWindows = useShiftWindows();
  const session = useSession();
  const managers = useManagers();
  const allShifts = useRegisterShifts();
  const orders = usePosOrders();

  const cashWindows = useMemo(() => allWindows.filter((w) => w.cashBearing), [allWindows]);

  // Lane is auto-detected from the current time — the till always opens against
  // the shift window the clock is currently in. No dropdown at the terminal: the
  // cashier shouldn't have to know how shifts are defined, they just open the
  // drawer for whatever shift is on.
  const detected = useMemo(() => detectWindow(cashWindows) ?? cashWindows[0], [cashWindows]);
  const [windowId, setWindowId] = useState<string>(() => detected?.id ?? '');
  // Keep the resolved id in sync if the user re-opens the dialog later in the
  // day and the detected window has changed (Morning → Afternoon, etc.).
  useEffect(() => {
    if (detected?.id) setWindowId(detected.id);
  }, [detected?.id]);
  const [float, setFloat] = useState('5000');
  const [note, setNote] = useState('');
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  const window_: ShiftWindow | undefined = cashWindows.find((w) => w.id === windowId) ?? cashWindows[0];
  const today = DAY_ABBR[new Date().getDay()];
  const iso = todayIso();

  const rosteredIds = useMemo(() => {
    if (!window_) return new Set<string>();
    const startH = minToHhmm(window_.startMin);
    const endH = minToHhmm(window_.endMin);
    const ids = new Set<string>();
    for (const sh of shifts) {
      if (sh.day !== today || sh.active === false) continue;
      if (sh.templateId === window_.id || rangesOverlap(sh.start, sh.end, startH, endH)) ids.add(sh.staffId);
    }
    return ids;
  }, [shifts, window_, today]);

  const eligible = staff.filter((s) => s.status !== 'inactive');
  const approvers = staff.filter((s) => canApprove(s.role) && s.status !== 'inactive');

  // No employee picker at the terminal either: the drawer goes to the employee
  // assigned to this lane on the Employees screen — the signed-in one first,
  // then whoever is rostered.
  const assignedToLane = useMemo(
    () => (window_ ? eligible.filter((s) => staffInShift(s, window_.id)) : []),
    [eligible, window_],
  );
  const cashier = useMemo(() => {
    // Assignment wins; with nothing assigned the lane's roster stands in so the
    // terminal is never stuck.
    const pool = assignedToLane.length ? assignedToLane : eligible.filter((s) => rosteredIds.has(s.id));
    const me = session ? pool.find((s) => s.id === session.staffId) : undefined;
    if (me) return me;
    return pool.find((s) => rosteredIds.has(s.id)) ?? pool[0];
  }, [assignedToLane, eligible, session, rosteredIds]);

  // Manager mode (Global vs Dedicated) + eligible list
  const mode = window_?.managerMode ?? 'global';
  const dedicatedManager = window_?.managerId ? managers.find((m) => m.id === window_.managerId) : undefined;
  const eligibleForWindow = useMemo(
    () => eligibleManagers(mode, window_?.managerId),
    [mode, window_, managers],
  );

  // Auto-detect the approving manager from the logged-in session — the same
  // way the cashier is auto-detected. The person on the terminal IS the
  // approver (no dropdown): they type their OWN PIN to confirm the drawer is
  // opening with their authority. The login screen signs people in by role
  // (cashier / manager / admin) with a 6-digit role code, so the session has
  // a `role` and `accessLevel` but no staff id. We map that to the right
  // manager-store record here. If the session is not a manager (a cashier
  // running the floor), fall back to the lane's dedicated manager (dedicated
  // mode) or the first eligible global manager.
  const sessionIsManager = !!session && (canApprove(session.role) || session.accessLevel === 'admin');
  const autoManager = useMemo(() => {
    if (sessionIsManager && session) {
      // Prefer an owner for admin sessions, any manager otherwise.
      const preferredRole = session.accessLevel === 'admin' || session.role === 'owner' ? 'owner' : 'manager';
      const owner = managers.find((m) => m.role === 'owner' && m.active);
      const manager = managers.find((m) => m.role === 'manager' && m.active);
      const pick = preferredRole === 'owner' ? (owner ?? manager) : (manager ?? owner);
      if (pick) return pick;
    }
    if (mode === 'dedicated' && dedicatedManager) return dedicatedManager;
    return eligibleForWindow[0];
  }, [sessionIsManager, session, managers, mode, dedicatedManager, eligibleForWindow]);
  const approverId = autoManager?.id ?? '';

  // Why we'd need manager approval
  const onLeave = cashier ? isOnPaidLeave(cashier.id, iso, leave) || cashier.status === 'on-leave' : false;
  const offRoster = cashier ? !rosteredIds.has(cashier.id) : false;
  const outsideShift = !!cashier && !!window_ && !staffInShift(cashier, window_.id);
  const hasManagerRule = !!window_ && (mode === 'dedicated' || !!window_.managerId);
  const needsApproval = hasManagerRule || (!!cashier && (onLeave || offRoster || outsideShift));

  // Per-cashier max-shifts-per-day cap
  const dayStart = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, []);
  const dayEnd = dayStart + DAY;
  const todaysWindowCount = cashier
    ? distinctWindowCountForCashierToday(allShifts, cashier.id, dayStart, dayEnd)
    : 0;
  const cap = cashier?.maxShiftsPerDay ?? 0;
  const alreadyOnThisWindow = !!cashier && !!window_ && allShifts.some(
    (s) => s.cashierId === cashier.id && s.windowId === window_.id && s.openedAt >= dayStart && s.openedAt < dayEnd,
  );
  const wouldExceedCap = !!cashier && cap > 0 && !alreadyOnThisWindow && todaysWindowCount >= cap;

  // Live auth check while typing the PIN
  const auth = useMemo(() => {
    if (!needsApproval) return null;
    if (!approverId || !pin) return null;
    return validateManagerAuth(mode, window_?.managerId, approverId, pin);
  }, [needsApproval, approverId, pin, mode, window_]);

  const floatNum = Number.parseFloat(float) || 0;

  const canSubmit =
    !!cashier &&
    !!window_ &&
    floatNum >= 0 &&
    !wouldExceedCap &&
    (!needsApproval || (!!approverId && auth?.ok === true));

  // Clear PIN error when the user edits the PIN
  useEffect(() => {
    if (pinError) setPinError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  const submit = () => {
    if (!cashier || !window_ || !canSubmit) return;
    const finalAuth = needsApproval
      ? validateManagerAuth(mode, window_.managerId, approverId, pin)
      : null;
    if (needsApproval && !finalAuth?.ok) {
      setPinError(finalAuth?.reason ?? 'Manager approval failed.');
      return;
    }
    const approver = needsApproval
      ? { id: finalAuth!.managerId!, name: finalAuth!.managerName! }
      : (() => {
          const fallback = staff.find((s) => s.id === approverId) ?? staff.find((s) => s.id === window_.managerId);
          return fallback ? { id: fallback.id, name: fullName(fallback) } : null;
        })();
    openShiftRecord({
      period: window_.name,
      windowId: window_.id,
      periodStartMin: window_.startMin,
      periodEndMin: window_.endMin,
      openingFloat: floatNum,
      note: note || undefined,
      cashierId: cashier.id,
      cashierName: fullName(cashier),
      rosterOverride: (onLeave || offRoster || outsideShift) || undefined,
      approvedById: approver?.id,
      approvedByName: approver?.name,
    });
    attendanceClockIn(cashier, window_);
    onClose();
  };

  // Live "what would the drawer read if I open it now" preview
  const previewSales = useMemo(
    () => (window_ ? salesForShift(orders, {
      id: '__preview__',
      number: '__preview__',
      period: window_.name,
      cashier: cashier ? fullName(cashier) : '',
      cashierId: cashier?.id,
      openedAt: Date.now(),
      openingFloat: floatNum,
      movements: [],
      status: 'OPEN',
      windowId: window_.id,
      periodStartMin: window_.startMin,
      periodEndMin: window_.endMin,
    }) : null),
    [orders, window_, cashier, floatNum],
  );
  const previewExpected = previewSales ? expectedCashOf(floatNum, previewSales.cash, []) : 0;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
      <div className="flex w-full max-w-lg flex-col overflow-hidden rounded-xl bg-white shadow-xl">
        <div className="border-b border-gray-200 px-5 py-3.5">
          <h2 className="text-sm font-bold text-gray-900">Open register shift</h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Selling is blocked until a drawer is open. Your cart is kept as-is.
          </p>
        </div>

        <div className="flex max-h-[70vh] flex-col gap-3.5 overflow-y-auto px-5 py-4">
          <div>
            <label className={labelCls}>Lane (auto-detected from current time)</label>
            <div className="flex items-center gap-2.5 rounded-lg border border-gray-300 bg-white px-3 py-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-black text-white">
                <Clock className="h-4 w-4" />
              </span>
              <span className="mr-auto min-w-0">
                <span className="block text-sm font-bold text-gray-900">{window_?.name ?? 'No active shift window'}</span>
              <span className="block text-[11px] text-gray-500 tabular-nums">
                  {window_ ? `${windowLabel(window_)}` : 'No cash-bearing window defined for this time.'}
              </span>
              </span>
              {window_ && (() => {
                const wMode = window_.managerMode ?? 'global';
                return wMode === 'dedicated' ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200">
                    <ShieldCheck className="h-3 w-3" />
                    Dedicated mgr
                  </span>
                ) : window_.managerId ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200">
                    <ShieldCheck className="h-3 w-3" />
                    Mgr approval
                  </span>
                ) : null;
              })()}
            </div>
          </div>

          <div>
            <label className={labelCls}>Cashier on this drawer</label>
            {cashier ? (
              <div className="flex items-center gap-2.5 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
                <span className="mr-auto">
                  <span className="block text-sm font-bold text-gray-900">{fullName(cashier)}</span>
                  <span className="block text-[11px] text-gray-500">
                    {staffInShift(cashier, window_?.id ?? '') ? 'Assigned to' : 'Rostered on'} {window_?.name}
                    {rosteredIds.has(cashier.id) ? ' · on today’s roster' : ''}
                    {cap > 0 ? ` · max ${cap} shift${cap === 1 ? '' : 's'}/day (${todaysWindowCount} used)` : ''}
                  </span>
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gray-500 ring-1 ring-gray-200">
                  Auto
                </span>
              </div>
            ) : (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-800">
                No employee is assigned to {window_?.name}. Ask a manager to assign one on the Employees screen.
              </p>
            )}
          </div>

          {/* Max-shifts-per-day warning */}
          {wouldExceedCap && cashier && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-red-800">
                <AlertTriangle className="h-3.5 w-3.5" />
                {fullName(cashier)} already opened {todaysWindowCount} shift window
                {todaysWindowCount === 1 ? '' : 's'} today. Max allowed: {cap}.
              </p>
            </div>
          )}

          {/* Manager approval with auto-detected manager + 6-digit OTP PIN */}
          {needsApproval && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                <ShieldCheck className="h-3.5 w-3.5" />
                {mode === 'dedicated' && dedicatedManager
                  ? `Dedicated manager: ${dedicatedManager.name}. Only their PIN will be accepted.`
                  : window_?.managerId
                    ? `${fullName(staff.find((s) => s.id === window_.managerId) ?? { firstName: 'Assigned', lastName: '' } as { firstName: string; lastName: string })} must approve opening this shift.`
                    : onLeave
                      ? 'This cashier is on leave — manager approval required.'
                      : outsideShift
                        ? 'This cashier is not assigned to this shift — manager approval required.'
                        : 'This cashier is not rostered on this lane — manager approval required.'}
              </p>
              {autoManager ? (
                <div className="mt-3 flex flex-col items-center gap-2">
                  <div className="flex items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-3 py-2 shadow-sm w-full">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-black text-white">
                      <ShieldCheck className="h-3.5 w-3.5" />
                    </span>
                    <span className="mr-auto min-w-0">
                      <span className="block text-sm font-bold text-gray-900">{autoManager.name}</span>
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                        {autoManager.role === 'owner' ? 'Admin' : 'Manager'} · auto-detected
                      </span>
                    </span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gray-500 ring-1 ring-gray-200">
                      Auto
                    </span>
                  </div>
                  <label className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                    Enter 6-digit manager PIN
                  </label>
                  <OtpPinField
                    value={pin}
                    onChange={setPin}
                    disabled={!autoManager}
                    hasError={!!(auth && !auth.ok && pin.length === 6)}
                    autoFocus
                  />
                </div>
              ) : (
                <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
                  No eligible manager found. Sign in as a manager or assign one to this shift.
                </p>
              )}
              {auth && !auth.ok && pin.length === 6 && (
                <p className="mt-2 text-center text-[11px] font-semibold text-red-700">{auth.reason}</p>
              )}
              {pinError && (
                <p className="mt-2 text-center text-[11px] font-semibold text-red-700">{pinError}</p>
              )}
              {auth?.ok && (
                <p className="mt-2 inline-flex w-full items-center justify-center gap-1 text-[11px] font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3 w-3" />
                  Authorised by {auth.managerName}
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Opening float (Rs)</label>
              <input
                className={inputCls}
                type="number"
                min={0}
                value={float}
                onChange={(e) => setFloat(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls}>Note (optional)</label>
              <input
                className={inputCls}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. counted with manager"
              />
            </div>
          </div>

          {/* Live drawer preview: what the till will read the moment this shift
              opens. Helps the cashier / manager sanity-check the float, the
              expected cash after sales, and the pay-in/pay-out movements all
              before they click Open. */}
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
            <p className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-500">
              <Wallet className="h-3.5 w-3.5" />
              Drawer preview
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <PreviewStat icon={ArrowDownToLine} label="Float" value={rs(floatNum)} />
              <PreviewStat icon={Receipt} label="Sales now" value={rs(previewSales?.gross ?? 0)} sub={`${previewSales?.orderCount ?? 0} orders`} />
              <PreviewStat icon={Wallet} label="Cash in" value={rs(previewSales?.cash ?? 0)} />
              <PreviewStat
                icon={Wallet}
                label="Expected"
                value={rs(previewExpected)}
                bold
                sub="Float + cash sales"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white ${
              canSubmit ? 'bg-black hover:bg-gray-900' : 'cursor-not-allowed bg-gray-300'
            }`}
          >
            <Play className="h-4 w-4" />
            Open shift
          </button>
        </div>
      </div>
    </div>
  );
}

function PreviewStat({
  icon: Icon,
  label,
  value,
  sub,
  bold = false,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  sub?: string;
  bold?: boolean;
}) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-2">
      <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-gray-400">
        <Icon className="h-3 w-3" />
        {label}
      </div>
      <p className={`mt-0.5 text-sm tabular-nums ${bold ? 'font-bold text-gray-900' : 'font-semibold text-gray-700'}`}>
        {value}
      </p>
      {sub && <p className="text-[10px] text-gray-400">{sub}</p>}
    </div>
  );
}

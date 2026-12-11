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
import { RegisterDialog } from '@/components/cashier/register-dialog';
import s from '@/components/cashier/register-dialog.module.css';
import {
  openShift as openShiftRecord,
  useRegisterShifts,
  distinctWindowCountForCashierToday,
  DAY,
} from '@/lib/shift-store';
import { getCurrency } from '@/lib/pos-store';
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
  CheckCircle2,
  Clock,
  Lock,
  Play,
  ShieldCheck,
  Wallet,
} from 'lucide-react';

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

export function ShiftGateDialog({ onClose, onOpened }: { onClose: () => void; onOpened?: () => void }) {
  const staff = useStaff();
  const shifts = useShifts();
  const leave = useLeave();
  const allWindows = useShiftWindows();
  const session = useSession();
  const managers = useManagers();
  const allShifts = useRegisterShifts();


  const cashWindows = useMemo(() => allWindows.filter((w) => w.cashBearing && w.enabled !== false), [allWindows]);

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
    // Shift's dedicated manager wins — only fall back to session auto-detect
    // when the lane has no specific manager assigned.
    if (mode === 'dedicated' && dedicatedManager) return dedicatedManager;
    if (sessionIsManager && session) {
      const preferredRole = session.accessLevel === 'admin' || session.role === 'owner' ? 'owner' : 'manager';
      const owner = managers.find((m) => m.role === 'owner' && m.active);
      const manager = managers.find((m) => m.role === 'manager' && m.active);
      const pick = preferredRole === 'owner' ? (owner ?? manager) : (manager ?? owner);
      if (pick) return pick;
    }
    return eligibleForWindow[0];
  }, [sessionIsManager, session, managers, mode, dedicatedManager, eligibleForWindow]);
  const approverId = autoManager?.id ?? '';

  // Why we'd need manager approval
  const onLeave = cashier ? isOnPaidLeave(cashier, iso, leave) || cashier.status === 'on-leave' : false;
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

  const floatNum = Number(float);
  const validFloat = float.trim() !== '' && Number.isFinite(floatNum) && floatNum >= 0;

  const canSubmit =
    !!cashier &&
    !!window_ &&
    validFloat &&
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
    (onOpened ?? onClose)();
  };

  const previewExpected = validFloat ? floatNum : 0;

  return (
    <RegisterDialog onClose={onClose} label="Open register shift">
      <header className={s.header}>
        <div className={s.inline}><Wallet size={23} /><div><h2>Open register shift</h2><p>Confirm your cashier, opening balance and approval.</p></div></div>
        <div className={s.inline}><span className={s.badge}><Lock size={12} /> Register closed</span><button className={s.iconButton} onClick={onClose} aria-label="Close opening dialog">×</button></div>
      </header>
      <div className={s.tabs}><span className={s.notice} style={{ flex: 1 }}>01  Register setup</span><span className={s.notice} style={{ flex: 1 }}>02  Start trading</span></div>
      <div className={s.body}>
        <div className={s.columns}>
          <div className={s.stack}>
            <div className={s.card}><p className={s.eyebrow}>Current shift window</p><div className={s.row}><strong>{window_?.name ?? 'No shift configured'}</strong><Clock size={16} /></div><p className={s.muted}>{window_ ? windowLabel(window_) : 'Configure a cash-bearing shift window in Settings.'}</p></div>
            <div className={s.card}><p className={s.eyebrow}>Cashier on this register</p><strong>{cashier ? fullName(cashier) : 'No cashier assigned'}</strong><p className={s.muted}>{cashier ? `${rosteredIds.has(cashier.id) ? 'On today’s roster' : 'Roster override requires approval'}${cap > 0 ? ` · ${todaysWindowCount}/${cap} daily windows used` : ''}` : 'Assign an employee to this shift on the Employees screen.'}</p></div>
            <label className={s.field}>Opening float ({getCurrency().symbol})<input className={s.input} type="number" min="0" step="0.01" value={float} onChange={e => setFloat(e.target.value)} /></label>
            <label className={s.field}>Opening note (optional)<input className={s.input} value={note} maxLength={200} onChange={e => setNote(e.target.value)} placeholder="Cash count or handover reference" /></label>
            {!validFloat && <p className={s.error} role="alert">Enter a valid opening balance, including zero.</p>}
            {wouldExceedCap && <div className={s.warning}>Daily shift limit reached: {todaysWindowCount} of {cap} windows used.</div>}
          </div>
          <div className={s.stack}>
            {needsApproval ? <div className={s.card}>
              <div className={s.inline}><ShieldCheck size={17} /><strong>Manager approval</strong></div>
              <p className={s.muted}>{mode === 'dedicated' ? 'The dedicated manager must approve this register.' : onLeave ? 'Cashier is on leave. Approval is required.' : offRoster || outsideShift ? 'Cashier is outside the assigned roster.' : 'Approval is required for this shift.'}</p>
              {autoManager ? <>
                <div className={`${s.row} ${s.divider}`}><strong>{autoManager.name}</strong><span className={s.muted}>{autoManager.role === 'owner' ? 'Admin' : 'Manager'}</span></div>
                <p className={s.eyebrow} style={{ marginTop: 16 }}>Enter 6-digit manager PIN</p>
                <OtpPinField inputClassName={s.pin} value={pin} onChange={setPin} hasError={!!(auth && !auth.ok && pin.length === 6)} autoFocus />
                <p className={s.error} role="alert" style={{ marginTop: 10 }}>{pinError || (auth && !auth.ok && pin.length === 6 ? auth.reason : '')}</p>
                {auth?.ok && <p className={`${s.inline} ${s.positive}`}><CheckCircle2 size={14} />Authorised by {auth.managerName}</p>}
              </> : <div className={s.warning} style={{ marginTop: 12 }}>No eligible manager found. Assign an active manager to this shift.</div>}
            </div> : <div className={s.card}><div className={s.inline}><ShieldCheck size={18} /><strong>Ready for opening</strong></div><p className={s.muted}>No additional manager approval required by this shift’s rules.</p></div>}
            <div className={s.hero}><p className={s.eyebrow}>Opening drawer balance</p><div className={s.amount}>{getCurrency().symbol} {(Number.isFinite(previewExpected) ? previewExpected : 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}</div><p className={s.muted}>Cash float available when this register opens</p></div>
            <div className={s.notice}>Opening this register clocks in the assigned cashier. Cash sales and movements will be tracked against the new shift.</div>
          </div>
        </div>
      </div>
      <footer className={s.footer}><span className={s.muted}>Count and verify your opening float before trading.</span><div className={s.inline}><button className={s.button} onClick={onClose}>Cancel</button><button className={s.primary} onClick={submit} disabled={!canSubmit}><Play size={14} />Open register shift</button></div></footer>
    </RegisterDialog>
  );
}

'use client';

/**
 * Clean Employee table — replaces the old complex one in StaffManagement.
 *
 * Shows a single, scannable row per employee with the columns the admin
 * actually looks at: avatar + name, role badge, shift assignment,
 * pay type, status, join date, attendance summary, and net monthly pay.
 *
 * Data is sourced from the shared staff-store / attendance / payroll helpers
 * (no external API), so a row is always consistent with what the Employee
 * dialog just saved.
 */

import { useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/inventory/inventory-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { Search, Eye, UserPlus } from 'lucide-react';
import { getCurrency } from '@/lib/pos-store';
import {
  fullName,
  isDeleteProtected,
  shiftTagColor,
  staffInShift,
  type StaffMember,
} from '@/components/staff/staff-data';
import {
  useShiftWindows,
} from '@/lib/shift-windows';
import {
  canApprove,
  useSession,
} from '@/lib/session-store';

export type EmployeeFilter = 'all' | 'manager' | 'cashier' | 'waiter' | 'kitchen' | 'rider' | 'inactive';

/** `head-chef` → `Head chef`: hyphens become spaces, only the first letter caps. */
const titleCase = (s: string) => {
  const spaced = s.replace(/[-_]/g, ' ').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

// Solid fills with white text. Shades are -600/-700 rather than the -500 the
// app uses elsewhere because these labels are 12px, and white on emerald-500 or
// amber-500 falls under the contrast a small caption needs.
const ROLE_PILL: Record<string, { label: string; bg: string; fg: string }> = {
  owner:   { label: 'Admin',   bg: 'bg-indigo-600', fg: 'text-white' },
  manager: { label: 'Manager', bg: 'bg-violet-600', fg: 'text-white' },
  cashier: { label: 'Cashier', bg: 'bg-sky-600',    fg: 'text-white' },
  waiter:  { label: 'Waiter',  bg: 'bg-emerald-700', fg: 'text-white' },
  kitchen: { label: 'Kitchen', bg: 'bg-amber-700',  fg: 'text-white' },
  rider:   { label: 'Rider',   bg: 'bg-rose-600',   fg: 'text-white' },
  cleaner: { label: 'Cleaner', bg: 'bg-gray-600',   fg: 'text-white' },
};

const PAY_PILL: Record<string, { label: string; bg: string; fg: string }> = {
  salaried: { label: 'Monthly', bg: 'bg-gray-900', fg: 'text-white' },
  hourly:   { label: 'Hourly',  bg: 'bg-gray-900', fg: 'text-white' },
  daily:    { label: 'Daily',   bg: 'bg-gray-900', fg: 'text-white' },
};

const STATUS_PILL: Record<string, { label: string; bg: string; fg: string }> = {
  active:    { label: 'Active',   bg: 'bg-emerald-700', fg: 'text-white' },
  onleave:   { label: 'On leave', bg: 'bg-yellow-500',  fg: 'text-white' },
  inactive:  { label: 'Inactive', bg: 'bg-red-600',     fg: 'text-white' },
};

/**
 * Colour comes from the shared `shiftTagColor`; the width and padding are this
 * table's own layout.
 */
const shiftTagClass = (kind: string) =>
  `${shiftTagColor(kind)} w-24 justify-center !py-1 text-white`;

/** Shared by the two states that are not a specific window. */
const NEUTRAL_SHIFT_TAG = 'bg-gray-900 w-24 justify-center !py-1 text-white';

const initials = (s: StaffMember): string => {
  const a = s.firstName?.[0] ?? '';
  const b = s.lastName?.[0] ?? '';
  return (a + b).toUpperCase() || '?';
};

export interface EmployeeRowMeta {
  attendancePct: number | null;
  attendancePresent: number;
  attendanceRecorded: number;
  netPay: number;
  baseRate: string;
}

export interface CleanEmployeeTableProps {
  staff: StaffMember[];
  meta: Map<string, EmployeeRowMeta>;
  canManage: boolean;
  /** Whether the signed-in role may delete a record at all. */
  canDelete: boolean;
  onEdit: (s: StaffMember) => void;
  onDelete: (s: StaffMember) => void;
  onAdd: () => void;
  /** Open the employee's full detail drawer. */
  onOpen?: (s: StaffMember) => void;
}

/** Column widths are JS constants because the table is `table-fixed`: under auto
 *  layout a width is only a suggestion, so this is the only place a column's real
 *  width can live. Same reason `MusterRoll` and the payroll table keep theirs.
 *  Each figure is the cell's own padding plus the widest thing it paints — the
 *  pills are `w-24`/`w-28`, so their columns are that plus `px-3`. */
const EMP_COL_W = 208;
const PILL_COL_W = 120; // px-3 + the w-24 role / shift / pay-type badge
const STATUS_COL_W = 136; // px-3 + the w-28 status badge
const DATE_COL_W = 104;
const ATT_COL_W = 128;
const PAY_COL_W = 120;
const ACTIONS_COL_W = 112;
const TABLE_MIN_W =
  EMP_COL_W + PILL_COL_W * 3 + STATUS_COL_W + DATE_COL_W + ATT_COL_W + PAY_COL_W + ACTIONS_COL_W;

export function CleanEmployeeTable({
  staff,
  meta,
  canManage,
  canDelete,
  onEdit,
  onDelete,
  onAdd,
  onOpen,
}: CleanEmployeeTableProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<EmployeeFilter>('all');
  const windows = useShiftWindows();
  // "All shifts" counts only the real register windows. The custom "Own Shift"
  // pseudo-window is excluded — being on Morning + Evening + Night is every
  // shift a person can actually be rostered onto.
  const rosterWindows = windows.filter((w) => w.kind !== 'custom');
  const session = useSession();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return staff.filter((s) => {
      if (filter === 'inactive' ? s.status === 'active' : filter !== 'all' && s.role !== filter) return false;
      if (!q) return true;
      return (
        s.firstName.toLowerCase().includes(q) ||
        s.lastName.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.phone.includes(q) ||
        s.role.toLowerCase().includes(q)
      );
    });
  }, [staff, query, filter]);

  const counts = useMemo(() => {
    const c = { all: staff.length, manager: 0, cashier: 0, waiter: 0, kitchen: 0, rider: 0, inactive: 0 };
    for (const s of staff) {
      if (s.role === 'manager' || s.role === 'owner') c.manager++;
      if (s.role === 'cashier') c.cashier++;
      if (s.role === 'waiter') c.waiter++;
      if (s.role === 'head-chef' || s.role === 'sous-chef' || s.role === 'line-cook') c.kitchen++;
      if (s.role === 'rider') c.rider++;
      if (s.status === 'inactive') c.inactive++;
    }
    return c;
  }, [staff]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {/* Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="min-h-0 flex-1 overflow-auto">
          <table className={`row-accent w-full table-fixed border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`} style={{ minWidth: TABLE_MIN_W }}>
            <colgroup>
              <col style={{ width: EMP_COL_W }} />
              <col style={{ width: PILL_COL_W }} />
              <col style={{ width: PILL_COL_W }} />
              <col style={{ width: PILL_COL_W }} />
              <col style={{ width: STATUS_COL_W }} />
              <col style={{ width: DATE_COL_W }} />
              <col style={{ width: ATT_COL_W }} />
              <col style={{ width: PAY_COL_W }} />
              <col style={{ width: ACTIONS_COL_W }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="px-3 py-3 text-center text-[12px] font-normal">Employee</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 text-center font-normal">Role</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 text-center font-normal">Shift</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 text-center font-normal">Pay type</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 text-center font-normal">Status</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 text-center font-normal">Join date</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 text-center font-normal">Attendance</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 text-center font-normal">Net pay (mo)</th>
                <th className="text-[12px] whitespace-nowrap px-3 py-3 text-center font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-0 align-middle">
                    <LiveEmptyState
                      filtered={false}
                      title="No employees found"
                      body="Staff added with Add Staff Member appear here."
                      glyph={<img src="/icons/cashier.png" alt="" aria-hidden="true" className="w-[28.8px] h-[28.8px]" />}
                    />
                  </td>
                </tr>
              )}
              {filtered.map((s, i) => {
                const m = meta.get(s.id);
                const att = m?.attendancePct ?? null;
                const present = m?.attendancePresent ?? 0;
                const recorded = m?.attendanceRecorded ?? 0;
                const netPay = m?.netPay ?? 0;
                const baseRate = m?.baseRate ?? '';
                const rolePill = ROLE_PILL[s.role] ?? { label: titleCase(s.role), bg: 'bg-gray-600', fg: 'text-white' };
                const payPill = PAY_PILL[s.employmentType] ?? { label: titleCase(s.employmentType), bg: 'bg-gray-900', fg: 'text-white' };
                const statusKey = s.status === 'active' ? 'active' : s.status === 'on-leave' ? 'onleave' : 'inactive';
                const statusPill = STATUS_PILL[statusKey];

                // Shift summary: how many windows the employee is assigned to.
                const assigned = windows.filter((w) => staffInShift(s, w.id));
                const ownShift = !assigned.length;
                const allShifts =
                  rosterWindows.length > 0 &&
                  assigned.filter((w) => w.kind !== 'custom').length === rosterWindows.length;
                const isMgr = s.role === 'manager' || s.role === 'owner';

                return (
                  <tr
                    key={s.id}
                    onClick={() => (s.status === 'inactive' ? onOpen?.(s) : onEdit(s))}
                    className={`group cursor-pointer text-center transition-colors [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0 hover:bg-gray-100 ${
                      i % 2 === 1 ? 'bg-gray-50' : ''
                    }`}
                  >
                    <td className="px-6 py-1.5 text-[12px] font-normal">
                      <div className="flex items-center gap-3">
                        <span
                          className="inline-flex flex-shrink-0 items-center justify-center rounded-full bg-gray-200 font-semibold text-gray-700"
                          style={{ width: 34, height: 34, fontSize: 34 * 0.36 }}
                          aria-hidden="true"
                        >
                          {initials(s)}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[12px] font-normal text-gray-900">{fullName(s)}</div>
                        </div>
                      </div>
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center">
                      <Badge className={`${rolePill.bg} ${rolePill.fg} w-24 justify-center !py-1`}>
                        {rolePill.label}
                      </Badge>
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center">
                      <div className="flex flex-col items-center gap-1">
                        {ownShift ? (
                          <Badge className={NEUTRAL_SHIFT_TAG}>Own shift</Badge>
                        ) : allShifts ? (
                          <Badge className={NEUTRAL_SHIFT_TAG}>All shifts</Badge>
                        ) : (
                          assigned.map((w) => (
                            <Badge key={w.id} className={shiftTagClass(w.kind)}>
                              {w.name}
                            </Badge>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center">
                      <Badge className={`${payPill.bg} ${payPill.fg} w-24 justify-center !py-1`}>
                        {payPill.label}
                      </Badge>
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center">
                      <Badge className={`${statusPill.bg} ${statusPill.fg} w-28 justify-center !px-1 !py-1 text-[12px]`}>
                        {statusPill.label}
                      </Badge>
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-500 tabular-nums">
                      {s.hireDate ? new Date(s.hireDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3">
                      {att === null ? (
                        <span className="text-[12px] font-normal text-gray-300">No data</span>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className={`text-[12px] font-normal tabular-nums ${
                              att >= 90 ? 'text-emerald-600' : att >= 75 ? 'text-amber-500' : 'text-red-500'
                            }`}>{att}%</span>
                            <span className="text-[12px] font-normal text-gray-400 tabular-nums">{present}/{recorded}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                            <div
                              className={cn(
                                'h-full rounded-full transition-all',
                                att >= 90 ? 'bg-emerald-500' : att >= 75 ? 'bg-amber-500' : 'bg-red-500',
                              )}
                              style={{ width: `${att}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-900 tabular-nums">
                      <div className="inline-flex flex-col items-start text-left">
                        <span>{getCurrency().symbol} {Math.round(netPay).toLocaleString()}</span>
                        <span className="text-[12px] font-normal text-gray-400">{baseRate}</span>
                      </div>
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3">
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center justify-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100"
                      >
                        {/* An inactive member is frozen: no edit, no delete. The
                            only way back is View details → the drawer's reactivate
                            switch, which is why the row click routes there. */}
                        {canManage && s.status !== 'inactive' && (
                          <>
                            <button
                              type="button"
                              onClick={() => onEdit(s)}
                              aria-label={`Edit ${fullName(s)}`}
                              title="Edit"
                              className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
                            >
                              <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                            </button>
                            {canDelete && !isDeleteProtected(s, session?.staffId) && (
                              <button
                                type="button"
                                onClick={() => onDelete(s)}
                                aria-label={`Delete ${fullName(s)}`}
                                title="Delete"
                                className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-red-50"
                              >
                                <img
                                  src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png"
                                  alt=""
                                  aria-hidden="true"
                                  className="h-[15px] w-[15px]"
                                />
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpen?.(s)}
                          aria-label={`View details for ${fullName(s)}`}
                          title="View details"
                          className="flex items-center rounded-md p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <Eye className="h-[15px] w-[15px]" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

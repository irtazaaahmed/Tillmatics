'use client';

/**
 * Clean Employee table — replaces the old complex one in StaffManagement.
 *
 * Shows a single, scannable row per employee with the columns the admin
 * actually looks at: avatar + name + email, role badge, shift assignment,
 * pay type, status, join date, attendance summary, and net monthly pay.
 *
 * Data is sourced from the shared staff-store / attendance / payroll helpers
 * (no external API), so a row is always consistent with what the Employee
 * dialog just saved.
 */

import { useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { Edit, Trash2, Search, MoreVertical, Users, UserPlus, ShieldCheck } from 'lucide-react';
import {
  fullName,
  staffInShift,
  type StaffMember,
} from '@/components/staff/staff-data';
import {
  useShiftWindows,
} from '@/lib/shift-windows';
import {
  useManagers,
} from '@/lib/manager-store';
import {
  canApprove,
  useSession,
} from '@/lib/session-store';

export type EmployeeFilter = 'all' | 'manager' | 'cashier' | 'waiter' | 'kitchen' | 'rider' | 'inactive';

const ROLE_PILL: Record<string, { label: string; bg: string; fg: string }> = {
  owner:   { label: 'ADMIN',    bg: 'bg-indigo-100', fg: 'text-indigo-700' },
  manager: { label: 'MANAGER',  bg: 'bg-violet-100', fg: 'text-violet-700' },
  cashier: { label: 'CASHIER',  bg: 'bg-sky-100',    fg: 'text-sky-700' },
  waiter:  { label: 'WAITER',   bg: 'bg-emerald-100', fg: 'text-emerald-700' },
  kitchen: { label: 'KITCHEN',  bg: 'bg-amber-100',  fg: 'text-amber-700' },
  rider:   { label: 'RIDER',    bg: 'bg-rose-100',   fg: 'text-rose-700' },
  cleaner: { label: 'CLEANER',  bg: 'bg-gray-100',   fg: 'text-gray-700' },
};

const PAY_PILL: Record<string, { label: string; bg: string; fg: string }> = {
  salaried: { label: 'MONTHLY', bg: 'bg-gray-900', fg: 'text-white' },
  hourly:   { label: 'HOURLY',  bg: 'bg-gray-900', fg: 'text-white' },
  daily:    { label: 'DAILY',   bg: 'bg-gray-900', fg: 'text-white' },
};

const STATUS_PILL: Record<string, { label: string; bg: string; fg: string }> = {
  active:    { label: 'ACTIVE',    bg: 'bg-emerald-500', fg: 'text-white' },
  onleave:   { label: 'ON LEAVE',  bg: 'bg-amber-500',   fg: 'text-white' },
  inactive:  { label: 'INACTIVE',  bg: 'bg-gray-300',    fg: 'text-gray-700' },
};

const initials = (s: StaffMember): string => {
  const a = s.firstName?.[0] ?? '';
  const b = s.lastName?.[0] ?? '';
  return (a + b).toUpperCase() || '?';
};

const avatarColor = (id: string): string => {
  const palette = [
    'bg-indigo-100 text-indigo-700',
    'bg-violet-100 text-violet-700',
    'bg-sky-100 text-sky-700',
    'bg-emerald-100 text-emerald-700',
    'bg-amber-100 text-amber-700',
    'bg-rose-100 text-rose-700',
    'bg-teal-100 text-teal-700',
  ];
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return palette[Math.abs(h) % palette.length];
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
  const managers = useManagers();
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
    <div className="flex flex-col gap-4">
      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="min-h-0 overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-[12px]">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-white/90 shadow-sm">
                <th className="px-3 py-3 text-left text-[12px] font-normal">Employee</th>
                <th className="px-3 py-3 text-left text-[12px] font-normal">Role</th>
                <th className="px-3 py-3 text-left text-[12px] font-normal">Shift</th>
                <th className="px-3 py-3 text-left text-[12px] font-normal">Pay type</th>
                <th className="px-3 py-3 text-left text-[12px] font-normal">Status</th>
                <th className="px-3 py-3 text-left text-[12px] font-normal">Join date</th>
                <th className="px-3 py-3 text-center text-[12px] font-normal">Attendance</th>
                <th className="px-3 py-3 text-right text-[12px] font-normal">Net pay (mo)</th>
                <th className="px-3 py-3 text-center text-[12px] font-normal">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-10 text-center text-[12px] text-gray-400">
                    <div className="flex flex-col items-center gap-2">
                      <Users className="h-6 w-6 text-gray-300" />
                      No employees match your filters.
                    </div>
                  </td>
                </tr>
              )}
              {filtered.map((s) => {
                const m = meta.get(s.id);
                const att = m?.attendancePct ?? null;
                const present = m?.attendancePresent ?? 0;
                const recorded = m?.attendanceRecorded ?? 0;
                const netPay = m?.netPay ?? 0;
                const baseRate = m?.baseRate ?? '';
                const rolePill = ROLE_PILL[s.role] ?? { label: s.role.toUpperCase(), bg: 'bg-gray-100', fg: 'text-gray-700' };
                const payPill = PAY_PILL[s.employmentType] ?? { label: s.employmentType.toUpperCase(), bg: 'bg-gray-900', fg: 'text-white' };
                const statusKey = s.status === 'active' ? 'active' : s.status === 'on-leave' ? 'onleave' : 'inactive';
                const statusPill = STATUS_PILL[statusKey];

                // Shift summary: every window the employee is assigned to, with
                // its hours and the manager who authorises it.
                const assigned = windows.filter((w) => staffInShift(s, w.id));
                const ownShift = !assigned.length;
                const mgr = assigned.find((w) => w.managerId)?.managerId;
                const mgrName = mgr ? managers.find((m) => m.id === mgr)?.name : null;
                const isMgr = s.role === 'manager' || s.role === 'owner';

                return (
                  <tr
                    key={s.id}
                    onClick={() => onEdit(s)}
                    className="cursor-pointer border-b border-gray-100 transition-colors last:border-b-0 hover:bg-gray-50"
                  >
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-3">
                        <span
                          className={cn(
                            'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[12px] font-normal',
                            avatarColor(s.id),
                          )}
                        >
                          {initials(s)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[12px] font-normal text-gray-900">{fullName(s)}</p>
                          <p className="truncate text-[12px] font-normal text-gray-400">{s.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={cn(
                          'inline-block rounded px-2 py-1 text-[12px] font-normal',
                          rolePill.bg,
                          rolePill.fg,
                        )}
                      >
                        {rolePill.label}
                      </span>
                    </td>
                      <td className="px-3 py-3">
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-[12px] font-normal text-gray-900">
                            {ownShift ? 'Own shift' : assigned.length > 1 ? `${assigned.length} shifts` : assigned[0]?.name}
                          </span>
                          {mgrName && !ownShift && (
                            <span className="mt-0.5 flex items-center gap-1 text-[12px] font-normal text-gray-500">
                              <ShieldCheck className="h-3 w-3 text-gray-300" />
                              {mgrName}
                            </span>
                          )}
                        </div>
                      </td>
                    <td className="px-3 py-3">
                      <span
                        className={cn(
                          'inline-block rounded px-2 py-1 text-[12px] font-normal',
                          payPill.bg,
                          payPill.fg,
                        )}
                      >
                        {payPill.label}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={cn(
                          'inline-block rounded px-2.5 py-1 text-[12px] font-normal',
                          statusPill.bg,
                          statusPill.fg,
                        )}
                      >
                        {statusPill.label}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-[12px] font-normal text-gray-600 tabular-nums">
                      {s.hireDate ? new Date(s.hireDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                    </td>
                    <td className="px-3 py-3">
                      {att === null ? (
                        <span className="text-[12px] font-normal text-gray-300">No data</span>
                      ) : (
                        <div className="mx-auto flex w-28 flex-col gap-1">
                          <div className="flex items-center justify-between text-[12px] font-normal">
                            <span className="tabular-nums text-gray-900">{att}%</span>
                            <span className="tabular-nums text-gray-400">{present}/{recorded}</span>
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
                    <td className="px-3 py-3 text-right text-[12px] font-normal tabular-nums">
                      <div className="flex flex-col items-end">
                        <span className="text-gray-900">Rs {Math.round(netPay).toLocaleString()}</span>
                        <span className="text-[12px] font-normal text-gray-400">{baseRate}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-1.5">
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => onEdit(s)}
                              aria-label={`Edit ${fullName(s)}`}
                              title="Edit"
                              className="rounded-md p-1.5 text-gray-600 transition-colors hover:bg-gray-100"
                            >
                              <Edit className="h-4 w-4" />
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => onDelete(s)}
                                aria-label={`Delete ${fullName(s)}`}
                                title="Delete"
                                className="rounded-md p-1.5 text-red-500 transition-colors hover:bg-red-50"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpen?.(s)}
                          aria-label={`View details for ${fullName(s)}`}
                          title="View details"
                          className="rounded-md p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <MoreVertical className="h-4 w-4" />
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

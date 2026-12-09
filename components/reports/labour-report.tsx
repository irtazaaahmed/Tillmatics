'use client';

/**
 * REPORTS — Labour.
 *
 * Hours are `statsForAttendance` — literally the same rollup the Attendance and
 * Payroll tabs read — applied to the clock records inside the chosen window, so
 * this screen and the Staff tab can never disagree about an hour. Money has two
 * honest faces: the cost the business booked (the payroll expense lines the
 * Financial tab splits out — one line per finalized run, posted dated to the
 * run's period end) and the live payslip the engine would produce for this
 * window today (`payrollForScope`, clearly labelled not finalized). They answer
 * different questions and are never blended.
 *
 * What was deleted rather than invented: sales-per-hour (orders carry a cashier
 * name, not a shift, so an hour's takings cannot be attributed), a loaded
 * employer-cost figure (no taxes/benefits are stored), and any cost number for
 * staff with no finalized run or rate on file.
 */

import { useMemo, useState } from 'react';
import { businessDateOf } from '@/lib/pos-store';
import { useExpenses } from '@/lib/inventory-store';
import {
  PAYROLL_EXPENSE_PREFIX,
  payrollForScope,
  rangeScope,
  statsForAttendance,
  useAdjustments,
  useAttendance,
  useHolidays,
  useLeave,
  usePayrollRuns,
  useStaff,
} from '@/lib/staff-store';
import { windowDays } from '@/lib/finance-rollup';
import { changeVs } from '@/lib/report-queries';
import { cn } from '@/lib/utils';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

/* table-fixed widths — see the note in financial-report.tsx. */
const NAME_COL_W = 200;
const ROLE_COL_W = 130;
const NUM_COL_W = 92;
const HRS_COL_W = 104;
const MONEY_COL_W = 128;
const ROSTER_MIN_W = NAME_COL_W + ROLE_COL_W + NUM_COL_W * 2 + HRS_COL_W * 4;

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

const money = (n: number) => (n ? currency(n) : <span className="text-gray-300">—</span>);
const hrs = (n: number) => (n ? `${Math.round(n * 10) / 10} h` : <span className="text-gray-300">—</span>);

export default function LabourReport({ period = '7d' }: { period?: PeriodId }) {
  const staff = useStaff();
  const attendance = useAttendance();
  const adjustments = useAdjustments();
  const leave = useLeave();
  const holidays = useHolidays();
  const runs = usePayrollRuns();
  const expenses = useExpenses();

  const [range, setRange] = useState<PeriodId>(period);

  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);
  const prevDays = useMemo(() => {
    const span = days.length;
    return windowDays(opt.startOffset + span, opt.endOffset + span);
  }, [days.length, opt.startOffset, opt.endOffset]);

  const windowAttendance = useMemo(() => attendance.filter((a) => daySet.has(a.date)), [attendance, daySet]);
  const prevWindowAttendance = useMemo(() => {
    const prevSet = new Set(prevDays);
    return attendance.filter((a) => prevSet.has(a.date));
  }, [attendance, prevDays]);

  // The window is empty when no clock-in, no finalized run and no booked
  // payroll falls inside it — the page then says so instead of printing zeros.
  const empty =
    !attendance.some((a) => daySet.has(a.date)) &&
    !Object.values(runs).some((r) => daySet.has(businessDateOf(r.finalizedAt))) &&
    !expenses.some((e) => daySet.has(e.date) && e.description.startsWith(PAYROLL_EXPENSE_PREFIX));

  /* ---- per-staff hours, same rollup as the Staff tab ---- */

  const roster = useMemo(
    () =>
      staff
        .map((m) => ({
          member: m,
          stats: statsForAttendance(windowAttendance.filter((a) => a.staffId === m.id)),
        }))
        .filter((r) => r.stats.recorded > 0)
        .sort((a, b) => b.stats.totalHours - a.stats.totalHours),
    [staff, windowAttendance],
  );

  const totals = roster.reduce(
    (t, r) => ({
      regularHours: t.regularHours + r.stats.regularHours,
      overtimeHours: t.overtimeHours + r.stats.overtimeHours,
      totalHours: t.totalHours + r.stats.totalHours,
      present: t.present + r.stats.present,
      late: t.late + r.stats.late,
      lateMinutes: t.lateMinutes + r.stats.lateMinutes,
      absent: t.absent + r.stats.absent,
      halfDays: t.halfDays + r.stats.halfDays,
      leaveDays: t.leaveDays + r.stats.leaveDays,
      holidayDays: t.holidayDays + r.stats.holidayDays,
    }),
    { regularHours: 0, overtimeHours: 0, totalHours: 0, present: 0, late: 0, lateMinutes: 0, absent: 0, halfDays: 0, leaveDays: 0, holidayDays: 0 },
  );
  const prevTotals = useMemo(() => {
    const s = statsForAttendance(prevWindowAttendance);
    return { totalHours: s.totalHours, overtimeHours: s.overtimeHours };
  }, [prevWindowAttendance]);

  /* ---- booked cost: the payroll expense slice (identical to Financials) ---- */

  const payrollExpenses = useMemo(
    () => expenses.filter((e) => e.description.startsWith(PAYROLL_EXPENSE_PREFIX) && daySet.has(e.date)),
    [expenses, daySet],
  );
  const bookedCost = payrollExpenses.reduce((s, e) => s + e.amount, 0);
  const prevPayroll = useMemo(() => {
    const prevSet = new Set(prevDays);
    return expenses.filter((e) => e.description.startsWith(PAYROLL_EXPENSE_PREFIX) && prevSet.has(e.date)).reduce((s, e) => s + e.amount, 0);
  }, [expenses, prevDays]);

  /* ---- finalized runs whose FINALIZE DAY falls in the window ---- */

  const runsInWindow = useMemo(
    () =>
      Object.values(runs)
        .filter((r) => daySet.has(businessDateOf(r.finalizedAt)))
        .sort((a, b) => b.finalizedAt - a.finalizedAt)
        .map((r) => ({
          run: r,
          netSum: r.lines.reduce((s, l) => s + l.netPay, 0),
          paidCount: r.lines.filter((l) => l.paid).length,
        })),
    [runs, daySet],
  );

  /* ---- live payslips for the window (not finalized) ---- */

  const scope = useMemo(() => rangeScope(days[0], days[days.length - 1]), [days]);
  const preview = useMemo(
    () =>
      roster.map((r) => ({
        name: `${r.member.firstName} ${r.member.lastName}`,
        role: r.member.role,
        line: payrollForScope(r.member, attendance, adjustments, leave, scope),
      })),
    [roster, attendance, adjustments, leave, scope],
  );
  const previewNet = preview.reduce((s, p) => s + p.line.net, 0);
  const previewGross = preview.reduce((s, p) => s + p.line.gross, 0);
  const previewOt = preview.reduce((s, p) => s + p.line.overtimePay, 0);

  const hoursChange = changeVs(totals.totalHours, prevTotals.totalHours);
  const costChange = changeVs(bookedCost, prevPayroll);

  const kpis = [
    {
      label: 'Hours clocked',
      value: totals.totalHours ? `${Math.round(totals.totalHours * 10) / 10} h` : '—',
      delta: hoursChange.delta,
      positive: hoursChange.pct === null || hoursChange.pct >= 0,
      hint: `${roster.length} person${roster.length === 1 ? '' : 's'} with attendance`,
    },
    {
      label: 'Overtime hours',
      value: totals.overtimeHours ? `${Math.round(totals.overtimeHours * 10) / 10} h` : '—',
      delta: `${totals.totalHours ? Math.round((totals.overtimeHours / totals.totalHours) * 100) : 0}% of hours`,
      positive: totals.overtimeHours <= totals.totalHours * 0.15,
      hint: 'Beyond the 8-hour standard day',
    },
    {
      label: 'Booked labour cost',
      value: bookedCost ? currency(bookedCost) : '—',
      delta: costChange.delta,
      positive: costChange.pct === null || costChange.pct <= 0,
      hint: 'Finalized payroll runs in window',
    },
    {
      label: 'Working days',
      value: `${totals.present + totals.halfDays * 0.5}`,
      delta: `${totals.present} full · ${totals.halfDays} half`,
      positive: true,
      hint: `${windowAttendance.length} attendance record${windowAttendance.length === 1 ? '' : 's'}`,
    },
    {
      label: 'Lateness',
      value: totals.lateMinutes ? `${Math.round(totals.lateMinutes / 6) / 10} h` : '—',
      delta: `${totals.late} late arrival${totals.late === 1 ? '' : 's'}`,
      positive: totals.late === 0,
      hint: 'Minutes against shift start',
    },
    {
      label: 'Absences & leave',
      value: `${totals.absent}/${totals.leaveDays}/${totals.holidayDays}`,
      delta: 'days',
      positive: totals.absent === 0,
      hint: 'Absent · on leave · holiday',
    },
  ];

  const nothing = roster.length === 0 && runsInWindow.length === 0 && bookedCost === 0;

  const windowHolidays = holidays.filter((h) => daySet.has(h.date));
  const approvedLeave = leave.filter(
    (l) => l.status === 'approved' && l.from <= days[days.length - 1] && l.to >= days[0],
  );
  const nameOf = new Map(staff.map((m) => [m.id, `${m.firstName} ${m.lastName}`]));

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {kpis.map((c) => (
            <StatCard key={c.label} {...c} />
          ))}
        </div>
      </div>

      <ReportControls
        description="Hours from the attendance records the clock wrote; cost from the payroll expense lines the business booked; plus what the same engine would pay this window today."
        period={range}
        onPeriodChange={setRange}
      />

      {empty ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once staff clock in or a payroll run is finalized in this window, the labour figures appear here.
          </p>
        </div>
      ) : (
        <>
      <Panel title="Hours worked" subtitle={`${opt.label} · the same statsForAttendance rollup the Staff tab prints — hours agree or both screens are broken`}>
        <div className="min-h-0 max-h-[480px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
          <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: ROSTER_MIN_W }}>
            <colgroup>
              <col style={{ width: NAME_COL_W }} />
              <col style={{ width: ROLE_COL_W }} />
              <col style={{ width: NUM_COL_W }} />
              <col style={{ width: NUM_COL_W }} />
              <col style={{ width: HRS_COL_W }} />
              <col style={{ width: HRS_COL_W }} />
              <col style={{ width: HRS_COL_W }} />
              <col style={{ width: HRS_COL_W }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="px-3 py-3 text-left font-normal">Person</th>
                <th className="px-3 py-3 text-left font-normal">Role</th>
                <th className="px-3 py-3 text-center font-normal">Days late</th>
                <th className="px-3 py-3 text-center font-normal">Late min</th>
                <th className="px-3 py-3 text-right font-normal">Regular</th>
                <th className="px-3 py-3 text-right font-normal">Overtime</th>
                <th className="px-3 py-3 text-right font-normal">Total</th>
                <th className="px-3 py-3 text-center font-normal">Absent / leave / hol</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {roster.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No attendance was recorded for anyone in this window" />
                  </td>
                </tr>
              ) : (
                roster.map((r) => (
                  <tr key={r.member.id} className="group transition-colors hover:bg-gray-100">
                    <td className="px-3 py-3 text-left font-medium text-gray-900">
                      {r.member.firstName} {r.member.lastName}
                      {r.member.status !== 'active' && <span className="ml-1.5 text-[10px] text-gray-400">({r.member.status})</span>}
                    </td>
                    <td className="px-3 py-3 text-left text-gray-500">{r.member.role}</td>
                    <td className="px-3 py-3 text-center tabular-nums text-gray-700">{r.stats.late || <span className="text-gray-300">—</span>}</td>
                    <td className="px-3 py-3 text-center tabular-nums text-gray-700">{r.stats.lateMinutes || <span className="text-gray-300">—</span>}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-700">{hrs(r.stats.regularHours)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-700">{hrs(r.stats.overtimeHours)}</td>
                    <td className="px-3 py-3 text-right tabular-nums font-medium text-gray-900">{hrs(r.stats.totalHours)}</td>
                    <td className="px-3 py-3 text-center tabular-nums text-gray-500">
                      {r.stats.absent} / {r.stats.leaveDays} / {r.stats.holidayDays}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-300 bg-gray-50">
                <td className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Window total</td>
                <td />
                <td className="px-3 py-3 text-center text-[12px] font-bold tabular-nums text-gray-900">{totals.late}</td>
                <td className="px-3 py-3 text-center text-[12px] font-bold tabular-nums text-gray-900">{totals.lateMinutes}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{Math.round(totals.regularHours * 10) / 10} h</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{Math.round(totals.overtimeHours * 10) / 10} h</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{Math.round(totals.totalHours * 10) / 10} h</td>
                <td className="px-3 py-3 text-center text-[12px] font-bold tabular-nums text-gray-600">
                  {totals.absent} / {totals.leaveDays} / {totals.holidayDays}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>

      <Panel
        title="Booked payroll runs"
        subtitle="Finalized runs whose finalize-day is in the window · the expense lines are dated to each run's period end, which can sit outside the window — the KPI above follows the expense date, this table the click"
      >
        <div className="min-h-0 overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
          <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: 860 }}>
            <colgroup>
              <col style={{ width: NAME_COL_W + 60 }} />
              <col style={{ width: 150 }} />
              <col style={{ width: NUM_COL_W }} />
              <col style={{ width: NUM_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="px-3 py-3 text-left font-normal">Run</th>
                <th className="px-3 py-3 text-left font-normal">Finalized</th>
                <th className="px-3 py-3 text-center font-normal">Lines</th>
                <th className="px-3 py-3 text-center font-normal">Paid</th>
                <th className="px-3 py-3 text-right font-normal">Σ net pay</th>
                <th className="px-3 py-3 text-right font-normal">Expense posted</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {nothing ? (
                <tr>
                  <td colSpan={6} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No attendance, no finalized runs and no payroll cost inside this window" />
                  </td>
                </tr>
              ) : runsInWindow.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No payroll run was finalized inside this window" />
                  </td>
                </tr>
              ) : (
                runsInWindow.map(({ run, netSum, paidCount }) => {
                  // The run posted exactly one expense line under its label; its date
                  // is the run's PERIOD END, which is why the KPI (dated by expense)
                  // and this table (dated by click) can window differently.
                  const exp = expenses.find((e) => e.description === `${PAYROLL_EXPENSE_PREFIX}${run.label}`);
                  return (
                    <tr key={run.key} className="group transition-colors hover:bg-gray-100">
                      <td className="px-3 py-3 text-left font-medium text-gray-900">{run.label}</td>
                      <td className="px-3 py-3 text-left text-gray-500">{dayLabel(businessDateOf(run.finalizedAt))}</td>
                      <td className="px-3 py-3 text-center tabular-nums text-gray-700">{run.lines.length}</td>
                      <td className="px-3 py-3 text-center tabular-nums text-gray-700">{paidCount}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-900">{currency(netSum)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-500">{exp ? currency(exp.amount) : <span className="text-gray-300">—</span>}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Live payslip estimate"
        subtitle={`What the payroll engine computes for ${scope.label} right now — NOT finalized, nothing was paid against it`}
      >
        <div className="min-h-0 max-h-[420px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
          <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: 760 }}>
            <colgroup>
              <col style={{ width: NAME_COL_W }} />
              <col style={{ width: ROLE_COL_W }} />
              <col style={{ width: HRS_COL_W }} />
              <col style={{ width: HRS_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="px-3 py-3 text-left font-normal">Person</th>
                <th className="px-3 py-3 text-left font-normal">Role</th>
                <th className="px-3 py-3 text-right font-normal">Regular h</th>
                <th className="px-3 py-3 text-right font-normal">OT h</th>
                <th className="px-3 py-3 text-right font-normal">OT pay</th>
                <th className="px-3 py-3 text-right font-normal">Gross</th>
                <th className="px-3 py-3 text-right font-normal">Net</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {preview.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No one has attendance in this window, so there is nothing to price" />
                  </td>
                </tr>
              ) : (
                preview.map((p) => (
                  <tr key={p.name} className="group transition-colors hover:bg-gray-100">
                    <td className="px-3 py-3 text-left font-medium text-gray-900">{p.name}</td>
                    <td className="px-3 py-3 text-left text-gray-500">{p.role}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-700">{hrs(p.line.regularHours)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-700">{hrs(p.line.overtimeHours)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-700">{money(p.line.overtimePay)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-700">{money(p.line.gross)}</td>
                    <td className="px-3 py-3 text-right tabular-nums font-medium text-gray-900">{currency(p.line.net)}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-300 bg-gray-50">
                <td className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">If finalized now</td>
                <td colSpan={3} />
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(previewOt)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(previewGross)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(previewNet)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-3 text-[11px] leading-4 text-gray-400">
          Priced with the rules in force today (overtime multiplier, lateness ladder, leave allowances, salary history per day). It differs
          from &quot;Booked labour cost&quot; whenever a run was finalized for another period, or rates changed after the window — that gap
          is a real record of what was committed vs what the same days would cost now, which is why both are shown and neither is summed
          with the other.
        </p>
      </Panel>
        </>
      )}

      {(windowHolidays.length > 0 || approvedLeave.length > 0) && (
        <Panel title="Calendar in the window" subtitle="Holidays marked in the overtime rules and leave requests the store has approved">
          <ul className="flex flex-col gap-1.5 text-[12px] text-gray-600">
            {windowHolidays.map((h) => (
              <li key={h.id}>
                <span className={cn('mr-2 inline-block rounded-md border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[10px] text-gray-500')}>{h.kind}</span>
                {dayLabel(h.date)} — {h.name}
              </li>
            ))}
            {approvedLeave.map((l) => (
              <li key={l.id}>
                <span className="mr-2 inline-block rounded-md border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[10px] text-gray-500">
                  {l.type}
                  {l.paid ? ' · paid' : ''}
                </span>
                {nameOf.get(l.staffId) ?? 'Unknown staff'} — {l.from} → {l.to}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

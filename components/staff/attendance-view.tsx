'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/operations/operations-ui';
import { StatCard } from '@/components/reports/report-ui';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { ATT_CELL, ATT_STATUS_ORDER, Field, Modal, inputClass } from '@/components/staff/erp-ui';
import {
  LEAVE_TYPE_META,
  ROLE_META,
  fullName,
  periodLabel,
  periodOf,
  type AttendanceRecord,
  type AttendanceStatus,
  type LeaveRequest,
  type StaffMember,
} from '@/components/staff/staff-data';
import {
  absenceCutIndex,
  dayKey,
  eachDate,
  paidLeaveKeySet,
} from '@/lib/attendance-policy';
import { dayCutLabel, lateDayCut, lateLabel, minutesLate, slabRangeLabel, statusForArrival } from '@/lib/attendance-rule';
import {
  setAttendance,
  setAttendancePolicy,
  setLeave,
  setLatenessRule,
  shiftHours,
  useAttendance,
  useAttendancePolicy,
  useCurrentUserId,
  useLatenessRule,
  useLeave,
  useStaff,
} from '@/lib/staff-store';
import { canApprove } from '@/lib/session-store';
import { cn } from '@/lib/utils';

const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function currentPeriod() {
  return periodOf(new Date().toISOString().slice(0, 10));
}

/** The month's days as ISO strings, last day inclusive. */
function daysOf(period: string) {
  const [y, m] = period.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return eachDate(`${period}-01`, `${period}-${String(last).padStart(2, '0')}`);
}

export default function AttendanceView() {
  const staff = useStaff();
  const attendance = useAttendance();
  const leave = useLeave();
  const policy = useAttendancePolicy();
  const rule = useLatenessRule();
  const me = useCurrentUserId();

  const [period, setPeriod] = useState(currentPeriod);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [editing, setEditing] = useState<{ member: StaffMember; date: string } | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  const days = useMemo(() => daysOf(period), [period]);
  const monthLeave = useMemo(
    () => leave.filter((l) => l.status === 'approved' && days.some((d) => d >= l.from && d <= l.to)),
    [leave, days],
  );
  const paid = useMemo(() => paidLeaveKeySet(monthLeave, policy), [monthLeave, policy]);
  const unpaidCuts = useMemo(() => absenceCutIndex(attendance, leave, policy), [attendance, leave, policy]);

  const recordIndex = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const a of attendance) if (periodOf(a.date) === period) map.set(dayKey(a.staffId, a.date), a);
    return map;
  }, [attendance, period]);

  const roster = useMemo(() => {
    const q = query.trim().toLowerCase();
    return staff
      .filter((s) => s.status !== 'inactive')
      .filter((s) => !q || fullName(s).toLowerCase().includes(q) || s.role.includes(q))
      .filter((s) => {
        if (!statusFilter) return true;
        return days.some((d) => recordIndex.get(dayKey(s.id, d))?.status === statusFilter);
      });
  }, [staff, query, statusFilter, days, recordIndex]);

  /** Counts, late minutes and unpaid-absence days for one employee, this month. */
  function tallyOf(s: StaffMember) {
    let lateMin = 0;
    let cut = 0;
    const counts: Partial<Record<AttendanceStatus, number>> = {};
    for (const d of days) {
      const rec = recordIndex.get(dayKey(s.id, d));
      if (!rec) continue;
      counts[rec.status] = (counts[rec.status] ?? 0) + 1;
      if (rec.status === 'late') lateMin += rec.lateMinutes ?? 0;
      cut += unpaidCuts.get(dayKey(s.id, d)) ?? 0;
    }
    return { lateMin, cut, counts };
  }

  const tallies = useMemo(
    () => new Map(roster.map((s) => [s.id, tallyOf(s)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roster, recordIndex, unpaidCuts, days],
  );

  const totals = useMemo(() => {
    const acc = { present: 0, late: 0, leave: 0, absent: 0, lateMin: 0, cut: 0 };
    for (const s of roster) {
      const t = tallies.get(s.id);
      if (!t) continue;
      acc.present += (t.counts.present ?? 0) + (t.counts['on-time'] ?? 0) + (t.counts['half-day'] ?? 0);
      acc.late += t.counts.late ?? 0;
      acc.leave += t.counts.leave ?? 0;
      acc.absent += t.counts.absent ?? 0;
      acc.lateMin += t.lateMin;
      acc.cut += t.cut;
    }
    return acc;
  }, [roster, tallies]);

  const pending = leave.filter((l) => l.status === 'pending');
  const approver = staff.find((s) => s.id === me);
  const mayApprove = approver ? canApprove(approver.role) : false;

  const periods = useMemo(() => {
    const seen = new Set<string>([currentPeriod()]);
    for (const a of attendance) seen.add(periodOf(a.date));
    return [...seen].sort().reverse();
  }, [attendance]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Days present" value={String(totals.present)} delta="" positive hint={`${roster.length} on the roster`} />
        <StatCard label="Late arrivals" value={String(totals.late)} delta="" positive={false} hint={`${lateLabel(totals.lateMin)} over the month`} />
        <StatCard label="Days on leave" value={String(totals.leave)} delta="" positive hint={`${pending.length} request(s) awaiting a decision`} />
        <StatCard label="Unpaid absences" value={String(totals.absent)} delta="" positive={false} hint={`${totals.cut.toFixed(1)} day(s) of pay cut`} />
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search employee…"
          className="min-w-[220px] flex-1"
        />
        <div className="w-40">
          <FloatingSelect
            value={period}
            onChange={setPeriod}
            placeholder="Month"
            clearLabel={undefined}
            hideCheck
            hideSelectedHighlight
            options={periods.map((p) => ({ value: p, label: periodLabel(p) }))}
          />
        </div>
        <div className="w-40">
          <FloatingSelect
            value={statusFilter}
            onChange={setStatusFilter}
            placeholder="Any status"
            clearLabel="Any status"
            hideCheck
            hideSelectedHighlight
            options={ATT_STATUS_ORDER.map((s) => ({ value: s, label: ATT_CELL[s].label }))}
          />
        </div>
        <Button variant="outline" size="sm" onClick={() => setRulesOpen(true)}>
          Attendance rules
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-gray-200 bg-white shadow-sm">
        <table className="w-full border-separate border-spacing-0 text-[12px]">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-30 w-[200px] border-b border-r border-gray-200 bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-left font-normal text-white">
                Employee
              </th>
              {days.map((d) => {
                const dt = new Date(d + 'T00:00:00');
                const weekend = dt.getDay() === 0;
                return (
                  <th
                    key={d}
                    title={dt.toDateString()}
                    className={cn(
                      'sticky top-0 z-20 w-[30px] border-b border-gray-200 bg-gradient-to-b from-neutral-900 to-black px-0 py-3 text-center font-normal text-white',
                      weekend && 'bg-gradient-to-b from-neutral-800 to-neutral-950',
                    )}
                  >
                    <span className="block text-[10px] leading-none opacity-60">{WEEKDAY[dt.getDay()]}</span>
                    <span className="block pt-0.5 leading-none">{dt.getDate()}</span>
                  </th>
                );
              })}
              <th className="sticky top-0 right-0 z-30 border-b border-l border-gray-200 bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-right font-normal text-white">
                Late / cut
              </th>
            </tr>
          </thead>
          <tbody>
            {roster.map((s) => {
              const t = tallies.get(s.id);
              return (
                <tr key={s.id} className="group">
                  <td className="sticky left-0 z-10 border-b border-r border-gray-200 bg-white px-3 py-1.5 group-hover:bg-gray-50">
                    <div className="flex flex-col">
                      <span className="font-semibold text-gray-900">{fullName(s)}</span>
                      <span className="text-[10px] uppercase tracking-wide text-gray-500">
                        {ROLE_META[s.role]?.label ?? s.role}
                      </span>
                    </div>
                  </td>
                  {days.map((d) => {
                    const rec = recordIndex.get(dayKey(s.id, d));
                    const isPaidLeave = paid.has(dayKey(s.id, d));
                    const status = rec?.status;
                    return (
                      <td key={d} className="border-b border-gray-100 p-0 text-center">
                        <button
                          type="button"
                          onClick={() => setEditing({ member: s, date: d })}
                          title={`${fullName(s)} · ${d}${status ? ` · ${ATT_CELL[status].label}` : ' · no record'}${rec?.lateMinutes ? ` · ${lateLabel(rec.lateMinutes)} late` : ''}`}
                          className={cn(
                            'mx-auto flex h-[26px] w-[26px] items-center justify-center rounded text-[11px] font-semibold transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-700',
                            status ? cn(ATT_CELL[status].fill, 'text-white') : 'text-gray-300 hover:bg-gray-100',
                            !status && isPaidLeave && 'bg-violet-100 text-violet-700',
                          )}
                        >
                          {status ? ATT_CELL[status].short : isPaidLeave ? 'LV' : '·'}
                        </button>
                      </td>
                    );
                  })}
                  <td className="sticky right-0 z-10 border-b border-l border-gray-200 bg-white px-3 py-1.5 text-right group-hover:bg-gray-50">
                    <span className={cn('tabular-nums', (t?.lateMin ?? 0) > 0 ? 'text-amber-700' : 'text-gray-300')}>
                      {t?.lateMin ? lateLabel(t.lateMin) : '—'}
                    </span>
                    <span className="block text-[10px] tabular-nums text-gray-500">
                      {t?.cut ? `${t.cut.toFixed(1)} day cut` : ''}
                    </span>
                  </td>
                </tr>
              );
            })}
            {roster.length === 0 && (
              <tr>
                <td colSpan={days.length + 2} className="px-3 py-10 text-center text-gray-500">
                  Nobody matches this search. Clear it to see the full roster.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {pending.length > 0 && (
        <div className="shrink-0 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Leave awaiting a decision
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {pending.map((l) => (
              <LeaveRow key={l.id} request={l} staff={staff} mayApprove={mayApprove} />
            ))}
          </ul>
        </div>
      )}

      {editing && (
        <DayEditor
          member={editing.member}
          date={editing.date}
          record={recordIndex.get(dayKey(editing.member.id, editing.date))}
          onClose={() => setEditing(null)}
        />
      )}
      <RulesDialog open={rulesOpen} onClose={() => setRulesOpen(false)} rule={rule} policy={policy} />
    </div>
  );
}

function LeaveRow({
  request,
  staff,
  mayApprove,
}: {
  request: LeaveRequest;
  staff: StaffMember[];
  mayApprove: boolean;
}) {
  const person = staff.find((s) => s.id === request.staffId);
  const decide = (status: 'approved' | 'rejected') =>
    setLeave((prev) => prev.map((l) => (l.id === request.id ? { ...l, status } : l)));

  return (
    <li className="flex flex-wrap items-center gap-2 text-[12px]">
      <span className="font-semibold text-gray-900">{person ? fullName(person) : 'Unknown employee'}</span>
      <span className="text-gray-500">
        {LEAVE_TYPE_META[request.type].label} · {request.from} → {request.to}
      </span>
      <span className="flex-1 truncate text-gray-500">{request.reason}</span>
      <Button size="sm" variant="outline" disabled={!mayApprove} onClick={() => decide('rejected')}>
        Reject
      </Button>
      <Button size="sm" disabled={!mayApprove} onClick={() => decide('approved')}>
        Approve
      </Button>
    </li>
  );
}

function DayEditor({
  member,
  date,
  record,
  onClose,
}: {
  member: StaffMember;
  date: string;
  record?: AttendanceRecord;
  onClose: () => void;
}) {
  const rule = useLatenessRule();
  const [status, setStatus] = useState<AttendanceStatus>(record?.status ?? 'present');
  const [clockIn, setClockIn] = useState(record?.clockIn ?? '');
  const [clockOut, setClockOut] = useState(record?.clockOut ?? '');
  const [note, setNote] = useState(record?.note ?? '');
  const plannedStart = record?.plannedStart ?? member.shiftStart;

  const lateMin = clockIn ? minutesLate(clockIn, plannedStart) : 0;
  const hours = clockIn && clockOut ? shiftHours(clockIn, clockOut) : record?.totalHours ?? 0;

  const save = () => {
    const charged = status === 'late' || status === 'present' || status === 'on-time';
    const next: AttendanceRecord = {
      id: record?.id ?? `att-${member.id}-${date}`,
      staffId: member.id,
      date,
      clockIn: clockIn || null,
      clockOut: clockOut || null,
      totalHours: hours,
      // A clocked-in day is judged by the ladder, not by whatever was clicked:
      // marking "present" while 40 minutes late would hide the charge.
      status: charged && clockIn ? statusForArrival(lateMin, rule) : status,
      lateMinutes: charged ? lateMin : record?.lateMinutes,
      plannedStart,
      plannedEnd: record?.plannedEnd ?? member.shiftEnd,
      note: note || undefined,
      markedBy: record?.markedBy,
      markedAt: Date.now(),
      windowId: record?.windowId,
      history: record?.history,
    };
    setAttendance((prev) =>
      record ? prev.map((a) => (a.id === record.id ? next : a)) : [...prev, next],
    );
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={fullName(member)}
      subtitle={`${periodLabel(periodOf(date))} · ${date}`}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={save}>
            Save day
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Status">
          <div className="flex flex-wrap gap-1.5">
            {ATT_STATUS_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatus(s)}
                aria-pressed={status === s}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors',
                  status === s ? cn(ATT_CELL[s].fill, 'text-white') : 'bg-gray-100 text-gray-700 hover:bg-gray-200',
                )}
              >
                {ATT_CELL[s].label}
              </button>
            ))}
          </div>
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Clock in" hint={`Planned start ${plannedStart}`}>
            <input type="time" value={clockIn} onChange={(e) => setClockIn(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Clock out">
            <input type="time" value={clockOut} onChange={(e) => setClockOut(e.target.value)} className={inputClass} />
          </Field>
        </div>

        <p className="rounded-lg bg-gray-50 px-3 py-2 text-[11px] text-gray-700">
          {clockIn ? (
            <>
              {lateMin > 0
                ? `${lateLabel(lateMin)} late — costs ${dayCutLabel(lateDayCut(lateMin, rule))} of the day.`
                : `On time within the ${rule.graceMin}-minute grace.`}{' '}
              {hours > 0 && `${hours.toFixed(1)} hours worked.`}
            </>
          ) : (
            'No clock-in: the day is marked by status alone and nothing is charged for lateness.'
          )}
        </p>

        <Field label="Note" hint="Shows on the employee's attendance history.">
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} placeholder="Reason, replacement, memo…" />
        </Field>
      </div>
    </Modal>
  );
}

function RulesDialog({
  open,
  onClose,
  rule,
  policy,
}: {
  open: boolean;
  onClose: () => void;
  rule: ReturnType<typeof useLatenessRule>;
  policy: ReturnType<typeof useAttendancePolicy>;
}) {
  const [grace, setGrace] = useState(rule.graceMin);
  const [slabs, setSlabs] = useState(rule.slabs);
  const [quota, setQuota] = useState(policy.leaveQuota);
  const [absence, setAbsence] = useState(policy.absence);

  const save = () => {
    setLatenessRule({ graceMin: grace, slabs: [...slabs].sort((a, b) => a.upToMin - b.upToMin) });
    setAttendancePolicy({ leaveQuota: quota, absence });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title="Attendance rules"
      subtitle="These price the month. Changing them reprices every unpunched figure on the payroll screen."
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={save}>
            Save rules
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Grace (minutes)">
          <input
            type="number"
            min={0}
            value={grace}
            onChange={(e) => setGrace(Math.max(0, Number(e.target.value) || 0))}
            className={inputClass}
          />
        </Field>

        <div>
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Lateness ladder</p>
          <table className="w-full text-[12px]">
            <tbody>
              {slabs.map((slab, i) => (
                <tr key={slab.upToMin}>
                  <td className="py-1 pr-3 text-gray-700">{slabRangeLabel(rule, i)}</td>
                  <td className="w-28 py-1">
                    <input
                      type="number"
                      step={0.25}
                      min={0}
                      max={1}
                      value={slab.dayCut}
                      onChange={(e) =>
                        setSlabs((prev) =>
                          prev.map((s, j) => (j === i ? { ...s, dayCut: Number(e.target.value) || 0 } : s)),
                        )
                      }
                      className={inputClass}
                    />
                  </td>
                  <td className="w-20 py-1 pl-2 text-gray-500">of a day</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div>
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Unpaid absence</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cut per absence (fraction of a day)">
              <input
                type="number"
                step={0.25}
                min={0}
                max={1}
                value={absence.dayCut}
                onChange={(e) => setAbsence({ ...absence, dayCut: Number(e.target.value) || 0 })}
                className={inputClass}
              />
            </Field>
            <Field label="Escalate from absence # (0 = off)">
              <input
                type="number"
                min={0}
                value={absence.escalateFrom}
                onChange={(e) => setAbsence({ ...absence, escalateFrom: Math.max(0, Number(e.target.value) || 0) })}
                className={inputClass}
              />
            </Field>
            <Field label="Escalated cut">
              <input
                type="number"
                step={0.25}
                min={0}
                max={1}
                disabled={absence.escalateFrom <= 0}
                value={absence.escalateCut}
                onChange={(e) => setAbsence({ ...absence, escalateCut: Number(e.target.value) || 0 })}
                className={inputClass}
              />
            </Field>
            <label className="flex items-end gap-2 pb-2 text-[12px] text-gray-700">
              <input
                type="checkbox"
                checked={absence.forgiveFirst}
                onChange={(e) => setAbsence({ ...absence, forgiveFirst: e.target.checked })}
              />
              Forgive the first absence each month
            </label>
          </div>
        </div>

        <div>
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Paid leave days per year
          </p>
          <div className="grid grid-cols-3 gap-3">
            {(['annual', 'sick', 'emergency'] as const).map((t) => (
              <Field key={t} label={LEAVE_TYPE_META[t].label}>
                <input
                  type="number"
                  min={0}
                  value={quota[t]}
                  onChange={(e) => setQuota({ ...quota, [t]: Math.max(0, Number(e.target.value) || 0) })}
                  className={inputClass}
                />
              </Field>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

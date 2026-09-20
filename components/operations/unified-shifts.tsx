'use client';

/*
 * SHIFTS — Unified Shift Windows Management
 * -----------------------------------------
 * Displays the 4 canonical shifts: Morning, Evening, Night, Own Shift.
 * Shows assigned employees automatically according to their configured shifts.
 */

import { useState } from 'react';
import {
  retimeShiftWindow,
  upsertShiftWindow,
  setShiftWindowEnabled,
  useShiftWindows,
} from '@/lib/shift-windows';
import { useStaff } from '@/lib/staff-store';
import { staffShiftIds, fullName, type StaffMember } from '@/components/staff/staff-data';
import { ChevronUp, ChevronDown } from 'lucide-react';

const hhmm = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

const format12h = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const mins = m % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period}`;
};

const hhmmToMin = (s: string): number => {
  const [h, m] = s.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

// Display copy for the 4 canonical shifts: Morning, Evening, Night, Own Shift.
const BLURBS: Record<string, string> = {
  'sw-morning': 'Opening prep & day service',
  'sw-evening': 'Dinner rush & peak service',
  'sw-night': 'Late service & close-down',
  'sw-own': 'Custom schedule & flexible hours',
};

function ShiftTimeStepper({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const [rawH, rawM] = (value || '00:00').split(':');
  const h24 = Number.parseInt(rawH, 10) || 0;
  const minute = Number.parseInt(rawM, 10) || 0;
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;

  const pad = (n: number) => n.toString().padStart(2, '0');

  const emit = (h12: number, m: number, p: 'AM' | 'PM') => {
    const h = p === 'PM' ? (h12 % 12) + 12 : h12 % 12;
    onChange(`${pad(h)}:${pad(m)}`);
  };

  const stepHour = (dir: 1 | -1) => {
    const next = ((hour12 - 1 + dir + 12) % 12) + 1;
    emit(next, minute, period);
  };

  const stepMinute = (dir: 1 | -1) => {
    const next = (minute + dir * 5 + 60) % 60;
    emit(hour12, next, period);
  };

  const togglePeriod = () => {
    emit(hour12, minute, period === 'AM' ? 'PM' : 'AM');
  };

  return (
    <div className="flex h-9 items-center justify-between rounded-lg border border-gray-300 bg-white px-2 shadow-xs transition-colors focus-within:border-gray-900">
      {/* Hours */}
      <div className="flex items-center gap-1">
        <span className="text-xs font-bold tabular-nums text-gray-900">{pad(hour12)}</span>
        <div className="flex flex-col -space-y-1.5">
          <button
            type="button"
            onClick={() => stepHour(1)}
            className="flex h-3 w-3 items-center justify-center rounded text-red-600 transition-colors hover:text-red-700"
            title="Increase hour"
          >
            <ChevronUp className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={() => stepHour(-1)}
            className="flex h-3 w-3 items-center justify-center rounded text-red-600 transition-colors hover:text-red-700"
            title="Decrease hour"
          >
            <ChevronDown className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>

      <span className="text-xs font-bold text-gray-300">:</span>

      {/* Minutes */}
      <div className="flex items-center gap-1">
        <span className="text-xs font-bold tabular-nums text-gray-900">{pad(minute)}</span>
        <div className="flex flex-col -space-y-1.5">
          <button
            type="button"
            onClick={() => stepMinute(1)}
            className="flex h-3 w-3 items-center justify-center rounded text-red-600 transition-colors hover:text-red-700"
            title="Increase minute"
          >
            <ChevronUp className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={() => stepMinute(-1)}
            className="flex h-3 w-3 items-center justify-center rounded text-red-600 transition-colors hover:text-red-700"
            title="Decrease minute"
          >
            <ChevronDown className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>

      {/* AM/PM */}
      <div className="flex items-center gap-1">
        <span className="text-xs font-bold text-gray-900">{period}</span>
        <div className="flex flex-col -space-y-1.5">
          <button
            type="button"
            onClick={togglePeriod}
            className="flex h-3 w-3 items-center justify-center rounded text-red-600 transition-colors hover:text-red-700"
            title="Toggle AM/PM"
          >
            <ChevronUp className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={togglePeriod}
            className="flex h-3 w-3 items-center justify-center rounded text-red-600 transition-colors hover:text-red-700"
            title="Toggle AM/PM"
          >
            <ChevronDown className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function UnifiedShifts() {
  const staff = useStaff();
  const windows = useShiftWindows();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ name: string; start: string; end: string }>({
    name: '',
    start: '08:00',
    end: '16:00',
  });

  const startEdit = (w: { id: string; name: string; startMin: number; endMin: number }) => {
    setDraft({ name: w.name, start: hhmm(w.startMin), end: hhmm(w.endMin) });
    setEditingId(w.id);
  };

  const saveEdit = (id: string) => {
    const w = windows.find((x) => x.id === id);
    if (w) {
      const name = draft.name.trim() || w.name;
      if (name !== w.name) upsertShiftWindow({ ...w, name });
      const startMin = hhmmToMin(draft.start);
      const endMin = hhmmToMin(draft.end);
      if (startMin !== w.startMin || endMin !== w.endMin) retimeShiftWindow(id, startMin, endMin);
    }
    setEditingId(null);
  };

  const toggleEnabled = (id: string, currentlyEnabled: boolean) => {
    setShiftWindowEnabled(id, !currentlyEnabled);
  };

  const inputCls =
    'h-9 w-full rounded-lg border border-gray-300 bg-white px-2.5 text-sm tabular-nums text-gray-900 outline-none transition-colors focus:border-gray-900';

  // Who is on a window — automatically read from staff records
  const assignedTo = (windowId: string) =>
    staff.filter((s: StaffMember) => staffShiftIds(s).includes(windowId));

  return (
    <div className="flex h-full flex-col">
      {/* One card per shift window: Morning, Evening, Night, Own Shift. */}
      <div className="grid flex-1 auto-rows-fr grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {windows.map((f) => {
          const assigned = assignedTo(f.id);
          const isEditing = editingId === f.id;
          const isEnabled = f.enabled !== false;
          const { name, startMin, endMin } = f;

          return (
            <div
              key={f.id}
              className={`flex flex-col overflow-hidden rounded-t-lg rounded-b-2xl border border-gray-200 bg-white shadow-sm transition-all duration-150 hover:shadow-md ${
                !isEnabled ? 'opacity-50 grayscale' : ''
              }`}
            >
              {/* Header — black bar, white text, action buttons */}
              <div className="rounded-t-lg border-b border-gray-200 bg-black px-4 py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{name}</p>
                    <p className="mt-0.5 text-[11px] leading-4 text-gray-300">
                      {BLURBS[f.id] ?? 'Scheduled shift window'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          onClick={() => saveEdit(f.id)}
                          className="rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-black hover:bg-gray-100"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-lg border border-gray-500 bg-transparent px-2.5 py-1.5 text-xs font-semibold text-gray-300 hover:bg-white/10"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => startEdit(f)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-white transition-colors hover:bg-white/10"
                          title="Edit shift"
                          aria-label="Edit shift"
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="currentColor"
                            className="h-[17px] w-[17px]"
                          >
                            <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          onClick={() => toggleEnabled(f.id, isEnabled)}
                          title={isEnabled ? 'Shift active — click to turn off' : 'Shift off — click to turn on'}
                          className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none ${
                            isEnabled ? 'bg-white' : 'bg-neutral-700'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-3 w-3 transform rounded-full shadow-sm transition duration-200 ease-in-out ${
                              isEnabled ? 'translate-x-3.5 bg-black' : 'translate-x-0.5 bg-neutral-400'
                            }`}
                          />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isEditing && (
                  <div className="mt-3 grid grid-cols-1 gap-2">
                    <input
                      className={inputCls}
                      value={draft.name}
                      onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                      placeholder="Shift name"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <ShiftTimeStepper
                        value={draft.start}
                        onChange={(val) => setDraft((d) => ({ ...d, start: val }))}
                      />
                      <ShiftTimeStepper
                        value={draft.end}
                        onChange={(val) => setDraft((d) => ({ ...d, end: val }))}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Time window — start time left, off time right, dashed red line, centered hours badge */}
              <div className="border-b border-gray-100 px-4 py-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-bold tabular-nums text-gray-900 whitespace-nowrap">
                    {format12h(startMin)}
                  </span>
                  <div className="mx-2.5 flex-1 border-b-2 border-dashed border-red-500" />
                  <div className="flex items-center gap-1">
                    <span className="text-[13px] font-bold tabular-nums text-gray-900 whitespace-nowrap">
                      {format12h(endMin)}
                    </span>
                  </div>
                </div>

                {(() => {
                  const totalMin = (((endMin - startMin) % 1440) + 1440) % 1440;
                  const hoursVal = totalMin % 60 === 0 ? totalMin / 60 : Number((totalMin / 60).toFixed(1));
                  return (
                    <div className="mt-2.5 flex justify-center">
                      <span className="inline-flex items-center rounded-sm bg-red-600 px-2.5 py-0.5 text-[11px] font-normal text-white shadow-xs">
                        {hoursVal} {hoursVal === 1 ? 'Hour' : 'Hours'}
                      </span>
                    </div>
                  );
                })()}
              </div>

              {/* Employees assigned — automatically shown according to shift */}
              <div className="flex min-h-[140px] flex-1 flex-col">
                <div className="flex items-center justify-between bg-black px-4 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-white">Employees</p>
                  <p className="text-[10px] font-bold text-red-500">
                    {String(assigned.length).padStart(2, '0')}
                  </p>
                </div>

                <div className="flex-1 overflow-y-auto rounded-sm bg-white px-4 py-3 scrollbar-hide">
                  {assigned.length === 0 ? (
                    <p className="text-[11px] text-gray-400">No employees assigned.</p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {assigned.map((m) => (
                        <div
                          key={m.id}
                          className="flex h-9 w-full shrink-0 items-center justify-between rounded-sm bg-gray-100 px-3 text-sm font-medium text-gray-800"
                        >
                          <span className="truncate">
                            {fullName(m)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

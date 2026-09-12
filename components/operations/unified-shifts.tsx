'use client';

import { useEffect, useMemo, useState } from 'react';
import { Pencil, Trash2, Plus } from 'lucide-react';
import { useStaff } from '@/lib/staff-store';
import {
  useShiftWindows,
  setShiftWindows,
  retimeShiftWindow,
  upsertShiftWindow,
  removeShiftWindow,
  windowLabel,
  windowHours,
  minToHhmm,
  hhmmToMin,
  type ShiftWindow,
} from '@/lib/shift-windows';
import type { StaffMember } from '@/components/staff/staff-data';

const COLOR_TAGS: Record<string, { bg: string; text: string; dot: string }> = {
  sky: { bg: 'bg-sky-50', text: 'text-sky-700', dot: 'bg-sky-400' },
  emerald: { bg: 'bg-emerald-50', text: 'text-emerald-700', dot: 'bg-emerald-400' },
  amber: { bg: 'bg-amber-50', text: 'text-amber-700', dot: 'bg-amber-400' },
  violet: { bg: 'bg-violet-50', text: 'text-violet-700', dot: 'bg-violet-400' },
  slate: { bg: 'bg-slate-50', text: 'text-slate-700', dot: 'bg-slate-400' },
};

function colorOf(tag: string) {
  return COLOR_TAGS[tag] ?? COLOR_TAGS.slate;
}

function fullName(s: { firstName: string; lastName: string }) {
  return `${s.firstName} ${s.lastName}`.trim();
}

function staffInShift(s: { shiftIds?: string[]; shiftId?: string }, windowId: string) {
  return (s.shiftIds ?? []).includes(windowId) || s.shiftId === windowId;
}

export default function UnifiedShifts() {
  const windows = useShiftWindows();
  const staff = useStaff();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editStart, setEditStart] = useState('08:00');
  const [editEnd, setEditEnd] = useState('16:00');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const startEdit = (w: ShiftWindow) => {
    setEditingId(w.id);
    setEditName(w.name);
    setEditStart(minToHhmm(w.startMin));
    setEditEnd(minToHhmm(w.endMin));
  };

  const saveEdit = () => {
    if (!editingId) return;
    const startMin = hhmmToMin(editStart);
    const endMin = hhmmToMin(editEnd);
    setShiftWindows((prev) =>
      prev.map((w) => (w.id === editingId ? { ...w, name: editName.trim() || w.name, startMin, endMin } : w)),
    );
    setEditingId(null);
  };

  // Listen for the header "Add Shift" button. The admin-panel header dispatches
  // `pos:add-shift`; the Shifts tab adds a new shift window here.
  useEffect(() => {
    const handler = () => addWindow();
    window.addEventListener('pos:add-shift', handler);
    return () => window.removeEventListener('pos:add-shift', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addWindow = () => {
    const id = `sw-${Date.now()}`;
    upsertShiftWindow({
      id,
      kind: 'custom',
      name: 'New shift',
      startMin: 9 * 60,
      endMin: 17 * 60,
      colorTag: 'slate',
      cashBearing: false,
      managerMode: 'global',
    });
  };

  // Build the employee × shift grid: rows = employees, columns = shift windows.
  const employeesByShift = useMemo(() => {
    const map: Record<string, StaffMember[]> = {};
    for (const w of windows) map[w.id] = [];
    for (const s of staff) {
      for (const w of windows) {
        if (staffInShift(s, w.id)) map[w.id].push(s);
      }
    }
    return map;
  }, [windows, staff]);

  return (
    <div className="flex flex-col gap-5">
      {/* Shift window editor cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {windows.map((w) => {
          const assigned = employeesByShift[w.id] ?? [];
          const isEditing = editingId === w.id;
          return (
            <div
              key={w.id}
              className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm"
            >
              {/* Header row with name + actions */}
              <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
                {isEditing ? (
                  <input
                    className="h-8 flex-1 rounded-lg border border-gray-200 bg-white px-2 text-sm font-semibold"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="Shift name"
                  />
                ) : (
                  <div className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${colorOf(w.colorTag).dot}`} />
                    <h3 className="text-sm font-bold text-gray-900">{w.name}</h3>
                  </div>
                )}
                {isEditing ? (
                  <div className="ml-2 flex gap-1">
                    <button
                      type="button"
                      onClick={saveEdit}
                      className="rounded-lg bg-black px-2.5 py-1 text-xs font-semibold text-white"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-xs font-semibold text-gray-700"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => startEdit(w)}
                      aria-label={`Edit ${w.name}`}
                      title="Edit name"
                      className="rounded-md p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    {confirmDelete === w.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => { removeShiftWindow(w.id); setConfirmDelete(null); }}
                          className="rounded-md bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                        >
                          Delete?
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(null)}
                          className="rounded-md border border-gray-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-gray-700"
                        >
                          No
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(w.id)}
                        aria-label={`Delete ${w.name}`}
                        title="Delete shift"
                        className="rounded-md p-1.5 text-red-500 transition-colors hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Time inputs — the core wiring: edit here, propagates everywhere */}
              <div className="grid grid-cols-2 gap-2 border-b border-gray-100 bg-gray-50/60 px-4 py-2.5">
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-500">Start</label>
                  <input
                    type="time"
                    className="mt-0.5 h-9 w-full rounded-lg border border-gray-200 bg-white px-2 text-sm tabular-nums outline-none transition-colors focus:border-gray-400"
                    value={isEditing ? editStart : minToHhmm(w.startMin)}
                    onChange={(e) => {
                      if (!isEditing) {
                        retimeShiftWindow(w.id, hhmmToMin(e.target.value), w.endMin);
                      } else {
                        setEditStart(e.target.value);
                      }
                    }}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-500">End</label>
                  <input
                    type="time"
                    className="mt-0.5 h-9 w-full rounded-lg border border-gray-200 bg-white px-2 text-sm tabular-nums outline-none transition-colors focus:border-gray-400"
                    value={isEditing ? editEnd : minToHhmm(w.endMin)}
                    onChange={(e) => {
                      if (!isEditing) {
                        retimeShiftWindow(w.id, w.startMin, hhmmToMin(e.target.value));
                      } else {
                        setEditEnd(e.target.value);
                      }
                    }}
                  />
                </div>
              </div>

              {/* Hours label */}
              <div className="border-b border-gray-100 px-4 py-1.5 text-[11px] text-gray-500">
                {windowHours(w)}h planned &middot; {windowLabel(w)}
              </div>

              {/* Employees assigned to this shift */}
              <div className="px-4 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">
                  Employees ({assigned.length})
                </p>
                {assigned.length === 0 ? (
                  <p className="mt-1 text-[11px] text-gray-400">No employees assigned.</p>
                ) : (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {assigned.map((m) => (
                      <span
                        key={m.id}
                        className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700"
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            m.status === 'active'
                              ? 'bg-emerald-500'
                              : m.status === 'on-leave'
                              ? 'bg-amber-500'
                              : 'bg-gray-300'
                          }`}
                        />
                        {fullName(m)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

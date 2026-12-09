'use client';

import React, { useState } from 'react';
import { sileo } from 'sileo';
import { CalendarDays, Check, ChevronDown, ChevronUp } from 'lucide-react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { FloatingSelect } from '@/components/cashier/floating-select';
import {
  addReservation,
  deleteReservation,
  findTableConflict,
  holdIsLive,
  isHoldClosed,
  seatAndHandOff,
  setReservationStatus,
  tablesBookedInWindow,
  todayKey,
  updateReservation,
  useReservations,
  validateReservation,
  type Reservation,
} from '@/lib/reservation-store';

export function isoToDate(iso: string): Date | undefined {
  if (!iso) return undefined;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d);
}

/** Format a local Date back to a yyyy-mm-dd string. */
export function dateToISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calendar-backed date field exchanging plain yyyy-mm-dd strings — the same widget
 * the Stock Levels restock dialog uses for its expiry date, copied here rather
 * than imported across screens, as this repo does for DateField.
 */
export function DateField({
  value,
  onChange,
  placeholder = 'Pick a date',
}: {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = isoToDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-[12px] transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-black/10 ${selected ? 'text-gray-900' : 'text-gray-400'}`}
        >
          <span className="tabular-nums">
            {selected ? selected.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : placeholder}
          </span>
          <CalendarDays className="h-4 w-4 shrink-0 text-gray-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="z-[120] w-auto overflow-hidden rounded-3xl border-black bg-black p-0 shadow-2xl" align="end" side="bottom">
        <Calendar
          mode="single"
          className="rounded-3xl border !border-black !bg-black p-4 pr-[calc(1rem+10px)] pl-[calc(1rem+10px)] text-white [--cell-size:--spacing(7)] [&_.rdp-caption_label]:font-normal [&_.rdp-caption_label]:text-white [&_.rdp-day_button]:text-white [&_.rdp-day_button:hover]:!bg-white/10 [&_.rdp-weekday]:text-white/40 [&_thead]:hidden [&_.rdp-weekdays]:!hidden [&_.rdp-month]:gap-2 [&_.rdp-month_grid]:-mt-2 [&_button]:text-white [&_[data-selected-single=true]]:!bg-white [&_[data-selected-single=true]]:!text-black [&_[data-today=true]]:!bg-white/10 [&_[data-today=true]]:!text-white"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => {
            onChange(date ? dateToISO(date) : '');
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/**
 * Hour : Minute with up/down steppers + an AM/PM pill — the same widget the Staff
 * module uses for shift and clock times, copied here rather than imported across
 * screens. Reads and writes a 24-hour "HH:MM", which is what the reservation
 * store keeps, so the overlap rule is untouched. A native <input type="time">
 * only paints its carets on the focused segment, which is why this exists.
 */
export function TimePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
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

  const Stepper = ({
    label,
    display,
    onUp,
    onDown,
  }: {
    label: string;
    display: string;
    onUp: () => void;
    onDown: () => void;
  }) => (
    <div className="flex flex-1 items-center justify-center gap-0.5">
      <span className="text-sm font-semibold tabular-nums leading-none text-black" aria-label={label}>
        {display}
      </span>
      <div className="flex flex-col -space-y-1">
        <button
          type="button"
          aria-label={`Increase ${label}`}
          onClick={onUp}
          className="flex h-3 w-4 items-center justify-center rounded-[3px] text-gray-400 transition-colors hover:bg-gray-100 hover:text-black"
        >
          <ChevronUp className="h-3 w-3" />
        </button>
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          onClick={onDown}
          className="flex h-3 w-4 items-center justify-center rounded-[3px] text-gray-400 transition-colors hover:bg-gray-100 hover:text-black"
        >
          <ChevronDown className="h-3 w-3" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-[38px] items-center gap-1 rounded-sm border border-gray-300 bg-white px-2 shadow-sm transition-colors focus-within:border-black/40">
      <Stepper label="hour" display={pad(hour12)} onUp={() => stepHour(1)} onDown={() => stepHour(-1)} />
      <span className="text-sm font-bold text-gray-300">:</span>
      <Stepper label="minute" display={pad(minute)} onUp={() => stepMinute(1)} onDown={() => stepMinute(-1)} />
      <div className="ml-0.5 flex shrink-0 overflow-hidden rounded-[5px] bg-gray-100 p-0.5">
        {(['AM', 'PM'] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => emit(hour12, minute, p)}
            className={`rounded-sm px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
              period === p ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black'
            }`}
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * One row shape for both table pickers — Dine In's and the booking form's — so a
 * held or reserved table reads the same way in either. A blocked table stays on
 * the list and simply cannot be picked: `blocked` maps it to the booking that
 * owns it, Dine In passing the holds that cover RIGHT NOW and the booking form
 * the ones covering the window being typed, which is what still leaves a second
 * window on the same table bookable.
 */
export function tablePickerOptions(
  tables: { name: string; seats: number; area: string }[],
  held: (name: string) => boolean,
  holdsToday: Map<string, Reservation[]>,
  blocked?: Map<string, Reservation>,
) {
  return tables.map((table) => {
    const isOccupied = held(table.name);
    const holds = holdsToday.get(table.name);
    const blocker = blocked?.get(table.name);
    const shown = blocker ?? holds?.find((r) => holdIsLive(r)) ?? holds?.find((r) => r.status === 'Booked');
    return {
      value: table.name,
      label: table.name,
      meta: `${table.area} · ${table.seats} seats`,
      disabled: isOccupied || !!blocker,
      tag: isOccupied ? 'On Hold' : shown ? `Reserved ${shown.startTime}` : undefined,
    };
  });
}

/** What the Table Number field says about a booking that holds that table now. */
export function tableHoldNote(r: Reservation | undefined): string {
  return r ? `Reserved ${r.startTime}–${r.endTime} · ${r.guestName}` : '';
}

/**
 * Table booking, opened by the fourth cell of the order-type row. It writes only
 * to `pos:reservations` — never to the order — so a booking cannot reach the
 * kitchen, start an over-time clock or print a receipt. Renders inline in the
 * till's detail area, wearing the same label + input styling as its neighbours.
 */
export const ReservationPanel = React.memo(function ReservationPanel({
  tables,
  held,
  holdsToday,
  onClose,
}: {
  tables: { name: string; seats: number; area: string }[];
  held: (name: string) => boolean;
  holdsToday: Map<string, Reservation[]>;
  onClose: () => void;
}) {
  const blank = () => ({
    guestName: '',
    phone: '',
    date: todayKey(),
    startTime: '19:00',
    endTime: '21:00',
    partySize: '2',
    tableNumber: tables[0]?.name ?? '',
    note: '',
  });
  const [form, setForm] = useState(blank);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [bookingTab, setBookingTab] = useState<'pending' | 'completed'>('pending');
  const [error, setError] = useState('');
  const set = (key: keyof ReturnType<typeof blank>, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const bookings = useReservations();
  const todays = bookings.filter((r) => r.date === todayKey());
  const pending = todays.filter((r) => !isHoldClosed(r));
  const finished = todays.filter((r) => isHoldClosed(r));
  const shown = bookingTab === 'pending' ? pending : finished;
  const others = bookings.filter((r) => r.id !== editingId);
  const problem = validateReservation(form, others);
  const ready = problem === null;
  const clashReason = form.guestName.trim() && findTableConflict(form, others) ? problem : null;
  const blocked = tablesBookedInWindow(bookings, form, editingId);

  const startEdit = (r: Reservation) => {
    setEditingId(r.id);
    setError('');
    setForm({
      guestName: r.guestName,
      phone: r.phone,
      date: r.date,
      startTime: r.startTime,
      endTime: r.endTime,
      partySize: String(r.partySize),
      tableNumber: r.tableNumber,
      note: r.note,
    });
  };

  const save = () => {
    const isNew = editingId === null;
    const result = isNew ? addReservation(form) : updateReservation(editingId, form);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const r = result.reservation;
    sileo.success({
      title: isNew ? 'Reservation booked' : 'Booking updated',
      description: `${r.guestName} · ${r.date} ${r.startTime}-${r.endTime} · ${r.partySize} guests${r.tableNumber ? ` · ${r.tableNumber}` : ''}`,
    });
    if (isNew) {
      onClose();
      return;
    }
    setEditingId(null);
    setForm(blank());
  };

  const label = 'block font-semibold text-gray-600 mb-1.5 uppercase text-[10px]';
  const fieldBase =
    'w-full px-3 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20 bg-white text-black text-sm font-semibold transition-colors';
  const field = `${fieldBase} h-10`;

  const bookingRow = (r: Reservation) => (
    <div key={r.id} className="rounded-lg border border-gray-200 px-2.5 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[13px] font-semibold text-gray-900">{r.guestName}</span>
        {isHoldClosed(r) ? (
          <span className={`shrink-0 text-[11px] ${r.status === 'Completed' ? 'text-green-600' : 'text-gray-500'}`}>
            {r.status}
          </span>
        ) : (
          <div className="flex shrink-0 gap-1">
            {r.status === 'Booked' && (
              <button
                onClick={() => seatAndHandOff(r.id)}
                title="Open"
                aria-label={`Open ${r.guestName}`}
                className="rounded-md bg-white px-1 py-1 text-gray-900 transition-colors hover:bg-gray-50"
              >
                <img src="/icons/dine-in.png" alt="" aria-hidden="true" className="h-[15px] w-[15px] mix-blend-multiply" />
              </button>
            )}
            <button
              onClick={() => setReservationStatus(r.id, 'Completed')}
              title="Complete"
              aria-label={`Complete ${r.guestName}`}
              className="rounded-md bg-white px-1 py-1 text-green-600 transition-colors hover:bg-blue-50"
            >
              <Check className="h-[15px] w-[15px]" aria-hidden="true" />
            </button>
            <button
              onClick={() => startEdit(r)}
              title="Edit"
              aria-label={`Edit ${r.guestName}`}
              className="rounded-md bg-white px-1 py-1 text-gray-700 transition-colors hover:bg-gray-50"
            >
              <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
            </button>
            <button
              onClick={() => deleteReservation(r.id)}
              title="Delete"
              aria-label={`Delete ${r.guestName}`}
              className="rounded-md bg-white px-1 py-1 text-red-600 transition-colors hover:bg-red-50"
            >
              <img
                src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png"
                alt=""
                aria-hidden="true"
                className="h-[15px] w-[15px]"
              />
            </button>
          </div>
        )}
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <p className="min-w-0 truncate text-[11px] text-gray-500">
          {[`${r.partySize} guests`, r.tableNumber || 'No table', ...(isHoldClosed(r) ? [] : [r.status])].join(' · ')}
        </p>
        <span className="shrink-0 text-[11px] tabular-nums text-gray-500">
          {r.startTime}–{r.endTime}
        </span>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 pt-3 -mt-1">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex shrink-0 flex-col gap-2.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>Guest name</label>
              <input
                className={field}
                value={form.guestName}
                onChange={(e) => set('guestName', e.target.value)}
                placeholder="Name on the booking"
              />
            </div>
            <div>
              <label className={label}>Phone</label>
              <input
                className={field}
                value={form.phone}
                onChange={(e) => set('phone', e.target.value)}
                placeholder="Optional"
              />
            </div>
          </div>
          <div>
            <label className={label}>Table Number</label>
            <FloatingSelect
              value={form.tableNumber}
              placeholder="Choose table"
              clearLabel="Not held to a table"
              hideCheck
              hideChevron
              weightless
              emptyMessage="No tables configured. Add tables in Admin → Tables."
              options={tablePickerOptions(tables, held, holdsToday, blocked)}
              onChange={(val) => set('tableNumber', val)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>Party size</label>
              <input
                className={field}
                type="number"
                min={1}
                value={form.partySize}
                onChange={(e) => set('partySize', e.target.value)}
              />
            </div>
            <div>
              <label className={label}>Date</label>
              <DateField value={form.date} onChange={(v) => set('date', v)} placeholder="Pick a date" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>Start time</label>
              <TimePicker value={form.startTime} onChange={(v) => set('startTime', v)} />
            </div>
            <div>
              <label className={label}>End time</label>
              <TimePicker value={form.endTime} onChange={(v) => set('endTime', v)} />
            </div>
          </div>
          {clashReason && <p className="text-[12px] font-semibold text-red-600">{clashReason}</p>}
          {error && <p className="text-[12px] font-semibold text-red-600">{error}</p>}
        </div>

        <div className="mt-4 flex flex-1 flex-col gap-2">
          <span className="block font-semibold text-black mb-1.5 uppercase text-[10px] text-center">
            Today&apos;s Bookings
          </span>
          {todays.length === 0 ? (
            <p className="text-[12px] text-gray-400">Nothing booked for today yet.</p>
          ) : (
            <>
              <div className="flex gap-1.5">
                {(
                  [
                    ['pending', 'Pending', pending],
                    ['completed', 'Completed', finished],
                  ] as const
                ).map(([id, text, list]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={bookingTab === id}
                    onClick={() => setBookingTab(id)}
                    className={`flex-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                      bookingTab === id
                        ? 'bg-black text-white'
                        : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {text} · {list.length}
                  </button>
                ))}
              </div>
              {shown.length === 0 ? (
                <div className="flex flex-1 items-center justify-center">
                  <p className="text-[12px] text-gray-400">
                    {bookingTab === 'pending' ? 'Nothing pending right now.' : 'Nothing completed yet.'}
                  </p>
                </div>
              ) : (
                shown.map(bookingRow)
              )}
            </>
          )}
        </div>
      </div>

      <div className="mt-auto -mx-3 border-t border-gray-200" style={{ borderTopWidth: '0.5px' }}>
        <div className="flex gap-2 px-1.5 pb-1.5 pt-3">
          <button
            onClick={save}
            disabled={!ready}
            className={`flex-1 rounded-lg py-2 font-semibold transition-colors ${
              ready
                ? 'bg-black text-white hover:bg-gray-900'
                : 'bg-gray-400 text-gray-600 dark:bg-neutral-800 dark:text-neutral-500 cursor-not-allowed'
            }`}
            style={{ fontSize: '13px' }}
          >
            {editingId === null ? 'Book table' : 'Update booking'}
          </button>
        </div>
      </div>
    </div>
  );
});

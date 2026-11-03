'use client';

// Reservations — the admin side of the till's fourth cell. Reads the same
// `pos:reservations` list the booking form writes, so nothing here re-derives a
// booking. A reservation is not a ticket: it is deliberately absent from Live
// Orders, the kitchen board and every sales report.

import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { isDayOnOrAfterListStart, type RangeId } from '@/lib/dashboard-filters';
import { registerExportProvider } from '@/lib/csv-export';
import { CalendarClock, Check, Clock, Search, Users, X } from 'lucide-react';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { StatCard } from '@/components/reports/report-ui';
import { FloatingSelect } from '@/components/cashier/floating-select';
import {
  isHoldClosed,
  seatAndHandOff,
  setReservationStatus,
  todayKey,
  useReservations,
  type ReservationStatus,
} from '@/lib/reservation-store';

/** The reservation artwork is a bitmap, so it paints its own ink and cannot take a text colour. */
function ReservationGlyph({ className }: { className?: string }) {
  return <img src="/icons/reservation.png" alt="" aria-hidden="true" className={`object-contain ${className ?? ''}`} />;
}

/** Glyph and ink per status — the column reads as icon + word, with no plate. */
const STATUS_GLYPH: Record<ReservationStatus, { Icon: ComponentType<{ className?: string }>; ink: string }> = {
  Booked: { Icon: Clock, ink: 'text-gray-700' },
  Seated: { Icon: ReservationGlyph, ink: 'text-emerald-700' },
  Completed: { Icon: Check, ink: 'text-green-600' },
  Cancelled: { Icon: X, ink: 'text-red-700' },
};

/** `2026-11-03` → `Tue 3 Nov`; an unparseable value shows as it was stored. */
function dayLabel(date: string) {
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

export default function ReservationsTab({ range }: { range?: RangeId }) {
  const reservations = useReservations();
  const today = todayKey();

  // The header's day window bounds only how far back this list looks. A booking
  // dated ahead of today always survives, because an upcoming table is the whole
  // point of the screen and a backward-looking window must not hide it.
  const visible = useMemo(
    () => reservations.filter((r) => isDayOnOrAfterListStart(r.date, range)),
    [reservations, range],
  );

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReservationStatus>('all');

  // The banner's Export writes the rows actually on screen — Period window, Status
  // dropdown and search all included, per the button's own "rows on screen" title.
  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return visible.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return [r.guestName, r.phone, r.tableNumber, r.note, r.createdBy].some((v) => v?.toLowerCase().includes(q));
    });
  }, [visible, query, statusFilter]);

  useEffect(
    () =>
      registerExportProvider('reservations', () => ({
        filename: 'reservations',
        headers: ['Guest', 'Phone', 'Date', 'From', 'To', 'Party', 'Table', 'Status', 'Note', 'Booked by'],
        rows: listed.map((r) => [
          r.guestName,
          r.phone || '',
          r.date,
          r.startTime,
          r.endTime,
          r.partySize,
          r.tableNumber || '',
          r.status,
          r.note || '',
          r.createdBy,
        ]),
      })),
    [listed],
  );

  const counts = useMemo(() => ({
    open: visible.filter((r) => r.status === 'Booked').length,
    seated: visible.filter((r) => r.status === 'Seated').length,
    completed: visible.filter((r) => r.status === 'Completed').length,
    cancelled: visible.filter((r) => r.status === 'Cancelled').length,
  }), [visible]);

  return (
    <div className="flex h-full flex-col gap-5" style={{ fontFamily: 'Rubik, sans-serif' }}>
      {/* Summary cards — same StatCard strip as the Customers tab */}
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-5">
        <StatCard label="Total Bookings" value={String(visible.length)} delta="" positive hint="In the selected period" icon={CalendarClock} />
        <StatCard label="Booked" value={String(counts.open)} delta="" positive hint="Awaiting their table" icon={Clock} />
        <StatCard label="Seated" value={String(counts.seated)} delta="" positive hint="Holding a table now" icon={Users} />
        <StatCard label="Completed" value={String(counts.completed)} delta="" positive hint="Closed out" icon={Check} />
        <StatCard label="Cancelled" value={String(counts.cancelled)} delta="" positive={counts.cancelled === 0} hint="Called off" icon={X} />
      </div>

      {/* Toolbar — the house card: flexing search on the left, Status on the right */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search guest, phone, table, note or booked by..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        <span className="inline-flex w-36 shrink-0">
          <FloatingSelect
            value={statusFilter}
            placeholder="All Statuses"
            ariaLabel="Filter by status"
            liveOrdersTrigger
            options={[
              { value: 'all', label: 'All Statuses' },
              { value: 'Booked', label: 'Booked' },
              { value: 'Seated', label: 'Seated' },
              { value: 'Completed', label: 'Completed' },
              { value: 'Cancelled', label: 'Cancelled' },
            ]}
            onChange={(v) => setStatusFilter(v as 'all' | ReservationStatus)}
          />
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table className={`w-full min-w-[860px] border-collapse text-[12px]${listed.length === 0 ? ' h-full' : ''}`}>
              <thead className="sticky top-0 z-20">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                  <th className="sticky left-0 z-20 w-[200px] whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-8 py-3 text-center text-[12px] font-normal">Guest</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Phone</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Date</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Time</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Party</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Table</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Status</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Note</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Booked by</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {listed.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-3 py-0 align-middle">
                      <LiveEmptyState
                        filtered={reservations.length > 0}
                        title="No bookings yet"
                        body="Tap the table icon at the far right of the till's order-type row to hold one."
                        filteredTitle="No bookings in this period"
                        filteredBody="Change the Period filter above to see older ones."
                        glyph={<img src="/icons/reservation.png" alt="" aria-hidden="true" className="w-[24.57px] h-[24.57px]" />}
                      />
                    </td>
                  </tr>
                )}
                {listed.map((r) => {
                  const past = r.date < today && r.status === 'Booked';
                  const isOpenHold = !isHoldClosed(r);
                  const { Icon: StatusIcon, ink } = STATUS_GLYPH[r.status];
                  return (
                    <tr key={r.id} className={`group text-center transition-colors hover:bg-gray-50 ${past ? 'text-gray-400' : 'text-gray-700'}`}>
                      <td className="sticky left-0 z-10 bg-inherit pl-16 pr-10 py-1.5 text-left align-middle">
                        <div className="w-[70%]">
                          <p className="truncate text-[12px] font-normal text-gray-900">{r.guestName}</p>
                        </div>
                      </td>
                      <td className="px-3 py-3 tabular-nums">{r.phone || '—'}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{dayLabel(r.date)}</td>
                      <td className="px-3 py-3 tabular-nums whitespace-nowrap">{r.startTime} – {r.endTime}</td>
                      <td className="px-3 py-3 tabular-nums">{r.partySize}</td>
                      <td className="px-3 py-3">{r.tableNumber || '—'}</td>
                      <td className="px-3 py-3">
                        <span className="inline-flex w-12 items-center justify-center" title={r.status}>
                          <StatusIcon className={`h-[15px] w-[15px] ${ink}`} aria-hidden="true" />
                        </span>
                      </td>
                      <td className="max-w-[360px] truncate px-3 py-3">{r.note || '—'}</td>
                      <td className="px-3 py-3">{r.createdBy}</td>
                      <td className="px-3 py-3">
                        <span className="flex items-center justify-center gap-1">
                          {r.status === 'Booked' && (
                            <button
                              onClick={() => seatAndHandOff(r.id)}
                              title="Seat"
                              aria-label={`Seat ${r.guestName}`}
                              className="rounded-md bg-white px-1 py-1 text-gray-900 transition-colors hover:bg-gray-50"
                            >
                              <img src="/icons/dine-in.png" alt="" aria-hidden="true" className="h-[15px] w-[15px] mix-blend-multiply" />
                            </button>
                          )}
                          {isOpenHold && (
                            <button
                              onClick={() => setReservationStatus(r.id, 'Completed')}
                              title="Complete"
                              aria-label={`Complete ${r.guestName}`}
                              className="rounded-md bg-white px-1 py-1 text-green-600 transition-colors hover:bg-blue-50"
                            >
                              <Check className="h-[15px] w-[15px]" aria-hidden="true" />
                            </button>
                          )}
                          {isOpenHold && (
                            <button
                              onClick={() => setReservationStatus(r.id, 'Cancelled')}
                              title="Cancel"
                              aria-label={`Cancel ${r.guestName}`}
                              className="rounded-md bg-white px-1 py-1 text-red-600 transition-colors hover:bg-red-50"
                            >
                              <X className="h-[15px] w-[15px]" aria-hidden="true" />
                            </button>
                          )}
                          {!isOpenHold && <span className="text-[11px] text-gray-400">—</span>}
                        </span>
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

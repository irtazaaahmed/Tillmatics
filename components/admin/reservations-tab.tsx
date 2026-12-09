'use client';

// Front of House ▸ Bookings — ERP Reservations Register, Conflict-Free Table Booking, Seat-to-POS Hand-Off & WhatsApp Confirmations.

import { useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  Search,
  Send,
  SlidersHorizontal,
  Users,
  XCircle,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DateField } from '@/components/ui/date-field';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  Textarea,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  addMinutes,
  addReservation,
  deleteReservation,
  seatAndHandOff,
  setReservationStatus,
  tablesBookedInWindow,
  todayKey,
  updateReservation,
  useReservations,
  type Reservation,
  type ReservationStatus,
} from '@/lib/reservation-store';
import { usePosTables } from '@/lib/pos-store';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { clickToChatLink } from '@/lib/whatsapp-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const STATUS_TONE: Record<ReservationStatus, string> = {
  Booked: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/15',
  Seated: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Completed: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  Cancelled: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-500/15',
};

const COL_WIDTHS = [125, 195, 80, 110, 110, 185, 165];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

/* ---------------------------------- Root ---------------------------------- */

export default function ReservationsTab({ range = '7d' }: { range?: RangeId }) {
  const bookings = useReservations();
  const tables = usePosTables();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReservationStatus>('all');
  const [dateScope, setDateScope] = useState<'all' | 'today' | 'upcoming' | 'period'>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Add / Edit Booking Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Reservation | null>(null);
  const [guestName, setGuestName] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState(() => todayKey());
  const [startTime, setStartTime] = useState('19:30');
  const [endTime, setEndTime] = useState('21:00');
  const [partySize, setPartySize] = useState('4');
  const [tableNumber, setTableNumber] = useState('');
  const [note, setNote] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  // Confirm Delete Modal
  const [deleteTarget, setDeleteTarget] = useState<Reservation | null>(null);

  const openNew = () => {
    setEditing(null);
    setGuestName('');
    setPhone('');
    setDate(todayKey());
    setStartTime('19:30');
    setEndTime('21:00');
    setPartySize('4');
    setTableNumber(tables.find((t) => t.isActive)?.name ?? '');
    setNote('');
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (r: Reservation) => {
    setEditing(r);
    setGuestName(r.guestName);
    setPhone(r.phone);
    setDate(r.date);
    setStartTime(r.startTime);
    setEndTime(r.endTime);
    setPartySize(String(r.partySize));
    setTableNumber(r.tableNumber);
    setNote(r.note);
    setFormErr(null);
    setModalOpen(true);
  };

  useEffect(() => {
    const onNew = () => openNew();
    window.addEventListener('pos:foh-new-booking', onNew as EventListener);
    return () => window.removeEventListener('pos:foh-new-booking', onNew as EventListener);
  }, [tables]);

  const bookedInSlot = useMemo(() => {
    if (!modalOpen || !date || !startTime || !endTime) return new Set<string>();
    return tablesBookedInWindow(bookings, { date, startTime, endTime }, editing?.id);
  }, [modalOpen, bookings, date, startTime, endTime, editing?.id]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = todayKey();
    return bookings
      .filter((r) => {
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (dateScope === 'today' && r.date !== today) return false;
        if (dateScope === 'upcoming' && r.date < today) return false;
        if (dateScope === 'period' && !isDayInListWindow(r.date, range)) return false;
        if (!q) return true;
        return [r.guestName, r.phone, r.tableNumber, r.note, r.date, r.status].some((v) =>
          (v || '').toLowerCase().includes(q),
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date) || a.startTime.localeCompare(b.startTime));
  }, [bookings, statusFilter, dateScope, range, search]);

  const kpis = useMemo(() => {
    const today = todayKey();
    const todayList = bookings.filter((r) => r.date === today && r.status !== 'Cancelled');
    const upcomingBooked = bookings.filter((r) => r.date >= today && r.status === 'Booked');
    const seatedNow = bookings.filter((r) => r.status === 'Seated');
    const todayCovers = todayList.reduce((s, r) => s + r.partySize, 0);
    const completed = bookings.filter((r) => r.status === 'Completed').length;
    return {
      todayCount: todayList.length,
      todayCovers,
      upcomingBooked: upcomingBooked.length,
      seatedNow: seatedNow.length,
      completed,
    };
  }, [bookings]);

  useEffect(() => {
    return registerExportProvider('reservations', () => ({
      filename: `foh-bookings-${range}`,
      headers: ['Date', 'Start', 'End', 'Guest', 'Phone', 'Covers', 'Table', 'Status', 'Note'],
      rows: filtered.map((r) => [
        r.date,
        r.startTime,
        r.endTime,
        r.guestName,
        r.phone,
        r.partySize,
        r.tableNumber,
        r.status,
        r.note,
      ]),
    }));
  }, [filtered, range]);

  const handleSave = () => {
    setFormErr(null);
    const input = {
      guestName,
      phone,
      date,
      startTime,
      endTime,
      partySize,
      tableNumber,
      note,
    };
    const res = editing ? updateReservation(editing.id, input) : addReservation(input);
    if (!res.ok) {
      setFormErr(res.error);
      return;
    }
    push(editing ? `Updated booking for ${res.reservation.guestName}` : `Booked ${res.reservation.tableNumber} for ${res.reservation.guestName}`, 'success');
    setModalOpen(false);
  };

  const handleSeatToPos = (r: Reservation) => {
    const seated = seatAndHandOff(r.id);
    if (seated) {
      push(`Seated ${seated.guestName} at ${seated.tableNumber} — opening POS`, 'success');
      window.dispatchEvent(new CustomEvent('pos:launch-cashier', { detail: { tableNumber: seated.tableNumber } }));
    }
  };

  const activeFilters = (statusFilter !== 'all' ? 1 : 0) + (dateScope !== 'all' ? 1 : 0);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Today's Bookings"
          value={String(kpis.todayCount)}
          delta=""
          positive
          hint={`${kpis.todayCovers} expected covers today`}
          icon={CalendarClock}
        />
        <StatCard
          label="Upcoming Confirmed"
          value={String(kpis.upcomingBooked)}
          delta=""
          positive
          hint="Active reservations awaiting arrival"
          icon={CalendarCheck}
        />
        <StatCard
          label="Seated Now"
          value={String(kpis.seatedNow)}
          delta=""
          positive
          hint="Reserved parties currently dining"
          icon={Users}
        />
        <StatCard
          label="Completed"
          value={String(kpis.completed)}
          delta=""
          positive
          hint={`${bookings.length} total bookings in register`}
          icon={CheckCircle2}
        />
      </div>

      {/* Row 2: Clean Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search guest name, phone, table, date, or note..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                activeFilters > 0
                  ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                  : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Filters</span>
              {activeFilters > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/20 px-1 text-[10px] font-semibold">
                  {activeFilters}
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={6}
            className="z-[120] w-64 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-900">Filter Bookings</span>
              {activeFilters > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setDateScope('all');
                  }}
                  className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                >
                  Clear all
                </button>
              )}
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-gray-500">Status</label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | ReservationStatus)}
                  className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                >
                  <option value="all">All Statuses</option>
                  <option value="Booked">Booked</option>
                  <option value="Seated">Seated</option>
                  <option value="Completed">Completed</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-gray-500">Date Window</label>
                <select
                  value={dateScope}
                  onChange={(e) => setDateScope(e.target.value as typeof dateScope)}
                  className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today Only</option>
                  <option value="upcoming">Upcoming</option>
                  <option value="period">Selected Period</option>
                </select>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* Row 3: ERP Bookings Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Date &amp; Slot</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Guest</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Covers</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Table</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Note</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No table reservations found" />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id} className="transition-colors hover:bg-gray-50">
                    <td className="px-3 py-2.5 align-middle">
                      <p className="font-semibold text-gray-900">{r.date}</p>
                      <p className="text-[10px] text-gray-400">
                        {r.startTime} – {r.endTime}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-semibold text-gray-900">{r.guestName}</p>
                      <p className="text-[10px] text-gray-400">{r.phone || 'No phone'}</p>
                    </td>
                    <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                      {r.partySize}p
                    </td>
                    <td className="px-3 py-2.5 align-middle font-medium text-gray-800">{r.tableNumber}</td>
                    <td className="px-3 py-2.5 align-middle">
                      <span className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[r.status]}`}>
                        {r.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle truncate text-gray-600" title={r.note}>
                      {r.note || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle">
                      <div className="inline-flex items-center justify-end gap-1">
                        {r.phone && r.status === 'Booked' && (
                          <button
                            type="button"
                            onClick={() => {
                              const msg = `Hello ${r.guestName}, your table reservation (${r.tableNumber}) for ${r.partySize} guests on ${r.date} at ${r.startTime} is confirmed. We look forward to hosting you!`;
                              const url = clickToChatLink(r.phone, msg);
                              if (url) window.open(url, '_blank', 'noopener,noreferrer');
                            }}
                            title="Send WhatsApp confirmation"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-600 hover:bg-gray-100"
                          >
                            <Send className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {r.status === 'Booked' && (
                          <button
                            type="button"
                            onClick={() => handleSeatToPos(r)}
                            className="inline-flex h-7 items-center rounded-md bg-black px-2.5 text-[11px] font-medium text-white hover:bg-neutral-800"
                          >
                            Seat
                          </button>
                        )}
                        {r.status === 'Seated' && (
                          <button
                            type="button"
                            onClick={() => {
                              setReservationStatus(r.id, 'Completed');
                              push(`Completed booking for ${r.guestName}`, 'success');
                            }}
                            className="inline-flex h-7 items-center rounded-md border border-gray-200 px-2.5 text-[11px] font-medium text-gray-800 hover:bg-gray-100"
                          >
                            Complete
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(r)}
                          title="Edit booking"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-gray-600 hover:bg-gray-100"
                        >
                          <img src="/icons/edit.png" alt="Edit" className="h-3.5 w-3.5 object-contain" />
                        </button>
                        {r.status === 'Booked' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setReservationStatus(r.id, 'Cancelled');
                              push(`Cancelled booking for ${r.guestName}`);
                            }}
                            title="Cancel booking"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-red-600 hover:bg-red-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r)}
                            title="Delete record"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-red-600 hover:bg-red-50"
                          >
                            <img src="/delete.png" alt="Delete" className="h-3.5 w-3.5 object-contain" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {filtered.length > 0 && (
          <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td className="text-gray-900">{filtered.reduce((s, r) => s + r.partySize, 0)}p</td>
                  <td />
                  <td />
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Booking Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={editing ? `Edit Booking · ${editing.guestName}` : 'New Table Reservation'}
          subtitle="Automatically checks table availability and prevents overlapping time slots"
          maxWidth="520px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{editing ? 'Save Changes' : 'Confirm Booking'}</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Guest Name *</FieldLabel>
                <Input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="e.g. Ayesha Tariq" />
              </div>
              <div>
                <FieldLabel>Phone</FieldLabel>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0300-1234567" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Date *</FieldLabel>
                <DateField value={date} onChange={setDate} />
              </div>
              <div>
                <FieldLabel>Start Time *</FieldLabel>
                <Input
                  type="time"
                  value={startTime}
                  onChange={(e) => {
                    setStartTime(e.target.value);
                    setEndTime(addMinutes(e.target.value, 90));
                  }}
                />
              </div>
              <div>
                <FieldLabel>End Time *</FieldLabel>
                <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Party Size *</FieldLabel>
                <Input type="number" min="1" max="50" value={partySize} onChange={(e) => setPartySize(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Table *</FieldLabel>
                <Select value={tableNumber} onChange={(e) => setTableNumber(e.target.value)}>
                  <option value="">Select table…</option>
                  {tables
                    .filter((t) => t.isActive)
                    .map((t) => {
                      const busy = bookedInSlot.has(t.name);
                      return (
                        <option key={t.id} value={t.name}>
                          {t.name} ({t.seats} seats · {t.area}){busy ? ' — Booked in slot' : ''}
                        </option>
                      );
                    })}
                </Select>
              </div>
            </div>
            <div>
              <FieldLabel>Special Requests / Note</FieldLabel>
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Birthday setup, allergies, high chair..." />
            </div>
          </div>
        </Modal>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <Modal
          open
          onClose={() => setDeleteTarget(null)}
          title="Delete Reservation Record"
          subtitle={`${deleteTarget.guestName} · ${deleteTarget.date} ${deleteTarget.startTime}`}
          maxWidth="420px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  deleteReservation(deleteTarget.id);
                  push(`Deleted reservation for ${deleteTarget.guestName}`);
                  setDeleteTarget(null);
                }}
              >
                Delete
              </Button>
            </>
          }
        >
          <p className="text-xs text-gray-600">
            Permanently remove this reservation record from the bookings register?
          </p>
        </Modal>
      )}
    </div>
  );
}

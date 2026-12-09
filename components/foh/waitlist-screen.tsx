'use client';

// Front of House ▸ Waitlist — Walk-In Queue, Smart Table Matching, WhatsApp Table-Ready Alerts & Wait Analytics.

import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Search,
  Send,
  SlidersHorizontal,
  UserX,
  Users,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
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
  addToWaitlist,
  averageWaitToSeatMins,
  longestWaitMins,
  markGone,
  peopleWaiting,
  sameLocalDay,
  seatParty,
  useWaitlist,
  waitingRows,
  waitToSeatMins,
  type WaitlistParty,
  type WaitlistStatus,
} from '@/lib/waitlist-store';
import { formatTableLabel, heldOrderByTable, usePosHeldOrders, usePosTables } from '@/lib/pos-store';
import { clickToChatLink } from '@/lib/whatsapp-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const STATUS_LABEL: Record<WaitlistStatus, string> = {
  waiting: 'Waiting',
  seated: 'Seated',
  gone: 'Walked Out',
};

const STATUS_TONE: Record<WaitlistStatus, string> = {
  waiting: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  seated: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  gone: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-500/15',
};

const COL_WIDTHS = [200, 85, 110, 120, 125, 175, 145];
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

function fmtClock(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/* ---------------------------------- Root ---------------------------------- */

export default function WaitlistScreen() {
  const { parties } = useWaitlist();
  const tables = usePosTables();
  const heldOrders = usePosHeldOrders();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | WaitlistStatus>('waiting');
  const [sizeFilter, setSizeFilter] = useState<'all' | 'small' | 'large'>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Add to Waitlist Modal
  const [addOpen, setAddOpen] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [phone, setPhone] = useState('');
  const [partySize, setPartySize] = useState('2');
  const [note, setNote] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  // Seat Party Modal
  const [seatTarget, setSeatTarget] = useState<WaitlistParty | null>(null);
  const [chosenTable, setChosenTable] = useState('');

  useEffect(() => {
    const onNew = () => {
      setGuestName('');
      setPhone('');
      setPartySize('2');
      setNote('');
      setFormErr(null);
      setAddOpen(true);
    };
    window.addEventListener('pos:foh-add-waitlist', onNew as EventListener);
    return () => window.removeEventListener('pos:foh-add-waitlist', onNew as EventListener);
  }, []);

  const occupiedKeys = useMemo(() => {
    const map = heldOrderByTable(heldOrders);
    const set = new Set<string>();
    for (const k of map.keys()) set.add(formatTableLabel(k).toLowerCase());
    return set;
  }, [heldOrders]);

  const availableTables = useMemo(
    () =>
      tables
        .filter((t) => t.isActive && !occupiedKeys.has(formatTableLabel(t.name).toLowerCase()))
        .sort((a, b) => a.seats - b.seats || a.name.localeCompare(b.name)),
    [tables, occupiedKeys],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parties
      .filter((p) => {
        if (statusFilter !== 'all' && p.status !== statusFilter) return false;
        if (sizeFilter === 'small' && p.partySize > 4) return false;
        if (sizeFilter === 'large' && p.partySize <= 4) return false;
        if (!q) return true;
        return [p.name, p.phone, p.note, p.seatedTable ?? ''].some((v) => v.toLowerCase().includes(q));
      })
      .sort((a, b) => {
        if (a.status === 'waiting' && b.status !== 'waiting') return -1;
        if (b.status === 'waiting' && a.status !== 'waiting') return 1;
        return a.status === 'waiting' ? a.queuedAt - b.queuedAt : b.queuedAt - a.queuedAt;
      });
  }, [parties, statusFilter, sizeFilter, search]);

  const kpis = useMemo(() => {
    const waiting = waitingRows(parties);
    const seatedToday = parties.filter((p) => p.status === 'seated' && p.seatedAt && sameLocalDay(p.seatedAt)).length;
    const avgWait = averageWaitToSeatMins(parties);
    return {
      waitingCount: waiting.length,
      coversWaiting: peopleWaiting(parties),
      longest: longestWaitMins(parties),
      avgWait,
      seatedToday,
    };
  }, [parties]);

  useEffect(() => {
    return registerExportProvider('waitlist', () => ({
      filename: 'foh-waitlist',
      headers: ['Guest', 'Phone', 'Party Size', 'Status', 'Queued At', 'Wait (Min)', 'Table', 'Note'],
      rows: filtered.map((p) => [
        p.name,
        p.phone,
        p.partySize,
        STATUS_LABEL[p.status],
        fmtClock(p.queuedAt),
        waitToSeatMins(p),
        p.seatedTable ?? '',
        p.note,
      ]),
    }));
  }, [filtered]);

  const handleAdd = () => {
    setFormErr(null);
    const res = addToWaitlist({ name: guestName, phone, partySize, note });
    if (!res.ok) {
      setFormErr(res.error);
      return;
    }
    push(`Added ${res.party.name} (${res.party.partySize}p) to waitlist`, 'success');
    setAddOpen(false);
  };

  const openSeatModal = (p: WaitlistParty) => {
    setSeatTarget(p);
    const bestFit = availableTables.find((t) => t.seats >= p.partySize) ?? availableTables[0];
    setChosenTable(bestFit?.name ?? '');
  };

  const handleConfirmSeat = () => {
    if (!seatTarget || !chosenTable) return;
    const res = seatParty(seatTarget.id, chosenTable);
    if (!res.ok) {
      push(res.error, 'error');
      return;
    }
    push(`Seated ${seatTarget.name} at ${chosenTable}`, 'success');
    setSeatTarget(null);
  };

  const activeFilters = (statusFilter !== 'waiting' ? 1 : 0) + (sizeFilter !== 'all' ? 1 : 0);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Parties Waiting"
          value={String(kpis.waitingCount)}
          delta=""
          positive={kpis.waitingCount <= 3}
          hint={`${kpis.coversWaiting} total covers in queue`}
          icon={Users}
        />
        <StatCard
          label="Longest Wait"
          value={kpis.longest !== null ? `${kpis.longest}m` : '0m'}
          delta=""
          positive={(kpis.longest ?? 0) < 20}
          hint="Current oldest waiting party"
          icon={Clock}
        />
        <StatCard
          label="Avg Wait to Seat"
          value={kpis.avgWait !== null ? `${kpis.avgWait}m` : '—'}
          delta=""
          positive
          hint="Average seating speed today"
          icon={CheckCircle2}
        />
        <StatCard
          label="Seated Today"
          value={String(kpis.seatedToday)}
          delta=""
          positive
          hint={`${availableTables.length} open tables available now`}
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
            placeholder="Search guest name, phone, table, or note..."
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
              <span className="text-xs font-semibold text-gray-900">Filter Queue</span>
              {activeFilters > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('waiting');
                    setSizeFilter('all');
                  }}
                  className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-gray-500">Queue Status</label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | WaitlistStatus)}
                  className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                >
                  <option value="waiting">Waiting Queue</option>
                  <option value="all">All Today</option>
                  <option value="seated">Seated</option>
                  <option value="gone">Walked Out</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-gray-500">Party Size</label>
                <select
                  value={sizeFilter}
                  onChange={(e) => setSizeFilter(e.target.value as 'all' | 'small' | 'large')}
                  className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                >
                  <option value="all">All Sizes</option>
                  <option value="small">1–4 Guests</option>
                  <option value="large">5+ Guests (Large Party)</option>
                </select>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* Row 3: ERP Queue Table */}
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Guest</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Party</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Wait Time</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Table / Fit</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Note</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="Waitlist queue is clear" />
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const waitM = waitToSeatMins(p);
                  const bestTable =
                    p.status === 'waiting'
                      ? availableTables.find((t) => t.seats >= p.partySize) ?? null
                      : null;
                  return (
                    <tr key={p.id} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="truncate font-semibold text-gray-900">{p.name}</p>
                        <p className="text-[10px] text-gray-400">
                          {p.phone || 'No phone'} · {fmtClock(p.queuedAt)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {p.partySize}p
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums">
                        <span className={p.status === 'waiting' && (waitM ?? 0) >= 20 ? 'font-semibold text-red-600' : 'text-gray-700'}>
                          {waitM !== null ? `${waitM} min` : '—'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[p.status]}`}>
                          {STATUS_LABEL[p.status]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle text-gray-700">
                        {p.seatedTable ? (
                          <span className="font-semibold text-gray-900">{p.seatedTable}</span>
                        ) : bestTable ? (
                          <span className="text-emerald-700">Best fit: {bestTable.name}</span>
                        ) : (
                          <span className="text-gray-400">No open fit</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle truncate text-gray-600" title={p.note}>
                        {p.note || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle">
                        {p.status === 'waiting' ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {p.phone && (
                              <button
                                type="button"
                                onClick={() => {
                                  const msg = `Hello ${p.name}, your table for ${p.partySize} is ready! Please check in at the host stand.`;
                                  const url = clickToChatLink(p.phone, msg);
                                  if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                }}
                                title="Send WhatsApp table-ready alert"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-600 hover:bg-gray-100"
                              >
                                <Send className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openSeatModal(p)}
                              className="inline-flex h-7 items-center rounded-md bg-black px-2.5 text-[11px] font-medium text-white hover:bg-neutral-800"
                            >
                              Seat
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                markGone(p.id);
                                push(`Marked ${p.name} as walked out`);
                              }}
                              title="Mark walked out"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-red-600 hover:bg-red-50"
                            >
                              <UserX className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-gray-400">{p.seatedBy || '—'}</span>
                        )}
                      </td>
                    </tr>
                  );
                })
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
                  <td className="text-gray-900">{filtered.reduce((s, p) => s + p.partySize, 0)}p</td>
                  <td />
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

      {/* Add to Waitlist Modal */}
      {addOpen && (
        <Modal
          open={addOpen}
          onClose={() => setAddOpen(false)}
          title="Add Party to Waitlist"
          subtitle="Queue a walk-in party and auto-match against open tables"
          maxWidth="440px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleAdd}>Add to Queue</Button>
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
                <Input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="e.g. Bilal Khan" />
              </div>
              <div>
                <FieldLabel>Party Size *</FieldLabel>
                <Input type="number" min="1" max="100" value={partySize} onChange={(e) => setPartySize(e.target.value)} />
              </div>
            </div>
            <div>
              <FieldLabel>Phone (for WhatsApp alert)</FieldLabel>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0300-1234567" />
            </div>
            <div>
              <FieldLabel>Seating Preference / Note</FieldLabel>
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="High chair, window booth, outdoor..." />
            </div>
          </div>
        </Modal>
      )}

      {/* Seat Party Modal */}
      {seatTarget && (
        <Modal
          open
          onClose={() => setSeatTarget(null)}
          title={`Seat ${seatTarget.name} (${seatTarget.partySize} guests)`}
          subtitle="Assign an available dining table to this walk-in party"
          maxWidth="420px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setSeatTarget(null)}>
                Cancel
              </Button>
              <Button onClick={handleConfirmSeat} disabled={!chosenTable}>
                Confirm Seating
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <FieldLabel>Select Table *</FieldLabel>
            <Select value={chosenTable} onChange={(e) => setChosenTable(e.target.value)}>
              <option value="">Choose a table…</option>
              {tables
                .filter((t) => t.isActive)
                .map((t) => {
                  const occ = occupiedKeys.has(formatTableLabel(t.name).toLowerCase());
                  return (
                    <option key={t.id} value={t.name}>
                      {t.name} — {t.area} ({t.seats} seats){occ ? ' [Occupied]' : ''}
                    </option>
                  );
                })}
            </Select>
          </div>
        </Modal>
      )}
    </div>
  );
}

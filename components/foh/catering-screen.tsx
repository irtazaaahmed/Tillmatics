'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Front of House ▸ Catering — Event Orders, Per-Head Packages, Deposits, Status Pipeline & POS Invoice Linkage.

import { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  ChefHat,
  ChevronDown,
  CircleDollarSign,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Users,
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
  addCateringOrder,
  addPackage,
  balanceDue,
  CATERING_STATUSES,
  cateringTotals,
  daysToEvent,
  linkCateringOrder,
  recordDeposit,
  setCateringStatus,
  setQuotedTotal,
  useCatering,
  type CateringOrder,
  type CateringStatus,
} from '@/lib/catering-store';
import { formatMoney } from '@/lib/pos-store';
import { invoiceLabel } from '@/lib/einvoice-store';
import { clickToChatLink } from '@/lib/whatsapp-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

const STATUS_LABEL: Record<CateringStatus, string> = {
  quote: 'Quote',
  confirmed: 'Confirmed',
  delivered: 'Delivered',
  settled: 'Settled',
  cancelled: 'Cancelled',
};

const STATUS_TONE: Record<CateringStatus, string> = {
  quote: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
  confirmed: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/15',
  delivered: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  settled: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  cancelled: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
};

const ORDER_COLS = [125, 190, 90, 120, 115, 115, 110, 100];
const ORDER_MIN_W = ORDER_COLS.reduce((a, b) => a + b, 0);

const PKG_COLS = [220, 130, 320, 120];
const PKG_MIN_W = PKG_COLS.reduce((a, b) => a + b, 0);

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

export default function CateringScreen() {
  const { orders, packages } = useCatering();
  const { push } = useToast();

  const [view, setView] = useState<'events' | 'packages'>('events');
  const [viewOpen, setViewOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | CateringStatus>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);

  // New Catering Order Modal
  const [newOpen, setNewOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [eventTime, setEventTime] = useState('19:00');
  const [venue, setVenue] = useState('');
  const [headcount, setHeadcount] = useState('50');
  const [packageId, setPackageId] = useState('');
  const [quotedTotal, setQuotedTotalDraft] = useState('');
  const [depositPaid, setDepositPaid] = useState('0');
  const [note, setNote] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  // Add Package Modal
  const [pkgOpen, setPkgOpen] = useState(false);
  const [pkgLabel, setPkgLabel] = useState('');
  const [pkgPerHead, setPkgPerHead] = useState('');
  const [pkgNote, setPkgNote] = useState('');
  const [pkgErr, setPkgErr] = useState<string | null>(null);

  // Event Inspector / Manage Modal
  const [inspectId, setInspectId] = useState<string | null>(null);
  const inspectOrder = useMemo(
    () => (inspectId ? orders.find((o) => o.id === inspectId) ?? null : null),
    [inspectId, orders],
  );
  const [addDepositAmt, setAddDepositAmt] = useState('');
  const [editQuoteAmt, setEditQuoteAmt] = useState('');
  const [linkOrderNo, setLinkOrderNo] = useState('');

  useEffect(() => {
    const onNew = () => {
      setCustomerName('');
      setPhone('');
      setEventDate(new Date().toISOString().slice(0, 10));
      setEventTime('19:00');
      setVenue('');
      setHeadcount('50');
      setPackageId(packages[0]?.id ?? '');
      setQuotedTotalDraft('');
      setDepositPaid('0');
      setNote('');
      setFormErr(null);
      setNewOpen(true);
    };
    window.addEventListener('pos:foh-new-catering', onNew as EventListener);
    return () => window.removeEventListener('pos:foh-new-catering', onNew as EventListener);
  }, [packages]);

  const totals = useMemo(() => cateringTotals(orders), [orders]);
  const pkgById = useMemo(() => new Map(packages.map((p) => [p.id, p])), [packages]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...orders]
      .filter((o) => {
        if (statusFilter !== 'all' && o.status !== statusFilter) return false;
        if (!q) return true;
        return [o.customerName, o.phone, o.venue, o.eventDate, o.note, o.status].some((v) =>
          (v || '').toLowerCase().includes(q),
        );
      })
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate) || b.createdAt - a.createdAt);
  }, [orders, statusFilter, search]);

  const filteredPackages = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return packages;
    return packages.filter((p) => [p.label, p.note].some((v) => v.toLowerCase().includes(q)));
  }, [packages, search]);

  useEffect(() => {
    return registerExportProvider('catering', () => ({
      filename: 'foh-catering-events',
      headers: ['Event Date', 'Time', 'Client', 'Phone', 'Venue', 'Covers', 'Quoted', 'Deposit', 'Balance Due', 'Status', 'POS Ticket'],
      rows: filteredOrders.map((o) => [
        o.eventDate,
        o.eventTime,
        o.customerName,
        o.phone,
        o.venue,
        o.headcount,
        o.quotedTotal ?? '',
        o.depositPaid,
        balanceDue(o) ?? '',
        STATUS_LABEL[o.status],
        o.orderNumber ? invoiceLabel(o.orderNumber) : '',
      ]),
    }));
  }, [filteredOrders]);

  const handleCreateOrder = () => {
    setFormErr(null);
    const selectedPkg = packages.find((p) => p.id === packageId);
    const autoQuote =
      quotedTotal.trim() !== ''
        ? quotedTotal
        : selectedPkg
          ? String(Math.round((Number(headcount) || 0) * selectedPkg.perHead))
          : null;
    const res = addCateringOrder({
      customerName,
      phone,
      eventDate,
      eventTime,
      venue,
      headcount,
      packageId: packageId || null,
      quotedTotal: autoQuote,
      depositPaid,
      note,
    });
    if (!res.ok) {
      setFormErr(res.error);
      return;
    }
    push(`Created catering event for ${res.order.customerName}`, 'success');
    setNewOpen(false);
  };

  const handleAddPackage = () => {
    setPkgErr(null);
    const res = addPackage({ label: pkgLabel, perHead: pkgPerHead, note: pkgNote });
    if (!res.ok) {
      setPkgErr(res.error);
      return;
    }
    push(`Added catering package "${pkgLabel.trim()}"`, 'success');
    setPkgOpen(false);
    setPkgLabel('');
    setPkgPerHead('');
    setPkgNote('');
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Upcoming Events"
          value={String(totals.upcomingEvents)}
          delta=""
          positive
          hint={`${totals.upcomingCovers.toLocaleString()} total upcoming covers`}
          icon={CalendarClock}
        />
        <StatCard
          label="Quoted Pipeline"
          value={rs(totals.quotedAgreed)}
          delta=""
          positive
          hint={`${totals.openOrders} open event${totals.openOrders === 1 ? '' : 's'}`}
          icon={ChefHat}
        />
        <StatCard
          label="Deposits Collected"
          value={rs(totals.depositsCollected)}
          delta=""
          positive
          hint="Advance payments received"
          icon={CircleDollarSign}
        />
        <StatCard
          label="Balance Outstanding"
          value={rs(totals.balanceOutstanding)}
          delta=""
          positive={totals.balanceOutstanding === 0}
          hint={totals.unquotedOpen > 0 ? `${totals.unquotedOpen} open quote awaiting price` : 'Remaining due across events'}
          icon={Users}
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
            placeholder={view === 'events' ? 'Search client, venue, date, or phone...' : 'Search catering packages...'}
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{view === 'packages' ? `Packages (${packages.length})` : 'Event Orders'}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${viewOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                { key: 'events', label: 'Event Orders' },
                { key: 'packages', label: `Packages (${packages.length})` },
              ] as const
            ).map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => {
                  setView(v.key);
                  setViewOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  view === v.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {v.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
{view === 'events' ? (
          <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                  statusFilter !== 'all'
                    ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                    : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{statusFilter === 'all' ? 'Filters' : STATUS_LABEL[statusFilter]}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={6}
              className="inv-no-scrollbar z-[120] w-auto min-w-[160px] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
            >
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setFiltersOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs hover:bg-gray-100 ${
                  statusFilter === 'all' ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                All Statuses
              </button>
              {CATERING_STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setStatusFilter(s);
                    setFiltersOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs hover:bg-gray-100 ${
                    statusFilter === s ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {STATUS_LABEL[s]}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        ) : (
          <button
            type="button"
            onClick={() => {
              setPkgErr(null);
              setPkgOpen(true);
            }}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-black px-3 text-xs font-medium text-white shadow-sm hover:bg-neutral-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Package
          </button>
        )}
</SubtabFilters>

        
      </div>

      {/* Row 3: ERP Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        {view === 'packages' ? (
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${filteredPackages.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: PKG_MIN_W }}
            >
              <ColGroup widths={PKG_COLS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Package Name</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Rate / Head</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Menu Includes</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Events Used</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredPackages.length === 0 ? (
                  <tr>
                    <td colSpan={PKG_COLS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No catering packages defined" />
                    </td>
                  </tr>
                ) : (
                  filteredPackages.map((p) => {
                    const uses = orders.filter((o) => o.packageId === p.id).length;
                    return (
                      <tr key={p.id} className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle font-semibold text-gray-900">{p.label}</td>
                        <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                          {rs(p.perHead)}
                        </td>
                        <td className="px-3 py-2.5 align-middle truncate text-gray-600">{p.note || '—'}</td>
                        <td className="px-3 py-2.5 text-right align-middle tabular-nums text-gray-700">{uses}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
              <table
                data-erp-table="true"
                className={`w-full border-collapse text-[12px]${filteredOrders.length === 0 ? ' h-full' : ''}`}
                style={{ tableLayout: 'fixed', minWidth: ORDER_MIN_W }}
              >
                <ColGroup widths={ORDER_COLS} />
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Event Date</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Client &amp; Venue</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Covers</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Quoted</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Deposit</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Balance Due</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredOrders.length === 0 ? (
                    <tr>
                      <td colSpan={ORDER_COLS.length} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No catering orders found" />
                      </td>
                    </tr>
                  ) : (
                    filteredOrders.map((o) => {
                      const dLeft = daysToEvent(o);
                      const bal = balanceDue(o);
                      const pkg = o.packageId ? pkgById.get(o.packageId) : null;
                      return (
                        <tr
                          key={o.id}
                          onClick={() => {
                            setInspectId(o.id);
                            setAddDepositAmt('');
                            setEditQuoteAmt(o.quotedTotal != null ? String(o.quotedTotal) : '');
                            setLinkOrderNo(o.orderNumber ? String(o.orderNumber) : '');
                          }}
                          className="cursor-pointer transition-colors hover:bg-gray-50"
                        >
                          <td className="px-3 py-2.5 align-middle">
                            <p className="font-semibold text-gray-900">{o.eventDate}</p>
                            <p className="text-[10px] text-gray-400">
                              {o.eventTime || 'TBD'}
                              {dLeft >= 0 && o.status !== 'cancelled' && o.status !== 'settled' ? ` · in ${dLeft}d` : ''}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 align-middle">
                            <p className="truncate font-semibold text-gray-900">{o.customerName}</p>
                            <p className="truncate text-[10px] text-gray-400">
                              {o.venue || o.phone || (pkg ? pkg.label : '—')}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                            {o.headcount}p
                          </td>
                          <td className="px-3 py-2.5 align-middle font-medium tabular-nums text-gray-900">
                            {o.quotedTotal != null ? rs(o.quotedTotal) : <span className="text-gray-400">Unquoted</span>}
                          </td>
                          <td className="px-3 py-2.5 align-middle tabular-nums text-emerald-700">
                            {o.depositPaid > 0 ? rs(o.depositPaid) : '—'}
                          </td>
                          <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                            {bal !== null ? rs(bal) : '—'}
                          </td>
                          <td className="px-3 py-2.5 align-middle">
                            <span className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[o.status]}`}>
                              {STATUS_LABEL[o.status]}
                            </span>
                          </td>
                          <td
                            className="px-3 py-2.5 text-right align-middle"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center justify-end gap-1">
                              {o.phone && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const msg = `Hello ${o.customerName}, update on your catering event on ${o.eventDate} (${o.headcount} guests)${o.quotedTotal ? ` — Total: ${rs(o.quotedTotal)}, Deposit: ${rs(o.depositPaid)}` : ''}. Thank you!`;
                                    const url = clickToChatLink(o.phone, msg);
                                    if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                  }}
                                  title="WhatsApp client"
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-600 hover:bg-gray-100"
                                >
                                  <Send className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setInspectId(o.id);
                                  setAddDepositAmt('');
                                  setEditQuoteAmt(o.quotedTotal != null ? String(o.quotedTotal) : '');
                                  setLinkOrderNo(o.orderNumber ? String(o.orderNumber) : '');
                                }}
                                title="Manage event"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-gray-600 hover:bg-gray-100"
                              >
                                <img src="/link.png" alt="Manage" className="h-4 w-4 object-contain" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {filteredOrders.length > 0 && (
              <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
                <table
                  data-erp-table="true"
                  className="w-full border-collapse text-[12px]"
                  style={{ tableLayout: 'fixed', minWidth: ORDER_MIN_W }}
                >
                  <ColGroup widths={ORDER_COLS} />
                  <tfoot className="font-semibold">
                    <tr className="tabular-nums">
                      <td className="text-gray-900">Total ({filteredOrders.length})</td>
                      <td />
                      <td className="text-gray-900">{filteredOrders.reduce((s, o) => s + o.headcount, 0)}p</td>
                      <td className="text-gray-900">
                        {rs(filteredOrders.reduce((s, o) => s + (o.quotedTotal ?? 0), 0))}
                      </td>
                      <td className="text-emerald-700">
                        {rs(filteredOrders.reduce((s, o) => s + o.depositPaid, 0))}
                      </td>
                      <td className="text-gray-900">
                        {rs(filteredOrders.reduce((s, o) => s + (balanceDue(o) ?? 0), 0))}
                      </td>
                      <td />
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {/* Event Manage & Deposit Modal */}
      {inspectOrder && (
        <Modal
          open
          onClose={() => setInspectId(null)}
          title={`${inspectOrder.customerName} — ${inspectOrder.eventDate}`}
          subtitle={`${inspectOrder.headcount} covers · ${inspectOrder.venue || 'Venue TBD'} · ${STATUS_LABEL[inspectOrder.status]}`}
          maxWidth="560px"
          footer={<Button onClick={() => setInspectId(null)}>Close</Button>}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <StatCard compact label="Quoted" value={inspectOrder.quotedTotal != null ? rs(inspectOrder.quotedTotal) : '—'} delta="" positive />
              <StatCard compact label="Deposit Paid" value={rs(inspectOrder.depositPaid)} delta="" positive />
              <StatCard compact label="Balance Due" value={balanceDue(inspectOrder) !== null ? rs(balanceDue(inspectOrder)!) : '—'} delta="" positive={(balanceDue(inspectOrder) ?? 0) === 0} />
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-gray-200 bg-gray-50/70 p-3">
              <div>
                <FieldLabel>Pipeline Status</FieldLabel>
                <Select
                  value={inspectOrder.status}
                  onChange={(e) => {
                    setCateringStatus(inspectOrder.id, e.target.value as CateringStatus);
                    push(`Updated status to ${STATUS_LABEL[e.target.value as CateringStatus]}`, 'success');
                  }}
                >
                  {CATERING_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Record Deposit (+Rs)</FieldLabel>
                <div className="flex gap-1.5">
                  <Input
                    type="number"
                    min="1"
                    value={addDepositAmt}
                    onChange={(e) => setAddDepositAmt(e.target.value)}
                    placeholder="Amount"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const amt = Number(addDepositAmt);
                      if (!Number.isFinite(amt) || amt <= 0) return;
                      recordDeposit(inspectOrder.id, amt);
                      setAddDepositAmt('');
                      push(`Recorded ${rs(amt)} deposit`, 'success');
                    }}
                    className="shrink-0 rounded-md bg-black px-3 text-xs font-medium text-white hover:bg-neutral-800"
                  >
                    Add
                  </button>
                </div>
              </div>
              <div>
                <FieldLabel>Update Quoted Total (Rs)</FieldLabel>
                <div className="flex gap-1.5">
                  <Input
                    type="number"
                    min="0"
                    value={editQuoteAmt}
                    onChange={(e) => setEditQuoteAmt(e.target.value)}
                    placeholder="Quote"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setQuotedTotal(inspectOrder.id, editQuoteAmt.trim() === '' ? null : Number(editQuoteAmt));
                      push('Updated quoted total', 'success');
                    }}
                    className="shrink-0 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-100"
                  >
                    Save
                  </button>
                </div>
              </div>
              <div>
                <FieldLabel>Link POS Order #</FieldLabel>
                <div className="flex gap-1.5">
                  <Input
                    type="number"
                    min="1"
                    value={linkOrderNo}
                    onChange={(e) => setLinkOrderNo(e.target.value)}
                    placeholder="e.g. 42"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!linkOrderNo.trim()) return;
                      linkCateringOrder(inspectOrder.id, Number(linkOrderNo));
                      push(`Linked to ${invoiceLabel(Number(linkOrderNo))}`, 'success');
                    }}
                    className="shrink-0 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-100"
                  >
                    Link
                  </button>
                </div>
              </div>
            </div>
            {inspectOrder.note && (
              <p className="rounded-lg border border-gray-200 bg-white px-3.5 py-2.5 text-xs text-gray-600">
                <strong className="text-gray-900">Event Note:</strong> {inspectOrder.note}
              </p>
            )}
          </div>
        </Modal>
      )}

      {/* New Catering Event Modal */}
      {newOpen && (
        <Modal
          open={newOpen}
          onClose={() => setNewOpen(false)}
          title="New Catering Event"
          subtitle="Create a banquet or off-site catering quote with per-head package pricing"
          maxWidth="540px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setNewOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleCreateOrder}>Save Catering Event</Button>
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
                <FieldLabel>Client / Company *</FieldLabel>
                <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="e.g. Apex Corp" />
              </div>
              <div>
                <FieldLabel>Phone</FieldLabel>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0300-1234567" />
              </div>
              <div>
                <FieldLabel>Event Date *</FieldLabel>
                <DateField value={eventDate} onChange={setEventDate} />
              </div>
              <div>
                <FieldLabel>Event Time</FieldLabel>
                <Input type="time" value={eventTime} onChange={(e) => setEventTime(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Venue</FieldLabel>
                <Input value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="Banquet Hall / Address" />
              </div>
              <div>
                <FieldLabel>Headcount (Covers) *</FieldLabel>
                <Input type="number" min="1" value={headcount} onChange={(e) => setHeadcount(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Package</FieldLabel>
                <Select value={packageId} onChange={(e) => setPackageId(e.target.value)}>
                  <option value="">Custom Menu</option>
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} ({rs(p.perHead)}/head)
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Quoted Total (Rs)</FieldLabel>
                <Input
                  type="number"
                  min="0"
                  value={quotedTotal}
                  onChange={(e) => setQuotedTotalDraft(e.target.value)}
                  placeholder="Auto from package if blank"
                />
              </div>
              <div className="col-span-2">
                <FieldLabel>Advance Deposit Paid (Rs)</FieldLabel>
                <Input type="number" min="0" value={depositPaid} onChange={(e) => setDepositPaid(e.target.value)} />
              </div>
              <div className="col-span-2">
                <FieldLabel>Menu / Setup Notes</FieldLabel>
                <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Live BBQ station, chafing dishes, setup 1hr early..." />
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Add Package Modal */}
      {pkgOpen && (
        <Modal
          open={pkgOpen}
          onClose={() => setPkgOpen(false)}
          title="Add Catering Package"
          subtitle="Define a reusable per-head menu rate for quick event quoting"
          maxWidth="440px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setPkgOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleAddPackage}>Save Package</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {pkgErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {pkgErr}
              </div>
            )}
            <div>
              <FieldLabel>Package Name *</FieldLabel>
              <Input value={pkgLabel} onChange={(e) => setPkgLabel(e.target.value)} placeholder="e.g. Executive BBQ Buffet" />
            </div>
            <div>
              <FieldLabel>Rate per Head (Rs) *</FieldLabel>
              <Input type="number" min="1" value={pkgPerHead} onChange={(e) => setPkgPerHead(e.target.value)} placeholder="1850" />
            </div>
            <div>
              <FieldLabel>Included Items / Note</FieldLabel>
              <Textarea rows={2} value={pkgNote} onChange={(e) => setPkgNote(e.target.value)} placeholder="2 starters, 3 mains, naan, dessert, soft drinks" />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

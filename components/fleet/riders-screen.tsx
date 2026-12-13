'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

import { useMemo, useState } from 'react';
import { Banknote,
  Download,
  Eye,
  Gauge,
  Pencil,
  Plus,
  Power,
  Search,
  UserPlus,
  Users,
  Wallet } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import {
  ActionCell,
  ActionHeaderLabel,
  ActionIconBtn,
  Button,
  Drawer,
  EmptyPanel,
  FieldLabel,
  FilterSelect,
  Input,
} from '@/components/inventory/inventory-ui';
import {
  DELIVERY_ROLES,
  VEHICLE_LABEL,
  VEHICLE_TYPES,
  linkRider,
  setRiderActive,
  unlinkRider,
  updateRider,
  useFleetRiders,
  type FleetRider,
  type VehicleType,
} from '@/lib/fleet-rider-store';
import {
  deliveredTicketsFor,
  liveDeliveryTickets,
  normText,
  recordedOrderKeys,
  useRiderPayouts,
  type RiderPayout,
} from '@/lib/rider-payout-store';
import { usePosOrders, type PosOrder } from '@/lib/pos-store';
import { useStaff } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
import { fromPaisa } from '@/lib/expense-claim-store';
import {
  FleetNotice,
  SLA_TARGET_MIN,
  StatusPill,
  VehicleIcon,
  codCashOf,
  computeSlaStats,
  exportCsv,
  fmtDateTime,
  fmtPaisa,
  fmtRupees,
  initialsOf,
  orderDurationMin,
  paymentModeOf,
} from '@/components/fleet/fleet-ui';

interface RiderRow {
  rider: FleetRider;
  name: string;
  role: string;
  onRoad: number;
  completedTotal: number;
  onTimePct: number | null;
  avgMin: number | null;
  codHandled: number;
  orderValueHandled: number;
  unrecordedCount: number;
  unrecordedPaisa: number;
  recentOrders: PosOrder[];
  riderPayouts: RiderPayout[];
}

export default function RidersScreen() {
  const { riders: liveRiders } = useFleetRiders();
  const { payouts: livePayouts } = useRiderPayouts();
  const liveOrders = usePosOrders();
  const staff = useStaff();

  const orders = liveOrders;
  const payouts = livePayouts;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<FleetRider | null>(null);
  const [staffId, setStaffId] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleType>('motorcycle');
  const [licensePlate, setLicensePlate] = useState('');
  const [rate, setRate] = useState('150');
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'emerald' | 'red'; text: string } | null>(null);

  const [inspectRow, setInspectRow] = useState<RiderRow | null>(null);

  const staffById = useMemo(() => {
    const map = new Map<string, { name: string; role: string }>();
    for (const m of staff) {
      map.set(m.id, { name: fullName(m), role: m.role || 'staff' });
    }
    return map;
  }, [staff]);

  const unlinkedStaff = useMemo(() => {
    const linked = new Set(liveRiders.map((r) => r.staffId));
    return staff
      .filter((m) => !linked.has(m.id))
      .sort((a, b) => {
        const aDel = DELIVERY_ROLES.includes(String(a.role ?? '').toLowerCase()) ? 0 : 1;
        const bDel = DELIVERY_ROLES.includes(String(b.role ?? '').toLowerCase()) ? 0 : 1;
        if (aDel !== bDel) return aDel - bDel;
        return fullName(a).localeCompare(fullName(b));
      });
  }, [staff, liveRiders]);

  const unlinkedDeliveryStaff = useMemo(
    () => unlinkedStaff.filter((m) => DELIVERY_ROLES.includes(String(m.role ?? '').toLowerCase())),
    [unlinkedStaff],
  );

  const rows: RiderRow[] = useMemo(() => {
    const recorded = recordedOrderKeys(payouts);
    const liveDeliv = liveDeliveryTickets(orders);

    const source: { rider: FleetRider; name: string; role: string }[] = liveRiders.map((r) => {
      const info = staffById.get(r.staffId);
      return { rider: r, name: info?.name ?? r.staffId, role: info?.role ?? 'rider' };
    });

    return source.map(({ rider, name, role }) => {
      const key = normText(name);
      const riderOrders = liveDeliv.filter((o) => normText(String(o.riderName ?? '')) === key);
      const onRoad = riderOrders.filter((o) => typeof o.completedAt !== 'number').length;
      const sla = computeSlaStats(riderOrders);
      const codHandled = riderOrders.reduce((s, o) => s + codCashOf(o), 0);
      const orderValueHandled = riderOrders.reduce((s, o) => s + Number(o.total ?? 0), 0);
      const unrecorded = deliveredTicketsFor(name, orders, recorded);
      const recentOrders = [...riderOrders].sort((a, b) => b.createdAt - a.createdAt).slice(0, 15);
      const riderPayouts = payouts.filter((p) => p.staffId === rider.staffId || normText(p.riderName) === key);

      return {
        rider,
        name,
        role,
        onRoad,
        completedTotal: sla.completed,
        onTimePct: sla.onTimePct,
        avgMin: sla.avgMin,
        codHandled,
        orderValueHandled,
        unrecordedCount: unrecorded.length,
        unrecordedPaisa: unrecorded.length * rider.ratePaisa,
        recentOrders,
        riderPayouts,
      };
    });
  }, [liveRiders, orders, payouts, staffById]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (statusFilter === 'active' && !r.rider.active) return false;
      if (statusFilter === 'inactive' && r.rider.active) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.role.toLowerCase().includes(q) ||
        (r.rider.licensePlate ?? '').toLowerCase().includes(q) ||
        VEHICLE_LABEL[r.rider.vehicleType].toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => b.unrecordedPaisa - a.unrecordedPaisa);
  }, [rows, search, statusFilter]);

  const kpis = useMemo(() => {
    const activeCount = rows.filter((r) => r.rider.active).length;
    const onRoadRiders = rows.filter((r) => r.onRoad > 0).length;
    const availableRiders = rows.filter((r) => r.rider.active && r.onRoad === 0).length;
    const fleetSla = computeSlaStats(liveDeliveryTickets(orders));
    const codTotal = rows.reduce((s, r) => s + r.codHandled, 0);
    const unrecordedPaisa = rows.reduce((s, r) => s + r.unrecordedPaisa, 0);
    const unrecordedTrips = rows.reduce((s, r) => s + r.unrecordedCount, 0);
    return {
      activeCount,
      totalCount: rows.length,
      onRoadRiders,
      availableRiders,
      fleetSla,
      codTotal,
      unrecordedPaisa,
      unrecordedTrips,
    };
  }, [rows, orders]);

  function openLinkDrawer(preselectStaffId?: string) {
    setEditing(null);
    setStaffId(preselectStaffId ?? unlinkedStaff[0]?.id ?? '');
    setVehicleType('motorcycle');
    setLicensePlate('');
    setRate('150');
    setFormError(null);
    setFormOpen(true);
  }

  function openEditDrawer(rider: FleetRider) {
    setEditing(rider);
    setStaffId(rider.staffId);
    setVehicleType(rider.vehicleType);
    setLicensePlate(rider.licensePlate ?? '');
    setRate(String(fromPaisa(rider.ratePaisa)));
    setFormError(null);
    setFormOpen(true);
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsedRate = Number(rate.trim() === '' ? '0' : rate);
    if (editing) {
      const res = updateRider(editing.staffId, {
        vehicleType,
        licensePlate,
        rate: parsedRate,
      });
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      setFeedback({ tone: 'emerald', text: `Updated ${staffById.get(editing.staffId)?.name ?? 'rider'}.` });
      setFormOpen(false);
      return;
    }

    if (!staffId) {
      setFormError('Select a staff member from the roster first.');
      return;
    }
    const res = linkRider({ staffId, vehicleType, licensePlate, rate: parsedRate });
    if (!res.ok) {
      setFormError(res.error ?? 'Could not link rider.');
      return;
    }
    setFeedback({ tone: 'emerald', text: `Linked ${staffById.get(staffId)?.name ?? 'staff member'} as a fleet rider.` });
    setFormOpen(false);
  }

  function handleToggleActive(row: RiderRow) {
    const res = setRiderActive(row.rider.staffId, !row.rider.active);
    if (!res.ok) {
      setFeedback({ tone: 'red', text: res.error });
      return;
    }
    setFeedback({ tone: 'emerald', text: `${row.name} is now ${row.rider.active ? 'paused' : 'active'}.` });
  }

  function handleUnlink(row: RiderRow) {
    const res = unlinkRider(row.rider.staffId);
    if (!res.ok) {
      setFeedback({ tone: 'red', text: res.error });
      return;
    }
    if (inspectRow?.rider.staffId === row.rider.staffId) setInspectRow(null);
    setFeedback({ tone: 'emerald', text: `Unlinked ${row.name}. Past payout history stays on record.` });
  }

  function handleExportCsv() {
    exportCsv(
      'fleet-riders-scorecard.csv',
      ['Rider', 'Role', 'Vehicle', 'Plate', 'Rate', 'On Road', 'Completed', 'On-Time SLA %', 'Avg Min', 'COD Handled', 'Unsettled Pay', 'Status'],
      filtered.map((r) => [
        r.name,
        r.role,
        VEHICLE_LABEL[r.rider.vehicleType],
        r.rider.licensePlate ?? '',
        fromPaisa(r.rider.ratePaisa),
        r.onRoad,
        r.completedTotal,
        r.onTimePct !== null ? `${r.onTimePct}%` : '—',
        r.avgMin !== null ? r.avgMin : '—',
        r.codHandled,
        fromPaisa(r.unrecordedPaisa),
        r.rider.active ? 'Active' : 'Paused',
      ]),
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card Restaurant ERP KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Fleet Capacity"
          value={`${kpis.activeCount} / ${kpis.totalCount}`}
          delta=""
          positive
          hint={`${kpis.onRoadRiders} on road · ${kpis.availableRiders} available`}
          icon={Users}
        />
        <StatCard
          label={`On-Time SLA (≤${SLA_TARGET_MIN}m)`}
          value={kpis.fleetSla.onTimePct !== null ? `${kpis.fleetSla.onTimePct}%` : '—'}
          delta=""
          positive={kpis.fleetSla.onTimePct === null || kpis.fleetSla.onTimePct >= 85}
          hint={
            kpis.fleetSla.avgMin !== null
              ? `Avg drop ${kpis.fleetSla.avgMin}m across ${kpis.fleetSla.completed} trips`
              : 'No completed drops yet'
          }
          icon={Gauge}
        />
        <StatCard
          label="COD Cash Handled"
          value={fmtRupees(kpis.codTotal)}
          delta=""
          positive
          hint="Cash-on-delivery orders assigned"
          icon={Banknote}
        />
        <StatCard
          label="Unsettled Rider Pay"
          value={fmtPaisa(kpis.unrecordedPaisa)}
          delta=""
          positive={kpis.unrecordedPaisa === 0}
          hint={`${kpis.unrecordedTrips} delivered ${kpis.unrecordedTrips === 1 ? 'drop' : 'drops'} awaiting statement`}
          icon={Wallet}
        />
      </div>

      {feedback && (
        <FleetNotice
          tone={feedback.tone}
          action={
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-xs font-semibold underline opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          }
        >
          {feedback.text}
        </FleetNotice>
      )}

      {!feedback && unlinkedDeliveryStaff.length > 0 && (
        <FleetNotice
          tone="amber"
          action={
            <button
              type="button"
              onClick={() => openLinkDrawer(unlinkedDeliveryStaff[0].id)}
              className="inline-flex items-center gap-1 rounded-md bg-amber-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-950"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Link {fullName(unlinkedDeliveryStaff[0])}
            </button>
          }
        >
          <span className="font-semibold">{unlinkedDeliveryStaff.length}</span> delivery{' '}
          {unlinkedDeliveryStaff.length === 1 ? 'staff member is' : 'staff members are'} on the Staff roster but not
          linked to Fleet yet.
        </FleetNotice>
      )}

      {/* Row 2: ERP Filter & Action Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search rider name, plate, or vehicle..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<FilterSelect
          value={statusFilter}
          onChange={setStatusFilter}
          width="w-[130px]"
          ariaLabel="Filter by status"
          options={[
            { key: 'all', label: 'All Status' },
            { key: 'active', label: 'Active' },
            { key: 'inactive', label: 'Paused' },
          ]}
        />
</SubtabFilters>

        <Button variant="secondary" onClick={handleExportCsv} className="h-9 shrink-0">
          <Download className="h-3.5 w-3.5" />
          Export
        </Button>

        <Button onClick={() => openLinkDrawer()} className="h-9 shrink-0">
          <Plus className="h-4 w-4" />
          Link Rider
        </Button>
      </div>

      {/* Row 3: Rider Performance & Roster ERP Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table data-erp-table="true" className={`w-full min-w-[1040px] border-collapse text-left text-sm${filtered.length === 0 ? ' h-full' : ''}`}>
              <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-50/95 backdrop-blur-sm">
                <tr className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                  <th className="px-4 py-3">Rider</th>
                  <th className="px-4 py-3">Vehicle &amp; Plate</th>
                  <th className="px-4 py-3 text-right">Per-Drop Rate</th>
                  <th className="px-4 py-3">Live Load</th>
                  <th className="px-4 py-3 text-right">SLA &amp; Avg Time</th>
                  <th className="px-4 py-3 text-right">COD Handled</th>
                  <th className="px-4 py-3 text-right">Unsettled Pay</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">
                    <ActionHeaderLabel />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-0 align-middle">
                      <EmptyPanel row title={rows.length === 0 ? 'No riders linked yet' : 'No riders match this filter'} />
                    </td>
                  </tr>
                )}
                {filtered.map((row) => (
                  <tr
                    key={row.rider.staffId}
                    onClick={() => setInspectRow(row)}
                    className="cursor-pointer transition-colors hover:bg-gray-50/80"
                  >
                    <td className="px-4 py-3">
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-gray-900">{row.name}</div>
                        <div className="truncate text-xs capitalize text-gray-500">
                          {row.role} · {row.completedTotal} drops
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-semibold text-gray-900">
                        {VEHICLE_LABEL[row.rider.vehicleType]}
                      </div>
                      <div className="font-mono text-[11px] text-gray-500">
                        {row.rider.licensePlate || 'No plate'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-gray-900">
                      {row.rider.ratePaisa > 0 ? (
                        fmtPaisa(row.rider.ratePaisa)
                      ) : (
                        <span className="text-xs font-medium text-gray-400">Salary only</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {!row.rider.active ? (
                        <span className="text-xs text-gray-400">Off duty</span>
                      ) : row.onRoad > 0 ? (
                        <StatusPill tone="blue">{row.onRoad} on road</StatusPill>
                      ) : (
                        <StatusPill tone="emerald">Available</StatusPill>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {row.onTimePct !== null ? (
                        <div>
                          <span
                            className={`text-xs font-bold ${
                              row.onTimePct >= 85
                                ? 'text-emerald-700'
                                : row.onTimePct >= 65
                                  ? 'text-amber-700'
                                  : 'text-red-600'
                            }`}
                          >
                            {row.onTimePct}% on time
                          </span>
                          <div className="text-[11px] text-gray-400">Avg {row.avgMin}m</div>
                          <div className="ml-auto mt-1 h-1 w-16 overflow-hidden rounded-full bg-gray-100">
                            <div
                              className={`h-full rounded-full ${
                                row.onTimePct >= 85
                                  ? 'bg-emerald-500'
                                  : row.onTimePct >= 65
                                    ? 'bg-amber-500'
                                    : 'bg-red-500'
                              }`}
                              style={{ width: `${row.onTimePct}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400">No trips</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <div className="font-semibold text-gray-900">{fmtRupees(row.codHandled)}</div>
                      <div className="text-[11px] text-gray-400">
                        Total {fmtRupees(row.orderValueHandled)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <div className="font-semibold text-gray-900">{fmtPaisa(row.unrecordedPaisa)}</div>
                      {row.unrecordedCount > 0 && (
                        <div className="text-[11px] text-gray-500">
                          {row.unrecordedCount} {row.unrecordedCount === 1 ? 'drop' : 'drops'}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill tone={row.rider.active ? 'emerald' : 'slate'}>
                        {row.rider.active ? 'Active' : 'Paused'}
                      </StatusPill>
                    </td>
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <ActionCell>
                        <ActionIconBtn label="View scorecard" onClick={() => setInspectRow(row)}>
                          <Eye className="h-3.5 w-3.5" />
                        </ActionIconBtn>
                        <ActionIconBtn label="Edit rider" onClick={() => openEditDrawer(row.rider)}>
                          <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                        </ActionIconBtn>
                        <ActionIconBtn
                          label={row.rider.active ? 'Pause rider' : 'Activate rider'}
                          onClick={() => handleToggleActive(row)}
                        >
                          <Power className="h-3.5 w-3.5" />
                        </ActionIconBtn>
                        <ActionIconBtn label="Unlink rider" tone="danger" onClick={() => handleUnlink(row)}>
                          <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                        </ActionIconBtn>
                      </ActionCell>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
        </div>
      </div>

      {/* Link / Edit Rider Drawer */}
      <Drawer
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit Fleet Rider' : 'Link Staff as Rider'}
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="fleet-rider-form">
              {editing ? 'Save Changes' : 'Link Rider'}
            </Button>
          </div>
        }
      >
        <form id="fleet-rider-form" onSubmit={handleSave} className="space-y-4">
          {formError && <FleetNotice tone="red">{formError}</FleetNotice>}

          <div>
            <FieldLabel>Staff Member</FieldLabel>
            {editing ? (
              <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-semibold text-gray-900">
                {staffById.get(editing.staffId)?.name ?? editing.staffId}
              </div>
            ) : unlinkedStaff.length === 0 ? (
              <FleetNotice tone="amber">
                Every staff member on your roster is already linked, or the roster is empty. Add staff under{' '}
                <strong>Staff</strong> first.
              </FleetNotice>
            ) : (
              <FilterSelect
                value={staffId}
                onChange={setStaffId}
                width="w-full"
                ariaLabel="Select staff member"
                options={unlinkedStaff.map((m) => ({
                  key: m.id,
                  label: `${fullName(m)} (${m.role || 'staff'})`,
                }))}
              />
            )}
          </div>

          <div>
            <FieldLabel>Vehicle Type</FieldLabel>
            <div className="grid grid-cols-2 gap-2">
              {VEHICLE_TYPES.map((v) => {
                const active = vehicleType === v;
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setVehicleType(v)}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-gray-900 bg-gray-900 text-white'
                        : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    <VehicleIcon type={v} />
                    {VEHICLE_LABEL[v]}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <FieldLabel>License Plate (Optional)</FieldLabel>
            <Input value={licensePlate} onChange={(e) => setLicensePlate(e.target.value)} placeholder="e.g. LEA-7421" />
          </div>

          <div>
            <FieldLabel>Per-Delivery Rate</FieldLabel>
            <Input
              type="number"
              min="0"
              step="1"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              placeholder="0 for salary-only"
            />
            <p className="mt-1 text-[11px] text-gray-500">
              Set to 0 for salary-only riders. Record pending payouts before changing a rider&apos;s rate.
            </p>
          </div>
        </form>
      </Drawer>

      {/* Rider ERP Scorecard Drawer */}
      <Drawer
        open={Boolean(inspectRow)}
        onClose={() => setInspectRow(null)}
        title={inspectRow ? `${inspectRow.name} — Scorecard` : 'Rider Scorecard'}
        width="w-[480px]"
      >
        {inspectRow && (
          <div className="space-y-5">
            <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50/70 p-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gray-900 text-sm font-bold text-white">
                  {initialsOf(inspectRow.name)}
                </div>
                <div>
                  <div className="text-sm font-bold text-gray-900">{inspectRow.name}</div>
                  <div className="text-xs text-gray-500">
                    {VEHICLE_LABEL[inspectRow.rider.vehicleType]} · {inspectRow.rider.licensePlate || 'No plate'} ·{' '}
                    {fmtPaisa(inspectRow.rider.ratePaisa)}/drop
                  </div>
                </div>
              </div>
              <StatusPill tone={inspectRow.rider.active ? 'emerald' : 'slate'}>
                {inspectRow.rider.active ? 'Active' : 'Paused'}
              </StatusPill>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-gray-200 p-3">
                <div className="text-[11px] font-medium text-gray-500">On-Time SLA (≤{SLA_TARGET_MIN}m)</div>
                <div className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {inspectRow.onTimePct !== null ? `${inspectRow.onTimePct}%` : '—'}
                </div>
                <div className="text-[11px] text-gray-400">
                  {inspectRow.avgMin !== null ? `Avg ${inspectRow.avgMin} min/drop` : 'No completed trips'}
                </div>
              </div>
              <div className="rounded-lg border border-gray-200 p-3">
                <div className="text-[11px] font-medium text-gray-500">COD Cash Handled</div>
                <div className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {fmtRupees(inspectRow.codHandled)}
                </div>
                <div className="text-[11px] text-gray-400">
                  Order value {fmtRupees(inspectRow.orderValueHandled)}
                </div>
              </div>
              <div className="rounded-lg border border-gray-200 p-3">
                <div className="text-[11px] font-medium text-gray-500">Completed Trips</div>
                <div className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {inspectRow.completedTotal}
                </div>
                <div className="text-[11px] text-gray-400">{inspectRow.onRoad} currently on road</div>
              </div>
              <div className="rounded-lg border border-gray-200 p-3">
                <div className="text-[11px] font-medium text-gray-500">Unsettled Earnings</div>
                <div className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {fmtPaisa(inspectRow.unrecordedPaisa)}
                </div>
                <div className="text-[11px] text-gray-400">{inspectRow.unrecordedCount} unrecorded drops</div>
              </div>
            </div>

            <div>
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-gray-500">
                Recent Delivery Tickets ({inspectRow.recentOrders.length})
              </h4>
              {inspectRow.recentOrders.length === 0 ? (
                <p className="rounded-lg border border-dashed border-gray-200 p-4 text-center text-xs text-gray-500">
                  No delivery tickets assigned to this rider yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {inspectRow.recentOrders.map((o) => {
                    const done = typeof o.completedAt === 'number';
                    const mins = orderDurationMin(o);
                    const mode = paymentModeOf(o);
                    return (
                      <div key={`${o.orderNumber}-${o.createdAt}`} className="rounded-lg border border-gray-200 p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-gray-900">Order #{o.orderNumber}</span>
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-700">
                              {mode}
                            </span>
                            <StatusPill tone={!done ? 'blue' : mins <= SLA_TARGET_MIN ? 'emerald' : 'amber'}>
                              {!done ? `On Road · ${mins}m` : mins <= SLA_TARGET_MIN ? `On Time · ${mins}m` : `Late · ${mins}m`}
                            </StatusPill>
                          </div>
                        </div>
                        <div className="mt-1 truncate text-gray-600">{o.deliveryAddress || 'No address recorded'}</div>
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-gray-400">
                          <span>{fmtDateTime(o.createdAt)}</span>
                          <span className="font-semibold tabular-nums text-gray-800">
                            Order {fmtRupees(Number(o.total ?? 0))} · Fee {fmtRupees(Number(o.deliveryFee ?? 0))}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {inspectRow.riderPayouts.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-gray-500">
                  Payout Statements ({inspectRow.riderPayouts.length})
                </h4>
                <div className="space-y-1.5">
                  {inspectRow.riderPayouts.slice(0, 6).map((st) => (
                    <div
                      key={st.id}
                      className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2 text-xs"
                    >
                      <div>
                        <div className="font-mono font-semibold text-gray-800">{st.id}</div>
                        <div className="text-[11px] text-gray-400">
                          {st.count} drops · {fmtDateTime(st.recordedAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold tabular-nums text-gray-900">{fmtPaisa(st.paisa)}</span>
                        <StatusPill tone={st.status === 'paid' ? 'emerald' : 'amber'}>
                          {st.status === 'paid' ? 'Paid' : 'Recorded'}
                        </StatusPill>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}

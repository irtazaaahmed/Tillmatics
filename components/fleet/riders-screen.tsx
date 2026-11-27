'use client';

import { useMemo, useState } from 'react';
import {
  Bike,
  Car,
  PackageCheck,
  Plus,
  Truck,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  DELIVERY_ROLES,
  linkRider,
  setRiderActive,
  unlinkRider,
  updateRider,
  useFleetRiders,
  VEHICLE_LABEL,
  VEHICLE_TYPES,
  type FleetRider,
  type VehicleType,
} from '@/lib/fleet-rider-store';
import {
  deliveryFeePaisa,
  deliveredTicketsFor,
  pendingForRider,
  useRiderPayouts,
} from '@/lib/rider-payout-store';
import { usePosOrders, formatMoney } from '@/lib/pos-store';
import { useStaff } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
import { fromPaisa } from '@/lib/expense-claim-store';
import { cn } from '@/lib/utils';

/** Nothing on this screen is stored as a counter. Deliveries, fees and pending
 *  pay are computed from real POS delivery tickets on every render, using the
 *  ONE attribution rule in lib/rider-payout-store — so this table and the
 *  Payouts tab can never disagree about who rode what. */
function RiderRow({
  rider,
  name,
  role,
  orders,
  payouts,
  onToggle,
  onUnlink,
}: {
  rider: FleetRider;
  name: string;
  role: string;
  orders: ReturnType<typeof usePosOrders>;
  payouts: ReturnType<typeof useRiderPayouts>['payouts'];
  onToggle: () => void;
  onUnlink: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [draft, setDraft] = useState({
    vehicleType: rider.vehicleType,
    licensePlate: rider.licensePlate ?? '',
    rate: String(fromPaisa(rider.ratePaisa)),
  });
  const [saveError, setSaveError] = useState<string | null>(null);

  const delivered = useMemo(
    () => deliveredTicketsFor(name, orders, new Set()),
    [name, orders],
  );
  const pending = useMemo(() => pendingForRider(rider, orders, payouts), [rider, orders, payouts]);
  const feesPaisa = delivered.reduce((s, o) => s + deliveryFeePaisa(o), 0);
  const last = delivered.reduce((m, o) => Math.max(m, o.completedAt ?? 0), 0);
  const shownRole = role === 'rider' || role === 'driver' ? role : `${role} · rides out`;

  return (
    <tr className={cn(TABLE_ROW, !rider.active && 'opacity-60')}>
      <td className={cn(TABLE_CELL, 'font-semibold text-foreground')}>
        {name}
        <p className="mt-0.5 text-[10.5px] font-normal normal-case tracking-normal text-muted-foreground">{shownRole}</p>
      </td>
      <td className={TABLE_CELL}>
        {editing ? (
          <div className="flex flex-col gap-1.5">
            <select
              aria-label={`Vehicle for ${name}`}
              value={draft.vehicleType}
              onChange={(e) => setDraft((d) => ({ ...d, vehicleType: e.target.value as VehicleType }))}
              className={cn(FIELD, 'w-full')}
            >
              {VEHICLE_TYPES.map((v) => (
                <option key={v} value={v}>{VEHICLE_LABEL[v]}</option>
              ))}
            </select>
            <input
              aria-label={`License plate for ${name}`}
              value={draft.licensePlate}
              onChange={(e) => setDraft((d) => ({ ...d, licensePlate: e.target.value }))}
              placeholder="Plate (optional)"
              className={cn(FIELD, 'w-full')}
            />
          </div>
        ) : (
          <>
            <p className="flex items-center gap-1.5 text-foreground">
              {rider.vehicleType === 'bicycle' ? <Bike className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> : rider.vehicleType === 'car' || rider.vehicleType === 'van' ? <Car className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> : <Truck className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
              {VEHICLE_LABEL[rider.vehicleType]}
            </p>
            <p className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">{rider.licensePlate ?? 'no plate recorded'}</p>
          </>
        )}
      </td>
      <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>
        {editing ? (
          <input
            aria-label={`Per-delivery rate for ${name}`}
            value={draft.rate}
            onChange={(e) => setDraft((d) => ({ ...d, rate: e.target.value }))}
            inputMode="decimal"
            className={cn(FIELD, 'w-24 text-right')}
          />
        ) : (
          <>
            {formatMoney(fromPaisa(rider.ratePaisa), true)}
            <p className="mt-0.5 text-[10px] text-muted-foreground">per delivery</p>
          </>
        )}
      </td>
      <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')}>{delivered.length}</td>
      <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')} title="Sum of the deliveryFee actually charged on this rider's delivered tickets">
        {formatMoney(fromPaisa(feesPaisa))}
      </td>
      <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums')}>
        <span title="Delivered tickets not yet on a payout, at today's rate. Record the payout before changing the rate to lock the amount.">
          {formatMoney(fromPaisa(pending.paisa))}
        </span>
        <p className="mt-0.5 text-[10px] font-normal text-muted-foreground">{pending.count} unpaid {pending.count === 1 ? 'drop' : 'drops'}</p>
      </td>
      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>
        {last ? new Date(last).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) : '—'}
      </td>
      <td className={TABLE_CELL}>
        <div className="flex flex-wrap items-center gap-1.5">
          {rider.active ? <StatusChip tone="good" label="Linked" /> : <StatusChip tone="idle" label="Off duty list" />}
          {editing ? (
            <>
              <button
                type="button"
                className={cn(BTN_PRIMARY, 'h-7 px-2 text-[11px]')}
                onClick={() => {
                  const out = updateRider(rider.staffId, {
                    vehicleType: draft.vehicleType,
                    licensePlate: draft.licensePlate,
                    rate: Number.parseFloat(draft.rate.replace(/,/g, '')),
                  });
                  if (!out.ok) setSaveError(out.error ?? 'That edit was refused.');
                  else setEditing(false);
                }}
              >
                Save
              </button>
              <button type="button" className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} onClick={() => { setEditing(false); setSaveError(null); }}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button type="button" className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} onClick={onToggle}>
                {rider.active ? 'Deactivate' : 'Reactivate'}
              </button>
              {confirmRemove ? (
                <>
                  <button type="button" className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white" onClick={onUnlink}>
                    Confirm unlink
                  </button>
                  <button type="button" className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} onClick={() => setConfirmRemove(false)}>
                    Keep
                  </button>
                </>
              ) : (
                <button type="button" className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} onClick={() => { setDraft({ vehicleType: rider.vehicleType, licensePlate: rider.licensePlate ?? '', rate: String(fromPaisa(rider.ratePaisa)) }); setSaveError(null); setEditing(true); }}>
                  Edit
                </button>
              )}
              {!confirmRemove && (
                <button type="button" className="px-1 text-[11px] text-red-600 hover:underline" onClick={() => setConfirmRemove(true)}>
                  Unlink
                </button>
              )}
            </>
          )}
          {saveError && <p className="w-full text-[10.5px] text-red-700 dark:text-red-300">{saveError}</p>}
        </div>
      </td>
    </tr>
  );
}

export default function RidersScreen() {
  const { riders } = useFleetRiders();
  const { payouts } = useRiderPayouts();
  const staff = useStaff();
  const orders = usePosOrders();

  const [form, setForm] = useState({ staffId: '', vehicleType: 'motorcycle' as string, licensePlate: '', rate: '' });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const unlinkedDeliveryStaff = useMemo(
    () => staff.filter((s) => (DELIVERY_ROLES as readonly string[]).includes(s.role) && !riders.some((r) => r.staffId === s.id)),
    [staff, riders],
  );
  const deliveryTickets = useMemo(() => orders.filter((o) => o.orderType === 'delivery'), [orders]);
  const pendingTotal = useMemo(
    () => riders.reduce((s, r) => s + pendingForRider(r, orders, payouts).paisa, 0),
    [riders, orders, payouts],
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const out = linkRider({
      staffId: form.staffId,
      vehicleType: form.vehicleType,
      licensePlate: form.licensePlate,
      rate: Number.parseFloat(form.rate.replace(/,/g, '')),
    });
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'That rider was not linked.' });
    const m = staffById.get(out.rider!.staffId);
    setFeedback({ kind: 'ok', text: `${m ? fullName(m) : out.rider!.staffId} is now in the register. Their deliveries on the till will start accruing here.` });
    setForm((f) => ({ ...f, staffId: '', licensePlate: '', rate: '' }));
  }

  const columns: TableColumn[] = [
    { label: 'Rider', width: 150 },
    { label: 'Vehicle', width: 150 },
    { label: 'Rate', width: 110, align: 'right' },
    { label: 'Deliveries', width: 90, align: 'right' },
    { label: 'Fees collected', width: 120, align: 'right' },
    { label: 'Pending payout', width: 140, align: 'right' },
    { label: 'Last drop', width: 90 },
    { label: 'Manage', width: 210 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Riders linked" value={riders.length} hint="Staff members on the delivery register, not extra person records" icon={Users} />
        <Metric
          label="Awaiting linking"
          value={unlinkedDeliveryStaff.length}
          hint={unlinkedDeliveryStaff.length ? `${unlinkedDeliveryStaff.map((s) => fullName(s)).join(', ')} have a delivery role but no rider row` : 'Every rider-role staff member is linked'}
          icon={UserPlus}
          tone={unlinkedDeliveryStaff.length ? 'warn' : 'good'}
        />
        <Metric
          label="Delivery tickets"
          value={deliveryTickets.length}
          hint="orderType 'delivery' tickets the till has actually punched"
          icon={PackageCheck}
        />
        <Metric
          label="Pending payouts"
          value={formatMoney(fromPaisa(pendingTotal))}
          hint="Delivered but unrecorded drops × each rider's current rate"
          icon={Wallet}
          tone={pendingTotal ? 'warn' : 'good'}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Panel
            title="Rider register"
            subtitle="One row per staff member. Delivery counts and money are computed live from POS tickets — nothing here is stored, so nothing can drift from the orders."
            className="min-h-0 flex-1"
          >
            {riders.length === 0 ? (
              <EmptyState
                icon={Users}
                title="No riders linked yet"
                description={
                  unlinkedDeliveryStaff.length
                    ? <>Link the delivery staff the roster already has — {unlinkedDeliveryStaff.map((s) => fullName(s)).join(', ')} — and set what each earns per drop. Until a rider is linked, their delivered tickets on the till will not show up under Fleet.</>
                    : 'A rider is a staff member: add them under Staff ▸ Team first, then link them here with a vehicle and a per-delivery rate. Nothing is seeded — an empty register means no one has been set up to ride yet.'
                }
              />
            ) : (
              <Table columns={columns} caption="Rider register" ariaLabel="Rider register">
                {riders.map((r) => {
                  const m = staffById.get(r.staffId);
                  return (
                    <RiderRow
                      key={r.staffId}
                      rider={r}
                      name={m ? fullName(m) : `${r.staffId} (off roster)`}
                      role={m?.role ?? 'unknown'}
                      orders={orders}
                      payouts={payouts}
                      onToggle={() => setRiderActive(r.staffId, !r.active)}
                      onUnlink={() => unlinkRider(r.staffId)}
                    />
                  );
                })}
              </Table>
            )}
          </Panel>
          <Toolbar className="justify-between">
            <p className="text-[11px] text-muted-foreground">
              Attribution rule: a delivered ticket belongs to a rider when the till's rider name matches the roster full name (case- and space-insensitive).
            </p>
            <p className="text-[11px] text-muted-foreground">{riders.filter((r) => r.active).length} active / {riders.length} linked</p>
          </Toolbar>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel title="Link a rider" subtitle="Picks a real staff member — this never creates one.">
            <form onSubmit={submit} className="flex flex-col gap-3 p-4">
              <div>
                <label htmlFor="fr-staff" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Staff member
                </label>
                <select id="fr-staff" value={form.staffId} onChange={(e) => setForm((f) => ({ ...f, staffId: e.target.value }))} className={cn(FIELD, 'w-full')}>
                  <option value="">Who rides for us…</option>
                  {staff
                    .filter((s) => !riders.some((r) => r.staffId === s.id))
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {fullName(s)} · {s.role}
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="fr-vehicle" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Vehicle
                  </label>
                  <select id="fr-vehicle" value={form.vehicleType} onChange={(e) => setForm((f) => ({ ...f, vehicleType: e.target.value }))} className={cn(FIELD, 'w-full')}>
                    {VEHICLE_TYPES.map((v) => (
                      <option key={v} value={v}>{VEHICLE_LABEL[v]}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="fr-plate" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Plate <span className="font-normal normal-case">(optional)</span>
                  </label>
                  <input id="fr-plate" value={form.licensePlate} onChange={(e) => setForm((f) => ({ ...f, licensePlate: e.target.value }))} className={cn(FIELD, 'w-full')} autoComplete="off" />
                </div>
              </div>
              <div>
                <label htmlFor="fr-rate" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Per-delivery rate
                </label>
                <input
                  id="fr-rate"
                  value={form.rate}
                  onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0 = salary only, no per-drop pay"
                  className={cn(FIELD, 'w-full tabular-nums')}
                />
              </div>
              <button type="submit" disabled={!form.staffId} className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Link rider
              </button>
            </form>
          </Panel>
          <p className="px-1 pb-1 text-[10.5px] leading-relaxed text-muted-foreground">
            There is no "online right now" here on purpose: nothing in this app receives a GPS feed from a rider's phone, so a live-status
            column would be decoration, not information. Unlinking a rider keeps their payout history — only future tickets stop accruing.
          </p>
        </Scroll>
      </div>

      <p role="status" aria-live="polite" className="min-h-[16px] shrink-0 text-[11px] leading-relaxed">
        {feedback && (
          <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>{feedback.text}</span>
        )}
      </p>
    </div>
  );
}

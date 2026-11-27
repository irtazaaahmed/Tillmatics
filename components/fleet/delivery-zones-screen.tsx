'use client';

import { useMemo, useState } from 'react';
import { ExternalLink, MapPinned, Plus, Radar, TriangleAlert } from 'lucide-react';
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
  addZone,
  removeZone,
  setBase,
  setZoneActive,
  updateZone,
  useDeliveryZones,
  zoneUsage,
  type DeliveryZone,
} from '@/lib/delivery-zones-store';
import { usePosOrders, formatMoney } from '@/lib/pos-store';
import { fromPaisa } from '@/lib/expense-claim-store';
import { cn } from '@/lib/utils';

const Label = ({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) => (
  <label htmlFor={htmlFor} className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
    {children}
  </label>
);

/** Zone fees are configuration — a seller decides them, so they persist. Usage
 *  is NOT: orders matched, fees charged and coverage are computed live from the
 *  till's delivery tickets by address-keyword match, the only real link an
 *  order carries to a zone. */
function ZoneRow({
  zone,
  count,
  chargedPaisa,
  deliveredCount,
  onToggle,
  onRemove,
}: {
  zone: DeliveryZone;
  count: number;
  chargedPaisa: number;
  deliveredCount: number;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const avgPaisa = count ? Math.round(chargedPaisa / count) : null;
  const offFee = avgPaisa !== null && avgPaisa !== zone.feePaisa;
  return (
    <tr className={cn(TABLE_ROW, !zone.active && 'opacity-60')}>
      <td className={cn(TABLE_CELL, 'font-semibold text-foreground')}>
        <p className="truncate">{zone.name}</p>
        <div className="mt-1 flex flex-wrap gap-1">
          {zone.keywords.map((k) => (
            <span key={k} className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground" title="An order lands here when its delivery address contains this fragment">
              {k}
            </span>
          ))}
        </div>
      </td>
      <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')}>{formatMoney(fromPaisa(zone.feePaisa))}</td>
      <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>
        {count}
        <p className="mt-0.5 text-[10px] text-muted-foreground">{deliveredCount} delivered</p>
      </td>
      <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')} title="Sum of the deliveryFee the till actually charged on this zone's tickets">
        {formatMoney(fromPaisa(chargedPaisa))}
      </td>
      <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>
        {avgPaisa === null ? (
          <span className="text-muted-foreground">—</span>
        ) : offFee ? (
          <span className="font-semibold text-amber-700 dark:text-amber-300" title={`Charged ${formatMoney(fromPaisa(avgPaisa))} on average, config says ${formatMoney(fromPaisa(zone.feePaisa))} — the till is not following the table`}>
            {formatMoney(fromPaisa(avgPaisa), true)}
          </span>
        ) : (
          <span className="text-emerald-700 dark:text-emerald-300">{formatMoney(fromPaisa(avgPaisa), true)}</span>
        )}
      </td>
      <td className={TABLE_CELL}>
        <div className="flex flex-wrap items-center gap-1.5">
          {zone.active ? <StatusChip tone="good" label="Active" /> : <StatusChip tone="idle" label="Paused" />}
          <button type="button" className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} onClick={onToggle}>
            {zone.active ? 'Pause' : 'Resume'}
          </button>
          {confirmRemove ? (
            <>
              <button type="button" className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white" onClick={onRemove}>
                Confirm remove
              </button>
              <button type="button" className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} onClick={() => setConfirmRemove(false)}>
                Keep
              </button>
            </>
          ) : (
            <button type="button" className="px-1 text-[11px] text-red-600 hover:underline" onClick={() => setConfirmRemove(true)}>
              Remove
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

export default function DeliveryZonesScreen() {
  const { base, zones } = useDeliveryZones();
  const orders = usePosOrders();

  const [form, setForm] = useState({ name: '', fee: '', keywords: '', radiusKm: '' });
  const [baseForm, setBaseForm] = useState({ name: base?.name ?? '', lat: base?.lat != null ? String(base.lat) : '', lng: base?.lng != null ? String(base.lng) : '' });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  const usage = useMemo(() => zoneUsage(orders, zones), [orders, zones]);
  const matchedCount = usage.rows.reduce((s, r) => s + r.count, 0);
  const coveragePct = usage.liveTotal ? Math.round((matchedCount / usage.liveTotal) * 100) : null;

  function submitZone(e: React.FormEvent) {
    e.preventDefault();
    const out = addZone({
      name: form.name,
      fee: Number.parseFloat(form.fee.replace(/,/g, '')),
      keywords: form.keywords.split(/[,;]/),
      radiusKm: form.radiusKm.trim() ? Number.parseFloat(form.radiusKm) : null,
    });
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'That zone was not added.' });
    setFeedback({ kind: 'ok', text: `Zone "${out.zone!.name}" added. Orders whose delivery address matches its keywords will start landing here.` });
    setForm((f) => ({ ...f, name: '', fee: '', keywords: '', radiusKm: '' }));
  }

  function submitBase(e: React.FormEvent) {
    e.preventDefault();
    const out = setBase({
      name: baseForm.name,
      lat: Number.parseFloat(baseForm.lat),
      lng: Number.parseFloat(baseForm.lng),
    });
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'The base location was not saved.' });
    setFeedback({ kind: 'ok', text: 'Base saved — Fleet ▸ Map can centre on the kitchen now, and zone rings land on real ground.' });
  }

  const columns: TableColumn[] = [
    { label: 'Zone', width: 200 },
    { label: 'Fee', width: 100, align: 'right' },
    { label: 'Orders', width: 100, align: 'right' },
    { label: 'Charged', width: 110, align: 'right' },
    { label: 'Avg charged', width: 116, align: 'right' },
    { label: 'Manage', width: 220 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Zones configured" value={zones.length} hint={zones.filter((z) => z.active).length + ' active'} icon={MapPinned} />
        <Metric
          label="Delivery orders zoned"
          value={coveragePct === null ? '—' : `${coveragePct}%`}
          hint={`${matchedCount} of ${usage.liveTotal} live delivery tickets matched a zone by address keyword`}
          icon={Radar}
          tone={coveragePct === null ? 'neutral' : coveragePct >= 80 ? 'good' : coveragePct > 0 ? 'warn' : 'bad'}
        />
        <Metric
          label="Outside zones"
          value={usage.outside.count}
          hint={usage.outside.count ? 'Delivered to addresses no keyword claims — add keywords, or accept them as unzoned' : 'Every delivery address matches a zone'}
          icon={TriangleAlert}
          tone={usage.outside.count ? 'warn' : 'good'}
        />
        <Metric
          label="Fees charged on deliveries"
          value={formatMoney(fromPaisa(usage.liveChargedPaisa))}
          hint="Sum of the deliveryFee the till stamped on live delivery tickets — what customers actually paid"
          icon={ExternalLink}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar className="justify-between">
            <p className="text-[11px] text-muted-foreground">
              Usage is computed from real orders, never stored: a ticket joins a zone when its delivery address contains one of the zone's keywords (longest match wins).
            </p>
            <p className="text-[11px] tabular-nums text-muted-foreground">{zones.length} zone{zones.length === 1 ? '' : 's'} · {usage.liveTotal} live delivery ticket{usage.liveTotal === 1 ? '' : 's'}</p>
          </Toolbar>

          <Panel
            title="Zone fee table"
            subtitle={'The fee is what you charge; "Avg charged" is what the till actually stamped. A gap between the two is a punch-discipline problem worth seeing.'}
            className="min-h-0 flex-1"
          >
            {zones.length === 0 ? (
              <EmptyState
                icon={MapPinned}
                title="No zones defined yet"
                description="Add the areas you deliver to, the fee each carries, and a keyword from the addresses in that area (e.g. “DHA”). Existing delivery orders immediately show usage against them — the table reads the till's history, so nothing needs seeding. Until then the Map tab has no rings to draw."
              />
            ) : (
              <Table columns={columns} caption="Delivery zones and their usage" ariaLabel="Delivery zones">
                {usage.rows.map((r) => (
                  <ZoneRow
                    key={r.zone.id}
                    zone={r.zone}
                    count={r.count}
                    chargedPaisa={r.chargedPaisa}
                    deliveredCount={r.deliveredCount}
                    onToggle={() => setZoneActive(r.zone.id, !r.zone.active)}
                    onRemove={() => removeZone(r.zone.id)}
                  />
                ))}
              </Table>
            )}
          </Panel>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel title="Add a zone" subtitle="Name, fee, and the address fragments that identify it.">
            <form onSubmit={submitZone} className="flex flex-col gap-3 p-4">
              <div>
                <Label htmlFor="zn-name">Zone name</Label>
                <input id="zn-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="DHA Phase 5" className={cn(FIELD, 'w-full')} autoComplete="off" />
              </div>
              <div>
                <Label htmlFor="zn-fee">Delivery fee</Label>
                <input id="zn-fee" value={form.fee} onChange={(e) => setForm((f) => ({ ...f, fee: e.target.value }))} inputMode="decimal" placeholder="e.g. 250 — 0 for free" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
              </div>
              <div>
                <Label htmlFor="zn-keywords">Address keywords</Label>
                <input
                  id="zn-keywords"
                  value={form.keywords}
                  onChange={(e) => setForm((f) => ({ ...f, keywords: e.target.value }))}
                  placeholder="comma-separated, e.g. dha, phase 5"
                  className={cn(FIELD, 'w-full')}
                  autoComplete="off"
                />
                <p className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground">
                  An order's delivery address containing any one of these puts it in this zone. At least one is required — a zone with no
                  keyword can never claim an order, so it is refused, not warned about.
                </p>
              </div>
              <div>
                <Label htmlFor="zn-radius">Map radius in km <span className="font-normal normal-case">(optional, for the Map tab)</span></Label>
                <input id="zn-radius" value={form.radiusKm} onChange={(e) => setForm((f) => ({ ...f, radiusKm: e.target.value }))} inputMode="decimal" placeholder="blank = no ring drawn" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
              </div>
              <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add zone
              </button>
            </form>
          </Panel>

          <Panel
            title="Base location"
            subtitle="Where the kitchen physically is. The Map tab refuses to invent coordinates, so the map stays empty until you set this."
          >
            <form onSubmit={submitBase} className="flex flex-col gap-3 p-4">
              <div>
                <Label htmlFor="zb-name">Name</Label>
                <input id="zb-name" value={baseForm.name} onChange={(e) => setBaseForm((f) => ({ ...f, name: e.target.value }))} placeholder="Main Kitchen" className={cn(FIELD, 'w-full')} autoComplete="off" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="zb-lat">Latitude</Label>
                  <input id="zb-lat" value={baseForm.lat} onChange={(e) => setBaseForm((f) => ({ ...f, lat: e.target.value }))} inputMode="decimal" placeholder="31.5204" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="zb-lng">Longitude</Label>
                  <input id="zb-lng" value={baseForm.lng} onChange={(e) => setBaseForm((f) => ({ ...f, lng: e.target.value }))} inputMode="decimal" placeholder="74.3587" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
                </div>
              </div>
              <button type="submit" disabled={!baseForm.name.trim() || !baseForm.lat.trim() || !baseForm.lng.trim()} className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <MapPinned className="h-3.5 w-3.5" aria-hidden="true" /> {base ? 'Update base' : 'Save base location'}
              </button>
              {base && (
                <p className="text-[10.5px] text-muted-foreground">
                  Saved: {base.name} at {base.lat.toFixed(5)}, {base.lng.toFixed(5)}
                </p>
              )}
            </form>
          </Panel>

          <p className="px-1 pb-1 text-[10.5px] leading-relaxed text-muted-foreground">
            A zone fee here changes nothing on past orders — it is the price list going forward. What the till actually charged lives on
            the tickets themselves and is compared against this table, never overwritten by it.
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

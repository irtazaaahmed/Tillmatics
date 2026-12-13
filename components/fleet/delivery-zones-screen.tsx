'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

import { useMemo, useState } from 'react';
import { AlertCircle,
  Banknote,
  Crosshair,
  Download,
  MapPin,
  Pencil,
  Percent,
  Plus,
  Power,
  Radar,
  Search } from 'lucide-react';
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
import { RING_COLORS } from '@/components/fleet/delivery-map';
import {
  addZone,
  matchZone,
  removeZone,
  setBase,
  setZoneActive,
  updateZone,
  useDeliveryZones,
  zoneUsage,
  type DeliveryZone,
} from '@/lib/delivery-zones-store';
import { normText } from '@/lib/rider-payout-store';
import { usePosOrders } from '@/lib/pos-store';
import { fromPaisa } from '@/lib/expense-claim-store';
import {
  FleetNotice,
  StatusPill,
  exportCsv,
  fmtPaisa,
} from '@/components/fleet/fleet-ui';

export default function DeliveryZonesScreen() {
  const { base: liveBase, zones: liveZones } = useDeliveryZones();
  const liveOrders = usePosOrders();

  const base = liveBase;
  const zones = liveZones;
  const orders = liveOrders;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [testAddress, setTestAddress] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'emerald' | 'red'; text: string } | null>(null);

  const [zoneOpen, setZoneOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<DeliveryZone | null>(null);
  const [zName, setZName] = useState('');
  const [zFee, setZFee] = useState('150');
  const [zKeywords, setZKeywords] = useState('');
  const [zRadius, setZRadius] = useState('');
  const [zoneError, setZoneError] = useState<string | null>(null);

  const [baseOpen, setBaseOpen] = useState(false);
  const [bName, setBName] = useState('');
  const [bLat, setBLat] = useState('');
  const [bLng, setBLng] = useState('');
  const [baseError, setBaseError] = useState<string | null>(null);

  const usage = useMemo(() => zoneUsage(orders, zones), [orders, zones]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = usage.rows.filter((r) => {
      if (statusFilter === 'active' && !r.zone.active) return false;
      if (statusFilter === 'inactive' && r.zone.active) return false;
      if (!q) return true;
      return (
        r.zone.name.toLowerCase().includes(q) ||
        r.zone.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => b.count - a.count);
  }, [usage.rows, search, statusFilter]);

  const testedMatch = useMemo(() => {
    const raw = testAddress.trim();
    if (!raw) return null;
    const zone = matchZone(raw, zones);
    if (!zone) return { zone: null, keyword: null };
    const norm = normText(raw);
    const matchedKw =
      [...zone.keywords]
        .sort((a, b) => b.length - a.length)
        .find((k) => norm.includes(k)) ?? null;
    return { zone, keyword: matchedKw };
  }, [testAddress, zones]);

  const activeZonesCount = zones.filter((z) => z.active).length;
  const matchedOrdersCount = usage.liveTotal - usage.outside.count;
  const coveragePct = usage.liveTotal > 0 ? Math.round((matchedOrdersCount / usage.liveTotal) * 100) : null;
  const avgFeePaisa = usage.liveTotal > 0 ? Math.round(usage.liveChargedPaisa / usage.liveTotal) : 0;

  function openAddZone() {
    setEditingZone(null);
    setZName('');
    setZFee('150');
    setZKeywords('');
    setZRadius('');
    setZoneError(null);
    setZoneOpen(true);
  }

  function openEditZone(zone: DeliveryZone) {
    setEditingZone(zone);
    setZName(zone.name);
    setZFee(String(fromPaisa(zone.feePaisa)));
    setZKeywords(zone.keywords.join(', '));
    setZRadius(zone.radiusKm !== null ? String(zone.radiusKm) : '');
    setZoneError(null);
    setZoneOpen(true);
  }

  function handleSaveZone(e: React.FormEvent) {
    e.preventDefault();
    setZoneError(null);
    const keywords = zKeywords
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const fee = Number(zFee.trim() === '' ? '0' : zFee);
    const radiusKm = zRadius.trim() === '' ? null : Number(zRadius);

    if (editingZone) {
      const res = updateZone(editingZone.id, { name: zName, fee, keywords, radiusKm });
      if (!res.ok) {
        setZoneError(res.error);
        return;
      }
      setFeedback({ tone: 'emerald', text: `Updated zone "${zName.trim()}".` });
      setZoneOpen(false);
      return;
    }

    const res = addZone({ name: zName, fee, keywords, radiusKm });
    if (!res.ok) {
      setZoneError(res.error ?? 'Could not add zone.');
      return;
    }
    setFeedback({ tone: 'emerald', text: `Added delivery zone "${zName.trim()}".` });
    setZoneOpen(false);
  }

  function handleToggleZone(zone: DeliveryZone) {
    const res = setZoneActive(zone.id, !zone.active);
    if (!res.ok) {
      setFeedback({ tone: 'red', text: res.error });
      return;
    }
    setFeedback({ tone: 'emerald', text: `Zone "${zone.name}" is now ${zone.active ? 'paused' : 'active'}.` });
  }

  function handleRemoveZone(zone: DeliveryZone) {
    const res = removeZone(zone.id);
    if (!res.ok) {
      setFeedback({ tone: 'red', text: res.error });
      return;
    }
    setFeedback({ tone: 'emerald', text: `Removed zone "${zone.name}".` });
  }

  function openBaseDrawer(lat?: number, lng?: number) {
    setBName(liveBase?.name ?? 'Main Kitchen');
    setBLat(lat !== undefined ? lat.toFixed(5) : liveBase ? String(liveBase.lat) : '');
    setBLng(lng !== undefined ? lng.toFixed(5) : liveBase ? String(liveBase.lng) : '');
    setBaseError(null);
    setBaseOpen(true);
  }

  function handleSaveBase(e: React.FormEvent) {
    e.preventDefault();
    setBaseError(null);
    const res = setBase({ name: bName, lat: Number(bLat), lng: Number(bLng) });
    if (!res.ok) {
      setBaseError(res.error);
      return;
    }
    setFeedback({ tone: 'emerald', text: `Saved kitchen base "${bName.trim()}".` });
    setBaseOpen(false);
  }

  function handleExportCsv() {
    exportCsv(
      'fleet-delivery-zones.csv',
      ['Zone', 'Radius (km)', 'Keywords', 'Configured Fee', 'Live Orders', 'Delivered', 'Fees Collected', 'Status'],
      [
        ...filteredRows.map((r) => [
          r.zone.name,
          r.zone.radiusKm ?? '',
          r.zone.keywords.join('; '),
          fromPaisa(r.zone.feePaisa),
          r.count,
          r.deliveredCount,
          fromPaisa(r.chargedPaisa),
          r.zone.active ? 'Active' : 'Paused',
        ]),
        ['Outside Configured Zones', '', '', '', usage.outside.count, '', fromPaisa(usage.outside.chargedPaisa), 'Unmatched'],
      ],
    );
  }

  const previewKeywords = zKeywords
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card Zones ERP KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Zones"
          value={`${activeZonesCount} / ${zones.length}`}
          delta=""
          positive
          hint={base ? `Hub: ${base.name}` : 'Kitchen base not configured'}
          icon={Radar}
        />
        <StatCard
          label="Zone Coverage Rate"
          value={coveragePct !== null ? `${coveragePct}%` : '—'}
          delta=""
          positive={coveragePct === null || coveragePct >= 85}
          hint={`${matchedOrdersCount} of ${usage.liveTotal} live delivery orders matched`}
          icon={Percent}
        />
        <StatCard
          label="Delivery Fees Collected"
          value={fmtPaisa(usage.liveChargedPaisa)}
          delta=""
          positive
          hint={avgFeePaisa > 0 ? `Avg ${fmtPaisa(avgFeePaisa)} per delivery` : 'Actual fees charged at till'}
          icon={Banknote}
        />
        <StatCard
          label="Outside-Zone Orders"
          value={String(usage.outside.count)}
          delta=""
          positive={usage.outside.count === 0}
          hint={`Outside fees: ${fmtPaisa(usage.outside.chargedPaisa)}`}
          icon={AlertCircle}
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

      {/* Row 2: Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search zone name or address keyword..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<FilterSelect
          value={statusFilter}
          onChange={setStatusFilter}
          width="w-[130px]"
          ariaLabel="Filter by zone status"
          options={[
            { key: 'all', label: 'All Status' },
            { key: 'active', label: 'Active' },
            { key: 'inactive', label: 'Paused' },
          ]}
        />
</SubtabFilters>

        <Button variant="secondary" onClick={() => openBaseDrawer()} className="h-9 shrink-0">
          <MapPin className="h-3.5 w-3.5" />
          Kitchen Base
        </Button>

        <Button variant="secondary" onClick={handleExportCsv} className="h-9 shrink-0">
          <Download className="h-3.5 w-3.5" />
          Export
        </Button>

        <Button onClick={openAddZone} className="h-9 shrink-0">
          <Plus className="h-4 w-4" />
          Add Zone
        </Button>
      </div>

      {/* Inline Address Matcher Simulator Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-gray-50/70 px-4 py-2.5">
        <span className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Address Matcher</span>
        <input
          type="text"
          value={testAddress}
          onChange={(e) => setTestAddress(e.target.value)}
          placeholder="Test a customer address, e.g. 14-B MM Alam Rd, Gulberg..."
          className="h-8 min-w-[240px] flex-1 rounded-md border border-gray-200 bg-white px-3 text-xs text-gray-900 placeholder:text-gray-400 outline-none focus:border-gray-400"
        />
        {testedMatch ? (
          testedMatch.zone ? (
            <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs">
              <span className="font-semibold text-emerald-800">
                ✓ {testedMatch.zone.name}
                {testedMatch.keyword ? ` (“${testedMatch.keyword}”)` : ''}
              </span>
              <span className="font-bold tabular-nums text-emerald-950">
                {testedMatch.zone.feePaisa === 0 ? 'Free' : fmtPaisa(testedMatch.zone.feePaisa)}
              </span>
            </div>
          ) : (
            <span className="rounded-md border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">
              Outside configured zones
            </span>
          )
        ) : (
          <span className="text-xs text-gray-400">Longest matching keyword wins</span>
        )}
      </div>

      {/* Row 3: Full-Width Clean Zones Pricing & Usage ERP Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table data-erp-table="true" className={`w-full min-w-[920px] border-collapse text-left text-sm${filteredRows.length === 0 ? ' h-full' : ''}`}>
              <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-50/95 backdrop-blur-sm">
                <tr className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                  <th className="px-4 py-3">Zone</th>
                  <th className="px-4 py-3">Address Keywords</th>
                  <th className="px-4 py-3 text-right">Fee (Config / Avg)</th>
                  <th className="px-4 py-3 text-right">Orders &amp; Share</th>
                  <th className="px-4 py-3 text-right">Fees Collected</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">
                    <ActionHeaderLabel />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-0 align-middle">
                      <EmptyPanel row title={zones.length === 0 ? 'No delivery zones yet' : 'No zones match this filter'} />
                    </td>
                  </tr>
                )}
                {filteredRows.map((row, idx) => {
                  const color = RING_COLORS[idx % RING_COLORS.length];
                  const sharePct = usage.liveTotal > 0 ? Math.round((row.count / usage.liveTotal) * 100) : 0;
                  const avgActual = row.count > 0 ? Math.round(row.chargedPaisa / row.count) : null;
                  return (
                    <tr key={row.zone.id} className="transition-colors hover:bg-gray-50/80">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: row.zone.active ? color : '#9ca3af' }}
                          />
                          <div>
                            <div className="font-semibold text-gray-900">{row.zone.name}</div>
                            <div className="text-[11px] text-gray-400">
                              {row.zone.polygon && row.zone.polygon.length >= 3
                                ? `Geofence (${row.zone.polygon.length} pts)`
                                : row.zone.radiusKm
                                  ? `${row.zone.radiusKm} km radius`
                                  : 'Keyword-only'}{' '}
                              · {row.deliveredCount} delivered
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex max-w-[340px] flex-wrap gap-1">
                          {row.zone.keywords.slice(0, 6).map((kw) => (
                            <span
                              key={kw}
                              className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-700"
                            >
                              {kw}
                            </span>
                          ))}
                          {row.zone.keywords.length > 6 && (
                            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500">
                              +{row.zone.keywords.length - 6}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="font-semibold text-gray-900">
                          {row.zone.feePaisa === 0 ? 'Free' : fmtPaisa(row.zone.feePaisa)}
                        </div>
                        {avgActual !== null && (
                          <div className="text-[11px] text-gray-400">Avg {fmtPaisa(avgActual)}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="font-semibold text-gray-900">
                          {row.count} <span className="text-[11px] font-normal text-gray-400">({sharePct}%)</span>
                        </div>
                        <div className="ml-auto mt-1 h-1 w-20 overflow-hidden rounded-full bg-gray-100">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${Math.min(100, sharePct)}%`, backgroundColor: color }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-gray-900">
                        {fmtPaisa(row.chargedPaisa)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill tone={row.zone.active ? 'emerald' : 'slate'}>
                          {row.zone.active ? 'Active' : 'Paused'}
                        </StatusPill>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ActionCell>
                          <ActionIconBtn label="Edit zone" onClick={() => openEditZone(row.zone)}>
                            <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                          </ActionIconBtn>
                          <ActionIconBtn
                            label={row.zone.active ? 'Pause zone' : 'Activate zone'}
                            onClick={() => handleToggleZone(row.zone)}
                          >
                            <Power className="h-3.5 w-3.5" />
                          </ActionIconBtn>
                          {confirmDeleteId === row.zone.id ? (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                handleRemoveZone(row.zone);
                              }}
                              className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-red-700"
                            >
                              Delete?
                            </button>
                          ) : (
                            <ActionIconBtn
                              label="Remove zone"
                              tone="danger"
                              onClick={() => setConfirmDeleteId(row.zone.id)}
                            >
                              <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                            </ActionIconBtn>
                          )}
                        </ActionCell>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filteredRows.length === 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-center gap-3 p-4">
              <Button onClick={openAddZone}>
                <Plus className="h-4 w-4" />
                Add Zone
              </Button>
            </div>
          )}

        {/* Honest Outside-Zones Reconciliation Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-gray-50 px-4 py-2.5 text-xs">
          <span className="font-medium text-gray-600">
            Outside configured zones: <strong className="text-gray-900">{usage.outside.count}</strong>{' '}
            {usage.outside.count === 1 ? 'order' : 'orders'} · Fees{' '}
            <strong className="text-gray-900">{fmtPaisa(usage.outside.chargedPaisa)}</strong>
          </span>
          <span className="font-semibold tabular-nums text-gray-900">
            Total Reconciled: {usage.liveTotal} orders · {fmtPaisa(usage.liveChargedPaisa)}
          </span>
        </div>
      </div>

      {/* Add / Edit Zone Drawer */}
      <Drawer
        open={zoneOpen}
        onClose={() => setZoneOpen(false)}
        title={editingZone ? 'Edit Delivery Zone' : 'Add Delivery Zone'}
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setZoneOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="fleet-zone-form">
              {editingZone ? 'Save Changes' : 'Add Zone'}
            </Button>
          </div>
        }
      >
        <form id="fleet-zone-form" onSubmit={handleSaveZone} className="space-y-4">
          {zoneError && <FleetNotice tone="red">{zoneError}</FleetNotice>}

          <div>
            <FieldLabel>Zone Name</FieldLabel>
            <Input value={zName} onChange={(e) => setZName(e.target.value)} placeholder="e.g. Gulberg & Liberty" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Customer Delivery Fee</FieldLabel>
              <Input
                type="number"
                min="0"
                step="1"
                value={zFee}
                onChange={(e) => setZFee(e.target.value)}
                placeholder="0 for free delivery"
              />
            </div>
            <div>
              <FieldLabel>Map Radius (km, optional)</FieldLabel>
              <Input
                type="number"
                min="0.1"
                max="100"
                step="0.5"
                value={zRadius}
                onChange={(e) => setZRadius(e.target.value)}
                placeholder="e.g. 5"
              />
            </div>
          </div>

          <div>
            <FieldLabel>Address Keywords (comma-separated)</FieldLabel>
            <Input
              value={zKeywords}
              onChange={(e) => setZKeywords(e.target.value)}
              placeholder="e.g. gulberg, liberty, mm alam"
            />
            {previewKeywords.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {previewKeywords.map((kw, i) => (
                  <span key={`${kw}-${i}`} className="rounded bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700">
                    {kw.toLowerCase()}
                  </span>
                ))}
              </div>
            )}
            <p className="mt-1.5 text-[11px] text-gray-500">
              Any POS delivery address containing one of these keywords lands in this zone (longest match wins).
            </p>
          </div>
        </form>
      </Drawer>

      {/* Kitchen Base Drawer */}
      <Drawer
        open={baseOpen}
        onClose={() => setBaseOpen(false)}
        title="Kitchen Base Location"
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setBaseOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="fleet-zones-base-form">
              Save Location
            </Button>
          </div>
        }
      >
        <form id="fleet-zones-base-form" onSubmit={handleSaveBase} className="space-y-4">
          {baseError && <FleetNotice tone="red">{baseError}</FleetNotice>}
          <div>
            <FieldLabel>Kitchen Name</FieldLabel>
            <Input value={bName} onChange={(e) => setBName(e.target.value)} placeholder="e.g. Main Kitchen — Gulberg" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Latitude</FieldLabel>
              <Input type="number" step="any" value={bLat} onChange={(e) => setBLat(e.target.value)} placeholder="31.51050" />
            </div>
            <div>
              <FieldLabel>Longitude</FieldLabel>
              <Input type="number" step="any" value={bLng} onChange={(e) => setBLng(e.target.value)} placeholder="74.34900" />
            </div>
          </div>
        </form>
      </Drawer>
    </div>
  );
}

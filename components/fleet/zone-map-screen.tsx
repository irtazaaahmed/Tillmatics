'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  MapPin,
  Pencil,
  Pentagon,
  Percent,
  Power,
  Radar,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { ActionIconBtn } from '@/components/inventory/inventory-ui';
import DeliveryMap from '@/components/fleet/delivery-map-lazy';
import { RING_COLORS } from '@/components/fleet/delivery-map';
import {
  addZone,
  matchZone,
  removeZone,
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
  fmtPaisa,
} from '@/components/fleet/fleet-ui';

export default function ZoneMapScreen() {
  const { base: liveBase, zones: liveZones } = useDeliveryZones();
  const liveOrders = usePosOrders();

  const base = liveBase;
  const zones = liveZones;
  const orders = liveOrders;
  const storeEmpty = !base && zones.length === 0;

  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [testAddress, setTestAddress] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'emerald' | 'red'; text: string } | null>(null);

  // Direct on-map modes (no drawers)
  const [drawMode, setDrawMode] = useState(false);
  const [reshapingZone, setReshapingZone] = useState<DeliveryZone | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Inline on-map Save Geofence popover after finishing a polygon (or editing a zone)
  const [pendingPolygon, setPendingPolygon] = useState<{ points: [number, number][]; radiusKm: number } | null>(null);
  const [editingZone, setEditingZone] = useState<DeliveryZone | null>(null);
  const [zName, setZName] = useState('');
  const [zFee, setZFee] = useState('150');
  const [zKeywords, setZKeywords] = useState('');
  const [zoneError, setZoneError] = useState<string | null>(null);

  const usage = useMemo(() => zoneUsage(orders, zones), [orders, zones]);

  const zoneCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of usage.rows) map[r.zone.id] = r.count;
    return map;
  }, [usage]);

  const testedMatch = useMemo(() => {
    const raw = testAddress.trim();
    if (!raw) return null;
    const zone = matchZone(raw, zones);
    if (!zone) return { zone: null, keyword: null };
    const norm = normText(raw);
    const keyword =
      [...zone.keywords]
        .sort((a, b) => b.length - a.length)
        .find((k) => norm.includes(k)) ?? null;
    return { zone, keyword };
  }, [testAddress, zones]);

  const effectiveSelectedZoneId = testedMatch?.zone?.id ?? selectedZoneId;

  const activeZonesCount = zones.filter((z) => z.active).length;
  const matchedOrdersCount = usage.liveTotal - usage.outside.count;
  const coveragePct = usage.liveTotal > 0 ? Math.round((matchedOrdersCount / usage.liveTotal) * 100) : 0;

  function startDrawGeofence() {
    setReshapingZone(null);
    setEditingZone(null);
    setPendingPolygon(null);
    setZoneError(null);
    setDrawMode(true);
  }

  function startReshapeZone(zone: DeliveryZone) {
    setEditingZone(null);
    setPendingPolygon(null);
    setReshapingZone(zone);
    setDrawMode(true);
  }

  function handleFinishPolygon(points: [number, number][], approxRadiusKm: number) {
    setDrawMode(false);
    if (reshapingZone) {
      const res = updateZone(reshapingZone.id, { polygon: points, radiusKm: approxRadiusKm });
      const name = reshapingZone.name;
      setReshapingZone(null);
      if (!res.ok) {
        setFeedback({ tone: 'red', text: res.error });
        return;
      }
      setSelectedZoneId(reshapingZone.id);
      setFeedback({ tone: 'emerald', text: `Reshaped geofence "${name}" (${points.length} vertices).` });
      return;
    }
    setEditingZone(null);
    setPendingPolygon({ points, radiusKm: approxRadiusKm });
    setZName('');
    setZFee('150');
    setZKeywords('');
    setZoneError(null);
  }

  function openInlineEdit(zone: DeliveryZone) {
    setDrawMode(false);
    setPendingPolygon(null);
    setEditingZone(zone);
    setZName(zone.name);
    setZFee(String(fromPaisa(zone.feePaisa)));
    setZKeywords(zone.keywords.join(', '));
    setZoneError(null);
  }

  function closeInlineForm() {
    setPendingPolygon(null);
    setEditingZone(null);
    setZoneError(null);
  }

  function handleSaveInlineZone(e: React.FormEvent) {
    e.preventDefault();
    setZoneError(null);
    const keywords = zKeywords
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const fee = Number(zFee.trim() === '' ? '0' : zFee);

    if (editingZone) {
      const res = updateZone(editingZone.id, { name: zName, fee, keywords });
      if (!res.ok) {
        setZoneError(res.error);
        return;
      }
      setFeedback({ tone: 'emerald', text: `Updated geofence "${zName.trim()}".` });
      closeInlineForm();
      return;
    }

    if (!pendingPolygon) return;
    const res = addZone({
      name: zName,
      fee,
      keywords: keywords.length > 0 ? keywords : [zName.trim().toLowerCase()],
      radiusKm: pendingPolygon.radiusKm,
      polygon: pendingPolygon.points,
    });
    if (!res.ok) {
      setZoneError(res.error ?? 'Could not save geofence.');
      return;
    }
    if (res.zone) setSelectedZoneId(res.zone.id);
    setFeedback({ tone: 'emerald', text: `Created geofence "${zName.trim()}" (${pendingPolygon.points.length} vertices).` });
    closeInlineForm();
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
    if (selectedZoneId === zone.id) setSelectedZoneId(null);
    setFeedback({ tone: 'emerald', text: `Removed geofence "${zone.name}".` });
  }

  const reshapeInitialPolygon = useMemo(() => {
    if (!reshapingZone) return null;
    if (reshapingZone.polygon && reshapingZone.polygon.length >= 3) return reshapingZone.polygon;
    if (!base) return null;
    const r = reshapingZone.radiusKm ?? 4;
    const latRad = (base.lat * Math.PI) / 180;
    const dLat = r / 110.574;
    const dLng = r / (111.32 * Math.max(0.15, Math.cos(latRad)));
    const pts: [number, number][] = [];
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * 2 * Math.PI;
      pts.push([Number((base.lng + dLng * Math.cos(a)).toFixed(5)), Number((base.lat + dLat * Math.sin(a)).toFixed(5))]);
    }
    return pts;
  }, [reshapingZone, base]);

  const inlineOpen = Boolean(pendingPolygon || editingZone);

  if (storeEmpty) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Set a kitchen base and add your first delivery zone to map your coverage area.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip (matching Live Map) */}
      {!expanded && (
        <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Active Zones"
            value={`${activeZonesCount} / ${zones.length}`}
            delta=""
            positive={activeZonesCount > 0}
            hint={base ? base.name : 'Delivery zones & geofences'}
            icon={Radar}
          />
          <StatCard
            label="Order Coverage"
            value={`${coveragePct}%`}
            delta=""
            positive={coveragePct >= 75}
            hint={`${matchedOrdersCount} of ${usage.liveTotal} orders matched`}
            icon={Percent}
          />
          <StatCard
            label="Zone Fees Collected"
            value={fmtPaisa(usage.liveChargedPaisa)}
            delta=""
            positive
            hint="Total delivery fees across zones"
            icon={Banknote}
          />
          <StatCard
            label="Outside Zones"
            value={String(usage.outside.count)}
            delta=""
            positive={usage.outside.count === 0}
            hint={`Fees: ${fmtPaisa(usage.outside.chargedPaisa)}`}
            icon={AlertCircle}
          />
        </div>
      )}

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

      {/* Row 2: Clean Streamlined Toolbar (matching Live Map) */}
      {!expanded && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200/90 bg-white px-3.5 py-2.5 shadow-sm">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={testAddress}
              onChange={(e) => setTestAddress(e.target.value)}
              placeholder="Test customer address to highlight zone..."
              className="h-9 w-full rounded-lg border border-gray-200 bg-gray-50/60 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-all focus:border-gray-400 focus:bg-white"
            />
          </div>

          {testedMatch && (
            <div className="flex shrink-0 items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs">
              {testedMatch.zone ? (
                <>
                  <span className="font-semibold text-emerald-700">
                    ✓ {testedMatch.zone.name}
                    {testedMatch.keyword ? ` (“${testedMatch.keyword}”)` : ''}
                  </span>
                  <span className="font-semibold tabular-nums text-gray-900">
                    {testedMatch.zone.feePaisa === 0 ? 'Free' : fmtPaisa(testedMatch.zone.feePaisa)}
                  </span>
                </>
              ) : (
                <span className="font-medium text-amber-700">Outside zones</span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Row 3: Split Zones List + Interactive Geofence Map (matching Live Map) */}
      <div
        className={`grid min-h-0 flex-1 gap-4 overflow-hidden ${
          expanded ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-[400px_1fr]'
        }`}
      >
        {!expanded && (
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white text-gray-900 shadow-sm">
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2.5">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-gray-900">Delivery Zones</span>
                <span className="ml-2 text-xs font-semibold tabular-nums text-gray-500">({zones.length})</span>
              </div>
              <span className="text-[10px] font-semibold tabular-nums text-gray-900">
                {activeZonesCount} Active
              </span>
            </div>

            <div className="inv-no-scrollbar min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
              {usage.rows.map((row, idx) => {
                const color = RING_COLORS[idx % RING_COLORS.length];
                const selected = effectiveSelectedZoneId === row.zone.id;
                const sharePct = usage.liveTotal > 0 ? Math.round((row.count / usage.liveTotal) * 100) : 0;
                const isCustomPoly = Boolean(row.zone.polygon && row.zone.polygon.length >= 3);
                return (
                  <div
                    key={row.zone.id}
                    onClick={() => setSelectedZoneId(selected ? null : row.zone.id)}
                    className={`cursor-pointer overflow-hidden rounded-xl border transition-all ${
                      selected
                        ? 'border-gray-900 bg-gray-50/70 ring-1 ring-gray-900/10'
                        : 'border-gray-200 bg-white hover:border-gray-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-gray-200/80 px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: row.zone.active ? color : '#9ca3af' }}
                        />
                        <span className="truncate text-[12px] font-semibold tracking-tight text-gray-900">
                          {row.zone.name}
                        </span>
                      </div>
                      <span className="shrink-0 rounded-md bg-gray-100 px-2 py-1 text-[9.5px] font-semibold leading-none tabular-nums text-gray-700">
                        {row.zone.feePaisa === 0 ? 'Free' : fmtPaisa(row.zone.feePaisa)}
                      </span>
                    </div>

                    <div className="space-y-1.5 px-3 py-2.5">
                      <div className="flex items-center justify-between text-[11px] text-gray-500">
                        <span>
                          {isCustomPoly
                            ? `Geofence · ${row.zone.polygon!.length} pts`
                            : row.zone.radiusKm
                              ? `${row.zone.radiusKm} km radius`
                              : 'Keyword-only'}
                        </span>
                        <span className="tabular-nums text-[10.5px]">
                          <strong className="font-semibold text-gray-800">{row.count}</strong> orders ({sharePct}%)
                        </span>
                      </div>

                      {row.zone.keywords.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-gray-400">
                          {row.zone.keywords.slice(0, 4).map((kw, ki) => (
                            <span key={kw} className="inline-flex items-center gap-1.5">
                              {ki > 0 && <span className="text-gray-300">·</span>}
                              <span>{kw}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div
                      className="flex items-center justify-between border-t border-gray-200/80 px-3 py-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="text-[10.5px] font-medium text-gray-400">
                        {row.zone.active ? 'Active' : 'Paused'}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <ActionIconBtn
                          label="Reshape geofence on map"
                          onClick={() => startReshapeZone(row.zone)}
                        >
                          <Pentagon />
                        </ActionIconBtn>
                        <ActionIconBtn
                          label="Edit zone details"
                          onClick={() => openInlineEdit(row.zone)}
                        >
                          <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                        </ActionIconBtn>
                        <ActionIconBtn
                          label={row.zone.active ? 'Pause zone' : 'Activate zone'}
                          onClick={() => handleToggleZone(row.zone)}
                        >
                          <Power />
                        </ActionIconBtn>
                        {confirmDeleteId === row.zone.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              handleRemoveZone(row.zone);
                            }}
                            className="rounded-md bg-red-600 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-red-700"
                          >
                            Delete?
                          </button>
                        ) : (
                          <ActionIconBtn
                            label="Delete zone"
                            tone="danger"
                            onClick={() => setConfirmDeleteId(row.zone.id)}
                          >
                            <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                          </ActionIconBtn>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {usage.rows.length === 0 && (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-200 p-6 text-center text-xs text-gray-500">
                  <MapPin className="mb-2 h-5 w-5 text-gray-400" />
                  Click <strong className="text-gray-900">Draw Geofence</strong> above and click directly on the map.
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-between border-t border-gray-100 bg-gray-50/70 px-4 py-2.5 text-[11px]">
              <span className="text-gray-500">
                Outside zones: <strong className="text-gray-900">{usage.outside.count}</strong>
              </span>
              <span className="font-semibold tabular-nums text-gray-900">
                {fmtPaisa(usage.outside.chargedPaisa)}
              </span>
            </div>
          </div>
        )}

        {/* Full-Height Interactive Geofence Map + Inline On-Map Save Card */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <DeliveryMap
            base={base}
            zones={zones}
            zoneCounts={zoneCounts}
            selectedZoneId={effectiveSelectedZoneId}
            onSelectZone={setSelectedZoneId}
            expanded={expanded}
            onToggleExpand={() => setExpanded((v) => !v)}
            drawMode={drawMode}
            onToggleDraw={() => (drawMode ? setDrawMode(false) : startDrawGeofence())}
            initialPolygon={reshapeInitialPolygon}
            onFinishPolygon={handleFinishPolygon}
            onCancelDraw={() => {
              setDrawMode(false);
              setReshapingZone(null);
            }}
            className="h-full min-h-[380px] w-full"
          />

          {inlineOpen && (
            <form
              onSubmit={handleSaveInlineZone}
              className="absolute right-3.5 top-3.5 z-[420] w-72 rounded-2xl border border-white/10 bg-[#161a21]/95 p-3.5 text-white shadow-[0_14px_36px_rgba(0,0,0,0.45)] backdrop-blur-md"
            >
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-bold text-white">
                  {editingZone
                    ? 'Edit Geofence'
                    : `Save Geofence (${pendingPolygon?.points.length ?? 0} pts)`}
                </span>
                <button
                  type="button"
                  onClick={closeInlineForm}
                  className="rounded-full p-0.5 text-gray-400 hover:bg-white/15 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {zoneError && (
                <div className="mb-2 rounded-lg border border-red-500/40 bg-red-950/60 px-2.5 py-1.5 text-[11px] text-red-200">
                  {zoneError}
                </div>
              )}

              <div className="space-y-2.5">
                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    Zone Name
                  </label>
                  <input
                    autoFocus
                    value={zName}
                    onChange={(e) => setZName(e.target.value)}
                    placeholder="e.g. Gulberg Block C"
                    className="h-8 w-full rounded-lg border border-white/15 bg-zinc-900 px-2.5 text-xs text-white placeholder:text-gray-500 outline-none focus:border-white/40"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    Delivery Fee
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={zFee}
                    onChange={(e) => setZFee(e.target.value)}
                    className="h-8 w-full rounded-lg border border-white/15 bg-zinc-900 px-2.5 text-xs text-white outline-none focus:border-white/40"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    Address Keywords (comma-separated)
                  </label>
                  <input
                    value={zKeywords}
                    onChange={(e) => setZKeywords(e.target.value)}
                    placeholder="gulberg, block c, liberty"
                    className="h-8 w-full rounded-lg border border-white/15 bg-zinc-900 px-2.5 text-xs text-white placeholder:text-gray-500 outline-none focus:border-white/40"
                  />
                </div>
                <div className="flex items-center justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={closeInlineForm}
                    className="h-8 rounded-lg bg-white/10 px-3 text-xs font-semibold text-gray-200 hover:bg-white/20"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="h-8 rounded-lg bg-white px-3 text-xs font-bold text-black hover:bg-gray-200"
                  >
                    Save Fence
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

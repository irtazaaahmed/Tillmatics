'use client';

/**
 * DeliveryMap — real OpenStreetMap tiles for the live delivery board.
 *
 * Every pixel here is owner-entered configuration, never a simulation:
 *  - the centre is the base location saved under Fleet ▸ Zones & fees
 *    (this app refuses to render if it is missing — the old fleet maps were
 *    centred on hardcoded demo coordinates, which is the fabrication this
 *    component exists to retire);
 *  - the only rings drawn are zones the owner gave a map radius to. A zone
 *    without a radius renders no ring — an invented circle would claim a
 *    service boundary nobody configured;
 *  - NO rider pins. The POS stores whatever the cashier typed as `riderName`;
 *    there is no GPS feed anywhere in this app, so a moving dot on a map
 *    would be theatre, not information.
 *
 * Import this through ./delivery-map-lazy, not directly — Leaflet touches
 * `window` at import time and the Fast-Refresh remount trap is documented there.
 */

import { MapContainer, TileLayer, Marker, Circle, Popup } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatMoney } from '@/lib/pos-store';
import { fromPaisa } from '@/lib/expense-claim-store';
import type { BaseLocation, DeliveryZone } from '@/lib/delivery-zones-store';

/** Ring colours are styling, not data — cycled so zones stay distinguishable. */
const RING_COLORS = ['#f97316', '#0ea5e9', '#a855f7', '#22c55e', '#eab308', '#ef4444'];

function baseIcon() {
  return L.divIcon({
    className: '',
    html: `<div style="width:30px;height:30px;border-radius:9999px;background:#111827;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;">
      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 22a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7l-7-5H7L2 7z"/><path d="M2 7h20"/><path d="M7 2v5"/></svg>
    </div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -16],
  });
}

export default function DeliveryMap({
  base,
  zones,
  className = 'h-[380px]',
}: {
  base: BaseLocation;
  /** ACTIVE zones only — a paused zone must not draw a live service ring. */
  zones: DeliveryZone[];
  className?: string;
}) {
  return (
    <div className={`overflow-hidden rounded-xl border border-border ${className}`}>
      <MapContainer
        center={[base.lat, base.lng]}
        zoom={12}
        className="h-full w-full"
        scrollWheelZoom={false}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Marker position={[base.lat, base.lng]} icon={baseIcon()}>
          <Popup>
            <span className="text-[12px] font-semibold">{base.name}</span>
            <br />
            <span className="text-[11px] text-muted-foreground">
              Kitchen base · set under Fleet ▸ Zones &amp; fees
            </span>
          </Popup>
        </Marker>
        {zones.map((z, i) =>
          z.radiusKm !== null ? (
            <Circle
              key={z.id}
              center={[base.lat, base.lng]}
              radius={z.radiusKm * 1000}
              pathOptions={{
                color: RING_COLORS[i % RING_COLORS.length],
                weight: 1.5,
                fillOpacity: 0.05,
              }}
            >
              <Popup>
                <span className="text-[12px] font-semibold">{z.name}</span>
                <br />
                <span className="text-[11px]">Zone fee: {formatMoney(fromPaisa(z.feePaisa))}</span>
                <br />
                <span className="text-[11px] text-muted-foreground">
                  Draw ring only — orders land in this zone by address keyword, not by position.
                </span>
              </Popup>
            </Circle>
          ) : null,
        )}
      </MapContainer>
    </div>
  );
}

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, Circle, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Plus, Minus } from 'lucide-react';
import type { DeliveryOrder, RiderLocation, Staff } from './rms-types';
import { ROLES, ORDER_STATUS_HEX } from './rms-types';

const RESTAURANT = { lat: 40.7128, lng: -74.006, name: 'BistroOS Main Kitchen', address: '100 Wall St, New York, NY' };

function restaurantIcon() {
  return L.divIcon({
    className: '',
    html: `<div style="position:relative;width:40px;height:40px;">
      <span style="position:absolute;inset:0;border-radius:9999px;border:2px solid #9ca3af;opacity:0.35;animation:rmsPulse 2s ease-out infinite;"></span>
      <span style="position:absolute;inset:0;border-radius:9999px;border:2px solid #9ca3af;opacity:0.35;animation:rmsPulse 2s ease-out infinite 1s;"></span>
      <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:9999px;background:#111827;box-shadow:0 1px 2px 0 rgb(0 0 0 / 0.15);">
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/><path d="m19 5-7 7"/></svg>
      </div>
    </div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
    popupAnchor: [0, -20],
  });
}

function orderIcon(status: DeliveryOrder['status']) {
  const hex = ORDER_STATUS_HEX[status];
  if (status === 'Delivered') {
    return L.divIcon({
      className: '',
      html: `<div style="display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:9999px;background:#fff;border:2px solid #10b981;box-shadow:0 1px 2px 0 rgb(0 0 0 / 0.1);">
        <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
      </div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11],
      popupAnchor: [0, -11],
    });
  }
  const inTransit = status === 'In Transit';
  const active = status === 'Assigned' || status === 'Picked Up';
  const size = inTransit ? 16 : 12;
  const pulse = inTransit
    ? `<span style="position:absolute;inset:0;border-radius:9999px;background:${hex};opacity:0.4;animation:rmsPulse 1s ease-out infinite;"></span>`
    : active
      ? `<span style="position:absolute;inset:0;border-radius:9999px;background:${hex};opacity:0.35;animation:rmsPulse 2.4s ease-out infinite;"></span>`
      : '';
  return L.divIcon({
    className: '',
    html: `<div style="position:relative;width:${size}px;height:${size}px;">${pulse}
      <span style="position:absolute;inset:0;border-radius:9999px;background:${hex};border:2px solid #fff;box-shadow:0 1px 2px 0 rgb(0 0 0 / 0.1);"></span>
    </div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

function riderIcon(heading: number, speed: number) {
  return L.divIcon({
    className: '',
    html: `<div style="display:flex;flex-direction:column;align-items:center;gap:2px;">
      <div style="display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:9999px;background:#fff;border:2px solid #0891b2;box-shadow:0 2px 4px 0 rgb(0 0 0 / 0.18);transform:rotate(${heading}deg);">
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="#0891b2" stroke="#0891b2" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg>
      </div>
      ${speed > 0 ? `<span style="font-size:9px;font-weight:600;color:#6b7280;background:#fff;padding:0 3px;border-radius:4px;box-shadow:0 1px 2px 0 rgb(0 0 0 / 0.1);">${speed} km/h</span>` : ''}
    </div>`,
    iconSize: [24, 36],
    iconAnchor: [12, 12],
    popupAnchor: [0, -12],
  });
}

function MapController({ onReady }: { onReady: (map: L.Map) => void }) {
  const map = useMap();
  useEffect(() => {
    onReady(map);
  }, [map, onReady]);
  return null;
}

interface LiveMapProps {
  orders: DeliveryOrder[];
  riders: Staff[];
  riderLocations: RiderLocation[];
  showRiders: boolean;
  showOrders: boolean;
  showZone: boolean;
  focusRiderId: number | null;
  onViewOrder: (orderId: number) => void;
  onViewRider: (riderId: number) => void;
}

export default function LiveMap({
  orders,
  riders,
  riderLocations,
  showRiders,
  showOrders,
  showZone,
  focusRiderId,
  onViewOrder,
  onViewRider,
}: LiveMapProps) {
  const [map, setMap] = useState<L.Map | null>(null);
  const focusHandled = useRef<number | null>(null);

  const riderById = useMemo(() => {
    const m = new Map<number, Staff>();
    riders.forEach((r) => m.set(r.id, r));
    return m;
  }, [riders]);

  const locById = useMemo(() => {
    const m = new Map<number, RiderLocation>();
    riderLocations.forEach((l) => m.set(l.riderId, l));
    return m;
  }, [riderLocations]);

  useEffect(() => {
    if (!map || focusRiderId == null) return;
    if (focusHandled.current === focusRiderId) return;
    const loc = locById.get(focusRiderId);
    if (loc) {
      map.flyTo([loc.lat, loc.lng], 16, { duration: 0.8 });
      focusHandled.current = focusRiderId;
    }
  }, [map, focusRiderId, locById]);

  const recenter = () => map?.flyTo([RESTAURANT.lat, RESTAURANT.lng], 14, { duration: 0.8 });

  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl border border-gray-100 bg-white">
      <MapContainer
        center={[RESTAURANT.lat, RESTAURANT.lng]}
        zoom={14}
        zoomControl={false}
        attributionControl={false}
        className="h-full w-full"
        style={{ background: 'var(--muted)' }}
      >
        <MapController onReady={setMap} />
        <TileLayer url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png" />

        {showZone && (
          <Circle
            center={[RESTAURANT.lat, RESTAURANT.lng]}
            radius={3000}
            pathOptions={{ color: '#67e8f9', weight: 1, dashArray: '6 6', fillColor: '#22d3ee', fillOpacity: 0.05 }}
          />
        )}

        <Marker position={[RESTAURANT.lat, RESTAURANT.lng]} icon={restaurantIcon()}>
          <Popup>
            <div className="font-sans">
              <p className="text-sm font-bold text-gray-900">{RESTAURANT.name}</p>
              <p className="text-xs text-gray-500">{RESTAURANT.address}</p>
              <p className="mt-1 text-[10px] font-semibold uppercase tracking-widest text-gray-400">Base Operations</p>
            </div>
          </Popup>
        </Marker>

        {showOrders &&
          orders
            .filter((o) => o.status !== 'Cancelled')
            .map((o) => (
              <Marker key={`o-${o.id}`} position={[o.deliveryLat, o.deliveryLng]} icon={orderIcon(o.status)}>
                <Popup>
                  <div className="font-sans">
                    <p className="text-sm font-bold text-gray-900">{o.orderNumber}</p>
                    <p className="text-xs text-gray-600">{o.customerName}</p>
                    <p className="text-xs text-gray-500">{o.customerAddress}</p>
                    <p className="mt-1 text-xs text-gray-600">
                      ${o.total.toFixed(2)} • {o.status} • {o.estimatedTime} min
                    </p>
                    <button
                      onClick={() => onViewOrder(o.id)}
                      className="mt-2 rounded-lg bg-gray-900 px-3 py-1 text-xs font-semibold text-white"
                    >
                      View Order
                    </button>
                  </div>
                </Popup>
              </Marker>
            ))}

        {showRiders &&
          riderLocations.map((loc) => {
            const rider = riderById.get(loc.riderId);
            if (!rider) return null;
            const order = rider.currentOrderId ? orders.find((o) => o.id === rider.currentOrderId) : null;
            return (
              <div key={`r-${loc.riderId}`}>
                {order && (order.status === 'In Transit' || order.status === 'Picked Up' || order.status === 'Assigned') && (
                  <Polyline
                    positions={[
                      [loc.lat, loc.lng],
                      [order.deliveryLat, order.deliveryLng],
                    ]}
                    pathOptions={{ color: '#14b8a6', weight: 2, opacity: 0.5, dashArray: '6 8' }}
                  />
                )}
                <Marker position={[loc.lat, loc.lng]} icon={riderIcon(loc.heading, loc.speed)}>
                  <Popup>
                    <div className="font-sans">
                      <p className="text-sm font-bold text-gray-900">{rider.name}</p>
                      <p className="text-xs text-gray-500">
                        {rider.vehicleType ?? 'Vehicle'}{rider.licensePlate ? ` • ${rider.licensePlate}` : ''}
                      </p>
                      <p className="text-xs text-gray-600">{order ? `On order ${order.orderNumber}` : 'Available'}</p>
                      <p className="text-[10px] text-gray-400">Updated {loc.updatedAt.slice(11)}</p>
                      <div className="mt-2 flex gap-2">
                        <button className="rounded-lg bg-gray-900 px-3 py-1 text-xs font-semibold text-white">Call</button>
                        <button className="rounded-lg bg-gray-900 px-3 py-1 text-xs font-semibold text-white">Message</button>
                      </div>
                      <button
                        onClick={() => onViewRider(loc.riderId)}
                        className="mt-2 block w-full rounded-lg border border-gray-200 px-3 py-1 text-xs font-semibold text-gray-700"
                      >
                        Open in Dispatch
                      </button>
                    </div>
                  </Popup>
                </Marker>
              </div>
            );
          })}
      </MapContainer>

      {/* Custom controls */}
      <div className="absolute right-3 top-3 z-[1000] flex flex-col gap-2">
        <button
          onClick={() => map?.zoomIn()}
          aria-label="Zoom in"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 shadow-sm transition hover:bg-gray-50"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          onClick={() => map?.zoomOut()}
          aria-label="Zoom out"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 shadow-sm transition hover:bg-gray-50"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          onClick={recenter}
          aria-label="Recenter"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 shadow-sm transition hover:bg-gray-50"
        >
          <Crosshair className="h-4 w-4" />
        </button>
      </div>

      {/* Legend */}
      <div className="absolute bottom-3 left-3 z-[1000] rounded-xl border border-gray-100 bg-white/95 p-3 shadow-sm backdrop-blur">
        <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">Legend</p>
        <ul className="flex flex-col gap-1.5 text-[11px] text-gray-600">
          <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full bg-gray-900" /> Restaurant</li>
          <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-cyan-600 bg-white" /> Rider</li>
          <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-white bg-gray-400 shadow-sm" /> Pending Order</li>
          <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-white shadow-sm" style={{ background: ROLES.Delivery.hex }} /> Active Delivery</li>
          <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-emerald-500 bg-white" /> Delivered</li>
        </ul>
      </div>
    </div>
  );
}

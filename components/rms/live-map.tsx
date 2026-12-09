'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Plus, Minus, MapPin } from 'lucide-react';
import type { DeliveryOrder, RiderLocation, Staff } from './rms-types';
import { ROLES, ORDER_STATUS_HEX } from './rms-types';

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

  const plottedOrders = useMemo(
    () => (showOrders ? orders.filter((o) => o.status !== 'Cancelled') : []),
    [orders, showOrders],
  );

  const plottedRiders = useMemo(
    () => (showRiders ? riderLocations.filter((l) => riderById.has(l.riderId)) : []),
    [riderLocations, riderById, showRiders],
  );

  const center = useMemo<[number, number] | null>(() => {
    const pts: [number, number][] = [
      ...plottedOrders.map((o) => [o.deliveryLat, o.deliveryLng] as [number, number]),
      ...plottedRiders.map((l) => [l.lat, l.lng] as [number, number]),
    ];
    if (!pts.length) return null;
    return [
      pts.reduce((sum, p) => sum + p[0], 0) / pts.length,
      pts.reduce((sum, p) => sum + p[1], 0) / pts.length,
    ];
  }, [plottedOrders, plottedRiders]);

  useEffect(() => {
    if (!map || focusRiderId == null) return;
    if (focusHandled.current === focusRiderId) return;
    const loc = locById.get(focusRiderId);
    if (loc) {
      map.flyTo([loc.lat, loc.lng], 16, { duration: 0.8 });
      focusHandled.current = focusRiderId;
    }
  }, [map, focusRiderId, locById]);

  const recenter = () => {
    if (map && center) map.flyTo(center, 14, { duration: 0.8 });
  };

  if (!center) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-gray-200 bg-white p-6 text-center">
        <MapPin className="h-6 w-6 text-gray-300" />
        <p className="text-sm font-semibold text-gray-700">Nothing to plot yet</p>
        <p className="max-w-sm text-xs text-gray-500">
          This map shows delivery addresses and rider positions from your own orders. Add an order with a delivery
          address, or switch a layer back on, and the pins appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl border border-gray-100 bg-white">
      <MapContainer
        center={center}
        zoom={14}
        zoomControl={false}
        attributionControl={false}
        className="h-full w-full"
        style={{ background: 'var(--muted)' }}
      >
        <MapController onReady={setMap} />
        <TileLayer url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png" />

        {showOrders &&
          plottedOrders.map((o) => (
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
          plottedRiders.map((loc) => {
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
          <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-cyan-600 bg-white" /> Rider</li>
          <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-white bg-gray-400 shadow-sm" /> Pending Order</li>
          <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-white shadow-sm" style={{ background: ROLES.Delivery.hex }} /> Active Delivery</li>
          <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-emerald-500 bg-white" /> Delivered</li>
        </ul>
      </div>
    </div>
  );
}

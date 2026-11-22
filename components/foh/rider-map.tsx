'use client';

/**
 * RiderMap — real OpenStreetMap tiles via Leaflet / react-leaflet.
 *
 * Replaces the old faux-grid SVG map. Rider positions (stored as 0–100 %
 * coordinates on the Rider objects) are projected onto real lat/lng around
 * the branch in Lahore so the existing mock data keeps its relative layout
 * while rendering on an actual street map. Loaded client-side only (Leaflet
 * touches `window` at import), so the console imports it with `ssr: false`.
 */

import { useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Polygon, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/* --------- shared types (kept loose to avoid coupling to console) -------- */

interface MapRider {
  id: string;
  name: string;
  status: 'online' | 'busy' | 'returning' | 'break' | 'offline' | 'sos';
  heading: number;
  x: number; // 0–100 %
  y: number; // 0–100 %
}

interface Layers {
  zones: boolean;
  heatmap: boolean;
  traffic: boolean;
  clustering: boolean;
}

/* ------------------------------- geo model ------------------------------- */

const BRANCH: [number, number] = [31.5204, 74.3587]; // Lahore

/** Project a 0–100 % grid position onto real lat/lng near the branch. */
function toLatLng(x: number, y: number): [number, number] {
  const lat = BRANCH[0] + (50 - y) * 0.0007;
  const lng = BRANCH[1] + (x - 50) * 0.0009;
  return [lat, lng];
}

const STATUS_COLOR: Record<MapRider['status'], string> = {
  online: '#10b981',
  busy: '#3b82f6',
  returning: '#f59e0b',
  break: '#a855f7',
  offline: '#9ca3af',
  sos: '#ef4444',
};

const ZONE_SHAPES: { color: string; points: [number, number][] }[] = [
  { color: '#10b981', points: [[8, 10], [40, 6], [44, 34], [14, 40]] },
  { color: '#3b82f6', points: [[44, 34], [40, 6], [76, 12], [70, 42]] },
  { color: '#a855f7', points: [[14, 40], [44, 34], [52, 72], [20, 80]] },
  { color: '#f59e0b', points: [[70, 42], [76, 12], [94, 22], [92, 70], [52, 72]] },
];

/* ------------------------------ marker icons ----------------------------- */

function riderIcon(r: MapRider, selected: boolean) {
  const color = STATUS_COLOR[r.status];
  const size = selected ? 34 : 28;
  const ring = selected ? '3px solid #111' : '2px solid #fff';
  const pulse = r.status === 'sos' ? 'animation:rc-pulse 1.2s ease-in-out infinite;' : '';
  return L.divIcon({
    className: 'rc-rider-icon',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `
      <div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:${ring};
        box-shadow:0 2px 6px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;${pulse}">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5"
          stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(${r.heading}deg)">
          <polygon points="3 11 22 2 13 21 11 13 3 11" fill="#fff" stroke="#fff"></polygon>
        </svg>
      </div>`,
  });
}

const branchIcon = L.divIcon({
  className: 'rc-branch-icon',
  iconSize: [30, 30],
  iconAnchor: [15, 15],
  html: `
    <div style="width:30px;height:30px;border-radius:9px;background:#111;color:#fff;
      display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,.4);">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect>
        <rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>
      </svg>
    </div>`,
});

/* --------------------------- camera controller --------------------------- */

function Camera({ riders, followId }: { riders: MapRider[]; followId: string | null }) {
  const map = useMap();
  useEffect(() => {
    const follow = riders.find((r) => r.id === followId);
    if (follow) {
      map.flyTo(toLatLng(follow.x, follow.y), 16, { duration: 0.8 });
      return;
    }
    const pts = riders.map((r) => toLatLng(r.x, r.y));
    pts.push(BRANCH);
    if (pts.length > 1) {
      map.flyToBounds(L.latLngBounds(pts).pad(0.25), { duration: 0.8 });
    }
  }, [map, riders, followId]);
  return null;
}

/* -------------------------------- component ------------------------------ */

export default function RiderMap({
  riders,
  layers,
  selectedId,
  followId,
  onSelectRider,
}: {
  riders: MapRider[];
  layers: Layers;
  selectedId: string | null;
  followId: string | null;
  onSelectRider: (id: string) => void;
}) {
  return (
    <MapContainer
      center={BRANCH}
      zoom={14}
      zoomControl={false}
      attributionControl={false}
      className="h-full w-full"
      style={{ background: 'var(--muted)' }}
    >
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />

      {/* Zone polygons */}
      {layers.zones &&
        ZONE_SHAPES.map((z, i) => (
          <Polygon
            key={i}
            positions={z.points.map(([x, y]) => toLatLng(x, y))}
            pathOptions={{ color: z.color, weight: 1.5, fillColor: z.color, fillOpacity: 0.12 }}
          />
        ))}

      {/* Routes for busy riders (branch -> rider) */}
      {riders
        .filter((r) => r.status === 'busy')
        .map((r) => (
          <Polyline
            key={`route-${r.id}`}
            positions={[BRANCH, toLatLng(r.x, r.y)]}
            pathOptions={{
              color: r.id === selectedId ? '#111' : '#6b7280',
              weight: r.id === selectedId ? 3 : 2,
              opacity: 0.7,
              dashArray: '6 6',
            }}
          />
        ))}

      {/* Branch marker */}
      <Marker position={BRANCH} icon={branchIcon} />

      {/* Rider markers */}
      {riders.map((r) => (
        <Marker
          key={r.id}
          position={toLatLng(r.x, r.y)}
          icon={riderIcon(r, r.id === selectedId)}
          eventHandlers={{ click: () => onSelectRider(r.id) }}
        />
      ))}

      <Camera riders={riders} followId={followId} />
    </MapContainer>
  );
}

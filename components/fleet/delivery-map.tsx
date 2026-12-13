'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2,
  Compass,
  Crosshair,
  Loader2,
  LocateFixed,
  Maximize2,
  Minimize2,
  Minus,
  Pentagon,
  Plus,
  RotateCcw,
  Search,
  X } from 'lucide-react';
import { formatMoney } from '@/lib/pos-store';
import { fromPaisa } from '@/lib/expense-claim-store';
import type { BaseLocation, DeliveryZone } from '@/lib/delivery-zones-store';

export const RING_COLORS = ['#0A84FF', '#30D158', '#FF9F0A', '#BF5AF2', '#FF453A', '#64D2FF'];

const MAPLIBRE_VERSION = '4.7.1';
const MAP_STYLE_KEY = 'rms:fleet-openfreemap-style';
const GEOCODE_CACHE_KEY = 'rms:fleet-geocode-cache-v1';
const ROUTE_CACHE_KEY = 'rms:fleet-osrm-route-cache-v1';
/** Cap simultaneous DOM markers / OSRM fetches so large order histories stay 60fps. */
const MAX_MAP_ORDERS = 25;
const MAX_AUTO_GEOCODE = 12;

type OpenMapStyleId = 'dark' | 'liberty' | 'bright' | 'positron';

const OPEN_MAP_STYLES: Record<
  OpenMapStyleId,
  {
    label: string;
    url: string;
    bg: string;
    dark: boolean;
    thumb: { bg: string; park: string; water: string; road: string; highway: string; building: string };
  }
> = {
  dark: {
    label: 'Dark',
    url: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
    bg: '#1C1C1E',
    dark: true,
    thumb: { bg: '#1C1C1E', park: '#1E3A2A', water: '#133152', road: '#3A3A3F', highway: '#0A84FF', building: '#2C2C31' },
  },
  liberty: {
    label: 'Light',
    url: 'https://tiles.openfreemap.org/styles/liberty',
    bg: '#F2F0EA',
    dark: false,
    thumb: { bg: '#F2F0EA', park: '#CBE8BA', water: '#9BD0FA', road: '#FFFFFF', highway: '#F6C252', building: '#E5E1D8' },
  },
  bright: {
    label: 'Explore',
    url: 'https://tiles.openfreemap.org/styles/bright',
    bg: '#F5F2EB',
    dark: false,
    thumb: { bg: '#F5F2EB', park: '#BBE2AE', water: '#86C3F5', road: '#FFFFFF', highway: '#F59E0B', building: '#E6E2D8' },
  },
  positron: {
    label: 'Muted',
    url: 'https://tiles.openfreemap.org/styles/positron',
    bg: '#F3F4F6',
    dark: false,
    thumb: { bg: '#F3F4F6', park: '#E5E7EB', water: '#D1D9E6', road: '#FFFFFF', highway: '#C4C9D4', building: '#E8EAEE' },
  },
};

export interface MapOrderPoint {
  key: string;
  orderNumber: number;
  createdAt: number;
  riderName: string;
  address: string;
  phone: string;
  zoneName: string | null;
  minutes: number;
  late: boolean;
  delivered: boolean;
  feePaisa: number;
}

interface GeoResult {
  lat: number;
  lng: number;
  displayName?: string;
}

interface RoadRoute {
  /** [lat, lng] coordinates along the road */
  coords: [number, number][];
  distanceKm: number;
  durationMin: number;
}

/* --------------------- Minimal MapLibre GL JS types --------------------- */

interface MlPopup {
  setDOMContent(el: HTMLElement): MlPopup;
  setHTML(html: string): MlPopup;
  remove(): void;
}

interface MlMarker {
  setLngLat(lngLat: [number, number]): MlMarker;
  getLngLat(): { lng: number; lat: number };
  setPopup(popup: MlPopup): MlMarker;
  addTo(map: MlMap): MlMarker;
  remove(): void;
  on(event: string, cb: () => void): void;
}

interface MlGeoJsonSource {
  setData(data: unknown): void;
}

interface MlMap {
  on(event: string, cb: (e: { lngLat: { lat: number; lng: number } }) => void): void;
  setStyle(style: string): void;
  resize(): void;
  remove(): void;
  zoomIn(): void;
  zoomOut(): void;
  flyTo(opts: { center?: [number, number]; zoom?: number; pitch?: number; bearing?: number; duration?: number }): void;
  easeTo(opts: { pitch?: number; bearing?: number; duration?: number }): void;
  fitBounds(bounds: [[number, number], [number, number]], opts?: { padding?: number; duration?: number; maxZoom?: number }): void;
  getCanvas(): HTMLCanvasElement;
  getSource(id: string): MlGeoJsonSource | undefined;
  addSource(id: string, source: unknown): void;
  addLayer(layer: unknown): void;
  getStyle(): { layers?: { id: string; type: string; 'source-layer'?: string }[] } | undefined;
  setPaintProperty(layerId: string, name: string, value: unknown): void;
  getBearing(): number;
  setBearing(bearing: number): void;
}

interface MlGlGlobal {
  Map: new (opts: Record<string, unknown>) => MlMap;
  Marker: new (opts?: { element?: HTMLElement; color?: string; anchor?: string; draggable?: boolean }) => MlMarker;
  Popup: new (opts?: { offset?: number; closeButton?: boolean; maxWidth?: string }) => MlPopup;
}

declare global {
  interface Window {
    maplibregl?: MlGlGlobal;
  }
}

let maplibreLoaderPromise: Promise<MlGlGlobal> | null = null;

function loadMapLibreGl(): Promise<MlGlGlobal> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('MapLibre GL requires a browser environment.'));
  }
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (maplibreLoaderPromise) return maplibreLoaderPromise;

  maplibreLoaderPromise = new Promise<MlGlGlobal>((resolve, reject) => {
    const cssId = 'maplibre-gl-cdn-css';
    if (!document.getElementById(cssId)) {
      const link = document.createElement('link');
      link.id = cssId;
      link.rel = 'stylesheet';
      link.href = `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.css`;
      document.head.appendChild(link);
    }

    const iosCssId = 'fleet-ios-map-theme-css';
    if (!document.getElementById(iosCssId)) {
      const style = document.createElement('style');
      style.id = iosCssId;
      style.textContent = `
        .maplibregl-popup-content {
          border-radius: 16px !important;
          padding: 12px 14px !important;
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28) !important;
          border: 1px solid rgba(255, 255, 255, 0.14) !important;
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif !important;
        }
        .maplibregl-popup-close-button {
          right: 8px !important;
          top: 6px !important;
          font-size: 16px !important;
          color: #8e8e93 !important;
        }
        .maplibregl-ctrl-attrib {
          background: rgba(28, 28, 30, 0.52) !important;
          color: rgba(255, 255, 255, 0.6) !important;
          border-radius: 10px 0 0 0 !important;
          font-size: 9px !important;
          backdrop-filter: blur(8px) !important;
        }
        .maplibregl-ctrl-attrib a {
          color: rgba(255, 255, 255, 0.72) !important;
        }
      `;
      document.head.appendChild(style);
    }

    const scriptId = 'maplibre-gl-cdn-js';
    const existing = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (existing && window.maplibregl) {
      resolve(window.maplibregl);
      return;
    }

    const script = existing ?? document.createElement('script');
    script.id = scriptId;
    script.src = `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.js`;
    script.async = true;
    script.onload = () => {
      if (window.maplibregl) resolve(window.maplibregl);
      else reject(new Error('MapLibre GL script loaded without window.maplibregl'));
    };
    script.onerror = () => {
      maplibreLoaderPromise = null;
      reject(new Error('Failed to load MapLibre GL JS. Check your internet connection.'));
    };
    if (!existing) document.head.appendChild(script);
  });

  return maplibreLoaderPromise;
}

/* ------------------------------ Pure helpers ------------------------------ */

export function locatedOrderPoints(orders: MapOrderPoint[], cache: Record<string, GeoResult>) {
  return orders.flatMap((order) => {
    const key = order.address.trim().toLowerCase();
    const cached = cache[key];
    if (!cached) return [];
    const pos: [number, number] = [cached.lat, cached.lng];
    if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[1]) || Math.abs(pos[0]) > 90 || Math.abs(pos[1]) > 180) {
      return [];
    }
    return [{ order, pos, geocoded: true }];
  });
}

function readJsonCache<T>(key: string): Record<string, T> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeJsonCache<T>(key: string, cache: Record<string, T>, maxEntries = 150) {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(cache).slice(-maxEntries);
    window.localStorage.setItem(key, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* ignore quota errors */
  }
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const R = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLng = ((b[1] - a[1]) * Math.PI) / 180;
  const lat1 = (a[0] * Math.PI) / 180;
  const lat2 = (b[0] * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function pointAlongPolyline(coords: [number, number][], progress: number): [number, number] {
  if (coords.length === 0) return [0, 0];
  if (coords.length === 1 || progress <= 0) return coords[0];
  if (progress >= 1) return coords[coords.length - 1];

  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const d = haversineKm(coords[i - 1], coords[i]);
    segLengths.push(d);
    total += d;
  }
  if (total <= 0) return coords[0];

  let target = total * progress;
  for (let i = 0; i < segLengths.length; i += 1) {
    const seg = segLengths[i];
    if (target <= seg || i === segLengths.length - 1) {
      const ratio = seg > 0 ? Math.min(1, Math.max(0, target / seg)) : 0;
      const a = coords[i];
      const b = coords[i + 1];
      return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
    }
    target -= seg;
  }
  return coords[coords.length - 1];
}

function circlePolygon(centerLng: number, centerLat: number, radiusKm: number, steps = 64): [number, number][] {
  const coords: [number, number][] = [];
  const latRad = (centerLat * Math.PI) / 180;
  const dLat = radiusKm / 110.574;
  const dLng = radiusKm / (111.32 * Math.max(0.15, Math.cos(latRad)));
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * 2 * Math.PI;
    coords.push([centerLng + dLng * Math.cos(theta), centerLat + dLat * Math.sin(theta)]);
  }
  return coords;
}

function radiusBounds(centerLng: number, centerLat: number, radiusKm: number): [[number, number], [number, number]] {
  const latRad = (centerLat * Math.PI) / 180;
  const dLat = (radiusKm * 1.15) / 110.574;
  const dLng = (radiusKm * 1.15) / (111.32 * Math.max(0.15, Math.cos(latRad)));
  return [
    [centerLng - dLng, centerLat - dLat],
    [centerLng + dLng, centerLat + dLat],
  ];
}

function polygonBounds(pts: [number, number][]): [[number, number], [number, number]] {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of pts) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

function approxPolygonRadiusKm(pts: [number, number][]): number {
  if (pts.length < 3) return 1;
  const avgLng = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const avgLat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const avgDist =
    pts.reduce((s, p) => s + haversineKm([avgLat, avgLng], [p[1], p[0]]), 0) / pts.length;
  return Math.max(0.5, Number(avgDist.toFixed(1)));
}

/** Shoelace area approximation in km² for a [lng, lat] polygon. */
function polygonAreaKm2(pts: [number, number][]): number {
  if (pts.length < 3) return 0;
  const avgLat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const kmPerLat = 110.574;
  const kmPerLng = 111.32 * Math.max(0.15, Math.cos((avgLat * Math.PI) / 180));
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const [x1, y1] = [pts[i][0] * kmPerLng, pts[i][1] * kmPerLat];
    const [x2, y2] = [pts[(i + 1) % pts.length][0] * kmPerLng, pts[(i + 1) % pts.length][1] * kmPerLat];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.max(0.1, Number((Math.abs(sum) / 2).toFixed(1)));
}

function polygonPerimeterKm(pts: [number, number][]): number {
  if (pts.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    total += haversineKm([a[1], a[0]], [b[1], b[0]]);
  }
  return Number(total.toFixed(1));
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Restyles live MapLibre vector layers to match Apple Maps (iOS Maps) Day & Night
 * color palettes (land, parks, water, buildings, local streets, and highways).
 */
function applyIosMapPalette(map: MlMap, mode: OpenMapStyleId) {
  if (mode !== 'dark' && mode !== 'liberty') return;
  const layers = map.getStyle()?.layers;
  if (!Array.isArray(layers)) return;

  const isDark = mode === 'dark';
  const palette = isDark
    ? {
        bg: '#1C1C1E',
        land: '#202024',
        park: '#1F3427',
        wood: '#1B2E22',
        water: '#122B44',
        building: '#2B2B30',
        buildingOutline: '#36363C',
        roadLocal: '#38383D',
        roadMajor: '#4A4A52',
        highway: '#5C5C66',
        roadCasing: '#18181B',
      }
    : {
        bg: '#F4F2EC',
        land: '#F4F2EC',
        park: '#D6ECC8',
        wood: '#C7E4B6',
        water: '#A3D3F7',
        building: '#E9E5DC',
        buildingOutline: '#DCD7CC',
        roadLocal: '#FFFFFF',
        roadMajor: '#FFFFFF',
        highway: '#F7C96B',
        roadCasing: '#E2DED5',
      };

  const paint = (id: string, prop: string, val: unknown) => {
    try {
      map.setPaintProperty(id, prop, val);
    } catch {
      /* ignore layers that don't support this paint property */
    }
  };

  for (const layer of layers) {
    const id = layer.id.toLowerCase();
    const src = (layer['source-layer'] ?? '').toLowerCase();
    if (id.startsWith('fleet-')) continue;

    if (layer.type === 'background') {
      paint(layer.id, 'background-color', palette.bg);
      continue;
    }

    if (layer.type === 'fill') {
      if (src.includes('water') || id.includes('water')) {
        paint(layer.id, 'fill-color', palette.water);
        paint(layer.id, 'fill-opacity', 1);
      } else if (id.includes('park') || id.includes('grass') || id.includes('garden') || id.includes('recreation') || src === 'park') {
        paint(layer.id, 'fill-color', palette.park);
        paint(layer.id, 'fill-opacity', 1);
      } else if (id.includes('wood') || id.includes('forest') || id.includes('green')) {
        paint(layer.id, 'fill-color', palette.wood);
        paint(layer.id, 'fill-opacity', 1);
      } else if (src.includes('building') || id.includes('building')) {
        paint(layer.id, 'fill-color', palette.building);
        paint(layer.id, 'fill-outline-color', palette.buildingOutline);
        paint(layer.id, 'fill-opacity', 1);
      } else if (id.includes('landcover') || id.includes('landuse') || id.includes('residential')) {
        paint(layer.id, 'fill-color', palette.land);
        paint(layer.id, 'fill-opacity', 1);
      }
    } else if (layer.type === 'fill-extrusion') {
      if (src.includes('building') || id.includes('building')) {
        paint(layer.id, 'fill-extrusion-color', palette.building);
        paint(layer.id, 'fill-extrusion-opacity', 1);
      }
    } else if (layer.type === 'line') {
      if (src.includes('water') || id.includes('waterway') || id.includes('river')) {
        paint(layer.id, 'line-color', palette.water);
        paint(layer.id, 'line-opacity', 1);
      } else if (id.includes('casing')) {
        paint(layer.id, 'line-color', palette.roadCasing);
        paint(layer.id, 'line-opacity', 1);
      } else if (id.includes('motorway') || id.includes('trunk') || id.includes('highway')) {
        paint(layer.id, 'line-color', palette.highway);
        paint(layer.id, 'line-opacity', 1);
      } else if (id.includes('primary') || id.includes('secondary')) {
        paint(layer.id, 'line-color', palette.roadMajor);
        paint(layer.id, 'line-opacity', 1);
      } else if (src.includes('transportation') || id.includes('road') || id.includes('street') || id.includes('minor') || id.includes('service')) {
        paint(layer.id, 'line-color', palette.roadLocal);
        paint(layer.id, 'line-opacity', 1);
      }
    }
  }
}

/* ------------------- 100% Free Open API integrations -------------------- */

async function freeGeocode(
  query: string,
  near?: BaseLocation | null,
  signal?: AbortSignal,
): Promise<GeoResult | null> {
  const clean = query.trim();
  if (!clean) return null;

  // 1) Try Photon (Komoot OpenStreetMap geocoder — fast, free, no API key)
  try {
    const p = new URLSearchParams({ q: clean, limit: '1' });
    if (near) {
      p.set('lat', String(near.lat));
      p.set('lon', String(near.lng));
    }
    const res = await fetch(`https://photon.komoot.io/api/?${p.toString()}`, { signal });
    if (res.ok) {
      const data = (await res.json()) as {
        features?: {
          geometry?: { coordinates?: [number, number] };
          properties?: { name?: string; street?: string; city?: string; country?: string };
        }[];
      };
      const feat = data.features?.[0];
      const coords = feat?.geometry?.coordinates;
      if (coords && coords.length >= 2 && Number.isFinite(coords[1]) && Number.isFinite(coords[0])) {
        const props = feat.properties ?? {};
        const label = [props.name, props.street, props.city, props.country].filter(Boolean).join(', ');
        return { lat: coords[1], lng: coords[0], displayName: label || clean };
      }
    }
  } catch {
    if (signal?.aborted) return null;
  }

  // 2) Fallback to OpenStreetMap Nominatim (free, no API key)
  const params = new URLSearchParams({ q: clean, format: 'json', limit: '1' });
  if (near) {
    const d = 0.25;
    params.set('viewbox', `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`);
  }
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { lat: string; lon: string; display_name?: string }[];
  if (!Array.isArray(data) || data.length === 0) return null;
  const lat = Number.parseFloat(data[0].lat);
  const lng = Number.parseFloat(data[0].lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, displayName: data[0].display_name };
}

async function osrmDirections(
  from: [number, number],
  to: [number, number],
  signal?: AbortSignal,
): Promise<RoadRoute | null> {
  const url = `https://router.project-osrm.org/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson`;
  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[];
  };
  const route = data.routes?.[0];
  const raw = route?.geometry?.coordinates;
  if (!route || !Array.isArray(raw) || raw.length < 2) return null;
  return {
    coords: raw.map(([lng, lat]) => [lat, lng]),
    distanceKm: Math.max(0.1, Number((route.distance / 1000).toFixed(1))),
    durationMin: Math.max(2, Math.round(route.duration / 60)),
  };
}

/* ------------------- iOS Apple Maps Marker DOM builders ------------------ */

function createKitchenEl(name: string, dark: boolean): HTMLElement {
  const safeName = escapeHtml(name || 'Kitchen');
  const pillBg = dark ? 'rgba(28,28,30,0.82)' : 'rgba(255,255,255,0.92)';
  const pillFg = dark ? '#ffffff' : '#1c1c1e';
  const border = dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)';
  const el = document.createElement('div');
  el.style.cssText = 'position:relative;width:36px;height:36px;cursor:pointer;';
  el.innerHTML = `
    <div style="width:36px;height:36px;display:flex;align-items:center;justify-content:center;background:#FF9F0A;color:#ffffff;border-radius:9999px;border:2.5px solid #ffffff;box-shadow:0 6px 18px rgba(0,0,0,.32);">
      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/><path d="m19 5-7 7"/></svg>
    </div>
    <div style="position:absolute;top:40px;left:50%;transform:translateX(-50%);background:${pillBg};color:${pillFg};border:1px solid ${border};backdrop-filter:blur(14px);font-size:10px;font-weight:600;padding:2px 8px;border-radius:9999px;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,.22);letter-spacing:-0.01em;">
      ${safeName}
    </div>
  `;
  return el;
}

function createOrderEl(o: MapOrderPoint, selected: boolean): HTMLElement {
  const color = o.delivered ? '#30D158' : o.late ? '#FF453A' : '#FF9F0A';
  const size = selected ? 30 : 22;
  const ring = selected ? '3px solid #0A84FF' : '2.5px solid #ffffff';
  const el = document.createElement('div');
  el.style.cssText = `position:relative;width:${size}px;height:${size}px;cursor:pointer;transition:transform .18s ease;`;
  el.innerHTML = `
    <div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:${ring};box-shadow:0 4px 12px rgba(0,0,0,.28);display:flex;align-items:center;justify-content:center;color:#ffffff;font-size:${selected ? 10 : 9}px;font-weight:700;">
      ${o.delivered ? '✓' : String(o.orderNumber).slice(-2)}
    </div>
  `;
  return el;
}

function createRiderEl(riderName: string, late: boolean, etaMin: number): HTMLElement {
  const first = escapeHtml((riderName || 'Rider').split(' ')[0]);
  const bg = late ? '#FF453A' : '#0A84FF';
  const halo = late ? 'rgba(255,69,58,0.26)' : 'rgba(10,132,255,0.28)';
  const el = document.createElement('div');
  el.style.cssText = 'position:relative;width:28px;height:28px;cursor:pointer;z-index:2;';
  el.innerHTML = `
    <div style="width:28px;height:28px;border-radius:9999px;background:${bg};border:2.5px solid #ffffff;box-shadow:0 0 0 7px ${halo},0 4px 12px rgba(0,0,0,.32);display:flex;align-items:center;justify-content:center;color:#ffffff;">
      <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>
    </div>
    <div style="position:absolute;bottom:33px;left:50%;transform:translateX(-50%);background:rgba(28,28,30,0.84);backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,0.14);color:#ffffff;font-size:9.5px;font-weight:600;padding:1.5px 7px;border-radius:9999px;white-space:nowrap;box-shadow:0 4px 10px rgba(0,0,0,.26);">
      ${first} · <span style="color:#64D2FF;">${etaMin}m</span>
    </div>
  `;
  return el;
}

function createGpsEl(): HTMLElement {
  const el = document.createElement('div');
  el.style.cssText =
    'width:18px;height:18px;border-radius:9999px;background:#0A84FF;border:3px solid #ffffff;box-shadow:0 0 0 8px rgba(10,132,255,0.26),0 2px 8px rgba(0,0,0,0.3);cursor:pointer;';
  return el;
}

/* ------------------------------- Component ------------------------------- */

export default function DeliveryMap({
  base,
  zones,
  orders = [],
  selectedOrderKey = null,
  onSelectOrder,
  selectedZoneId: controlledZoneId,
  onSelectZone,
  onMarkDelivered,
  onRoadCount = 0,
  expanded = false,
  onToggleExpand,
  onPickBase,
  pickBaseMode: controlledPickBase,
  onPickBaseModeChange,
  drawMode = false,
  onToggleDraw,
  initialPolygon = null,
  onFinishPolygon,
  onCancelDraw,
  className = 'h-full',
}: {
  base: BaseLocation | null;
  zones: DeliveryZone[];
  orders?: MapOrderPoint[];
  selectedOrderKey?: string | null;
  onSelectOrder?: (key: string | null) => void;
  selectedZoneId?: string | null;
  onSelectZone?: (id: string | null) => void;
  onMarkDelivered?: (orderNumber: number, createdAt: number) => void;
  zoneCounts?: Record<string, number>;
  onRoadCount?: number;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onPickBase?: (lat: number, lng: number) => void;
  pickBaseMode?: boolean;
  onPickBaseModeChange?: (v: boolean) => void;
  drawMode?: boolean;
  onToggleDraw?: () => void;
  initialPolygon?: [number, number][] | null;
  onFinishPolygon?: (polygon: [number, number][], approxRadiusKm: number) => void;
  onCancelDraw?: () => void;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapDivRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const mlRef = useRef<MlGlGlobal | null>(null);
  const markersRef = useRef<MlMarker[]>([]);
  const riderMarkersRef = useRef<MlMarker[]>([]);
  const gpsMarkerRef = useRef<MlMarker | null>(null);
  const searchMarkerRef = useRef<MlMarker | null>(null);
  const draftMarkersRef = useRef<MlMarker[]>([]);
  const draftPointsRef = useRef<[number, number][]>([]);
  const initialPolyRef = useRef<[number, number][] | null>(initialPolygon);
  initialPolyRef.current = initialPolygon;

  const [mapReady, setMapReady] = useState(false);
  const [styleSeq, setStyleSeq] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [styleId, setStyleId] = useState<OpenMapStyleId>(() => {
    if (typeof window === 'undefined') return 'dark';
    try {
      const saved = window.localStorage.getItem(MAP_STYLE_KEY);
      if (saved === 'dark' || saved === 'liberty' || saved === 'bright' || saved === 'positron') return saved;
    } catch {
      /* ignore */
    }
    return 'dark';
  });

  const [is3D, setIs3D] = useState(false);
  const [bearing, setBearing] = useState(0);
  const [modesOpen, setModesOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const compassDragRef = useRef<{ startX: number; startBearing: number; moved: boolean } | null>(null);
  const [internalZoneId, setInternalZoneId] = useState<string | null>(null);
  const selectedZoneId = controlledZoneId !== undefined ? controlledZoneId : internalZoneId;
  const setSelectedZoneId = (next: string | null) => {
    if (onSelectZone) onSelectZone(next);
    else setInternalZoneId(next);
  };
  const [internalPickBase, setInternalPickBase] = useState(false);
  const pickBaseMode = controlledPickBase !== undefined ? controlledPickBase : internalPickBase;
  const setPickBaseMode = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(pickBaseMode) : next;
    if (onPickBaseModeChange) onPickBaseModeChange(resolved);
    else setInternalPickBase(resolved);
  };

  const [draftPoints, setDraftPoints] = useState<[number, number][]>([]);
  draftPointsRef.current = draftPoints;
  useEffect(() => {
    if (!drawMode) {
      setDraftPoints([]);
    } else if (initialPolygon && initialPolygon.length >= 3) {
      setDraftPoints(initialPolygon);
      mapRef.current?.fitBounds(polygonBounds(initialPolygon), { padding: 64, duration: 600, maxZoom: 15 });
    }
  }, [drawMode, initialPolygon]);

  const [placeQuery, setPlaceQuery] = useState('');
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [placeError, setPlaceError] = useState('');
  const [searchPin, setSearchPin] = useState<GeoResult | null>(null);

  // Lightweight 15s ticker for rider progress (no 1.5s DOM thrashing)
  const [liveNow, setLiveNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setLiveNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  // Live Device GPS
  const [gpsActive, setGpsActive] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const [gpsPos, setGpsPos] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const gpsWatchRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (gpsWatchRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
      }
    };
  }, []);

  const toggleLiveGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Geolocation is not supported in this browser.');
      return;
    }
    if (gpsActive) {
      if (gpsWatchRef.current !== null) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
        gpsWatchRef.current = null;
      }
      setGpsActive(false);
      setGpsLoading(false);
      setGpsError('');
      return;
    }
    setGpsError('');
    setGpsLoading(true);
    setGpsActive(true);
    let firstFix = true;
    gpsWatchRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const accuracy = Math.round(position.coords.accuracy || 30);
        setGpsPos({ lat, lng, accuracy });
        setGpsLoading(false);
        if (firstFix) {
          firstFix = false;
          mapRef.current?.flyTo({ center: [lng, lat], zoom: 14, duration: 800 });
        }
      },
      (err) => {
        setGpsLoading(false);
        setGpsActive(false);
        setGpsError(err.message || 'Could not access live GPS location.');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  };

  // Prioritize selected + newest/active orders up to MAX_MAP_ORDERS so 400+ orders never lag the map
  const visibleOrders = useMemo(() => {
    if (orders.length <= MAX_MAP_ORDERS) return orders;
    const picked = orders.slice(0, MAX_MAP_ORDERS);
    if (selectedOrderKey && !picked.some((o) => o.key === selectedOrderKey)) {
      const sel = orders.find((o) => o.key === selectedOrderKey);
      if (sel) return [sel, ...picked.slice(0, MAX_MAP_ORDERS - 1)];
    }
    return picked;
  }, [orders, selectedOrderKey]);

  // Free geocoding cache (Photon + Nominatim), capped to avoid flooding on large histories
  const [geoCache, setGeoCache] = useState<Record<string, GeoResult>>(() => readJsonCache<GeoResult>(GEOCODE_CACHE_KEY));
  const addressQueries = JSON.stringify(
    [...new Set(visibleOrders.map((o) => o.address.trim()).filter((a) => a.length >= 4))]
      .slice(0, MAX_AUTO_GEOCODE)
      .sort(),
  );
  const baseLat = base?.lat;
  const baseLng = base?.lng;

  useEffect(() => {
    if (baseLat === undefined || baseLng === undefined) return;
    const controller = new AbortController();
    const addresses = JSON.parse(addressQueries) as string[];
    const cached = readJsonCache<GeoResult>(GEOCODE_CACHE_KEY);
    const pending = addresses.filter((address) => !cached[address.toLowerCase()]);
    if (pending.length === 0) return;

    void (async () => {
      for (const address of pending) {
        if (controller.signal.aborted) return;
        try {
          const hit = await freeGeocode(address, { name: '', lat: baseLat, lng: baseLng }, controller.signal);
          if (hit && !controller.signal.aborted) {
            setGeoCache((prev) => {
              const next = { ...prev, [address.toLowerCase()]: hit };
              writeJsonCache(GEOCODE_CACHE_KEY, next, 200);
              return next;
            });
          }
        } catch {
          if (controller.signal.aborted) return;
        }
        await new Promise((r) => setTimeout(r, 900));
      }
    })();

    return () => controller.abort();
  }, [addressQueries, baseLat, baseLng]);

  const ringedZones = useMemo(
    () =>
      zones
        .filter((z) => (z.polygon && z.polygon.length >= 3) || z.radiusKm !== null)
        .sort((a, b) => (b.radiusKm ?? 0) - (a.radiusKm ?? 0)),
    [zones],
  );

  const plottedOrders = useMemo(
    () => (base ? locatedOrderPoints(visibleOrders, geoCache) : []),
    [base, visibleOrders, geoCache],
  );

  // Real road routes via free OSRM (capped to top 10 active deliveries for speed)
  const [routeCache, setRouteCache] = useState<Record<string, RoadRoute>>(() => readJsonCache<RoadRoute>(ROUTE_CACHE_KEY));
  const activeRouteRequests = useMemo(() => {
    if (baseLat === undefined || baseLng === undefined) return [];
    return plottedOrders
      .filter((p) => !p.order.delivered)
      .slice(0, 10)
      .map((p) => ({
        key: `${baseLat.toFixed(4)},${baseLng.toFixed(4)}->${p.pos[0].toFixed(4)},${p.pos[1].toFixed(4)}`,
        to: p.pos,
      }));
  }, [plottedOrders, baseLat, baseLng]);

  const routeSignature = JSON.stringify(activeRouteRequests.map((r) => r.key).sort());

  useEffect(() => {
    if (baseLat === undefined || baseLng === undefined) return;
    const controller = new AbortController();
    const cached = readJsonCache<RoadRoute>(ROUTE_CACHE_KEY);
    const missing = activeRouteRequests.filter((r) => !cached[r.key]);
    if (missing.length === 0) return;

    void (async () => {
      for (const req of missing) {
        if (controller.signal.aborted) return;
        try {
          const route = await osrmDirections([baseLat, baseLng], req.to, controller.signal);
          if (route && !controller.signal.aborted) {
            setRouteCache((prev) => {
              const next = { ...prev, [req.key]: route };
              writeJsonCache(ROUTE_CACHE_KEY, next, 120);
              return next;
            });
          }
        } catch {
          if (controller.signal.aborted) return;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    })();

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSignature, baseLat, baseLng]);

  const styleIdRef = useRef<OpenMapStyleId>(styleId);
  styleIdRef.current = styleId;

  const pickBaseRef = useRef({ enabled: false, onPickBase });
  pickBaseRef.current = { enabled: !drawMode && Boolean(onPickBase) && (!base || pickBaseMode), onPickBase };

  const drawModeRef = useRef(drawMode);
  drawModeRef.current = drawMode;

  // Initialize MapLibre GL JS instance once
  useEffect(() => {
    let cancelled = false;
    void loadMapLibreGl()
      .then((maplibregl) => {
        if (cancelled || !mapDivRef.current) return;
        mlRef.current = maplibregl;

        const initCenter: [number, number] = base ? [base.lng, base.lat] : [74.3587, 31.5204];
        const map = new maplibregl.Map({
          container: mapDivRef.current,
          style: OPEN_MAP_STYLES[styleId].url,
          center: initCenter,
          zoom: base ? 12.2 : 11,
          pitch: 0,
          attributionControl: true,
        });
        mapRef.current = map;

        const onStyleReady = () => {
          if (cancelled) return;
          applyIosMapPalette(map, styleIdRef.current);
          setMapReady(true);
          setStyleSeq((s) => s + 1);
        };

        map.on('load', onStyleReady);
        map.on('style.load', onStyleReady);
        map.on('rotate', () => {
          if (!cancelled) setBearing(map.getBearing());
        });
        map.on('mousemove', (e) => {
          if (!drawModeRef.current || initialPolyRef.current) return;
          const pts = draftPointsRef.current;
          if (pts.length === 0) return;
          const cursor: [number, number] = [Number(e.lngLat.lng.toFixed(5)), Number(e.lngLat.lat.toFixed(5))];
          const ring = [...pts, cursor];
          const sLine = map.getSource('fleet-draft-line');
          if (sLine) {
            sLine.setData({
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  properties: {},
                  geometry: { type: 'LineString', coordinates: ring.length >= 3 ? [...ring, ring[0]] : ring },
                },
              ],
            });
          }
        });
        map.on('click', (e) => {
          const lat = Number(e.lngLat.lat.toFixed(5));
          const lng = Number(e.lngLat.lng.toFixed(5));
          if (drawModeRef.current) {
            setDraftPoints((prev) => [...prev, [lng, lat]]);
            return;
          }
          if (pickBaseRef.current.enabled && pickBaseRef.current.onPickBase) {
            setPickBaseMode(false);
            pickBaseRef.current.onPickBase(lat, lng);
          }
        });
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Failed to initialize OpenFreeMap.');
      });

    return () => {
      cancelled = true;
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      riderMarkersRef.current.forEach((m) => m.remove());
      riderMarkersRef.current = [];
      gpsMarkerRef.current?.remove();
      searchMarkerRef.current?.remove();
      draftMarkersRef.current.forEach((m) => m.remove());
      draftMarkersRef.current = [];
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep WebGL canvas sized smoothly on panel resize / expand
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      mapRef.current?.resize();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const canPickOnClick = !drawMode && Boolean(onPickBase) && (!base || pickBaseMode);
  useEffect(() => {
    const canvas = mapRef.current?.getCanvas();
    if (canvas) canvas.style.cursor = drawMode || canPickOnClick ? 'crosshair' : '';
  }, [drawMode, canPickOnClick, mapReady]);

  const selectStyle = (next: OpenMapStyleId) => {
    setStyleId(next);
    try {
      window.localStorage.setItem(MAP_STYLE_KEY, next);
    } catch {
      /* ignore */
    }
    if (mapRef.current) {
      mapRef.current.setStyle(OPEN_MAP_STYLES[next].url);
    }
  };

  const toggle3D = () => {
    setIs3D((prev) => {
      const next = !prev;
      mapRef.current?.easeTo({ pitch: next ? 48 : 0, bearing: next ? -12 : 0, duration: 600 });
      return next;
    });
  };

  // Sync GeoJSON Zone Rings + Active OSRM Road Routes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const zoneFeatures =
      ringedZones.length > 0
        ? ringedZones.flatMap((z, idx) => {
            const color = RING_COLORS[idx % RING_COLORS.length];
            const isSel = selectedZoneId === z.id;
            let ring: [number, number][] | null = null;
            if (z.polygon && z.polygon.length >= 3) {
              ring = [...z.polygon, z.polygon[0]];
            } else if (base && z.radiusKm !== null) {
              ring = circlePolygon(base.lng, base.lat, z.radiusKm);
            }
            if (!ring) return [];
            return [
              {
                type: 'Feature',
                properties: {
                  color,
                  fillOpacity: isSel ? 0.22 : 0.09,
                  lineWidth: isSel ? 3 : 2,
                },
                geometry: {
                  type: 'Polygon',
                  coordinates: [ring],
                },
              },
            ];
          })
        : [];

    const zoneData = { type: 'FeatureCollection', features: zoneFeatures };
    const existingZones = map.getSource('fleet-zones');
    if (existingZones) {
      existingZones.setData(zoneData);
    } else {
      map.addSource('fleet-zones', { type: 'geojson', data: zoneData });
      map.addLayer({
        id: 'fleet-zones-fill',
        type: 'fill',
        source: 'fleet-zones',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['get', 'fillOpacity'],
        },
      });
      map.addLayer({
        id: 'fleet-zones-line',
        type: 'line',
        source: 'fleet-zones',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'lineWidth'],
          'line-dasharray': [4, 3],
        },
      });
    }

    const routeFeatures = base
      ? plottedOrders
          .filter((p) => !p.order.delivered)
          .map(({ order, pos }) => {
            const rKey = `${base.lat.toFixed(4)},${base.lng.toFixed(4)}->${pos[0].toFixed(4)},${pos[1].toFixed(4)}`;
            const road = routeCache[rKey];
            const coordsLngLat = road
              ? road.coords.map(([lat, lng]) => [lng, lat])
              : [
                  [base.lng, base.lat],
                  [pos[1], pos[0]],
                ];
            const isSelected = selectedOrderKey === order.key;
            return {
              type: 'Feature',
              properties: {
                color: order.late ? '#FF453A' : isSelected ? '#007AFF' : '#0A84FF',
                casing: order.late ? '#8B1510' : '#004B9A',
                width: isSelected ? 6 : 4.5,
                opacity: isSelected ? 1 : 0.88,
              },
              geometry: {
                type: 'LineString',
                coordinates: coordsLngLat,
              },
            };
          })
      : [];

    const routeData = { type: 'FeatureCollection', features: routeFeatures };
    const existingRoutes = map.getSource('fleet-routes');
    if (existingRoutes) {
      existingRoutes.setData(routeData);
    } else {
      map.addSource('fleet-routes', { type: 'geojson', data: routeData });
      map.addLayer({
        id: 'fleet-routes-casing',
        type: 'line',
        source: 'fleet-routes',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': ['get', 'casing'],
          'line-width': ['+', ['get', 'width'], 3],
          'line-opacity': 0.9,
        },
      });
      map.addLayer({
        id: 'fleet-routes-line',
        type: 'line',
        source: 'fleet-routes',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'width'],
          'line-opacity': ['get', 'opacity'],
        },
      });
    }
  }, [mapReady, styleSeq, base, ringedZones, selectedZoneId, plottedOrders, routeCache, selectedOrderKey]);

  // Sync live draft geofence polygon + draggable vertex handles (zero mousemove re-renders)
  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = mlRef.current;
    if (!map || !mapReady) return;

    const polyFeatures =
      draftPoints.length >= 3
        ? [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'Polygon',
                coordinates: [[...draftPoints, draftPoints[0]]],
              },
            },
          ]
        : [];

    const lineFeatures =
      draftPoints.length >= 2
        ? [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: draftPoints.length >= 3 ? [...draftPoints, draftPoints[0]] : draftPoints,
              },
            },
          ]
        : [];

    const draftPolyData = { type: 'FeatureCollection', features: polyFeatures };
    const draftLineData = { type: 'FeatureCollection', features: lineFeatures };

    const sPoly = map.getSource('fleet-draft-poly');
    if (sPoly) sPoly.setData(draftPolyData);
    else {
      map.addSource('fleet-draft-poly', { type: 'geojson', data: draftPolyData });
      map.addLayer({
        id: 'fleet-draft-poly-fill',
        type: 'fill',
        source: 'fleet-draft-poly',
        paint: { 'fill-color': '#0A84FF', 'fill-opacity': 0.2 },
      });
    }

    const sLine = map.getSource('fleet-draft-line');
    if (sLine) sLine.setData(draftLineData);
    else {
      map.addSource('fleet-draft-line', { type: 'geojson', data: draftLineData });
      map.addLayer({
        id: 'fleet-draft-line-stroke',
        type: 'line',
        source: 'fleet-draft-line',
        paint: { 'line-color': '#0A84FF', 'line-width': 2.8, 'line-dasharray': [3, 2] },
      });
    }

    // Draggable vertex handles (drag any corner to reshape live, right-click to remove)
    draftMarkersRef.current.forEach((m) => m.remove());
    draftMarkersRef.current = [];
    if (drawMode && maplibregl) {
      draftPoints.forEach((pt, idx) => {
        const el = document.createElement('div');
        el.style.cssText =
          'width:18px;height:18px;border-radius:9999px;background:#000000;color:#ffffff;border:2.5px solid #ffffff;box-shadow:0 3px 10px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;cursor:move;';
        el.textContent = String(idx + 1);
        el.title = 'Drag corner to reshape · Right-click to delete point';
        el.oncontextmenu = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          setDraftPoints((prev) => prev.filter((_, i) => i !== idx));
        };
        const marker = new maplibregl.Marker({ element: el, draggable: true })
          .setLngLat(pt)
          .addTo(map);
        marker.on('dragend', () => {
          const next = marker.getLngLat();
          setDraftPoints((prev) =>
            prev.map((p, i) => (i === idx ? [Number(next.lng.toFixed(5)), Number(next.lat.toFixed(5))] : p)),
          );
        });
        draftMarkersRef.current.push(marker);
      });
    }
  }, [mapReady, styleSeq, draftPoints, drawMode]);

  // Sync Kitchen Base + Order Destination Markers
  const isDark = OPEN_MAP_STYLES[styleId].dark;
  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = mlRef.current;
    if (!map || !maplibregl || !mapReady) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    if (base) {
      const kPopup = new maplibregl.Popup({ offset: 24, maxWidth: '220px' }).setHTML(`
        <div style="font-size:11.5px;line-height:1.4;padding:2px;">
          <div style="font-weight:700;color:#111827;">${escapeHtml(base.name)}</div>
          <div style="font-family:monospace;font-size:10.5px;color:#6b7280;margin-top:2px;">${base.lat.toFixed(5)}, ${base.lng.toFixed(5)}</div>
          <div style="font-size:10px;font-weight:600;text-transform:uppercase;color:#9ca3af;margin-top:4px;">Kitchen Base Hub</div>
        </div>
      `);
      const kMarker = new maplibregl.Marker({ element: createKitchenEl(base.name, isDark) })
        .setLngLat([base.lng, base.lat])
        .setPopup(kPopup)
        .addTo(map);
      markersRef.current.push(kMarker);
    }

    for (const { order, pos } of plottedOrders) {
      const selected = selectedOrderKey === order.key;
      const rKey = base
        ? `${base.lat.toFixed(4)},${base.lng.toFixed(4)}->${pos[0].toFixed(4)},${pos[1].toFixed(4)}`
        : '';
      const road = rKey ? routeCache[rKey] : undefined;
      const distKm = base
        ? road
          ? road.distanceKm
          : Number(haversineKm([base.lat, base.lng], pos).toFixed(1))
        : null;

      const popupEl = document.createElement('div');
      popupEl.style.cssText = 'min-width:190px;font-size:11.5px;line-height:1.45;';
      const badgeBg = order.delivered ? '#ecfdf5' : order.late ? '#fef2f2' : '#fffbeb';
      const badgeFg = order.delivered ? '#047857' : order.late ? '#b91c1c' : '#b45309';
      const badgeTxt = order.delivered ? 'Delivered' : order.late ? `Late · ${order.minutes}m` : `${order.minutes}m`;

      popupEl.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <strong style="color:#111827;">Order #${order.orderNumber}</strong>
          <span style="background:${badgeBg};color:${badgeFg};font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px;">${badgeTxt}</span>
        </div>
        <div style="color:#374151;margin-top:4px;">${escapeHtml(order.address || 'No address')}</div>
        <div style="display:flex;justify-content:space-between;color:#6b7280;font-size:11px;margin-top:6px;">
          <span>Rider: ${escapeHtml(order.riderName || 'Unassigned')}</span>
          <strong style="color:#111827;">${escapeHtml(formatMoney(fromPaisa(order.feePaisa)))}</strong>
        </div>
        ${
          distKm !== null
            ? `<div style="display:flex;justify-content:space-between;color:#6b7280;font-size:11px;margin-top:2px;">
                <span>${road ? 'Road route' : 'Straight dist.'}</span>
                <strong style="color:#111827;">${distKm} km${road ? ` · ${road.durationMin}m` : ''}</strong>
              </div>`
            : ''
        }
      `;

      if (!order.delivered && onMarkDelivered) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = '✓ Mark Delivered';
        btn.style.cssText =
          'margin-top:8px;width:100%;border:none;border-radius:6px;background:#111827;color:#ffffff;padding:6px 10px;font-size:11px;font-weight:600;cursor:pointer;';
        btn.onclick = () => onMarkDelivered(order.orderNumber, order.createdAt);
        popupEl.appendChild(btn);
      }

      const el = createOrderEl(order, selected);
      el.addEventListener('click', () => onSelectOrder?.(selected ? null : order.key));

      const popup = new maplibregl.Popup({ offset: 18, maxWidth: '250px' }).setDOMContent(popupEl);
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([pos[1], pos[0]])
        .setPopup(popup)
        .addTo(map);
      markersRef.current.push(marker);
    }
  }, [mapReady, styleSeq, base, isDark, plottedOrders, routeCache, selectedOrderKey, onSelectOrder, onMarkDelivered]);

  // Sync Live Animated Rider Beacons along road routes
  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = mlRef.current;
    if (!map || !maplibregl || !mapReady || !base) return;

    riderMarkersRef.current.forEach((m) => m.remove());
    riderMarkersRef.current = [];

    for (const { order, pos } of plottedOrders) {
      if (order.delivered) continue;
      const rKey = `${base.lat.toFixed(4)},${base.lng.toFixed(4)}->${pos[0].toFixed(4)},${pos[1].toFixed(4)}`;
      const road = routeCache[rKey];
      const coords: [number, number][] = road?.coords ?? [[base.lat, base.lng], pos];
      const distKm = road ? road.distanceKm : Number(haversineKm([base.lat, base.lng], pos).toFixed(1));
      const totalEta = road ? road.durationMin : Math.max(5, Math.round(distKm * 3.2));

      const elapsedMin = Math.max(0.5, (liveNow - order.createdAt) / 60_000);
      const progress = Math.min(0.92, Math.max(0.08, elapsedMin / Math.max(totalEta + 6, 14)));
      const riderPos = pointAlongPolyline(coords, progress);
      const remainingMin = Math.max(1, Math.round(totalEta * (1 - progress)));

      const el = createRiderEl(order.riderName, order.late, remainingMin);
      el.addEventListener('click', () => onSelectOrder?.(order.key));

      const popup = new maplibregl.Popup({ offset: 18, maxWidth: '220px' }).setHTML(`
        <div style="font-size:11.5px;line-height:1.45;">
          <div style="display:flex;justify-content:space-between;gap:8px;">
            <strong style="color:#111827;">${escapeHtml(order.riderName || 'Rider')}</strong>
            <span style="background:#e0f2fe;color:#0369a1;font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px;">#${order.orderNumber}</span>
          </div>
          <div style="display:flex;justify-content:space-between;color:#6b7280;margin-top:4px;">
            <span>Road distance</span><strong style="color:#111827;">${distKm} km</strong>
          </div>
          <div style="display:flex;justify-content:space-between;color:#6b7280;margin-top:2px;">
            <span>Live ETA</span><strong style="color:#047857;">~${remainingMin} min</strong>
          </div>
        </div>
      `);

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([riderPos[1], riderPos[0]])
        .setPopup(popup)
        .addTo(map);
      riderMarkersRef.current.push(marker);
    }
  }, [mapReady, styleSeq, base, plottedOrders, routeCache, liveNow, onSelectOrder]);

  // Sync Live GPS Marker
  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = mlRef.current;
    gpsMarkerRef.current?.remove();
    gpsMarkerRef.current = null;
    if (!map || !maplibregl || !mapReady || !gpsPos) return;

    const el = document.createElement('div');
    el.style.cssText = 'font-size:11.5px;min-width:175px;';
    el.innerHTML = `
      <strong style="color:#111827;">Your Live GPS Location</strong>
      <div style="font-family:monospace;font-size:10.5px;color:#6b7280;margin-top:2px;">
        ${gpsPos.lat.toFixed(5)}, ${gpsPos.lng.toFixed(5)} (±${gpsPos.accuracy}m)
      </div>
    `;
    if (onPickBase) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Set as Kitchen Base';
      btn.style.cssText =
        'margin-top:8px;width:100%;border:none;border-radius:6px;background:#111827;color:#fff;padding:6px 10px;font-size:11px;font-weight:600;cursor:pointer;';
      btn.onclick = () => onPickBase(Number(gpsPos.lat.toFixed(5)), Number(gpsPos.lng.toFixed(5)));
      el.appendChild(btn);
    }

    const popup = new maplibregl.Popup({ offset: 14 }).setDOMContent(el);
    gpsMarkerRef.current = new maplibregl.Marker({ element: createGpsEl() })
      .setLngLat([gpsPos.lng, gpsPos.lat])
      .setPopup(popup)
      .addTo(map);
  }, [mapReady, styleSeq, gpsPos, onPickBase]);

  // Sync Search Pin Marker
  useEffect(() => {
    const map = mapRef.current;
    const maplibregl = mlRef.current;
    searchMarkerRef.current?.remove();
    searchMarkerRef.current = null;
    if (!map || !maplibregl || !mapReady || !searchPin) return;

    const el = document.createElement('div');
    el.style.cssText = 'font-size:11.5px;min-width:175px;';
    el.innerHTML = `<strong style="color:#111827;">${escapeHtml(searchPin.displayName || `${searchPin.lat}, ${searchPin.lng}`)}</strong>`;
    if (onPickBase) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Set as Kitchen Base';
      btn.style.cssText =
        'margin-top:8px;width:100%;border:none;border-radius:6px;background:#111827;color:#fff;padding:6px 10px;font-size:11px;font-weight:600;cursor:pointer;';
      btn.onclick = () => {
        onPickBase(searchPin.lat, searchPin.lng);
        setSearchPin(null);
      };
      el.appendChild(btn);
    }
    const popup = new maplibregl.Popup({ offset: 22 }).setDOMContent(el);
    searchMarkerRef.current = new maplibregl.Marker({ color: '#111827' })
      .setLngLat([searchPin.lng, searchPin.lat])
      .setPopup(popup)
      .addTo(map);
  }, [mapReady, styleSeq, searchPin, onPickBase]);

  // Fly to selected order when clicked from queue
  useEffect(() => {
    if (!selectedOrderKey || !mapRef.current) return;
    const hit = plottedOrders.find((p) => p.order.key === selectedOrderKey);
    if (!hit) return;
    mapRef.current.flyTo({ center: [hit.pos[1], hit.pos[0]], zoom: 14, duration: 750 });
  }, [selectedOrderKey, plottedOrders]);

  const fitZoneOrRecenter = (radiusKm?: number | null) => {
    const map = mapRef.current;
    if (!map) return;
    const targetLng = base?.lng ?? gpsPos?.lng ?? 74.3587;
    const targetLat = base?.lat ?? gpsPos?.lat ?? 31.5204;
    if (radiusKm && radiusKm > 0) {
      map.fitBounds(radiusBounds(targetLng, targetLat, radiusKm), { padding: 42, duration: 750, maxZoom: 15 });
    } else {
      map.flyTo({ center: [targetLng, targetLat], zoom: 13, duration: 700 });
    }
  };

  const maxRadiusKm = useMemo(() => {
    if (selectedZoneId) {
      const sel = ringedZones.find((z) => z.id === selectedZoneId);
      if (sel?.radiusKm) return sel.radiusKm;
    }
    return ringedZones.reduce((mx, z) => Math.max(mx, z.radiusKm ?? 0), 0) || null;
  }, [ringedZones, selectedZoneId]);

  // Auto-fit when a controlled zone is selected from the Zone Map sidebar
  useEffect(() => {
    if (!controlledZoneId || !mapReady) return;
    const hit = ringedZones.find((z) => z.id === controlledZoneId);
    if (hit?.polygon && hit.polygon.length >= 3) {
      mapRef.current?.fitBounds(polygonBounds(hit.polygon), { padding: 56, duration: 750, maxZoom: 15 });
    } else if (hit?.radiusKm) {
      fitZoneOrRecenter(hit.radiusKm);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlledZoneId, mapReady]);

  const handlePlaceSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = placeQuery.trim();
    if (!q) return;
    setSearchingPlace(true);
    setPlaceError('');
    try {
      const hit = await freeGeocode(q, base);
      if (hit) {
        setSearchPin(hit);
        mapRef.current?.flyTo({ center: [hit.lng, hit.lat], zoom: 14, duration: 800 });
      } else {
        setPlaceError('No location found. Try a more specific address.');
      }
    } catch {
      setPlaceError('Location search is unavailable. Check your connection.');
    } finally {
      setSearchingPlace(false);
    }
  };

  const selectedRouteSummary = useMemo(() => {
    if (!selectedOrderKey || !base) return null;
    const hit = plottedOrders.find((p) => p.order.key === selectedOrderKey);
    if (!hit) return null;
    const rKey = `${base.lat.toFixed(4)},${base.lng.toFixed(4)}->${hit.pos[0].toFixed(4)},${hit.pos[1].toFixed(4)}`;
    const road = routeCache[rKey];
    const distKm = road ? road.distanceKm : Number(haversineKm([base.lat, base.lng], hit.pos).toFixed(1));
    const etaMin = road ? road.durationMin : Math.max(4, Math.round(distKm * 3.2));
    return { order: hit.order, distKm, etaMin, isRoad: Boolean(road) };
  }, [selectedOrderKey, base, plottedOrders, routeCache]);

  const liveClock = useMemo(
    () =>
      new Date(liveNow).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    [liveNow],
  );

  const activeStyle = OPEN_MAP_STYLES[styleId];
  const iosGlass = isDark
    ? 'border-white/15 bg-[#1c1c1e]/80 text-white shadow-[0_8px_30px_rgba(0,0,0,0.45)] backdrop-blur-xl backdrop-saturate-150'
    : 'border-black/10 bg-white/82 text-[#1c1c1e] shadow-[0_8px_28px_rgba(0,0,0,0.12)] backdrop-blur-xl backdrop-saturate-150';
  const iosDivider = isDark ? 'border-white/12' : 'border-black/10';
  const iosBtnHover = isDark ? 'hover:bg-white/12' : 'hover:bg-black/6';

  return (
    <div
      ref={wrapRef}
      className={`relative overflow-hidden rounded-2xl border ${isDark ? 'border-white/10' : 'border-black/10'} shadow-xl ${className}`}
      style={{ background: activeStyle.bg }}
    >
      {/* MapLibre GL WebGL Canvas (solid colors) */}
      <div ref={mapDivRef} className="h-full w-full" />

      {!base && zones.length === 0 && orders.length === 0 && (
        <div className="absolute inset-0 z-[500] flex items-center justify-center bg-white p-6">
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
            <p className="text-sm font-semibold text-gray-900">No data yet</p>
            <p className="max-w-md text-xs leading-relaxed text-gray-500">
              Delivery pins appear here once a kitchen base and delivery orders exist.
            </p>
          </div>
        </div>
      )}

      {!mapReady && !loadError && (
        <div className="pointer-events-none absolute inset-0 z-[350] flex items-center justify-center bg-[#1c1c1e]/70 backdrop-blur-sm">
          <div className={`flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-semibold ${iosGlass}`}>
            <Loader2 className="h-4 w-4 animate-spin text-[#0A84FF]" />
            Loading Maps…
          </div>
        </div>
      )}

      {loadError && (
        <div className="absolute inset-0 z-[450] flex items-center justify-center bg-[#1c1c1e]/95 p-6 text-center">
          <div className="max-w-sm rounded-2xl border border-[#FF453A]/30 bg-[#2c2c2e] p-4 text-xs text-[#FF453A] shadow-2xl">
            <p className="font-bold">Map could not initialize</p>
            <p className="mt-1 text-zinc-300">{loadError}</p>
          </div>
        </div>
      )}

      {visibleOrders.length > plottedOrders.length && base && mapReady && (
        <div
          role="status"
          className={`absolute bottom-14 left-3.5 z-[400] max-w-[260px] rounded-2xl border px-3.5 py-1.5 text-[11px] font-medium ${iosGlass}`}
        >
          Locating {visibleOrders.length - plottedOrders.length} address
          {visibleOrders.length - plottedOrders.length === 1 ? '' : 'es'}…
        </div>
      )}

      {!base && visibleOrders.length > 0 && mapReady && (
        <div
          role="status"
          className={`absolute bottom-14 left-3.5 z-[400] max-w-[260px] rounded-2xl border px-3.5 py-1.5 text-[11px] font-medium ${iosGlass}`}
        >
          Set a kitchen base to plot delivery addresses on the map.
        </div>
      )}

      {(placeError || gpsError) && (
        <div
          role="alert"
          className="absolute left-3.5 top-28 z-[400] max-w-[270px] rounded-2xl border border-[#FF453A]/35 bg-[#1c1c1e]/92 px-3.5 py-2 text-[11px] font-medium text-[#FF6961] shadow-2xl backdrop-blur-xl"
        >
          {placeError || gpsError}
        </div>
      )}

      {/* Top-left: Minimal Monochrome Apple Maps Vertical Control Capsule + Popups on Right Side */}
      <div className="pointer-events-auto absolute left-3.5 top-3.5 z-[400] flex flex-row-reverse items-start gap-2">
        {searchOpen && (
          <form
            onSubmit={handlePlaceSearch}
            className="flex h-9 items-center gap-2 rounded-2xl border border-white/15 bg-black px-3 text-white shadow-[0_8px_28px_rgba(0,0,0,0.35)]"
          >
            {searchingPlace ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-white" />
            ) : (
              <Search className="h-3.5 w-3.5 shrink-0 text-gray-400" />
            )}
            <input
              autoFocus
              value={placeQuery}
              onChange={(e) => setPlaceQuery(e.target.value)}
              placeholder="Search Maps"
              className="w-48 bg-transparent text-[12.5px] font-medium text-white placeholder:text-gray-400 outline-none"
            />
            <button
              type="button"
              onClick={() => {
                setPlaceQuery('');
                setSearchPin(null);
                setPlaceError('');
                setSearchOpen(false);
              }}
              className="rounded-full p-0.5 text-gray-400 transition-colors hover:bg-white/15 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </form>
        )}

        {modesOpen && (
          <div className="w-52 rounded-2xl border border-white/10 bg-[#161a21]/95 p-2.5 text-white shadow-[0_12px_32px_rgba(0,0,0,0.45)] backdrop-blur-md">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Map Mode
              </span>
              <button
                type="button"
                onClick={() => setModesOpen(false)}
                className="rounded-full p-0.5 text-gray-400 transition-colors hover:bg-white/15 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(OPEN_MAP_STYLES) as OpenMapStyleId[]).map((key) => {
                const mode = OPEN_MAP_STYLES[key];
                const active = styleId === key;
                const t = mode.thumb;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      selectStyle(key);
                      setModesOpen(false);
                    }}
                    className="group flex flex-col items-center gap-1 text-center focus:outline-none"
                  >
                    <div
                      className={`relative h-12 w-full overflow-hidden rounded-xl transition-all ${
                        active
                          ? 'ring-2 ring-white ring-offset-1 ring-offset-[#161a21]'
                          : 'ring-1 ring-white/20 group-hover:ring-white/45'
                      }`}
                      style={{ backgroundColor: t.bg }}
                    >
                      <svg viewBox="0 0 88 48" className="h-full w-full" preserveAspectRatio="xMidYMid slice">
                        <rect width="88" height="48" fill={t.bg} />
                        <path d="M56 0 H88 V22 C76 24 68 18 56 14 Z" fill={t.water} />
                        <rect x="6" y="6" width="22" height="14" rx="3" fill={t.park} />
                        <rect x="58" y="30" width="20" height="12" rx="3" fill={t.park} />
                        <rect x="33" y="8" width="12" height="8" rx="1.5" fill={t.building} />
                        <rect x="12" y="28" width="14" height="10" rx="1.5" fill={t.building} />
                        <path d="M0 24 L88 20" stroke={t.road} strokeWidth="3.2" fill="none" />
                        <path d="M38 0 L34 48" stroke={t.road} strokeWidth="2.8" fill="none" />
                        <path d="M0 40 C26 36 48 26 88 10" stroke={t.highway} strokeWidth="3.4" strokeLinecap="round" fill="none" />
                      </svg>
                    </div>
                    <span
                      className={`text-[10.5px] font-semibold leading-tight ${
                        active ? 'text-white' : 'text-gray-400 group-hover:text-gray-200'
                      }`}
                    >
                      {mode.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-col items-center">
          <div className="flex flex-col gap-1 rounded-2xl border border-white/10 bg-[#161a21]/95 p-1 shadow-[0_8px_28px_rgba(0,0,0,0.4)] backdrop-blur-md">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              setModesOpen(false);
            }}
            title="Search Maps"
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              searchOpen ? 'text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              setModesOpen((v) => !v);
              setSearchOpen(false);
            }}
            title="Map modes"
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              modesOpen ? 'text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4" aria-hidden="true">
              <path d="M1.5 6Q1.5 4.6 2.8 4.1L8 2.2V19.2L2.8 21.1Q1.5 21.6 1.5 20.2Z" />
              <path d="M9.4 2.2L14.6 4.8V21.8L9.4 19.2Z" />
              <path d="M16 4.8L21.2 2.2Q22.5 1.55 22.5 3V17.8Q22.5 19.2 21.2 19.8L16 21.8Z" />
            </svg>
          </button>

          <button
            type="button"
            onClick={toggleLiveGps}
            title={gpsActive ? 'Stop live GPS tracking' : 'My Location'}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              gpsActive ? 'text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {gpsLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M12 1.5C7.86 1.5 4.5 4.86 4.5 9c0 5.15 6.08 11.98 6.84 12.81a.88.88 0 0 0 1.32 0C13.42 20.98 19.5 14.15 19.5 9c0-4.14-3.36-7.5-7.5-7.5Zm0 11.3a3.8 3.8 0 1 1 0-7.6 3.8 3.8 0 0 1 0 7.6Z"
                />
              </svg>
            )}
          </button>

          <button
            type="button"
            onClick={toggle3D}
            title={is3D ? 'Switch to 2D' : 'Switch to 3D'}
            className={`flex h-8 w-8 items-center justify-center rounded-lg text-[11px] font-bold tracking-tight transition-colors ${
              is3D ? 'text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {is3D ? '2D' : '3D'}
          </button>

          {onPickBase && base && (
            <button
              type="button"
              onClick={() => setPickBaseMode((v) => !v)}
              title="Tap map to set Kitchen Base"
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                pickBaseMode ? 'text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Crosshair className="h-4 w-4" />
            </button>
          )}

          {onToggleDraw && (
            <button
              type="button"
              onClick={onToggleDraw}
              title={drawMode ? 'Cancel drawing geofence' : 'Draw Geofence'}
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                drawMode ? 'text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Pentagon className="h-4 w-4" />
            </button>
          )}

          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              title={expanded ? 'Split view' : 'Expand map'}
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                expanded ? 'text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          )}
        </div>

        {/* Interactive iOS Maps Compass Rotator (drag to rotate, click to reset North) */}
        <button
          type="button"
          title="Drag to rotate map · Click to reset North"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            compassDragRef.current = {
              startX: e.clientX,
              startBearing: mapRef.current?.getBearing() ?? bearing,
              moved: false,
            };
          }}
          onPointerMove={(e) => {
            const drag = compassDragRef.current;
            if (!drag || !mapRef.current) return;
            const dx = e.clientX - drag.startX;
            if (Math.abs(dx) > 3) drag.moved = true;
            if (drag.moved) {
              const next = drag.startBearing + dx * 1.4;
              mapRef.current.setBearing(next);
              setBearing(next);
            }
          }}
          onPointerUp={(e) => {
            const drag = compassDragRef.current;
            compassDragRef.current = null;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            if (drag && !drag.moved) {
              mapRef.current?.easeTo({ bearing: 0, duration: 450 });
              setBearing(0);
            }
          }}
          className="mt-2 flex h-10 w-10 cursor-grab items-center justify-center rounded-full border border-white/10 bg-[#161a21]/95 text-zinc-400 shadow-[0_8px_28px_rgba(0,0,0,0.4)] backdrop-blur-md transition-all hover:text-white active:cursor-grabbing active:scale-95"
        >
          <svg viewBox="0 0 44 44" className="h-9 w-9 select-none">
            {/* Rotating outer compass ring (12 ticks + red North pointer) */}
            <g
              style={{
                transformOrigin: '22px 22px',
                transform: `rotate(${-bearing}deg)`,
                transition: compassDragRef.current ? 'none' : 'transform 120ms ease-out',
              }}
            >
              {[30, 60, 120, 150, 210, 240, 300, 330].map((deg) => (
                <line
                  key={deg}
                  x1="22"
                  y1="4.5"
                  x2="22"
                  y2="8"
                  stroke="#52525b"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  transform={`rotate(${deg} 22 22)`}
                />
              ))}
              {[90, 180, 270].map((deg) => (
                <line
                  key={deg}
                  x1="22"
                  y1="4"
                  x2="22"
                  y2="8.2"
                  stroke="#d4d4d8"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  transform={`rotate(${deg} 22 22)`}
                />
              ))}
              <polygon points="22,3.2 19.2,8.4 24.8,8.4" fill="#FF3B30" />
            </g>
            {/* Stable upright cardinal letter (N / E / S / W) */}
            <text
              x="22"
              y="27"
              textAnchor="middle"
              fill="currentColor"
              fontSize="14.5"
              fontWeight="600"
              fontFamily="-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif"
            >
              {(['N', 'E', 'S', 'W'] as const)[Math.round((((bearing % 360) + 360) % 360) / 90) % 4]}
            </text>
          </svg>
        </button>
        </div>
      </div>

      {/* Bottom-center: Monochrome Floating Navigation Sheet Card */}
      {selectedRouteSummary && (
        <div className="pointer-events-none absolute inset-x-3.5 bottom-3.5 z-[400] flex justify-center">
          <div className="pointer-events-auto w-full max-w-md rounded-3xl border border-gray-200 bg-white px-4 py-3 text-black shadow-[0_12px_32px_rgba(0,0,0,0.22)]">
            <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-gray-300" />
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-black">Order #{selectedRouteSummary.order.orderNumber}</span>
                  {selectedRouteSummary.order.delivered ? (
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10.5px] font-semibold text-gray-700">
                      Delivered
                    </span>
                  ) : (
                    <span className="text-xs font-bold tabular-nums text-gray-700">
                      {selectedRouteSummary.etaMin} min · {selectedRouteSummary.distKm} km
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate text-xs text-gray-500">
                  {selectedRouteSummary.order.riderName} · {selectedRouteSummary.order.address}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!selectedRouteSummary.order.delivered && onMarkDelivered && (
                  <button
                    type="button"
                    onClick={() =>
                      onMarkDelivered(selectedRouteSummary.order.orderNumber, selectedRouteSummary.order.createdAt)
                    }
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-black px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-gray-800"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Done
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSelectOrder?.(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-black"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Geofence Drawing Toolbar (bottom-center while drawMode is active) */}
      {drawMode && (
        <div className="pointer-events-none absolute inset-x-4 bottom-4 z-[400] flex justify-center">
          <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl border border-white/15 bg-black px-3.5 py-2 text-xs text-white shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
            <Pentagon className="h-4 w-4 shrink-0 text-white" />
            <span className="font-semibold">
              {draftPoints.length === 0
                ? 'Click map corners or pick a quick ring'
                : draftPoints.length < 3
                  ? `${draftPoints.length} pt${draftPoints.length === 1 ? '' : 's'} · add ${3 - draftPoints.length} more`
                  : `${draftPoints.length} pts · ${polygonAreaKm2(draftPoints)} km² · ${polygonPerimeterKm(draftPoints)} km`}
            </span>

            {base && draftPoints.length === 0 && (
              <div className="ml-1 flex items-center gap-1 border-l border-white/15 pl-2">
                {[3, 5, 8].map((km) => (
                  <button
                    key={km}
                    type="button"
                    onClick={() => {
                      const ring = circlePolygon(base.lng, base.lat, km, 10).slice(0, 10);
                      setDraftPoints(ring);
                      mapRef.current?.fitBounds(polygonBounds(ring), { padding: 64, duration: 500, maxZoom: 15 });
                    }}
                    className="h-7 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/20"
                  >
                    +{km}km
                  </button>
                ))}
              </div>
            )}

            {draftPoints.length > 0 && (
              <div className="ml-1 flex items-center gap-1 border-l border-white/15 pl-2">
                <button
                  type="button"
                  onClick={() => setDraftPoints((prev) => prev.slice(0, -1))}
                  title="Undo last point"
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/20"
                >
                  <RotateCcw className="h-3 w-3" />
                  Undo
                </button>
                <button
                  type="button"
                  onClick={() => setDraftPoints([])}
                  title="Clear points"
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/20"
                >
                  <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                  Clear
                </button>
              </div>
            )}

            <div className="ml-1 flex items-center gap-1.5 border-l border-white/15 pl-2">
              <button
                type="button"
                disabled={draftPoints.length < 3}
                onClick={() => {
                  if (draftPoints.length >= 3) {
                    onFinishPolygon?.(draftPoints, approxPolygonRadiusKm(draftPoints));
                    setDraftPoints([]);
                  }
                }}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-white px-2.5 text-[11px] font-bold text-black transition-opacity hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Finish Fence
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftPoints([]);
                  onCancelDraw?.();
                }}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-gray-300 hover:bg-white/20 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prompt banner when placing kitchen base */}
      {canPickOnClick && !selectedRouteSummary && !drawMode && (
        <div className="pointer-events-none absolute inset-x-4 bottom-4 z-[400] flex justify-center">
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/15 bg-black px-4 py-2 text-xs font-medium text-white shadow-[0_8px_28px_rgba(0,0,0,0.35)]">
            <Compass className="h-4 w-4 shrink-0 text-white" />
            <span>Click anywhere on the map to place your Kitchen Base.</span>
          </div>
        </div>
      )}

      {/* Bottom-left: Lean Single-Row Zone Pills (hidden while drawing or navigation card is open) */}
      {base && !pickBaseMode && !drawMode && !selectedRouteSummary && ringedZones.length > 0 && (
        <div className="inv-no-scrollbar pointer-events-auto absolute bottom-3.5 left-3.5 right-16 z-[400] flex gap-1.5 overflow-x-auto">
          {ringedZones.map((z, idx) => {
            const color = RING_COLORS[idx % RING_COLORS.length];
            const active = selectedZoneId === z.id;
            return (
              <button
                key={z.id}
                type="button"
                onClick={() => {
                  const next = active ? null : z.id;
                  setSelectedZoneId(next);
                  fitZoneOrRecenter(next ? z.radiusKm : maxRadiusKm);
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-all ${
                  active ? 'border-[#0A84FF] bg-[#0A84FF] text-white shadow-lg' : `${iosGlass} ${iosBtnHover}`
                }`}
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: active ? '#ffffff' : color }} />
                <span>{z.name}</span>
                <span className={`tabular-nums ${active ? 'text-white/80' : isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                  {z.radiusKm}km
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Bottom-right: Zoom & Recenter Stack */}
      <div className="pointer-events-auto absolute bottom-3.5 right-3.5 z-[400] flex flex-col gap-1 rounded-2xl border border-white/10 bg-[#161a21]/95 p-1 shadow-[0_8px_28px_rgba(0,0,0,0.4)] backdrop-blur-md">
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          title="Zoom in"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:text-white"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          title="Zoom out"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:text-white"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => fitZoneOrRecenter(maxRadiusKm)}
          title="Recenter on kitchen"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:text-white"
        >
          <LocateFixed className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

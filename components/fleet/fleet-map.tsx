"use client"

import { useEffect, useMemo } from "react"
import { MapContainer, TileLayer, Marker, Popup, Circle, Polyline, useMap } from "react-leaflet"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import { Phone, MessageSquare, LogOut, Eye } from "lucide-react"
import { RESTAURANT, type Order, type Rider, type OrderStatus } from "./data"

const ORDER_COLORS: Record<OrderStatus, string> = {
  Pending: "#d1d5db",
  Preparing: "#fbbf24",
  Ready: "#60a5fa",
  Assigned: "#a78bfa",
  "Picked Up": "#818cf8",
  "In Transit": "#2dd4bf",
  Delivered: "#10b981",
  Cancelled: "#f87171",
}

function riderColor(r: Rider): string {
  if (!r.clockedIn) return "#9ca3af"
  if (r.currentOrderId !== null) return "#3b82f6"
  if (r.idleSince && Date.now() - r.idleSince > 30000 && r.speed === 0) return "#f59e0b"
  return "#10b981"
}

function restaurantIcon(): L.DivIcon {
  return L.divIcon({
    className: "fleet-div-icon",
    html: `
      <div style="position:relative;width:48px;height:48px;">
        <span class="fleet-pulse" style="animation-delay:0s"></span>
        <span class="fleet-pulse" style="animation-delay:0.8s"></span>
        <span class="fleet-pulse" style="animation-delay:1.6s"></span>
        <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#111827;border-radius:9999px;color:#fff;box-shadow:0 4px 12px rgba(0,0,0,.25);">
          <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/><path d="m19 5-7 7"/></svg>
        </div>
        <div style="position:absolute;top:50px;left:50%;transform:translateX(-50%);background:#111827;color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px;white-space:nowrap;">BistroOS</div>
      </div>`,
    iconSize: [48, 48],
    iconAnchor: [24, 24],
  })
}

function riderIcon(r: Rider): L.DivIcon {
  const color = riderColor(r)
  const speedPill =
    r.speed > 0
      ? `<div style="position:absolute;top:44px;left:50%;transform:translateX(-50%);background:#fff;border:1px solid #e5e7eb;border-radius:9999px;padding:1px 6px;font-size:9px;font-weight:700;color:#4b5563;white-space:nowrap;">${r.speed} km/h</div>`
      : ""
  return L.divIcon({
    className: "fleet-div-icon",
    html: `
      <div style="position:relative;width:28px;height:28px;">
        <div style="width:28px;height:28px;transform:rotate(${r.heading}deg);">
          <div style="width:0;height:0;margin:0 auto;border-left:9px solid transparent;border-right:9px solid transparent;border-bottom:20px solid ${color};filter:drop-shadow(0 1px 2px rgba(0,0,0,.3));"></div>
          <div style="width:14px;height:8px;background:${color};margin:-2px auto 0;border-radius:0 0 4px 4px;border:2px solid #fff;border-top:none;"></div>
        </div>
        <div style="position:absolute;top:30px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.7);color:#fff;font-size:9px;font-weight:700;padding:0 4px;border-radius:3px;white-space:nowrap;">${r.name.split(" ")[0]}</div>
        ${speedPill}
      </div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  })
}

function orderIcon(o: Order): L.DivIcon {
  const color = ORDER_COLORS[o.status]
  const pulse =
    o.status === "In Transit"
      ? `<span class="fleet-pulse-sm" style="border-color:${color};animation-delay:0s"></span><span class="fleet-pulse-sm" style="border-color:${color};animation-delay:0.7s"></span>`
      : ""
  const priorityRing = o.priority === "High" ? "box-shadow:0 0 0 3px #f87171;" : ""
  const mark =
    o.status === "Delivered" ? "✓" : o.status === "Cancelled" ? "✕" : ""
  return L.divIcon({
    className: "fleet-div-icon",
    html: `
      <div style="position:relative;width:14px;height:14px;">
        ${pulse}
        <div style="width:14px;height:14px;border-radius:9999px;background:${color};border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.3);${priorityRing};display:flex;align-items:center;justify-content:center;color:#fff;font-size:9px;font-weight:700;line-height:1;">${mark}</div>
      </div>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  })
}

function ZoomBridge({ zoomSignal }: { zoomSignal: { dir: 0 | 1 | -1; n: number } }) {
  const map = useMap()
  useEffect(() => {
    if (zoomSignal.dir === 1) map.zoomIn()
    if (zoomSignal.dir === -1) map.zoomOut()
  }, [zoomSignal, map])
  return null
}

export interface FleetMapProps {
  riders: Rider[]
  orders: Order[]
  showRiders: boolean
  showOrders: boolean
  showRoutes: boolean
  showHeatmap: boolean
  zoomSignal: { dir: 0 | 1 | -1; n: number }
  onSelectRider: (id: number) => void
  onSelectOrder: (id: number) => void
  onForceClockOut: (id: number) => void
  /** Dashboard embeds hide the popup actions; the Delivery tab keeps them. */
  readOnly?: boolean
}

export default function FleetMap({
  riders,
  orders,
  showRiders,
  showOrders,
  showRoutes,
  showHeatmap,
  zoomSignal,
  onSelectRider,
  onSelectOrder,
  onForceClockOut,
  readOnly = false,
}: FleetMapProps) {
  const activeRiders = useMemo(() => riders.filter((r) => r.lat !== null && r.lng !== null), [riders])
  const routes = useMemo(
    () =>
      orders
        .filter((o) => o.status === "In Transit" && o.riderId !== null)
        .map((o) => {
          const r = riders.find((rd) => rd.id === o.riderId)
          if (!r || r.lat === null || r.lng === null) return null
          return { id: o.id, from: [r.lat, r.lng] as [number, number], to: [o.deliveryLat, o.deliveryLng] as [number, number] }
        })
        .filter(Boolean) as { id: number; from: [number, number]; to: [number, number] }[],
    [orders, riders],
  )

  return (
    <MapContainer
      center={[RESTAURANT.lat, RESTAURANT.lng]}
      zoom={14}
      zoomControl={false}
      attributionControl={false}
      style={{ height: "100%", width: "100%", background: "var(--muted)" }}
    >
      <TileLayer url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png" />
      <ZoomBridge zoomSignal={zoomSignal} />

      {showHeatmap && (
        <Circle
          center={[RESTAURANT.lat, RESTAURANT.lng]}
          radius={3000}
          pathOptions={{ color: "#bfdbfe", weight: 1, dashArray: "4 4", fillColor: "#3b82f6", fillOpacity: 0.04 }}
        />
      )}

      {showRoutes &&
        routes.map((rt) => (
          <Polyline
            key={rt.id}
            positions={[rt.from, rt.to]}
            pathOptions={{ color: "#2dd4bf", weight: 2, opacity: 0.7, dashArray: "6 8", className: "fleet-route" }}
          />
        ))}

      <Marker position={[RESTAURANT.lat, RESTAURANT.lng]} icon={restaurantIcon()}>
        <Popup>
          <div style={{ minWidth: 160 }}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>{RESTAURANT.name}</div>
            <div style={{ fontSize: 11, color: "var(--muted-foreground)" }}>{RESTAURANT.address}</div>
            <div style={{ fontSize: 11, color: "var(--muted-foreground)" }}>{RESTAURANT.phone}</div>
            <div style={{ fontSize: 10, color: "light-dark(#9ca3af, #d4d4d4)", marginTop: 4, textTransform: "uppercase", letterSpacing: 1 }}>
              Base Kitchen
            </div>
          </div>
        </Popup>
      </Marker>

      {showRiders &&
        activeRiders.map((r) => (
          <Marker key={r.id} position={[r.lat as number, r.lng as number]} icon={riderIcon(r)}>
            <Popup>
              <div style={{ minWidth: 190 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 9999,
                      background: "light-dark(#e5e7eb, #3f3f46)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontWeight: 700,
                      fontSize: 12,
                      color: "light-dark(#374151, #e4e4e7)",
                    }}
                  >
                    {r.initials}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{r.name}</div>
                    <div style={{ fontSize: 11, color: "var(--muted-foreground)" }}>
                      {r.vehicleType}
                      {r.licensePlate ? ` • ${r.licensePlate}` : ""}
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                  <a href={`tel:${r.phone}`} className="fleet-pop-btn">
                    <Phone size={12} /> Call
                  </a>
                  {!readOnly && (
                    <>
                      <button className="fleet-pop-btn" onClick={() => onSelectRider(r.id)}>
                        <MessageSquare size={12} /> Msg
                      </button>
                      <button className="fleet-pop-btn" onClick={() => onSelectRider(r.id)}>
                        <Eye size={12} /> Profile
                      </button>
                      <button className="fleet-pop-btn fleet-pop-btn-danger" onClick={() => onForceClockOut(r.id)}>
                        <LogOut size={12} /> Clock Out
                      </button>
                    </>
                  )}
                </div>
              </div>
            </Popup>
          </Marker>
        ))}

      {showOrders &&
        orders.map((o) => (
          <Marker key={o.id} position={[o.deliveryLat, o.deliveryLng]} icon={orderIcon(o)}>
            <Popup>
              <div style={{ minWidth: 170 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{o.orderNumber}</div>
                <div style={{ fontSize: 12 }}>{o.customerName}</div>
                <div style={{ fontSize: 11, color: "var(--muted-foreground)" }}>{o.customerAddress}</div>
                <div style={{ fontSize: 12, fontWeight: 700, marginTop: 2 }}>${o.total.toFixed(2)}</div>
                <div style={{ fontSize: 10, color: "var(--muted-foreground)", marginTop: 2 }}>{o.status}</div>
                {!readOnly && (
                  <button className="fleet-pop-btn" style={{ marginTop: 6 }} onClick={() => onSelectOrder(o.id)}>
                    <Eye size={12} /> View
                  </button>
                )}
              </div>
            </Popup>
          </Marker>
        ))}
    </MapContainer>
  )
}

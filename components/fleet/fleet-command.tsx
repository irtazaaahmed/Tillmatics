"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { registerExportProvider } from "@/lib/csv-export"
import dynamic from "next/dynamic"
import {
  MapPin,
  Bike,
  Car,
  Truck,
  Phone,
  Mail,
  X,
  Plus,
  Search,
  Package,
  AlertTriangle,
  Star,
  UtensilsCrossed,
  Trash2,
  LogIn,
  LogOut,
  Megaphone,
  RotateCcw,
  Bell,
  Check,
  ChevronDown,
  Copy,
  MessageSquare,
  Flame,
  Navigation,
  Route,
  Crosshair,
  Users,
  Eye,
} from "lucide-react"
import {
  INITIAL_ORDERS,
  INITIAL_RIDERS,
  RESTAURANT,
  haversine,
  bearing,
  type Order,
  type OrderStatus,
  type Rider,
} from "./data"
import { RANGES } from "@/lib/dashboard-filters"

const FleetMap = dynamic(() => import("./fleet-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-[#f1f3f5] text-xs text-gray-400">
      Loading map…
    </div>
  ),
})

/* ── helpers ─────────────────────────────────────────────── */

function nowHM() {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}

const STATUS_STYLES: Record<OrderStatus, string> = {
  Pending: "bg-gray-100 text-gray-600",
  Preparing: "bg-amber-50 text-amber-700",
  Ready: "bg-blue-50 text-blue-700",
  Assigned: "bg-violet-50 text-violet-700",
  "Picked Up": "bg-indigo-50 text-indigo-700",
  "In Transit": "bg-teal-50 text-teal-700",
  Delivered: "bg-emerald-50 text-emerald-700",
  Cancelled: "bg-red-50 text-red-700",
}

const PROGRESS_BY_STATUS: Record<OrderStatus, number> = {
  Pending: 8,
  Preparing: 25,
  Ready: 42,
  Assigned: 58,
  "Picked Up": 72,
  "In Transit": 90,
  Delivered: 100,
  Cancelled: 100,
}

function VehicleIcon({ type, size = 14, className = "" }: { type: Rider["vehicleType"]; size?: number; className?: string }) {
  if (type === "Bicycle") return <Bike size={size} className={className} />
  if (type === "Car") return <Car size={size} className={className} />
  return <Truck size={size} className={className} />
}

function StatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${STATUS_STYLES[status]}`}>{status}</span>
  )
}

interface Toast {
  id: number
  icon: string
  text: string
}

/* ── main ────────────────────────────────────────────────── */

export default function FleetCommand({ heightClass = "h-screen" }: { heightClass?: string }) {
  const [riders, setRiders] = useState<Rider[]>(INITIAL_RIDERS)
  const [orders, setOrders] = useState<Order[]>(INITIAL_ORDERS)

  const [topSearch, setTopSearch] = useState("")
  const [topStatus, setTopStatus] = useState<"All" | "Pending" | "Ready" | "Active" | "Delivered">("All")
  const [dateRange, setDateRange] = useState("Today")

  const [riderSearch, setRiderSearch] = useState("")
  const [offlineOpen, setOfflineOpen] = useState(false)
  const [bulk, setBulk] = useState<Set<number>>(new Set())

  const [queueFilter, setQueueFilter] = useState<"All" | "Pending" | "Ready" | "Assigned" | "In Transit">("All")
  const [selectedRider, setSelectedRider] = useState<number | null>(null)
  const [riderTab, setRiderTab] = useState<"Overview" | "Activity" | "Settings">("Overview")
  const [selectedOrder, setSelectedOrder] = useState<number | null>(null)

  const [broadcastOpen, setBroadcastOpen] = useState(false)
  const [broadcastText, setBroadcastText] = useState("")
  const [broadcastTarget, setBroadcastTarget] = useState<"All Riders" | "Online Only" | "Available Only">("Online Only")

  const [layers, setLayers] = useState({ riders: true, orders: true, routes: true, heatmap: true })
  const [zoomSignal, setZoomSignal] = useState<{ dir: 0 | 1 | -1; n: number }>({ dir: 0, n: 0 })
  const [alertsDismissed, setAlertsDismissed] = useState(false)

  const [assignFor, setAssignFor] = useState<number | null>(null)
  const [rowAssignFor, setRowAssignFor] = useState<number | null>(null)

  const [toasts, setToasts] = useState<Toast[]>([])
  const toastId = useRef(0)

  function pushToast(icon: string, text: string) {
    const id = ++toastId.current
    setToasts((t) => [...t, { id, icon, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000)
  }

  /* ── live simulation ── */
  useEffect(() => {
    const interval = setInterval(() => {
      setRiders((prevRiders) => {
        let deliveredNote: { name: string; order: string; time: number } | null = null
        const updatedRiders = prevRiders.map((r) => {
          if (r.lat === null || r.lng === null) return r
          const order = r.currentOrderId ? orders.find((o) => o.id === r.currentOrderId) : null
          if (order && (order.status === "In Transit" || order.status === "Picked Up")) {
            const dist = haversine(r.lat, r.lng, order.deliveryLat, order.deliveryLng)
            const distDeg = Math.hypot(order.deliveryLat - r.lat, order.deliveryLng - r.lng)
            if (distDeg < 0.001) {
              deliveredNote = { name: r.name, order: order.orderNumber, time: order.estimatedTime }
              return { ...r, currentOrderId: null, speed: 0, idleSince: Date.now(), todayDeliveries: r.todayDeliveries + 1, todayEarnings: +(r.todayEarnings + 17).toFixed(2), totalDeliveries: r.totalDeliveries + 1 }
            }
            const step = 0.0004 + Math.random() * 0.0004
            const ratio = Math.min(1, step / (distDeg || 1))
            return {
              ...r,
              lat: r.lat + (order.deliveryLat - r.lat) * ratio,
              lng: r.lng + (order.deliveryLng - r.lng) * ratio,
              heading: bearing(r.lat, r.lng, order.deliveryLat, order.deliveryLng),
              speed: 10 + Math.round(Math.random() * 18),
            }
          }
          if (r.clockedIn && !r.currentOrderId) {
            return {
              ...r,
              lat: r.lat + (Math.random() - 0.5) * 0.0001,
              lng: r.lng + (Math.random() - 0.5) * 0.0001,
              speed: 0,
              idleSince: r.idleSince ?? Date.now(),
            }
          }
          return r
        })
        if (deliveredNote) {
          const dn = deliveredNote as { name: string; order: string; time: number }
          setOrders((prev) =>
            prev.map((o) =>
              o.orderNumber === dn.order
                ? { ...o, status: "Delivered" as OrderStatus, deliveredAt: nowHM(), riderId: null }
                : o,
            ),
          )
          pushToast("✅", `${dn.order} delivered by ${dn.name.split(" ")[0]} — ${dn.time} min`)
        }
        return updatedRiders
      })
    }, 3000)
    return () => clearInterval(interval)
  }, [orders])

  /* ── derived ── */
  const onlineCount = riders.filter((r) => r.clockedIn).length
  const onDeliveryCount = riders.filter((r) => r.currentOrderId !== null).length
  const availableCount = riders.filter((r) => r.clockedIn && !r.currentOrderId).length

  const alerts = useMemo(() => {
    const list: string[] = []
    orders.forEach((o) => {
      if (o.status === "Ready" && o.riderId === null) list.push(`${o.orderNumber} unassigned and ready`)
      if (o.status === "Pending" && o.priority === "High") list.push(`${o.orderNumber} high-priority pending`)
    })
    riders.forEach((r) => {
      if (r.clockedIn && !r.currentOrderId && r.idleSince && Date.now() - r.idleSince > 600000)
        list.push(`${r.name} idle over 10 min`)
    })
    return list
  }, [orders, riders])
  const alertCount = alerts.length

  const availableRiders = riders.filter((r) => r.clockedIn && !r.currentOrderId)

  const onlineRiders = riders.filter((r) => r.clockedIn)
  const offlineRiders = riders.filter((r) => !r.clockedIn)

  const filteredOnline = onlineRiders.filter((r) =>
    (r.name + (r.licensePlate ?? "") + r.vehicleType).toLowerCase().includes(riderSearch.toLowerCase()),
  )
  const filteredOffline = offlineRiders.filter((r) =>
    (r.name + (r.licensePlate ?? "") + r.vehicleType).toLowerCase().includes(riderSearch.toLowerCase()),
  )

  const queueOrders = useMemo(() => {
    let list = orders.filter((o) => o.status !== "Delivered" && o.status !== "Cancelled")
    if (queueFilter !== "All") {
      if (queueFilter === "Pending") list = list.filter((o) => o.status === "Pending" || o.status === "Preparing")
      else if (queueFilter === "In Transit") list = list.filter((o) => o.status === "In Transit" || o.status === "Picked Up")
      else list = list.filter((o) => o.status === queueFilter)
    }
    if (topStatus !== "All") {
      if (topStatus === "Active") list = list.filter((o) => ["Assigned", "Picked Up", "In Transit"].includes(o.status))
      else list = list.filter((o) => o.status === topStatus)
    }
    if (topSearch.trim()) {
      const q = topSearch.toLowerCase()
      list = list.filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerAddress.toLowerCase().includes(q),
      )
    }
    return list
  }, [orders, queueFilter, topStatus, topSearch])

  /* The banner's Export writes the queue the status/search filters leave. Honest
     warning about its source: this screen's orders are the hand-seeded arrays in
     components/fleet/data.ts (createdAt is a plain "20:22" string, nothing here is
     persisted), so the file is a snapshot of the demo board, not of real deliveries.
     The in-screen "Export Report" button that only toasted "Report exported" is
     gone — it wrote nothing. */
  useEffect(
    () =>
      registerExportProvider('delivery', () => ({
        filename: 'delivery-queue',
        headers: ['Order', 'Status', 'Priority', 'Customer', 'Phone', 'Address', 'Items', 'Total', 'Payment', 'Rider', 'Created', 'Accepted', 'Picked up', 'Delivered', 'ETA (min)', 'Distance (km)', 'Notes'],
        rows: queueOrders.map((o) => [
          o.orderNumber,
          o.status,
          o.priority,
          o.customerName,
          o.customerPhone,
          o.customerAddress,
          o.items.join('; '),
          o.total,
          o.paymentMethod,
          riders.find((r) => r.id === o.riderId)?.name ?? '',
          o.createdAt,
          o.acceptedAt ?? '',
          o.pickedUpAt ?? '',
          o.deliveredAt ?? '',
          o.estimatedTime,
          o.distance,
          o.notes,
        ]),
      })),
    [queueOrders, riders],
  )

  const justDelivered = orders.filter((o) => o.status === "Delivered").slice(-3).reverse()

  const activeRider = riders.find((r) => r.id === selectedRider) || null
  const activeOrder = orders.find((o) => o.id === selectedOrder) || null

  /* ── actions ── */
  function assignOrder(orderId: number, riderId: number) {
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, riderId, status: "Assigned" as OrderStatus, acceptedAt: nowHM() } : o)),
    )
    setRiders((prev) => prev.map((r) => (r.id === riderId ? { ...r, currentOrderId: orderId, idleSince: null } : r)))
    const rd = riders.find((r) => r.id === riderId)
    const od = orders.find((o) => o.id === orderId)
    pushToast("🛵", `${od?.orderNumber} assigned to ${rd?.name.split(" ")[0]}`)
    setAssignFor(null)
    setRowAssignFor(null)
  }

  function advanceOrder(order: Order) {
    const map: Partial<Record<OrderStatus, { label: string; next: OrderStatus }>> = {
      Pending: { label: "Prepare", next: "Preparing" },
      Preparing: { label: "Ready", next: "Ready" },
      Assigned: { label: "Pick Up", next: "Picked Up" },
      "Picked Up": { label: "Start Delivery", next: "In Transit" },
      "In Transit": { label: "Mark Delivered", next: "Delivered" },
    }
    const step = map[order.status]
    if (!step) return
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== order.id) return o
        const patch: Partial<Order> = { status: step.next }
        if (step.next === "Picked Up") patch.pickedUpAt = nowHM()
        if (step.next === "Delivered") patch.deliveredAt = nowHM()
        return { ...o, ...patch }
      }),
    )
    if (step.next === "Delivered" && order.riderId) {
      setRiders((prev) =>
        prev.map((r) =>
          r.id === order.riderId
            ? { ...r, currentOrderId: null, speed: 0, idleSince: Date.now(), todayDeliveries: r.todayDeliveries + 1, todayEarnings: +(r.todayEarnings + 17).toFixed(2), totalDeliveries: r.totalDeliveries + 1 }
            : r,
        ),
      )
      pushToast("✅", `${order.orderNumber} marked delivered`)
    }
  }

  function contextButton(order: Order): string | null {
    const labels: Partial<Record<OrderStatus, string>> = {
      Pending: "Prepare",
      Preparing: "Ready",
      Assigned: "Pick Up",
      "Picked Up": "Start Delivery",
      "In Transit": "Mark Delivered",
    }
    return labels[order.status] ?? null
  }

  function cancelOrder(orderId: number) {
    const od = orders.find((o) => o.id === orderId)
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: "Cancelled" as OrderStatus, riderId: null } : o)))
    if (od?.riderId) setRiders((prev) => prev.map((r) => (r.id === od.riderId ? { ...r, currentOrderId: null } : r)))
    pushToast("🚫", `${od?.orderNumber} cancelled`)
  }

  function togglePriority(orderId: number) {
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, priority: o.priority === "High" ? "Normal" : "High" } : o)),
    )
  }

  function duplicateOrder(orderId: number) {
    const od = orders.find((o) => o.id === orderId)
    if (!od) return
    const newId = Math.max(...orders.map((o) => o.id)) + 1
    setOrders((prev) => [
      ...prev,
      {
        ...od,
        id: newId,
        orderNumber: `ORD-${7840 + newId}`,
        status: "Pending",
        riderId: null,
        acceptedAt: null,
        pickedUpAt: null,
        deliveredAt: null,
        createdAt: nowHM(),
      },
    ])
    pushToast("📋", `${od.orderNumber} duplicated`)
  }

  function forceClockOut(riderId: number) {
    const rd = riders.find((r) => r.id === riderId)
    if (rd?.currentOrderId) {
      setOrders((prev) =>
        prev.map((o) => (o.id === rd.currentOrderId ? { ...o, status: "Ready" as OrderStatus, riderId: null } : o)),
      )
    }
    setRiders((prev) =>
      prev.map((r) => (r.id === riderId ? { ...r, clockedIn: false, currentOrderId: null, speed: 0, lat: null, lng: null } : r)),
    )
    pushToast("⏹️", `${rd?.name.split(" ")[0]} clocked out`)
  }

  function forceClockIn(riderId: number) {
    setRiders((prev) =>
      prev.map((r) =>
        r.id === riderId ? { ...r, clockedIn: true, lat: RESTAURANT.lat, lng: RESTAURANT.lng, idleSince: Date.now() } : r,
      ),
    )
    const rd = riders.find((r) => r.id === riderId)
    pushToast("▶️", `${rd?.name.split(" ")[0]} clocked in`)
  }

  function toggleRiderStatus(riderId: number) {
    setRiders((prev) =>
      prev.map((r) => (r.id === riderId ? { ...r, status: r.status === "Active" ? "Inactive" : "Active" } : r)),
    )
  }

  function removeRider(riderId: number) {
    setRiders((prev) => prev.filter((r) => r.id !== riderId))
    setSelectedRider(null)
    pushToast("🗑️", `Rider removed`)
  }

  function sendBroadcast() {
    const target =
      broadcastTarget === "All Riders"
        ? riders.length
        : broadcastTarget === "Online Only"
          ? onlineCount
          : availableCount
    setBroadcastOpen(false)
    setBroadcastText("")
    pushToast("📢", `Message sent to ${target} riders`)
  }

  function toggleBulk(id: number) {
    setBulk((prev) => {
      const n = new Set(prev)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  }

  /* ── render ── */
  return (
    <div className={`flex ${heightClass} w-full flex-col overflow-hidden bg-white text-[13px] text-gray-900`} style={{ fontFamily: "Inter, var(--font-rms), system-ui, sans-serif" }}>
      {/* TOP CONTROL BAR */}
      <header className="z-50 flex h-16 shrink-0 items-center gap-4 border-b border-gray-200 bg-white px-4">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gray-900 text-white">
            <UtensilsCrossed size={16} />
          </div>
          <span className="text-[14px] font-bold tracking-tight text-gray-900">Fleet Command</span>
          <span className="ml-2 flex items-center gap-1.5">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-600">Live</span>
          </span>
        </div>

        <div className="mx-auto flex items-center gap-3">
          <div className="relative">
            <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={topSearch}
              onChange={(e) => setTopSearch(e.target.value)}
              placeholder="Search orders, riders, addresses..."
              className="w-64 rounded-lg border-0 bg-gray-100 py-1.5 pl-8 pr-3 text-sm outline-none placeholder:text-gray-400 focus:ring-2 focus:ring-gray-900/10"
            />
          </div>
          <div className="flex items-center rounded-lg bg-gray-100 p-0.5">
            {(["All", "Pending", "Ready", "Active", "Delivered"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setTopStatus(s)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-all ${
                  topStatus === s ? "bg-gray-900 text-white" : "text-gray-500 hover:bg-gray-200/60"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="relative">
            <select
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value)}
              className="appearance-none rounded-lg bg-gray-100 py-1.5 pl-3 pr-8 text-xs font-medium text-gray-700 outline-none"
            >
              {RANGES.map((r) => (
                <option key={r.id}>{r.label}</option>
              ))}
              <option>Custom</option>
            </select>
            <ChevronDown size={14} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-gray-400" />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button className="relative flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100">
            <Bell size={18} />
            {alertCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold text-white">
                {alertCount}
              </span>
            )}
          </button>
          <button
            onClick={() => setBroadcastOpen(true)}
            className="flex items-center gap-1.5 rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-900 hover:bg-gray-200"
          >
            <Megaphone size={15} /> Broadcast
          </button>
          <button
            onClick={() => pushToast("➕", "New order form opened")}
            className="flex items-center gap-1 rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-800"
          >
            <Plus size={15} /> New Order
          </button>
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-200 text-[11px] font-bold text-gray-600">
            OP
          </div>
        </div>
      </header>

      {/* MAIN GRID */}
      <div className="grid flex-1 overflow-hidden lg:grid-cols-[25%_50%_25%] md:grid-cols-[40%_60%]">
        {/* COLUMN 1 */}
        <aside className="flex flex-col overflow-hidden border-r border-gray-200">
          <div className="grid shrink-0 grid-cols-2 gap-2 p-3">
            <KpiCard label="Online" value={onlineCount} color="text-emerald-600" />
            <KpiCard label="On Delivery" value={onDeliveryCount} color="text-blue-600" />
            <KpiCard label="Available" value={availableCount} color="text-gray-900" />
            <KpiCard label="Alerts" value={alertCount} color={alertCount > 0 ? "text-red-500" : "text-gray-900"} />
          </div>

          <div className="px-3 pb-2">
            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={riderSearch}
                onChange={(e) => setRiderSearch(e.target.value)}
                placeholder="Search riders..."
                className="w-full rounded-lg border border-gray-200 bg-gray-50 py-1.5 pl-8 pr-3 text-xs outline-none placeholder:text-gray-400"
              />
            </div>
          </div>

          {bulk.size > 0 && (
            <div className="mx-3 mb-2 flex items-center justify-between rounded-lg bg-gray-900 px-3 py-1.5 text-xs text-white">
              <span>{bulk.size} selected</span>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    bulk.forEach((id) => forceClockOut(id))
                    setBulk(new Set())
                  }}
                  className="font-semibold hover:underline"
                >
                  Clock Out All
                </button>
                <button onClick={() => setBulk(new Set())} className="text-gray-300 hover:text-white">
                  Clear
                </button>
              </div>
            </div>
          )}

          <div className="flex-1 space-y-2 overflow-y-auto px-3 pb-4 fleet-scroll">
            {filteredOnline.map((r) => (
              <RiderRow
                key={r.id}
                rider={r}
                order={orders.find((o) => o.id === r.currentOrderId) || null}
                availableRiders={availableRiders}
                bulkChecked={bulk.has(r.id)}
                onToggleBulk={() => toggleBulk(r.id)}
                onOpen={() => {
                  setSelectedRider(r.id)
                  setRiderTab("Overview")
                }}
                onPing={() => pushToast("🔔", `Pinged ${r.name.split(" ")[0]}`)}
                onForceClockOut={() => forceClockOut(r.id)}
                readyOrders={orders.filter((o) => o.status === "Ready" && o.riderId === null)}
                onAssign={(orderId) => assignOrder(orderId, r.id)}
              />
            ))}

            {filteredOffline.length > 0 && (
              <div className="pt-2">
                <button
                  onClick={() => setOfflineOpen((v) => !v)}
                  className="flex w-full items-center gap-1 py-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400"
                >
                  <ChevronDown size={12} className={`transition-transform ${offlineOpen ? "" : "-rotate-90"}`} />
                  Offline ({filteredOffline.length})
                </button>
                {offlineOpen &&
                  filteredOffline.map((r) => (
                    <div key={r.id} className="mt-2 opacity-60">
                      <RiderRow
                        rider={r}
                        order={null}
                        availableRiders={availableRiders}
                        bulkChecked={bulk.has(r.id)}
                        onToggleBulk={() => toggleBulk(r.id)}
                        onOpen={() => {
                          setSelectedRider(r.id)
                          setRiderTab("Overview")
                        }}
                        onPing={() => pushToast("🔔", `Pinged ${r.name.split(" ")[0]}`)}
                        onForceClockOut={() => forceClockOut(r.id)}
                        readyOrders={[]}
                        onAssign={() => {}}
                      />
                    </div>
                  ))}
              </div>
            )}
          </div>
        </aside>

        {/* COLUMN 2 — MAP */}
        <section className="relative hidden overflow-hidden bg-[#f1f3f5] md:block">
          <FleetMap
            riders={riders}
            orders={orders}
            showRiders={layers.riders}
            showOrders={layers.orders}
            showRoutes={layers.routes}
            showHeatmap={layers.heatmap}
            zoomSignal={zoomSignal}
            onSelectRider={(id) => {
              setSelectedRider(id)
              setRiderTab("Overview")
            }}
            onSelectOrder={(id) => setSelectedOrder(id)}
            onForceClockOut={forceClockOut}
          />

          {/* layer toggles */}
          <div className="absolute left-3 top-3 z-[1000] flex flex-col gap-1 rounded-xl border border-gray-200 bg-white/90 p-1 shadow-sm backdrop-blur">
            {([
              ["riders", <Navigation key="n" size={16} />],
              ["orders", <MapPin key="m" size={16} />],
              ["routes", <Route key="r" size={16} />],
              ["heatmap", <Crosshair key="c" size={16} />],
            ] as const).map(([key, icon]) => (
              <button
                key={key}
                onClick={() => setLayers((l) => ({ ...l, [key]: !l[key as keyof typeof l] }))}
                className={`flex h-8 w-8 items-center justify-center rounded-lg transition-all ${
                  layers[key as keyof typeof layers] ? "bg-gray-900 text-white" : "text-gray-500 hover:bg-gray-100"
                }`}
                title={key}
              >
                {icon}
              </button>
            ))}
          </div>

          {/* zoom */}
          <div className="absolute right-3 top-3 z-[1000] flex flex-col gap-1">
            <button
              onClick={() => setZoomSignal((z) => ({ dir: 1, n: z.n + 1 }))}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 shadow-sm hover:bg-gray-50"
            >
              +
            </button>
            <button
              onClick={() => setZoomSignal((z) => ({ dir: -1, n: z.n + 1 }))}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 shadow-sm hover:bg-gray-50"
            >
              −
            </button>
          </div>

          {/* legend */}
          <div className="absolute bottom-3 left-3 z-[1000] space-y-1 rounded-lg border border-gray-200 bg-white/90 p-2 text-[10px] shadow-sm backdrop-blur">
            <LegendRow color="#111827" label="Restaurant" />
            <LegendRow color="#3b82f6" label="Active Rider" />
            <LegendRow color="#10b981" label="Available Rider" />
            <LegendRow color="#f59e0b" label="Idle Rider" />
            <LegendRow color="#a78bfa" label="Delivery" />
            <LegendRow color="#10b981" label="Delivered" />
          </div>

          {/* scale */}
          <div className="absolute bottom-3 right-3 z-[1000] rounded-lg border border-gray-200 bg-white/90 px-2 py-1 text-[10px] text-gray-500 shadow-sm backdrop-blur">
            {RESTAURANT.lat.toFixed(4)}, {RESTAURANT.lng.toFixed(4)} · 500 m
          </div>
        </section>

        {/* COLUMN 3 — PIPELINE */}
        <aside className="flex flex-col overflow-y-auto border-l border-gray-200 p-3 fleet-scroll">
          {alertCount > 0 && !alertsDismissed && (
            <div className="mb-3 rounded-xl border border-red-100 bg-red-50 p-3">
              <div className="flex items-start gap-2">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-500" />
                <div className="flex-1">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-[13px] font-semibold text-red-700">Operational Alerts</span>
                    <span className="rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white">{alertCount}</span>
                  </div>
                  <ul className="space-y-0.5 text-[11px] text-red-600">
                    {alerts.slice(0, 4).map((a, i) => (
                      <li key={i}>• {a}</li>
                    ))}
                  </ul>
                </div>
                <button onClick={() => setAlertsDismissed(true)} className="text-red-400 hover:text-red-600">
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-widest text-gray-500">Active Orders</span>
            <span className="rounded-full bg-gray-100 px-2 text-[10px] font-bold text-gray-600">{queueOrders.length}</span>
          </div>

          <div className="fleet-scroll-x mb-3 flex gap-1 overflow-x-auto pb-1">
            {(["All", "Pending", "Ready", "Assigned", "In Transit"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setQueueFilter(f)}
                className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold transition-all ${
                  queueFilter === f ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-500 hover:bg-gray-200"
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          <div className="space-y-2">
            {queueOrders.length === 0 && (
              <div className="flex flex-col items-center py-8 text-gray-400">
                <Package size={28} />
                <span className="mt-2 text-xs">No active orders</span>
              </div>
            )}
            {queueOrders.map((o) => (
              <OrderCard
                key={o.id}
                order={o}
                rider={riders.find((r) => r.id === o.riderId) || null}
                availableRiders={availableRiders}
                assignOpen={rowAssignFor === o.id}
                onToggleAssign={() => setRowAssignFor((v) => (v === o.id ? null : o.id))}
                onAssign={(rid) => assignOrder(o.id, rid)}
                contextLabel={contextButton(o)}
                onAdvance={() => advanceOrder(o)}
                onCancel={() => cancelOrder(o.id)}
                onOpen={() => setSelectedOrder(o.id)}
              />
            ))}
          </div>

          {justDelivered.length > 0 && (
            <div className="mt-4">
              <div className="mb-2 text-[11px] font-bold uppercase tracking-widest text-gray-500">Just Delivered</div>
              <div className="space-y-1">
                {justDelivered.map((o) => (
                  <div key={o.id} className="flex items-center gap-2 rounded-lg bg-gray-50 px-2 py-1.5 text-[11px]">
                    <Check size={13} className="text-emerald-500" />
                    <span className="font-semibold text-gray-900">{o.orderNumber}</span>
                    <span className="text-gray-400">{o.deliveredAt}</span>
                    <span className="ml-auto font-bold text-gray-900">${o.total.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-4 space-y-2">
            <button
              onClick={() => setBroadcastOpen(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-gray-100 py-2 text-xs font-semibold text-gray-900 hover:bg-gray-200"
            >
              <Megaphone size={15} /> Broadcast to All Riders
            </button>
            <button
              onClick={() => {
                setZoomSignal((z) => ({ dir: 0, n: z.n + 1 }))
                pushToast("🔄", "Locations refreshed")
              }}
              className="flex w-full items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium text-gray-500 hover:bg-gray-100"
            >
              <RotateCcw size={15} /> Refresh Locations
            </button>
          </div>
        </aside>
      </div>

      {/* TOASTS */}
      <div className="pointer-events-none fixed left-1/2 top-20 z-[2000] flex -translate-x-1/2 flex-col items-center gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="fleet-toast pointer-events-auto flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-[13px] shadow-xl"
          >
            <span>{t.icon}</span>
            <span className="text-gray-800">{t.text}</span>
          </div>
        ))}
      </div>

      {/* RIDER DRAWER */}
      {activeRider && (
        <RiderDrawer
          rider={activeRider}
          order={orders.find((o) => o.id === activeRider.currentOrderId) || null}
          tab={riderTab}
          setTab={setRiderTab}
          riderOrders={orders.filter((o) => o.riderId === activeRider.id || (o.status === "Delivered" && o.riderId === null))}
          onClose={() => setSelectedRider(null)}
          onForceClockIn={() => forceClockIn(activeRider.id)}
          onForceClockOut={() => forceClockOut(activeRider.id)}
          onToggleStatus={() => toggleRiderStatus(activeRider.id)}
          onRemove={() => removeRider(activeRider.id)}
          onTrack={() => {
            setSelectedRider(null)
            setZoomSignal((z) => ({ dir: 1, n: z.n + 1 }))
          }}
        />
      )}

      {/* ORDER DRAWER */}
      {activeOrder && (
        <OrderDrawer
          order={activeOrder}
          rider={riders.find((r) => r.id === activeOrder.riderId) || null}
          availableRiders={availableRiders}
          onClose={() => setSelectedOrder(null)}
          onAssign={(rid) => assignOrder(activeOrder.id, rid)}
          contextLabel={contextButton(activeOrder)}
          onAdvance={() => advanceOrder(activeOrder)}
          onCancel={() => cancelOrder(activeOrder.id)}
          onTogglePriority={() => togglePriority(activeOrder.id)}
          onDuplicate={() => duplicateOrder(activeOrder.id)}
        />
      )}

      {/* BROADCAST MODAL */}
      {broadcastOpen && (
        <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/30 p-4" onClick={() => setBroadcastOpen(false)}>
          <div
            className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[15px] font-bold text-gray-900">Broadcast Message</h3>
              <button onClick={() => setBroadcastOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X size={18} />
              </button>
            </div>
            <textarea
              value={broadcastText}
              onChange={(e) => setBroadcastText(e.target.value)}
              placeholder="Type your message to riders..."
              rows={4}
              className="w-full resize-none rounded-lg border-0 bg-gray-100 p-3 text-sm outline-none placeholder:text-gray-400 focus:ring-2 focus:ring-gray-900/10"
            />
            <div className="mt-3 space-y-1.5">
              {(["All Riders", "Online Only", "Available Only"] as const).map((t) => (
                <label key={t} className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
                  <input
                    type="radio"
                    name="target"
                    checked={broadcastTarget === t}
                    onChange={() => setBroadcastTarget(t)}
                    className="accent-gray-900"
                  />
                  {t}
                </label>
              ))}
            </div>
            <button
              onClick={sendBroadcast}
              disabled={!broadcastText.trim()}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-gray-900 py-2.5 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-40"
            >
              <Megaphone size={16} /> Send Broadcast
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ── sub components ──────────────────────────────────────── */

function KpiCard({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="rounded-lg bg-gray-50 p-2">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">{label}</div>
      <div className={`text-[18px] font-bold ${color}`}>{value}</div>
    </div>
  )
}

function LegendRow({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      <span className="text-gray-600">{label}</span>
    </div>
  )
}

function Stars({ rating }: { rating: number }) {
  return (
    <span className="flex items-center gap-0.5">
      <Star size={12} className="fill-yellow-400 text-yellow-400" />
      <span className="text-[11px] text-gray-500">{rating.toFixed(1)}</span>
    </span>
  )
}

function RiderRow({
  rider,
  order,
  bulkChecked,
  onToggleBulk,
  onOpen,
  onPing,
  onForceClockOut,
  readyOrders,
  onAssign,
}: {
  rider: Rider
  order: Order | null
  availableRiders: Rider[]
  bulkChecked: boolean
  onToggleBulk: () => void
  onOpen: () => void
  onPing: () => void
  onForceClockOut: () => void
  readyOrders: Order[]
  onAssign: (orderId: number) => void
}) {
  const [assignOpen, setAssignOpen] = useState(false)
  const dot = !rider.clockedIn ? "bg-gray-300" : rider.status === "Inactive" ? "bg-red-400" : "bg-emerald-500"
  return (
    <div
      className="group relative cursor-pointer rounded-xl border border-gray-200 bg-white p-3 transition-all hover:bg-gray-50"
      onClick={onOpen}
    >
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={bulkChecked} onChange={onToggleBulk} className="accent-gray-900" />
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gray-200 text-[12px] font-bold text-gray-700">
            {rider.initials}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold text-gray-900">{rider.name}</span>
            <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-gray-400">
            <VehicleIcon type={rider.vehicleType} size={13} className="text-gray-400" />
            <span>{rider.vehicleType}</span>
            {rider.licensePlate && <span className="font-mono">· {rider.licensePlate}</span>}
            <span>·</span>
            <Stars rating={rider.rating} />
          </div>
        </div>
        <div className="text-right">
          <div className="text-[11px] text-gray-500">{rider.todayDeliveries} del</div>
          <div className="text-[12px] font-bold text-gray-900">${rider.todayEarnings.toFixed(0)}</div>
          {order ? (
            <span className="mt-0.5 inline-block rounded bg-blue-50 px-1.5 text-[10px] font-bold text-blue-700">
              {order.orderNumber}
            </span>
          ) : rider.clockedIn ? (
            <span className="mt-0.5 inline-block rounded bg-emerald-50 px-1.5 text-[10px] font-bold text-emerald-700">
              Free
            </span>
          ) : null}
        </div>
      </div>

      {/* hover actions */}
      <div
        className="pointer-events-none absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100"
        onClick={(e) => e.stopPropagation()}
      >
        {rider.clockedIn && !order && readyOrders.length > 0 && (
          <div className="relative">
            <button
              onClick={() => setAssignOpen((v) => !v)}
              className="rounded-md bg-gray-900 px-2 py-1 text-[10px] font-semibold text-white"
            >
              Assign
            </button>
            {assignOpen && (
              <div className="absolute right-0 top-full z-20 mt-1 w-44 rounded-xl border border-gray-200 bg-white p-1 shadow-xl">
                {readyOrders.map((o) => (
                  <button
                    key={o.id}
                    onClick={() => {
                      onAssign(o.id)
                      setAssignOpen(false)
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[11px] hover:bg-gray-50"
                  >
                    <span className="font-semibold">{o.orderNumber}</span>
                    <span className="text-gray-400">{o.distance} km</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <button onClick={onPing} className="rounded-md bg-gray-100 p-1 text-gray-600 hover:bg-gray-200">
          <Bell size={13} />
        </button>
        {rider.clockedIn && (
          <button onClick={onForceClockOut} className="rounded-md p-1 text-red-500 hover:bg-red-50">
            <LogOut size={13} />
          </button>
        )}
      </div>
    </div>
  )
}

function OrderCard({
  order,
  rider,
  availableRiders,
  assignOpen,
  onToggleAssign,
  onAssign,
  contextLabel,
  onAdvance,
  onCancel,
  onOpen,
}: {
  order: Order
  rider: Rider | null
  availableRiders: Rider[]
  assignOpen: boolean
  onToggleAssign: () => void
  onAssign: (riderId: number) => void
  contextLabel: string | null
  onAdvance: () => void
  onCancel: () => void
  onOpen: () => void
}) {
  const progress = PROGRESS_BY_STATUS[order.status]
  const barColor = progress >= 90 ? "bg-red-500" : progress >= 72 ? "bg-amber-500" : "bg-emerald-500"
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 transition-all hover:border-gray-300">
      <div className="flex items-center gap-2">
        <button onClick={onOpen} className="text-[11px] font-bold text-gray-900 hover:underline">
          {order.orderNumber}
        </button>
        <StatusBadge status={order.status} />
        {order.priority === "High" && (
          <span className="flex items-center gap-0.5 rounded bg-red-100 px-1 text-[9px] font-bold uppercase text-red-700">
            <Flame size={9} /> High
          </span>
        )}
        <span className="ml-auto text-[12px] font-bold text-gray-900">${order.total.toFixed(2)}</span>
      </div>

      <div className="mt-1.5 text-[12px] text-gray-900">
        {order.customerName} <span className="text-[11px] text-gray-400">{order.customerPhone}</span>
      </div>
      <div className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-gray-500">
        <MapPin size={12} className="shrink-0 text-gray-400" />
        <span className="truncate">{order.customerAddress}</span>
      </div>
      <div className="mt-0.5 truncate text-[11px] text-gray-400">{order.items.join(", ")}</div>

      <div className="relative mt-2">
        {rider ? (
          <div className="flex items-center gap-1.5 text-[11px] text-gray-900">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-200 text-[9px] font-bold text-gray-700">
              {rider.initials}
            </span>
            <span>{rider.name.split(" ")[0]}</span>
            <VehicleIcon type={rider.vehicleType} size={12} className="text-gray-400" />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-amber-600">Unassigned</span>
            <button onClick={onToggleAssign} className="rounded-md bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-700 hover:bg-gray-200">
              Quick Assign
            </button>
          </div>
        )}
        {assignOpen && (
          <div className="absolute left-0 top-full z-20 mt-1 w-52 rounded-xl border border-gray-200 bg-white p-1 shadow-xl">
            {availableRiders.length === 0 && <div className="px-2 py-2 text-[11px] text-gray-400">No available riders</div>}
            {availableRiders.map((r) => {
              const dist = r.lat && r.lng ? haversine(r.lat, r.lng, order.deliveryLat, order.deliveryLng).toFixed(1) : "—"
              return (
                <button
                  key={r.id}
                  onClick={() => onAssign(r.id)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-gray-50"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gray-200 text-[9px] font-bold text-gray-700">
                    {r.initials}
                  </span>
                  <span className="text-[12px]">{r.name.split(" ")[0]}</span>
                  <VehicleIcon type={r.vehicleType} size={12} className="text-gray-400" />
                  <span className="ml-auto text-[10px] text-gray-400">{dist} km away</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${progress}%` }} />
      </div>

      <div className="mt-2 flex items-center gap-2">
        {contextLabel && (
          <button
            onClick={onAdvance}
            disabled={order.status === "Ready" && !rider}
            className="rounded-md bg-gray-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-gray-800 disabled:opacity-40"
          >
            {contextLabel}
          </button>
        )}
        {rider && (
          <button
            onClick={onToggleAssign}
            className="rounded-md bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-200"
          >
            Reassign
          </button>
        )}
        {order.status !== "Delivered" && (
          <button onClick={onCancel} className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-red-500 hover:bg-red-50">
            <X size={12} /> Cancel
          </button>
        )}
      </div>
    </div>
  )
}

function DrawerShell({ width, children, onClose }: { width: number; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[3000]" onClick={onClose}>
      <div className="absolute inset-0 bg-black/10" />
      <div
        className="fleet-drawer absolute right-0 top-0 flex h-full flex-col overflow-hidden bg-white shadow-2xl"
        style={{ width }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

function RiderDrawer({
  rider,
  order,
  tab,
  setTab,
  riderOrders,
  onClose,
  onForceClockIn,
  onForceClockOut,
  onToggleStatus,
  onRemove,
  onTrack,
}: {
  rider: Rider
  order: Order | null
  tab: "Overview" | "Activity" | "Settings"
  setTab: (t: "Overview" | "Activity" | "Settings") => void
  riderOrders: Order[]
  onClose: () => void
  onForceClockIn: () => void
  onForceClockOut: () => void
  onToggleStatus: () => void
  onRemove: () => void
  onTrack: () => void
}) {
  const [confirmRemove, setConfirmRemove] = useState(false)
  const maxWeek = Math.max(...rider.week, 1)
  return (
    <DrawerShell width={400} onClose={onClose}>
      <div className="flex items-center gap-3 border-b border-gray-200 p-4">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gray-200 text-[13px] font-bold text-gray-700">
          {rider.initials}
        </div>
        <div className="flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[14px] font-bold text-gray-900">{rider.name}</span>
            <span className={`h-2 w-2 rounded-full ${rider.clockedIn ? "bg-emerald-500" : "bg-gray-300"}`} />
          </div>
          <div className="text-[11px] text-gray-400">{rider.status} · PIN {rider.pin}</div>
        </div>
        <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
          <X size={18} />
        </button>
      </div>

      <div className="flex border-b border-gray-200 px-2">
        {(["Overview", "Activity", "Settings"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`border-b-2 px-3 py-2.5 text-xs font-semibold transition-all ${
              tab === t ? "border-gray-900 text-gray-900" : "border-transparent text-gray-400 hover:text-gray-600"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 fleet-scroll">
        {tab === "Overview" && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <MiniStat label="Deliveries Today" value={String(rider.todayDeliveries)} />
              <MiniStat label="Earnings Today" value={`$${rider.todayEarnings.toFixed(0)}`} />
              <MiniStat label="On-Time %" value={`${rider.onTimeRate}%`} />
              <MiniStat label="Avg Time" value={`${rider.avgDeliveryTime}m`} />
            </div>

            {order ? (
              <div className="rounded-xl border border-gray-200 p-3">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[12px] font-bold text-gray-900">{order.orderNumber}</span>
                  <StatusBadge status={order.status} />
                </div>
                <div className="text-[12px] text-gray-900">{order.customerName}</div>
                <div className="mb-2 flex items-center gap-1 text-[11px] text-gray-500">
                  <MapPin size={11} /> {order.customerAddress}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                  <div className="h-full rounded-full bg-emerald-500" style={{ width: `${PROGRESS_BY_STATUS[order.status]}%` }} />
                </div>
                <button onClick={onTrack} className="mt-2 w-full rounded-lg bg-gray-100 py-1.5 text-[11px] font-semibold hover:bg-gray-200">
                  Track on Map
                </button>
              </div>
            ) : (
              <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-[12px] font-semibold text-emerald-600">
                Ready for next order
              </div>
            )}

            <div className="flex items-center gap-2 text-[12px] text-gray-700">
              <VehicleIcon type={rider.vehicleType} size={15} className="text-gray-400" />
              {rider.vehicleType}
              {rider.licensePlate && <span className="font-mono text-gray-400">· {rider.licensePlate}</span>}
            </div>

            <div className="space-y-1 text-[12px]">
              <a href={`tel:${rider.phone}`} className="flex items-center gap-2 text-gray-700 hover:text-gray-900">
                <Phone size={13} className="text-gray-400" /> {rider.phone}
              </a>
              <a href={`mailto:${rider.email}`} className="flex items-center gap-2 text-gray-700 hover:text-gray-900">
                <Mail size={13} className="text-gray-400" /> {rider.email}
              </a>
            </div>

            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500">7-Day Deliveries</div>
              <div className="flex h-16 items-end gap-1">
                {rider.week.map((v, i) => (
                  <div key={i} className="flex flex-1 items-end rounded bg-gray-100" style={{ height: "100%" }}>
                    <div className="w-full rounded bg-emerald-500" style={{ height: `${(v / maxWeek) * 100}%` }} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "Activity" && (
          <div className="space-y-4">
            <div>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">Recent Orders</div>
              <div className="overflow-hidden rounded-lg border border-gray-200">
                {riderOrders.slice(0, 10).map((o, i) => (
                  <div key={o.id} className={`flex items-center gap-2 px-2 py-1.5 text-[11px] ${i % 2 ? "bg-gray-50" : ""}`}>
                    <span className="font-semibold">{o.orderNumber}</span>
                    <StatusBadge status={o.status} />
                    <span className="ml-auto text-gray-400">{o.deliveredAt || o.createdAt}</span>
                    <span className="font-bold">${o.total.toFixed(0)}</span>
                  </div>
                ))}
                {riderOrders.length === 0 && <div className="px-2 py-3 text-[11px] text-gray-400">No orders yet</div>}
              </div>
            </div>
            <div>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">Attendance</div>
              <div className="space-y-1 text-[11px] text-gray-600">
                <div className="flex justify-between rounded bg-gray-50 px-2 py-1">
                  <span>Clock In</span>
                  <span className="font-semibold">08:15</span>
                </div>
                <div className="flex justify-between rounded bg-gray-50 px-2 py-1">
                  <span>Last Active</span>
                  <span className="font-semibold">{rider.lastActive}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === "Settings" && (
          <div className="space-y-4">
            <button
              onClick={rider.clockedIn ? onForceClockOut : onForceClockIn}
              className={`flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-semibold text-white ${
                rider.clockedIn ? "bg-red-500 hover:bg-red-600" : "bg-gray-900 hover:bg-gray-800"
              }`}
            >
              {rider.clockedIn ? <LogOut size={16} /> : <LogIn size={16} />}
              {rider.clockedIn ? "Force Clock Out" : "Force Clock In"}
            </button>

            <div className="flex items-center justify-between rounded-lg border border-gray-200 p-3">
              <span className="text-[12px] font-medium text-gray-700">Status: {rider.status}</span>
              <button
                onClick={onToggleStatus}
                className="rounded-md bg-gray-100 px-3 py-1 text-[11px] font-semibold hover:bg-gray-200"
              >
                Set {rider.status === "Active" ? "Inactive" : "Active"}
              </button>
            </div>

            <div className="space-y-2">
              {["Name", "Phone", "Vehicle", "License Plate", "Hourly Rate"].map((f) => (
                <div key={f}>
                  <label className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">{f}</label>
                  <input
                    defaultValue={
                      f === "Name"
                        ? rider.name
                        : f === "Phone"
                          ? rider.phone
                          : f === "Vehicle"
                            ? rider.vehicleType
                            : f === "License Plate"
                              ? rider.licensePlate ?? ""
                              : "18.00"
                    }
                    className="mt-0.5 w-full rounded-lg bg-gray-100 px-3 py-1.5 text-sm outline-none"
                  />
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-red-100 bg-red-50 p-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-red-600">Danger Zone</div>
              {confirmRemove ? (
                <div className="flex gap-2">
                  <button onClick={onRemove} className="flex-1 rounded-lg bg-red-500 py-2 text-[12px] font-semibold text-white">
                    Confirm Remove
                  </button>
                  <button onClick={() => setConfirmRemove(false)} className="rounded-lg bg-gray-100 px-3 text-[12px]">
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmRemove(true)}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-red-500 py-2 text-[12px] font-semibold text-white hover:bg-red-600"
                >
                  <Trash2 size={14} /> Remove Rider
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </DrawerShell>
  )
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-gray-50 p-2">
      <div className="text-[10px] uppercase tracking-wider text-gray-500">{label}</div>
      <div className="text-[16px] font-bold text-gray-900">{value}</div>
    </div>
  )
}

function OrderDrawer({
  order,
  rider,
  availableRiders,
  onClose,
  onAssign,
  contextLabel,
  onAdvance,
  onCancel,
  onTogglePriority,
  onDuplicate,
}: {
  order: Order
  rider: Rider | null
  availableRiders: Rider[]
  onClose: () => void
  onAssign: (riderId: number) => void
  contextLabel: string | null
  onAdvance: () => void
  onCancel: () => void
  onTogglePriority: () => void
  onDuplicate: () => void
}) {
  const [reassignOpen, setReassignOpen] = useState(false)
  const steps: OrderStatus[] = ["Pending", "Preparing", "Ready", "Assigned", "Picked Up", "In Transit"]
  const currentIdx = steps.indexOf(order.status === "Delivered" ? "In Transit" : order.status)
  const subtotal = order.total / 1.15
  const tax = subtotal * 0.08
  const fee = order.total - subtotal - tax
  return (
    <DrawerShell width={420} onClose={onClose}>
      <div className="flex items-center gap-2 border-b border-gray-200 p-4">
        <span className="text-[14px] font-bold text-gray-900">{order.orderNumber}</span>
        <StatusBadge status={order.status} />
        {order.priority === "High" && (
          <span className="flex items-center gap-0.5 rounded bg-red-100 px-1 text-[9px] font-bold uppercase text-red-700">
            <Flame size={9} /> High
          </span>
        )}
        <button onClick={onClose} className="ml-auto text-gray-400 hover:text-gray-600">
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4 fleet-scroll">
        {/* customer */}
        <div>
          <div className="text-[14px] font-bold text-gray-900">{order.customerName}</div>
          <a href={`tel:${order.customerPhone}`} className="flex items-center gap-1.5 text-[12px] text-gray-600 hover:text-gray-900">
            <Phone size={12} className="text-gray-400" /> {order.customerPhone}
          </a>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-gray-600">
            <MapPin size={12} className="text-gray-400" /> {order.customerAddress}
            <button className="ml-auto text-gray-400 hover:text-gray-600" title="Copy">
              <Copy size={12} />
            </button>
          </div>
        </div>

        {/* items */}
        <div>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">Items</div>
          <div className="space-y-1 text-[12px]">
            {order.items.map((it, i) => (
              <div key={i} className="flex justify-between text-gray-700">
                <span>{it}</span>
                <span className="text-gray-400">${(subtotal / order.items.length).toFixed(2)}</span>
              </div>
            ))}
          </div>
          <div className="mt-2 space-y-0.5 border-t border-gray-100 pt-2 text-[12px] text-gray-500">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>${subtotal.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span>Tax</span>
              <span>${tax.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span>Delivery Fee</span>
              <span>${fee.toFixed(2)}</span>
            </div>
            <div className="flex justify-between pt-1 text-[16px] font-bold text-gray-900">
              <span>Total</span>
              <span>${order.total.toFixed(2)}</span>
            </div>
          </div>
        </div>

        {/* timeline */}
        <div>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">Timeline</div>
          <div className="space-y-0">
            {steps.map((s, i) => {
              const done = i <= currentIdx
              return (
                <div key={s} className="flex items-start gap-3">
                  <div className="flex flex-col items-center">
                    <div className={`h-3 w-3 rounded-full ${done ? "bg-gray-900" : "bg-gray-300"}`} />
                    {i < steps.length - 1 && <div className={`h-6 w-0.5 ${i < currentIdx ? "bg-gray-900" : "bg-gray-200"}`} />}
                  </div>
                  <div className="pb-1">
                    <div className={`text-[12px] ${done ? "font-semibold text-gray-900" : "text-gray-400"}`}>{s}</div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* delivery */}
        <div>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">Delivery</div>
          {rider ? (
            <div className="rounded-xl border border-gray-200 p-3">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-200 text-[11px] font-bold text-gray-700">
                  {rider.initials}
                </span>
                <div>
                  <div className="text-[12px] font-semibold">{rider.name}</div>
                  <div className="flex items-center gap-1 text-[11px] text-gray-400">
                    <VehicleIcon type={rider.vehicleType} size={11} /> {rider.vehicleType} <Stars rating={rider.rating} />
                  </div>
                </div>
                <div className="ml-auto text-right text-[11px] text-gray-500">
                  <div>{order.distance} km</div>
                  <div>ETA {order.estimatedTime}m</div>
                </div>
              </div>
              <div className="mt-2 flex gap-2">
                <a href={`tel:${rider.phone}`} className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-gray-100 py-1.5 text-[11px] font-semibold hover:bg-gray-200">
                  <Phone size={12} /> Call
                </a>
                <button className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-gray-100 py-1.5 text-[11px] font-semibold hover:bg-gray-200">
                  <MessageSquare size={12} /> Message
                </button>
              </div>
            </div>
          ) : (
            <div className="text-[12px] font-semibold text-amber-600">Unassigned</div>
          )}
          <div className="relative mt-2">
            <button
              onClick={() => setReassignOpen((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg bg-gray-100 px-3 py-1.5 text-[11px] font-semibold hover:bg-gray-200"
            >
              {rider ? "Reassign Rider" : "Assign Rider"} <ChevronDown size={13} />
            </button>
            {reassignOpen && (
              <div className="absolute left-0 top-full z-20 mt-1 w-full rounded-xl border border-gray-200 bg-white p-1 shadow-xl">
                {availableRiders.length === 0 && <div className="px-2 py-2 text-[11px] text-gray-400">No available riders</div>}
                {availableRiders.map((r) => {
                  const dist = r.lat && r.lng ? haversine(r.lat, r.lng, order.deliveryLat, order.deliveryLng).toFixed(1) : "—"
                  return (
                    <button
                      key={r.id}
                      onClick={() => {
                        onAssign(r.id)
                        setReassignOpen(false)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-gray-50"
                    >
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gray-200 text-[9px] font-bold text-gray-700">
                        {r.initials}
                      </span>
                      <span className="text-[12px]">{r.name.split(" ")[0]}</span>
                      <span className="ml-auto text-[10px] text-gray-400">{dist} km</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* admin actions */}
        <div>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">Admin Actions</div>
          <div className="flex flex-wrap gap-2">
            {contextLabel && (
              <button onClick={onAdvance} className="rounded-lg bg-gray-900 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-gray-800">
                {contextLabel}
              </button>
            )}
            <button onClick={onTogglePriority} className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-amber-600 hover:bg-amber-50">
              Toggle Priority
            </button>
            <button onClick={onDuplicate} className="rounded-lg bg-gray-100 px-3 py-1.5 text-[12px] font-medium text-gray-700 hover:bg-gray-200">
              Duplicate Order
            </button>
            {order.status !== "Delivered" && order.status !== "Cancelled" && (
              <button onClick={onCancel} className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-red-500 hover:bg-red-50">
                Cancel Order
              </button>
            )}
          </div>
        </div>
      </div>
    </DrawerShell>
  )
}

export interface Rider {
  id: number
  name: string
  initials: string
  email: string
  phone: string
  status: "Active" | "Inactive"
  clockedIn: boolean
  vehicleType: "Bicycle" | "Motorcycle" | "Car"
  licensePlate: string | null
  currentOrderId: number | null
  lat: number | null
  lng: number | null
  heading: number
  speed: number
  rating: number
  totalDeliveries: number
  todayDeliveries: number
  todayEarnings: number
  onTimeRate: number
  avgDeliveryTime: number
  lastActive: string
  pin: string
  idleSince: number | null
  week: number[]
}

export type OrderStatus =
  | "Pending"
  | "Preparing"
  | "Ready"
  | "Assigned"
  | "Picked Up"
  | "In Transit"
  | "Delivered"
  | "Cancelled"

export interface Order {
  id: number
  orderNumber: string
  customerName: string
  customerPhone: string
  customerAddress: string
  deliveryLat: number
  deliveryLng: number
  items: string[]
  total: number
  status: OrderStatus
  riderId: number | null
  createdAt: string
  acceptedAt: string | null
  pickedUpAt: string | null
  deliveredAt: string | null
  estimatedTime: number
  distance: number
  notes: string
  paymentMethod: "Cash" | "Card" | "Online"
  priority: "Normal" | "High"
}

export const RESTAURANT = {
  lat: 40.7128,
  lng: -74.006,
  name: "BistroOS",
  address: "100 Wall St, New York",
  phone: "+1 (212) 555-0100",
}

export const INITIAL_RIDERS: Rider[] = [
  {
    id: 1,
    name: "Michael Brown",
    initials: "MB",
    email: "michael.brown@bistroos.com",
    phone: "+1 (212) 555-4821",
    status: "Active",
    clockedIn: true,
    vehicleType: "Motorcycle",
    licensePlate: "NY-4821",
    currentOrderId: 3,
    lat: 40.72,
    lng: -74.01,
    heading: 45,
    speed: 18,
    rating: 4.8,
    totalDeliveries: 342,
    todayDeliveries: 4,
    todayEarnings: 68.0,
    onTimeRate: 94,
    avgDeliveryTime: 28,
    lastActive: "20:35",
    pin: "1011",
    idleSince: null,
    week: [5, 7, 4, 6, 8, 5, 4],
  },
  {
    id: 2,
    name: "Carlos Mendez",
    initials: "CM",
    email: "carlos.mendez@bistroos.com",
    phone: "+1 (212) 555-4014",
    status: "Active",
    clockedIn: true,
    vehicleType: "Bicycle",
    licensePlate: null,
    currentOrderId: 2,
    lat: 40.73,
    lng: -74.002,
    heading: 90,
    speed: 12,
    rating: 4.9,
    totalDeliveries: 518,
    todayDeliveries: 6,
    todayEarnings: 102.0,
    onTimeRate: 97,
    avgDeliveryTime: 24,
    lastActive: "20:36",
    pin: "1014",
    idleSince: null,
    week: [6, 8, 7, 9, 6, 7, 6],
  },
  {
    id: 3,
    name: "Lisa Wong",
    initials: "LW",
    email: "lisa.wong@bistroos.com",
    phone: "+1 (212) 555-9903",
    status: "Active",
    clockedIn: false,
    vehicleType: "Car",
    licensePlate: "NY-9903",
    currentOrderId: null,
    lat: null,
    lng: null,
    heading: 0,
    speed: 0,
    rating: 4.6,
    totalDeliveries: 128,
    todayDeliveries: 0,
    todayEarnings: 0,
    onTimeRate: 89,
    avgDeliveryTime: 32,
    lastActive: "18:00",
    pin: "1015",
    idleSince: null,
    week: [3, 4, 2, 5, 3, 4, 0],
  },
  {
    id: 4,
    name: "David Kim",
    initials: "DK",
    email: "david.kim@bistroos.com",
    phone: "+1 (212) 555-1122",
    status: "Active",
    clockedIn: true,
    vehicleType: "Motorcycle",
    licensePlate: "NY-1122",
    currentOrderId: null,
    lat: 40.715,
    lng: -74.008,
    heading: 180,
    speed: 0,
    rating: 4.7,
    totalDeliveries: 256,
    todayDeliveries: 3,
    todayEarnings: 51.0,
    onTimeRate: 92,
    avgDeliveryTime: 26,
    lastActive: "20:30",
    pin: "1016",
    idleSince: Date.now() - 1000 * 60 * 2,
    week: [4, 5, 3, 4, 6, 4, 3],
  },
  {
    id: 5,
    name: "Emma Johnson",
    initials: "EJ",
    email: "emma.johnson@bistroos.com",
    phone: "+1 (212) 555-7788",
    status: "Inactive",
    clockedIn: false,
    vehicleType: "Bicycle",
    licensePlate: null,
    currentOrderId: null,
    lat: null,
    lng: null,
    heading: 0,
    speed: 0,
    rating: 4.5,
    totalDeliveries: 89,
    todayDeliveries: 0,
    todayEarnings: 0,
    onTimeRate: 85,
    avgDeliveryTime: 35,
    lastActive: "16:00",
    pin: "1017",
    idleSince: null,
    week: [2, 3, 1, 2, 0, 0, 0],
  },
  {
    id: 6,
    name: "James Lee",
    initials: "JL",
    email: "james.lee@bistroos.com",
    phone: "+1 (212) 555-3344",
    status: "Active",
    clockedIn: true,
    vehicleType: "Car",
    licensePlate: "NY-3344",
    currentOrderId: 5,
    lat: 40.725,
    lng: -73.995,
    heading: 270,
    speed: 22,
    rating: 4.8,
    totalDeliveries: 410,
    todayDeliveries: 5,
    todayEarnings: 85.0,
    onTimeRate: 96,
    avgDeliveryTime: 22,
    lastActive: "20:37",
    pin: "1018",
    idleSince: null,
    week: [5, 6, 5, 7, 5, 6, 5],
  },
]

export const INITIAL_ORDERS: Order[] = [
  {
    id: 1,
    orderNumber: "ORD-7841",
    customerName: "Sophia Martinez",
    customerPhone: "+1 (212) 555-0191",
    customerAddress: "55 Water St, Financial District",
    deliveryLat: 40.7035,
    deliveryLng: -74.0102,
    items: ["Margherita Pizza", "Garlic Knots", "Coke"],
    total: 32.5,
    status: "Pending",
    riderId: null,
    createdAt: "20:22",
    acceptedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 35,
    distance: 1.4,
    notes: "Leave at door",
    paymentMethod: "Online",
    priority: "Normal",
  },
  {
    id: 2,
    orderNumber: "ORD-7842",
    customerName: "Liam Nguyen",
    customerPhone: "+1 (212) 555-0242",
    customerAddress: "200 Greenwich St, Tribeca",
    deliveryLat: 40.7135,
    deliveryLng: -74.0121,
    items: ["Chicken Alfredo", "Caesar Salad", "Tiramisu"],
    total: 44.0,
    status: "In Transit",
    riderId: 2,
    createdAt: "20:05",
    acceptedAt: "20:08",
    pickedUpAt: "20:18",
    deliveredAt: null,
    estimatedTime: 30,
    distance: 2.1,
    notes: "Call on arrival",
    paymentMethod: "Card",
    priority: "High",
  },
  {
    id: 3,
    orderNumber: "ORD-7843",
    customerName: "Olivia Chen",
    customerPhone: "+1 (212) 555-0333",
    customerAddress: "88 Pine St, Financial District",
    deliveryLat: 40.7062,
    deliveryLng: -74.0075,
    items: ["Beef Burger", "Fries", "Milkshake"],
    total: 27.75,
    status: "Picked Up",
    riderId: 1,
    createdAt: "20:10",
    acceptedAt: "20:12",
    pickedUpAt: "20:24",
    deliveredAt: null,
    estimatedTime: 25,
    distance: 1.8,
    notes: "",
    paymentMethod: "Cash",
    priority: "Normal",
  },
  {
    id: 4,
    orderNumber: "ORD-7844",
    customerName: "Noah Patel",
    customerPhone: "+1 (212) 555-0444",
    customerAddress: "120 Broadway, Downtown",
    deliveryLat: 40.7081,
    deliveryLng: -74.0108,
    items: ["Sushi Combo", "Miso Soup", "Edamame"],
    total: 58.2,
    status: "Ready",
    riderId: null,
    createdAt: "20:01",
    acceptedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 28,
    distance: 1.2,
    notes: "Ring twice",
    paymentMethod: "Online",
    priority: "High",
  },
  {
    id: 5,
    orderNumber: "ORD-7845",
    customerName: "Ava Rodriguez",
    customerPhone: "+1 (212) 555-0555",
    customerAddress: "70 Mulberry St, Chinatown",
    deliveryLat: 40.7159,
    deliveryLng: -73.9976,
    items: ["Pad Thai", "Spring Rolls", "Thai Tea"],
    total: 38.9,
    status: "In Transit",
    riderId: 6,
    createdAt: "20:03",
    acceptedAt: "20:06",
    pickedUpAt: "20:20",
    deliveredAt: null,
    estimatedTime: 32,
    distance: 2.4,
    notes: "",
    paymentMethod: "Card",
    priority: "Normal",
  },
  {
    id: 6,
    orderNumber: "ORD-7846",
    customerName: "Ethan Wright",
    customerPhone: "+1 (212) 555-0666",
    customerAddress: "15 William St, Financial District",
    deliveryLat: 40.7052,
    deliveryLng: -74.0091,
    items: ["Ramen", "Gyoza", "Green Tea"],
    total: 29.4,
    status: "Preparing",
    riderId: null,
    createdAt: "20:18",
    acceptedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 30,
    distance: 1.6,
    notes: "Extra napkins",
    paymentMethod: "Online",
    priority: "Normal",
  },
  {
    id: 7,
    orderNumber: "ORD-7847",
    customerName: "Isabella Garcia",
    customerPhone: "+1 (212) 555-0777",
    customerAddress: "300 Vesey St, Battery Park",
    deliveryLat: 40.7128,
    deliveryLng: -74.0155,
    items: ["Falafel Wrap", "Hummus", "Lemonade"],
    total: 22.1,
    status: "Assigned",
    riderId: 4,
    createdAt: "20:14",
    acceptedAt: "20:16",
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 27,
    distance: 1.9,
    notes: "",
    paymentMethod: "Card",
    priority: "Normal",
  },
  {
    id: 8,
    orderNumber: "ORD-7848",
    customerName: "Mason Kim",
    customerPhone: "+1 (212) 555-0888",
    customerAddress: "40 Rector St, Downtown",
    deliveryLat: 40.7078,
    deliveryLng: -74.0135,
    items: ["Tacos al Pastor", "Guacamole", "Horchata"],
    total: 31.0,
    status: "Delivered",
    riderId: 2,
    createdAt: "19:30",
    acceptedAt: "19:32",
    pickedUpAt: "19:42",
    deliveredAt: "20:02",
    estimatedTime: 26,
    distance: 1.5,
    notes: "",
    paymentMethod: "Online",
    priority: "Normal",
  },
  {
    id: 9,
    orderNumber: "ORD-7849",
    customerName: "Mia Thompson",
    customerPhone: "+1 (212) 555-0999",
    customerAddress: "22 Cortlandt St, Downtown",
    deliveryLat: 40.7099,
    deliveryLng: -74.0107,
    items: ["Poke Bowl", "Seaweed Salad"],
    total: 26.5,
    status: "Delivered",
    riderId: 1,
    createdAt: "19:20",
    acceptedAt: "19:22",
    pickedUpAt: "19:34",
    deliveredAt: "19:55",
    estimatedTime: 24,
    distance: 1.3,
    notes: "",
    paymentMethod: "Card",
    priority: "Normal",
  },
  {
    id: 10,
    orderNumber: "ORD-7850",
    customerName: "Lucas Silva",
    customerPhone: "+1 (212) 555-1010",
    customerAddress: "10 Gold St, Financial District",
    deliveryLat: 40.7068,
    deliveryLng: -74.0053,
    items: ["Pepperoni Pizza", "Wings", "Sprite"],
    total: 41.25,
    status: "Cancelled",
    riderId: null,
    createdAt: "19:45",
    acceptedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 30,
    distance: 1.1,
    notes: "Customer cancelled",
    paymentMethod: "Cash",
    priority: "Normal",
  },
]

export function haversine(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371
  const dLat = ((bLat - aLat) * Math.PI) / 180
  const dLng = ((bLng - aLng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
}

export function bearing(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLng = ((bLng - aLng) * Math.PI) / 180
  const y = Math.sin(dLng) * Math.cos((bLat * Math.PI) / 180)
  const x =
    Math.cos((aLat * Math.PI) / 180) * Math.sin((bLat * Math.PI) / 180) -
    Math.sin((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.cos(dLng)
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360
}

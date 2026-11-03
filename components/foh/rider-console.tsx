'use client';

import {
  useState,
  useEffect,
  useRef,
  useMemo,
  type ReactNode,
} from 'react';
import type { Map as LeafletMap, Marker as LeafletMarker, Polyline, Circle } from 'leaflet';
import {
  UtensilsCrossed,
  MapPin,
  Navigation,
  Bike,
  Car,
  Truck,
  Clock,
  Phone,
  Mail,
  User,
  Check,
  X,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Bell,
  Package,
  CreditCard,
  Banknote,
  Send,
  Route,
  Crosshair,
  Eye,
  Copy,
  Star,
  Timer,
  TrendingUp,
  Activity,
  LayoutDashboard,
  Settings,
  Menu,
  Pencil,
  Users,
  ClipboardList,
  Grid3x3,
  Boxes,
  BarChart3,
  Minus,
} from 'lucide-react';

/* ============================== Types =============================== */

interface Rider {
  id: number;
  name: string;
  email: string;
  phone: string;
  role: 'Delivery';
  status: 'Active' | 'Inactive' | 'On Leave';
  avatar: string;
  clockedIn: boolean;
  hourlyRate: number;
  vehicleType: 'Bicycle' | 'Motorcycle' | 'Car';
  licensePlate: string | null;
  currentOrderId: number | null;
  lat: number | null;
  lng: number | null;
  lastLocationUpdate: string | null;
  rating: number;
  totalDeliveries: number;
  pin: string;
  speed?: number;
  heading?: number;
}

type OrderStatus =
  | 'Pending'
  | 'Preparing'
  | 'Ready'
  | 'Assigned'
  | 'Picked Up'
  | 'In Transit'
  | 'Delivered'
  | 'Cancelled';

interface DeliveryOrder {
  id: number;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  deliveryLat: number;
  deliveryLng: number;
  items: string[];
  total: number;
  status: OrderStatus;
  riderId: number | null;
  createdAt: string;
  acceptedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  estimatedTime: number;
  distance: number;
  notes: string;
  paymentMethod: 'Cash' | 'Card' | 'Online';
  priority?: boolean;
}

interface RestaurantLocation {
  lat: number;
  lng: number;
  name: string;
  address: string;
}

interface Toast {
  id: number;
  message: string;
}

/* ============================== Data =============================== */

const RESTAURANT: RestaurantLocation = {
  lat: 40.7128,
  lng: -74.006,
  name: 'BistroOS Main Kitchen',
  address: '100 Wall St, New York, NY 10005',
};

const INITIAL_RIDERS: Rider[] = [
  {
    id: 1,
    name: 'Michael Brown',
    email: 'michael.brown@bistroos.com',
    phone: '+1 (555) 0201',
    role: 'Delivery',
    status: 'Active',
    avatar: 'MB',
    clockedIn: true,
    hourlyRate: 16.5,
    vehicleType: 'Motorcycle',
    licensePlate: 'NY-4821',
    currentOrderId: 3,
    lat: 40.72,
    lng: -74.01,
    lastLocationUpdate: '2026-08-09 20:31',
    rating: 4.8,
    totalDeliveries: 342,
    pin: '1011',
    speed: 18,
    heading: 45,
  },
  {
    id: 2,
    name: 'Carlos Mendez',
    email: 'carlos.mendez@bistroos.com',
    phone: '+1 (555) 0202',
    role: 'Delivery',
    status: 'Active',
    avatar: 'CM',
    clockedIn: true,
    hourlyRate: 16.5,
    vehicleType: 'Bicycle',
    licensePlate: null,
    currentOrderId: 2,
    lat: 40.73,
    lng: -74.002,
    lastLocationUpdate: '2026-08-09 20:32',
    rating: 4.9,
    totalDeliveries: 518,
    pin: '1014',
    speed: 14,
    heading: 90,
  },
  {
    id: 3,
    name: 'Lisa Wong',
    email: 'lisa.wong@bistroos.com',
    phone: '+1 (555) 0203',
    role: 'Delivery',
    status: 'Active',
    avatar: 'LW',
    clockedIn: false,
    hourlyRate: 16.0,
    vehicleType: 'Car',
    licensePlate: 'NY-9903',
    currentOrderId: null,
    lat: null,
    lng: null,
    lastLocationUpdate: null,
    rating: 4.6,
    totalDeliveries: 128,
    pin: '1015',
  },
  {
    id: 4,
    name: 'David Kim',
    email: 'david.kim@bistroos.com',
    phone: '+1 (555) 0204',
    role: 'Delivery',
    status: 'Active',
    avatar: 'DK',
    clockedIn: true,
    hourlyRate: 15.5,
    vehicleType: 'Motorcycle',
    licensePlate: 'NY-1122',
    currentOrderId: 7,
    lat: 40.715,
    lng: -74.008,
    lastLocationUpdate: '2026-08-09 20:33',
    rating: 4.7,
    totalDeliveries: 256,
    pin: '1016',
    speed: 22,
    heading: 135,
  },
  {
    id: 5,
    name: 'Emma Johnson',
    email: 'emma.johnson@bistroos.com',
    phone: '+1 (555) 0205',
    role: 'Delivery',
    status: 'Inactive',
    avatar: 'EJ',
    clockedIn: false,
    hourlyRate: 15.0,
    vehicleType: 'Bicycle',
    licensePlate: null,
    currentOrderId: null,
    lat: null,
    lng: null,
    lastLocationUpdate: null,
    rating: 4.5,
    totalDeliveries: 89,
    pin: '1017',
  },
];

const INITIAL_ORDERS: DeliveryOrder[] = [
  {
    id: 1,
    orderNumber: 'ORD-7841',
    customerName: 'John Doe',
    customerPhone: '+1 (555) 0101',
    customerAddress: '789 Broadway, New York, NY 10003',
    deliveryLat: 40.719,
    deliveryLng: -74.003,
    items: ['Margherita Pizza', 'Coca-Cola 500ml', 'Garlic Knots'],
    total: 28.5,
    status: 'Delivered',
    riderId: 2,
    createdAt: '2026-08-09 18:30',
    acceptedAt: '18:35',
    pickedUpAt: '18:45',
    deliveredAt: '18:55',
    estimatedTime: 25,
    distance: 2.1,
    notes: '',
    paymentMethod: 'Online',
  },
  {
    id: 2,
    orderNumber: 'ORD-7842',
    customerName: 'Jane Smith',
    customerPhone: '+1 (555) 0102',
    customerAddress: '321 5th Ave, New York, NY 10016',
    deliveryLat: 40.748,
    deliveryLng: -73.985,
    items: ['Pasta Carbonara', 'Garlic Bread', 'Tiramisu', 'Sparkling Water'],
    total: 42.0,
    status: 'In Transit',
    riderId: 2,
    createdAt: '2026-08-09 19:15',
    acceptedAt: '19:20',
    pickedUpAt: '19:35',
    deliveredAt: null,
    estimatedTime: 35,
    distance: 3.4,
    notes: 'Ring doorbell twice',
    paymentMethod: 'Card',
  },
  {
    id: 3,
    orderNumber: 'ORD-7843',
    customerName: 'Mike Johnson',
    customerPhone: '+1 (555) 0103',
    customerAddress: '555 Park Ave, New York, NY 10022',
    deliveryLat: 40.765,
    deliveryLng: -73.975,
    items: ['Double Cheeseburger', 'Truffle Fries', 'Chocolate Milkshake'],
    total: 31.75,
    status: 'Assigned',
    riderId: 1,
    createdAt: '2026-08-09 19:45',
    acceptedAt: '19:50',
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 40,
    distance: 4.2,
    notes: 'Leave at concierge',
    paymentMethod: 'Cash',
  },
  {
    id: 4,
    orderNumber: 'ORD-7844',
    customerName: 'Sarah Lee',
    customerPhone: '+1 (555) 0104',
    customerAddress: '888 Lexington Ave, New York, NY 10021',
    deliveryLat: 40.758,
    deliveryLng: -73.97,
    items: ['Caesar Salad', 'Tomato Basil Soup', 'Iced Tea'],
    total: 22.0,
    status: 'Ready',
    riderId: null,
    createdAt: '2026-08-09 20:00',
    acceptedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 30,
    distance: 3.0,
    notes: 'Leave at door, do not knock',
    paymentMethod: 'Online',
  },
  {
    id: 5,
    orderNumber: 'ORD-7845',
    customerName: 'Tom Brown',
    customerPhone: '+1 (555) 0105',
    customerAddress: '111 Madison Ave, New York, NY 10010',
    deliveryLat: 40.745,
    deliveryLng: -73.985,
    items: ['Ribeye Steak', 'Red Wine', 'Cheesecake', 'Mashed Potatoes'],
    total: 89.0,
    status: 'Preparing',
    riderId: null,
    createdAt: '2026-08-09 20:15',
    acceptedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 45,
    distance: 2.8,
    notes: 'Call on arrival',
    paymentMethod: 'Card',
  },
  {
    id: 6,
    orderNumber: 'ORD-7846',
    customerName: 'Anna White',
    customerPhone: '+1 (555) 0106',
    customerAddress: '222 Canal St, New York, NY 10013',
    deliveryLat: 40.718,
    deliveryLng: -74.002,
    items: ['Salmon Roll (8pc)', 'Miso Soup', 'Edamame', 'Green Tea'],
    total: 35.5,
    status: 'Pending',
    riderId: null,
    createdAt: '2026-08-09 20:30',
    acceptedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 20,
    distance: 1.5,
    notes: '',
    paymentMethod: 'Cash',
  },
  {
    id: 7,
    orderNumber: 'ORD-7847',
    customerName: 'Robert Chen',
    customerPhone: '+1 (555) 0107',
    customerAddress: '456 West Broadway, New York, NY 10012',
    deliveryLat: 40.723,
    deliveryLng: -74.005,
    items: ['Chicken Tikka Masala', 'Garlic Naan', 'Basmati Rice', 'Mango Lassi'],
    total: 38.0,
    status: 'Picked Up',
    riderId: 4,
    createdAt: '2026-08-09 20:10',
    acceptedAt: '20:15',
    pickedUpAt: '20:25',
    deliveredAt: null,
    estimatedTime: 25,
    distance: 2.3,
    notes: 'Apartment 4B',
    paymentMethod: 'Online',
  },
  {
    id: 8,
    orderNumber: 'ORD-7848',
    customerName: 'Maria Garcia',
    customerPhone: '+1 (555) 0108',
    customerAddress: '77 Bleecker St, New York, NY 10012',
    deliveryLat: 40.728,
    deliveryLng: -74.001,
    items: ['Vegan Buddha Bowl', 'Fresh Juice', 'Chia Pudding'],
    total: 26.0,
    status: 'Cancelled',
    riderId: null,
    createdAt: '2026-08-09 19:00',
    acceptedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    estimatedTime: 0,
    distance: 1.8,
    notes: 'Customer cancelled',
    paymentMethod: 'Card',
  },
];

const ORDER_STATUSES: OrderStatus[] = [
  'Pending',
  'Preparing',
  'Ready',
  'Assigned',
  'Picked Up',
  'In Transit',
  'Delivered',
  'Cancelled',
];

const TIMELINE_STEPS: { label: string; statuses: OrderStatus[] }[] = [
  { label: 'Order Placed', statuses: ['Pending', 'Preparing', 'Ready', 'Assigned', 'Picked Up', 'In Transit', 'Delivered'] },
  { label: 'Preparing', statuses: ['Preparing', 'Ready', 'Assigned', 'Picked Up', 'In Transit', 'Delivered'] },
  { label: 'Ready for Pickup', statuses: ['Ready', 'Assigned', 'Picked Up', 'In Transit', 'Delivered'] },
  { label: 'Picked Up', statuses: ['Picked Up', 'In Transit', 'Delivered'] },
  { label: 'In Transit', statuses: ['In Transit', 'Delivered'] },
  { label: 'Delivered', statuses: ['Delivered'] },
];

/* ============================== Helpers =============================== */

function money(n: number) {
  return '$' + n.toFixed(2);
}

const STATUS_BADGE: Record<OrderStatus, string> = {
  Pending: 'bg-gray-100 text-gray-600',
  Preparing: 'bg-amber-100 text-amber-700',
  Ready: 'bg-blue-100 text-blue-700',
  Assigned: 'bg-violet-100 text-violet-700',
  'Picked Up': 'bg-indigo-100 text-indigo-700',
  'In Transit': 'bg-teal-100 text-teal-700',
  Delivered: 'bg-emerald-100 text-emerald-700',
  Cancelled: 'bg-red-100 text-red-700',
};

function VehicleIcon({ type, className }: { type: Rider['vehicleType']; className?: string }) {
  if (type === 'Bicycle') return <Bike className={className} />;
  if (type === 'Car') return <Car className={className} />;
  return <Truck className={className} />;
}

function PaymentIcon({ method, className }: { method: DeliveryOrder['paymentMethod']; className?: string }) {
  if (method === 'Cash') return <Banknote className={className} />;
  return <CreditCard className={className} />;
}

/* ============================== Primitives =============================== */

function Avatar({ initials, size = 36 }: { initials: string; size?: number }) {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full bg-gray-100 font-bold text-gray-700"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
    >
      {initials}
    </div>
  );
}

function StatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[status]}`}>
      {status}
    </span>
  );
}

function RatingStars({ rating, size = 12 }: { rating: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`Rating ${rating} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          style={{ width: size, height: size }}
          className={i <= Math.round(rating) ? 'fill-yellow-400 text-yellow-400' : 'fill-gray-200 text-gray-200'}
        />
      ))}
    </span>
  );
}

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success' | 'warning';
function Button({
  children,
  variant = 'secondary',
  size = 'md',
  className = '',
  ...props
}: {
  children: ReactNode;
  variant?: BtnVariant;
  size?: 'sm' | 'md';
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const variants: Record<BtnVariant, string> = {
    primary: 'bg-gray-900 text-white hover:bg-gray-800',
    secondary: 'bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200',
    ghost: 'bg-transparent text-gray-500 hover:bg-gray-100 hover:text-gray-900',
    danger: 'bg-transparent text-red-600 hover:bg-red-50',
    success: 'bg-emerald-500 text-white hover:bg-emerald-600',
    warning: 'bg-transparent text-amber-600 hover:bg-amber-50 border border-amber-200',
  };
  const sizes = { sm: 'px-3 py-1.5 text-xs', md: 'px-4 py-2 text-sm' };
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 rounded-xl font-bold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${sizes[size]} ${className}`}
    >
      {children}
    </button>
  );
}

function FilterPill({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 rounded-full px-4 py-1.5 text-xs transition-all duration-200 ${
        active ? 'bg-gray-900 font-bold text-white' : 'bg-gray-100 font-medium text-gray-500 hover:bg-gray-200'
      }`}
    >
      {label}
      {typeof count === 'number' && <span className={active ? 'ml-1 text-gray-300' : 'ml-1 text-gray-400'}>• {count}</span>}
    </button>
  );
}

/* ============================== Order Card =============================== */

function OrderCard({
  order,
  rider,
  riders,
  onOpen,
  onAdvance,
  onAssign,
  onReassign,
}: {
  order: DeliveryOrder;
  rider: Rider | undefined;
  riders: Rider[];
  onOpen: () => void;
  onAdvance: () => void;
  onAssign: (riderId: number) => void;
  onReassign: (riderId: number) => void;
}) {
  const [assignOpen, setAssignOpen] = useState(false);
  const availableRiders = riders.filter((r) => r.status === 'Active' && r.clockedIn && r.currentOrderId === null);

  const primaryAction = (): { label: string; variant: BtnVariant } | null => {
    switch (order.status) {
      case 'Pending':
        return { label: 'Start Preparing', variant: 'primary' };
      case 'Preparing':
        return { label: 'Mark Ready', variant: 'primary' };
      case 'Ready':
        return rider ? { label: 'Notify Rider', variant: 'primary' } : null;
      case 'Assigned':
        return { label: 'Mark Picked Up', variant: 'primary' };
      case 'Picked Up':
        return { label: 'Start Delivery', variant: 'primary' };
      case 'In Transit':
        return { label: 'Mark Delivered', variant: 'success' };
      case 'Delivered':
        return { label: 'View Receipt', variant: 'secondary' };
      default:
        return null;
    }
  };
  const action = primaryAction();

  return (
    <div
      onClick={onOpen}
      className={`cursor-pointer rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition-all duration-200 hover:border-gray-300 hover:shadow-md ${
        order.status === 'Cancelled' ? 'opacity-60' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-gray-900">{order.orderNumber}</span>
          {order.priority && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">HIGH</span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={order.status} />
          <span className="text-sm font-bold text-gray-900">{money(order.total)}</span>
        </div>
      </div>

      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-[13px] font-semibold text-gray-900">{order.customerName}</span>
        <span className="text-xs text-gray-400">{order.customerPhone}</span>
      </div>

      <div className="mt-1.5 flex items-center gap-1.5 text-[13px] text-gray-600">
        <MapPin className="h-3.5 w-3.5 shrink-0 text-gray-400" />
        <span className="truncate">{order.customerAddress}</span>
      </div>

      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-gray-400">
        <UtensilsCrossed className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{order.items.join(', ')}</span>
      </div>

      <div className="mt-1.5 flex items-center gap-2 text-xs text-gray-400">
        <Clock className="h-3.5 w-3.5" />
        <span>{order.estimatedTime} min</span>
        <span>•</span>
        <span>{order.distance} km</span>
        <span>•</span>
        <PaymentIcon method={order.paymentMethod} className="h-3.5 w-3.5" />
        <span>{order.paymentMethod}</span>
      </div>

      {/* Rider row */}
      <div className="mt-3 border-t border-gray-100 pt-3" onClick={(e) => e.stopPropagation()}>
        {rider ? (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Avatar initials={rider.avatar} size={28} />
              <span className="text-[13px] font-semibold text-gray-900">{rider.name}</span>
              <VehicleIcon type={rider.vehicleType} className="h-3.5 w-3.5 text-gray-400" />
            </div>
            {order.status !== 'Delivered' && order.status !== 'Cancelled' && (
              <div className="relative">
                <Button size="sm" variant="secondary" onClick={() => setAssignOpen((v) => !v)}>
                  Reassign <ChevronDown className="h-3 w-3" />
                </Button>
                {assignOpen && (
                  <div className="absolute right-0 z-20 mt-1 w-52 rounded-xl border border-gray-200 bg-white p-1 shadow-md">
                    {availableRiders.length === 0 && (
                      <div className="px-3 py-2 text-xs text-gray-400">No available riders</div>
                    )}
                    {availableRiders.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => {
                          onReassign(r.id);
                          setAssignOpen(false);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-gray-100"
                      >
                        <Avatar initials={r.avatar} size={24} />
                        <span className="text-xs font-semibold text-gray-900">{r.name}</span>
                        <VehicleIcon type={r.vehicleType} className="ml-auto h-3.5 w-3.5 text-gray-400" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : order.status !== 'Cancelled' && order.status !== 'Delivered' ? (
          <div className="relative">
            <Button size="sm" variant="secondary" onClick={() => setAssignOpen((v) => !v)}>
              <User className="h-3.5 w-3.5" /> Assign Rider <ChevronDown className="h-3 w-3" />
            </Button>
            {assignOpen && (
              <div className="absolute left-0 z-20 mt-1 w-52 rounded-xl border border-gray-200 bg-white p-1 shadow-md">
                {availableRiders.length === 0 && <div className="px-3 py-2 text-xs text-gray-400">No available riders</div>}
                {availableRiders.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => {
                      onAssign(r.id);
                      setAssignOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-gray-100"
                  >
                    <Avatar initials={r.avatar} size={24} />
                    <span className="text-xs font-semibold text-gray-900">{r.name}</span>
                    <VehicleIcon type={r.vehicleType} className="ml-auto h-3.5 w-3.5 text-gray-400" />
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Actions */}
      <div className="mt-3 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        {order.status === 'Cancelled' ? (
          <Button size="sm" variant="ghost" onClick={onAdvance}>
            Restore
          </Button>
        ) : (
          <>
            {action && (
              <Button size="sm" variant={action.variant} onClick={onAdvance} className="flex-1 sm:flex-none">
                {action.label}
              </Button>
            )}
            {order.status === 'In Transit' && (
              <Button size="sm" variant="warning" onClick={onOpen}>
                Report Issue
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ============================== Rider Card =============================== */

function RiderCard({
  rider,
  order,
  offline,
  onOpen,
  onViewMap,
  onClockToggle,
}: {
  rider: Rider;
  order: DeliveryOrder | undefined;
  offline?: boolean;
  onOpen: () => void;
  onViewMap: () => void;
  onClockToggle: () => void;
}) {
  return (
    <div
      onClick={onOpen}
      className={`mb-3 cursor-pointer rounded-2xl border border-gray-200 bg-white p-4 transition-all duration-200 hover:border-gray-300 hover:shadow-sm ${
        offline ? 'opacity-60' : ''
      }`}
    >
      <div className="flex items-center gap-3">
        <Avatar initials={rider.avatar} size={36} />
        <span className="text-sm font-bold text-gray-900">{rider.name}</span>
        {!offline && (
          <span className="relative ml-auto flex h-2 w-2">
            {rider.clockedIn && rider.currentOrderId !== null && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            )}
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
        )}
      </div>

      <div className="mt-2 flex items-center gap-1.5 text-xs text-gray-500">
        <VehicleIcon type={rider.vehicleType} className="h-3.5 w-3.5" />
        <span>{rider.vehicleType}</span>
        {rider.licensePlate && <span className="font-mono text-gray-400">{rider.licensePlate}</span>}
      </div>

      <div className="mt-1 text-xs">
        {rider.currentOrderId ? (
          <span className="font-semibold text-teal-600">On Order {order?.orderNumber ?? `#${rider.currentOrderId}`}</span>
        ) : (
          <span className="font-bold text-emerald-600">Available</span>
        )}
      </div>

      <div className="mt-1 text-xs text-gray-400">
        {rider.lastLocationUpdate ? `Updated ${rider.lastLocationUpdate.split(' ')[1] ?? ''}` : 'Location unknown'}
      </div>

      <div className="mt-1.5 flex items-center gap-2">
        <RatingStars rating={rider.rating} />
        <span className="text-xs text-gray-400">{rider.totalDeliveries} deliveries</span>
      </div>

      <div className="mt-3 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <Button size="sm" variant="secondary" onClick={onViewMap}>
          <Eye className="h-3.5 w-3.5" /> View on Map
        </Button>
        {rider.clockedIn && (
          <Button size="sm" variant="ghost" onClick={onClockToggle}>
            Clock Out
          </Button>
        )}
      </div>
    </div>
  );
}

/* ============================== Live Map =============================== */

function LiveMap({
  riders,
  orders,
  filters,
  onOrderClick,
  onRiderClick,
  focus,
}: {
  riders: Rider[];
  orders: DeliveryOrder[];
  filters: { riders: boolean; orders: boolean; routes: boolean; heatmap: boolean };
  onOrderClick: (id: number) => void;
  onRiderClick: (id: number) => void;
  focus: { type: 'rider' | 'order'; id: number } | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layerRef = useRef<{ markers: (LeafletMarker | Circle)[]; lines: Polyline[] }>({ markers: [], lines: [] });
  const LRef = useRef<typeof import('leaflet') | null>(null);

  // init map
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import('leaflet')).default ?? (await import('leaflet'));
      await import('leaflet/dist/leaflet.css');
      if (cancelled || !containerRef.current || mapRef.current) return;
      LRef.current = L;
      const map = L.map(containerRef.current, { zoomControl: false, attributionControl: false }).setView(
        [RESTAURANT.lat, RESTAURANT.lng],
        14,
      );
      L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
        maxZoom: 19,
      }).addTo(map);
      mapRef.current = map;
      // trigger a render once ready
      setTimeout(() => map.invalidateSize(), 50);
    })();
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  // draw markers whenever data/filters change
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!L || !map) return;

    layerRef.current.markers.forEach((m) => m.remove());
    layerRef.current.lines.forEach((l) => l.remove());
    layerRef.current = { markers: [], lines: [] };

    // delivery zone (3km)
    const zone = L.circle([RESTAURANT.lat, RESTAURANT.lng], {
      radius: 3000,
      color: '#a5f3fc',
      weight: 1,
      dashArray: '4',
      fillColor: '#ecfeff',
      fillOpacity: 0.4,
    }).addTo(map);
    layerRef.current.markers.push(zone);

    // restaurant marker
    const restIcon = L.divIcon({
      className: '',
      html: `<div style="position:relative;width:44px;height:44px;">
        <span style="position:absolute;inset:0;border:2px solid #9ca3af;border-radius:9999px;animation:rc-pulse 2s ease-out infinite;"></span>
        <span style="position:absolute;inset:0;border:2px solid #9ca3af;border-radius:9999px;animation:rc-pulse 2s ease-out 1s infinite;"></span>
        <div style="position:relative;display:flex;align-items:center;justify-content:center;width:44px;height:44px;background:#111827;border-radius:9999px;box-shadow:0 10px 15px rgba(0,0,0,0.2);color:white;">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/><path d="m19 5-7 7"/></svg>
        </div>
      </div>`,
      iconSize: [44, 44],
      iconAnchor: [22, 22],
    });
    const rest = L.marker([RESTAURANT.lat, RESTAURANT.lng], { icon: restIcon })
      .addTo(map)
      .bindPopup(
        `<div style="font-family:Inter,sans-serif"><strong>${RESTAURANT.name}</strong><br/>${RESTAURANT.address}<br/>📞 (555) 0199<br/><span style="color:#6b7280">Base Operations Center</span></div>`,
      );
    layerRef.current.markers.push(rest);

    // order destination markers
    if (filters.orders) {
      orders.forEach((o) => {
        if (o.status === 'Cancelled') return;
        let html = '';
        if (o.status === 'Delivered') {
          html = `<div style="display:flex;align-items:center;justify-content:center;width:20px;height:20px;background:#d1fae5;border:2px solid #a7f3d0;border-radius:9999px;color:#059669;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg></div>`;
        } else if (o.status === 'In Transit') {
          html = `<div style="position:relative;width:18px;height:18px;"><span style="position:absolute;inset:0;border:2px solid #14b8a6;border-radius:9999px;animation:rc-pulse 1.2s ease-out infinite;"></span><div style="width:18px;height:18px;background:#14b8a6;border:2px solid white;border-radius:9999px;box-shadow:0 1px 3px rgba(0,0,0,0.2)"></div></div>`;
        } else if (o.status === 'Assigned' || o.status === 'Picked Up') {
          html = `<div style="position:relative;width:14px;height:14px;"><span style="position:absolute;inset:0;border:2px solid #f59e0b;border-radius:9999px;animation:rc-pulse 2s ease-out infinite;"></span><div style="width:14px;height:14px;background:#f59e0b;border:2px solid white;border-radius:9999px"></div></div>`;
        } else {
          html = `<div style="width:14px;height:14px;background:#9ca3af;border:2px solid white;border-radius:9999px;box-shadow:0 1px 2px rgba(0,0,0,0.15)"></div>`;
        }
        const icon = L.divIcon({ className: '', html, iconSize: [20, 20], iconAnchor: [10, 10] });
        const m = L.marker([o.deliveryLat, o.deliveryLng], { icon })
          .addTo(map)
          .bindPopup(
            `<div style="font-family:Inter,sans-serif;min-width:160px"><strong>${o.orderNumber}</strong><br/>${o.customerName}<br/><span style="color:#6b7280">${o.customerAddress}</span><br/><strong>${money(
              o.total,
            )}</strong> · ${o.status}<br/><button id="rc-order-${o.id}" style="margin-top:6px;background:#111827;color:white;border:none;border-radius:8px;padding:4px 10px;font-size:12px;cursor:pointer">📋 View Order</button></div>`,
          );
        m.on('popupopen', () => {
          const btn = document.getElementById(`rc-order-${o.id}`);
          btn?.addEventListener('click', () => onOrderClick(o.id));
        });
        layerRef.current.markers.push(m);

        if (filters.heatmap) {
          const heat = L.circle([o.deliveryLat, o.deliveryLng], {
            radius: 400,
            stroke: false,
            fillColor: '#f97316',
            fillOpacity: 0.15,
          }).addTo(map);
          layerRef.current.markers.push(heat);
        }
      });
    }

    // rider markers
    if (filters.riders) {
      riders.forEach((r) => {
        if (r.lat == null || r.lng == null) return;
        const color = r.currentOrderId ? '#06b6d4' : '#9ca3af';
        const html = `<div style="display:flex;flex-direction:column;align-items:center;">
            <div style="transform:rotate(${r.heading ?? 0}deg);width:0;height:0;border-left:9px solid transparent;border-right:9px solid transparent;border-bottom:22px solid ${color};filter:drop-shadow(0 1px 2px rgba(0,0,0,0.3));"></div>
            <div style="margin-top:2px;background:white;border:1px solid #e5e7eb;border-radius:9999px;color:#4b5563;font-size:10px;padding:0 6px;white-space:nowrap;">${
              r.speed ?? 0
            } km/h</div>
          </div>`;
        const icon = L.divIcon({ className: '', html, iconSize: [40, 44], iconAnchor: [20, 22] });
        const m = L.marker([r.lat, r.lng], { icon })
          .addTo(map)
          .bindPopup(
            `<div style="font-family:Inter,sans-serif;min-width:170px"><strong>${r.name}</strong><br/><span style="color:#6b7280">${
              r.vehicleType
            }${r.licensePlate ? ' · ' + r.licensePlate : ''}</span><br/>${
              r.currentOrderId ? 'On Order #' + r.currentOrderId : 'Available'
            }<br/><div style="margin-top:6px;display:flex;gap:6px"><button style="background:#111827;color:white;border:none;border-radius:8px;padding:4px 10px;font-size:12px;cursor:pointer">📞 Call</button><button style="background:#111827;color:white;border:none;border-radius:8px;padding:4px 10px;font-size:12px;cursor:pointer">💬 Message</button></div></div>`,
          );
        m.on('click', () => onRiderClick(r.id));
        layerRef.current.markers.push(m);
      });
    }

    // route polylines
    if (filters.routes) {
      orders.forEach((o) => {
        if (o.status === 'In Transit' && o.riderId) {
          const r = riders.find((x) => x.id === o.riderId);
          if (r && r.lat != null && r.lng != null) {
            const line = L.polyline(
              [
                [r.lat, r.lng],
                [o.deliveryLat, o.deliveryLng],
              ],
              { color: '#2dd4bf', weight: 2, opacity: 0.6, dashArray: '6 8', className: 'rc-dash' },
            ).addTo(map);
            layerRef.current.lines.push(line);
          }
        }
      });
    }
  }, [riders, orders, filters, onOrderClick, onRiderClick]);

  // focus handling
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    if (focus.type === 'rider') {
      const r = riders.find((x) => x.id === focus.id);
      if (r && r.lat != null && r.lng != null) map.setView([r.lat, r.lng], 16, { animate: true });
    } else {
      const o = orders.find((x) => x.id === focus.id);
      if (o) map.setView([o.deliveryLat, o.deliveryLng], 16, { animate: true });
    }
  }, [focus, riders, orders]);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl border border-gray-200 bg-gray-50">
      <div ref={containerRef} className="h-full w-full" />

      {/* zoom controls */}
      <div className="absolute right-3 top-3 z-[500] flex flex-col gap-2">
        <button
          onClick={() => mapRef.current?.zoomIn()}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 shadow-sm hover:bg-gray-50"
          aria-label="Zoom in"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          onClick={() => mapRef.current?.zoomOut()}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 shadow-sm hover:bg-gray-50"
          aria-label="Zoom out"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          onClick={() => mapRef.current?.setView([RESTAURANT.lat, RESTAURANT.lng], 14, { animate: true })}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 shadow-sm hover:bg-gray-50"
          aria-label="Recenter"
        >
          <Crosshair className="h-4 w-4" />
        </button>
      </div>

      {/* legend */}
      <div className="absolute bottom-3 left-3 z-[500] rounded-xl border border-gray-200 bg-white p-3 text-xs shadow-sm">
        <div className="mb-1 flex items-center gap-2 text-gray-600">
          <span className="inline-block h-3 w-3 rounded-full bg-gray-900" /> Restaurant
        </div>
        <div className="mb-1 flex items-center gap-2 text-gray-600">
          <span className="inline-block h-0 w-0 border-x-4 border-b-8 border-x-transparent border-b-cyan-500" /> Active Rider
        </div>
        <div className="mb-1 flex items-center gap-2 text-gray-600">
          <span className="inline-block h-0 w-0 border-x-4 border-b-8 border-x-transparent border-b-gray-400" /> Available Rider
        </div>
        <div className="mb-1 flex items-center gap-2 text-gray-600">
          <span className="inline-block h-3 w-3 rounded-full bg-gray-400" /> Pending Order
        </div>
        <div className="mb-1 flex items-center gap-2 text-gray-600">
          <span className="inline-block h-3 w-3 rounded-full bg-teal-500" /> Active Delivery
        </div>
        <div className="flex items-center gap-2 text-gray-600">
          <span className="inline-block h-3 w-3 rounded-full bg-emerald-200" /> Delivered
        </div>
      </div>
    </div>
  );
}

/* ============================== Drawer shell =============================== */

function Drawer({ open, width, onClose, children }: { open: boolean; width: number; onClose: () => void; children: ReactNode }) {
  return (
    <>
      <div
        className={`fixed inset-0 z-[900] bg-gray-900/20 transition-opacity duration-200 ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        onClick={onClose}
      />
      <div
        className={`fixed right-0 top-0 z-[1000] flex h-full max-w-[92vw] flex-col bg-white shadow-2xl transition-transform duration-300 ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
        style={{ width }}
      >
        {children}
      </div>
    </>
  );
}

/* ============================== Main Component =============================== */

const NAV = [
  { icon: LayoutDashboard, label: 'Dashboard' },
  { icon: ClipboardList, label: 'Orders' },
  { icon: Grid3x3, label: 'Tables' },
  { icon: UtensilsCrossed, label: 'Menu' },
  { icon: Users, label: 'Staff' },
  { icon: Boxes, label: 'Inventory' },
  { icon: BarChart3, label: 'Reports' },
  { icon: Settings, label: 'Settings' },
];

export default function RiderConsole() {
  const [riders, setRiders] = useState<Rider[]>(INITIAL_RIDERS);
  const [orders, setOrders] = useState<DeliveryOrder[]>(INITIAL_ORDERS);

  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | OrderStatus>('All');
  const [riderFilter, setRiderFilter] = useState<'All Riders' | 'Active Riders' | 'Offline Riders'>('All Riders');
  const [mapView, setMapView] = useState(false);
  const [offlineOpen, setOfflineOpen] = useState(false);

  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [selectedRiderId, setSelectedRiderId] = useState<number | null>(null);
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [mapFilters, setMapFilters] = useState({ riders: true, orders: true, routes: true, heatmap: false });
  const [mapFocus, setMapFocus] = useState<{ type: 'rider' | 'order'; id: number } | null>(null);
  const nextId = useRef(9);

  const pushToast = (message: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  };

  /* --------- simulation --------- */
  // keep latest orders in a ref so the interval can read them without re-subscribing
  const ordersRef = useRef(orders);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  useEffect(() => {
    const interval = setInterval(() => {
      const currentOrders = ordersRef.current;
      const delivered: { orderId: number; orderNumber: string; riderId: number; riderName: string }[] = [];

      setRiders((prev) =>
        prev.map((r) => {
          if (r.lat == null || r.lng == null) return r;
          const activeOrder = currentOrders.find(
            (o) => o.riderId === r.id && (o.status === 'In Transit' || o.status === 'Picked Up'),
          );
          if (activeOrder) {
            const dLat = activeOrder.deliveryLat - r.lat;
            const dLng = activeOrder.deliveryLng - r.lng;
            const dist = Math.sqrt(dLat * dLat + dLng * dLng);
            if (dist < 0.001 && activeOrder.status === 'In Transit') {
              delivered.push({ orderId: activeOrder.id, orderNumber: activeOrder.orderNumber, riderId: r.id, riderName: r.name });
              return { ...r, currentOrderId: null, speed: 0, totalDeliveries: r.totalDeliveries + 1 };
            }
            const step = 0.0003 + Math.random() * 0.0005;
            const heading = (Math.atan2(dLng, dLat) * 180) / Math.PI;
            return {
              ...r,
              lat: r.lat + (dLat / (dist || 1)) * step,
              lng: r.lng + (dLng / (dist || 1)) * step,
              speed: Math.round(10 + Math.random() * 15),
              heading,
              lastLocationUpdate: new Date().toISOString().slice(0, 16).replace('T', ' '),
            };
          }
          // idle drift for available riders near the restaurant
          return {
            ...r,
            lat: r.lat + (Math.random() - 0.5) * 0.0002,
            lng: r.lng + (Math.random() - 0.5) * 0.0002,
          };
        }),
      );

      if (delivered.length) {
        const now = new Date().toTimeString().slice(0, 5);
        setOrders((prev) =>
          prev.map((o) =>
            delivered.some((d) => d.orderId === o.id) ? { ...o, status: 'Delivered', deliveredAt: now } : o,
          ),
        );
        delivered.forEach((d) => pushToast(`✅ Order ${d.orderNumber} delivered by ${d.riderName}`));
      }
    }, 4000);
    return () => clearInterval(interval);
  }, []);

  /* --------- actions --------- */
  const advanceOrder = (id: number) => {
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== id) return o;
        const now = new Date().toTimeString().slice(0, 5);
        switch (o.status) {
          case 'Pending':
            return { ...o, status: 'Preparing' };
          case 'Preparing':
            return { ...o, status: 'Ready' };
          case 'Ready':
            pushToast(`🔔 Rider notified for ${o.orderNumber}`);
            return o;
          case 'Assigned':
            return { ...o, status: 'Picked Up', pickedUpAt: now };
          case 'Picked Up':
            return { ...o, status: 'In Transit' };
          case 'In Transit':
            handleDeliver(o);
            return { ...o, status: 'Delivered', deliveredAt: now };
          case 'Cancelled':
            return { ...o, status: 'Pending' };
          default:
            return o;
        }
      }),
    );
  };

  const handleDeliver = (o: DeliveryOrder) => {
    if (o.riderId) {
      setRiders((rs) =>
        rs.map((r) => (r.id === o.riderId ? { ...r, currentOrderId: null, totalDeliveries: r.totalDeliveries + 1 } : r)),
      );
      const r = riders.find((x) => x.id === o.riderId);
      pushToast(`✅ Order ${o.orderNumber} delivered by ${r?.name ?? 'rider'}`);
    }
  };

  const assignRider = (orderId: number, riderId: number) => {
    const order = orders.find((o) => o.id === orderId);
    const rider = riders.find((r) => r.id === riderId);
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, riderId, status: o.status === 'Ready' ? 'Assigned' : o.status } : o)),
    );
    setRiders((prev) => prev.map((r) => (r.id === riderId ? { ...r, currentOrderId: orderId } : r)));
    pushToast(`📦 ${order?.orderNumber} assigned to ${rider?.name}`);
  };

  const reassignRider = (orderId: number, newRiderId: number) => {
    const order = orders.find((o) => o.id === orderId);
    const prevRiderId = order?.riderId ?? null;
    const rider = riders.find((r) => r.id === newRiderId);
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, riderId: newRiderId } : o)));
    setRiders((prev) =>
      prev.map((r) => {
        if (r.id === newRiderId) return { ...r, currentOrderId: orderId };
        if (r.id === prevRiderId) return { ...r, currentOrderId: null };
        return r;
      }),
    );
    pushToast(`📦 ${order?.orderNumber} reassigned to ${rider?.name}`);
  };

  const clockToggle = (riderId: number) => {
    setRiders((prev) => prev.map((r) => (r.id === riderId ? { ...r, clockedIn: !r.clockedIn } : r)));
  };

  const cancelOrder = (id: number) => {
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, status: 'Cancelled', riderId: null } : o)));
    setRiders((prev) => prev.map((r) => (r.currentOrderId === id ? { ...r, currentOrderId: null } : r)));
    setSelectedOrderId(null);
  };

  const createOrder = (o: Omit<DeliveryOrder, 'id'>) => {
    const id = nextId.current++;
    setOrders((prev) => [{ ...o, id }, ...prev]);
    setNewOrderOpen(false);
    pushToast(`🆕 Order ${o.orderNumber} created`);
  };

  /* --------- derived --------- */
  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'All' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerAddress.toLowerCase().includes(q)
      );
    });
  }, [orders, statusFilter, search]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { All: orders.length };
    ORDER_STATUSES.forEach((s) => (counts[s] = orders.filter((o) => o.status === s).length));
    return counts;
  }, [orders]);

  const activeRiders = riders.filter((r) => r.status === 'Active' && r.clockedIn);
  const offlineRiders = riders.filter((r) => !(r.status === 'Active' && r.clockedIn));
  const shownActiveRiders =
    riderFilter === 'Offline Riders' ? [] : activeRiders;
  const shownOfflineRiders = riderFilter === 'Active Riders' ? [] : offlineRiders;

  const fleet = {
    total: riders.length,
    active: activeRiders.length,
    avgRating: (riders.reduce((s, r) => s + r.rating, 0) / riders.length).toFixed(1),
    deliveriesToday: 47,
  };

  const selectedOrder = orders.find((o) => o.id === selectedOrderId) ?? null;
  const selectedRider = riders.find((r) => r.id === selectedRiderId) ?? null;

  const openMapOn = (type: 'rider' | 'order', id: number) => {
    setMapView(true);
    setMapFocus({ type, id });
    setSelectedOrderId(null);
    setSelectedRiderId(null);
  };

  return (
    <div className="flex h-full min-h-0 w-full bg-white font-sans text-gray-900">
      <style>{`
        @keyframes rc-pulse { 0% { transform: scale(1); opacity: 0.4; } 100% { transform: scale(1.8); opacity: 0; } }
        @keyframes rc-dashmove { to { stroke-dashoffset: -1000; } }
        .rc-dash { animation: rc-dashmove 30s linear infinite; }
        .leaflet-container { font-family: Inter, sans-serif; background: #f8fafc; }
        .rc-scroll::-webkit-scrollbar { width: 4px; }
        .rc-scroll::-webkit-scrollbar-thumb { background: #e5e7eb; border-radius: 9999px; }
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>

      {/* Sidebar */}
      <aside
        className="hidden shrink-0 flex-col border-r border-gray-200 bg-white transition-all duration-200 md:flex"
        style={{ width: collapsed ? 72 : 240 }}
      >
        <div className="flex h-16 items-center gap-2 border-b border-gray-200 px-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-900 text-white">
            <UtensilsCrossed className="h-5 w-5" />
          </div>
          {!collapsed && <span className="truncate text-lg font-bold text-gray-900">Restaurant POS ERP</span>}
          <button
            onClick={() => setCollapsed((v) => !v)}
            className="ml-auto rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900"
            aria-label="Toggle sidebar"
          >
            <Menu className="h-4 w-4" />
          </button>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          <button className="flex w-full items-center gap-3 rounded-xl bg-gray-900 px-3 py-2.5 font-bold text-white">
            <Navigation className="h-5 w-5 shrink-0" />
            {!collapsed && <span className="text-sm">Rider Dispatch</span>}
          </button>
          {NAV.map((n) => (
            <button
              key={n.label}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-gray-400 transition-colors hover:bg-gray-50 hover:text-gray-900"
            >
              <n.icon className="h-5 w-5 shrink-0" />
              {!collapsed && <span className="text-sm font-medium">{n.label}</span>}
            </button>
          ))}
        </nav>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="sticky top-0 z-[600] flex h-16 shrink-0 items-center gap-3 border-b border-gray-200 bg-white/85 px-4 backdrop-blur">
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold text-gray-900">Rider Dispatch</h1>
            <p className="text-xs text-gray-400">Operations / Delivery</p>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <div className="relative hidden lg:block">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search orders, riders, addresses..."
                className="w-56 rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:border-gray-400"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'All' | OrderStatus)}
              className="hidden rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 outline-none focus:border-gray-400 md:block"
            >
              <option value="All">All Orders</option>
              {ORDER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={riderFilter}
              onChange={(e) => setRiderFilter(e.target.value as typeof riderFilter)}
              className="hidden rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 outline-none focus:border-gray-400 xl:block"
            >
              <option>All Riders</option>
              <option>Active Riders</option>
              <option>Offline Riders</option>
            </select>

            <Button variant={mapView ? 'primary' : 'secondary'} onClick={() => setMapView((v) => !v)}>
              <Route className="h-4 w-4" /> {mapView ? 'Dispatch' : 'Live Map'}
            </Button>

            <Button variant="primary" onClick={() => setNewOrderOpen(true)}>
              <Plus className="h-4 w-4" /> New Order
            </Button>

            <button className="relative rounded-xl p-2 text-gray-500 hover:bg-gray-100" aria-label="Notifications">
              <Bell className="h-5 w-5" />
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500" />
            </button>
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gray-900 text-sm font-bold text-white">
              AD
            </div>
          </div>
        </header>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-hidden p-4">
          {mapView ? (
            <div className="relative h-full">
              <LiveMap
                riders={riders}
                orders={orders}
                filters={mapFilters}
                onOrderClick={(id) => setSelectedOrderId(id)}
                onRiderClick={(id) => setSelectedRiderId(id)}
                focus={mapFocus}
              />
              {/* controls panel */}
              <div className="absolute left-3 top-3 z-[500] w-[220px] max-w-[240px] rounded-2xl border border-gray-200 bg-white p-4 shadow-md">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">Map Layers</p>
                {(['riders', 'orders', 'routes', 'heatmap'] as const).map((key) => (
                  <label key={key} className="mb-1.5 flex cursor-pointer items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      checked={mapFilters[key]}
                      onChange={(e) => setMapFilters((f) => ({ ...f, [key]: e.target.checked }))}
                      className="h-4 w-4 rounded border-gray-300 accent-gray-900"
                    />
                    <span className="capitalize">Show {key}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid h-full min-h-0 grid-cols-1 gap-4 lg:grid-cols-5">
              {/* LEFT: order queue */}
              <div className="flex min-h-0 flex-col lg:col-span-3">
                <div className="no-scrollbar -mx-1 mb-3 flex shrink-0 gap-2 overflow-x-auto px-1 pb-1">
                  <FilterPill label="All" count={statusCounts.All} active={statusFilter === 'All'} onClick={() => setStatusFilter('All')} />
                  {ORDER_STATUSES.map((s) => (
                    <FilterPill
                      key={s}
                      label={s}
                      count={statusCounts[s]}
                      active={statusFilter === s}
                      onClick={() => setStatusFilter(s)}
                    />
                  ))}
                </div>

                <div className="rc-scroll min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                  {filteredOrders.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center py-16 text-gray-400">
                      <Package className="mb-3 h-10 w-10" />
                      <p className="text-sm">No orders in this status</p>
                    </div>
                  ) : (
                    filteredOrders.map((o) => (
                      <OrderCard
                        key={o.id}
                        order={o}
                        rider={riders.find((r) => r.id === o.riderId)}
                        riders={riders}
                        onOpen={() => setSelectedOrderId(o.id)}
                        onAdvance={() => advanceOrder(o.id)}
                        onAssign={(rid) => assignRider(o.id, rid)}
                        onReassign={(rid) => reassignRider(o.id, rid)}
                      />
                    ))
                  )}
                </div>
              </div>

              {/* RIGHT: rider panel */}
              <div className="rc-scroll flex min-h-0 flex-col overflow-y-auto pr-1 lg:col-span-2">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">Active Riders</p>
                {shownActiveRiders.length === 0 && <p className="mb-3 text-xs text-gray-400">No active riders</p>}
                {shownActiveRiders.map((r) => (
                  <RiderCard
                    key={r.id}
                    rider={r}
                    order={orders.find((o) => o.id === r.currentOrderId)}
                    onOpen={() => setSelectedRiderId(r.id)}
                    onViewMap={() => openMapOn('rider', r.id)}
                    onClockToggle={() => clockToggle(r.id)}
                  />
                ))}

                {/* offline accordion */}
                <button
                  onClick={() => setOfflineOpen((v) => !v)}
                  className="mb-2 mt-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-gray-400 hover:text-gray-600"
                >
                  {offlineOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  Offline Riders ({shownOfflineRiders.length})
                </button>
                {offlineOpen &&
                  shownOfflineRiders.map((r) => (
                    <RiderCard
                      key={r.id}
                      rider={r}
                      order={undefined}
                      offline
                      onOpen={() => setSelectedRiderId(r.id)}
                      onViewMap={() => openMapOn('rider', r.id)}
                      onClockToggle={() => clockToggle(r.id)}
                    />
                  ))}

                {/* fleet summary */}
                <div className="mt-2 rounded-2xl bg-gray-50 p-4">
                  <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-gray-400">Fleet Summary</p>
                  <div className="grid grid-cols-2 gap-3">
                    <FleetStat icon={Users} label="Total Riders" value={fleet.total} />
                    <FleetStat icon={Activity} label="Active Now" value={fleet.active} />
                    <FleetStat icon={Star} label="Avg Rating" value={fleet.avgRating} />
                    <FleetStat icon={TrendingUp} label="Deliveries Today" value={fleet.deliveriesToday} />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Order Detail Drawer */}
      <Drawer open={!!selectedOrder} width={480} onClose={() => setSelectedOrderId(null)}>
        {selectedOrder && (
          <OrderDrawerBody
            order={selectedOrder}
            rider={riders.find((r) => r.id === selectedOrder.riderId)}
            onClose={() => setSelectedOrderId(null)}
            onAdvance={() => advanceOrder(selectedOrder.id)}
            onCancel={() => cancelOrder(selectedOrder.id)}
            onViewMap={() => openMapOn('order', selectedOrder.id)}
            onNotes={(notes) => setOrders((prev) => prev.map((o) => (o.id === selectedOrder.id ? { ...o, notes } : o)))}
            toast={pushToast}
          />
        )}
      </Drawer>

      {/* Rider Profile Drawer */}
      <Drawer open={!!selectedRider} width={400} onClose={() => setSelectedRiderId(null)}>
        {selectedRider && (
          <RiderDrawerBody
            rider={selectedRider}
            order={orders.find((o) => o.id === selectedRider.currentOrderId)}
            history={orders.filter((o) => o.status === 'Delivered' && o.riderId === selectedRider.id)}
            onClose={() => setSelectedRiderId(null)}
            onClockToggle={() => clockToggle(selectedRider.id)}
            onViewMap={() => openMapOn('rider', selectedRider.id)}
          />
        )}
      </Drawer>

      {/* New Order Modal */}
      {newOrderOpen && <NewOrderModal onClose={() => setNewOrderOpen(false)} onCreate={createOrder} nextNum={orders.length + 7841} />}

      {/* Toasts */}
      <div className="fixed right-4 top-20 z-[2000] flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm font-medium text-gray-900 shadow-lg"
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ============================== Fleet Stat =============================== */

function FleetStat({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <Icon className="mb-1 h-4 w-4 text-gray-400" />
      <p className="text-lg font-bold text-gray-900">{value}</p>
      <p className="text-[11px] text-gray-400">{label}</p>
    </div>
  );
}

/* ============================== Order Drawer Body =============================== */

function OrderDrawerBody({
  order,
  rider,
  onClose,
  onAdvance,
  onCancel,
  onViewMap,
  onNotes,
  toast,
}: {
  order: DeliveryOrder;
  rider: Rider | undefined;
  onClose: () => void;
  onAdvance: () => void;
  onCancel: () => void;
  onViewMap: () => void;
  onNotes: (n: string) => void;
  toast: (m: string) => void;
}) {
  const subtotal = order.total;
  const tax = subtotal * 0.08875;
  const deliveryFee = 3.99;
  const grand = subtotal + tax + deliveryFee;

  const currentIdx = TIMELINE_STEPS.findIndex((s) => s.statuses.includes(order.status) === false);
  const activeIdx = currentIdx === -1 ? TIMELINE_STEPS.length - 1 : currentIdx - 1;

  const timestamps: (string | null)[] = [
    order.createdAt.split(' ')[1] ?? order.createdAt,
    order.status !== 'Pending' ? order.acceptedAt : null,
    ['Ready', 'Assigned', 'Picked Up', 'In Transit', 'Delivered'].includes(order.status) ? order.acceptedAt : null,
    order.pickedUpAt,
    order.pickedUpAt,
    order.deliveredAt,
  ];

  return (
    <>
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-gray-200 bg-white px-6 py-4">
        <span className="text-base font-bold text-gray-900">{order.orderNumber}</span>
        <StatusBadge status={order.status} />
        <button onClick={onClose} className="ml-auto rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900" aria-label="Close">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="rc-scroll flex-1 space-y-6 overflow-y-auto p-6">
        {/* customer */}
        <section>
          <p className="text-base font-bold text-gray-900">{order.customerName}</p>
          <a href={`tel:${order.customerPhone}`} className="text-sm text-gray-500 hover:text-gray-900">
            {order.customerPhone}
          </a>
          <div className="mt-1 flex items-start gap-1.5 text-sm text-gray-600">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
            <span>{order.customerAddress}</span>
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="mt-2"
            onClick={() => {
              navigator.clipboard?.writeText(order.customerAddress);
              toast('📋 Address copied');
            }}
          >
            <Copy className="h-3.5 w-3.5" /> Copy Address
          </Button>
        </section>

        {/* items */}
        <section>
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">Order Items</p>
          <ul className="space-y-1.5">
            {order.items.map((it, i) => (
              <li key={i} className="flex items-center justify-between text-sm text-gray-900">
                <span>• {it}</span>
              </li>
            ))}
          </ul>
          <div className="my-3 border-t border-gray-200" />
          <div className="space-y-1 text-sm">
            <Row label="Subtotal" value={money(subtotal)} />
            <Row label="Tax (8.875%)" value={money(tax)} />
            <Row label="Delivery Fee" value={money(deliveryFee)} />
            <div className="flex items-center justify-between pt-1 text-lg font-bold text-gray-900">
              <span>Total</span>
              <span>{money(grand)}</span>
            </div>
          </div>
          <div className="mt-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 text-xs font-medium text-gray-600">
              <PaymentIcon method={order.paymentMethod} className="h-3.5 w-3.5" /> {order.paymentMethod}
            </span>
          </div>
        </section>

        {/* timeline */}
        <section>
          <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-gray-400">Status Timeline</p>
          <ol className="relative">
            {TIMELINE_STEPS.map((step, i) => {
              const done = i <= activeIdx;
              const current = i === activeIdx;
              return (
                <li key={step.label} className="relative flex gap-3 pb-5 last:pb-0">
                  {i < TIMELINE_STEPS.length - 1 && (
                    <span
                      className={`absolute left-[4.5px] top-4 h-full w-0.5 ${done ? 'bg-gray-900' : 'bg-gray-100'}`}
                    />
                  )}
                  <span
                    className={`relative z-10 mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
                      done || current ? 'bg-gray-900' : 'bg-gray-200'
                    }`}
                  />
                  <div className="flex-1">
                    <p className={`text-sm ${done || current ? 'font-semibold text-gray-900' : 'text-gray-400'}`}>
                      {step.label}
                    </p>
                    {timestamps[i] && <p className="text-xs text-gray-400">{timestamps[i]}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        {/* delivery details */}
        <section>
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">Delivery Details</p>
          {rider ? (
            <div className="mb-3 flex items-center gap-2">
              <Avatar initials={rider.avatar} size={32} />
              <div>
                <p className="text-sm font-semibold text-gray-900">{rider.name}</p>
                <div className="flex items-center gap-1.5 text-xs text-gray-400">
                  <VehicleIcon type={rider.vehicleType} className="h-3 w-3" /> {rider.vehicleType}
                  <RatingStars rating={rider.rating} size={10} />
                </div>
              </div>
            </div>
          ) : (
            <p className="mb-3 text-sm text-gray-400">No rider assigned</p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-gray-50 p-3">
              <p className="flex items-center gap-1 text-xs text-gray-400">
                <Timer className="h-3.5 w-3.5" /> Estimated
              </p>
              <p className="text-sm font-semibold text-gray-900">{order.estimatedTime} minutes</p>
            </div>
            <div className="rounded-xl bg-gray-50 p-3">
              <p className="flex items-center gap-1 text-xs text-gray-400">
                <Navigation className="h-3.5 w-3.5" /> Distance
              </p>
              <p className="text-sm font-semibold text-gray-900">{order.distance} km</p>
            </div>
          </div>
          <textarea
            defaultValue={order.notes}
            onBlur={(e) => onNotes(e.target.value)}
            placeholder="Delivery notes..."
            className="mt-3 w-full rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm text-gray-900 outline-none focus:border-gray-400"
            rows={2}
          />
          <Button size="sm" variant="secondary" className="mt-2" onClick={onViewMap}>
            <Crosshair className="h-3.5 w-3.5" /> View on Map
          </Button>
        </section>
      </div>

      {/* actions */}
      <div className="sticky bottom-0 flex items-center gap-2 border-t border-gray-200 bg-white p-4">
        {order.status !== 'Delivered' && order.status !== 'Cancelled' && (
          <>
            <Button
              variant={order.status === 'In Transit' ? 'success' : 'primary'}
              className="flex-1"
              onClick={() => {
                onAdvance();
              }}
            >
              {order.status === 'Pending'
                ? 'Start Preparing'
                : order.status === 'Preparing'
                  ? 'Mark Ready'
                  : order.status === 'Ready'
                    ? 'Notify Rider'
                    : order.status === 'Assigned'
                      ? 'Mark Picked Up'
                      : order.status === 'Picked Up'
                        ? 'Start Delivery'
                        : 'Mark Delivered'}
            </Button>
            <Button variant="danger" onClick={onCancel}>
              Cancel Order
            </Button>
          </>
        )}
        {order.status === 'Delivered' && (
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            View Receipt
          </Button>
        )}
        {order.status === 'Cancelled' && (
          <Button variant="ghost" className="flex-1" onClick={onAdvance}>
            Restore Order
          </Button>
        )}
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-gray-600">
      <span>{label}</span>
      <span className="text-gray-900">{value}</span>
    </div>
  );
}

/* ============================== Rider Drawer Body =============================== */

function RiderDrawerBody({
  rider,
  order,
  history,
  onClose,
  onClockToggle,
  onViewMap,
}: {
  rider: Rider;
  order: DeliveryOrder | undefined;
  history: DeliveryOrder[];
  onClose: () => void;
  onClockToggle: () => void;
  onViewMap: () => void;
}) {
  return (
    <>
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-gray-200 bg-white px-6 py-4">
        <Avatar initials={rider.avatar} size={48} />
        <div>
          <p className="text-base font-bold text-gray-900">{rider.name}</p>
          <span className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
            {rider.role}
          </span>
        </div>
        <button onClick={onClose} className="ml-auto rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900" aria-label="Close">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="rc-scroll flex-1 space-y-6 overflow-y-auto p-6">
        {/* stats */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-gray-50 p-3">
            <p className="text-xs text-gray-400">Total Deliveries</p>
            <p className="text-lg font-bold text-gray-900">{rider.totalDeliveries}</p>
          </div>
          <div className="rounded-xl bg-gray-50 p-3">
            <p className="text-xs text-gray-400">Rating</p>
            <RatingStars rating={rider.rating} size={14} />
          </div>
          <div className="rounded-xl bg-gray-50 p-3">
            <p className="text-xs text-gray-400">On-Time Rate</p>
            <p className="text-lg font-bold text-gray-900">94%</p>
          </div>
          <div className="rounded-xl bg-gray-50 p-3">
            <p className="text-xs text-gray-400">Avg Delivery</p>
            <p className="text-lg font-bold text-gray-900">27 min</p>
          </div>
        </div>

        {/* vehicle */}
        <section>
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">Vehicle</p>
          <div className="flex items-center gap-2 text-sm text-gray-900">
            <VehicleIcon type={rider.vehicleType} className="h-4 w-4 text-gray-500" />
            {rider.vehicleType}
            {rider.licensePlate && <span className="font-mono text-gray-400">{rider.licensePlate}</span>}
          </div>
        </section>

        {/* contact */}
        <section>
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">Contact</p>
          <a href={`tel:${rider.phone}`} className="flex items-center gap-2 text-sm text-gray-900 hover:text-gray-600">
            <Phone className="h-4 w-4 text-gray-400" /> {rider.phone}
          </a>
          <a href={`mailto:${rider.email}`} className="mt-1 flex items-center gap-2 text-sm text-gray-900 hover:text-gray-600">
            <Mail className="h-4 w-4 text-gray-400" /> {rider.email}
          </a>
        </section>

        {/* current assignment */}
        <section>
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">Current Assignment</p>
          {order ? (
            <div className="rounded-xl border border-gray-200 p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-gray-900">{order.orderNumber}</span>
                <StatusBadge status={order.status} />
              </div>
              <p className="mt-1 text-xs text-gray-500">{order.customerName}</p>
              <p className="text-xs text-gray-400">{order.customerAddress}</p>
            </div>
          ) : (
            <p className="text-sm text-gray-400">No active assignment</p>
          )}
        </section>

        {/* history */}
        <section>
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">Delivery History</p>
          {history.length === 0 ? (
            <p className="text-sm text-gray-400">No completed deliveries yet</p>
          ) : (
            <ul className="space-y-2">
              {history.slice(0, 5).map((o) => (
                <li key={o.id} className="flex items-center justify-between rounded-xl border border-gray-100 px-3 py-2 text-sm">
                  <div>
                    <span className="font-semibold text-gray-900">{o.orderNumber}</span>
                    <span className="ml-2 text-xs text-gray-400">{o.customerName}</span>
                  </div>
                  <span className="font-semibold text-gray-900">{money(o.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="sticky bottom-0 flex items-center gap-2 border-t border-gray-200 bg-white p-4">
        <Button variant={rider.clockedIn ? 'secondary' : 'primary'} className="flex-1" onClick={onClockToggle}>
          {rider.clockedIn ? 'Clock Out' : 'Clock In'}
        </Button>
        <Button variant="secondary" onClick={onViewMap}>
          <Crosshair className="h-4 w-4" /> Map
        </Button>
        <Button variant="ghost">
          <Pencil className="h-4 w-4" />
        </Button>
      </div>
    </>
  );
}

/* ============================== New Order Modal =============================== */

function NewOrderModal({
  onClose,
  onCreate,
  nextNum,
}: {
  onClose: () => void;
  onCreate: (o: Omit<DeliveryOrder, 'id'>) => void;
  nextNum: number;
}) {
  const [form, setForm] = useState({
    customerName: '',
    customerPhone: '',
    customerAddress: '',
    items: '',
    total: '',
    paymentMethod: 'Cash' as DeliveryOrder['paymentMethod'],
    notes: '',
    priority: false,
  });

  const canSubmit =
    form.customerName && form.customerPhone && form.customerAddress && form.items && form.total;

  const submit = () => {
    if (!canSubmit) return;
    onCreate({
      orderNumber: `ORD-${nextNum}`,
      customerName: form.customerName,
      customerPhone: form.customerPhone,
      customerAddress: form.customerAddress,
      deliveryLat: RESTAURANT.lat + (Math.random() - 0.5) * 0.03,
      deliveryLng: RESTAURANT.lng + (Math.random() - 0.5) * 0.03,
      items: form.items.split(',').map((s) => s.trim()).filter(Boolean),
      total: parseFloat(form.total) || 0,
      status: 'Pending',
      riderId: null,
      createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      acceptedAt: null,
      pickedUpAt: null,
      deliveredAt: null,
      estimatedTime: 30,
      distance: Math.round((1 + Math.random() * 4) * 10) / 10,
      notes: form.notes,
      paymentMethod: form.paymentMethod,
      priority: form.priority,
    });
  };

  const field = 'w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-gray-400 placeholder:text-gray-400';

  return (
    <div className="fixed inset-0 z-[1500] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-gray-900/30" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg rounded-2xl border border-gray-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
          <h2 className="text-base font-bold text-gray-900">New Order</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="rc-scroll max-h-[70vh] space-y-3 overflow-y-auto p-6">
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-600">Customer Name *</label>
            <input className={field} value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-600">Customer Phone *</label>
            <input type="tel" className={field} value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-600">Delivery Address *</label>
            <div className="flex gap-2">
              <input className={field} value={form.customerAddress} onChange={(e) => setForm({ ...form, customerAddress: e.target.value })} />
              <Button size="sm" variant="secondary">
                <MapPin className="h-3.5 w-3.5" /> Pin
              </Button>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-600">Items (comma-separated) *</label>
            <textarea className={field} rows={2} value={form.items} onChange={(e) => setForm({ ...form, items: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-600">Order Total *</label>
              <input type="number" step="0.01" className={field} value={form.total} onChange={(e) => setForm({ ...form, total: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-600">Payment Method</label>
              <select
                className={field}
                value={form.paymentMethod}
                onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as DeliveryOrder['paymentMethod'] })}
              >
                <option>Cash</option>
                <option>Card</option>
                <option>Online</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-600">Notes</label>
            <textarea className={field} rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.checked })}
              className="h-4 w-4 rounded border-gray-300 accent-amber-500"
            />
            High priority order
          </label>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-gray-200 px-6 py-4">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} disabled={!canSubmit}>
            <Send className="h-4 w-4" /> Create Order
          </Button>
        </div>
      </div>
    </div>
  );
}

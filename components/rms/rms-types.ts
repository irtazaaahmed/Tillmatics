export interface Staff {
  id: number;
  name: string;
  email: string;
  phone: string;
  role: string;
  status: 'Active' | 'On Leave' | 'Inactive';
  hourlyRate: number;
  hireDate: string;
  avatar: string;
  shifts: string[];
  clockedIn: boolean;
  lastClockIn: string | null;
  lastClockOut: string | null;
  pin: string;
  address: string;
  lat: number | null;
  lng: number | null;
  vehicleType?: 'Bicycle' | 'Motorcycle' | 'Car' | null;
  licensePlate?: string | null;
  currentOrderId?: number | null;
}

export interface Shift {
  id: number;
  staffId: number;
  day: string;
  start: string;
  end: string;
  role: string;
  date: string;
}

export interface AttendanceRecord {
  id: number;
  staffId: number;
  date: string;
  clockIn: string | null;
  clockOut: string | null;
  hours: number;
  status: 'On Time' | 'Late' | 'Absent';
  note: string;
  location?: { lat: number; lng: number };
}

export type RolePermission = Record<string, string[]>;

export interface DeliveryOrder {
  id: number;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  deliveryLat: number;
  deliveryLng: number;
  items: string[];
  total: number;
  status: 'Pending' | 'Preparing' | 'Ready' | 'Assigned' | 'Picked Up' | 'In Transit' | 'Delivered' | 'Cancelled';
  riderId: number | null;
  createdAt: string;
  estimatedTime: number;
  distance: number;
  notes: string;
}

export interface RiderLocation {
  riderId: number;
  lat: number;
  lng: number;
  updatedAt: string;
  speed: number;
  heading: number;
}

export interface RoleMeta {
  hex: string;
}

export const ROLES: Record<string, RoleMeta> = {
  Owner: { hex: '#7c3aed' },
  Manager: { hex: '#2563eb' },
  'Head Chef': { hex: '#ea580c' },
  'Sous Chef': { hex: '#d97706' },
  'Line Cook': { hex: '#dc2626' },
  Waiter: { hex: '#0d9488' },
  Host: { hex: '#db2777' },
  Bartender: { hex: '#4f46e5' },
  Cashier: { hex: '#16a34a' },
  Busser: { hex: '#475569' },
  Delivery: { hex: '#0891b2' },
  Dishwasher: { hex: '#6b7280' },
  Inventory: { hex: '#ca8a04' },
};

export const PERMISSIONS: { id: string; label: string }[] = [
  { id: 'pos', label: 'Access POS' },
  { id: 'payments', label: 'Process Payments' },
  { id: 'void', label: 'Void/Refund Orders' },
  { id: 'menu', label: 'Edit Menu' },
  { id: 'staff', label: 'Manage Staff' },
  { id: 'reports', label: 'View Reports' },
  { id: 'inventory', label: 'Manage Inventory' },
  { id: 'register', label: 'Open/Close Register' },
  { id: 'discounts', label: 'Approve Discounts' },
  { id: 'payroll', label: 'Process Payroll' },
  { id: 'scheduling', label: 'Manage Schedule' },
  { id: 'settings', label: 'System Settings' },
];

export const ORDER_STATUS_HEX: Record<DeliveryOrder['status'], string> = {
  Pending: '#9ca3af',
  Preparing: '#f59e0b',
  Ready: '#3b82f6',
  Assigned: '#7c3aed',
  'Picked Up': '#4f46e5',
  'In Transit': '#14b8a6',
  Delivered: '#10b981',
  Cancelled: '#ef4444',
};

export const RESTAURANT = {
  lat: 40.7128,
  lng: -74.006,
  name: 'BistroOS Main Kitchen',
  address: '100 Wall St, New York, NY',
};

export const INITIAL_STAFF: Staff[] = [];

export const INITIAL_SHIFTS: Shift[] = [];

export const INITIAL_ATTENDANCE: AttendanceRecord[] = [];

export const INITIAL_ORDERS: DeliveryOrder[] = [
  { id: 1, orderNumber: 'ORD-7841', customerName: 'John Doe', customerPhone: '+1 555 0101', customerAddress: '789 Broadway, New York', deliveryLat: 40.719, deliveryLng: -74.003, items: ['Margherita Pizza', 'Coke'], total: 28.5, status: 'Delivered', riderId: 11, createdAt: '2026-08-09 18:30', estimatedTime: 25, distance: 2.1, notes: '' },
  { id: 2, orderNumber: 'ORD-7842', customerName: 'Jane Smith', customerPhone: '+1 555 0102', customerAddress: '321 5th Ave, New York', deliveryLat: 40.748, deliveryLng: -73.985, items: ['Pasta Carbonara', 'Garlic Bread', 'Tiramisu'], total: 42, status: 'In Transit', riderId: 14, createdAt: '2026-08-09 19:15', estimatedTime: 35, distance: 3.4, notes: 'Ring doorbell' },
  { id: 3, orderNumber: 'ORD-7843', customerName: 'Mike Johnson', customerPhone: '+1 555 0103', customerAddress: '555 Park Ave, New York', deliveryLat: 40.765, deliveryLng: -73.975, items: ['Burger', 'Fries', 'Milkshake'], total: 31.75, status: 'Assigned', riderId: 11, createdAt: '2026-08-09 19:45', estimatedTime: 40, distance: 4.2, notes: '' },
  { id: 4, orderNumber: 'ORD-7844', customerName: 'Sarah Lee', customerPhone: '+1 555 0104', customerAddress: '888 Lexington Ave, New York', deliveryLat: 40.758, deliveryLng: -73.97, items: ['Caesar Salad', 'Soup'], total: 22, status: 'Ready', riderId: null, createdAt: '2026-08-09 20:00', estimatedTime: 30, distance: 3.0, notes: 'Leave at door' },
  { id: 5, orderNumber: 'ORD-7845', customerName: 'Tom Brown', customerPhone: '+1 555 0105', customerAddress: '111 Madison Ave, New York', deliveryLat: 40.745, deliveryLng: -73.985, items: ['Steak', 'Wine', 'Cheesecake'], total: 89, status: 'Preparing', riderId: null, createdAt: '2026-08-09 20:15', estimatedTime: 45, distance: 2.8, notes: 'Call on arrival' },
  { id: 6, orderNumber: 'ORD-7846', customerName: 'Anna White', customerPhone: '+1 555 0106', customerAddress: '222 Canal St, New York', deliveryLat: 40.718, deliveryLng: -74.002, items: ['Sushi Roll', 'Miso Soup'], total: 35.5, status: 'Pending', riderId: null, createdAt: '2026-08-09 20:30', estimatedTime: 20, distance: 1.5, notes: '' },
];

export const INITIAL_RIDER_LOCATIONS: RiderLocation[] = [
  { riderId: 11, lat: 40.72, lng: -74.01, updatedAt: '2026-08-09 20:35', speed: 18, heading: 45 },
  { riderId: 14, lat: 40.73, lng: -74.002, updatedAt: '2026-08-09 20:35', speed: 12, heading: 90 },
];

export const INITIAL_ROLE_PERMISSIONS: RolePermission = {
  Owner: ['pos', 'payments', 'void', 'menu', 'staff', 'reports', 'inventory', 'register', 'discounts', 'payroll', 'scheduling', 'settings'],
  Manager: ['pos', 'payments', 'void', 'menu', 'staff', 'reports', 'inventory', 'register', 'discounts', 'payroll', 'scheduling'],
  'Head Chef': ['menu', 'inventory', 'reports', 'scheduling'],
  'Sous Chef': ['menu', 'inventory'],
  'Line Cook': ['menu'],
  Waiter: ['pos', 'payments'],
  Host: ['pos'],
  Bartender: ['pos', 'payments', 'register'],
  Cashier: ['pos', 'payments', 'register', 'discounts'],
  Busser: [],
  Delivery: ['pos'],
  Dishwasher: [],
  Inventory: ['inventory', 'reports'],
};

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DAY_DATES: Record<string, string> = {
  Mon: '2026-08-10',
  Tue: '2026-08-11',
  Wed: '2026-08-12',
  Thu: '2026-08-13',
  Fri: '2026-08-14',
  Sat: '2026-08-15',
  Sun: '2026-08-16',
};

export function roleBadgeStyle(role: string): React.CSSProperties {
  const hex = ROLES[role]?.hex ?? '#6b7280';
  return { backgroundColor: `${hex}1a`, color: hex, border: `1px solid ${hex}33` };
}

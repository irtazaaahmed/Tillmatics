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

export const INITIAL_STAFF: Staff[] = [];

export const INITIAL_SHIFTS: Shift[] = [];

export const INITIAL_ATTENDANCE: AttendanceRecord[] = [];

export const INITIAL_ORDERS: DeliveryOrder[] = [];

export const INITIAL_RIDER_LOCATIONS: RiderLocation[] = [];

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

export function roleBadgeStyle(role: string): React.CSSProperties {
  const hex = ROLES[role]?.hex ?? '#6b7280';
  return { backgroundColor: `${hex}1a`, color: hex, border: `1px solid ${hex}33` };
}

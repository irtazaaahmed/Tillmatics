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

export const INITIAL_STAFF: Staff[] = [
  { id: 1, name: 'Marcus Chen', email: 'marcus@bistroos.com', phone: '+1 555 0201', role: 'Owner', status: 'Active', hourlyRate: 0, hireDate: '2019-03-15', avatar: 'MC', shifts: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], clockedIn: true, lastClockIn: '08:00', lastClockOut: null, pin: '1001', address: '123 Main St, Downtown', lat: 40.7128, lng: -74.006 },
  { id: 2, name: 'Sarah Williams', email: 'sarah@bistroos.com', phone: '+1 555 0202', role: 'Manager', status: 'Active', hourlyRate: 28.5, hireDate: '2020-06-01', avatar: 'SW', shifts: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], clockedIn: true, lastClockIn: '08:02', lastClockOut: null, pin: '1002', address: '456 Oak Ave, Midtown', lat: 40.758, lng: -73.9855 },
  { id: 3, name: 'Antonio Rossi', email: 'antonio@bistroos.com', phone: '+1 555 0203', role: 'Head Chef', status: 'Active', hourlyRate: 32, hireDate: '2019-08-12', avatar: 'AR', shifts: ['Tue', 'Wed', 'Thu', 'Fri', 'Sat'], clockedIn: true, lastClockIn: '09:00', lastClockOut: null, pin: '1003', address: '78 Hill Rd, Uptown', lat: null, lng: null },
  { id: 4, name: 'Emily Johnson', email: 'emily@bistroos.com', phone: '+1 555 0204', role: 'Sous Chef', status: 'Active', hourlyRate: 24, hireDate: '2021-02-20', avatar: 'EJ', shifts: ['Wed', 'Thu', 'Fri', 'Sat', 'Sun'], clockedIn: false, lastClockIn: null, lastClockOut: '22:10', pin: '1004', address: '90 Bay St, Harbor', lat: null, lng: null },
  { id: 5, name: 'David Park', email: 'david@bistroos.com', phone: '+1 555 0205', role: 'Line Cook', status: 'Active', hourlyRate: 18.5, hireDate: '2022-01-10', avatar: 'DP', shifts: ['Mon', 'Thu', 'Fri', 'Sat', 'Sun'], clockedIn: false, lastClockIn: null, lastClockOut: '21:45', pin: '1005', address: '12 Elm St, Downtown', lat: null, lng: null },
  { id: 6, name: 'Jessica Martinez', email: 'jessica@bistroos.com', phone: '+1 555 0206', role: 'Waiter', status: 'On Leave', hourlyRate: 15, hireDate: '2021-11-05', avatar: 'JM', shifts: ['Fri', 'Sat', 'Sun'], clockedIn: false, lastClockIn: null, lastClockOut: null, pin: '1006', address: '34 Pine Ave, Midtown', lat: null, lng: null },
  { id: 7, name: 'Ryan Thompson', email: 'ryan@bistroos.com', phone: '+1 555 0207', role: 'Bartender', status: 'Active', hourlyRate: 17.5, hireDate: '2022-03-14', avatar: 'RT', shifts: ['Wed', 'Thu', 'Fri', 'Sat'], clockedIn: true, lastClockIn: '16:00', lastClockOut: null, pin: '1007', address: '56 Cedar Blvd, Uptown', lat: null, lng: null },
  { id: 8, name: 'Olivia Davis', email: 'olivia@bistroos.com', phone: '+1 555 0208', role: 'Host', status: 'Active', hourlyRate: 14, hireDate: '2022-07-22', avatar: 'OD', shifts: ['Mon', 'Tue', 'Wed', 'Sat', 'Sun'], clockedIn: false, lastClockIn: null, lastClockOut: '15:00', pin: '1008', address: '77 Maple Ct, Downtown', lat: null, lng: null },
  { id: 9, name: 'James Wilson', email: 'james@bistroos.com', phone: '+1 555 0209', role: 'Cashier', status: 'Active', hourlyRate: 16, hireDate: '2021-09-01', avatar: 'JW', shifts: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], clockedIn: false, lastClockIn: null, lastClockOut: '17:30', pin: '1009', address: '88 Spruce Way, Harbor', lat: null, lng: null },
  { id: 10, name: 'Sophia Lee', email: 'sophia@bistroos.com', phone: '+1 555 0210', role: 'Inventory', status: 'Active', hourlyRate: 20, hireDate: '2020-04-18', avatar: 'SL', shifts: ['Mon', 'Wed', 'Fri'], clockedIn: false, lastClockIn: null, lastClockOut: '14:00', pin: '1010', address: '21 Birch St, Midtown', lat: null, lng: null },
  { id: 11, name: 'Michael Brown', email: 'michael@bistroos.com', phone: '+1 555 0211', role: 'Delivery', status: 'Active', hourlyRate: 16.5, hireDate: '2022-10-30', avatar: 'MB', shifts: ['Tue', 'Wed', 'Thu', 'Fri', 'Sat'], clockedIn: true, lastClockIn: '17:00', lastClockOut: null, pin: '1011', address: '43 Dock Rd, Harbor', lat: 40.72, lng: -74.01, vehicleType: 'Motorcycle', licensePlate: 'NY-4821', currentOrderId: 3 },
  { id: 12, name: 'Emma Garcia', email: 'emma@bistroos.com', phone: '+1 555 0212', role: 'Busser', status: 'Active', hourlyRate: 13.5, hireDate: '2023-01-15', avatar: 'EG', shifts: ['Thu', 'Fri', 'Sat', 'Sun'], clockedIn: false, lastClockIn: null, lastClockOut: '20:00', pin: '1012', address: '65 River Ln, Downtown', lat: null, lng: null },
  { id: 13, name: 'Daniel Kim', email: 'daniel@bistroos.com', phone: '+1 555 0213', role: 'Dishwasher', status: 'Active', hourlyRate: 14.5, hireDate: '2022-05-08', avatar: 'DK', shifts: ['Mon', 'Tue', 'Sat', 'Sun'], clockedIn: false, lastClockIn: null, lastClockOut: '23:00', pin: '1013', address: '19 Lake Ave, Uptown', lat: null, lng: null },
  { id: 14, name: 'Carlos Mendez', email: 'carlos@bistroos.com', phone: '+1 555 0214', role: 'Delivery', status: 'Active', hourlyRate: 16.5, hireDate: '2023-03-10', avatar: 'CM', shifts: ['Wed', 'Thu', 'Fri', 'Sat', 'Sun'], clockedIn: true, lastClockIn: '18:15', lastClockOut: null, pin: '1014', address: '27 Sunset Dr, Midtown', lat: 40.73, lng: -74.002, vehicleType: 'Bicycle', licensePlate: null, currentOrderId: 2 },
  { id: 15, name: 'Lisa Wong', email: 'lisa@bistroos.com', phone: '+1 555 0215', role: 'Delivery', status: 'Inactive', hourlyRate: 16, hireDate: '2023-06-20', avatar: 'LW', shifts: ['Sat', 'Sun'], clockedIn: false, lastClockIn: null, lastClockOut: null, pin: '1015', address: '52 Grove St, Harbor', lat: null, lng: null, vehicleType: 'Car', licensePlate: 'NY-9903', currentOrderId: null },
];

export const INITIAL_SHIFTS: Shift[] = [
  { id: 1, staffId: 1, day: 'Mon', start: '08:00', end: '17:00', role: 'Owner', date: '2026-08-10' },
  { id: 2, staffId: 2, day: 'Mon', start: '08:00', end: '17:00', role: 'Manager', date: '2026-08-10' },
  { id: 3, staffId: 9, day: 'Mon', start: '09:00', end: '17:30', role: 'Cashier', date: '2026-08-10' },
  { id: 4, staffId: 3, day: 'Tue', start: '10:00', end: '20:00', role: 'Head Chef', date: '2026-08-11' },
  { id: 5, staffId: 5, day: 'Tue', start: '11:00', end: '21:00', role: 'Line Cook', date: '2026-08-11' },
  { id: 6, staffId: 8, day: 'Tue', start: '10:00', end: '18:00', role: 'Host', date: '2026-08-11' },
  { id: 7, staffId: 4, day: 'Wed', start: '12:00', end: '22:00', role: 'Sous Chef', date: '2026-08-12' },
  { id: 8, staffId: 7, day: 'Wed', start: '16:00', end: '23:00', role: 'Bartender', date: '2026-08-12' },
  { id: 9, staffId: 10, day: 'Wed', start: '08:00', end: '14:00', role: 'Inventory', date: '2026-08-12' },
  { id: 10, staffId: 2, day: 'Thu', start: '08:00', end: '17:00', role: 'Manager', date: '2026-08-13' },
  { id: 11, staffId: 3, day: 'Thu', start: '10:00', end: '20:00', role: 'Head Chef', date: '2026-08-13' },
  { id: 12, staffId: 13, day: 'Thu', start: '15:00', end: '23:00', role: 'Dishwasher', date: '2026-08-13' },
  { id: 13, staffId: 5, day: 'Fri', start: '11:00', end: '21:00', role: 'Line Cook', date: '2026-08-14' },
  { id: 14, staffId: 7, day: 'Fri', start: '16:00', end: '23:00', role: 'Bartender', date: '2026-08-14' },
  { id: 15, staffId: 9, day: 'Fri', start: '09:00', end: '17:30', role: 'Cashier', date: '2026-08-14' },
  { id: 16, staffId: 4, day: 'Sat', start: '12:00', end: '22:00', role: 'Sous Chef', date: '2026-08-15' },
  { id: 17, staffId: 12, day: 'Sat', start: '17:00', end: '23:00', role: 'Busser', date: '2026-08-16' },
];

export const INITIAL_ATTENDANCE: AttendanceRecord[] = [
  { id: 1, staffId: 1, date: '2026-08-04', clockIn: '08:00', clockOut: '17:05', hours: 9.1, status: 'On Time', note: '' },
  { id: 2, staffId: 2, date: '2026-08-04', clockIn: '08:12', clockOut: '17:30', hours: 9.3, status: 'Late', note: 'Traffic delay', location: { lat: 40.7129, lng: -74.0061 } },
  { id: 3, staffId: 3, date: '2026-08-04', clockIn: '10:00', clockOut: '20:10', hours: 10.2, status: 'On Time', note: '' },
  { id: 4, staffId: 5, date: '2026-08-05', clockIn: '11:03', clockOut: '21:00', hours: 9.9, status: 'On Time', note: '', location: { lat: 40.7127, lng: -74.0059 } },
  { id: 5, staffId: 6, date: '2026-08-05', clockIn: null, clockOut: null, hours: 0, status: 'Absent', note: 'Sick leave' },
  { id: 6, staffId: 7, date: '2026-08-05', clockIn: '16:20', clockOut: '23:00', hours: 6.7, status: 'Late', note: 'Traffic delay' },
  { id: 7, staffId: 8, date: '2026-08-06', clockIn: '10:00', clockOut: '18:00', hours: 8, status: 'On Time', note: '' },
  { id: 8, staffId: 9, date: '2026-08-06', clockIn: '09:00', clockOut: '17:30', hours: 8.5, status: 'On Time', note: '', location: { lat: 40.713, lng: -74.006 } },
  { id: 9, staffId: 10, date: '2026-08-06', clockIn: null, clockOut: null, hours: 0, status: 'Absent', note: 'No show' },
  { id: 10, staffId: 4, date: '2026-08-07', clockIn: '12:05', clockOut: '22:10', hours: 10.1, status: 'Late', note: 'Traffic delay' },
  { id: 11, staffId: 11, date: '2026-08-07', clockIn: '17:00', clockOut: '23:30', hours: 6.5, status: 'On Time', note: '', location: { lat: 40.7126, lng: -74.0062 } },
  { id: 12, staffId: 12, date: '2026-08-07', clockIn: '17:02', clockOut: '23:00', hours: 5.97, status: 'On Time', note: '' },
  { id: 13, staffId: 13, date: '2026-08-08', clockIn: '15:00', clockOut: '23:00', hours: 8, status: 'On Time', note: '' },
  { id: 14, staffId: 14, date: '2026-08-08', clockIn: '18:15', clockOut: '23:45', hours: 5.5, status: 'On Time', note: '' },
  { id: 15, staffId: 2, date: '2026-08-08', clockIn: '08:00', clockOut: '17:00', hours: 9, status: 'On Time', note: '', location: { lat: 40.7128, lng: -74.006 } },
];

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

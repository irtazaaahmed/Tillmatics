'use client';

/**
 * Waiter Console — ONE SCREEN, ALL FEATURES COMBINED.
 *
 * Structurally identical to the Rider Tab (Top Bar / Left waiter list / Center
 * floor plan / Right unified detail / collapsible Bottom Dock). Used by admins
 * to manage everyone who can work as a Waiter (can_wait_tables=true staff) and
 * all dine-in tables/orders. Nothing routes away — every secondary tool (table
 * board, alerts, shifts, earnings, performance, sections) toggles in place, and
 * the detail panel uses inline accordion sections instead of sub-tabs.
 *
 * Unlike the Rider Tab there is NO GPS: "location" means a position on the
 * restaurant floor plan (configured once by admin, editable later), not live
 * movement. Data is mock/deterministic; this screen only demonstrates the
 * layout + interaction model described in the spec.
 */

import { useMemo, useState } from 'react';
import { getCurrency } from '@/lib/pos-store';
import {
  Search,
  Phone,
  MessageSquare,
  Bell,
  ChevronDown,
  ChevronRight,
  Star,
  Bike,
  Battery,
  X,
  Clock,
  TrendingUp,
  AlertTriangle,
  Users,
  Wallet,
  BarChart3,
  LayoutGrid,
  UserPlus,
  Upload,
  KeyRound,
  LogOut,
  Copy,
  Check,
  ShieldAlert,
  CheckCircle2,
  Send,
  Utensils,
  MapPin,
  Eye,
  EyeOff,
  ReceiptText,
  Sparkles,
  ConciergeBell,
  Coins,
  Plus,
  Pencil,
  Trash2,
} from 'lucide-react';

/* ================================ Types ================================= */

type WaiterStatus = 'clocked_in' | 'on_break' | 'clocked_out';
type AppStatus = 'logged_in' | 'not_logged_in' | 'stale';
type TableStatus =
  | 'empty'
  | 'seated'
  | 'order_sent'
  | 'served'
  | 'bill_requested'
  | 'paid'
  | 'needs_cleaning';

interface Waiter {
  id: string;
  staffId: string;
  username: string;
  phone: string;
  cnic: string;
  appStatus: AppStatus;
  canRide: boolean; // also a rider (🛵 badge)
  name: string;
  status: WaiterStatus;
  section: string;
  rating: number;
  ratings: number;
  tablesServing: number; // tables currently assigned
  tablesToday: number; // tables turned today
  ordersToday: number;
  tipsToday: number;
  avgServiceMins: number;
  shiftMins: number; // minutes into shift
  attentivenessScore: number;
}

interface OrderItem {
  name: string;
  qty: number;
  price: number;
}

interface RestaurantTable {
  id: string;
  number: string;
  section: string;
  status: TableStatus;
  waiterId: string | null;
  seats: number;
  guests: number;
  seatedMins: number | null; // time since seated
  lastChangeMins: number; // time since last status change
  items: OrderItem[];
  x: number; // floor-plan position %
  y: number;
}

interface Alert {
  id: string;
  type: 'Wait' | 'Kitchen' | 'Cleaning' | 'Bill';
  message: string;
  waiterId?: string;
  tableId?: string;
}

/* ============================== Mock data =============================== */

// Seed areas. The admin can add / rename / remove areas at runtime from the
// "Areas" panel in the bottom dock; the live list lives in component state.
const DEFAULT_SECTIONS = ['Main Hall', 'Terrace', 'Private', 'Bar'];

const WAITERS: Waiter[] = [
  {
    id: 'w1', staffId: 'S-1001', username: 'ahmed.khan', phone: '0300-1112201', cnic: '35202-1112201-1',
    appStatus: 'logged_in', canRide: true,
    name: 'Ahmed Khan', status: 'clocked_in', section: 'Main Hall',
    rating: 4.8, ratings: 214, tablesServing: 3, tablesToday: 18, ordersToday: 22, tipsToday: 1450,
    avgServiceMins: 12, shiftMins: 214, attentivenessScore: 96,
  },
  {
    id: 'w2', staffId: 'S-1043', username: 'nadia.perveen', phone: '0300-9876543', cnic: '35202-9876543-2',
    appStatus: 'logged_in', canRide: false,
    name: 'Nadia Perveen', status: 'clocked_in', section: 'Terrace',
    rating: 4.9, ratings: 331, tablesServing: 2, tablesToday: 21, ordersToday: 26, tipsToday: 1980,
    avgServiceMins: 10, shiftMins: 260, attentivenessScore: 98,
  },
  {
    id: 'w3', staffId: 'S-1051', username: 'owais.zafar', phone: '0300-4455667', cnic: '35202-4455667-3',
    appStatus: 'logged_in', canRide: false,
    name: 'Owais Zafar', status: 'on_break', section: 'Private',
    rating: 4.6, ratings: 142, tablesServing: 1, tablesToday: 12, ordersToday: 15, tipsToday: 890,
    avgServiceMins: 14, shiftMins: 150, attentivenessScore: 89,
  },
  {
    id: 'w4', staffId: 'S-1004', username: 'danish.ali', phone: '0300-1112204', cnic: '35202-1112204-7',
    appStatus: 'stale', canRide: true,
    name: 'Danish Ali', status: 'clocked_in', section: 'Bar',
    rating: 4.4, ratings: 96, tablesServing: 2, tablesToday: 9, ordersToday: 11, tipsToday: 640,
    avgServiceMins: 16, shiftMins: 95, attentivenessScore: 84,
  },
  {
    id: 'w5', staffId: 'S-1062', username: 'sana.tariq', phone: '0300-7788990', cnic: '35202-7788990-4',
    appStatus: 'logged_in', canRide: false,
    name: 'Sana Tariq', status: 'clocked_in', section: 'Main Hall',
    rating: 4.7, ratings: 178, tablesServing: 2, tablesToday: 16, ordersToday: 19, tipsToday: 1220,
    avgServiceMins: 11, shiftMins: 188, attentivenessScore: 93,
  },
  {
    id: 'w6', staffId: 'S-1070', username: 'hassan.raza', phone: '0300-3344556', cnic: '35202-3344556-5',
    appStatus: 'not_logged_in', canRide: false,
    name: 'Hassan Raza', status: 'clocked_out', section: 'Terrace',
    rating: 4.3, ratings: 61, tablesServing: 0, tablesToday: 7, ordersToday: 8, tipsToday: 410,
    avgServiceMins: 18, shiftMins: 0, attentivenessScore: 80,
  },
  {
    id: 'w7', staffId: 'S-1075', username: 'zara.iqbal', phone: '0300-2211334', cnic: '35202-2211334-6',
    appStatus: 'logged_in', canRide: false,
    name: 'Zara Iqbal', status: 'clocked_in', section: 'Private',
    rating: 4.8, ratings: 203, tablesServing: 1, tablesToday: 14, ordersToday: 17, tipsToday: 1340,
    avgServiceMins: 12, shiftMins: 172, attentivenessScore: 95,
  },
  {
    id: 'w8', staffId: 'S-1081', username: 'bilal.ahmed', phone: '0300-6677889', cnic: '35202-6677889-7',
    appStatus: 'not_logged_in', canRide: false,
    name: 'Bilal Ahmed', status: 'clocked_out', section: 'Bar',
    rating: 4.2, ratings: 48, tablesServing: 0, tablesToday: 5, ordersToday: 6, tipsToday: 260,
    avgServiceMins: 20, shiftMins: 0, attentivenessScore: 76,
  },
];

/**
 * Existing riders already in the tenant's staff table. The Add Waiter flow
 * checks incoming phone numbers against this list (and the waiters above) so it
 * can enable can_wait_tables on an existing staff_id instead of minting a
 * duplicate identity — the mirror of the Rider Tab's staff-linking logic.
 */
interface ExistingRider {
  staffId: string;
  name: string;
  phone: string;
  role: string;
  canWaitTables: boolean;
}
const EXISTING_RIDERS: ExistingRider[] = [
  { staffId: 'S-1002', name: 'Bilal Raza', phone: '0300-1112202', role: 'Rider', canWaitTables: false },
  { staffId: 'S-1008', name: 'Hamza Tariq', phone: '0300-1112208', role: 'Rider', canWaitTables: false },
];

const TABLES: RestaurantTable[] = [
  {
    id: 't1', number: 'T1', section: 'Main Hall', status: 'seated', waiterId: 'w1', seats: 4, guests: 3,
    seatedMins: 6, lastChangeMins: 6, x: 14, y: 20,
    items: [],
  },
  {
    id: 't2', number: 'T2', section: 'Main Hall', status: 'order_sent', waiterId: 'w1', seats: 4, guests: 4,
    seatedMins: 18, lastChangeMins: 4, x: 34, y: 20,
    items: [
      { name: 'Chicken Karahi', qty: 1, price: 1450 },
      { name: 'Garlic Naan', qty: 4, price: 80 },
      { name: 'Fresh Lime', qty: 4, price: 180 },
    ],
  },
  {
    id: 't3', number: 'T3', section: 'Main Hall', status: 'served', waiterId: 'w5', seats: 2, guests: 2,
    seatedMins: 34, lastChangeMins: 9, x: 54, y: 20,
    items: [
      { name: 'Beef Burger', qty: 2, price: 690 },
      { name: 'Loaded Fries', qty: 1, price: 420 },
    ],
  },
  {
    id: 't4', number: 'T4', section: 'Main Hall', status: 'bill_requested', waiterId: 'w5', seats: 4, guests: 4,
    seatedMins: 52, lastChangeMins: 13, x: 74, y: 20,
    items: [
      { name: 'Family Platter', qty: 1, price: 3200 },
      { name: 'Soft Drinks', qty: 4, price: 120 },
    ],
  },
  {
    id: 't5', number: 'T5', section: 'Main Hall', status: 'empty', waiterId: null, seats: 2, guests: 0,
    seatedMins: null, lastChangeMins: 3, x: 14, y: 46,
    items: [],
  },
  {
    id: 't6', number: 'T6', section: 'Main Hall', status: 'needs_cleaning', waiterId: 'w1', seats: 6, guests: 0,
    seatedMins: null, lastChangeMins: 16, x: 34, y: 46,
    items: [],
  },
  {
    id: 't7', number: 'P1', section: 'Terrace', status: 'seated', waiterId: 'w2', seats: 4, guests: 2,
    seatedMins: 4, lastChangeMins: 4, x: 54, y: 46,
    items: [],
  },
  {
    id: 't8', number: 'P2', section: 'Terrace', status: 'order_sent', waiterId: 'w2', seats: 4, guests: 4,
    seatedMins: 22, lastChangeMins: 7, x: 74, y: 46,
    items: [
      { name: 'BBQ Platter', qty: 1, price: 2400 },
      { name: 'Mint Margarita', qty: 4, price: 320 },
    ],
  },
  {
    id: 't9', number: 'V1', section: 'Private', status: 'served', waiterId: 'w7', seats: 8, guests: 6,
    seatedMins: 41, lastChangeMins: 12, x: 14, y: 72,
    items: [
      { name: 'Set Menu (6)', qty: 1, price: 8400 },
      { name: 'Kashmiri Chai', qty: 6, price: 180 },
    ],
  },
  {
    id: 't10', number: 'V2', section: 'Private', status: 'bill_requested', waiterId: 'w3', seats: 6, guests: 5,
    seatedMins: 66, lastChangeMins: 18, x: 34, y: 72,
    items: [
      { name: 'Seafood Sizzler', qty: 2, price: 2100 },
      { name: 'Cheesecake', qty: 3, price: 480 },
    ],
  },
  {
    id: 't11', number: 'B1', section: 'Bar', status: 'seated', waiterId: 'w4', seats: 2, guests: 2,
    seatedMins: 9, lastChangeMins: 9, x: 54, y: 72,
    items: [],
  },
  {
    id: 't12', number: 'B2', section: 'Bar', status: 'empty', waiterId: null, seats: 2, guests: 0,
    seatedMins: null, lastChangeMins: 2, x: 74, y: 72,
    items: [],
  },
];

const ALERTS: Alert[] = [
  { id: 'a1', type: 'Bill', message: 'Table V2 requested the bill 18 min ago — still open', waiterId: 'w3', tableId: 't10' },
  { id: 'a2', type: 'Kitchen', message: 'Kitchen delay flag on T2 order — 4 min over target', waiterId: 'w1', tableId: 't2' },
  { id: 'a3', type: 'Cleaning', message: 'Table T6 needs cleaning for 16 min — guests waiting to seat', waiterId: 'w1', tableId: 't6' },
];

const SHIFTS = [
  { name: 'Ahmed Khan', in: '11:00', out: '20:00', status: 'Clocked In' },
  { name: 'Nadia Perveen', in: '10:30', out: '19:30', status: 'Clocked In' },
  { name: 'Owais Zafar', in: '12:00', out: '21:00', status: 'On Break' },
  { name: 'Hassan Raza', in: '09:00', out: '17:00', status: 'Clocked Out' },
];

/* ============================ Status styling ============================ */

const STATUS_META: Record<WaiterStatus, { label: string; dot: string; chip: string }> = {
  clocked_in: { label: 'Clocked In', dot: 'bg-emerald-500', chip: 'bg-emerald-50 text-emerald-700' },
  on_break: { label: 'On Break', dot: 'bg-purple-500', chip: 'bg-purple-50 text-purple-700' },
  clocked_out: { label: 'Clocked Out', dot: 'bg-gray-400', chip: 'bg-gray-100 text-gray-600' },
};

const APP_STATUS_META: Record<AppStatus, { label: string; cls: string }> = {
  logged_in: { label: 'Logged In', cls: 'bg-emerald-50 text-emerald-700' },
  not_logged_in: { label: 'Not Logged In', cls: 'bg-gray-100 text-gray-500' },
  stale: { label: 'Stale', cls: 'bg-amber-50 text-amber-700' },
};

const TABLE_STATUS_META: Record<
  TableStatus,
  { label: string; dot: string; fill: string; border: string; text: string; attention?: boolean }
> = {
  empty: { label: 'Empty', dot: 'bg-gray-400', fill: 'bg-gray-100', border: 'border-gray-300', text: 'text-gray-600' },
  seated: { label: 'Seated', dot: 'bg-blue-500', fill: 'bg-blue-50', border: 'border-blue-400', text: 'text-blue-700' },
  order_sent: { label: 'Order Sent', dot: 'bg-amber-500', fill: 'bg-amber-50', border: 'border-amber-400', text: 'text-amber-700' },
  served: { label: 'Served', dot: 'bg-emerald-500', fill: 'bg-emerald-50', border: 'border-emerald-400', text: 'text-emerald-700' },
  bill_requested: { label: 'Bill Requested', dot: 'bg-orange-500', fill: 'bg-orange-50', border: 'border-orange-500', text: 'text-orange-700', attention: true },
  paid: { label: 'Paid', dot: 'bg-indigo-500', fill: 'bg-indigo-50', border: 'border-indigo-400', text: 'text-indigo-700' },
  needs_cleaning: { label: 'Needs Cleaning', dot: 'bg-red-500', fill: 'bg-red-50', border: 'border-red-500', text: 'text-red-700', attention: true },
};

function needsAttention(status: TableStatus) {
  return TABLE_STATUS_META[status].attention === true;
}

function initials(name: string) {
  return name.split(' ').map((p) => p[0]).slice(0, 2).join('');
}

function rupees(n: number) {
  return getCurrency().symbol + ' ' + n.toLocaleString('en-PK');
}

/**
 * Floor-plan tile footprint by seat capacity. Small parties (2-tops) render as
 * compact squares, mid-size tables grow to bigger squares, and large tables
 * (6+ / 8+) become wide rectangles — mirroring real table proportions so the
 * plan reads like an actual dining room rather than a uniform grid.
 */
function tableTileSize(seats: number): string {
  if (seats <= 2) return 'h-[86px] w-[86px]';
  if (seats <= 4) return 'h-[104px] w-[104px]';
  if (seats <= 6) return 'h-[104px] w-[136px]';
  return 'h-[112px] w-[168px]';
}

/* ============================== Component =============================== */

type StatusFilter = 'all' | WaiterStatus;
type SortKey = 'tables' | 'rating' | 'today' | 'status';
type BottomSection = 'board' | 'alerts' | 'shifts' | 'earnings' | 'performance' | 'sections';
type Selection = { type: 'waiter'; id: string } | { type: 'table'; id: string } | null;

// Configurable threshold: a table waiting for attention longer than this pulses.
const ATTENTION_THRESHOLD_MINS = 10;

export default function WaiterConsole() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sectionFilter, setSectionFilter] = useState<string>('All');
  const [sortKey, setSortKey] = useState<SortKey>('tables');
  const [showTipsInline, setShowTipsInline] = useState(true);
  const [floorSectionFilter, setFloorSectionFilter] = useState<string>('All');
  const [onlyAttention, setOnlyAttention] = useState(false);

  const [selection, setSelection] = useState<Selection>({ type: 'waiter', id: 'w1' });
  const [openSections, setOpenSections] = useState<string[]>(['status', 'summary']);

  const [alertsOpen, setAlertsOpen] = useState(false);
  const [mobileDetail, setMobileDetail] = useState(false);
  const [bottomSection, setBottomSection] = useState<BottomSection | null>(null);

  const [addWaiterOpen, setAddWaiterOpen] = useState(false);
  const [addTableOpen, setAddTableOpen] = useState(false);
  const [board, setBoard] = useState<RestaurantTable[]>(TABLES);
  const [dragId, setDragId] = useState<string | null>(null);

  // Admin-managed areas (sections / floors). Editable from the "Areas" panel.
  const [sections, setSections] = useState<string[]>(DEFAULT_SECTIONS);

  // Admin-managed roster. Seeded from the demo data, then fully controllable:
  // the Add Waiter flow appends real records here so new hires show up
  // everywhere on the screen instead of being thrown away after the modal.
  const [waiterList, setWaiterList] = useState<Waiter[]>(WAITERS);

  // Admin-managed waiter → section assignment. Seeded from each waiter's default
  // section, then fully controllable from the "Areas" panel dropdowns so the
  // admin decides who works each floor. This override drives the whole screen.
  const [waiterSections, setWaiterSections] = useState<Record<string, string>>(
    () => Object.fromEntries(WAITERS.map((w) => [w.id, w.section])),
  );

  // Effective waiter list — same records, but section reflects admin overrides.
  const waiters = useMemo(
    () => waiterList.map((w) => ({ ...w, section: waiterSections[w.id] ?? w.section })),
    [waiterList, waiterSections],
  );

  const assignWaiterSection = (waiterId: string, section: string) =>
    setWaiterSections((prev) => ({ ...prev, [waiterId]: section }));

  // Admin: add a freshly-created waiter to the live roster.
  const addWaiter = (data: {
    name: string; phone: string; cnic: string; section: string; staffId: string; username: string;
  }) => {
    const id = 'w' + Date.now();
    setWaiterList((prev) => [
      ...prev,
      {
        id, staffId: data.staffId, username: data.username, phone: data.phone, cnic: data.cnic,
        appStatus: 'not_logged_in', canRide: false, name: data.name, status: 'clocked_out',
        section: data.section, rating: 0, ratings: 0, tablesServing: 0, tablesToday: 0,
        ordersToday: 0, tipsToday: 0, avgServiceMins: 0, shiftMins: 0, attentivenessScore: 0,
      },
    ]);
    setWaiterSections((prev) => ({ ...prev, [id]: data.section }));
  };

  const addSection = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setSections((prev) =>
      prev.some((s) => s.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, clean],
    );
  };
  const renameSection = (oldName: string, name: string) => {
    const clean = name.trim();
    if (!clean || clean === oldName) return;
    if (sections.some((s) => s.toLowerCase() === clean.toLowerCase())) return;
    setSections((prev) => prev.map((s) => (s === oldName ? clean : s)));
    // Keep tables, waiters + filters pointing at the renamed area.
    setBoard((prev) => prev.map((t) => (t.section === oldName ? { ...t, section: clean } : t)));
    setWaiterSections((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([id, s]) => [id, s === oldName ? clean : s]),
      ),
    );
    setSectionFilter((f) => (f === oldName ? clean : f));
    setFloorSectionFilter((f) => (f === oldName ? clean : f));
  };
  const removeSection = (name: string) => {
    if (sections.length <= 1) return;
    const fallback = sections.find((s) => s !== name) ?? name;
    setSections((prev) => prev.filter((s) => s !== name));
    // Move any tables/waiters in the removed area to the first remaining area.
    setBoard((prev) => prev.map((t) => (t.section === name ? { ...t, section: fallback } : t)));
    setWaiterSections((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([id, s]) => [id, s === name ? fallback : s]),
      ),
    );
    setSectionFilter((f) => (f === name ? 'All' : f));
    setFloorSectionFilter((f) => (f === name ? 'All' : f));
  };

  const selectedWaiter =
    selection?.type === 'waiter' ? waiters.find((w) => w.id === selection.id) ?? null : null;
  const selectedTable =
    selection?.type === 'table' ? board.find((t) => t.id === selection.id) ?? null : null;

  /* ------------------------------ Derived ------------------------------ */

  const filteredWaiters = useMemo(() => {
    let list = waiters.filter((w) => {
      if (statusFilter !== 'all' && w.status !== statusFilter) return false;
      if (sectionFilter !== 'All' && w.section !== sectionFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchesWaiter =
          w.name.toLowerCase().includes(q) || w.phone.toLowerCase().includes(q);
        const matchesTable = board.some(
          (t) => t.waiterId === w.id && t.number.toLowerCase().includes(q),
        );
        if (!matchesWaiter && !matchesTable) return false;
      }
      return true;
    });
    list = [...list].sort((a, b) => {
      switch (sortKey) {
        case 'rating': return b.rating - a.rating;
        case 'today': return b.tablesToday - a.tablesToday;
        case 'status': return a.status.localeCompare(b.status);
        default: return b.tablesServing - a.tablesServing;
      }
    });
    return list;
  }, [waiters, statusFilter, sectionFilter, search, sortKey, board]);

  const floorTables = useMemo(
    () =>
      board.filter((t) => {
        if (floorSectionFilter !== 'All' && t.section !== floorSectionFilter) return false;
        if (onlyAttention && !needsAttention(t.status)) return false;
        return true;
      }),
    [board, floorSectionFilter, onlyAttention],
  );

  const counters = useMemo(() => {
    const onShift = waiters.filter((w) => w.status === 'clocked_in' || w.status === 'on_break').length;
    const occupied = board.filter((t) => t.status !== 'empty' && t.status !== 'needs_cleaning').length;
    const attention = board.filter((t) => needsAttention(t.status));
    const overThreshold = attention.some((t) => t.lastChangeMins > ATTENTION_THRESHOLD_MINS);
    return { onShift, occupied, attention: attention.length, overThreshold };
  }, [waiters, board]);

  const statusCounts = useMemo(
    () => ({
      all: waiters.length,
      clocked_in: waiters.filter((w) => w.status === 'clocked_in').length,
      on_break: waiters.filter((w) => w.status === 'on_break').length,
      clocked_out: waiters.filter((w) => w.status === 'clocked_out').length,
    }),
    [waiters],
  );

  const toggleSection = (id: string) =>
    setOpenSections((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));

  const selectWaiter = (id: string) => {
    setSelection({ type: 'waiter', id });
    setAlertsOpen(false);
    setMobileDetail(true);
  };
  const selectTable = (id: string) => {
    setSelection({ type: 'table', id });
    setAlertsOpen(false);
    setMobileDetail(true);
  };

  // "View Section": jump the floor plan to a waiter's section + select them.
  const viewSection = (w: Waiter) => {
    setFloorSectionFilter(w.section);
    selectWaiter(w.id);
  };

  // Tables assigned to the currently-selected waiter (highlighted on the floor).
  const highlightedTableIds = useMemo(() => {
    if (selection?.type === 'waiter') {
      return new Set(board.filter((t) => t.waiterId === selection.id).map((t) => t.id));
    }
    if (selection?.type === 'table') return new Set([selection.id]);
    return new Set<string>();
  }, [selection, board]);

  // Table quick actions (right panel) — mutate local board state.
  const setTableStatus = (id: string, status: TableStatus) =>
    setBoard((prev) => prev.map((t) => (t.id === id ? { ...t, status, lastChangeMins: 0 } : t)));
  const reassignTable = (id: string, waiterId: string) =>
    setBoard((prev) => prev.map((t) => (t.id === id ? { ...t, waiterId } : t)));

  // Admin: create / edit / delete tables — the floor plan is fully managed.
  const addTable = (data: { number: string; section: string; seats: number; waiterId: string | null }) => {
    const id = 't' + Date.now();
    setBoard((prev) => [
      ...prev,
      {
        id, number: data.number.trim(), section: data.section, status: 'empty',
        waiterId: data.waiterId, seats: data.seats, guests: 0, seatedMins: null,
        lastChangeMins: 0, items: [], x: 0, y: 0,
      },
    ]);
    setSelection({ type: 'table', id });
  };
  const updateTable = (
    id: string,
    patch: Partial<Pick<RestaurantTable, 'number' | 'section' | 'seats'>>,
  ) => setBoard((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const deleteTable = (id: string) => {
    setBoard((prev) => prev.filter((t) => t.id !== id));
    setSelection((prev) => (prev?.type === 'table' && prev.id === id ? null : prev));
    setMobileDetail(false);
  };

  /* ------------------------------- Render ------------------------------ */

  const rightPanelContent = alertsOpen ? (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-gray-100 p-3">
        <div className="flex items-center gap-1.5 text-sm font-bold">
          <Bell className="h-4 w-4" /> Active Alerts
        </div>
        <button onClick={() => setAlertsOpen(false)} aria-label="Close alerts"><X className="h-4 w-4 text-gray-400" /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {ALERTS.map((a) => (
          <AlertRow
            key={a.id}
            alert={a}
            onJump={() => { if (a.tableId) selectTable(a.tableId); else if (a.waiterId) selectWaiter(a.waiterId); }}
          />
        ))}
      </div>
    </div>
  ) : selectedTable ? (
    <TableDetail
      table={selectedTable}
      waiters={waiters}
      sections={sections}
      onClose={() => { setSelection(null); setMobileDetail(false); }}
      onReassign={(wid) => reassignTable(selectedTable.id, wid)}
      onBill={() => setTableStatus(selectedTable.id, 'bill_requested')}
      onClear={() => setTableStatus(selectedTable.id, 'empty')}
      onSelectWaiter={selectWaiter}
      onUpdate={(patch) => updateTable(selectedTable.id, patch)}
      onDelete={() => deleteTable(selectedTable.id)}
    />
  ) : selectedWaiter ? (
    <WaiterDetail
      waiter={selectedWaiter}
      tablesServing={board.filter((t) => t.waiterId === selectedWaiter.id)}
      openSections={openSections}
      onToggle={toggleSection}
      onClose={() => { setSelection(null); setMobileDetail(false); }}
      sections={sections}
      onAddSection={addSection}
      onAssignWaiterSection={assignWaiterSection}
    />
  ) : (
    <EmptyPanel />
  );

  return (
    <div className="flex h-[calc(100vh-8.5rem)] min-h-[600px] flex-col gap-3">
      {/* ============================ TOP BAR ============================ */}
      <TopBar
        search={search}
        onSearch={setSearch}
        statusFilter={statusFilter}
        onStatusFilter={setStatusFilter}
        sectionFilter={sectionFilter}
        onSectionFilter={setSectionFilter}
        sections={sections}
        counters={counters}
        statusCounts={statusCounts}
        alertCount={ALERTS.length}
        onOpenAlerts={() => { setAlertsOpen((v) => !v); setMobileDetail(true); }}
        onAddWaiter={() => setAddWaiterOpen(true)}
      />

      {/* ====================== 3-ZONE WORK AREA ======================= */}
      <div className="flex min-h-0 flex-1 gap-3">
        {/* -------------------- LEFT: Waiter list -------------------- */}
        <aside className="hidden w-64 shrink-0 flex-col rounded-xl border border-gray-200 bg-white md:flex">
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 p-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-500">
              <Users className="h-3.5 w-3.5" />
              Waiters ({filteredWaiters.length})
            </div>
            <select
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              className="rounded-md border border-gray-200 bg-white px-1.5 py-1 text-[11px] font-medium text-gray-700 focus:outline-none"
              aria-label="Sort waiters"
            >
              <option value="tables">Serving</option>
              <option value="rating">Rating</option>
              <option value="today">Today</option>
              <option value="status">Status</option>
            </select>
          </div>
          <label className="flex cursor-pointer items-center justify-between gap-2 border-b border-gray-100 px-2.5 py-1.5 text-[11px] font-medium text-gray-500">
            Show tips
            <input type="checkbox" checked={showTipsInline} onChange={(e) => setShowTipsInline(e.target.checked)} className="accent-black" />
          </label>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5 scrollbar-hide">
            {filteredWaiters.map((w) => (
              <WaiterCard
                key={w.id}
                waiter={w}
                active={selection?.type === 'waiter' && selection.id === w.id}
                showTips={showTipsInline}
                onSelect={() => selectWaiter(w.id)}
                onViewSection={() => viewSection(w)}
              />
            ))}
            {filteredWaiters.length === 0 && (
              <p className="px-2 py-8 text-center text-xs text-gray-400">No waiters match these filters.</p>
            )}
          </div>
        </aside>

        {/* --------------------- CENTER: Floor plan -------------------- */}
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white">
          {/* Toolbar: title + section filter + attention toggle */}
          <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-gray-800">
              <LayoutGrid className="h-4 w-4" /> Floor Plan
            </div>
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-500">
              {floorTables.length} tables
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              <div className="relative">
                <select
                  value={floorSectionFilter}
                  onChange={(e) => setFloorSectionFilter(e.target.value)}
                  className="appearance-none rounded-lg border border-gray-200 bg-white py-1.5 pl-2.5 pr-7 text-[11px] font-semibold text-gray-700 shadow-sm focus:outline-none"
                  aria-label="Filter floor by section"
                >
                  <option value="All">All areas</option>
                  {sections.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
              </div>
              <button
                type="button"
                onClick={() => setOnlyAttention((v) => !v)}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold shadow-sm transition-colors ${
                  onlyAttention ? 'bg-black text-white' : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                }`}
              >
                {onlyAttention ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                Needs attention
                {counters.attention > 0 && (
                  <span className={`tabular-nums rounded-full px-1.5 text-[9px] font-bold ${onlyAttention ? 'bg-white text-black' : counters.overThreshold ? 'bg-red-500 text-white' : 'bg-orange-500 text-white'}`}>
                    {counters.attention}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setAddTableOpen(true)}
                className="flex items-center gap-1.5 rounded-lg bg-black px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-gray-900"
              >
                <Plus className="h-3.5 w-3.5" /> Add Table
              </button>
            </div>
            {/* Status legend */}
            <div className="flex w-full flex-wrap items-center gap-1.5">
              {(Object.keys(TABLE_STATUS_META) as TableStatus[])
                .filter((s) => s !== 'paid')
                .map((s) => (
                  <span
                    key={s}
                    className="flex items-center gap-1 rounded-full bg-gray-50 px-2 py-0.5 text-[10px] font-semibold text-gray-600"
                  >
                    <span className={`h-2 w-2 rounded-full ${TABLE_STATUS_META[s].dot}`} />
                    {TABLE_STATUS_META[s].label}
                  </span>
                ))}
            </div>
          </div>

          {/* Section-organized floor */}
          <FloorPlan
            tables={floorTables}
            highlighted={highlightedTableIds}
            selectedId={selectedTable?.id ?? null}
            onSelectTable={selectTable}
            activeSection={floorSectionFilter}
            sections={sections}
          />
        </section>

        {/* ------------- RIGHT: Unified detail ------------- */}
        <aside className="relative hidden w-72 shrink-0 flex-col rounded-xl border border-gray-200 bg-white lg:flex">
          {rightPanelContent}
        </aside>
      </div>

      {/* Slide-over detail drawer for < lg screens */}
      {mobileDetail && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            className="absolute inset-0 bg-black/30"
            aria-label="Close panel"
            onClick={() => { setMobileDetail(false); setAlertsOpen(false); }}
          />
          <aside className="absolute inset-y-0 right-0 flex w-[19rem] max-w-[86vw] flex-col border-l border-gray-200 bg-white shadow-xl">
            {rightPanelContent}
          </aside>
        </div>
      )}

      {/* Floating "Details" opener for < lg screens */}
      <button
        type="button"
        onClick={() => setMobileDetail(true)}
        className="fixed bottom-20 right-4 z-30 flex items-center gap-1.5 rounded-full bg-black px-3.5 py-2 text-xs font-semibold text-white shadow-lg lg:hidden"
      >
        <ReceiptText className="h-3.5 w-3.5" />
        {selectedTable ? selectedTable.number : selectedWaiter ? selectedWaiter.name.split(' ')[0] : 'Detail'}
      </button>

      {/* ========================= BOTTOM DOCK ========================= */}
      <BottomDock
        active={bottomSection}
        onToggle={(s) => setBottomSection((prev) => (prev === s ? null : s))}
        board={board}
        setBoard={setBoard}
        dragId={dragId}
        setDragId={setDragId}
        onJumpWaiter={selectWaiter}
        onJumpTable={selectTable}
        sections={sections}
        waiters={waiters}
        onAddSection={addSection}
        onRenameSection={renameSection}
        onRemoveSection={removeSection}
        onAssignWaiterSection={assignWaiterSection}
      />

      {/* ======================= Add Waiter modal ====================== */}
      {addWaiterOpen && (
        <AddWaiterModal
          onClose={() => setAddWaiterOpen(false)}
          sections={sections}
          onCreate={addWaiter}
        />
      )}

      {/* ======================= Add Table modal ======================= */}
      {addTableOpen && (
        <AddTableModal
          onClose={() => setAddTableOpen(false)}
          sections={sections}
          waiters={waiters}
          existingNumbers={board.map((t) => t.number.toLowerCase())}
          onCreate={addTable}
        />
      )}
    </div>
  );
}

/* ============================== Top bar ================================ */

function TopBar({
  search, onSearch, statusFilter, onStatusFilter, sectionFilter, onSectionFilter, sections,
  counters, statusCounts, alertCount, onOpenAlerts, onAddWaiter,
}: {
  search: string; onSearch: (v: string) => void;
  statusFilter: StatusFilter; onStatusFilter: (v: StatusFilter) => void;
  sectionFilter: string; onSectionFilter: (v: string) => void;
  sections: string[];
  counters: { onShift: number; occupied: number; attention: number; overThreshold: boolean };
  statusCounts: { all: number; clocked_in: number; on_break: number; clocked_out: number };
  alertCount: number; onOpenAlerts: () => void; onAddWaiter: () => void;
}) {
  const chips: { id: StatusFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: statusCounts.all },
    { id: 'clocked_in', label: 'Clocked In', count: statusCounts.clocked_in },
    { id: 'on_break', label: 'On Break', count: statusCounts.on_break },
    { id: 'clocked_out', label: 'Clocked Out', count: statusCounts.clocked_out },
  ];
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
      {/* Search */}
      <div className="relative w-full max-w-[220px]">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
        <input
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search waiter, phone or table no."
          className="w-full rounded-lg border border-gray-200 bg-gray-50 py-1.5 pl-8 pr-2.5 text-xs text-gray-800 placeholder:text-gray-400 focus:border-gray-300 focus:bg-white focus:outline-none"
        />
      </div>

      {/* Status filter chips (each with live count) */}
      <div className="flex items-center gap-1">
        {chips.map((c) => {
          const on = statusFilter === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onStatusFilter(c.id)}
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                on ? 'bg-black text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {c.label}
              <span className={`tabular-nums rounded-full px-1.5 text-[9px] font-bold ${on ? 'bg-white text-black' : 'bg-white text-gray-500'}`}>
                {c.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Section dropdown */}
      <div className="relative">
        <select
          value={sectionFilter}
          onChange={(e) => onSectionFilter(e.target.value)}
          className="appearance-none rounded-lg border border-gray-200 bg-white py-1.5 pl-2.5 pr-7 text-[11px] font-semibold text-gray-700 focus:outline-none"
          aria-label="Filter by area"
        >
          <option value="All">All areas</option>
          {sections.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
      </div>

      {/* Live counters */}
      <div className="ml-auto flex items-center gap-2 text-[11px] font-medium text-gray-500">
        <span className="tabular-nums">{counters.onShift} on shift</span>
        <span className="text-gray-300">·</span>
        <span className="tabular-nums">{counters.occupied} occupied</span>
        <span className="text-gray-300">·</span>
        <span className={`flex items-center gap-1 tabular-nums font-semibold ${counters.attention > 0 ? (counters.overThreshold ? 'text-red-600' : 'text-orange-600') : 'text-gray-700'}`}>
          {counters.overThreshold && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" />}
          {counters.attention} need attention
        </span>
      </div>

      {/* Add waiter */}
      <button
        type="button"
        onClick={onAddWaiter}
        className="flex items-center gap-1.5 rounded-lg bg-black px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-gray-900"
      >
        <UserPlus className="h-3.5 w-3.5" /> Add Waiter
      </button>

      {/* Alerts bell */}
      <button type="button" onClick={onOpenAlerts} className="relative rounded-lg border border-gray-200 p-1.5 text-gray-600 hover:bg-gray-50" aria-label="Alerts">
        <Bell className="h-4 w-4" />
        {alertCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold text-white">
            {alertCount}
          </span>
        )}
      </button>
    </div>
  );
}

/* ============================ Waiter card =============================== */

function WaiterCard({
  waiter, active, showTips, onSelect, onViewSection,
}: {
  waiter: Waiter; active: boolean; showTips: boolean; onSelect: () => void; onViewSection: () => void;
}) {
  const meta = STATUS_META[waiter.status];
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
        active ? 'border-black bg-gray-50' : 'border-gray-200 bg-white hover:border-gray-300'
      }`}
    >
      <div className="flex items-start gap-2">
        <div className="relative">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gray-900 text-[11px] font-bold text-white">
            {initials(waiter.name)}
          </div>
          <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white ${meta.dot}`} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-1">
              <p className="truncate text-xs font-bold text-gray-900">{waiter.name}</p>
              {waiter.canRide && (
                <span
                  title="Also a rider (can_ride)"
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-600"
                >
                  <Bike className="h-2.5 w-2.5" />
                </span>
              )}
            </div>
            <span className="flex items-center gap-0.5 text-[10px] font-semibold text-amber-600">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />{waiter.rating}
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-gray-500">
            <MapPin className="h-3 w-3" />{waiter.section}
          </div>
          <div className="mt-1 flex items-center gap-1.5">
            <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${APP_STATUS_META[waiter.appStatus].cls}`}>
              {APP_STATUS_META[waiter.appStatus].label}
            </span>
          </div>
          <p className="mt-1 text-[11px] font-medium text-gray-700">
            {waiter.tablesServing} {waiter.tablesServing === 1 ? 'table' : 'tables'} serving
          </p>
          <p className="text-[10px] text-gray-500">{waiter.tablesToday} tables today</p>
          {showTips && (
            <p className="text-[10px] text-gray-400">Tips: {rupees(waiter.tipsToday)}</p>
          )}
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1">
        <MiniAction label="Call"><Phone className="h-3 w-3" /></MiniAction>
        <MiniAction label="Message"><MessageSquare className="h-3 w-3" /></MiniAction>
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => { e.stopPropagation(); onViewSection(); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onViewSection(); } }}
          className="ml-auto flex items-center gap-1 rounded-md bg-gray-900 px-2 py-1 text-[10px] font-semibold text-white transition-colors hover:bg-black"
        >
          <MapPin className="h-3 w-3" /> View Section
        </span>
      </div>
    </button>
  );
}

function MiniAction({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={(e) => e.stopPropagation()}
      className="flex items-center justify-center rounded-md border border-gray-200 px-2 py-1 text-gray-600 transition-colors hover:bg-gray-50"
      aria-label={label}
    >
      {children}
    </span>
  );
}

/* ============================ Floor plan ============================== */

function FloorPlan({
  tables, highlighted, selectedId, onSelectTable, activeSection, sections,
}: {
  tables: RestaurantTable[];
  highlighted: Set<string>;
  selectedId: string | null;
  onSelectTable: (id: string) => void;
  activeSection: string;
  sections: string[];
}) {
  // Which sections to render as zones (respecting the active filter).
  const sectionsToShow =
    activeSection === 'All' ? sections : sections.filter((s) => s === activeSection);

  if (tables.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#f6f8fa] dark:bg-[#171717]">
        <p className="rounded-lg bg-white px-4 py-2 text-xs font-medium text-gray-500 shadow-sm">
          No tables match this filter.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[#f6f8fa] dark:bg-[#171717] p-3 scrollbar-hide">
      {sectionsToShow.map((section) => {
        const sectionTables = tables.filter((t) => t.section === section);
        if (sectionTables.length === 0) return null;

        const occupied = sectionTables.filter((t) => t.status !== 'empty' && t.status !== 'needs_cleaning').length;
        const attentionCount = sectionTables.filter((t) => needsAttention(t.status)).length;
        const waiterCount = new Set(
          sectionTables.filter((t) => t.waiterId).map((t) => t.waiterId),
        ).size;

        return (
          <div key={section} className="rounded-xl border border-gray-200 bg-white">
            {/* Zone header */}
            <div className="flex items-center gap-2 border-b border-gray-100 px-3 py-2">
              <MapPin className="h-3.5 w-3.5 text-gray-400" />
              <span className="text-xs font-bold text-gray-800">{section}</span>
              <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-500">
                {sectionTables.length} tables
              </span>
              <div className="ml-auto flex items-center gap-2 text-[10px] font-medium text-gray-500">
                <span className="flex items-center gap-1"><Users className="h-3 w-3" />{waiterCount}</span>
                <span className="tabular-nums">{occupied} occupied</span>
                {attentionCount > 0 && (
                  <span className="flex items-center gap-1 rounded-full bg-orange-50 px-1.5 py-0.5 font-bold text-orange-600">
                    <AlertTriangle className="h-3 w-3" />{attentionCount}
                  </span>
                )}
              </div>
            </div>

            {/* Table grid — real floor-plan proportions: tiles are sized by
                seat capacity (small 2-tops = small squares, big tables = wide
                rectangles), and any table with an active order carries its own
                order tab (item count + running total) right on the tile. */}
            <div className="flex flex-wrap items-end gap-2.5 p-3">
              {sectionTables.map((t) => {
                const meta = TABLE_STATUS_META[t.status];
                const isHi = highlighted.has(t.id);
                const isSel = selectedId === t.id;
                const attention = needsAttention(t.status);
                const pulsing = attention && t.lastChangeMins > ATTENTION_THRESHOLD_MINS;
                const size = tableTileSize(t.seats);
                const orderCount = t.items.reduce((s, i) => s + i.qty, 0);
                const orderTotal = t.items.reduce((s, i) => s + i.qty * i.price, 0);
                const hasOrder = t.items.length > 0;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSelectTable(t.id)}
                    className={`relative flex flex-col justify-between rounded-lg border-2 p-2 text-left transition ${size} ${meta.fill} ${
                      isSel
                        ? 'border-black ring-2 ring-black ring-offset-1'
                        : isHi
                          ? 'border-black'
                          : meta.border
                    } hover:-translate-y-0.5 hover:shadow-md`}
                    aria-label={`Table ${t.number}, ${meta.label}, seats ${t.seats}${hasOrder ? `, order ${orderCount} items ${rupees(orderTotal)}` : ''}`}
                  >
                    {/* Header: number + live status dot */}
                    <div className="flex items-start justify-between">
                      <span className={`text-sm font-extrabold leading-none ${meta.text}`}>{t.number}</span>
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full border-2 border-white ${meta.dot} ${pulsing ? 'animate-pulse' : ''}`} />
                    </div>

                    {/* Seat pips — quick read of table capacity */}
                    <div className="flex flex-wrap gap-0.5">
                      {Array.from({ length: Math.min(t.seats, 8) }).map((_, i) => (
                        <span
                          key={i}
                          className={`h-1 w-1 rounded-full ${i < t.guests ? meta.dot : 'bg-black/15'}`}
                        />
                      ))}
                    </div>

                    {/* Order tab (only when the table has an active order) */}
                    {hasOrder ? (
                      <span className="flex w-full items-center gap-1 truncate rounded-md bg-white/80 px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-gray-800">
                        <ReceiptText className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{orderCount} · {rupees(orderTotal)}</span>
                      </span>
                    ) : (
                      <span className={`w-fit rounded-full bg-white/70 px-1.5 py-0.5 text-[9px] font-bold ${meta.text}`}>
                        {meta.label}
                      </span>
                    )}

                    {/* Footer: guests/seats + time since last change */}
                    <div className="flex items-center justify-between text-[9px] font-medium text-gray-500">
                      <span className="flex items-center gap-0.5">
                        <Users className="h-2.5 w-2.5" />{t.guests}/{t.seats}
                      </span>
                      <span className="flex items-center gap-0.5 tabular-nums">
                        <Clock className="h-2.5 w-2.5" />{t.lastChangeMins}m
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ============================ Waiter detail ============================ */

function WaiterAreaAssign({
  waiter, sections, onAddSection, onAssignWaiterSection, onDone,
}: {
  waiter: Waiter;
  sections: string[];
  onAddSection: (name: string) => void;
  onAssignWaiterSection: (waiterId: string, section: string) => void;
  onDone: () => void;
}) {
  const [newArea, setNewArea] = useState('');

  const assignExisting = (name: string) => {
    onAssignWaiterSection(waiter.id, name);
    onDone();
  };
  const createAndAssign = () => {
    const clean = newArea.trim();
    if (!clean) return;
    // Create the area if it does not exist yet, then assign this waiter to it.
    onAddSection(clean);
    const match = sections.find((s) => s.toLowerCase() === clean.toLowerCase()) ?? clean;
    onAssignWaiterSection(waiter.id, match);
    setNewArea('');
    onDone();
  };

  return (
    <div className="mt-2 rounded-lg border border-gray-200 bg-gray-50 p-2.5">
      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
        Assign {waiter.name.split(' ')[0]} to an area
      </p>

      {/* Existing areas — tap to assign */}
      <div className="flex flex-wrap gap-1">
        {sections.map((s) => {
          const active = s === waiter.section;
          return (
            <button
              key={s}
              type="button"
              onClick={() => assignExisting(s)}
              className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold transition-colors ${
                active
                  ? 'bg-black text-white'
                  : 'border border-gray-300 bg-white text-gray-700 hover:border-gray-400'
              }`}
            >
              <MapPin className="h-3 w-3" />{s}
              {active && <Check className="h-3 w-3" />}
            </button>
          );
        })}
      </div>

      {/* Type a brand-new area name and assign it */}
      <div className="mt-2 flex items-center gap-1.5">
        <input
          value={newArea}
          onChange={(e) => setNewArea(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) createAndAssign(); }}
          placeholder="New area name…"
          className="min-w-0 flex-1 rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
        />
        <button
          type="button"
          onClick={createAndAssign}
          disabled={!newArea.trim()}
          className={`flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors ${
            newArea.trim() ? 'bg-black hover:bg-gray-900' : 'cursor-not-allowed bg-gray-200 text-gray-400'
          }`}
        >
          <Plus className="h-3.5 w-3.5" /> Assign
        </button>
      </div>
    </div>
  );
}

function WaiterDetail({
  waiter, tablesServing, openSections, onToggle, onClose,
  sections, onAddSection, onAssignWaiterSection,
}: {
  waiter: Waiter; tablesServing: RestaurantTable[]; openSections: string[]; onToggle: (id: string) => void; onClose: () => void;
  sections: string[];
  onAddSection: (name: string) => void;
  onAssignWaiterSection: (waiterId: string, section: string) => void;
}) {
  const meta = STATUS_META[waiter.status];
  const hrs = Math.floor(waiter.shiftMins / 60);
  const mins = waiter.shiftMins % 60;
  const [areaOpen, setAreaOpen] = useState(false);
  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="border-b border-gray-100 p-3">
        <div className="flex items-start gap-2.5">
          <div className="relative">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-gray-900 text-sm font-bold text-white">
              {initials(waiter.name)}
            </div>
            <span className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white ${meta.dot}`} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between">
              <div className="flex min-w-0 items-center gap-1.5">
                <p className="truncate text-sm font-bold">{waiter.name}</p>
                {waiter.canRide && (
                  <span
                    title="Also a rider (can_ride)"
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-600"
                  >
                    <Bike className="h-2.5 w-2.5" />
                  </span>
                )}
              </div>
              <button onClick={onClose} aria-label="Close detail"><X className="h-4 w-4 text-gray-400" /></button>
            </div>
            <p className="flex items-center gap-1 text-[11px] text-amber-600">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />{waiter.rating} ({waiter.ratings} ratings)
            </p>
            <p className="mt-0.5 flex items-center gap-1 text-[11px] text-gray-500">
              <MapPin className="h-3 w-3" />{waiter.section} · {meta.label}
            </p>
          </div>
        </div>
        <div className="mt-2.5 grid grid-cols-3 gap-1.5">
          <DetailBtn><Phone className="h-3 w-3" /> Call</DetailBtn>
          <DetailBtn><MessageSquare className="h-3 w-3" /> Message</DetailBtn>
          <DetailBtn primary onClick={() => setAreaOpen((v) => !v)}>
            <MapPin className="h-3 w-3" /> Set Area
          </DetailBtn>
        </div>

        {/* Assign this waiter to an area — pick existing or type a new one */}
        {areaOpen && (
          <WaiterAreaAssign
            waiter={waiter}
            sections={sections}
            onAddSection={onAddSection}
            onAssignWaiterSection={onAssignWaiterSection}
            onDone={() => setAreaOpen(false)}
          />
        )}
      </div>

      {/* Accordion sections */}
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-hide">
        <Section id="status" title="Live Status" open={openSections.includes('status')} onToggle={onToggle} defaultDot={meta.dot}>
          {waiter.status === 'clocked_out' ? (
            <p className="text-[11px] text-gray-500">Clocked out — not currently serving.</p>
          ) : (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-gray-800">
                Serving {tablesServing.length} {tablesServing.length === 1 ? 'table' : 'tables'} · shift {hrs}h {mins}m
              </p>
              <div className="flex flex-wrap gap-1">
                {tablesServing.map((t) => {
                  const tm = TABLE_STATUS_META[t.status];
                  return (
                    <span key={t.id} className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${tm.fill} ${tm.text}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${tm.dot}`} />{t.number}
                    </span>
                  );
                })}
                {tablesServing.length === 0 && <span className="text-[11px] text-gray-400">No tables assigned right now.</span>}
              </div>
            </div>
          )}
        </Section>

        <Section id="summary" title="Today's Summary" open={openSections.includes('summary')} onToggle={onToggle}>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <Stat label="Tables served" value={`${waiter.tablesToday}`} />
            <Stat label="Orders taken" value={`${waiter.ordersToday}`} />
            <Stat label="Avg service" value={`${waiter.avgServiceMins} min`} />
            <Stat label="Tips" value={rupees(waiter.tipsToday)} />
          </div>
        </Section>

        <Section id="history" title="Order History" open={openSections.includes('history')} onToggle={onToggle}>
          <ul className="space-y-1.5 text-[11px] text-gray-600">
            <li className="flex justify-between"><span>#T4 · Main Hall</span><span className="text-gray-400">paid · {getCurrency().symbol} 3,320</span></li>
            <li className="flex justify-between"><span>#T3 · Main Hall</span><span className="text-gray-400">paid · {getCurrency().symbol} 1,800</span></li>
            <li className="flex justify-between"><span>#P2 · Terrace</span><span className="text-gray-400">paid · {getCurrency().symbol} 2,720</span></li>
          </ul>
        </Section>

        <Section id="performance" title="Performance" open={openSections.includes('performance')} onToggle={onToggle}>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <Stat label="Attentiveness" value={`${waiter.attentivenessScore}%`} />
            <Stat label="Avg service" value={`${waiter.avgServiceMins} min`} />
            <Stat label="Avg rating" value={`${waiter.rating}`} />
            <Stat label="Tables/hr" value={`${(waiter.tablesToday / 8).toFixed(1)}`} />
          </div>
        </Section>

        <Section id="earnings" title="Earnings & Payouts" open={openSections.includes('earnings')} onToggle={onToggle}>
          <div className="space-y-1.5 text-[11px] text-gray-600">
            <div className="flex justify-between"><span>Tips today</span><span className="font-semibold text-gray-800">{rupees(waiter.tipsToday)}</span></div>
            <div className="flex justify-between"><span>Tips this week</span><span className="font-semibold text-gray-800">{rupees(waiter.tipsToday * 6)}</span></div>
            <div className="flex justify-between"><span>Pool share (pending)</span><span className="font-semibold text-amber-600">{rupees(Math.round(waiter.tipsToday * 0.35))}</span></div>
          </div>
        </Section>

        <Section id="documents" title="Documents" open={openSections.includes('documents')} onToggle={onToggle}>
          <ul className="space-y-1.5 text-[11px] text-gray-600">
            <li className="flex justify-between"><span>CNIC</span><span className="text-emerald-600">Verified</span></li>
            <li className="flex justify-between"><span>Food handling cert.</span><span className="text-emerald-600">Verified</span></li>
            <li className="flex justify-between"><span>Contract</span><span className="text-amber-600">Renewal due</span></li>
          </ul>
        </Section>

        <Section id="account" title="Account & Credentials" open={openSections.includes('account')} onToggle={onToggle}>
          <div className="space-y-2 text-[11px] text-gray-600">
            <div className="flex justify-between"><span>Staff ID</span><span className="font-mono font-semibold text-gray-800">{waiter.staffId}</span></div>
            <div className="flex justify-between"><span>Username</span><span className="font-mono font-semibold text-gray-800">{waiter.username}</span></div>
            <div className="flex items-center justify-between">
              <span>Capabilities</span>
              <span className="flex items-center gap-1">
                <span className="rounded-full bg-orange-50 px-1.5 py-0.5 text-[9px] font-semibold text-orange-700">Waiter</span>
                {waiter.canRide && <span className="rounded-full bg-blue-50 px-1.5 py-0.5 text-[9px] font-semibold text-blue-700">Rider</span>}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>App status</span>
              <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${APP_STATUS_META[waiter.appStatus].cls}`}>
                {APP_STATUS_META[waiter.appStatus].label}
              </span>
            </div>
            <div className="mt-1 grid grid-cols-2 gap-1.5">
              <button type="button" className="flex items-center justify-center gap-1 rounded-md border border-gray-200 px-2 py-1.5 text-[11px] font-semibold text-gray-700 transition-colors hover:bg-gray-50">
                <KeyRound className="h-3 w-3" /> Reset Password
              </button>
              <button type="button" className="flex items-center justify-center gap-1 rounded-md border border-red-200 px-2 py-1.5 text-[11px] font-semibold text-red-600 transition-colors hover:bg-red-50">
                <LogOut className="h-3 w-3" /> Force Logout
              </button>
            </div>
          </div>
        </Section>

        <Section id="complaints" title="Complaints / Notes" open={openSections.includes('complaints')} onToggle={onToggle}>
          <p className="text-[11px] text-gray-500">No open complaints. Last note: &quot;Great upselling on desserts&quot; — 2 days ago.</p>
        </Section>

        <Section id="shift" title="Shift & Attendance" open={openSections.includes('shift')} onToggle={onToggle}>
          <div className="space-y-1.5 text-[11px] text-gray-600">
            <div className="flex justify-between"><span>Shift</span><span>11:00 – 20:00</span></div>
            <div className="flex justify-between"><span>Clocked in</span><span className="text-emerald-600">10:56</span></div>
            <div className="flex justify-between"><span>Breaks</span><span>1 · 15 min</span></div>
          </div>
        </Section>
      </div>
    </div>
  );
}

/* ============================ Table detail ============================ */

function TableDetail({
  table, waiters, sections, onClose, onReassign, onBill, onClear, onSelectWaiter, onUpdate, onDelete,
}: {
  table: RestaurantTable;
  waiters: Waiter[];
  sections: string[];
  onClose: () => void;
  onReassign: (waiterId: string) => void;
  onBill: () => void;
  onClear: () => void;
  onSelectWaiter: (id: string) => void;
  onUpdate: (patch: Partial<Pick<RestaurantTable, 'number' | 'section' | 'seats'>>) => void;
  onDelete: () => void;
}) {
  const meta = TABLE_STATUS_META[table.status];
  const waiter = waiters.find((w) => w.id === table.waiterId) ?? null;
  const total = table.items.reduce((sum, i) => sum + i.qty * i.price, 0);

  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [num, setNum] = useState(table.number);
  const [sec, setSec] = useState(table.section);
  const [seats, setSeats] = useState(String(table.seats));

  const beginEdit = () => {
    setNum(table.number);
    setSec(table.section);
    setSeats(String(table.seats));
    setEditing(true);
  };
  const saveEdit = () => {
    const seatCount = Math.max(1, parseInt(seats, 10) || table.seats);
    onUpdate({ number: num.trim() || table.number, section: sec, seats: seatCount });
    setEditing(false);
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="border-b border-gray-100 p-3">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2.5">
            <span className={`flex h-11 w-11 items-center justify-center rounded-xl border-2 ${meta.fill} ${meta.border} text-sm font-bold ${meta.text}`}>
              {table.number}
            </span>
            <div>
              <p className="text-sm font-bold">Table {table.number}</p>
              <p className="flex items-center gap-1 text-[11px] text-gray-500">
                <MapPin className="h-3 w-3" />{table.section} · {table.guests}/{table.seats} seats
              </p>
              <span className={`mt-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${meta.fill} ${meta.text}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />{meta.label}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={beginEdit}
              aria-label="Edit table"
              className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setConfirmDelete(true)}
              aria-label="Delete table"
              className="rounded p-1 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button onClick={onClose} aria-label="Close detail"><X className="h-4 w-4 text-gray-400" /></button>
          </div>
        </div>
        <div className="mt-2.5 flex items-center gap-3 text-[11px] text-gray-500">
          {table.seatedMins !== null && (
            <span className="flex items-center gap-1"><Clock className="h-3 w-3" />Seated {table.seatedMins}m ago</span>
          )}
          <span className="flex items-center gap-1"><Sparkles className="h-3 w-3" />Last change {table.lastChangeMins}m</span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-hide p-3">
        {/* Admin edit form */}
        {editing && (
          <div className="mb-3 rounded-lg border border-gray-200 bg-gray-50 p-2.5">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Edit table</p>
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2">
                <AddLabel>Table number / name</AddLabel>
                <input
                  value={num}
                  onChange={(e) => setNum(e.target.value)}
                  className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 focus:border-gray-400 focus:outline-none"
                />
              </div>
              <div>
                <AddLabel>Area / section</AddLabel>
                <select value={sec} onChange={(e) => setSec(e.target.value)} className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 focus:outline-none">
                  {sections.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <AddLabel>Seats</AddLabel>
                <input
                  type="number"
                  min={1}
                  value={seats}
                  onChange={(e) => setSeats(e.target.value)}
                  className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 focus:border-gray-400 focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-2 flex gap-1.5">
              <button type="button" onClick={saveEdit} className="flex-1 rounded-md bg-black py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-gray-900">Save</button>
              <button type="button" onClick={() => setEditing(false)} className="rounded-md border border-gray-200 px-3 py-1.5 text-[11px] font-semibold text-gray-600 transition-colors hover:bg-gray-50">Cancel</button>
            </div>
          </div>
        )}

        {/* Delete confirmation */}
        {confirmDelete && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-2.5">
            <p className="flex items-center gap-1.5 text-[11px] font-bold text-red-700">
              <Trash2 className="h-3.5 w-3.5" /> Delete Table {table.number}?
            </p>
            <p className="mt-1 text-[10px] text-red-600">This removes the table from the floor plan and board.</p>
            <div className="mt-2 flex gap-1.5">
              <button type="button" onClick={onDelete} className="flex-1 rounded-md bg-red-600 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-red-700">Delete</button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-md border border-red-200 px-3 py-1.5 text-[11px] font-semibold text-red-600 transition-colors hover:bg-red-100">Cancel</button>
            </div>
          </div>
        )}
        {/* Assigned waiter */}
        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-700">Assigned Waiter</p>
        {waiter ? (
          <button
            type="button"
            onClick={() => onSelectWaiter(waiter.id)}
            className="flex w-full items-center gap-2 rounded-lg border border-gray-200 p-2 text-left transition-colors hover:bg-gray-50"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-900 text-[10px] font-bold text-white">{initials(waiter.name)}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-gray-900">{waiter.name}</p>
              <p className="text-[10px] text-gray-500">{waiter.section} · {STATUS_META[waiter.status].label}</p>
            </div>
            <ChevronRight className="h-4 w-4 text-gray-400" />
          </button>
        ) : (
          <p className="rounded-lg border border-dashed border-gray-300 p-2 text-[11px] text-gray-400">No waiter assigned.</p>
        )}

        {/* Reassign */}
        <p className="mb-1 mt-3 text-[10px] font-semibold text-gray-600">Reassign to</p>
        <select
          value={table.waiterId ?? ''}
          onChange={(e) => onReassign(e.target.value)}
          className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 focus:outline-none"
        >
          <option value="" disabled>Select a waiter…</option>
          {waiters.filter((w) => w.status !== 'clocked_out').map((w) => (
            <option key={w.id} value={w.id}>{w.name} · {w.section}</option>
          ))}
        </select>

        {/* Current order */}
        <p className="mb-1.5 mt-4 text-[11px] font-bold uppercase tracking-wide text-gray-700">Current Order</p>
        {table.items.length > 0 ? (
          <div className="rounded-lg border border-gray-200">
            <ul className="divide-y divide-gray-100">
              {table.items.map((i) => (
                <li key={i.name} className="flex items-center justify-between px-2.5 py-1.5 text-[11px]">
                  <span className="text-gray-700">{i.qty}× {i.name}</span>
                  <span className="font-medium text-gray-900">{rupees(i.qty * i.price)}</span>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between border-t border-gray-200 bg-gray-50 px-2.5 py-1.5 text-[11px] font-bold">
              <span>Total</span><span>{rupees(total)}</span>
            </div>
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-gray-300 p-2 text-[11px] text-gray-400">
            {table.status === 'empty' ? 'Table is empty.' : table.status === 'needs_cleaning' ? 'Awaiting cleaning — no active order.' : 'No items sent to kitchen yet.'}
          </p>
        )}

        {/* Quick actions */}
        <div className="mt-4 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onBill}
            className="flex items-center justify-center gap-1 rounded-md border border-orange-200 bg-orange-50 px-2 py-2 text-[11px] font-semibold text-orange-700 transition-colors hover:bg-orange-100"
          >
            <ReceiptText className="h-3.5 w-3.5" /> Mark Bill Requested
          </button>
          <button
            type="button"
            onClick={onClear}
            className="flex items-center justify-center gap-1 rounded-md border border-gray-200 px-2 py-2 text-[11px] font-semibold text-gray-700 transition-colors hover:bg-gray-50"
          >
            <Sparkles className="h-3.5 w-3.5" /> Mark Cleared
          </button>
        </div>
      </div>
    </div>
  );
}

function EmptyPanel() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <ConciergeBell className="h-8 w-8 text-gray-300" />
      <p className="text-xs font-semibold text-gray-500">Select a waiter or a table</p>
      <p className="text-[11px] text-gray-400">Pick someone from the list or tap a table on the floor plan to see full details here.</p>
    </div>
  );
}

function Section({
  id, title, open, onToggle, children, defaultDot,
}: {
  id: string; title: string; open: boolean; onToggle: (id: string) => void; children: React.ReactNode; defaultDot?: string;
}) {
  return (
    <div className="border-b border-gray-100">
      <button
        type="button"
        onClick={() => onToggle(id)}
        className="flex w-full items-center justify-between px-3 py-2.5 text-left"
      >
        <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-700">
          {defaultDot && <span className={`h-1.5 w-1.5 rounded-full ${defaultDot}`} />}
          {title}
        </span>
        {open ? <ChevronDown className="h-3.5 w-3.5 text-gray-400" /> : <ChevronRight className="h-3.5 w-3.5 text-gray-400" />}
      </button>
      {open && <div className="px-3 pb-3">{children}</div>}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-gray-50 px-2 py-1.5">
      <p className="text-[10px] text-gray-400">{label}</p>
      <p className="text-xs font-bold text-gray-900">{value}</p>
    </div>
  );
}

function DetailBtn({ children, primary, onClick }: { children: React.ReactNode; primary?: boolean; onClick?: () => void }) {
  return (
  <button
  type="button"
  onClick={onClick}
  className={`flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors ${
  primary ? 'bg-black text-white hover:bg-gray-900' : 'border border-gray-200 text-gray-700 hover:bg-gray-50'
  }`}
  >
  {children}
  </button>
  );
  }

function AlertRow({ alert, onJump }: { alert: Alert; onJump: () => void }) {
  const tone: Record<Alert['type'], string> = {
    Bill: 'border-orange-200 bg-orange-50 text-orange-700',
    Kitchen: 'border-amber-200 bg-amber-50 text-amber-700',
    Cleaning: 'border-red-200 bg-red-50 text-red-700',
    Wait: 'border-blue-200 bg-blue-50 text-blue-700',
  };
  return (
    <div className={`rounded-lg border p-2.5 ${tone[alert.type]}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-bold">
        <AlertTriangle className="h-3.5 w-3.5" /> {alert.type}
      </div>
      <p className="mt-1 text-[11px]">{alert.message}</p>
      <div className="mt-2 flex gap-1.5">
        <button onClick={onJump} className="rounded-md bg-black px-2 py-1 text-[10px] font-semibold text-white">Go to table</button>
        <button className="rounded-md border border-current px-2 py-1 text-[10px] font-semibold">Resolve</button>
      </div>
    </div>
  );
}

/* ============================ Bottom dock ============================= */

const DOCK_CHIPS: { id: BottomSection; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
  { id: 'board', label: 'Table Board', icon: LayoutGrid },
  { id: 'alerts', label: 'Alerts', icon: Bell, badge: ALERTS.length },
  { id: 'shifts', label: 'Shifts', icon: Clock },
  { id: 'earnings', label: 'Earnings', icon: Wallet },
  { id: 'performance', label: 'Performance', icon: BarChart3 },
  { id: 'sections', label: 'Areas', icon: MapPin },
];

function BottomDock({
  active, onToggle, board, setBoard, dragId, setDragId, onJumpWaiter, onJumpTable,
  sections, waiters, onAddSection, onRenameSection, onRemoveSection, onAssignWaiterSection,
}: {
  active: BottomSection | null;
  onToggle: (s: BottomSection) => void;
  board: RestaurantTable[];
  setBoard: React.Dispatch<React.SetStateAction<RestaurantTable[]>>;
  dragId: string | null;
  setDragId: (id: string | null) => void;
  onJumpWaiter: (id: string) => void;
  onJumpTable: (id: string) => void;
  sections: string[];
  waiters: Waiter[];
  onAddSection: (name: string) => void;
  onRenameSection: (oldName: string, name: string) => void;
  onRemoveSection: (name: string) => void;
  onAssignWaiterSection: (waiterId: string, section: string) => void;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white">
      {/* Expanded panel (opens upward, above the chip strip) */}
      {active && (
        <div className="max-h-[240px] overflow-y-auto border-b border-gray-100 p-3 scrollbar-hide">
          {active === 'board' && <TableBoard cards={board} setCards={setBoard} dragId={dragId} setDragId={setDragId} onJumpTable={onJumpTable} />}
          {active === 'alerts' && (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ALERTS.map((a) => <AlertRow key={a.id} alert={a} onJump={() => a.tableId ? onJumpTable(a.tableId) : a.waiterId && onJumpWaiter(a.waiterId)} />)}
            </div>
          )}
          {active === 'shifts' && <ShiftsPanel />}
          {active === 'earnings' && <EarningsPanel />}
          {active === 'performance' && <PerformancePanel />}
          {active === 'sections' && (
            <SectionsPanel
              sections={sections}
              board={board}
              waiters={waiters}
              onAdd={onAddSection}
              onRename={onRenameSection}
              onRemove={onRemoveSection}
              onAssignWaiterSection={onAssignWaiterSection}
              onJumpWaiter={onJumpWaiter}
            />
          )}
        </div>
      )}

      {/* Chip strip */}
      <div className="flex flex-wrap items-center gap-1.5 p-2">
        {DOCK_CHIPS.map((c) => {
          const on = active === c.id;
          const Icon = c.icon;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onToggle(c.id)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                on ? 'bg-black text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {c.label}
              {c.badge ? (
                <span className={`rounded-full px-1.5 text-[9px] font-bold ${on ? 'bg-white text-black' : 'bg-red-500 text-white'}`}>{c.badge}</span>
              ) : null}
              {on ? <ChevronDown className="h-3 w-3" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const BOARD_COLS: { id: TableStatus; label: string }[] = [
  { id: 'empty', label: 'Empty' },
  { id: 'seated', label: 'Seated' },
  { id: 'order_sent', label: 'Order Sent' },
  { id: 'served', label: 'Served' },
  { id: 'bill_requested', label: 'Bill Requested' },
  { id: 'paid', label: 'Paid' },
  { id: 'needs_cleaning', label: 'Needs Cleaning' },
];

function TableBoard({
  cards, setCards, dragId, setDragId, onJumpTable,
}: {
  cards: RestaurantTable[];
  setCards: React.Dispatch<React.SetStateAction<RestaurantTable[]>>;
  dragId: string | null;
  setDragId: (id: string | null) => void;
  onJumpTable: (id: string) => void;
}) {
  const drop = (status: TableStatus) => {
    if (!dragId) return;
    setCards((prev) => prev.map((c) => (c.id === dragId ? { ...c, status, lastChangeMins: 0 } : c)));
    setDragId(null);
  };
  return (
    <div className="grid grid-cols-7 gap-2">
      {BOARD_COLS.map((col) => {
        const meta = TABLE_STATUS_META[col.id];
        return (
          <div
            key={col.id}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => drop(col.id)}
            className="rounded-lg bg-gray-50 p-1.5"
          >
            <p className="mb-1.5 flex items-center gap-1 px-1 text-[10px] font-bold uppercase tracking-wide text-gray-500">
              <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />{col.label}
            </p>
            <div className="space-y-1.5">
              {cards.filter((c) => c.status === col.id).map((c) => (
                <div
                  key={c.id}
                  draggable
                  onDragStart={() => setDragId(c.id)}
                  onDragEnd={() => setDragId(null)}
                  onClick={() => onJumpTable(c.id)}
                  className="cursor-grab rounded-md border border-gray-200 bg-white p-1.5 text-[10px] shadow-sm active:cursor-grabbing"
                >
                  <p className="font-bold text-gray-900">{c.number}</p>
                  <p className="text-gray-500">{c.section}</p>
                </div>
              ))}
            </div>
          </div>
        );
      })}
      <p className="col-span-7 pt-1 text-center text-[10px] font-medium text-gray-400">
        Updates automatically as the Staff App reports status changes — drag to override manually.
      </p>
    </div>
  );
}

function ShiftsPanel() {
  return (
    <table className="w-full text-[11px]">
      <thead>
        <tr className="text-left text-gray-400">
          <th className="pb-1.5 font-semibold">Waiter</th><th className="pb-1.5 font-semibold">In</th>
          <th className="pb-1.5 font-semibold">Out</th><th className="pb-1.5 font-semibold">Status</th>
        </tr>
      </thead>
      <tbody className="text-gray-700">
        {SHIFTS.map((s) => (
          <tr key={s.name} className="border-t border-gray-100">
            <td className="py-1.5 font-medium">{s.name}</td><td>{s.in}</td><td>{s.out}</td>
            <td>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                s.status === 'Clocked In' ? 'bg-emerald-50 text-emerald-700'
                : s.status === 'On Break' ? 'bg-purple-50 text-purple-700'
                : 'bg-gray-100 text-gray-500'
              }`}>{s.status}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EarningsPanel() {
  const pool = WAITERS.reduce((s, w) => s + w.tipsToday, 0);
  const onShift = WAITERS.filter((w) => w.status !== 'clocked_out');
  const share = Math.round(pool / Math.max(onShift.length, 1));
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-3">
        <Stat label="Tip pool (today)" value={rupees(pool)} />
        <Stat label="On-shift waiters" value={`${onShift.length}`} />
        <Stat label="Even share" value={rupees(share)} />
      </div>
      <div>
        <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold text-gray-500">
          <Coins className="h-3 w-3" /> Pool distribution (weighted by tables served)
        </p>
        <div className="space-y-1">
          {onShift.map((w) => {
            const weight = w.tablesToday / Math.max(onShift.reduce((s, x) => s + x.tablesToday, 0), 1);
            return (
              <div key={w.id} className="flex items-center gap-2 text-[11px]">
                <span className="w-28 truncate text-gray-700">{w.name}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100">
                  <div className="h-full rounded-full bg-black" style={{ width: `${Math.round(weight * 100)}%` }} />
                </div>
                <span className="w-16 text-right font-semibold text-gray-800">{rupees(Math.round(pool * weight))}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PerformancePanel() {
  const board = [...WAITERS].sort((a, b) => b.tablesToday - a.tablesToday).slice(0, 5);
  return (
    <div className="space-y-1.5">
      {board.map((w, i) => (
        <div key={w.id} className="flex items-center gap-2 rounded-md bg-gray-50 px-2 py-1.5 text-[11px]">
          <span className="w-4 font-bold text-gray-400">{i + 1}</span>
          <span className="flex-1 font-medium text-gray-800">{w.name}</span>
          <span className="flex items-center gap-1 text-amber-600"><Star className="h-3 w-3 fill-amber-400 text-amber-400" />{w.rating}</span>
          <span className="flex items-center gap-1 text-gray-500"><Clock className="h-3 w-3" />{w.avgServiceMins}m</span>
          <span className="flex items-center gap-1 text-gray-500"><TrendingUp className="h-3 w-3" />{w.tablesToday} turned</span>
        </div>
      ))}
    </div>
  );
}

function SectionsPanel({
  sections, board, waiters, onAdd, onRename, onRemove, onAssignWaiterSection, onJumpWaiter,
}: {
  sections: string[];
  board: RestaurantTable[];
  waiters: Waiter[];
  onAdd: (name: string) => void;
  onRename: (oldName: string, name: string) => void;
  onRemove: (name: string) => void;
  onAssignWaiterSection: (waiterId: string, section: string) => void;
  onJumpWaiter: (id: string) => void;
}) {
  const [newArea, setNewArea] = useState('');
  const submitNew = () => {
    onAdd(newArea);
    setNewArea('');
  };

  return (
    <div className="space-y-2.5">
      {/* Admin: add a new area/floor */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={newArea}
          onChange={(e) => setNewArea(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) submitNew(); }}
          placeholder="New area name (e.g. Rooftop)"
          className="w-full max-w-[220px] rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-800 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
        />
        <button
          type="button"
          onClick={submitNew}
          disabled={!newArea.trim()}
          className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors ${
            newArea.trim() ? 'bg-black hover:bg-gray-900' : 'cursor-not-allowed bg-gray-200 text-gray-400'
          }`}
        >
          <Plus className="h-3.5 w-3.5" /> Add area
        </button>
        <span className="ml-auto text-[10px] font-medium text-gray-400">
          Admin-controlled · assignments apply across the whole screen
        </span>
      </div>

      {/* One card per area — live counts + who handles it + assign control */}
      <div className="grid gap-2 sm:grid-cols-2">
        {sections.map((section) => (
          <AreaCard
            key={section}
            section={section}
            board={board}
            waiters={waiters}
            canRemove={sections.length > 1}
            onRename={onRename}
            onRemove={onRemove}
            onAssignWaiterSection={onAssignWaiterSection}
            onJumpWaiter={onJumpWaiter}
          />
        ))}
      </div>
    </div>
  );
}

function AreaCard({
  section, board, waiters, canRemove, onRename, onRemove, onAssignWaiterSection, onJumpWaiter,
}: {
  section: string;
  board: RestaurantTable[];
  waiters: Waiter[];
  canRemove: boolean;
  onRename: (oldName: string, name: string) => void;
  onRemove: (name: string) => void;
  onAssignWaiterSection: (waiterId: string, section: string) => void;
  onJumpWaiter: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(section);
  const [assignOpen, setAssignOpen] = useState(false);

  const tables = board.filter((t) => t.section === section);
  const occupied = tables.filter((t) => t.status !== 'empty' && t.status !== 'needs_cleaning').length;
  const attention = tables.filter((t) => needsAttention(t.status)).length;
  const assigned = waiters.filter((w) => w.section === section);
  const onShiftAssigned = assigned.filter((w) => w.status !== 'clocked_out').length;
  const load = tables.length ? Math.round((occupied / tables.length) * 100) : 0;
  const tone = load > 80 ? 'bg-red-500' : load > 60 ? 'bg-amber-500' : 'bg-emerald-500';

  // Waiters currently in another area — candidates to move into this one.
  const assignable = waiters.filter((w) => w.section !== section);

  const saveName = () => {
    const clean = draft.trim();
    if (clean && clean !== section) onRename(section, clean);
    else setDraft(section);
    setEditing(false);
  };

  return (
    <div className="rounded-lg border border-gray-200 p-2.5">
      {/* Header: rename / remove */}
      <div className="flex items-center gap-1.5">
        <MapPin className="h-3.5 w-3.5 shrink-0 text-gray-400" />
        {editing ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) saveName();
              if (e.key === 'Escape') { setDraft(section); setEditing(false); }
            }}
            className="min-w-0 flex-1 rounded-md border border-gray-300 bg-white px-1.5 py-0.5 text-[11px] font-bold text-gray-900 focus:outline-none"
          />
        ) : (
          <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-gray-800">{section}</span>
        )}
        <button
          type="button"
          onClick={() => { setDraft(section); setEditing((v) => !v); }}
          aria-label={`Rename ${section}`}
          className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
        >
          <Pencil className="h-3 w-3" />
        </button>
        <button
          type="button"
          disabled={!canRemove}
          onClick={() => canRemove && onRemove(section)}
          aria-label={`Remove ${section}`}
          title={canRemove ? `Remove ${section}` : 'At least one area is required'}
          className={`rounded p-1 transition-colors ${
            canRemove ? 'text-gray-400 hover:bg-red-50 hover:text-red-600' : 'cursor-not-allowed text-gray-200'
          }`}
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>

      {/* Live stats */}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-medium text-gray-500">
        <span className="flex items-center gap-1"><Users className="h-3 w-3" />{assigned.length} waiter{assigned.length === 1 ? '' : 's'}</span>
        <span className="text-gray-300">·</span>
        <span className="flex items-center gap-1"><LayoutGrid className="h-3 w-3" />{tables.length} table{tables.length === 1 ? '' : 's'}</span>
        <span className="text-gray-300">·</span>
        <span className="tabular-nums">{occupied} occupied</span>
        {attention > 0 && (
          <span className="flex items-center gap-1 rounded-full bg-orange-50 px-1.5 py-0.5 font-bold text-orange-600">
            <AlertTriangle className="h-3 w-3" />{attention}
          </span>
        )}
      </div>

      {/* Load bar */}
      <div className="mt-1.5 flex items-center gap-1.5">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100">
          <div className={`h-full rounded-full ${tone}`} style={{ width: `${load}%` }} />
        </div>
        <span className="w-9 text-right text-[10px] font-semibold tabular-nums text-gray-600">{load}%</span>
      </div>

      {/* Who handles this area */}
      <div className="mt-2">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-400">
          Handled by ({onShiftAssigned} on shift)
        </p>
        <div className="flex flex-wrap gap-1">
          {assigned.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => onJumpWaiter(w.id)}
              className="flex items-center gap-1 rounded-full border border-gray-200 bg-white py-0.5 pl-0.5 pr-1.5 text-[10px] font-semibold text-gray-700 transition-colors hover:border-gray-400"
            >
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-gray-900 text-[7px] font-bold text-white">{initials(w.name)}</span>
              {w.name.split(' ')[0]}
              <span className={`h-1.5 w-1.5 rounded-full ${STATUS_META[w.status].dot}`} />
            </button>
          ))}
          {assigned.length === 0 && <span className="text-[10px] text-gray-400">No waiter assigned to this area.</span>}
        </div>
      </div>

      {/* Cashier-style assign control (inline expand to avoid clipping in the dock) */}
      <div className="mt-2">
        <button
          type="button"
          onClick={() => setAssignOpen((v) => !v)}
          className="flex w-full items-center justify-between rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-gray-700 shadow-sm transition-colors hover:bg-gray-50"
        >
          <span className="flex items-center gap-1.5"><UserPlus className="h-3.5 w-3.5" /> Assign waiter to {section}</span>
          <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${assignOpen ? 'rotate-180' : ''}`} />
        </button>
        {assignOpen && (
          <div className="mt-1 max-h-40 overflow-y-auto rounded-md border border-gray-200 bg-white shadow-sm scrollbar-hide">
            {assignable.length === 0 ? (
              <p className="px-2.5 py-2 text-[10px] text-gray-400">Every waiter is already in this area.</p>
            ) : (
              assignable.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => { onAssignWaiterSection(w.id, section); setAssignOpen(false); }}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] transition-colors hover:bg-gray-100"
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-900 text-[8px] font-bold text-white">{initials(w.name)}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-gray-800">{w.name}</span>
                  <span className="text-[9px] text-gray-400">from {w.section}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================ Add Waiter ============================== */

type MatchedStaff = { staffId: string; name: string; role: string; canWaitTables: boolean };

/** Shift templates come from the Shift Templates Editor (tenant-configured). */
const SHIFT_TEMPLATES = ['Morning · 11:00 – 20:00', 'Evening · 16:00 – 01:00', 'Split · 11:00 – 15:00 / 19:00 – 23:00'];
/** Tenant-wide fallback used when "Max tables at once" is left blank. */
const TENANT_DEFAULT_MAX_TABLES = 6;

/** Normalise a phone number to bare digits so formatting differences don't
 *  hide an existing staff record. */
function normPhone(p: string) {
  return p.replace(/\D/g, '');
}

/** Look up an existing staff record (waiter OR rider) by phone number. The Tab
 *  NEVER invents a new identity if the phone already exists as staff. */
function findStaffByPhone(phone: string): MatchedStaff | null {
  const n = normPhone(phone);
  if (n.length < 7) return null;
  const waiter = WAITERS.find((w) => normPhone(w.phone) === n);
  if (waiter) return { staffId: waiter.staffId, name: waiter.name, role: 'Waiter', canWaitTables: true };
  const rider = EXISTING_RIDERS.find((r) => normPhone(r.phone) === n);
  if (rider) return { staffId: rider.staffId, name: rider.name, role: rider.role, canWaitTables: rider.canWaitTables };
  return null;
}

function AddWaiterModal({
  onClose, sections, onCreate,
}: {
  onClose: () => void;
  sections: string[];
  onCreate: (data: { name: string; phone: string; cnic: string; section: string; staffId: string; username: string }) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [cnic, setCnic] = useState('');
  const [section, setSection] = useState('Unassigned');
  const [shift, setShift] = useState('');
  const [photoName, setPhotoName] = useState('');
  const [maxTables, setMaxTables] = useState('');

  const [result, setResult] = useState<
    | { kind: 'created'; staffId: string; username: string; password: string; phone: string }
    | { kind: 'linked'; staffId: string; name: string; role: string }
    | null
  >(null);
  const [copied, setCopied] = useState(false);

  const match = findStaffByPhone(phone);
  const alreadyWaiter = match?.role === 'Waiter';
  const canSubmit = name.trim().length > 1 && normPhone(phone).length >= 7;

  const createNew = () => {
    const staffId = 'S-' + Math.floor(1100 + Math.random() * 8899);
    // Username pattern (admin-configurable): firstname_last4digitsofphone.
    const firstName = name.trim().toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/)[0] || 'waiter';
    const last4 = normPhone(phone).slice(-4) || '0000';
    const username = `${firstName}_${last4}`;
    const password = Math.random().toString(36).slice(2, 6) + Math.floor(10 + Math.random() * 89);
    onCreate({ name: name.trim(), phone, cnic, section, staffId, username });
    setResult({ kind: 'created', staffId, username, password, phone });
  };

  const enableOnExisting = () => {
    if (!match) return;
    // set can_wait_tables=true on the SAME staff_id — no duplicate record created.
    setResult({ kind: 'linked', staffId: match.staffId, name: match.name, role: match.role });
  };

  const copyCreds = () => {
    if (result?.kind !== 'created') return;
    navigator.clipboard?.writeText(`Username: ${result.username} / Password: ${result.password}`).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-md flex-col rounded-xl border border-gray-200 bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-gray-100 p-3">
          <p className="flex items-center gap-1.5 text-sm font-bold"><UserPlus className="h-4 w-4" /> Add Waiter</p>
          <button onClick={onClose} aria-label="Close"><X className="h-4 w-4 text-gray-400" /></button>
        </div>

        {/* ------- Success state ------- */}
        {result ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 scrollbar-hide">
            {result.kind === 'created' ? (
              <>
                <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" /> Waiter account created
                </div>
                <p className="mt-1 text-[11px] text-gray-500">
                  A new staff identity was generated. Share these credentials with the waiter — they can complete their documents later from the Staff App.
                </p>
                <div className="mt-3 space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3 text-[12px]">
                  <div className="flex justify-between"><span className="text-gray-500">Staff ID</span><span className="font-mono font-bold text-gray-900">{result.staffId}</span></div>
                  <div className="flex justify-between"><span className="text-gray-500">Username</span><span className="font-mono font-bold text-gray-900">{result.username}</span></div>
                  <div className="flex justify-between"><span className="text-gray-500">Temp password</span><span className="font-mono font-bold text-gray-900">{result.password}</span></div>
                </div>
                <button
                  type="button"
                  onClick={copyCreds}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-gray-200 py-2 text-[11px] font-semibold text-gray-700 transition-colors hover:bg-gray-50"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy credentials'}
                </button>
                <div className="mt-3 flex items-start gap-1.5 rounded-lg bg-emerald-50 p-2.5 text-[11px] text-emerald-700">
                  <Send className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>Sent via SMS / WhatsApp to {result.phone}: &quot;Your Staff App login: {result.username} / {result.password} — download here: [link]&quot;</span>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" /> Waiter access enabled
                </div>
                <p className="mt-2 text-[12px] text-gray-600">
                  <span className="font-semibold text-gray-900">{result.name}</span> already existed as staff ({result.role}). We set{' '}
                  <span className="font-mono font-semibold">can_wait_tables=true</span> on the existing account{' '}
                  <span className="font-mono font-semibold">{result.staffId}</span> — no duplicate record was created.
                </p>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="mt-4 w-full rounded-md bg-black py-2 text-xs font-semibold text-white transition-colors hover:bg-gray-900"
            >
              Done
            </button>
          </div>
        ) : (
          /* ------- Form state ------- */
          <div className="min-h-0 flex-1 overflow-y-auto p-4 scrollbar-hide">
            {/* Existing-staff detection banner */}
            {match && (
              <div className={`mb-3 rounded-lg border p-3 ${alreadyWaiter ? 'border-gray-200 bg-gray-50' : 'border-amber-200 bg-amber-50'}`}>
                <p className={`flex items-center gap-1.5 text-[11px] font-bold ${alreadyWaiter ? 'text-gray-700' : 'text-amber-800'}`}>
                  <ShieldAlert className="h-3.5 w-3.5" /> This person already exists as staff
                </p>
                {alreadyWaiter ? (
                  <p className="mt-1 text-[11px] text-gray-600">
                    {match.name} ({match.staffId}) is already a Waiter on this phone number. No action needed — this would be a duplicate.
                  </p>
                ) : (
                  <>
                    <p className="mt-1 text-[11px] text-amber-700">
                      {match.name} ({match.role} · {match.staffId}) is already on this phone number. Enable Waiter access on their existing account instead of creating a duplicate?
                    </p>
                    <button
                      type="button"
                      onClick={enableOnExisting}
                      className="mt-2 w-full rounded-md bg-amber-600 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-amber-700"
                    >
                      Enable Waiter access on {match.staffId}
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <AddField className="col-span-2" label="Full name" value={name} onChange={setName} placeholder="e.g. Imran Shah" />
              <AddField label="Phone number" value={phone} onChange={setPhone} placeholder="0300-1234567" />
              <AddField label="CNIC / ID" value={cnic} onChange={setCnic} placeholder="35202-0000000-0" />

              <div>
                <AddLabel>Assigned section / floor</AddLabel>
                <select value={section} onChange={(e) => setSection(e.target.value)} className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 focus:outline-none">
                  <option value="Unassigned">Unassigned (set later)</option>
                  {sections.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <AddLabel>Shift template (optional)</AddLabel>
                <select value={shift} onChange={(e) => setShift(e.target.value)} className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 focus:outline-none">
                  <option value="">None</option>
                  {SHIFT_TEMPLATES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>

              <div>
                <AddLabel>Max tables at once (optional)</AddLabel>
                <input
                  type="number"
                  min={1}
                  value={maxTables}
                  onChange={(e) => setMaxTables(e.target.value)}
                  placeholder={`Default (${TENANT_DEFAULT_MAX_TABLES})`}
                  className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
                />
              </div>
              <div>
                <AddLabel>Profile photo (optional)</AddLabel>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-gray-300 px-2 py-1.5 text-[11px] font-medium text-gray-500 transition-colors hover:border-gray-400 hover:bg-gray-50">
                  <Upload className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{photoName || 'Upload photo'}</span>
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => setPhotoName(e.target.files?.[0]?.name ?? '')} />
                </label>
              </div>
            </div>

            {/* Optional document uploads */}
            <div className="mt-3">
              <p className="mb-1.5 text-[11px] font-semibold text-gray-600">Documents (optional — waiter can complete later)</p>
              <div className="grid grid-cols-3 gap-2">
                {['ID card', 'Food cert.', 'Contract'].map((d) => (
                  <label key={d} className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-gray-300 p-2.5 text-center text-[10px] font-medium text-gray-500 transition-colors hover:border-gray-400 hover:bg-gray-50">
                    <Upload className="h-3.5 w-3.5" />
                    {d}
                    <input type="file" className="hidden" />
                  </label>
                ))}
              </div>
            </div>

            {/* Submit */}
            <button
              type="button"
              disabled={!canSubmit || !!match}
              onClick={createNew}
              className={`mt-4 w-full rounded-md py-2 text-xs font-semibold text-white transition-colors ${
                !canSubmit || match ? 'cursor-not-allowed bg-gray-200 text-gray-400' : 'bg-black hover:bg-gray-900'
              }`}
            >
              Create waiter &amp; generate login
            </button>
            {match && (
              <p className="mt-1.5 text-center text-[10px] text-amber-600">
                {alreadyWaiter ? 'This phone is already a waiter — nothing to create.' : 'Resolve the existing-staff match above before creating a new record.'}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function AddLabel({ children }: { children: React.ReactNode }) {
  return <label className="mb-1 block text-[10px] font-semibold text-gray-600">{children}</label>;
}

function AddField({
  label, value, onChange, placeholder, className,
}: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; className?: string;
}) {
  return (
    <div className={className}>
      <AddLabel>{label}</AddLabel>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
      />
    </div>
  );
}

/* ============================= Add Table ============================== */

function AddTableModal({
  onClose, sections, waiters, existingNumbers, onCreate,
}: {
  onClose: () => void;
  sections: string[];
  waiters: Waiter[];
  existingNumbers: string[];
  onCreate: (data: { number: string; section: string; seats: number; waiterId: string | null }) => void;
}) {
  const [number, setNumber] = useState('');
  const [section, setSection] = useState(sections[0]);
  const [seats, setSeats] = useState('4');
  const [waiterId, setWaiterId] = useState('');

  const clean = number.trim();
  const duplicate = clean !== '' && existingNumbers.includes(clean.toLowerCase());
  const seatCount = parseInt(seats, 10);
  const canSubmit = clean.length > 0 && !duplicate && seatCount > 0;

  const submit = () => {
    if (!canSubmit) return;
    onCreate({ number: clean, section, seats: seatCount, waiterId: waiterId || null });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="flex w-full max-w-sm flex-col rounded-xl border border-gray-200 bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-gray-100 p-3">
          <p className="flex items-center gap-1.5 text-sm font-bold"><LayoutGrid className="h-4 w-4" /> Add Table</p>
          <button onClick={onClose} aria-label="Close"><X className="h-4 w-4 text-gray-400" /></button>
        </div>

        <div className="p-4">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="col-span-2">
              <AddLabel>Table number / name</AddLabel>
              <input
                autoFocus
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) submit(); }}
                placeholder="e.g. T13 or Booth 2"
                className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
              />
              {duplicate && <p className="mt-1 text-[10px] font-medium text-red-600">A table with this number already exists.</p>}
            </div>

            <div>
              <AddLabel>Area / section</AddLabel>
              <select value={section} onChange={(e) => setSection(e.target.value)} className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 focus:outline-none">
                {sections.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <AddLabel>Seats</AddLabel>
              <input
                type="number"
                min={1}
                value={seats}
                onChange={(e) => setSeats(e.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 focus:border-gray-400 focus:outline-none"
              />
            </div>

            <div className="col-span-2">
              <AddLabel>Assign waiter (optional)</AddLabel>
              <select value={waiterId} onChange={(e) => setWaiterId(e.target.value)} className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-[11px] font-medium text-gray-800 focus:outline-none">
                <option value="">Unassigned</option>
                {waiters.filter((w) => w.status !== 'clocked_out').map((w) => (
                  <option key={w.id} value={w.id}>{w.name} · {w.section}</option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={!canSubmit}
            onClick={submit}
            className={`mt-4 flex w-full items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold text-white transition-colors ${
              canSubmit ? 'bg-black hover:bg-gray-900' : 'cursor-not-allowed bg-gray-200 text-gray-400'
            }`}
          >
            <Plus className="h-3.5 w-3.5" /> Create table
          </button>
        </div>
      </div>
    </div>
  );
}

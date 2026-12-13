'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Clock,
  MoreVertical,
  Undo2,
  ArrowRight,
  Printer,
  CheckCircle2,
  Check,
  RotateCcw,
  RefreshCw,
  Search,
  ChevronDown,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  Sparkles,
  Settings,
  Plus } from 'lucide-react';
import {
  usePosOrders,
  usePosTables,
  setOrderKitchenStatus,
  clearItemNewFlags,
  orderOvertimeMs,
} from '@/lib/pos-store';
import type { PosOrder } from '@/lib/pos-store';
import {
  KDS_ITEM_DONE_KEY,
  itemDoneKey,
  parseItemDoneMap,
  withItemToggled,
} from '@/lib/kds-item-done';
import {
  BOARD_WINDOW_MS,
  KDS_GROUP_LABELS,
  KDS_ORDER_TYPES,
  KDS_SETTINGS_DEFAULT,
  KDS_SETTINGS_EVENT,
  KDS_SETTINGS_KEY,
  KDS_SORT_LABELS,
  KDS_STATION_KEY,
  KDS_UNASSIGNED_ID,
  LATE_CHOICES,
  LATE_OFF,
  getKdsSettings,
  isLate,
  kdsOrderComparator,
  lastTouchedAt,
  menuLineCount,
  parseKdsSettings,
  parseStationId,
  scopeTicket,
  stageEnteredAt,
  ticketShowsOnMenu,
  typeInScope,
  unclaimedLines,
  updateKdsSettings,
  type KdsGroupKey,
  type KdsMenu,
  type KdsOrderType,
  type KdsSettings,
  type KdsSortKey,
} from '@/lib/kds-settings';
import {
  activePosProducts,
  getCategoryProductCounts,
  getPosProductCategories,
  usePosCatalogProducts,
} from '@/lib/pos-products';
import {
  ORDER_TYPE_LABEL,
  effectiveKitchenStatus,
  elapsedLabel,
} from '@/components/operations/operations-ui';

/* -------------------------------------------------------------------------- */
/*                            Local Toggle chip                                */
/* -------------------------------------------------------------------------- */
//
// Tiny switch used only by the KDS settings drawer. Deliberately local rather
// than imported from inventory-ui so the drawer stays self-contained and the
// purple/gray look matches the admin-side view-settings screenshot.

function Toggle({
  checked,
  onChange,
  className = '',
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-black/30 ${
        checked ? 'border-black bg-black' : 'border-gray-300 bg-gray-200'
      } ${className}`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : 'translate-x-0.5'}`}
      />
    </button>
  );
}

/**
 * Kitchen Display System (KDS)
 *
 * Connected directly with the Cashier screen and live POS store.
 * Real functionality with 4 Kanban stages:
 * - Placed: Tickets waiting to be prepared (status 'new' or 'kitchen')
 * - Preparing: Tickets actively on the line (status 'preparing')
 * - Ready: Tickets finished & plated, ready for pickup (status 'ready')
 * - Completed: Tickets served or delivered (status 'served' or 'closed')
 *
 * Each card displays:
 * - Real Invoice Number (e.g. BP-00001, BP-00014) prominently
 * - Order Type (Dine In / Walk In / Delivery) with color-coded gradient header
 * - Token Number, Table Number, Server name, Customer name
 * - Dynamic green progress bar with percentage
 * - Live relative and exact timestamps
 * - Genuine catalog items with thumbnails, quantities, uppercase specs, and tap-to-complete checkmarks
 * - Color-coded status action bar with 1-click KOT thermal ticket printing
 */

type BoardColumnKey = 'placed' | 'preparing' | 'ready' | 'completed';

/** How full the per-item gauge reads in each column; a ticked item shows the check instead. */
const STAGE_FILL: Record<BoardColumnKey, number> = {
  placed: 25,
  preparing: 50,
  ready: 75,
  completed: 100,
};

/** Escapes text the KOT template interpolates — the slip is written into a same-origin window. */
function esc(v: string): string {
  return v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
}

/** Print thermal-ready Kitchen Order Ticket (KOT). With a menu, only that station's lines. */
function printKOT(order: PosOrder, menu: KdsMenu | null = null) {
  const printWindow = window.open('', '_blank', 'width=380,height=600');
  if (!printWindow) return;

  const scopeIdx = new Set(scopeTicket({ lines: order.items }, menu));
  const lines = order.items.filter((_, i) => scopeIdx.has(i));
  const invoiceNo = `BP-${String(order.orderNumber).padStart(5, '0')}`;
  const title = `${ORDER_TYPE_LABEL[order.orderType] || order.orderType} · ${invoiceNo}`;
  const table = typeof order.tableNumber === 'string' ? order.tableNumber : '';
  const waiter = typeof order.waiterName === 'string' ? order.waiterName : '';
  const timeStr = new Date(order.createdAt).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  const dateStr = new Date(order.createdAt).toLocaleDateString();

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>KOT - ${invoiceNo}</title>
        <style>
          @page { size: 80mm auto; margin: 4mm; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Courier New", monospace;
            font-size: 12px;
            color: #000;
            margin: 0;
            padding: 8px;
            width: 72mm;
          }
          .center { text-align: center; }
          .header { border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 6px; }
          .title { font-size: 15px; font-weight: 900; text-transform: uppercase; margin: 0; }
          .invoice { font-size: 14px; font-weight: 900; font-family: monospace; margin: 3px 0; }
          .meta { font-size: 11px; margin-top: 4px; line-height: 1.35; }
          .bold { font-weight: bold; }
          .divider { border-top: 1px dashed #000; margin: 6px 0; }
          table { width: 100%; border-collapse: collapse; margin-top: 6px; }
          th { text-align: left; font-size: 10px; border-bottom: 1px solid #000; padding-bottom: 4px; }
          td { vertical-align: top; padding: 4px 0; font-size: 12px; }
          .qty { width: 36px; font-size: 13px; font-weight: 900; }
          .item-name { font-weight: 700; font-size: 13px; }
          .item-notes { font-size: 10px; text-transform: uppercase; color: #222; margin-top: 2px; }
          .footer { text-align: center; font-size: 10px; margin-top: 12px; border-top: 1px dashed #000; padding-top: 6px; }
        </style>
      </head>
      <body>
        <div class="header center">
          <h1 class="title">KITCHEN ORDER TICKET</h1>
          ${menu ? `<div class="meta bold">STATION: ${esc(menu.name.toUpperCase())}</div>` : ''}
          <div class="invoice">INVOICE: ${invoiceNo}</div>
          <div class="meta">
            <span class="bold">${ORDER_TYPE_LABEL[order.orderType] || order.orderType}</span> · Token #${order.tokenNumber}<br />
            ${table ? `<span>Table: <strong>${table}</strong> · </span>` : ''}
            ${waiter ? `<span>Server: <strong>${waiter}</strong><br /></span>` : ''}
            <span>${dateStr} ${timeStr}</span>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th class="qty">QTY</th>
              <th>ITEM DESCRIPTION</th>
            </tr>
          </thead>
          <tbody>
            ${lines
              .map(
                (item) => `
              <tr>
                <td class="qty">${item.quantity}x</td>
                <td>
                  <div class="item-name">${item.name}</div>
                  ${item.notes ? `<div class="item-notes">MOD: ${item.notes}</div>` : ''}
                  ${
                    item.dealItems && item.dealItems.length > 0
                      ? `<div class="item-notes">+ ${item.dealItems.join(', ')}</div>`
                      : ''
                  }
                </td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
        <div class="divider"></div>
        <div class="footer">
          *** KITCHEN COPY${menu ? ` · ${esc(menu.name.toUpperCase())}` : ''} · THANK YOU ***
        </div>
        <script>
          window.onload = function() {
            window.print();
            setTimeout(function() { window.close(); }, 800);
          };
        </script>
      </body>
    </html>
  `;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
}

/** Map PosOrder to one of the 4 visual KDS board columns */
function mapOrderToBoardColumn(order: PosOrder): BoardColumnKey {
  const status = effectiveKitchenStatus(order);
  if (status === 'new' || status === 'kitchen') return 'placed';
  if (status === 'preparing') return 'preparing';
  // A parked ticket is never finished: nobody has paid yet, so the pass marking
  // it Served must not drop the card into the Completed lane — which is hidden
  // unless "Display Completed Items Separately" is on, making the hold look
  // deleted. It stays in Ready, badged On Hold, until the till recalls it and
  // settles the bill, at which point `onHold` is gone and normal rules apply.
  if (status === 'ready' || order.onHold === true) return 'ready';
  return 'completed'; // 'served' | 'closed'
}

const readItemDoneMap = () => parseItemDoneMap(localStorage.getItem(KDS_ITEM_DONE_KEY));

// Labels only — the domain itself is `KDS_ORDER_TYPES`, so the tick list cannot offer
// a type the store does not produce.
const ORDER_TYPE_LABELS: Record<KdsOrderType, string> = {
  'dine-in': 'Dine-In',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

export default function KitchenScreen() {
  const orders = usePosOrders();

  // Live timer tick for relative timestamps
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

// Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Which partial menu the second drawer is editing. The settings drawer stays open
  // behind it, so this is a stack, not a replacement. `null` = no editor open.
  const [menuEditorId, setMenuEditorId] = useState<string | null>(null);
  // Which filter popovers are open. UI-only, never persisted.
  const [typesOpen, setTypesOpen] = useState(false);
  const [menuTypeOpen, setMenuTypeOpen] = useState(false);
  const [stationOpen, setStationOpen] = useState(false);
  // Dismissing the settings drawer has to drop the stacked editor too, or reopening
  // Settings pops it back open — possibly against a menu that has since been deleted.
  const closeSettings = () => {
    setMenuEditorId(null);
    setTypesOpen(false);
    setMenuTypeOpen(false);
    setSettingsOpen(false);
  };

  // Everything the settings drawer controls. Search is deliberately NOT in here: a
  // reload returns the kitchen to the whole board rather than to a stale ticket number.
  const [settings, setSettings] = useState<KdsSettings>(KDS_SETTINGS_DEFAULT);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  // Which station THIS screen shows. Kept out of `settings` because that blob is the
  // kitchen's shared layout, while a pin belongs to the machine standing at the pass.
  // Null is every station, so an unpinned board is unchanged.
  const [stationId, setStationId] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsLoaded) return;
    setStationId(parseStationId(localStorage.getItem(KDS_STATION_KEY), settings.menus));
  }, [settingsLoaded, settings.menus]);

  const pinStation = (id: string | null) => {
    setStationId(id);
    try {
      localStorage.setItem(KDS_STATION_KEY, JSON.stringify(id));
    } catch {
      /* quota or private mode — the pin still holds for this tab */
    }
  };

  useEffect(() => {
    setSettings(parseKdsSettings(localStorage.getItem(KDS_SETTINGS_KEY)));
    setSettingsLoaded(true);
  }, []);

  // Every write merges over what is already on disk. The board used to hold the whole
  // object in state and write it back on any change, which meant a station added in
  // the admin Settings tab while a board was open was erased by the board's next click.
  const patch = <K extends keyof KdsSettings>(key: K, value: KdsSettings[K]) =>
    setSettings(updateKdsSettings({ [key]: value } as Partial<KdsSettings>));

  // The kitchen's settings moved somewhere else — another tab, or the Settings band in
  // this one. `storage` skips the tab that wrote, so the custom event covers that case.
  useEffect(() => {
    const sync = () => setSettings(getKdsSettings());
    window.addEventListener('storage', sync);
    window.addEventListener(KDS_SETTINGS_EVENT, sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(KDS_SETTINGS_EVENT, sync);
    };
  }, []);

  const toggleTypeFilter = (value: KdsOrderType) =>
    patch(
      'typeFilters',
      settings.typeFilters.includes(value)
        ? settings.typeFilters.filter((t) => t !== value)
        : [...settings.typeFilters, value],
    );


  // The banner's Settings button renders in admin-panel, outside this component.
  useEffect(() => {
    const onSettings = () => {
      setTypesOpen(false);
      setMenuTypeOpen(false);
      setSettingsOpen(true);
    };
    window.addEventListener('pos:kds-settings', onSettings as EventListener);
    return () => window.removeEventListener('pos:kds-settings', onSettings);
  }, []);

  // Per-item ticks: `${orderNumber}-${createdAt}-${itemIndex}` -> boolean. Persisted so a
  // tick survives a reload and mirrors into the other KDS tabs.
  // ponytail: keyed by item position, so deleting an earlier line shifts later flags.
  const [itemDoneMap, setItemDoneMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setItemDoneMap(readItemDoneMap());
    const onStorage = (e: StorageEvent) => {
      if (e.key === KDS_ITEM_DONE_KEY) setItemDoneMap(readItemDoneMap());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const writeItemDoneMap = (next: Record<string, boolean>) => {
    setItemDoneMap(next);
    try {
      localStorage.setItem(KDS_ITEM_DONE_KEY, JSON.stringify(next));
    } catch {
      /* quota or private mode — the in-memory map still drives this tab */
    }
  };

  const toggleItemDone = (key: string) => {
    writeItemDoneMap(withItemToggled(itemDoneMap, key));
  };

  // Fullscreen toggle helper
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Quantised to the minute: the clock ticks every 10s, and a 12-hour window has no
  // reason to re-derive the board — and every scope count that reads off it — six
  // times more often than that.
  const boardCutoff = Math.floor(now / 60_000) * 60_000 - BOARD_WINDOW_MS;

  // Non-cancelled orders that are still this service's business, mapped into board lists.
  const filteredOrders = useMemo(() => {
    return orders
      .filter((o) => o.status !== 'CANCELLED')
      .filter((o) => lastTouchedAt(o) > boardCutoff)
      .filter((o) => typeInScope(o.orderType, settings.typeFilters))
      .filter((o) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        const invoiceStr = `bp-${String(o.orderNumber).padStart(5, '0')}`.toLowerCase();
        const numMatch =
          String(o.orderNumber).includes(q) ||
          String(o.tokenNumber).includes(q) ||
          invoiceStr.includes(q);
        const itemMatch = o.items.some((i) => i.name.toLowerCase().includes(q));
        const tableMatch = typeof o.tableNumber === 'string' && o.tableNumber.toLowerCase().includes(q);
        return numMatch || itemMatch || tableMatch;
      });
  }, [orders, boardCutoff, settings.typeFilters, searchQuery]);

  // The tickets every scope reads from, so a count shown in the drawer can never
  // disagree with the count on the board.
  const boardTickets = useMemo(
    () => filteredOrders.map((o) => ({ lines: o.items })),
    [filteredOrders],
  );

  // Category list = the live catalog (so an admin add/rename flows through) plus the
  // bundle category the till stamps and any category already on the board, so an
  // orphan line is always something the operator can assign to a menu.
  const catalog = usePosCatalogProducts();
  const categoryOptions = useMemo(() => {
    const active = activePosProducts(catalog);
    const counts = getCategoryProductCounts(active);
    // One thumbnail per category: its first catalog product. 'deals' is a bundle
    // category the till stamps but the catalog never sells, so it has no art.
    const thumbs = new Map<string, string>();
    for (const p of active) if (p.image && !thumbs.has(p.category)) thumbs.set(p.category, p.image);
    const seen = new Set<string>([
      ...getPosProductCategories(active),
      'deals',
      ...filteredOrders.flatMap((o) => o.items.map((i) => i.category ?? '')),
    ]);
    seen.delete('');
    return [...seen].sort().map((category) => ({
      category,
      count: counts[category] ?? 0,
      thumb: thumbs.get(category),
    }));
  }, [catalog, filteredOrders]);

  // Seats. An order only carries its table name, so the floor section has to be
  // resolved through the tables the admin manages.
  const tables = usePosTables();
  const areaOfTable = useMemo(() => {
    const byName = new Map(tables.map((t) => [t.name, t.area]));
    return (table: string) => byName.get(table) ?? '';
  }, [tables]);
  const seatOptions = useMemo(() => {
    const active = tables.filter((t) => t.isActive);
    const areas = [...new Set(active.map((t) => t.area))].sort();
    return {
      areas: areas.map((area) => ({
        area,
        count: active.filter((t) => t.area === area).length,
      })),
      tables: [...active]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((t) => ({ name: t.name, area: t.area })),
    };
  }, [tables]);

  const totalLines = useMemo(() => menuLineCount(boardTickets, null), [boardTickets]);

  const resetSettings = () => {
    if (
      window.confirm(
        'Restore every KDS setting to its default? This also deletes the partial menus you have built.',
      )
    ) {
      setSettings(updateKdsSettings(KDS_SETTINGS_DEFAULT));
    }
  };

  const writeMenus = (menus: KdsMenu[]) => patch('menus', menus);
  const mapMenu = (id: string, fn: (m: KdsMenu) => KdsMenu) =>
    writeMenus(settings.menus.map((m) => (m.id === id ? fn(m) : m)));
  const addMenu = () =>
    writeMenus([
      ...settings.menus,
      {
        id: `m${Date.now()}`,
        name: `Menu ${settings.menus.length + 1}`,
        categories: [],
        tables: [],
        areas: [],
      },
    ]);
  const deleteMenu = (id: string) => {
    const menu = settings.menus.find((m) => m.id === id);
    if (!menu) return;
    if (!window.confirm(`Delete "${menu.name}"? Its category and seat assignments go with it.`)) return;
    writeMenus(settings.menus.filter((m) => m.id !== id));
    if (menuEditorId === id) setMenuEditorId(null);
  };

  // Resolved from live settings each render, so the editor shows an edit the moment
  // it is made. Deleting the menu closes its drawer because this goes null.
  const menuEditor = settings.menus.find((m) => m.id === menuEditorId) ?? null;

  const board = {
    orders: filteredOrders,
    settings,
    now,
    itemDoneMap,
    onToggleItemDone: toggleItemDone,
    areaOfTable,
  };
  // Splitting the kitchen has one failure mode: a line whose category no menu claims has
  // no screen at all, and a station board that shows nothing is indistinguishable from a
  // quiet one. So the leftovers get a pane of their own instead of cooking nowhere.
  // It is a real `KdsMenu`, so every existing scoping rule applies to it unchanged.
  const unclaimed = useMemo(
    () => unclaimedLines(boardTickets, settings.menus),
    [boardTickets, settings.menus],
  );
  const panes: KdsMenu[] =
    unclaimed.count > 0
      ? [
          ...settings.menus,
          {
            id: KDS_UNASSIGNED_ID,
            name: 'Unassigned',
            categories: unclaimed.categories,
            tables: [],
            areas: [],
          },
        ]
      : settings.menus;

  // A pinned screen shows one station's pane; an unpinned one shows the whole split,
  // exactly as before. The picker always offers "All stations" so a pin can be lifted.
  const shownPanes = stationId ? panes.filter((p) => p.id === stationId) : panes;

  return (
    <div
      className={`flex h-full w-full flex-col overflow-hidden bg-[#f8f9fa] font-sans select-none text-slate-900 dark:bg-[#141414] ${
        // Full Menu carries the inset the admin wrapper used to own; Partial sits flush
        // against the banner, which is the whole point of the one-screen-per-menu view.
        settings.menuType === 'partial' ? '' : 'pt-6'
      }`}
    >
      {settings.menuType === 'partial' ? (
        settings.menus.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-6 text-center text-sm font-semibold text-gray-500">
            Partial Menu gives every menu its own screen. Add a menu under Menu in Settings.
          </div>
        ) : (
          // One menu per screen: every pane is exactly the row's width and cannot
          // shrink, so the horizontal gesture pages to the next menu instead of
          // squeezing two half-boards onto the wall. `snap-x` lands on a pane
          // boundary. Scrolling stays fully working; the bar itself is hidden, like
          // every other scroller in the KDS.
          <div className="flex min-h-0 flex-1 snap-x snap-mandatory gap-6 overflow-x-auto scrollbar-hide bg-[#f1f3f5] dark:bg-[#1c1c1c]">
            {shownPanes.map((menu, i) => (
              <section
                key={menu.id}
                className="flex h-full w-full shrink-0 basis-full snap-start flex-col"
              >
                {/* This screen's own title, centred over its board — it travels with the
                    pane, so scrolling to the next menu centres that one. Plain text, not
                    a bar, so the board still starts at Placed. */}
                <h2 className="shrink-0 truncate py-2 text-center text-[13px] font-black uppercase tracking-[0.18em] text-red-600">
                  {menu.name}
                </h2>
                {/* The divider belongs to the board, not the pane: anchored here its two ends
                    land on the columns' own top and bottom instead of running up beside the
                    screen title. `-left-3` is half the row's `gap-6`, so it reads as the line
                    BETWEEN two screens rather than an edge of one — which is why the pane has
                    no `overflow-hidden`; the lanes clip themselves. */}
                <div className="relative flex min-h-0 flex-1 flex-col">
                  {i > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -left-3 bottom-0 top-0 text-red-600"
                      // Painted rather than a dashed border: a CSS `dashed` border derives
                      // its dash length from the border width, so the hairline stroke the
                      // owner asked for could only ever draw hairline dashes. Here the dash
                      // (8px) and the gap (6px) are their own numbers, and `currentColor`
                      // keeps the red in one place.
                      style={{
                        width: 2,
                        backgroundImage:
                          'repeating-linear-gradient(to bottom, currentColor 0 8px, transparent 8px 14px)',
                      }}
                    />
                  )}
                  <KdsBoard {...board} menu={menu} />
                </div>
              </section>
            ))}
          </div>
        )
      ) : (
        <KdsBoard {...board} menu={null} />
      )}

      {/* Settings drawer — same overlay pattern as the Cashier customer drawer */}
      {settingsOpen && (
        <>
          <div className="fixed inset-0 z-[65] bg-black/40" onClick={closeSettings} />
          {/* Both drawers carry the CRM customer drawer's geometry (`crm-module.tsx:451`):
              89px below the top, ending 1rem short of the viewport bottom. They share it so
              the two panels stay on one axis when the menu editor opens beside this one. */}
          <div
            className="fixed inset-0 z-[70] flex justify-end"
            onClick={closeSettings}
          >
            <style>{`
              @keyframes kdsDrawerSlideIn { from { transform: translateX(100%); } to { transform: translateX(0); } }
              .kds-drawer-in { animation: kdsDrawerSlideIn 0.28s ease-out; }
              .kds-drawer-scroll::-webkit-scrollbar { display: none; }
              .kds-drawer-scroll { -ms-overflow-style: none; scrollbar-width: none; }
              /* The menu editor lands to the LEFT of the settings drawer and stops
                 short of it, so the drawer behind stays open and live. The 424px right
                 inset is that drawer's 400px width + its 14px margin + a 10px gap.
                 Its band matches the customer drawer: 89px from the top, 1rem off the
                 bottom, and the panel stretches to fill it. */
              .kds-menu-editor {
                position: fixed;
                z-index: 72;
                top: 89px;
                bottom: 1rem;
                left: 0;
                right: 424px;
                display: flex;
                justify-content: flex-end;
              }
              @media (max-width: 880px) {
                .kds-menu-editor { right: 8px; }
              }
            `}</style>
            <div
              role="dialog"
              aria-modal="true"
              aria-label="KDS settings"
              className="kds-drawer-in flex flex-col bg-white shadow-2xl"
              style={{ width: '400px', maxWidth: 'calc(100vw - 16px)', height: 'calc(100vh - 89px - 1rem)', marginTop: '89px', marginRight: '14px', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex shrink-0 items-center justify-between bg-black px-4 py-[15px] text-white">
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/20">
                    <Settings className="h-3.5 w-3.5" />
                  </div>
                  <div>
                    <h2 className="text-[13px] font-bold leading-tight">KDS Settings</h2>
                    <p className="text-[10px] text-white/60">Search, filters &amp; menus</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeSettings}
                  aria-label="Close settings"
                  className="text-lg text-white/70 transition-colors hover:text-white"
                >
                  ✕
                </button>
              </div>

              <div className="kds-drawer-scroll flex-1 overflow-y-auto px-4 py-4">
                <div className="flex flex-col gap-2.5">
                  {/* Search — the same query the board already filters on */}
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-500">Search</label>
                    <div className="relative mt-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Invoice, token, item or table"
                        aria-label="Search tickets"
                        className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-8 text-sm text-gray-900 outline-none focus:border-black"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Clear search"
                          className="absolute right-2 top-1/2 -translate-y-1/2 px-1 text-gray-400 hover:text-gray-700"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Filters — order type, the one the board actually keys on */}
                  <div>
                    <div className="relative">
                      <label className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Order Type</label>
                      <button
                        type="button"
                        onClick={() => setTypesOpen((v) => !v)}
                        aria-expanded={typesOpen}
                        className="mt-1 flex w-full items-center justify-between gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-left"
                      >
                        <span className="min-w-0 truncate text-sm text-gray-900">
                          {settings.typeFilters.length === 0
                            ? 'All'
                            : settings.typeFilters.map((t) => ORDER_TYPE_LABELS[t]).join(', ')}
                        </span>
                        <span aria-hidden="true" className="shrink-0 text-gray-500">▾</span>
                      </button>
                      {typesOpen && (
                        <>
                          <div className="fixed inset-0" onClick={() => setTypesOpen(false)} />
                          <div className="absolute left-0 right-0 top-full z-20 mt-1 rounded-lg border border-gray-300 bg-white p-2 shadow-lg">
                            {KDS_ORDER_TYPES.map((value) => (
                              <label
                                key={value}
                                className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-[13px] text-gray-800 hover:bg-gray-50"
                              >
                                <input
                                  type="checkbox"
                                  checked={settings.typeFilters.includes(value)}
                                  onChange={() => toggleTypeFilter(value)}
                                  className="h-4 w-4 accent-gray-900"
                                />
                                <span className="min-w-0 flex-1 truncate">{ORDER_TYPE_LABELS[value]}</span>
                              </label>
                            ))}
                            {settings.typeFilters.length > 0 && (
                              <button
                                type="button"
                                onClick={() => patch('typeFilters', [])}
                                className="mt-1 w-full rounded-md border-t border-gray-100 px-1 py-1.5 text-left text-[11px] font-bold uppercase tracking-wide text-gray-500 hover:bg-gray-50 hover:text-gray-800"
                              >
                                Clear — show all
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Menu — one control for the whole board: cook everything, or give
                      each partial menu its own screen. */}
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                      Menu Type
                    </label>
                    {/* Detached listbox, copied from the Products toolbar filter
                        (`products.tsx:716`) — a native `<select>` paints its menu with the
                        OS highlight, which is the blue block this replaces. */}
                    <div className="relative mt-1">
                      <button
                        type="button"
                        onClick={() => setMenuTypeOpen((o) => !o)}
                        aria-expanded={menuTypeOpen}
                        className="relative w-full appearance-none rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-sm font-medium text-gray-700 outline-none focus:border-gray-400"
                      >
                        {settings.menuType === 'partial' ? 'Partial Menu' : 'Full Menu'}
                        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                      </button>
                      {menuTypeOpen && (
                        <>
                          <div className="fixed inset-0" onClick={() => setMenuTypeOpen(false)} />
                          <div className="absolute left-0 right-0 top-full z-50 mt-1 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                            {(['full', 'partial'] as const).map((v) => (
                              <button
                                key={v}
                                type="button"
                                onClick={() => {
                                  patch('menuType', v);
                                  setMenuTypeOpen(false);
                                }}
                                className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                                  settings.menuType === v ? 'font-semibold text-gray-900' : 'text-gray-700'
                                }`}
                              >
                                {v === 'full' ? 'Full Menu' : 'Partial Menu'}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Which station this browser is. A separate control from Menu Type
                        because the mode is the kitchen's setting and the pin is the
                        machine's — both live on the same blob otherwise, and every
                        screen would show every station. */}
                    {settings.menuType === 'partial' && (
                      <div>
                        <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                          This Screen
                        </label>
                        <div className="relative mt-1">
                          <button
                            type="button"
                            onClick={() => setStationOpen((o) => !o)}
                            aria-expanded={stationOpen}
                            className="relative w-full appearance-none rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-sm font-medium text-gray-700 outline-none focus:border-gray-400"
                          >
                            {(stationId && panes.find((p) => p.id === stationId)?.name) || 'All stations'}
                            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                          </button>
                          {stationOpen && (
                            <>
                              <div className="fixed inset-0" onClick={() => setStationOpen(false)} />
                              <div className="absolute left-0 right-0 top-full z-50 mt-1 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                                {[
                                  { id: null, name: 'All stations' },
                                  ...settings.menus.map((m) => ({ id: m.id, name: m.name })),
                                  { id: KDS_UNASSIGNED_ID, name: 'Unassigned' },
                                ].map((opt) => (
                                  <button
                                    key={opt.id ?? '__all'}
                                    type="button"
                                    onClick={() => {
                                      pinStation(opt.id);
                                      setStationOpen(false);
                                    }}
                                    className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                                      stationId === opt.id ? 'font-semibold text-gray-900' : 'text-gray-700'
                                    }`}
                                  >
                                    {opt.name}
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                        <p className="mt-1 text-[10px] leading-snug text-gray-400">
                          Saved in this browser only, so each kitchen screen shows its own station.
                        </p>
                      </div>
                    )}

                    {settings.menuType === 'partial' && (
                      <div className="mt-3 flex flex-col gap-2">
                        <button
                          type="button"
                          onClick={addMenu}
                          className="w-full rounded-lg border border-black bg-black px-3 py-2 text-sm font-semibold text-white hover:bg-gray-800"
                        >
                          + Add Partial Menu
                        </button>
                        {settings.menus.map((m) => {
                          const covers = menuLineCount(boardTickets, m);
                          const seats = m.tables.length + m.areas.length;
                          return (
                            <div key={m.id} className="flex items-center gap-2 rounded-lg border border-gray-200 p-2">
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-gray-900">{m.name}</p>
                                <p className="text-[11px] font-semibold text-gray-500">
                                  {m.categories.length === 0
                                    ? 'no categories yet'
                                    : `${m.categories.length} ${m.categories.length === 1 ? 'category' : 'categories'}`}{' '}
                                  · cooks {covers} of {totalLines} lines ·{' '}
                                  {seats === 0 ? 'every seat' : `${seats} ${seats === 1 ? 'seat filter' : 'seat filters'}`}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setMenuEditorId(m.id)}
                                aria-label={`Edit ${m.name}`}
                                title="Edit"
                                className="flex shrink-0 items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
                              >
                                <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteMenu(m.id)}
                                aria-label={`Delete ${m.name}`}
                                title="Delete"
                                className="flex shrink-0 items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-red-50"
                              >
                                <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Board order — how cards cluster inside a lane, which field drives
                      the sequence, and which way it runs. */}
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-500">Group By</label>
                    <select
                      value={settings.groupBy}
                      onChange={(e) => patch('groupBy', e.target.value as KdsGroupKey)}
                      className="mt-1 w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-black"
                    >
                      {(Object.keys(KDS_GROUP_LABELS) as KdsGroupKey[]).map((k) => (
                        <option key={k} value={k}>{KDS_GROUP_LABELS[k]}</option>
                      ))}
                    </select>
                    <label className="mt-2 block text-[10px] font-semibold uppercase tracking-wide text-gray-500">Sort By</label>
                    <select
                      value={settings.sortBy}
                      onChange={(e) => patch('sortBy', e.target.value as KdsSortKey)}
                      className="mt-1 w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-black"
                    >
                      {(Object.keys(KDS_SORT_LABELS) as KdsSortKey[]).map((k) => (
                        <option key={k} value={k}>{KDS_SORT_LABELS[k]}</option>
                      ))}
                    </select>
                    <label className="mt-2 block text-[10px] font-semibold uppercase tracking-wide text-gray-500">Direction</label>
                    <select
                      value={settings.sortDirection}
                      onChange={(e) => patch('sortDirection', e.target.value as 'asc' | 'desc')}
                      className="mt-1 w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-black"
                    >
                      <option value="asc">Oldest / lowest first</option>
                      <option value="desc">Newest / highest first</option>
                    </select>
                  </div>

                  {/* Display */}
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-wide text-gray-500">Display</label>
                    <div className="flex flex-col">
                      <label className="flex items-center justify-between rounded-lg px-2 py-2 hover:bg-gray-50">
                        <span className="text-sm font-semibold text-gray-900">Display &quot;Completed&quot; Items Separately</span>
                        <Toggle checked={settings.displayCompletedSeparately} onChange={(v) => patch('displayCompletedSeparately', v)} />
                      </label>
                      <label className="flex items-center justify-between rounded-lg px-2 py-2 hover:bg-gray-50">
                        <span className="text-sm font-semibold text-gray-900">Display Customer Details</span>
                        <Toggle checked={settings.displayCustomerDetails} onChange={(v) => patch('displayCustomerDetails', v)} />
                      </label>
                      <label className="flex items-center justify-between rounded-lg px-2 py-2 hover:bg-gray-50">
                        <span className="text-sm font-semibold text-gray-900">Hide Item Thumbnails</span>
                        <Toggle checked={settings.hideThumbnails} onChange={(v) => patch('hideThumbnails', v)} />
                      </label>
                    </div>
                    <label className="mt-2 block text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                      Flag a ticket late after
                    </label>
                    <select
                      value={settings.lateMinutes}
                      onChange={(e) => patch('lateMinutes', Number(e.target.value))}
                      className="mt-1 w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-black"
                    >
                      {LATE_CHOICES.map((m) => (
                        <option key={m} value={m}>
                          {m === 0 ? 'Never' : `${m} minutes`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={resetSettings}
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-900 hover:bg-gray-50"
                  >
                    Reset all settings to defaults
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Stacked on top of the settings drawer's left edge: opening a menu never
              closes the drawer behind it, and dismissing this leaves it live. */}
          {menuEditor && (
            <div className="kds-menu-editor" onClick={() => setMenuEditorId(null)}>
              <KdsMenuEditor
                menu={menuEditor}
                onChange={(next) => mapMenu(menuEditor.id, () => next)}
                onClose={() => setMenuEditorId(null)}
                categoryOptions={categoryOptions}
                seatOptions={seatOptions}
              />
            </div>
          )}
        </>
)}

    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                  One partial menu, edited in its own drawer                 */
/* -------------------------------------------------------------------------- */
//
// Slides in beside the settings drawer rather than replacing it, so the operator can
// watch the board re-scope while ticking categories. Every field writes straight
// through to settings, so there is nothing to save and no draft to fall out of sync.

interface KdsMenuEditorProps {
  menu: KdsMenu;
  onChange: (next: KdsMenu) => void;
  onClose: () => void;
  categoryOptions: { category: string; count: number; thumb?: string }[];
  seatOptions: { areas: { area: string; count: number }[]; tables: { name: string; area: string }[] };
}

function KdsMenuEditor({ menu, onChange, onClose, categoryOptions, seatOptions }: KdsMenuEditorProps) {
  const [seatsOpen, setSeatsOpen] = useState(false);
  // The picker lists the catalog PLUS whatever is on the board, and that second half
  // shrinks while a search or type filter is on. So the master tick only adds or removes
  // what is currently listed — a blanket replace would silently drop categories the menu
  // owns that the filtered list happens not to show right now.
  const listed = categoryOptions.map((c) => c.category);
  const allOn = listed.length > 0 && listed.every((c) => menu.categories.includes(c));
  const someOn = listed.some((c) => menu.categories.includes(c));

  // Indeterminate is a DOM property, not an attribute, so the master tick needs a ref.
  const masterRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (masterRef.current) masterRef.current.indeterminate = someOn && !allOn;
  }, [someOn, allOn]);

  const toggleCategory = (category: string) =>
    onChange({
      ...menu,
      categories: menu.categories.includes(category)
        ? menu.categories.filter((c) => c !== category)
        : [...menu.categories, category],
    });

  const toggleSeat = (kind: 'tables' | 'areas', value: string) => {
    const next = menu[kind].includes(value) ? menu[kind].filter((x) => x !== value) : [...menu[kind], value];
    onChange(kind === 'tables' ? { ...menu, tables: next } : { ...menu, areas: next });
  };

  const seatCount = menu.tables.length + menu.areas.length;
  const seatSummary = seatCount === 0 ? 'All Floors/Tables' : [...menu.areas, ...menu.tables].join(', ');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${menu.name}`}
      className="kds-drawer-in flex h-full flex-col bg-white shadow-2xl"
      style={{ width: '380px', maxWidth: '100%', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex shrink-0 items-center gap-3 border-b border-gray-200 px-4 py-[13px]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close menu editor"
          className="text-lg leading-none text-gray-500 transition-colors hover:text-gray-900"
        >
          ✕
        </button>
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-bold text-gray-900">{menu.name}</h2>
      </div>

      <div className="kds-drawer-scroll flex-1 overflow-y-auto px-4 py-4">
        <label htmlFor="kds-menu-name" className="block text-[13px] font-bold text-gray-900">
          Partial Menu Name
        </label>
        <input
          id="kds-menu-name"
          type="text"
          value={menu.name}
          onChange={(e) => onChange({ ...menu, name: e.target.value })}
          className="mt-1 w-full border-b border-gray-300 pb-1 text-[13px] text-gray-700 outline-none focus:border-black"
        />

        {/* Seats. One button because the row is a summary; the checklist needs multiple
            floors ticked at once, which a native select cannot express. */}
        <div className="relative mt-4">
          <button
            type="button"
            onClick={() => setSeatsOpen((v) => !v)}
            aria-expanded={seatsOpen}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-gray-300 bg-white px-3 py-3 text-left"
          >
            <span className="text-[12px] font-bold text-gray-900">Floors/Tables Assigned</span>
            <span className="flex min-w-0 items-center gap-1 text-[12px] text-gray-600">
              <span className="truncate">{seatSummary}</span>
              <span aria-hidden="true">▾</span>
            </span>
          </button>
          {seatsOpen && (
            <>
              <div className="fixed inset-0" onClick={() => setSeatsOpen(false)} />
              <div className="kds-drawer-scroll absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-gray-300 bg-white p-2 shadow-lg">
                {seatOptions.areas.map(({ area, count }) => (
                  <label
                    key={area}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-[12px] text-gray-800 hover:bg-gray-50"
                  >
                    <input
                      type="checkbox"
                      checked={menu.areas.includes(area)}
                      onChange={() => toggleSeat('areas', area)}
                      className="h-4 w-4 accent-gray-900"
                    />
                    <span className="min-w-0 flex-1 truncate">{area}</span>
                    <span className="shrink-0 text-gray-400">({count})</span>
                  </label>
                ))}
                {seatOptions.tables.map((t) => (
                  <label
                    key={t.name}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-[12px] text-gray-800 hover:bg-gray-50"
                  >
                    <input
                      type="checkbox"
                      checked={menu.tables.includes(t.name)}
                      onChange={() => toggleSeat('tables', t.name)}
                      className="h-4 w-4 accent-gray-900"
                    />
                    <span className="min-w-0 flex-1 truncate">{t.name}</span>
                    <span className="shrink-0 text-[10px] text-gray-400">{t.area}</span>
                  </label>
                ))}
                <p className="px-1 pt-2 text-[10px] text-gray-400">
                  Seats only filter dine-in tickets — a takeaway or delivery has no table, so it always shows.
                </p>
              </div>
            </>
          )}
        </div>

        <div className="mt-5 flex items-start gap-3">
          <input
            ref={masterRef}
            type="checkbox"
            checked={allOn}
            onChange={() =>
              onChange({
                ...menu,
                categories: allOn
                  ? menu.categories.filter((c) => !listed.includes(c))
                  : [...new Set([...menu.categories, ...listed])],
              })
            }
            aria-label="Select all categories"
            className="mt-1 h-4 w-4 shrink-0 accent-gray-900"
          />
          <div className="min-w-0">
            <h3 className="text-[13px] font-bold text-gray-900">Select Categories ({menu.categories.length})</h3>
            <p className="text-[11px] text-gray-500">Tick a category to cook it on this screen</p>
          </div>
        </div>

        <ul className="mt-2 divide-y divide-gray-200 rounded-lg border border-gray-200">
          {categoryOptions.map(({ category, count, thumb }) => {
            const on = menu.categories.includes(category);
            return (
              <li key={category}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-gray-50">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggleCategory(category)}
                    className="h-4 w-4 shrink-0 accent-gray-900"
                  />
                  {thumb && <img src={thumb} alt="" className="h-8 w-8 shrink-0 rounded-md object-cover" />}
                  <span className="min-w-0 flex-1 truncate text-[12px] font-bold uppercase tracking-wide text-gray-900">
                    {category}
                  </span>
                  {/* Deals are bundles the catalog does not sell, so they have no product
                      count to quote; an empty pair of brackets would just read as broken. */}
                  {count > 0 && (
                    <span className="shrink-0 text-[12px] text-gray-500">({on ? count : 0}/{count})</span>
                  )}
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                       One board, scoped to one menu                        */
/* -------------------------------------------------------------------------- */
//
// Extracted from KitchenScreen so the split view can render one of these per partial
// menu without duplicating the drawer, the prefs effects or the settings listener.
// Every board — the single Full Menu one and each partial-menu pane — renders the same
// way, which is the point: the pane's width is set by its parent, not by a breakpoint.

interface KdsBoardProps {
  orders: PosOrder[];
  /** `null` is Full Menu: every line shows. */
  menu: KdsMenu | null;
  settings: KdsSettings;
  now: number;
  itemDoneMap: Record<string, boolean>;
  onToggleItemDone: (key: string) => void;
  /** Resolves a table name to its floor section, which an order does not carry. */
  areaOfTable: (table: string) => string;
}

function KdsBoard({
  orders,
  menu,
  settings,
  now,
  itemDoneMap,
  onToggleItemDone,
  areaOfTable,
}: KdsBoardProps) {
  // A ticket belongs on this board when its seat is served by this menu AND the menu
  // owns at least one of its lines.
  const scopedOrders = useMemo(
    () =>
      orders.filter((o) =>
        ticketShowsOnMenu(
          { orderType: o.orderType, tableNumber: o.tableNumber, lines: o.items },
          menu,
          areaOfTable,
        ),
      ),
    [orders, menu, areaOfTable],
  );

  // The drawer's Sorting control. Applied to the three working columns only.
  const sortOrders = useMemo(
    () => kdsOrderComparator(settings.sortBy, settings.sortDirection, orderOvertimeMs),
    [settings.sortBy, settings.sortDirection],
  );

  // Buckets for the 4 columns
  const placedList = useMemo(
    () =>
      scopedOrders
        .filter((o) => mapOrderToBoardColumn(o) === 'placed')
        .sort(sortOrders),
    [scopedOrders, sortOrders],
  );

  const preparingList = useMemo(
    () =>
      scopedOrders
        .filter((o) => mapOrderToBoardColumn(o) === 'preparing')
        .sort(sortOrders),
    [scopedOrders, sortOrders],
  );

  const readyList = useMemo(
    () =>
      scopedOrders
        .filter((o) => mapOrderToBoardColumn(o) === 'ready')
        .sort(sortOrders),
    [scopedOrders, sortOrders],
  );

  // Completed stays a fixed newest-first log: it is capped at the latest 30, so
  // routing it through an ascending sort would drop today's served tickets off the
  // bottom of the list.
  const completedList = useMemo(
    () =>
      scopedOrders
        .filter((o) => mapOrderToBoardColumn(o) === 'completed')
        .sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt))
        .slice(0, 30), // Show latest 30 completed
    [scopedOrders],
  );

  // The lane's late tally, so a cook sees how deep the backlog is without counting.
  const lateOf = (list: PosOrder[]) =>
    settings.lateMinutes > LATE_OFF
      ? list.filter((o) => isLate(stageEnteredAt(o), now, settings.lateMinutes)).length
      : 0;

  // Group By clusters the lane's already-sorted cards, so a heading is emitted wherever
  // the key changes. `null` is 'none' — no headings, no extra markup.
  const groupLabelOf = (o: PosOrder): string | null =>
    settings.groupBy === 'order-type'
      ? ORDER_TYPE_LABEL[o.orderType] ?? o.orderType
      : settings.groupBy === 'payment-status'
        ? o.status
        : null;

  const allColumns: {
    key: BoardColumnKey;
    label: string;
    list: PosOrder[];
    late: number;
  }[] = [
    { key: 'placed', label: 'Placed', list: placedList, late: lateOf(placedList) },
    { key: 'preparing', label: 'Preparing', list: preparingList, late: lateOf(preparingList) },
    { key: 'ready', label: 'Ready', list: readyList, late: lateOf(readyList) },
    { key: 'completed', label: 'Completed', list: completedList, late: lateOf(completedList) },
  ];

  // "Display Completed Items Separately" off drops the lane entirely — served
  // tickets stay in Order History, which is where the completed column duplicates it.
  const columns = settings.displayCompletedSeparately
    ? allColumns
    : allColumns.filter((c) => c.key !== 'completed');
  // Literal class names, not a template: Tailwind only emits what it can see in source.
  const headerCols = columns.length === 4 ? 'grid-cols-2 xl:grid-cols-4' : 'grid-cols-2 xl:grid-cols-3';
  // The lanes take the SAME literal count as their headers. The `md:` gate this used to
  // branch on measured the viewport, so any board narrower than 768px — a pane, or the
  // admin shell beside its sidebar — stacked the lanes under side-by-side headers.
  const laneCols = headerCols;
  // A grid row is content-sized by default, so the tallest lane (Completed holds 30
  // tickets) decides how tall EVERY lane is. Pinning the row to the board's own height
  // makes each lane scroll its own overflow instead, so all of them are the same height.
  const laneRows = 'grid-rows-[repeat(2,minmax(0,1fr))] xl:grid-rows-[minmax(0,1fr)]';

  return (
    <>
      {/* Reference Structure: 4 Stage Column Headers at the very top */}
      <div className={`grid shrink-0 gap-3 ${headerCols}`}>
        {columns.map((col) => (
          <div
            key={col.key}
            className="flex flex-col items-center justify-center rounded-t-xl bg-black px-2 py-2.5 text-center"
          >
            <h2 className="text-sm font-bold tracking-tight text-white">
              {col.label}
            </h2>
            <span className="text-xs font-semibold text-red-600 tabular-nums">
              {String(col.list.length).padStart(2, '0')}
            </span>
            {col.late > 0 && (
              <span className="mt-1 rounded-full bg-red-600 px-1.5 py-px text-[9px] font-black uppercase tracking-wide text-white">
                {col.late} late
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Main Kanban Content Area */}
      <main className={`grid min-h-0 flex-1 gap-3 bg-[#f1f3f5] dark:bg-[#1c1c1c] ${laneCols} ${laneRows} ${settings.separateScrolling ? 'overflow-hidden' : 'overflow-y-auto scrollbar-hide'}`}>
        {columns.map((col) => (
          <div
            key={col.key}
            className="flex min-h-0 flex-col overflow-hidden rounded-b-xl border-2 border-black bg-[#eef1f4] dark:border-neutral-600 dark:bg-[#242424]"
          >
            {/* Lanes sit side by side, so each always scrolls its own overflow —
                letting one lane's content set the row height is what made Completed
                taller than the rest. `separateScrolling` below still governs whether
                the board itself takes a second scroller. */}
            <div className="flex-1 space-y-3.5 overflow-y-auto p-3 scrollbar-hide">
              {col.list.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-white/60 p-4 text-center">
                  <p className="text-xs font-medium text-gray-400">No {col.label.toLowerCase()} tickets</p>
                </div>
              ) : (
                col.list.flatMap((order, idx) => {
                  const group = groupLabelOf(order);
                  const prev = idx === 0 ? null : groupLabelOf(col.list[idx - 1]);
                  const heading = group !== null && group !== prev;
                  return (
                    <Fragment key={`${order.orderNumber}-${order.createdAt}`}>
                      {heading && (
                        <p className="pt-1 text-[10px] font-black uppercase tracking-widest text-gray-500">
                          {group}{' '}
                          <span className="font-bold text-gray-400">
                            {col.list.filter((o) => groupLabelOf(o) === group).length}
                          </span>
                        </p>
                      )}
                      <KitchenOrderCard
                        order={order}
                        columnKey={col.key}
                        now={now}
                        itemDoneMap={itemDoneMap}
                        onToggleItemDone={onToggleItemDone}
                        menu={menu}
                        lateMinutes={settings.lateMinutes}
                        cardExpandMode={settings.cardExpandMode}
                        hideThumbnails={settings.hideThumbnails}
                        displayCustomerDetails={settings.displayCustomerDetails}
                      />
                    </Fragment>
                  );
                })
              )}
            </div>
          </div>
        ))}
      </main>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*                            Kitchen Order Card                              */
/* -------------------------------------------------------------------------- */

interface KitchenOrderCardProps {
  order: PosOrder;
  columnKey: BoardColumnKey;
  now: number;
  itemDoneMap: Record<string, boolean>;
  onToggleItemDone: (key: string) => void;
  menu?: KdsMenu | null;
  lateMinutes?: number;
  cardExpandMode?: boolean;
  hideThumbnails?: boolean;
  displayCustomerDetails?: boolean;
}

function KitchenOrderCard({
  order,
  columnKey,
  now,
  itemDoneMap,
  onToggleItemDone,
  menu = null,
  lateMinutes = 0,
  cardExpandMode = false,
  hideThumbnails = false,
  displayCustomerDetails = false,
}: KitchenOrderCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close context menu on click outside
  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  // Real invoice number string formatted as BP-00001, BP-00014
  const invoiceNumber = useMemo(() => {
    return `BP-${String(order.orderNumber).padStart(5, '0')}`;
  }, [order.orderNumber]);

  // This station's lines as absolute indices, so the per-item tick keys stay put
  // whether or not the ticket is shared with another menu.
  const scope = useMemo(() => scopeTicket({ lines: order.items }, menu), [order.items, menu]);
  const sharedTicket = menu !== null && scope.length !== order.items.length;

  // New-items bar, dine-in only. The acknowledgement is keyed on the flag
  // pattern rather than a boolean so a later addition re-arms the bar by
  // itself. Tapping it moves the new lines up immediately, then a 10s grace
  // clears the store flags — which is what actually removes the bar.
  const [ackedPattern, setAckedPattern] = useState('');
  const newItemIdxs = useMemo(
    () =>
      order.items.reduce<number[]>(
        (acc, it, i) =>
          it.isNewItem === true && scope.includes(i) ? [...acc, i] : acc,
        [],
      ),
    [order.items, scope],
  );
  const newPattern = newItemIdxs.join(',');
  const showNewBar = order.orderType === 'dine-in' && newItemIdxs.length > 0;
  const showNewGroup = showNewBar && newPattern !== ackedPattern;
  const acknowledgeNewItems = () => {
    if (!showNewGroup) return;
    setAckedPattern(newPattern);
    window.setTimeout(() => {
      clearItemNewFlags(order.orderNumber, order.createdAt);
      setAckedPattern('');
    }, 10_000);
  };

  // The bar reads the stage itself: 25 / 50 / 75 / 100. Per-item state lives in the
  // gauge + tick circles, not here.
  const pct = STAGE_FILL[columnKey];

  // Time labels
  const elapsed = elapsedLabel(order.createdAt);
  const createdLabel = elapsed === 'Just now' ? 'Created just now' : `Created ${elapsed} ago`;
  const late = isLate(stageEnteredAt(order), now, lateMinutes);
  const createdTime = new Date(order.createdAt).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  // Updated time
  const updatedTime = order.timestamp || createdTime;
  const isUpdated = columnKey === 'preparing' || columnKey === 'ready';

  // Completed time
  const completedTime = order.completedAt
    ? new Date(order.completedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : createdTime;

  // Header styling based on Order Type — solid fills, no gradient.
  // Dine In / Delivery: black, white text.  Walk In / Takeaway: black, white text.
  const headerGradient = useMemo(() => {
    switch (order.orderType) {
      case 'dine-in':
        return 'bg-black text-white';
      case 'takeaway':
        return 'bg-black text-white';
      case 'delivery':
        return 'bg-black text-white';
      default:
        return 'bg-gradient-to-r from-zinc-800 to-zinc-700 text-white';
    }
  }, [order.orderType]);

  const orderTypeLabel = useMemo(() => {
    switch (order.orderType) {
      case 'dine-in':
        return order.tableNumber ? `Dine In · ${order.tableNumber}` : 'Dine In';
      case 'takeaway':
        return 'Takeaway';
      case 'delivery':
        return 'Delivery';
      default:
        return 'Order';
    }
  }, [order.orderType, order.tableNumber]);

  // Customer details are opt-in on the drawer: the kitchen board is often on a
  // screen facing the floor, so no guest name shows unless asked for. `customerName`
  // arrives only on a held dine-in mirror, hence the string guards.
  const customerName = typeof order.customerName === 'string' ? order.customerName : '';
  const tableNumber = typeof order.tableNumber === 'string' ? order.tableNumber : '';
  // A table's NAME already reads "Table 04" across the app, so the word is dropped here
  // — labelling the raw value would print "Table: Table 04".
  const tableBare = tableNumber.replace(/^table\s+/i, '');
  // A lone digit pads to two, matching the card's (01) quantity and the lane counters.
  // A name that is not purely a number ("Patio 2") is left exactly as the admin typed it.
  const tableLabel = /^\d$/.test(tableBare) ? `0${tableBare}` : tableBare;
  const waiterName = typeof order.waiterName === 'string' ? order.waiterName : '';
  const cashierName = typeof order.cashier === 'string' ? order.cashier : '';
  const showCustomerRow =
    displayCustomerDetails && Boolean(customerName || tableNumber || waiterName || cashierName);

  // Stage Transitions
  const handleAdvance = () => {
    if (columnKey === 'placed') {
      setOrderKitchenStatus(order.orderNumber, order.createdAt, 'preparing');
    } else if (columnKey === 'preparing') {
      setOrderKitchenStatus(order.orderNumber, order.createdAt, 'ready');
    } else if (columnKey === 'ready') {
      setOrderKitchenStatus(order.orderNumber, order.createdAt, 'served');
    }
  };

  const handleRecall = () => {
    if (columnKey === 'preparing') {
      setOrderKitchenStatus(order.orderNumber, order.createdAt, 'new');
    } else if (columnKey === 'ready') {
      setOrderKitchenStatus(order.orderNumber, order.createdAt, 'preparing');
    } else if (columnKey === 'completed') {
      setOrderKitchenStatus(order.orderNumber, order.createdAt, 'ready');
    }
  };

  const handlePrint = (e: React.MouseEvent) => {
    e.stopPropagation();
    printKOT(order, menu);
  };

  return (
    <article className={`group relative flex flex-col overflow-hidden rounded-2xl border border-gray-200/80 bg-white shadow-sm transition-all hover:shadow-md ${cardExpandMode ? 'ring-2 ring-black' : ''}`}>
      {/* 1. Card Header Banner */}
      <div className={`grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-2 px-3 py-2.5 ${headerGradient}`}>
        {/* Left flank: POS badge, with the On Hold chip beneath it when the ticket is held. */}
        <div className="flex flex-col items-start gap-1">
          <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-black shadow-xs">
            POS
          </span>
          {order.onHold === true && (
            <span className="shrink-0 rounded-full bg-white px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-black">
              On Hold
            </span>
          )}
        </div>

        {/* Centre: order type over the invoice, both on the card's axis. */}
        <div className="min-w-0">
          <h3 className="truncate text-center text-sm font-black tracking-tight drop-shadow-xs text-red-600">
            {orderTypeLabel}
          </h3>
          <div className="mt-1 flex justify-center">
            <span className="font-mono text-xs font-bold text-black bg-white ring-1 ring-white/25 px-2.5 py-0.5 rounded-md tracking-wider shadow-2xs">
              {invoiceNumber}
            </span>
          </div>
        </div>

          <div className="relative justify-self-end shrink-0" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="flex h-6 w-6 items-center justify-center rounded-full opacity-80 transition-all hover:bg-white/20 hover:opacity-100"
              aria-label="Order actions"
            >
              <MoreVertical className="h-4 w-4" />
            </button>

            {/* Context Dropdown */}
            {menuOpen && (
              <div className="absolute right-0 top-7 z-20 w-48 rounded-xl border border-gray-200 bg-white p-1 shadow-lg text-gray-800">
                <div className="px-2.5 py-1 text-[10px] font-bold text-gray-400 uppercase tracking-wider border-b border-gray-100">
                  Invoice {invoiceNumber}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    printKOT(order, menu);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold hover:bg-gray-100"
                >
                  <Printer className="h-3.5 w-3.5 text-gray-500" />
                  Print Kitchen Slip
                </button>
                {columnKey !== 'placed' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      handleRecall();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-amber-600 hover:bg-amber-50"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    Recall Previous Stage
                  </button>
                )}
                {columnKey !== 'completed' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      handleAdvance();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-emerald-600 hover:bg-emerald-50"
                  >
                    <ArrowRight className="h-3.5 w-3.5" />
                    Advance to Next
                  </button>
                )}
              </div>
            )}
          </div>
      </div>

      {/* 1b. Customer / server line — only when the drawer asks for it. Two columns, not
          a wrapping flex line: Name and Table hug the left edge, Waiter and Cashier
          the right. Each cell pins its own `col-start`, so a ticket with no waiter (a
          delivery) or no table (a takeaway) cannot slide the survivors into the wrong
          column the way plain flow would. */}
      {showCustomerRow && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 px-3 pt-2 text-[11px] font-semibold text-gray-600">
          {customerName && (
            <span className="col-start-1 min-w-0 max-w-full justify-self-start truncate">
              <span className="text-red-600">Name:</span>{' '}
              <span className="text-gray-900">{customerName}</span>
            </span>
          )}
          {waiterName && (
            <span className="col-start-2 min-w-0 max-w-full justify-self-end truncate text-right">
              <span className="text-red-600">Waiter:</span> {waiterName}
            </span>
          )}
          {tableNumber && (
            <span className="col-start-1 min-w-0 max-w-full justify-self-start truncate">
              <span className="text-red-600">Table:</span> {tableLabel}
            </span>
          )}
          {cashierName && (
            <span className="col-start-2 min-w-0 max-w-full justify-self-end truncate text-right">
              <span className="text-red-600">Cashier:</span> {cashierName}
            </span>
          )}
        </div>
      )}

      {/* 2. Progress Bar Row */}
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100">
          <div
            className="h-full rounded-full bg-black transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="text-[10px] font-bold text-red-600 tabular-nums">{pct}%</span>
      </div>

      {/* 3. Timestamps Row */}
      <div className="space-y-0.5 px-3 pt-1.5 text-[11px]">
        {/* Updated timestamp if applicable */}
        {isUpdated && (
          <div className="flex items-center justify-between text-amber-600 font-semibold">
            <span className="flex items-center gap-1">
              <RefreshCw className="h-3 w-3" />
              <span>In Kitchen</span>
            </span>
            <span className="tabular-nums text-gray-600">{updatedTime}</span>
          </div>
        )}

        {/* Created timestamp — reads late once the drawer's threshold is passed */}
        <div className={`flex items-center justify-between font-medium ${late ? 'text-red-600' : 'text-gray-500'}`}>
          <span className="flex items-center gap-1">
            <Clock className={`h-3 w-3 ${late ? 'text-red-600' : 'text-gray-400'}`} />
            <span className={late ? 'font-bold' : undefined}>
              {late ? `LATE · ${createdLabel}` : createdLabel}
            </span>
          </span>
          <span className={`tabular-nums font-semibold ${late ? 'text-red-600' : 'text-gray-700'}`}>{createdTime}</span>
        </div>

        {/* Completed timestamp banner */}
        {columnKey === 'completed' && (
          <div className="flex items-center justify-between text-emerald-600 font-semibold pt-0.5">
            <span className="flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3" />
              <span>Completed</span>
            </span>
            <span className="tabular-nums text-gray-600">{completedTime}</span>
          </div>
        )}
      </div>

      {/* 4. Items List */}
      <div className="flex-1 px-3 py-2.5">
        <ol className="space-y-3">
          {(showNewGroup
            ? [
                ...newItemIdxs,
                ...scope.filter((i) => !newItemIdxs.includes(i)),
              ]
            : scope
          ).map((idx, pos) => {
            const item = order.items[idx];
            const itemKey = itemDoneKey(order, idx);
            const isDone = columnKey === 'completed' || Boolean(itemDoneMap[itemKey]);
            // A tick on a Ready line is final — it never reverses.
            const tickLocked = columnKey === 'ready' && isDone;

            // Product image path with fallback
            const imgId = item.id.split('-')[0];
            const imgSrc = `/products/p${imgId}.png?v=11`;

            // Parse specs / modifiers
            const parsedModifiers: string[] = [];
            if (item.notes) {
              item.notes
                .split(/[,;\n]/)
                .map((s) => s.trim())
                // The size reaches the card by a second route: free text in `notes`
                // ("Size: Large, Well baked"), so the first segment is dropped here while
                // the genuine instructions — "Well baked", "Extra cheese" — still print.
                .filter((s) => s && !/^size\b/i.test(s))
                .forEach((s) => parsedModifiers.push(s));
            }
            if (item.dealItems && item.dealItems.length > 0) {
              item.dealItems.forEach((d) => parsedModifiers.push(`+ ${d}`));
            }
            const courseNo = (item as { course?: number }).course;
            if (courseNo) parsedModifiers.push(`Course ${courseNo}`);

            // The till embeds the chosen size in the line name ("Chicken Tikka (Small)")
            // and keys the line `${productId}-${variant}`, so the suffix is dropped only
            // where it really is this line's own variant. A deal line's id tail is its
            // flavours and its name carries no parenthetical, so it is never touched.
            const variant = item.id.split('-').slice(1).join('-');
            const sizeSuffix = ` (${variant})`;
            const displayName =
              variant && item.name.endsWith(sizeSuffix)
                ? item.name.slice(0, -sizeSuffix.length)
                : item.name;

            return (
              <Fragment key={item.id || idx}>
                {/* Dine-in only. Tapping acknowledges the group: the lines drop
                    back into the normal list immediately and the bar itself goes
                    when the 10s grace clears the flags. */}
                {showNewBar && pos === 0 && (
                  <li className="list-none">
                    <button
                      type="button"
                      onClick={acknowledgeNewItems}
                      disabled={!showNewGroup}
                      className="flex w-full items-center gap-1.5 rounded-md bg-green-700 px-2.5 py-1.5 text-left text-[11px] font-black uppercase tracking-wide text-white transition-opacity disabled:opacity-70"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New items
                    </button>
                  </li>
                )}

                {showNewGroup && pos === newItemIdxs.length && (
                  <li className="list-none rounded-md bg-gray-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-gray-500">
                    Already ordered
                  </li>
                )}

                <li className={`group/item flex items-center gap-2.5 transition-colors ${(item as { course?: number; fired?: boolean }).course && !(item as { fired?: boolean }).fired ? 'opacity-45' : ''}`}>
                {/* Food Thumbnail Image */}
                {!hideThumbnails && (
                <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-gray-100 bg-gray-50 p-0.5 shadow-2xs">
                  <img
                    src={imgSrc}
                    alt={item.name}
                    className="h-full w-full object-contain"
                    onError={(e) => {
                      // Fallback image if specific product image not found
                      const target = e.currentTarget;
                      if (!target.src.includes('cart-bag')) {
                        target.src = '/products/cart-bag.png';
                      }
                    }}
                  />
                </div>
                )}

                {/* Quantity Pill Badge, shown as (01) */}
                <div className="flex shrink-0">
                  <span className="inline-flex items-center justify-center rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-red-600">
                    {`(${String(item.quantity).padStart(2, '0')})`}
                  </span>
                </div>

                {/* Item Details */}
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-xs font-bold leading-snug transition-colors ${
                      isDone ? 'text-gray-400 line-through' : 'text-gray-900'
                    }`}
                  >
                    {displayName}
                  </p>

                  {/* Modifiers & Options in uppercase subtle font */}
{parsedModifiers.length > 0 && (
                      <div className="mt-0.5 space-y-0.5 text-[9px] font-semibold uppercase tracking-wide text-gray-500">
                        {parsedModifiers.map((mod, modIdx) => (
                          <p key={modIdx}>{mod}</p>
                        ))}
                      </div>
                    )}
                  </div>

                {/* Stage gauge readout (25 / 50 / 75% by column) beside the item's own
                    tick control, which is the 100% state. Hidden in Completed. */}
                {columnKey !== 'completed' && (
                <div className="flex shrink-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="flex h-5 w-5 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-500"
                  >
                    <span
                      className="h-3 w-3 rounded-full transition-all duration-300"
                      style={{
                        background: `conic-gradient(currentColor ${STAGE_FILL[columnKey]}%, transparent ${STAGE_FILL[columnKey]}%)`,
                      }}
                    />
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleItemDone(itemKey)}
                    disabled={columnKey === 'placed' || tickLocked}
                    title={tickLocked ? undefined : isDone ? 'Mark as cooking' : 'Mark item completed'}
                    className="shrink-0 transition-transform active:scale-90 disabled:cursor-default"
                  >
                    {isDone ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-white shadow-2xs">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    ) : (
                      <span className="h-5 w-5 rounded-full border border-gray-300 bg-white transition-colors hover:border-emerald-500" />
                    )}
                  </button>
                </div>
                )}
                </li>
              </Fragment>
            );
          })}
        </ol>

        {/* A partial menu shows only its own lines, so say how much of the ticket
            the rest belongs to someone else. */}
        {sharedTicket && (
          <p className="mt-2 border-t border-dashed border-gray-200 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-400">
            {scope.length} of {order.items.length} lines for {menu?.name}
          </p>
        )}
      </div>

      {/* 5. Bottom Action Bar (Reference Structure) */}
      <BottomActionBar
        columnKey={columnKey}
        onAdvance={handleAdvance}
        onRecall={handleRecall}
        onPrint={handlePrint}
      />
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/*                     Bottom Stage Action Bar Component                       */
/* -------------------------------------------------------------------------- */

interface BottomActionBarProps {
  columnKey: BoardColumnKey;
  onAdvance: () => void;
  onRecall: () => void;
  onPrint: (e: React.MouseEvent) => void;
}

function BottomActionBar({
  columnKey,
  onAdvance,
  onRecall,
  onPrint,
}: BottomActionBarProps) {
  // Color tokens matching the reference screenshot:
  // Placed: Royal Blue (#0038ff / bg-blue-600)
  // Preparing: Dark Teal / Sea Green (#1f5f61 / bg-teal-700)
  // Ready: Golden Amber / Orange-Yellow (#e5a00d / bg-amber-500)
  // Completed: Bright Green (#22c55e / bg-emerald-600)

  switch (columnKey) {
    case 'placed':
      return (
        <div className="flex h-11 items-center justify-between bg-black px-3 text-white">
          <button
            type="button"
            onClick={onPrint}
            title="Print KOT Slip"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-white transition-colors hover:bg-white hover:text-blue-700"
          >
            <Printer className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onAdvance}
            className="flex-1 py-2 text-center text-sm font-black tracking-wide transition-transform active:scale-98"
          >
            Placed
          </button>

          <button
            type="button"
            onClick={onAdvance}
            title="Advance to Preparing"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-white transition-colors hover:bg-white hover:text-blue-700"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      );

    case 'preparing':
      return (
        <div className="flex h-11 items-center justify-between bg-black px-3 text-white">
          <button
            type="button"
            onClick={onPrint}
            title="Print KOT Slip"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-white transition-colors hover:bg-white hover:text-teal-800"
          >
            <Printer className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onAdvance}
            className="flex-1 py-2 text-center text-sm font-black tracking-wide transition-transform active:scale-98"
          >
            Preparing
          </button>

          <button
            type="button"
            onClick={onAdvance}
            title="Advance to Ready"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-white transition-colors hover:bg-white hover:text-teal-800"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      );

    case 'ready':
      return (
        <div className="flex h-11 items-center justify-between bg-black px-3 text-white">
          <button
            type="button"
            onClick={onPrint}
            title="Print KOT Slip"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-white transition-colors hover:bg-white hover:text-amber-700"
          >
            <Printer className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onAdvance}
            className="flex-1 py-2 text-center text-sm font-black tracking-wide transition-transform active:scale-98"
          >
            Ready
          </button>

          <button
            type="button"
            onClick={onAdvance}
            title="Advance to Completed"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-white transition-colors hover:bg-white hover:text-amber-700"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      );

    case 'completed':
      return (
        <div className="flex h-11 items-center justify-between bg-black px-3 text-white">
          <button
            type="button"
            onClick={onPrint}
            title="Print Slip"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-white transition-colors hover:bg-white hover:text-emerald-700"
          >
            <Printer className="h-4 w-4" />
          </button>

          <div className="flex-1 py-2 text-center text-sm font-black tracking-wide">
            Completed
          </div>

          <div
            title="Order Completed"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-white/20 text-white"
          >
            <Check className="h-3.5 w-3.5 stroke-[3]" />
          </div>
        </div>
      );
  }
}

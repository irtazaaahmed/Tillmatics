'use client';

import { useEffect, useMemo, useState } from 'react';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { registerExportProvider } from '@/lib/csv-export';
import {
  AlertTriangle,
  Bell,
  Check,
  ScrollText,
  Search,
} from 'lucide-react';
import { Badge } from '@/components/inventory/inventory-ui';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { StatCard } from '@/components/reports/report-ui';
import { Switch } from '@/components/ui/switch';
import {
  MODULE_BLURB,
  MODULE_FILTERS,
  MODULE_LABEL,
  PRIORITY_CHIP,
  PRIORITY_TILE,
  loadDisabledModules,
  resolveKind,
  saveDisabledModules,
  type NotificationCategory,
  type NotificationModule,
} from '@/lib/notifications';
import { getCurrency,
  usePosNotificationsState,
  type PosNotification,
} from '@/lib/pos-store';

function relativeTime(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  const minutes = Math.max(0, Math.round(diffMs / 60000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} hr ago`;
  const days = Math.round(minutes / 1440);
  return days === 1 ? 'Yesterday' : `${days} days ago`;
}

/** `03 Nov, 00:11` — the alert's own clock. */
function absoluteTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** This list's own budget — the full text still reaches the CSV, the cashier bell and Overview. */
function shortMessage(text: string): string {
  if (text.length <= 48) return text;
  const cut = text.slice(0, 48);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 24 ? lastSpace : 48)}…`;
}

const DAY_ORDER = ['Today', 'Yesterday', 'This week', 'Earlier'];
const DAY_MS = 86_400_000;

function dayLabel(ts: number): string {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const start = midnight.getTime();
  if (ts >= start) return 'Today';
  if (ts >= start - DAY_MS) return 'Yesterday';
  if (ts >= start - 6 * DAY_MS) return 'This week';
  return 'Earlier';
}

const FILTERS: { id: 'all' | 'unread' | NotificationCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'reorder', label: 'Reorder' },
  { id: 'paid', label: 'Paid' },
  { id: 'partial', label: 'Partial' },
  { id: 'unpaid', label: 'Unpaid' },
  { id: 'refund', label: 'Refunds' },
];

/* ------------------------------- Component -------------------------------- */

export default function NotificationsScreen({
  range,
  onOpen,
}: {
  range?: RangeId;
  /** Opens the admin tab an alert belongs to — the same handler the sidebar calls. */
  onOpen?: (tab: string) => void;
}) {
  // Live, real-time feed straight from the cashier screen via the shared store.
  const [raw, setStoreNotifications] = usePosNotificationsState();
  const [filter, setFilter] = useState<'all' | 'unread' | NotificationCategory>('all');
  const [moduleFilter, setModuleFilter] = useState<NotificationModule | 'all'>('all');
  const [query, setQuery] = useState('');
  const [priority, setPriority] = useState('all');
  const [disabled, setDisabled] = useState<NotificationModule[]>([]);

  // Preferences are per device and per user store, so read them after mount.
  useEffect(() => setDisabled(loadDisabledModules()), []);

  const toggleModule = (m: NotificationModule, on: boolean) => {
    setDisabled((prev) => {
      const next = on ? prev.filter((x) => x !== m) : [...prev, m];
      saveDisabledModules(next);
      return next;
    });
  };

  // Normalize the raw cashier notifications through the registry, so the module,
  // the priority colour, the glyph and the destination tab come from one place.
  // Scoped to the header's day window when one is set.
  const items = useMemo(() => {
    const period = getListWindow(range);
    return [...raw]
      .filter((n) => !period || (n.timestamp >= period.start && n.timestamp <= period.end))
      .sort((a, b) => b.timestamp - a.timestamp)
      .map((n) => {
        const kind = resolveKind(n.type);
        return {
          id: n.id,
          type: n.type,
          module: kind.module,
          moduleLabel: MODULE_LABEL[kind.module],
          category: kind.category,
          statusLabel: kind.label,
          chip: PRIORITY_CHIP[kind.priority],
          tile: PRIORITY_TILE[kind.priority],
          icon: kind.icon,
          actionLabel: kind.actionLabel,
          priority: kind.priority,
          tab: kind.tab,
          urgent: !n.read && (kind.priority === 'critical' || kind.priority === 'warning'),
          title: n.title,
          body: shortMessage(n.message),
          // The CSV writes the whole message; the card shows the shortened one.
          fullBody: n.message,
          time: relativeTime(n.timestamp),
          date: absoluteTime(n.timestamp),
          // Kept for the CSV: `time` is a relative label ("12 min ago") that cannot
          // be sorted, so the epoch rides along on the display row.
          ts: n.timestamp,
          read: n.read,
          meta: n.meta,
        };
      });
  }, [raw, range]);

  // Switched-off modules leave the feed entirely — the cards, the chips and the
  // summary strip all describe the same list the user is looking at.
  const feedable = useMemo(() => items.filter((i) => !disabled.includes(i.module)), [items, disabled]);
  const unreadCount = useMemo(() => feedable.filter((i) => !i.read).length, [feedable]);
  const highPriorityCount = useMemo(() => feedable.filter((i) => i.urgent).length, [feedable]);

  const byModule = useMemo(() => {
    const counts: Record<string, number> = { all: feedable.length };
    for (const i of feedable) counts[i.module] = (counts[i.module] ?? 0) + 1;
    return counts;
  }, [feedable]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return feedable.filter((i) => {
      if (filter === 'unread') {
        if (i.read) return false;
      } else if (filter !== 'all' && i.category !== filter) return false;
      if (moduleFilter !== 'all' && i.module !== moduleFilter) return false;
      if (priority !== 'all' && i.priority !== priority) return false;
      if (!q) return true;
      return [i.title, i.fullBody, i.meta?.orderNoLabel, i.meta?.methodLabel, i.meta?.orderTypeLabel]
        .some((field) => field?.toLowerCase().includes(q));
    });
  }, [feedable, filter, moduleFilter, query, priority]);

  const groups = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    for (const n of filtered) {
      const key = dayLabel(n.ts);
      const bucket = map.get(key);
      if (bucket) bucket.push(n);
      else map.set(key, [n]);
    }
    return DAY_ORDER.filter((k) => map.has(k)).map((k) => ({ label: k, rows: map.get(k)! }));
  }, [filtered]);

  // The banner's Export writes the WHOLE filtered feed, not the rows this page
  // slice shows — an export that stopped at the pagination would be a silent lie.
  useEffect(
    () =>
      registerExportProvider('notifications', () => ({
        filename: 'notifications',
        headers: ['Date', 'Time', 'Module', 'Category', 'Title', 'Message', 'Read', 'Priority', 'Order', 'Items', 'Payment', 'Total', 'Pending', 'Status'],
        rows: filtered.map((n) => {
          const d = new Date(n.ts);
          const pad = (k: number) => String(k).padStart(2, '0');
          return [
            `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
            `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
            n.module,
            n.category,
            n.title,
            n.fullBody,
            n.read ? 'Read' : 'Unread',
            n.priority,
            n.meta?.orderNoLabel ?? '',
            n.meta?.itemCount ?? '',
            n.meta?.methodLabel ?? '',
            n.meta?.total ?? '',
            n.meta?.pending ?? '',
            n.meta?.status ?? '',
          ];
        }),
      })),
    [filtered],
  );

  /* ------- Mutations write back to the shared store (affects cashier too) ------- */

  const toggleRead = (id: string) =>
    setStoreNotifications((prev: PosNotification[]) =>
      prev.map((i) => (i.id === id ? { ...i, read: !i.read } : i)),
    );

  const markRead = (id: string) =>
    setStoreNotifications((prev: PosNotification[]) =>
      prev.map((i) => (i.id === id && !i.read ? { ...i, read: true } : i)),
    );

  const remove = (id: string) =>
    setStoreNotifications((prev: PosNotification[]) => prev.filter((i) => i.id !== id));

  /** The action button goes to the alert's own tab and settles its unread state. */
  const openRecord = (n: (typeof items)[number]) => {
    if (!n.read) markRead(n.id);
    if (onOpen && n.tab !== 'notifications') onOpen(n.tab);
  };

  return (
    <div className="dashboard-subpage flex h-full min-w-0 w-full flex-col gap-3">
      {/* Summary cards — same StatCard strip as Audit Log and Reservations */}
      <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard
          label="Unread"
          value={String(unreadCount)}
          delta=""
          positive
          hint="Waiting for review"
          icon={Bell}
        />
        <StatCard
          label="Needs Action"
          value={String(highPriorityCount)}
          delta=""
          positive={highPriorityCount === 0}
          hint="Critical & warning, unread"
          icon={AlertTriangle}
        />
        <StatCard
          label="Total"
          value={String(feedable.length)}
          delta=""
          positive
          hint="Across your selected period"
          icon={ScrollText}
        />
      </div><div className="flex min-h-0 flex-1 flex-col gap-3 xl:flex-row">
        {/* ---------------------------- Feed column ---------------------------- */}
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          {/* Filter card — the house toolbar: flexing search on the left, then the two
              dropdowns, Module then Status, and Mark all as read on the right */}
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
            <div className="relative min-w-0 basis-56 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search notifications..."
                className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
              />
            </div>
            <span className="inline-flex w-full sm:w-40 shrink-0">
              <FloatingSelect
                value={moduleFilter}
                placeholder="All Modules"
                ariaLabel="Filter by module"
                hideCheck
                liveOrdersTrigger
                options={MODULE_FILTERS.map((m) => ({
                  value: m.id,
                  label: m.label,
                }))}
                onChange={(v) => setModuleFilter(v as NotificationModule | 'all')}
              />
            </span>
            <span className="inline-flex w-full sm:w-40 shrink-0">
              <FloatingSelect
                value={filter}
                placeholder="All activity"
                ariaLabel="Filter by activity"
                liveOrdersTrigger
                hideCheck
                options={FILTERS.map((f) => ({ value: f.id, label: f.label }))}
                onChange={(v) => setFilter(v as 'all' | 'unread' | NotificationCategory)}
              />
            </span>
            <span className="inline-flex w-full sm:w-40 shrink-0">
              <FloatingSelect
                value={priority}
                ariaLabel="Filter by priority"
                placeholder="All priorities"
                liveOrdersTrigger
                hideCheck
                options={[
                  { value: 'all', label: 'All priorities' },
                  { value: 'critical', label: 'Critical' },
                  { value: 'warning', label: 'Warning' },
                  { value: 'info', label: 'Information' },
                  { value: 'success', label: 'Success' },
                ]}
                onChange={setPriority}
              />
            </span>
          </div>

          {/* The feed — one card per alert, grouped by day. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto px-4 py-3">
              {filtered.length === 0 ? (
                <LiveEmptyState
                  filtered={items.length > 0}
                  title="No activity yet"
                  filteredTitle="No matching notifications"
                  body="Completed orders from the cashier will appear here in real time."
                  filteredBody="Try a different search term, module or activity filter."
                  glyph={<Bell className="h-7 w-7" />}
                />
              ) : (
                groups.map((g) => (
                  <section key={g.label}>
                    <ul className="space-y-2 pb-1 mb-3">
                      {g.rows.map((n) => {
                        return (
                          <li
                            key={n.id}
                            className="group flex flex-wrap items-center gap-3 rounded border border-gray-200 bg-white p-3 shadow-[0_1px_2px_rgb(0_0_0/0.03)] transition-[border-color,box-shadow,background-color] duration-150 hover:border-gray-300 hover:bg-gray-50/40 hover:shadow-sm"
                          >

                            <div className="min-w-0 flex-1 basis-64">
                              <div className="mb-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10px] font-medium text-gray-400"><span className="font-semibold uppercase tracking-wide text-gray-500">{n.moduleLabel}</span><span aria-hidden="true">·</span><span title={n.date}>{n.time}</span><span className="inline-flex shrink-0 items-center gap-1.5 rounded bg-gray-50 px-2 py-0.5 text-[10px] font-medium capitalize text-gray-600"><span className={n.priority === 'critical' ? 'h-1.5 w-1.5 rounded-full bg-red-500' : n.priority === 'warning' ? 'h-1.5 w-1.5 rounded-full bg-amber-500' : 'h-1.5 w-1.5 rounded-full bg-gray-400'} />{n.priority}</span></div>
                              <div className="flex flex-wrap items-start gap-2">
                                <p
                                  className={`min-w-0 flex-1 text-[13px] leading-snug ${n.read ? 'font-semibold text-gray-700' : 'font-bold text-gray-900'}`}
                                >
                                  {n.title}
                                </p>

                              </div>
                              <p className="mt-1 max-w-4xl whitespace-normal break-words text-xs leading-relaxed text-gray-500">{n.fullBody}</p>

                              <div className={n.meta ? "mt-1 flex flex-wrap items-center gap-2 text-[11px] text-gray-400" : "hidden"}>

                                {n.meta && (
                                  <span className="truncate">
                                    {n.meta.orderNoLabel} · {n.meta.orderTypeLabel} ·{' '}
                                    {n.meta.itemCount === 1 ? '1 item' : `${n.meta.itemCount} items`} ·{' '}
                                    {getCurrency().symbol} {Number(n.meta.total).toLocaleString()}
                                    {n.meta.pending > 0 && (
                                      <span className="font-semibold text-red-600">
                                        {' '}
                                        · {getCurrency().symbol}{' '}
                                        {Number(n.meta.pending).toLocaleString()} pending
                                      </span>
                                    )}
                                  </span>
                                )}

                              </div>

                              </div>
                              <div className="ml-auto flex shrink-0 items-center justify-end gap-2 self-center">
                                <button
                                  type="button"
                                  onClick={() => openRecord(n)}
                                  title={n.actionLabel}
                                  aria-label={n.actionLabel}
                                  className="flex h-8 w-8 items-center justify-center border-0 bg-transparent text-gray-900 transition-colors hover:text-gray-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-400"
                                >
                                  <img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleRead(n.id)}
                                  title={n.read ? 'Mark as unread' : 'Mark as read'}
                                  aria-label={n.read ? 'Mark as unread' : 'Mark as read'}
                                  className="flex h-8 w-8 items-center justify-center border-0 bg-transparent text-gray-900 transition-colors hover:text-gray-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-400"
                                >
                                  <Check className="h-4 w-4" strokeWidth={3} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => remove(n.id)}
                                  title="Delete notification"
                                  aria-label="Delete notification"
                                  className="flex h-8 w-8 items-center justify-center rounded-md text-gray-900 transition-colors hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500"
                                >
                                  <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-4 w-4" />
                                </button>
                              </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))
              )}
            </div>
          </div>
        </div>

        {/* --------------------------- Alert preferences --------------------------- */}
      </div>
    </div>
  );
}

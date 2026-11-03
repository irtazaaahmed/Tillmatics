'use client';

import { useEffect, useMemo, useState } from 'react';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { registerExportProvider } from '@/lib/csv-export';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  ScrollText,
  Search,
  Trash2,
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
  usePosNotifications,
  setNotifications as setStoreNotifications,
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
  const raw = usePosNotifications();
  const [filter, setFilter] = useState<'all' | 'unread' | NotificationCategory>('all');
  const [moduleFilter, setModuleFilter] = useState<NotificationModule | 'all'>('all');
  const [query, setQuery] = useState('');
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
      if (!q) return true;
      return [i.title, i.fullBody, i.meta?.orderNoLabel, i.meta?.methodLabel, i.meta?.orderTypeLabel]
        .some((field) => field?.toLowerCase().includes(q));
    });
  }, [feedable, filter, moduleFilter, query]);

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

  const markAllRead = () =>
    setStoreNotifications((prev: PosNotification[]) => prev.map((i) => ({ ...i, read: true })));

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
    <div className="flex h-full w-full flex-col gap-5">
      {/* Summary cards — same StatCard strip as Audit Log and Reservations */}
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-3">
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
          hint="All checkout activity"
          icon={ScrollText}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 xl:flex-row">
        {/* ---------------------------- Feed column ---------------------------- */}
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          {/* Filter card — the house toolbar: flexing search on the left, then the two
              dropdowns, Module then Status, and Mark all as read on the right */}
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search notifications..."
                className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
              />
            </div>
            <span className="inline-flex w-44 shrink-0">
              <FloatingSelect
                value={moduleFilter}
                placeholder="All Modules"
                ariaLabel="Filter by module"
                liveOrdersTrigger
                options={MODULE_FILTERS.map((m) => ({
                  value: m.id,
                  label: `${m.label} ${byModule[m.id] ?? 0}`,
                }))}
                onChange={(v) => setModuleFilter(v as NotificationModule | 'all')}
              />
            </span>
            <span className="inline-flex w-44 shrink-0">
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
            <button
              type="button"
              onClick={markAllRead}
              disabled={unreadCount === 0}
              className="flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-black px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-gray-900 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-400"
            >
              <CheckCheck className="h-4 w-4" />
              Mark all as read
            </button>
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
                    <p className="flex items-center gap-2 px-1 pb-2 pt-1 text-[11px] font-bold uppercase tracking-wide text-gray-400">
                      {g.label}
                      <span className="rounded-full bg-gray-100 px-1.5 text-[10px] font-bold text-gray-500">
                        {g.rows.length}
                      </span>
                    </p>
                    <ul className="space-y-2 pb-4">
                      {g.rows.map((n) => {
                        const Icon = n.icon;
                        return (
                          <li
                            key={n.id}
                            className="group flex items-start gap-3 rounded-xl border border-gray-200 bg-white p-3 transition-colors hover:bg-gray-50/70"
                          >
                            <span
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${n.tile}`}
                            >
                              <Icon className="h-5 w-5" />
                            </span>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <p
                                  className={`truncate text-[13px] ${n.read ? 'font-semibold text-gray-700' : 'font-bold text-gray-900'}`}
                                >
                                  {n.title}
                                </p>
                                <Badge className={`ml-auto shrink-0 ${n.chip}`}>{n.statusLabel}</Badge>
                              </div>
                              <p className="mt-0.5 truncate text-[11px] text-gray-500">{n.body}</p>

                              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-gray-400">
                                <span className="rounded-md bg-gray-100 px-2 py-0.5 font-semibold text-gray-600">
                                  {n.moduleLabel}
                                </span>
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
                                <span className="ml-auto shrink-0 tabular-nums">{n.time}</span>
                              </div>

                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openRecord(n)}
                                  className="rounded-lg border border-gray-300 px-2.5 py-1 text-[11px] font-semibold text-gray-700 transition-colors hover:border-gray-400 hover:bg-gray-50"
                                >
                                  {n.actionLabel}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleRead(n.id)}
                                  title={n.read ? 'Mark as unread' : 'Mark as read'}
                                  className="flex items-center gap-1 px-1 py-1 text-[11px] font-semibold text-gray-500 transition-colors hover:text-gray-900"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  {n.read ? 'Mark as unread' : 'Mark as read'}
                                </button>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => remove(n.id)}
                              title="Dismiss"
                              aria-label="Dismiss notification"
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 opacity-0 transition-opacity hover:bg-gray-100 hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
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
        <aside className="w-full shrink-0 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm xl:w-[300px]">
          <h3 className="text-sm font-bold text-gray-900">Alert preferences</h3>
          <p className="mt-0.5 text-[11px] text-gray-500">Choose what notifies you.</p>
          <ul className="mt-3 space-y-3">
            {MODULE_FILTERS.filter((m) => m.id !== 'all').map((m) => {
              const key = m.id as NotificationModule;
              return (
                <li key={key} className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block text-[12px] font-semibold text-gray-900">{m.label}</span>
                    <span className="block text-[11px] leading-tight text-gray-400">
                      {MODULE_BLURB[key]}
                    </span>
                  </span>
                  <Switch
                    checked={!disabled.includes(key)}
                    onCheckedChange={(on) => toggleModule(key, on)}
                    aria-label={`Show ${m.label} alerts`}
                    className="scale-[0.9] shrink-0 data-[state=checked]:bg-gray-900 data-[state=unchecked]:bg-gray-300"
                  />
                </li>
              );
            })}
          </ul>
        </aside>
      </div>
    </div>
  );
}

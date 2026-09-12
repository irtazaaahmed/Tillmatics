'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  CreditCard,
  PackageX,
  ScrollText,
  Trash2,
  Undo2,
  Wallet,
} from 'lucide-react';
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination';
import {
  usePosNotifications,
  setNotifications as setStoreNotifications,
  type PosNotification,
} from '@/lib/pos-store';

/* --------------------------------- Types --------------------------------- */

// Categories are derived from the live notification `type`. Payment events
// (paid / unpaid / partial / refund) come from the cashier; `reorder` events
// come from the inventory store when an item crosses its reorder level.
type NotificationCategory = 'paid' | 'partial' | 'unpaid' | 'refund' | 'reorder';

const CATEGORY_META: Record<
  NotificationCategory,
  { label: string; icon: React.ComponentType<{ className?: string }>; high: boolean }
> = {
  paid: { label: 'Paid', icon: CheckCheck, high: false },
  partial: { label: 'Partial', icon: Wallet, high: true },
  unpaid: { label: 'Unpaid', icon: AlertTriangle, high: true },
  refund: { label: 'Refunds', icon: Undo2, high: false },
  reorder: { label: 'Reorder', icon: PackageX, high: true },
};

/** Map a raw notification `type` to a dashboard category. */
function toCategory(type: string): NotificationCategory {
  const t = type.toLowerCase();
  if (t.includes('reorder')) return 'reorder';
  if (t.includes('refund') || t.includes('change')) return 'refund';
  if (t.includes('unpaid')) return 'unpaid';
  if (t.includes('partial')) return 'partial';
  return 'paid';
}

function relativeTime(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  const minutes = Math.max(0, Math.round(diffMs / 60000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} hr ago`;
  const days = Math.round(minutes / 1440);
  return days === 1 ? 'Yesterday' : `${days} days ago`;
}

const PAGE_SIZE = 25;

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

export default function NotificationsScreen() {
  // Live, real-time feed straight from the cashier screen via the shared store.
  const raw = usePosNotifications();
  const [filter, setFilter] = useState<'all' | 'unread' | NotificationCategory>('all');
  const [page, setPage] = useState(1);

  // Normalize the raw cashier notifications into the display model. Sorted
  // newest-first so the most recent checkout is always on top.
  const items = useMemo(() => {
    return [...raw]
      .sort((a, b) => b.timestamp - a.timestamp)
      .map((n) => {
        const category = toCategory(n.type);
        return {
          id: n.id,
          category,
          title: n.title,
          body: n.message,
          time: relativeTime(n.timestamp),
          read: n.read,
          priority: CATEGORY_META[category].high && !n.read ? 'high' : 'normal',
          icon: CATEGORY_META[category].icon,
          meta: n.meta,
        };
      });
  }, [raw]);

  const unreadCount = useMemo(() => items.filter((i) => !i.read).length, [items]);
  const highPriorityCount = useMemo(
    () => items.filter((i) => i.priority === 'high').length,
    [items],
  );

  const filtered = useMemo(() => {
    if (filter === 'all') return items;
    if (filter === 'unread') return items.filter((i) => !i.read);
    return items.filter((i) => i.category === filter);
  }, [items, filter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * PAGE_SIZE;
  const visible = filtered.slice(startIndex, startIndex + PAGE_SIZE);

  const changeFilter = (id: 'all' | 'unread' | NotificationCategory) => {
    setFilter(id);
    setPage(1);
  };

  const goToPage = (p: number) => setPage(Math.min(Math.max(1, p), totalPages));

  /* ------- Mutations write back to the shared store (affects cashier too) ------- */

  const markAllRead = () =>
    setStoreNotifications((prev: PosNotification[]) => prev.map((i) => ({ ...i, read: true })));

  const toggleRead = (id: string) =>
    setStoreNotifications((prev: PosNotification[]) =>
      prev.map((i) => (i.id === id ? { ...i, read: !i.read } : i)),
    );

  const remove = (id: string) =>
    setStoreNotifications((prev: PosNotification[]) => prev.filter((i) => i.id !== id));

  return (
    <div className="flex flex-col gap-5">
      {/* Summary cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard label="Unread" value={unreadCount} hint="Waiting for review" icon={Bell} />
        <SummaryCard
          label="Needs Action"
          value={highPriorityCount}
          hint="Unpaid & partial orders"
          icon={AlertTriangle}
          emphasize
        />
        <SummaryCard label="Total" value={items.length} hint="All checkout activity" icon={ScrollText} />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Notification filters">
          {FILTERS.map((f) => {
            const active = filter === f.id;
            const count =
              f.id === 'all'
                ? items.length
                : f.id === 'unread'
                  ? unreadCount
                  : items.filter((i) => i.category === f.id).length;
            return (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => changeFilter(f.id)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-black text-white'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {f.label}
                <span
                  className={`rounded-full px-1.5 text-[10px] font-bold ${
                    active ? 'bg-white/20 text-white' : 'bg-white text-gray-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={markAllRead}
          disabled={unreadCount === 0}
          className="flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-black px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-gray-900 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-400"
        >
          <CheckCheck className="h-4 w-4" />
          Mark all read
        </button>
      </div>

      {/* List */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        {visible.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-gray-100">
              <BellOff className="h-7 w-7 text-gray-500" />
            </div>
            <h3 className="mt-4 text-base font-bold">
              {items.length === 0 ? 'No activity yet' : "You're all caught up"}
            </h3>
            <p className="mt-1 max-w-sm text-sm text-gray-500">
              {items.length === 0
                ? 'Completed orders from the cashier will appear here in real time.'
                : 'There are no notifications in this view right now.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {visible.map((n) => {
              const Icon = n.icon;
              return (
                <li
                  key={n.id}
                  className={`group flex items-start gap-4 px-5 py-4 transition-colors hover:bg-gray-50 ${
                    n.read ? 'bg-white' : 'bg-gray-50/60'
                  }`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                      n.priority === 'high'
                        ? 'bg-black text-white'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {!n.read && <span className="h-2 w-2 shrink-0 rounded-full bg-black" aria-hidden />}
                      <p className={`truncate text-sm ${n.read ? 'font-semibold text-gray-700' : 'font-bold text-gray-900'}`}>
                        {n.title}
                      </p>
                      {n.priority === 'high' && (
                        <span className="shrink-0 rounded-full bg-gray-900 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                          {n.category === 'unpaid'
                            ? 'Unpaid'
                            : n.category === 'reorder'
                              ? 'Reorder'
                              : 'Action'}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-gray-500">{n.body}</p>
                    {n.meta && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <MetaChip icon={ScrollText} text={n.meta.orderNoLabel} />
                        <MetaChip icon={CreditCard} text={n.meta.methodLabel} />
                        <MetaChip
                          icon={Wallet}
                          text={`Rs ${Number(n.meta.total).toLocaleString()}`}
                        />
                        {n.meta.pending > 0 && (
                          <MetaChip
                            icon={AlertTriangle}
                            text={`Pending Rs ${Number(n.meta.pending).toLocaleString()}`}
                            emphasize
                          />
                        )}
                      </div>
                    )}
                    <p className="mt-1.5 text-[11px] font-medium text-gray-400">{n.time}</p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => toggleRead(n.id)}
                      title={n.read ? 'Mark as unread' : 'Mark as read'}
                      aria-label={n.read ? 'Mark as unread' : 'Mark as read'}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(n.id)}
                      title="Dismiss"
                      aria-label="Dismiss notification"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Pagination */}
      {filtered.length > 0 && (
        <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
          <p className="text-xs font-medium text-gray-500">
            Showing {startIndex + 1}–{Math.min(startIndex + PAGE_SIZE, filtered.length)} of{' '}
            {filtered.length}
          </p>
          <Pagination className="mx-0 w-auto justify-end">
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  href="#"
                  aria-disabled={currentPage === 1}
                  className={currentPage === 1 ? 'pointer-events-none opacity-40' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    goToPage(currentPage - 1);
                  }}
                />
              </PaginationItem>
              {getPageList(currentPage, totalPages).map((p, idx) =>
                p === 'ellipsis' ? (
                  <PaginationItem key={`e-${idx}`}>
                    <PaginationEllipsis />
                  </PaginationItem>
                ) : (
                  <PaginationItem key={p}>
                    <PaginationLink
                      href="#"
                      isActive={p === currentPage}
                      onClick={(e) => {
                        e.preventDefault();
                        goToPage(p);
                      }}
                    >
                      {p}
                    </PaginationLink>
                  </PaginationItem>
                ),
              )}
              <PaginationItem>
                <PaginationNext
                  href="#"
                  aria-disabled={currentPage === totalPages}
                  className={
                    currentPage === totalPages ? 'pointer-events-none opacity-40' : undefined
                  }
                  onClick={(e) => {
                    e.preventDefault();
                    goToPage(currentPage + 1);
                  }}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      )}
    </div>
  );
}

/** Build a compact page list with ellipses, e.g. [1, '…', 4, 5, 6, '…', 12]. */
function getPageList(current: number, total: number): (number | 'ellipsis')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | 'ellipsis')[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

/* ------------------------------ Sub-components ----------------------------- */

function MetaChip({
  icon: Icon,
  text,
  emphasize = false,
}: {
  icon: React.ComponentType<{ className?: string }>;
  text: string;
  emphasize?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
        emphasize ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600'
      }`}
    >
      <Icon className="h-3 w-3" />
      {text}
    </span>
  );
}

function SummaryCard({
  label,
  value,
  hint,
  icon: Icon,
  emphasize = false,
}: {
  label: string;
  value: number;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  emphasize?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between rounded-xl border p-5 shadow-sm ${
        emphasize ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-gray-900'
      }`}
    >
      <div className="flex flex-col">
        <p className={`text-xs font-bold ${emphasize ? 'text-white/70' : 'text-gray-500'}`}>{label}</p>
        <p className="mt-2 text-2xl font-bold">{value}</p>
        <p className={`mt-1 text-xs ${emphasize ? 'text-white/60' : 'text-gray-400'}`}>{hint}</p>
      </div>
      <div
        className={`flex h-11 w-11 items-center justify-center rounded-lg ${
          emphasize ? 'bg-white/15 text-white' : 'bg-gray-100 text-gray-600'
        }`}
      >
        <Icon className="h-5 w-5" />
      </div>
    </div>
  );
}

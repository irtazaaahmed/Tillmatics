'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHANNEL_LABEL,
  advanceTicket,
  categoriesFor,
  clearItemReady,
  recallTicket,
  toggleItemReady,
  useKdsItemReady,
  useKdsStages,
  type KdsScreen,
  type PartialMenu,
} from '@/lib/kds-store';
import { columnOf, nextColumn, type KitchenStage } from '@/lib/kds-routing';
import { usePosCategories, usePosOrders, type KitchenStatus, type PosOrder, type PosOrderItem } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

/**
 * Words that make an item's instruction an allergy alert rather than a preference.
 * Lines carry no structured allergen field, so this reads `notes` — a stopgap, not
 * a substitute for one.
 */
const ALLERGY_WORDS = [
  'allerg', 'anaphyla', 'gluten', 'coeliac', 'celiac', 'peanut', 'nut', 'dairy', 'lactose',
  'shellfish', 'prawn', 'crab', 'fish', 'egg', 'soy', 'sesame', 'mustard',
];

const isAllergyNote = (text: string) => ALLERGY_WORDS.some((w) => text.toLowerCase().includes(w));

/** Header bar per ticket type. Only the three types the till can actually ring
 *  up are here — walk-in / drive-thru / kiosk would be dead filters. */
const CHANNEL_HEADER: Record<string, string> = {
  'dine-in': 'bg-red-600',
  takeaway: 'bg-neutral-900',
  delivery: 'bg-gradient-to-r from-amber-400 to-yellow-500',
};

/** The button at the foot of a card is the stage the ticket is IN. */
const STAGE_BUTTON: Record<string, string> = {
  new: 'bg-blue-600 hover:bg-blue-700',
  kitchen: 'bg-teal-700 hover:bg-teal-800',
  preparing: 'bg-teal-700 hover:bg-teal-800',
  ready: 'bg-amber-500 hover:bg-amber-600',
  served: 'bg-green-600 hover:bg-green-700',
  closed: 'bg-green-600 hover:bg-green-700',
};

const STAGE_LABEL: Record<KitchenStage, string> = {
  new: 'Placed',
  kitchen: 'In kitchen',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Delivered',
  closed: 'Completed',
};

function ageTone(minutes: number, target: number) {
  if (minutes >= target * 2) return 'border-red-500';
  if (minutes >= target) return 'border-amber-500';
  return 'border-emerald-600';
}

/** mm:ss under the hour, then h:mm:ss — a ticket parked since last week must not
 *  read as "6970:13" on a screen a cook glances at. */
function mmss(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function agoLabel(ms: number) {
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/** A beep short enough not to grate and long enough to cut through extraction fans. */
function useBeep(enabled: boolean) {
  const ctxRef = useRef<AudioContext | null>(null);
  return useCallback(() => {
    if (!enabled || typeof window === 'undefined') return;
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = ctxRef.current ?? (ctxRef.current = new Ctor());
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    } catch {
      /* the autoplay policy can block this until the first tap on the screen */
    }
  }, [enabled]);
}

/** Speaks a new ticket so a cook who is turned away from the screen still hears it. */
function useAnnounce(voice: string) {
  return useCallback(
    (text: string) => {
      if (!voice || typeof window === 'undefined' || !window.speechSynthesis) return;
      try {
        const utter = new SpeechSynthesisUtterance(text);
        const match = window.speechSynthesis.getVoices().find((v) => v.name === voice);
        if (match) utter.voice = match;
        window.speechSynthesis.speak(utter);
      } catch {
        /* a blocked voice must never break the board */
      }
    },
    [voice],
  );
}

export default function KdsBoard({
  screen,
  by,
  embedded = false,
}: {
  screen: KdsScreen;
  by: string;
  embedded?: boolean;
}) {
  const display = screen.display;
  const dark = screen.dark && !embedded;
  const [now, setNow] = useState(() => Date.now());
  const [focused, setFocused] = useState<string | null>(null);
  const beep = useBeep(screen.sound);
  const announce = useAnnounce(display.voice);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const orders = usePosOrders();
  const categories = usePosCategories();
  const itemReadyMap = useKdsItemReady();
  const stageMap = useKdsStages();

  const nameOf = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const categoryOf = (i: PosOrderItem) => nameOf.get(i.category ?? '') ?? i.category ?? '';

  const universe = useMemo(
    () => categories.filter((c) => c.isActive).map((c) => c.name),
    [categories],
  );
  // A category cooks in one place only, so what this board may draw depends on
  // what the other boards have already claimed. Claiming rewrites this screen too
  // (its leftovers change), which is what re-runs the memo.
  const screenCats = useMemo(() => categoriesFor(screen, universe), [screen, universe]);

  const menus: (PartialMenu | null)[] = useMemo(
    () => (display.menuType === 'partial' && display.menus.length ? display.menus : [null]),
    [display.menuType, display.menus],
  );

  const visible = useMemo(
    () =>
      orders
        .filter((o) => o.status !== 'REVERSED' && o.status !== 'REFUNDED')
        .filter((o) => screen.channels.includes(o.orderType))
        .filter((o) => display.statuses.includes((o.kitchenStatus ?? 'new') as KitchenStage))
        .filter((o) => display.completedSeparately || !['served', 'closed'].includes(o.kitchenStatus ?? 'new'))
        .map((o) => ({ order: o })),
    [orders, screen.channels, display.statuses, display.completedSeparately],
  );

  // A ticket only reaches a pane if that pane cooks at least one of its lines.
  const paneTickets = useCallback(
    (menu: PartialMenu | null) =>
      visible
        .map(({ order }) => {
          const cats = menu ? menu.categories : screenCats;
          // A station with nothing left to cook shows nothing; an unscoped partial
          // menu still means "every line of this ticket".
          const items =
            menu && !menu.categories.length
              ? order.items
              : order.items.filter((i) => cats.includes(categoryOf(i)));
          if (menu && menu.tables.length) {
            const t = order.tableNumber ?? '';
            if (!menu.tables.some((x) => t === x || t.startsWith(x))) return { order, items: [] };
          }
          return { order, items };
        })
        .filter(({ items }) => items.length > 0),
    [visible, screenCats, nameOf],
  );

  const seen = useRef<Set<string>>(new Set());
  useEffect(() => {
    const fresh = visible.filter(
      ({ order }) => (order.kitchenStatus ?? 'new') === 'new' && !seen.current.has(`${order.orderNumber}|${order.createdAt}`),
    );
    if (fresh.length && seen.current.size) {
      beep();
      fresh.forEach(({ order }) => announce(`New ${order.orderType} order ${order.tokenNumber}`));
    }
    fresh.forEach(({ order }) => seen.current.add(`${order.orderNumber}|${order.createdAt}`));
  }, [visible, beep, announce]);

  const moveTo = (order: PosOrder, status: KitchenStatus) => advanceTicket(order, status, screen, by);

  // Bump bar. A bump only acts on the deliberately selected ticket — falling back
  // to "the oldest" would let an incidental Enter advance someone else's order.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const queue = visible
        .filter(({ order }) => !['served', 'closed'].includes(order.kitchenStatus ?? 'new'))
        .sort((a, b) => a.order.createdAt - b.order.createdAt);
      const current = queue.find(({ order }) => `${order.orderNumber}|${order.createdAt}` === focused);
      if (e.key === ' ' || e.key === 'Enter') {
        if (!current) return;
        e.preventDefault();
        const next = nextColumn(screen.columns, current.order.kitchenStatus ?? 'new');
        if (next) {
          moveTo(current.order, next.statuses[0]);
          beep();
        }
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        if (!queue.length) return;
        e.preventDefault();
        const i = Math.max(0, queue.findIndex(({ order }) => `${order.orderNumber}|${order.createdAt}` === focused));
        const j = Math.min(queue.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)));
        setFocused(`${queue[j].order.orderNumber}|${queue[j].order.createdAt}`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, focused, screen, by, beep]);

  return (
    <div
      className={cn(
        'flex flex-col overflow-hidden',
        embedded ? 'min-h-0 flex-1' : 'h-screen',
        dark ? 'bg-neutral-950 text-white' : 'bg-gray-100 text-gray-900',
      )}
    >
      <header
        className={cn(
          'relative flex shrink-0 items-center border-b px-3 py-2',
          dark ? 'border-white/10 bg-neutral-900' : 'border-gray-200 bg-white',
        )}
      >
        {/* Absolute so the clock sits at the true centre of the bar whatever else
            is added to it later. */}
        <span
          className={cn(
            'absolute left-1/2 -translate-x-1/2 text-[15px] font-semibold tabular-nums',
            dark ? 'text-white' : 'text-gray-900',
          )}
        >
          {new Date(now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
        </span>
      </header>

      <div className={cn('flex min-h-0 flex-1', display.vertical && 'flex-col')}>
        {menus.map((menu, i) => (
          <div
            key={menu?.id ?? 'full'}
            className={cn(
              'flex min-w-0 flex-1 flex-col',
              i > 0 && (dark ? 'border-l-2 border-dashed border-white/20' : 'border-l-2 border-dashed border-gray-300'),
            )}
          >
            {menus.length > 1 && (
              <p className={cn('shrink-0 py-1 text-center text-[14px] font-semibold', dark ? 'bg-neutral-900' : 'bg-gray-50')}>
                {menu?.name ?? 'Full menu'}
              </p>
            )}
            <Pane
              screen={screen}
              menu={menu}
              tickets={paneTickets(menu)}
              now={now}
              dark={dark}
              focused={focused}
              onFocus={setFocused}
              itemReady={itemReadyMap}
              stageMap={stageMap}
              onAdvance={moveTo}
              onRecall={(o) => recallTicket(o, screen, by)}
              onTick={(o, id, done) => toggleItemReady(o.orderNumber, o.createdAt, id, done)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function Pane({
  screen,
  menu,
  tickets,
  now,
  dark,
  focused,
  onFocus,
  itemReady,
  stageMap,
  onAdvance,
  onRecall,
  onTick,
}: {
  screen: KdsScreen;
  menu: PartialMenu | null;
  tickets: { order: PosOrder; items: PosOrderItem[] }[];
  now: number;
  dark: boolean;
  focused: string | null;
  onFocus: (key: string | null) => void;
  itemReady: Record<string, Record<string, boolean>>;
  stageMap: Record<string, Record<string, { enteredAt: number; by: string }>>;
  onAdvance: (order: PosOrder, status: KitchenStatus) => void;
  onRecall: (order: PosOrder) => void;
  onTick: (order: PosOrder, itemId: string, done: boolean) => void;
}) {
  const { display } = screen;
  const sorted = useMemo(() => {
    const dir = display.sortDir === 'asc' ? 1 : -1;
    const stamp = (o: PosOrder) =>
      display.sortBy === 'created'
        ? o.createdAt
        : stageMap[`${o.orderNumber}|${o.createdAt}`]?.[o.kitchenStatus ?? 'new']?.enteredAt ?? o.createdAt;
    return [...tickets].sort((a, b) => (stamp(a.order) - stamp(b.order)) * dir);
  }, [tickets, display.sortDir, display.sortBy, stageMap]);

  const card = (t: { order: PosOrder; items: PosOrderItem[] }) => (
    <TicketCard
      key={t.order.orderNumber}
      order={t.order}
      items={t.items}
      screen={screen}
      dark={dark}
      now={now}
      focused={focused === `${t.order.orderNumber}|${t.order.createdAt}`}
      stageAt={stageMap[`${t.order.orderNumber}|${t.order.createdAt}`]?.[t.order.kitchenStatus ?? 'new']?.enteredAt}
      ready={itemReady[`${t.order.orderNumber}|${t.order.createdAt}`] ?? {}}
      onFocus={() => onFocus(`${t.order.orderNumber}|${t.order.createdAt}`)}
      onAdvance={(status) => onAdvance(t.order, status)}
      onTick={(id, done) => onTick(t.order, id, done)}
      onRecall={() => onRecall(t.order)}
    />
  );

  const drop = (status: KitchenStage) => (e: React.DragEvent) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('text/plain');
    const found = tickets.find(({ order }) => `${order.orderNumber}|${order.createdAt}` === raw);
    if (found) onAdvance(found.order, status);
  };

  if (display.groupBy !== 'order-status') {
    const lanes =
      display.groupBy === 'order-type'
        ? (['dine-in', 'takeaway', 'delivery'] as const)
            .map((c) => ({ key: c, label: CHANNEL_LABEL[c], list: sorted.filter((t) => t.order.orderType === c) }))
            .filter((l) => l.list.length)
        : [{ key: 'all', label: menu?.name ?? 'All tickets', list: sorted }];
    const body = (
      <div className={cn('flex min-h-0 flex-1 gap-2 p-2', display.vertical && 'flex-col')}>
        {lanes.map((l) => (
          <section key={l.key} className="flex min-w-0 flex-1 flex-col">
            <h2 className={cn('shrink-0 text-center text-[13px] font-semibold', dark ? 'text-white/70' : 'text-gray-600')}>
              {l.label} <span className="tabular-nums opacity-60">{l.list.length}</span>
            </h2>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pt-1">{l.list.map(card)}</div>
          </section>
        ))}
        {!lanes.length && <p className="m-auto text-[12px] text-gray-400">No tickets match these filters.</p>}
      </div>
    );
    return display.separateScroll ? body : <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>;
  }

  const columns = screen.columns.map((col) => ({
    col,
    list: sorted.filter((t) => columnOf(screen.columns, t.order.kitchenStatus ?? 'new')?.id === col.id),
  }));

  const grid = (
    <div className={cn('flex min-h-0 flex-1', display.vertical && 'flex-col')}>
      {columns.map(({ col, list }) => (
        <section
          key={col.id}
          className={cn('flex min-w-0 flex-1 flex-col border-r last:border-r-0', dark ? 'border-white/10' : 'border-gray-200')}
        >
          <h2
            className={cn('shrink-0 border-b px-2 py-1.5 text-center', dark ? 'border-white/10 bg-neutral-900/60' : 'border-gray-200 bg-white')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={drop(col.statuses[0])}
          >
            <span className="block text-[13px] font-semibold">{col.label}</span>
            <span className={cn('block text-[12px] tabular-nums', dark ? 'text-white/50' : 'text-gray-500')}>{list.length}</span>
          </h2>
          <div
            className={cn('min-h-0 space-y-2 p-2', display.separateScroll && 'flex-1 overflow-y-auto')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={drop(col.statuses[0])}
          >
            {list.map(card)}
            {!list.length && <p className={cn('py-6 text-center text-[12px]', dark ? 'text-white/25' : 'text-gray-400')}>Nothing here.</p>}
          </div>
        </section>
      ))}
    </div>
  );

  return display.separateScroll ? grid : <div className="min-h-0 flex-1 overflow-y-auto">{grid}</div>;
}

function TicketCard({
  order,
  items,
  screen,
  dark,
  now,
  focused,
  stageAt,
  ready,
  onFocus,
  onAdvance,
  onTick,
  onRecall,
}: {
  order: PosOrder;
  items: PosOrderItem[];
  screen: KdsScreen;
  dark: boolean;
  now: number;
  focused: boolean;
  stageAt?: number;
  ready: Record<string, boolean>;
  onFocus: () => void;
  onAdvance: (status: KitchenStatus) => void;
  onTick: (itemId: string, done: boolean) => void;
  onRecall: () => void;
}) {
  const { display } = screen;
  const [menu, setMenu] = useState(false);
  const [open, setOpen] = useState(!display.expandMode);
  const status = order.kitchenStatus ?? 'new';
  const done = status === 'served' || status === 'closed';
  const since = stageAt ?? order.createdAt;
  const minutes = (now - since) / 60000;
  const next = nextColumn(screen.columns, status);
  const column = columnOf(screen.columns, status);
  const allergy = items.some((i) => i.notes && isAllergyNote(i.notes));
  const voided = order.status === 'CANCELLED';
  const readyCount = items.filter((i) => ready[i.id]).length;
  const pct = Math.round((readyCount / items.length) * 100);
  const collapsed = display.expandMode && !open;

  return (
    <article
      draggable={!done}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', `${order.orderNumber}|${order.createdAt}`)}
      onClick={() => {
        onFocus();
        if (display.expandMode) setOpen((v) => !v);
      }}
      className={cn(
        'relative overflow-hidden rounded-lg border-2 shadow-sm transition-opacity',
        dark ? 'bg-neutral-900' : 'bg-white',
        done && 'opacity-60',
        voided ? 'border-red-600' : !done ? ageTone(minutes, screen.targetMinutes) : 'border-gray-200',
        focused && 'ring-2 ring-indigo-600',
      )}
      style={{ fontSize: `${13 * screen.fontScale}px` }}
    >
      <div className={cn('flex items-center gap-2 px-2 py-1.5 text-white', CHANNEL_HEADER[order.orderType])}>
        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-gray-900">POS</span>
        <span className="flex-1 text-center text-[15px] font-bold leading-tight">
          {CHANNEL_LABEL[order.orderType]} #{order.tokenNumber}
        </span>
        <button
          type="button"
          aria-label="Ticket actions"
          aria-expanded={menu}
          onClick={(e) => {
            e.stopPropagation();
            setMenu((m) => !m);
          }}
          className="px-1 text-[16px] leading-none"
        >
          ⋮
        </button>
      </div>

      {menu && (
        <div
          className={cn('absolute right-1 top-9 z-20 w-44 overflow-hidden rounded-md border text-[12px] shadow-lg', dark ? 'border-white/10 bg-neutral-800' : 'border-gray-200 bg-white')}
          onClick={(e) => e.stopPropagation()}
        >
          {done && (
            <button
              type="button"
              onClick={() => { setMenu(false); onRecall(); }}
              className={cn('block w-full px-3 py-2 text-left hover:bg-gray-100', dark && 'hover:bg-neutral-700')}
            >
              Recall to cooking
            </button>
          )}
          <button
            type="button"
            onClick={() => { setMenu(false); clearItemReady(order.orderNumber, order.createdAt); }}
            className={cn('block w-full px-3 py-2 text-left hover:bg-gray-100', dark && 'hover:bg-neutral-700')}
          >
            Clear item ticks
          </button>
        </div>
      )}

      <div className="flex items-center gap-2 px-2 pt-2">
        <div className={cn('h-1.5 flex-1 overflow-hidden rounded-full', dark ? 'bg-white/10' : 'bg-gray-200')}>
          <div className="h-full rounded-full bg-green-600 transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        <span className={cn('w-10 text-right text-[11px] tabular-nums', dark ? 'text-white/60' : 'text-gray-500')}>{pct}%</span>
      </div>

      <div className="flex items-center justify-between gap-2 px-2 py-1.5 text-[11px]">
        <span className={cn('flex items-center gap-1', minutes > screen.targetMinutes ? 'text-orange-600' : dark ? 'text-white/60' : 'text-gray-500')}>
          <span aria-hidden>◷</span>
          {minutes > screen.targetMinutes ? 'Overdue ' : ''}
          {stageAt ? `Updated ${agoLabel(now - stageAt)}` : `Created ${agoLabel(now - order.createdAt)}`}
        </span>
        <span className={cn('tabular-nums', dark ? 'text-white/60' : 'text-gray-500')}>{clock(stageAt ?? order.createdAt)}</span>
      </div>

      {collapsed ? (
        <p className={cn('px-2 pb-2 text-[11px]', dark ? 'text-white/50' : 'text-gray-500')}>
          {items.length} line{items.length === 1 ? '' : 's'} · {readyCount} ready · tap to open
        </p>
      ) : (
        <>
          {stageAt && (
            <div className={cn('flex items-center justify-between gap-2 border-t px-2 py-1.5 text-[11px]', dark ? 'border-white/10' : 'border-gray-100')}>
              <span className={dark ? 'text-white/50' : 'text-gray-500'}>
                <span aria-hidden>◷</span> Created {agoLabel(now - order.createdAt)}
              </span>
              <span className={cn('tabular-nums', dark ? 'text-white/50' : 'text-gray-500')}>{clock(order.createdAt)}</span>
            </div>
          )}

          <ul className={cn('divide-y px-1 py-1', dark ? 'divide-white/5' : 'divide-gray-100')}>
            {items.map((i, idx) => {
              const isReady = !!ready[i.id];
              const flagged = i.notes && isAllergyNote(i.notes);
              return (
                <li key={i.id} className="flex items-start gap-2 px-1 py-2">
                  <span className={cn('w-3 shrink-0 pt-2 text-[11px] tabular-nums', dark ? 'text-white/40' : 'text-gray-400')}>{idx + 1}.</span>
                  {!display.hideThumbs && (
                    <span
                      aria-hidden
                      className={cn('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded text-[12px] font-bold', dark ? 'bg-white/10 text-white/60' : 'bg-gray-100 text-gray-500')}
                    >
                      {i.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5">
                      <span className={cn('rounded px-1 text-[11px] font-bold', dark ? 'bg-white/10' : 'bg-gray-900 text-white')}>{i.quantity}x</span>
                      <span className={cn('font-medium leading-tight', isReady && 'line-through opacity-60', voided && 'line-through')}>{i.name}</span>
                    </span>
                    {i.notes && (
                      <span className={cn('mt-0.5 block text-[11px] uppercase leading-tight', flagged ? 'font-bold text-red-500' : dark ? 'text-white/50' : 'text-gray-500')}>
                        {i.notes}
                      </span>
                    )}
                    {i.dealItems && i.dealItems.length > 0 && (
                      <span className={cn('mt-0.5 block text-[11px]', dark ? 'text-white/40' : 'text-gray-400')}>combo · {i.dealItems.join(', ')}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label={isReady ? `Mark ${i.name} not ready` : `Mark ${i.name} ready`}
                    aria-pressed={isReady}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTick(i.id, !isReady);
                    }}
                    className={cn(
                      'mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-[12px] font-bold transition-colors',
                      isReady ? 'border-green-600 bg-green-600 text-white' : dark ? 'border-white/25 text-white/40' : 'border-gray-300 text-gray-300',
                    )}
                  >
                    ✓
                  </button>
                </li>
              );
            })}
          </ul>

          {display.customerDetails && (() => {
            // The till writes these onto the order but PosOrder never declared
            // them, so read them through one narrow accessor instead of `as any`.
            const c = order as PosOrder & {
              customerName?: string;
              dineInPhone?: string;
              deliveryPhone?: string;
              takeawayPhone?: string;
            };
            const phone =
              order.orderType === 'delivery' ? c.deliveryPhone : order.orderType === 'takeaway' ? c.takeawayPhone : c.dineInPhone;
            if (!c.customerName && !phone && !order.tableNumber) return null;
            return (
              <p className={cn('border-t px-2 py-1.5 text-[11px]', dark ? 'border-white/10 text-white/60' : 'border-gray-100 text-gray-500')}>
                {c.customerName ?? 'No name'}
                {phone ? ` · ${phone}` : ''}
                {order.tableNumber ? ` · ${order.tableNumber}` : ''}
                {order.waiterName ? ` · served by ${order.waiterName}` : ''}
              </p>
            );
          })()}
        </>
      )}

      {allergy && <p className="bg-red-600 px-2 py-1 text-center text-[11px] font-bold uppercase tracking-wide text-white">Allergy alert on this ticket</p>}

      <div className="p-2">
        {done ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRecall();
            }}
            className={cn('w-full rounded py-2.5 text-[14px] font-bold text-white transition-colors', STAGE_BUTTON[status])}
          >
            {column?.label ?? STAGE_LABEL[status]} · recall
          </button>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (next) onAdvance(next.statuses[0]);
            }}
            disabled={!next}
            className={cn('flex w-full items-center justify-center gap-2 rounded py-2.5 text-[14px] font-bold text-white transition-colors disabled:opacity-50', STAGE_BUTTON[status])}
          >
            <span aria-hidden>⎙</span>
            {next ? next.label : 'End of the board'}
          </button>
        )}
      </div>
    </article>
  );
}

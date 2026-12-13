'use client';

import { cn } from '@/lib/utils';
import { Children, createContext, isValidElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Layout = { order?: string[]; heights?: Record<string, number> };
type Layouts = Record<string, Layout>;
const storageKey = 'pos:overview-layout-v1';
const Editor = createContext<{
  editing: boolean;
  layouts: Layouts;
  update: (name: string, change: Partial<Layout>) => void;
} | null>(null);

export function LayoutEditor({ children }: { children: ReactNode }) {
  const [layouts, setLayouts] = useState<Layouts>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
      if (saved && typeof saved === 'object') setLayouts(saved);
    } catch {
      // An invalid or unavailable preference falls back to the default layout.
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(layouts));
    } catch {
      // Editing still works for this session when storage is unavailable.
    }
  }, [layouts, loaded]);

  function update(name: string, change: Partial<Layout>) {
    setLayouts((current) => ({ ...current, [name]: { ...current[name], ...change } }));
  }

  return (
    <Editor.Provider value={{ editing: false, layouts, update }}>
      {children}
    </Editor.Provider>
  );
}

export function OverviewGrid({ name, children }: { name: string; children: ReactNode }) {
  const editor = useContext(Editor);
  const dragging = useRef<string | null>(null);
  const resize = useRef<{ y: number; height: number } | null>(null);
  const cards = Children.toArray(children).filter(isValidElement<{ className?: string; label?: string }>);
  const keys = cards.map((card) => String(card.key));
  const layout = editor?.layouts[name];
  const saved = Array.isArray(layout?.order) ? layout.order.filter((key) => keys.includes(key)) : [];
  const order = name === 'channels' && saved.length !== keys.length ? keys : [...new Set([...saved, ...keys])];
  const money = name === 'money';

  function swap(source: string, target: string) {
    if (source === target || !order.includes(source) || !order.includes(target)) return;
    editor?.update(name, { order: order.map((key) => key === source ? target : key === target ? source : key) });
  }

  function setHeight(key: string, height: number) {
    editor?.update(name, { heights: { ...layout?.heights, [key]: Math.min(900, Math.max(96, Math.round(height))) } });
  }

  return (
    <div
      data-overview={money ? 'money-strip' : undefined}
      data-overview-grid={money ? undefined : name}
      className={money ? 'grid w-full min-w-0 grid-cols-[repeat(8,minmax(9rem,1fr))] gap-2 overflow-x-auto' : cn('grid grid-cols-12', { 'gap-x-2': name !== 'overview-main', 'gap-y-5': true, 'gap-3': name === 'overview-main' }, name === 'reorder' && '@5xl:grid-rows-[352px_auto]')}
    >
      {order.map((key, index) => {
        const card = cards[keys.indexOf(key)];
        const label = card.props.label ?? key.replace(/^.*\$/, '').replace(/Card$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
        const slot = cards[index].props.className ?? (index === 0 ? 'col-span-12 @6xl:col-span-6' : 'col-span-12 @3xl:col-span-6 @6xl:col-span-3');
        const height = name === 'menu' || /(?:FinancialOverviewCard|OrderTrendCard|ReorderQueueCard|NeedsYouCard|NotificationsCard)$/.test(key) ? undefined : layout?.heights?.[key];
        const sized = typeof height === 'number' && Number.isFinite(height);
        return (
          <div key={key} className={`flex min-w-0 flex-col ${money ? '' : slot}`}
            onDragOver={editor?.editing ? (event) => { if (dragging.current) event.preventDefault(); } : undefined}
            onDrop={editor?.editing ? (event) => {
              event.preventDefault();
              if (dragging.current) swap(dragging.current, key);
              dragging.current = null;
            } : undefined}
          >
            {editor?.editing && (
              <button
                type="button" draggable aria-label={`Move ${label}. Use arrow keys to swap.`}
                className="cursor-grab rounded-t-md border bg-muted px-2 py-1 text-left text-xs font-medium"
                onDragStart={(event) => { dragging.current = key; event.dataTransfer.setData('text/plain', key); event.dataTransfer.effectAllowed = 'move'; }}
                onDragEnd={() => { dragging.current = null; }}
                onKeyDown={(event) => {
                  const direction = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : 0;
                  if (!direction) return;
                  event.preventDefault();
                  const target = order[index + direction];
                  if (target) swap(key, target);
                }}
              >Move</button>
            )}
            <div className={sized ? 'min-w-0 overflow-auto [&>*]:min-h-full' : 'flex min-w-0 flex-1 flex-col [&>*]:flex-1'} style={sized ? { height } : undefined}>
              {card}
            </div>
            {editor?.editing && (
              <button
                type="button" aria-label={`Resize ${label}. Use up and down arrows.`}
                className="touch-none cursor-ns-resize rounded-b-md border bg-muted py-1 text-xs leading-none"
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  resize.current = { y: event.clientY, height: event.currentTarget.previousElementSibling?.getBoundingClientRect().height ?? 96 };
                }}
                onPointerMove={(event) => {
                  if (resize.current) setHeight(key, resize.current.height + event.clientY - resize.current.y);
                }}
                onLostPointerCapture={() => { resize.current = null; }}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                  event.preventDefault();
                  const current = event.currentTarget.previousElementSibling?.getBoundingClientRect().height ?? 96;
                  setHeight(key, current + (event.key === 'ArrowDown' ? 16 : -16));
                }}
              ><span aria-hidden="true">↕</span></button>
            )}
          </div>
        );
      })}
    </div>
  );
}

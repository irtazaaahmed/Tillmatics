'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import KdsBoard from '@/components/kds/kds-board';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { useAdminSidebarPreference } from '@/hooks/useAdminSidebarPreference';
import {
  CHANNEL_LABEL,
  CHANNEL_TAG,
  DEFAULT_COLUMNS,
  addScreen,
  makeDisplay,
  removeScreen,
  saveScreenMenu,
  setKdsView,
  updateDisplay,
  updateScreen,
  useKdsAudit,
  useKdsScreens,
  useKdsView,
  ALL_STAGES,
  type KdsScreen,
  type OrderChannel,
  type PartialMenu,
} from '@/lib/kds-store';
import type { KitchenStage } from '@/lib/kds-routing';
import { usePosCategories, usePosTables } from '@/lib/pos-store';
import { actorName, useSession } from '@/lib/session-store';
import { cn } from '@/lib/utils';

const field =
  'w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-[12px] text-gray-900 outline-none transition-colors focus:border-indigo-700';

/** The board's six lifecycle stages in the words a kitchen uses. There is no
 *  unconfirmed or out-for-delivery stage in this POS, so none is offered. */
const STAGE_WORD: Record<KitchenStage, string> = {
  new: 'Placed',
  kitchen: 'In kitchen',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Delivered',
  closed: 'Completed',
};

const CHANNELS: OrderChannel[] = ['dine-in', 'takeaway', 'delivery'];

function Row({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-3 py-2">
      <Switch checked={checked} onCheckedChange={onChange} />
      <span className="min-w-0">
        <span className="block text-[12px] font-medium text-gray-900">{label}</span>
        {hint && <span className="mt-0.5 block text-[11px] leading-snug text-gray-500">{hint}</span>}
      </span>
    </label>
  );
}

/** Carded section in the Customer drawer's idiom: hairline border, uppercase
 *  caption, rows divided rather than crowded. `only` hides it unless that tab is
 *  active, which keeps the sections in one place instead of duplicating markup. */
function Section({ title, only, tab, children }: { title: string; only?: KdsTab; tab: KdsTab; children: React.ReactNode }) {
  if (only && only !== tab) return null;
  return (
    <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <h3 className="bg-gradient-to-b from-neutral-900 to-black px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-white">
        {title}
      </h3>
      <div className="divide-y divide-gray-100 px-3 py-1">{children}</div>
    </section>
  );
}

type KdsTab = 'station' | 'board' | 'filters' | 'menus' | 'activity';

const KDS_TABS: { id: KdsTab; label: string }[] = [
  { id: 'station', label: 'Station' },
  { id: 'board', label: 'Board' },
  { id: 'filters', label: 'Filters' },
  { id: 'menus', label: 'Menus' },
  { id: 'activity', label: 'Activity' },
];

/** Chips of what is selected, with a checkbox list behind the caret — the shape
 *  the reference's filter boxes use. */
function ChipPicker<T extends string>({
  label,
  options,
  value,
  onChange,
  tone,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T[];
  onChange: (next: T[]) => void;
  tone?: (v: T) => string;
}) {
  const [open, setOpen] = useState(false);
  const toggle = (v: T) => (value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div className="relative mb-3">
      <span className="pointer-events-none absolute -top-1.5 left-2 bg-white px-1 text-[10px] uppercase tracking-wide text-gray-500">{label}</span>
      <div className="flex items-start gap-2 rounded-lg border border-gray-300 p-2">
        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {value.map((v) => {
            const opt = options.find((o) => o.value === v);
            return (
              <button
                key={v}
                type="button"
                onClick={() => toggle(v)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                  tone ? cn(tone(v), 'text-white') : 'bg-gray-200 text-gray-700',
                )}
              >
                {opt?.label ?? v}
                <span aria-hidden className="opacity-70">✕</span>
              </button>
            );
          })}
          {!value.length && <span className="px-1 py-0.5 text-[11px] text-gray-400">Nothing selected — this screen will show no tickets.</span>}
        </div>
        <button type="button" aria-label={`Edit ${label}`} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="px-1 text-[11px] text-gray-600">
          {open ? '✕' : '▾'}
        </button>
      </div>
      {open && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
          {options.map((o) => (
            <li key={o.value}>
              <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-[12px] hover:bg-gray-50">
                <input type="checkbox" checked={value.includes(o.value)} onChange={() => toggle(o.value)} />
                {o.label}
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function KdsSettings() {
  const screens = useKdsScreens();
  const session = useSession();
  const view = useKdsView();
  const [drawer, setDrawer] = useState(false);
  const [draft, setDraft] = useState('');

  // Derived, not snapshotted: the store hydrates after this mounts, so a selection
  // captured in useState would stay null and leave the editor blank.
  const screen = screens.find((s) => s.id === view.screenId) ?? screens[0] ?? null;
  const split = view.mode === 'split';
  // Joint = every station's lines on one board, whatever each station is mapped to.
  // It borrows the picked station's columns and display so those settings still apply.
  const joint: KdsScreen | null = screen
    ? { ...screen, id: 'joint', name: 'Joint', categories: [], channels: ['dine-in', 'takeaway', 'delivery'], expo: true }
    : null;

  const create = () => {
    // An empty name is not a mistake — addScreen numbers it Menu 00, Menu 01, …
    const made = addScreen(draft);
    setKdsView({ screenId: made.id });
    setDraft('');
    setDrawer(true);
  };

  // The black page header above owns the Display Settings button, and reaches this
  // drawer the same way every other tab here does — a pos:* event.
  useEffect(() => {
    const open = () => setDrawer(true);
    window.addEventListener('pos:kds-display-settings', open);
    return () => window.removeEventListener('pos:kds-display-settings', open);
  }, []);

  const by = (name: string) => (session ? actorName() : `${name} (admin)`);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {split && (
        <div className="flex shrink-0 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-1.5">
          <p className="min-w-0 flex-1 truncate text-[12px] text-gray-600">
            Split view · {screens.length} screens · scroll sideways, each keeps its own width
          </p>
          <Button size="sm" variant="outline" onClick={() => setKdsView({ mode: 'single' })}>
            Close split view
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        {split ? (
          /* Rendered here rather than on a second page, so the kitchen setup and the
             boards stay in one place. Panes keep a full width and the row scrolls. */
          <div className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden">
            {screens.map((s, i) => (
              <div
                key={s.id}
                className={cn(
                  'flex w-full min-w-[720px] shrink-0 snap-start flex-col',
                  i > 0 && 'border-l-2 border-dashed border-gray-300',
                )}
              >
                <KdsBoard screen={s} by={by(s.name)} embedded />
              </div>
            ))}
          </div>
        ) : view.mode === 'joint' && joint ? (
          <KdsBoard screen={joint} by={by(joint.name)} embedded />
        ) : screen ? (
          <KdsBoard screen={screen} by={by(screen.name)} embedded />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
            <p className="text-[13px] font-semibold text-gray-700">No kitchen station yet</p>
            <p className="max-w-sm text-[12px] text-gray-500">
              Open Display Settings above and add one — a station is a screen of its own, so the grill, the fryer and
              the expo pass can each show only what they cook.
            </p>
          </div>
        )}
      </div>

      {drawer && (
        <SettingsDrawer
          screens={screens}
          screen={screen}
          draft={draft}
          onDraft={setDraft}
          onAdd={create}
          onPick={(id) => setKdsView({ screenId: id, mode: 'single' })}
          split={split}
          onSplit={() => setKdsView({ mode: split ? 'single' : 'split' })}
          onClose={() => setDrawer(false)}
        />
      )}
    </div>
  );
}

/**
 * The header's view switcher: one station, or all of them side by side. It reads
 * the same store value as the drawer's station chips, so the two can never show
 * a different selection.
 */
export function KdsViewSwitcher() {
  const screens = useKdsScreens();
  const view = useKdsView();
  const [open, setOpen] = useState(false);
  const current = screens.find((s) => s.id === view.screenId) ?? screens[0];
  // Close before writing: setKdsView emits to every subscriber synchronously, and
  // doing it first left this menu open after the choice had already applied.
  const pick = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
      >
        {view.mode === 'split'
          ? 'Split Screen'
          : view.mode === 'joint'
            ? 'Joint Screen'
            : `${current?.name ?? '—'} Screen`}
        <span aria-hidden className="text-[10px]">▾</span>
      </button>

      {open && (
        <>
          <button type="button" aria-label="Close menu" onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
          <ul
            role="menu"
            className="absolute right-0 top-full z-50 mt-2 max-h-[70vh] w-56 overflow-y-auto rounded-xl border border-white/10 bg-black py-2 shadow-xl"
          >
            {[
              { key: 'joint', label: 'Joint Screen', on: view.mode === 'joint', go: () => setKdsView({ mode: 'joint' }) },
              { key: 'split', label: 'Split Screen', on: view.mode === 'split', go: () => setKdsView({ mode: 'split' }) },
              ...screens.map((s) => ({
                key: s.id,
                label: `${s.name} Screen`,
                on: view.mode === 'single' && current?.id === s.id,
                go: () => setKdsView({ mode: 'single', screenId: s.id }),
              })),
            ].map((o) => (
              <li key={o.key}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={o.on}
                  onClick={() => pick(o.go)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] transition-colors hover:bg-white/10',
                    o.on ? 'font-semibold text-white' : 'text-white/70',
                  )}
                >
                  {o.label}
                  {o.on && <span aria-hidden>✓</span>}
                </button>
              </li>
            ))}
            {!screens.length && <li className="px-3 py-2 text-[12px] text-white/40">No stations yet.</li>}
          </ul>
        </>
      )}
    </div>
  );
}

function SettingsDrawer({
  screens,
  screen,
  draft,
  onDraft,
  onAdd,
  onPick,
  split,
  onSplit,
  onClose,
}: {
  screens: KdsScreen[];
  screen: KdsScreen | null;
  draft: string;
  onDraft: (v: string) => void;
  onAdd: () => void;
  onPick: (id: string) => void;
  split: boolean;
  onSplit: () => void;
  onClose: () => void;
}) {
  const categories = usePosCategories();
  const tables = usePosTables();
  const audit = useKdsAudit();
  const [voices, setVoices] = useState<{ value: string; label: string }[]>([{ value: '', label: 'No voice' }]);
  const [editing, setEditing] = useState<PartialMenu | null>(null);
  const [tab, setTab] = useState<KdsTab>('station');
  const d = screen?.display ?? makeDisplay();

  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    const load = () =>
      setVoices([
        { value: '', label: 'No voice' },
        ...window.speechSynthesis.getVoices().map((v) => ({ value: v.name, label: `${v.name} (${v.lang})` })),
      ]);
    load();
    window.speechSynthesis.addEventListener('voiceschanged', load);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', load);
  }, []);

  const names = useMemo(() => categories.filter((c) => c.isActive).map((c) => c.name).sort(), [categories]);
  const floors = useMemo(() => [...new Set(tables.map((t) => t.area))].sort(), [tables]);

  const move = (index: number, dir: -1 | 1) => {
    if (!screen) return;
    const columns = [...screen.columns];
    const j = index + dir;
    if (j < 0 || j >= columns.length) return;
    [columns[index], columns[j]] = [columns[j], columns[index]];
    updateScreen(screen.id, { columns });
  };

  const saveMenu = (menu: PartialMenu) => {
    if (!screen) return;
    // Claims the chosen categories across every board, so a line never cooks twice.
    saveScreenMenu(screen.id, menu);
    setEditing(null);
  };

  // Same geometry as the Customer drawer: a floating rounded panel that lines up
  // with the header's left edge whether the sidebar is expanded or collapsed.
  const { collapsed } = useAdminSidebarPreference();
  const sidebarLeft = collapsed ? 80 + 7 : 272 - 12;

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <style>{`@keyframes kdsDrawerIn { from { transform: translateX(-100%); } to { transform: translateX(0); } }`}</style>
      <aside
        className="absolute left-0 top-0 flex flex-col overflow-hidden bg-white shadow-2xl"
        style={{
          width: 'min(450px, calc(100vw - 292px))',
          height: 'calc(100vh - 96px)',
          marginTop: 89,
          marginLeft: sidebarLeft,
          borderRadius: 8,
          animation: 'kdsDrawerIn 0.3s ease-out',
        }}
      >
        <header className="flex shrink-0 items-center justify-between gap-2 bg-black px-4 py-[15px] text-white">
          <div className="ml-[4px] flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-bold">Display Settings</h2>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/80">
              {screen ? screen.name : 'No station'}
            </span>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-white transition-colors hover:text-gray-300">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="scrollbar-hide min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <Section title="Screens" tab={tab}>
            <div className="flex flex-wrap gap-1.5">
              {screens.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onPick(s.id)}
                  aria-pressed={s.id === screen?.id}
                  className={cn(
                    'rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-colors',
                    s.id === screen?.id ? 'bg-indigo-700 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200',
                  )}
                >
                  {s.name}
                </button>
              ))}
            </div>
            <div className="mt-2 flex gap-1.5">
              <input
                value={draft}
                onChange={(e) => onDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onAdd()}
                placeholder="New station name"
                className={cn(field, 'flex-1')}
              />
              <Button size="sm" variant="outline" onClick={onAdd}>
                Add
              </Button>
            </div>
            {screen && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Link
                  href={`/kds/${screen.id}`}
                  target="_blank"
                  className="rounded-lg border border-gray-200 px-3 py-1.5 text-[12px] font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Open full screen
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    onSplit();
                    onClose();
                  }}
                  className="rounded-lg border border-gray-200 px-3 py-1.5 text-[12px] font-semibold text-gray-700 hover:bg-gray-50"
                >
                  {split ? 'Close split view' : 'Show all screens side by side'}
                </button>
              </div>
            )}
          </Section>

          {/* Same strip the Customer drawer uses, so the two drawers read alike. */}
          <div className="flex gap-2 overflow-x-auto rounded-lg border border-gray-200 bg-white p-2 [&::-webkit-scrollbar]:hidden">
            {KDS_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-pressed={tab === t.id}
                className={cn(
                  'whitespace-nowrap rounded-lg px-3 py-1.5 text-[12px] transition-all duration-200',
                  tab === t.id ? 'bg-black font-semibold text-white shadow-sm hover:bg-gray-900' : 'bg-white text-gray-700 hover:bg-gray-200',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {screen ? (
            <>
          <Section title="Screen" tab={tab} only="station">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Name</span>
                <input
                  value={screen.name}
                  onChange={(e) => {
                    // An empty name would blank the tab and the full-screen header.
                    if (e.target.value.trim()) updateScreen(screen.id, { name: e.target.value });
                  }}
                  className={field}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Escalate after (min)</span>
                <input
                  type="number"
                  min={1}
                  value={screen.targetMinutes}
                  onChange={(e) => updateScreen(screen.id, { targetMinutes: Math.max(1, Number(e.target.value) || 1) })}
                  className={field}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Card size ({screen.fontScale.toFixed(2)}×)</span>
                <input
                  type="range"
                  min={0.85}
                  max={1.6}
                  step={0.05}
                  value={screen.fontScale}
                  onChange={(e) => updateScreen(screen.id, { fontScale: Number(e.target.value) })}
                  className="w-full accent-indigo-700"
                />
              </label>
              <div className="flex flex-col justify-end">
                <Row label="Dark kitchen screen" checked={screen.dark} onChange={(v) => updateScreen(screen.id, { dark: v })} />
                <Row label="Sound on new tickets" checked={screen.sound} onChange={(v) => updateScreen(screen.id, { sound: v })} />
              </div>
            </div>
          </Section>

          <Section title="View settings" tab={tab} only="board">
            <Row label="Vertical view" hint="Stack the columns instead of running them side by side." checked={d.vertical} onChange={(v) => updateDisplay(screen.id, { vertical: v })} />
            <Row label="Separate scrolling" hint="Off makes the whole board one scroll instead of each column its own." checked={d.separateScroll} onChange={(v) => updateDisplay(screen.id, { separateScroll: v })} />
            <Row label="Card expand mode" hint="Cards start collapsed to header and progress; tap to open the lines." checked={d.expandMode} onChange={(v) => updateDisplay(screen.id, { expandMode: v })} />
            <Row label="Hide thumbnails" checked={d.hideThumbs} onChange={(v) => updateDisplay(screen.id, { hideThumbs: v })} />
          </Section>

          <Section title="Filters" tab={tab} only="filters">
            <ChipPicker
              label="Ticket type"
              options={CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c].toUpperCase() }))}
              value={screen.channels}
              onChange={(next) => next.length && updateScreen(screen.id, { channels: next })}
              tone={(v) => CHANNEL_TAG[v as OrderChannel]}
            />
            <ChipPicker
              label="Order status"
              options={ALL_STAGES.map((s) => ({ value: s, label: STAGE_WORD[s].toUpperCase() }))}
              value={d.statuses}
              onChange={(next) => updateDisplay(screen.id, { statuses: next })}
            />
          </Section>

          <Section title="Group by" tab={tab} only="board">
            <FloatingSelect
              value={d.groupBy}
              onChange={(v) => updateDisplay(screen.id, { groupBy: v as typeof d.groupBy })}
              placeholder="Group by"
              hideCheck
              hideSelectedHighlight
              options={[
                { value: 'order-status', label: 'Order status' },
                { value: 'order-type', label: 'Order type' },
                { value: 'none', label: 'Disable' },
              ]}
            />
          </Section>

          <Section title="Sorting" tab={tab} only="board">
            <div className="flex flex-col gap-2">
              <FloatingSelect
                value={d.sortBy}
                onChange={(v) => updateDisplay(screen.id, { sortBy: v as typeof d.sortBy })}
                placeholder="Sort by"
                hideCheck
                hideSelectedHighlight
                options={[
                  { value: 'stage', label: 'Order status changed at' },
                  { value: 'created', label: 'Order created at' },
                ]}
              />
              <FloatingSelect
                value={d.sortDir}
                onChange={(v) => updateDisplay(screen.id, { sortDir: v as 'asc' | 'desc' })}
                placeholder="Direction"
                hideCheck
                hideSelectedHighlight
                options={[
                  { value: 'asc', label: 'Asc' },
                  { value: 'desc', label: 'Desc' },
                ]}
              />
            </div>
          </Section>

          <Section title="Menu type" tab={tab} only="menus">
            <FloatingSelect
              value={d.menuType}
              onChange={(v) => updateDisplay(screen.id, { menuType: v as 'full' | 'partial' })}
              placeholder="Menu type"
              hideCheck
              hideSelectedHighlight
              options={[
                { value: 'full', label: 'Full Menu' },
                { value: 'partial', label: 'Partial Menu' },
              ]}
            />
            {d.menuType === 'partial' && (
              <div className="mt-3 flex flex-col gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditing({ id: `m-${Math.random().toString(36).slice(2, 7)}`, name: `Menu ${d.menus.length}`, categories: [], tables: [] })}>
                  + Add Partial Menu
                </Button>
                {d.menus.map((m) => (
                  <div key={m.id} className="flex items-center gap-2 rounded-lg bg-gray-50 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-semibold">{m.name}</p>
                      <p className={cn('text-[11px]', m.categories.length ? 'text-gray-500' : 'text-red-600')}>
                        {m.categories.length} of {names.length} categories selected
                        {m.tables.length ? ` · ${m.tables.length} floor(s)` : ''}
                      </p>
                    </div>
                    <button type="button" onClick={() => setEditing(m)} className="text-[12px] font-semibold text-indigo-700">
                      Edit
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${m.name}`}
                      onClick={() => updateDisplay(screen.id, { menus: d.menus.filter((x) => x.id !== m.id) })}
                      className="text-[13px] text-red-600"
                    >
                      🗑
                    </button>
                  </div>
                ))}
                {!d.menus.length && (
                  <p className="text-[11px] text-amber-700">Partial menu is chosen but none exists, so this screen shows nothing.</p>
                )}
              </div>
            )}
          </Section>

          <Section title="Other" tab={tab} only="board">
            <Row label='Display "Completed" items separately' hint="Off drops delivered and completed tickets off the board entirely." checked={d.completedSeparately} onChange={(v) => updateDisplay(screen.id, { completedSeparately: v })} />
            <Row label="Display customer details" hint="Adds the name, phone and server to the ticket. Only turn this on where the kitchen needs it." checked={d.customerDetails} onChange={(v) => updateDisplay(screen.id, { customerDetails: v })} />
            <div className="mt-2">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Voice on new tickets</span>
              <FloatingSelect
                value={d.voice}
                onChange={(v) => updateDisplay(screen.id, { voice: v })}
                placeholder="No voice"
                clearLabel="No voice"
                hideCheck
                hideSelectedHighlight
                options={voices}
              />
            </div>
          </Section>

          <Section title="Columns" tab={tab} only="station">
            <ul className="flex flex-col gap-1.5">
              {screen.columns.map((col, i) => (
                <li key={col.id} className="flex items-center gap-2">
                  <input
                    value={col.label}
                    onChange={(e) => updateScreen(screen.id, { columns: screen.columns.map((c, j) => (j === i ? { ...c, label: e.target.value } : c)) })}
                    className={cn(field, 'flex-1')}
                  />
                  <span className="w-24 shrink-0 truncate text-right text-[10px] text-gray-400">{col.statuses.map((s) => STAGE_WORD[s]).join(', ')}</span>
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="px-0.5 text-gray-700 disabled:text-gray-300">↑</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === screen.columns.length - 1} aria-label="Move down" className="px-0.5 text-gray-700 disabled:text-gray-300">↓</button>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  updateScreen(screen.id, {
                    columns: [
                      ...screen.columns.slice(0, -1),
                      { id: `stage-${Math.random().toString(36).slice(2, 7)}`, label: 'New stage', statuses: ['preparing'] },
                      ...screen.columns.slice(-1),
                    ],
                  })
                }
              >
                Insert stage
              </Button>
              <Button size="sm" variant="outline" onClick={() => updateScreen(screen.id, { columns: DEFAULT_COLUMNS.map((c) => ({ ...c })) })}>
                Reset columns
              </Button>
            </div>
          </Section>

          <Section title="Who bumped what" tab={tab} only="activity">
            <ul className="flex flex-col gap-1 text-[11px]">
              {audit.slice(0, 10).map((a, i) => (
                <li key={`${a.at}-${i}`} className="flex flex-wrap items-baseline gap-x-1.5 border-b border-gray-100 pb-1 last:border-b-0">
                  <span className="tabular-nums text-gray-400">{new Date(a.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
                  <span className="font-semibold">#{a.orderNumber}</span>
                  <span className="text-gray-600">
                    {STAGE_WORD[a.from as KitchenStage] ?? a.from} → {STAGE_WORD[a.to as KitchenStage] ?? a.to}
                  </span>
                  <span className="text-gray-400">
                    by {a.by} · {a.screen}
                  </span>
                </li>
              ))}
              {!audit.length && <li className="text-gray-500">Nothing bumped yet.</li>}
            </ul>
          </Section>
            </>
          ) : (
            <p className="px-4 py-8 text-center text-[12px] text-gray-500">
              Add a station above, then its screen, filters and menus can be configured here.
            </p>
          )}
        </div>

        <footer className="flex shrink-0 items-center gap-2 border-t border-gray-200 bg-gray-50 px-3 py-3">
          {screen && (
            <>
              <Button size="sm" variant="outline" onClick={() => updateDisplay(screen.id, makeDisplay())}>
                Reset display
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="text-rose-700"
                onClick={() => {
                  removeScreen(screen.id);
                  onClose();
                }}
              >
                Delete station
              </Button>
            </>
          )}
          <Button size="sm" className="ml-auto" onClick={onClose}>
            Done
          </Button>
        </footer>
      </aside>

      {editing && (
        <MenuEditor
          menu={editing}
          names={names}
          floors={floors}
          tables={tables.map((t) => t.name)}
          onClose={() => setEditing(null)}
          onSave={saveMenu}
        />
      )}
    </div>
  );
}

function MenuEditor({
  menu,
  names,
  floors,
  tables,
  onClose,
  onSave,
}: {
  menu: PartialMenu;
  names: string[];
  floors: string[];
  tables: string[];
  onClose: () => void;
  onSave: (m: PartialMenu) => void;
}) {
  const [draft, setDraft] = useState<PartialMenu>({ ...menu });
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <div className="absolute inset-0 z-10">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div
        className="absolute left-0 top-0 flex h-full w-full flex-col overflow-hidden bg-white"
        style={{ animation: 'kdsDrawerIn 0.25s ease-out' }}
      >
        <header className="flex shrink-0 items-center justify-between gap-2 bg-black px-4 py-[15px] text-white">
          <div className="ml-[4px] flex min-w-0 flex-1 items-center gap-2">
            <button type="button" onClick={onClose} aria-label="Back to display settings" className="text-white transition-colors hover:text-gray-300">
              ←
            </button>
            <h2 className="truncate text-[14px] font-bold">{draft.name}</h2>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/80">Partial menu</span>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-white transition-colors hover:text-gray-300">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="scrollbar-hide min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div className="rounded-lg border border-gray-200 bg-white p-3">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Partial menu name</span>
            <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={field} />
          </div>

          <div className="rounded-lg border border-gray-200 bg-white p-3">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Floors / tables assigned</span>
            <p className="mb-2 text-[11px] leading-snug text-gray-500">
              Nothing chosen means every floor. A ticket only lands on this menu when its table matches.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[...floors.map((f) => ({ v: f, kind: 'floor' })), ...tables.map((t) => ({ v: t, kind: 'table' }))].map((o) => (
                <button
                  key={`${o.kind}-${o.v}`}
                  type="button"
                  aria-pressed={draft.tables.includes(o.v)}
                  onClick={() => setDraft({ ...draft, tables: toggle(draft.tables, o.v) })}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] transition-colors',
                    draft.tables.includes(o.v) ? 'bg-indigo-700 font-semibold text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200',
                  )}
                >
                  {o.v}
                </button>
              ))}
              {!floors.length && !tables.length && <span className="text-[12px] text-gray-500">No tables or floors defined yet.</span>}
            </div>
          </div>

          <div className="rounded-lg border border-gray-200 bg-white">
            <h3 className="bg-gradient-to-b from-neutral-900 to-black px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-white">
              Select categories ({draft.categories.length})
            </h3>
            <ul className="max-h-72 divide-y divide-gray-100 overflow-y-auto">
              {names.map((n) => (
                <li key={n}>
                  <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-[12px] hover:bg-gray-50">
                    <input type="checkbox" checked={draft.categories.includes(n)} onChange={() => setDraft({ ...draft, categories: toggle(draft.categories, n) })} />
                    {n}
                  </label>
                </li>
              ))}
              {!names.length && <li className="px-3 py-3 text-[12px] text-gray-500">No menu categories exist yet.</li>}
            </ul>
          </div>
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 px-3 py-3">
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={() => onSave(draft)}>
            Save menu
          </Button>
        </footer>
      </div>
    </div>
  );
}

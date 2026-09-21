'use client';

import { useState } from 'react';
import { Check, Eye, Link2, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type { PosCategory } from '@/lib/pos-store';
import type { KdsConfig } from '@/lib/kds-logic';
import { KITCHEN_STAGES } from '@/components/operations/operations-ui';
import {
  addKdsScreen,
  kdsScreenLink,
  removeKdsScreen,
  renameKdsScreen,
  resetKdsConfig,
  updateKdsConfig,
  useKdsScreens,
} from '@/lib/kds-store';

/**
 * Per-screen settings drawer for the Kitchen Display.
 *
 * Everything writes straight through to `pos:kds-config` as it is clicked — there
 * is no Save button, because a kitchen monitor re-reads the store on the next
 * `storage` event and a "remember to save" step is how a station ends up showing
 * the wrong menu mid-service.
 */

const SORTS: { key: KdsConfig['sortKey']; label: string; hint: string }[] = [
  { key: 'created', label: 'Punched', hint: 'Order creation time' },
  { key: 'updated', label: 'Last moved', hint: 'When the stage last changed' },
  { key: 'sla', label: 'Time left', hint: 'Countdown to the SLA' },
];

export default function KdsConfigDrawer({
  screenId,
  config,
  categories,
  areas,
  onSwitch,
  onClose,
}: {
  screenId: string;
  config: KdsConfig;
  categories: PosCategory[];
  areas: string[];
  onSwitch: (screenId: string) => void;
  onClose: () => void;
}) {
  const screens = useKdsScreens();
  const [newLabel, setNewLabel] = useState('');
  const [copied, setCopied] = useState(false);

  const toggleIn = (list: string[], value: string) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(kdsScreenLink(screenId));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked (http, permissions) — the URL bar still shows it */
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/60" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col overflow-y-auto bg-white text-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Kitchen display settings"
      >
        <header className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 className="text-base font-bold">Screen settings</h2>
            <p className="text-xs text-slate-500">Applies to this screen only, live.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-[44px] w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Screen registry */}
        <Section title="Screen" note="Which kitchen station this device is.">
          <div className="space-y-1.5">
            {screens.map((s) => {
              const active = s.id === screenId;
              return (
                <div
                  key={s.id}
                  className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${
                    active ? 'border-slate-900 bg-slate-50' : 'border-slate-200'
                  }`}
                >
                  <span className="w-16 shrink-0 text-xs font-bold text-slate-400">{s.id}</span>
                  <input
                    value={s.label}
                    onChange={(e) => renameKdsScreen(s.id, e.target.value)}
                    aria-label={`Name for ${s.id}`}
                    className="min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none focus:underline"
                  />
                  {active ? (
                    <button
                      type="button"
                      onClick={copyLink}
                      className="flex h-9 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-slate-500 hover:bg-slate-100"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      {copied ? 'Copied' : 'Copy link'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSwitch(s.id)}
                      className="flex h-9 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeKdsScreen(s.id)}
                    disabled={screens.length <= 1}
                    aria-label={`Delete ${s.id}`}
                    className="flex h-9 w-9 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex gap-2">
            <input
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="New screen, e.g. Grill"
              aria-label="New screen name"
              className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-slate-500"
            />
            <button
              type="button"
              onClick={() => {
                if (!newLabel.trim()) return;
                addKdsScreen(newLabel);
                setNewLabel('');
              }}
              className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-sm font-bold text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              Add
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Open the copied link on the kitchen monitor to pin it to this screen.
          </p>
        </Section>

        {/* Stages */}
        <Section title="Stages shown" note="Unticked stages lose their column on this screen.">
          <div className="flex flex-wrap gap-1.5">
            {KITCHEN_STAGES.map((s) => {
              const on = !config.hiddenStatuses.includes(s.status);
              return (
                <Chip key={s.status} on={on} onClick={() =>
                  updateKdsConfig(screenId, {
                    hiddenStatuses: on
                      ? [...config.hiddenStatuses, s.status]
                      : config.hiddenStatuses.filter((h) => h !== s.status),
                  })
                }>
                  <span className={`h-2 w-2 rounded-full ${s.accent}`} />
                  {s.label}
                </Chip>
              );
            })}
          </div>
        </Section>

        {/* Group + sort */}
        <Section title="Order" note="Lanes are always kitchen stages; grouping clusters inside a lane.">
          <div className="flex flex-wrap gap-1.5">
            <Chip on={config.groupBy === 'none'} onClick={() => updateKdsConfig(screenId, { groupBy: 'none' })}>
              No grouping
            </Chip>
            <Chip
              on={config.groupBy === 'orderType'}
              onClick={() => updateKdsConfig(screenId, { groupBy: 'orderType' })}
            >
              By order type
            </Chip>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {SORTS.map((s) => (
              <Chip
                key={s.key}
                on={config.sortKey === s.key}
                title={s.hint}
                onClick={() => updateKdsConfig(screenId, { sortKey: s.key })}
              >
                {s.label}
              </Chip>
            ))}
            <Chip
              on={false}
              onClick={() =>
                updateKdsConfig(screenId, { sortDir: config.sortDir === 'asc' ? 'desc' : 'asc' })
              }
            >
              {config.sortDir === 'asc' ? 'Oldest / most time left first' : 'Newest / least time left first'}
            </Chip>
          </div>
        </Section>

        {/* Partial menu */}
        <Section
          title="Menu on this screen"
          note={
            config.categoryIds.length === 0
              ? 'Nothing ticked = the whole menu.'
              : `Only the ${config.categoryIds.length} ticked categories appear, and an order shows if it has at least one item in them.`
          }
        >
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => (
              <Chip
                key={c.id}
                on={config.categoryIds.includes(c.id)}
                onClick={() =>
                  updateKdsConfig(screenId, { categoryIds: toggleIn(config.categoryIds, c.id) })
                }
              >
                {c.name}
              </Chip>
            ))}
          </div>
        </Section>

        {/* Floors */}
        <Section
          title="Floors / areas"
          note={
            config.areas.length === 0
              ? 'Nothing ticked = every area. Takeaway and delivery have no floor, so they always show.'
              : 'Ticked areas only. Takeaway and delivery still show, since they are not seated anywhere.'
          }
        >
          <div className="flex flex-wrap gap-1.5">
            {areas.length === 0 && <p className="text-xs text-slate-500">No areas yet — add tables with an area in Tables.</p>}
            {areas.map((a) => (
              <Chip
                key={a}
                on={config.areas.includes(a)}
                onClick={() => updateKdsConfig(screenId, { areas: toggleIn(config.areas, a) })}
              >
                {a}
              </Chip>
            ))}
          </div>
        </Section>

        <div className="mt-auto border-t border-slate-200 p-5">
          <button
            type="button"
            onClick={() => resetKdsConfig(screenId)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="h-4 w-4" />
            Reset this screen to defaults
          </button>
        </div>
      </aside>
    </div>
  );
}

/* --------------------------------- Bits ----------------------------------- */

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-slate-100 px-5 py-4">
      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{title}</h3>
      <p className="mb-2 mt-0.5 text-xs text-slate-400">{note}</p>
      {children}
    </section>
  );
}

function Chip({
  on,
  onClick,
  children,
  title,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={on}
      className={`flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold transition-colors ${
        on
          ? 'border-slate-900 bg-slate-900 text-white'
          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
      }`}
    >
      {on && <Check className="h-3.5 w-3.5 shrink-0" />}
      {children}
    </button>
  );
}

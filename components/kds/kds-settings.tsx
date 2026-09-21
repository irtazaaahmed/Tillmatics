'use client';

import { useState } from 'react';
import { Check, Link2, Plus, RotateCcw, Trash2, TriangleAlert, X } from 'lucide-react';
import type { KitchenStatus, PosCategory } from '@/lib/pos-store';
import {
  BOARD_STAGES,
  KITCHEN_STAGE_MAP,
  ZONE_LABEL,
  type KdsStation,
  type KdsView,
  type KdsZone,
} from '@/lib/kds-logic';
import {
  addStation,
  removeStation,
  resetStationView,
  setCategoryZone,
  setStationView,
  unzonedCategoryIds,
  updateStation,
  useKdsStations,
  useKdsViews,
  useKdsZoneMap,
} from '@/lib/kds-store';

/**
 * Kitchen Display settings — a slide-in panel, never a modal over the board.
 *
 * The board stays visible and live behind it, because the person configuring a
 * station is usually doing so between tickets and needs to see the effect land.
 * Everything writes through on click: there is no Save button, since a "remember
 * to save" step is exactly how a station ends up showing the wrong menu mid-rush.
 */

export type KdsTab = 'stations' | 'zones' | 'view';

const TABS: { id: KdsTab; label: string }[] = [
  { id: 'stations', label: 'Stations & floors' },
  { id: 'zones', label: 'Menu zoning' },
  { id: 'view', label: 'Filters & sort' },
];

const SORTS: { key: KdsView['sortKey']; label: string; hint: string }[] = [
  { key: 'created', label: 'Punched', hint: 'Oldest ticket first' },
  { key: 'prep', label: 'Prep time', hint: 'Longest-cooking first' },
  { key: 'updated', label: 'Last moved', hint: 'Longest sitting in this stage first' },
];

export default function KdsSettingsDrawer({
  stationId,
  station,
  tab,
  categories,
  areas,
  link,
  onClose,
}: {
  stationId: string;
  station: KdsStation;
  tab: KdsTab;
  categories: PosCategory[];
  areas: string[];
  link: string;
  onClose: () => void;
}) {
  const [active, setActive] = useState<KdsTab>(tab);

  return (
    <aside
      className="flex h-full w-full max-w-[420px] shrink-0 flex-col overflow-hidden border-l border-gray-200 bg-white shadow-2xl"
      role="dialog"
      aria-label="Kitchen display settings"
    >
      <header className="flex items-center justify-between gap-2 border-b border-gray-200 px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-[16px] font-extrabold text-gray-900">Settings</h2>
          <p className="truncate text-[13px] text-gray-500">
            {station.name} · changes apply live to this station
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="flex items-center gap-1 border-b border-gray-200 bg-gray-50 px-3 py-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActive(t.id)}
            className={`min-h-[40px] rounded-md px-2.5 text-[14px] font-bold ${
              active === t.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto p-4">
        {active === 'stations' && (
          <StationsTab stationId={stationId} categories={categories} areas={areas} link={link} />
        )}
        {active === 'zones' && <ZonesTab categories={categories} />}
        {active === 'view' && <ViewTab stationId={stationId} />}
      </div>
    </aside>
  );
}

/* ------------------------------- Stations --------------------------------- */

function StationsTab({
  stationId,
  categories,
  areas,
  link,
}: {
  stationId: string;
  categories: PosCategory[];
  areas: string[];
  link: string;
}) {
  const stations = useKdsStations();
  const zoneMap = useKdsZoneMap();
  const [name, setName] = useState('');

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  const zoneCount = (zone: KdsZone) => Object.values(zoneMap).filter((z) => z === zone).length;

  return (
    <div className="space-y-3">
      {stations.map((s) => (
        <div
          key={s.id}
          className={`rounded-xl border p-3 ${
            s.id === stationId ? 'border-gray-900 bg-gray-50' : 'border-gray-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <input
              value={s.name}
              onChange={(e) => updateStation(s.id, { name: e.target.value })}
              aria-label={`Name for ${s.id}`}
              className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1 text-[16px] font-extrabold text-gray-900 hover:border-gray-300 focus:border-gray-400 focus:outline-none"
            />
            {s.system ? (
              <span className="rounded-full bg-gray-900 px-2.5 py-1 text-[12px] font-bold text-white">
                catch-all
              </span>
            ) : (
              <button
                type="button"
                onClick={() => removeStation(s.id)}
                aria-label={`Delete ${s.name}`}
                className="flex h-[40px] w-[40px] items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>

          <p className="mt-1 text-[12px] font-semibold uppercase tracking-wide text-gray-400">
            {s.id}
            {s.id === stationId && ' · this screen'}
          </p>

          <Field label="Menu zones" hint={s.system ? 'Locked — sees every zone' : 'Nothing ticked = every zone'}>
            {(['menu0', 'menu1', 'unzoned'] as KdsZone[]).map((z) => (
              <Chip
                key={z}
                on={s.system || s.zones.includes(z)}
                disabled={s.system}
                onClick={() => updateStation(s.id, { zones: toggle(s.zones, z) })}
              >
                {ZONE_LABEL[z]}
                <span className="ml-1.5 text-[12px] font-semibold opacity-60">
                  {z === 'unzoned' ? categories.length - zoneCount('menu0') - zoneCount('menu1') : zoneCount(z)}
                </span>
              </Chip>
            ))}
          </Field>

          <Field label="Floors" hint={s.system ? 'Locked — serves every area' : 'Nothing ticked = every area'}>
            {areas.length === 0 && <p className="text-[13px] text-gray-400">No areas yet.</p>}
            {areas.map((a) => (
              <Chip
                key={a}
                on={s.system || s.floors.includes(a)}
                disabled={s.system}
                onClick={() => updateStation(s.id, { floors: toggle(s.floors, a) })}
              >
                {a}
              </Chip>
            ))}
          </Field>

          {s.id === stationId && <CopyLink link={link} />}
        </div>
      ))}

      <div className="flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New station, e.g. Tandoor"
          aria-label="New station name"
          className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-[15px] outline-none focus:border-gray-500"
        />
        <button
          type="button"
          onClick={() => {
            if (!name.trim()) return;
            addStation(name);
            setName('');
          }}
          className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-gray-900 px-3 text-[15px] font-bold text-white hover:bg-gray-800"
        >
          <Plus className="h-4 w-4" />
          Add
        </button>
      </div>
    </div>
  );
}

/* --------------------------------- Zones ----------------------------------- */

function ZonesTab({ categories }: { categories: PosCategory[] }) {
  const zoneMap = useKdsZoneMap();
  const unassigned = unzonedCategoryIds(categories, zoneMap);

  return (
    <div className="space-y-3">
      <p className="text-[14px] text-gray-600">
        Each category is cooked by exactly one zone. A station bound to Menu 0 sees only
        Menu 0 items — items outside its zones are removed from that screen entirely, not
        greyed out.
      </p>

      {unassigned.length > 0 && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-[14px] font-semibold text-amber-800">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {unassigned.length} {unassigned.length === 1 ? 'category has' : 'categories have'} no
          zone. Their tickets reach only the Prep Line, so no station is assigned to cook them.
        </p>
      )}

      <div className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200">
        {categories.map((c) => {
          const zone = zoneMap[c.id];
          return (
            <div key={c.id} className="flex items-center gap-2 px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate text-[15px] font-bold text-gray-900">
                {c.name}
                <span className="ml-2 text-[13px] font-semibold text-gray-400">
                  {c.productCount} items
                </span>
              </span>
              {(['menu0', 'menu1'] as KdsZone[]).map((z) => (
                <Chip
                  key={z}
                  on={zone === z}
                  onClick={() => setCategoryZone(c.id, zone === z ? null : z)}
                >
                  {ZONE_LABEL[z]}
                </Chip>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------------------------- View ----------------------------------- */

function ViewTab({ stationId }: { stationId: string }) {
  const views = useKdsViews();
  const view: KdsView = {
    hiddenStatuses: [],
    groupBy: 'status',
    sortKey: 'created',
    sortDir: 'asc',
    ...(views[stationId] ?? {}),
  };

  const toggleStatus = (s: KitchenStatus) =>
    setStationView(stationId, {
      hiddenStatuses: view.hiddenStatuses.includes(s)
        ? view.hiddenStatuses.filter((h) => h !== s)
        : [...view.hiddenStatuses, s],
    });

  return (
    <div className="space-y-4">
      <Field
        label="Stages shown"
        hint="Unticked stages lose their column here. Hidden tickets stay live in the kitchen."
      >
        {BOARD_STAGES.map((s) => (
          <Chip key={s} on={!view.hiddenStatuses.includes(s)} onClick={() => toggleStatus(s)}>
            <span className={`h-2 w-2 rounded-full ${KITCHEN_STAGE_MAP[s].accent}`} />
            {KITCHEN_STAGE_MAP[s].label}
          </Chip>
        ))}
      </Field>

      <Field label="Group by" hint="Status is the board itself; order type clusters inside each column.">
        <Chip on={view.groupBy === 'status'} onClick={() => setStationView(stationId, { groupBy: 'status' })}>
          Order status
        </Chip>
        <Chip
          on={view.groupBy === 'orderType'}
          onClick={() => setStationView(stationId, { groupBy: 'orderType' })}
        >
          Order type
        </Chip>
      </Field>

      <Field label="Sort by" hint="Overdue tickets always pin to the top of their group first.">
        {SORTS.map((s) => (
          <Chip
            key={s.key}
            on={view.sortKey === s.key}
            title={s.hint}
            onClick={() => setStationView(stationId, { sortKey: s.key })}
          >
            {s.label}
          </Chip>
        ))}
      </Field>

      <Field label="Direction" hint="Chosen independently of the key above.">
        <Chip on={view.sortDir === 'asc'} onClick={() => setStationView(stationId, { sortDir: 'asc' })}>
          Ascending
        </Chip>
        <Chip on={view.sortDir === 'desc'} onClick={() => setStationView(stationId, { sortDir: 'desc' })}>
          Descending
        </Chip>
      </Field>

      <button
        type="button"
        onClick={() => resetStationView(stationId)}
        className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-gray-300 text-[15px] font-bold text-gray-700 hover:bg-gray-50"
      >
        <RotateCcw className="h-4 w-4" />
        Reset this station&apos;s view
      </button>
    </div>
  );
}

/* --------------------------------- Bits ------------------------------------ */

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="pt-2">
      <p className="text-[12px] font-bold uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mb-1.5 text-[13px] text-gray-400">{hint}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function Chip({
  on,
  onClick,
  children,
  title,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-pressed={on}
      className={`flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-[15px] font-bold transition-colors ${
        on
          ? 'border-gray-900 bg-gray-900 text-white'
          : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
      } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
    >
      {on && <Check className="h-3.5 w-3.5 shrink-0" />}
      {children}
    </button>
  );
}

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(link);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          /* clipboard blocked over http or by permissions — the URL bar still shows it */
        }
      }}
      className="mt-2 flex min-h-[40px] items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 text-[14px] font-bold text-gray-600 hover:bg-gray-100"
    >
      <Link2 className="h-3.5 w-3.5" />
      {copied ? 'Link copied' : 'Copy this station’s bookmark link'}
    </button>
  );
}

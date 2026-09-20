'use client';

/**
 * Admin → Settings — General section.
 *
 * Layout (fixed height — the page fills the viewport exactly and never grows
 * with content; the form panel scrolls internally if a small screen needs it):
 *   • left  — "Brand identity" panel: logo tiles for the light/dark schemes
 *     (split evenly by `grid-rows-2`), the active scheme's tile highlighted.
 *   • right — "General settings" panel: one-field-per-row restaurant profile
 *     form — the profile persists to localStorage on every change.
 *
 * The header (black top bar + General / Recipe switcher) lives
 * in `components/admin/admin-panel.tsx` and stays untouched, which is why the
 * section id type and the option list keep being exported from here.
 */

import { useEffect, useState, type ReactNode } from 'react';
import {
  Eye,
  Image as ImageIcon,
  Palette,
  Printer,
  Store,
  UploadCloud,
  type LucideIcon,
} from 'lucide-react';
import ReceiptTemplate, {
  type ReceiptSectionId,
  type ReceiptTemplateData,
} from '@/components/cashier/ReceiptTemplate';

export type SettingsSectionId = 'general' | 'recipe' | 'receipt';

/** Header dropdown options — array order defines the menu order. */
export const SETTINGS_SECTIONS: { id: SettingsSectionId; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'recipe', label: 'Recipe' },
  { id: 'receipt', label: 'Receipt' },
];

/* ------------------------------- Theme hook ------------------------------- */

type ThemeChoice = 'light' | 'dark';

const THEME_KEY = 'theme';

/**
 * Effective scheme = the saved override when present, otherwise the OS
 * preference. `apply` persists the choice and sets the exact classes
 * `globals.css` responds to: `.dark` forces dark, `.light` pins light even on
 * dark-scheme systems (the media fallback is `:root:not(.light)`).
 */
function useThemeChoice(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [theme, setTheme] = useState<ThemeChoice>('light');

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      try {
        const saved = localStorage.getItem(THEME_KEY);
        if (saved === 'light' || saved === 'dark') {
          setTheme(saved);
          return;
        }
      } catch {
        /* private mode — fall through to the OS preference */
      }
      setTheme(mq.matches ? 'dark' : 'light');
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const apply = (choice: ThemeChoice) => {
    try {
      localStorage.setItem(THEME_KEY, choice);
    } catch {
      /* private mode — the session keeps working, it just won't persist */
    }
    const root = document.documentElement;
    root.classList.toggle('dark', choice === 'dark');
    root.classList.toggle('light', choice === 'light');
    setTheme(choice);
  };

  return [theme, apply];
}

/* ------------------------------ Logo slots -------------------------------- */

type SchemeId = 'light' | 'dark';

/** One logo per colour scheme. */
const LOGO_SLOTS: { id: SchemeId; label: string }[] = [
  { id: 'light', label: 'Light mode' },
  { id: 'dark', label: 'Dark mode' },
];

function LogoSlot({
  id, label, value, active, onChange,
}: {
  id: SchemeId; label: string; value: string; active: boolean; onChange: (dataUrl: string) => void;
}) {
  const dark = id === 'dark';

  // Same read-and-inline approach as the product/category image pickers.
  const read = (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => onChange(String(reader.result));
    reader.readAsDataURL(file);
  };

  return (
    <label
      className={`group relative flex min-h-[126px] cursor-pointer flex-col gap-2 overflow-hidden rounded-2xl border p-3 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl ${
        dark
          ? 'border-white/10 bg-gradient-to-br from-[#1e1e24] via-[#131317] to-[#09090b] text-white'
          : 'border-gray-200 bg-gradient-to-br from-white via-gray-50/60 to-gray-100/70 text-gray-900'
      } ${
        active
          ? `shadow-lg ${dark ? 'shadow-black/40' : 'shadow-black/10'}`
          : `shadow-xs ${dark ? 'ring-1 ring-white/[0.06]' : 'ring-1 ring-black/[0.04]'}`
      }`}
    >
      {/* Dropzone / Preview Area */}
      <span
        className={`relative flex flex-1 items-center justify-center overflow-hidden rounded-xl border border-dashed transition-all duration-200 ${
          dark
            ? 'border-white/15 bg-gradient-to-b from-black/40 to-white/[0.03] group-hover:border-white/40 group-hover:from-black/25'
            : 'border-gray-300/80 bg-gradient-to-b from-white to-gray-50/80 group-hover:border-gray-400 group-hover:from-gray-50'
        }`}
      >
        {value ? (
          <>
            {/* Logo fills the preview area at its natural aspect ratio */}
            <img
              src={value}
              alt={`${label} logo`}
              className="relative z-10 h-full w-full object-contain p-5 drop-shadow-lg"
            />
            <span
              className={`absolute inset-0 z-20 flex items-center justify-center gap-1.5 text-[11px] font-bold opacity-0 backdrop-blur-xs transition-opacity duration-200 group-hover:opacity-100 ${
                dark ? 'bg-black/70 text-white' : 'bg-white/85 text-gray-900'
              }`}
            >
              <UploadCloud className="h-4 w-4" /> Change Logo
            </span>
          </>
        ) : (
          <span className="flex flex-col items-center gap-1.5 py-4 text-center">
            <span
              className={`flex h-10 w-10 items-center justify-center rounded-xl shadow-xs ring-1 transition-all duration-200 group-hover:scale-105 ${
                dark
                  ? 'bg-gradient-to-br from-white/15 to-white/5 ring-white/15 text-white/70 group-hover:text-white'
                  : 'bg-gradient-to-br from-white to-gray-100 ring-gray-200 text-gray-500 group-hover:text-gray-900'
              }`}
            >
              <UploadCloud className="h-5 w-5" />
            </span>
            <span className={`text-xs font-semibold ${dark ? 'text-white/90' : 'text-gray-800'}`}>
              Upload {dark ? 'Dark' : 'Light'} Logo
            </span>
            <span className={`text-[10.5px] ${dark ? 'text-white/40' : 'text-gray-400'}`}>
              Transparent PNG recommended
            </span>
          </span>
        )}
      </span>

      <input
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => read(e.target.files?.[0] ?? undefined)}
      />
    </label>
  );
}

/* ------------------------------ Main screen ------------------------------- */

const PROFILE_KEY = 'pos:settings:profile';

type Profile = {
  name: string;
  cuisine: string;
  phone: string;
  email: string;
  address: string;
  description: string;
  logoLight: string;
  logoDark: string;
};

const EMPTY_PROFILE: Profile = {
  name: '',
  cuisine: '',
  phone: '',
  email: '',
  address: '',
  description: '',
  logoLight: '',
  logoDark: '',
};

const inputCls =
  'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 shadow-2xs transition-all placeholder:text-gray-400 hover:border-gray-300 focus:border-gray-400 focus:shadow-xs focus:outline-none focus:ring-2 focus:ring-gray-900/5';
const labelCls =
  'mb-1 flex items-center gap-1.5 text-[12px] font-semibold tracking-tight text-gray-600';

/** Panel skin — crisp border, subtle gradient, elevated shadow */
const panelCls =
  'relative rounded-2xl border border-gray-200/90 bg-white/95 shadow-sm ring-1 ring-black/[0.03] transition-shadow duration-300 hover:shadow-md';

/** Shared panel header — gradient icon chip, title + one-line blurb. */
function PanelHeader({
  icon: Icon,
  title,
  blurb,
}: {
  icon: LucideIcon;
  title: string;
  blurb: string;
}) {
  return (
    <header className="flex items-center gap-2.5 border-b border-gray-100 px-4 py-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-gray-900 to-black text-white shadow-sm ring-1 ring-black/5">
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[13.5px] font-bold tracking-tight text-gray-900">{title}</h2>
        <p className="truncate text-[11px] text-gray-400">{blurb}</p>
      </div>
    </header>
  );
}

/** Label + control pair. */
function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label className={labelCls}>{label}</label>
      {children}
    </div>
  );
}

function GeneralSection() {
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE);
  const [theme] = useThemeChoice();

  // Restore the last saved profile once on mount.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (raw) setProfile({ ...EMPTY_PROFILE, ...JSON.parse(raw) });
    } catch {
      /* private mode / corrupt JSON — start from the empty profile */
    }
  }, []);

  // Auto-save on every change (no explicit save button). The EMPTY_PROFILE
  // reference check skips the mount pass so a failed restore can't wipe the
  // stored profile before it's read.
  useEffect(() => {
    if (profile === EMPTY_PROFILE) return;
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    } catch {
      // ponytail: logo data-URLs can exceed the 5MB localStorage quota on huge
      // images — the session keeps working, it just won't persist. Upgrade path:
      // move logos to IndexedDB or the products image store.
      console.warn('[settings] profile save failed (quota or private mode)');
    }
  }, [profile]);

  const set = (patch: Partial<Profile>) => setProfile((p) => ({ ...p, ...patch }));

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* Brand panel (logos) + profile form, side by side */}
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(310px,26%)_minmax(0,1fr)]">
        {/* Brand identity panel */}
        <div className="flex min-h-0 flex-col">
          <div className={`flex min-h-0 flex-1 flex-col ${panelCls}`}>
            <PanelHeader
              icon={ImageIcon}
              title="Brand identity"
              blurb="Logos adapt to the active colour scheme"
            />
            <div className="grid min-h-0 flex-1 grid-rows-2 gap-3 p-4">
              {[...LOGO_SLOTS].reverse().map((slot) => (
                <LogoSlot
                  key={slot.id}
                  id={slot.id}
                  label={slot.label}
                  value={slot.id === 'dark' ? profile.logoDark : profile.logoLight}
                  onChange={(dataUrl) =>
                    set(slot.id === 'dark' ? { logoDark: dataUrl } : { logoLight: dataUrl })
                  }
                  active={theme === slot.id}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Restaurant profile form panel */}
        <div className="flex min-h-0 flex-col">
          <div className={`flex min-h-0 flex-1 flex-col ${panelCls}`}>
            <PanelHeader
              icon={Store}
              title="General settings"
              blurb="Receipts, reports and the customer display use this profile"
            />
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-3">
              <div className="grid h-full grid-rows-[repeat(5,auto)_minmax(0,1fr)] gap-y-3">
              <Field label="Restaurant name">
                <input
                  className={inputCls}
                  value={profile.name}
                  onChange={(e) => set({ name: e.target.value })}
                  placeholder="The Copper Fork"
                />
              </Field>
              <Field label="Primary cuisine">
                <input
                  className={inputCls}
                  value={profile.cuisine}
                  onChange={(e) => set({ cuisine: e.target.value })}
                  placeholder="Modern Bistro"
                />
              </Field>
              <Field label="Phone number">
                <input
                  className={inputCls}
                  value={profile.phone}
                  onChange={(e) => set({ phone: e.target.value })}
                  placeholder="+92 300 1234567"
                />
              </Field>
              <Field label="Contact email">
                <input
                  className={inputCls}
                  type="email"
                  value={profile.email}
                  onChange={(e) => set({ email: e.target.value })}
                  placeholder="hello@copperfork.example"
                />
              </Field>
              <Field label="Address">
                <input
                  className={inputCls}
                  value={profile.address}
                  onChange={(e) => set({ address: e.target.value })}
                  placeholder="12 Canal Road, Faisalabad"
                />
              </Field>
              <Field label="Description" className="flex min-h-[120px] flex-col">
                <textarea
                  className={`${inputCls} min-h-[96px] flex-1 resize-none overflow-y-auto`}
                  rows={1}
                  value={profile.description}
                  onChange={(e) => set({ description: e.target.value })}
                  placeholder="A neighborhood bistro serving seasonal plates and wood-fired mains."
                />
              </Field>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Recipe — the header switcher lists it, the build keeps it light. */
function SectionPlaceholder({ title, blurb }: { title: string; blurb: string }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <section className={`flex min-h-0 flex-1 flex-col items-center justify-center p-6 text-center ${panelCls}`}>
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-gray-900 to-black text-white shadow-md shadow-black/10 ring-1 ring-black/5">
          <Palette className="h-5 w-5 text-gray-200" />
        </span>
        <h2 className="mt-3.5 text-lg font-bold text-gray-900">{title}</h2>
        <p className="mt-1 max-w-sm text-sm text-gray-500">{blurb}</p>
      </section>
    </div>
  );
}

/* --------------------------- Receipt section ------------------------------ */

const RECEIPT_KEY = 'pos:settings:receipt';

/** The toggles: every part a receipt can show or omit. */
const RECEIPT_SECTIONS: { id: ReceiptSectionId; label: string }[] = [
  { id: 'header', label: 'Business header' },
  { id: 'orderInfo', label: 'Order details' },
  { id: 'items', label: 'Items list' },
  { id: 'subtotal', label: 'Subtotal' },
  { id: 'discount', label: 'Discount' },
  { id: 'tax', label: 'Tax' },
  { id: 'total', label: 'Total' },
  { id: 'payments', label: 'Payment details' },
  { id: 'footer', label: 'Footer message' },
];

const ALL_RECEIPT_VISIBLE: Record<ReceiptSectionId, boolean> = {
  header: true,
  orderInfo: true,
  items: true,
  subtotal: true,
  discount: true,
  tax: true,
  total: true,
  payments: true,
  footer: true,
};

/** Sample order so the preview shows a realistic receipt. */
const SAMPLE_RECEIPT: ReceiptTemplateData = {
  orderNumber: 42,
  tokenNumber: 17,
  items: [
    { name: 'Chicken Biryani', quantity: 2, price: 450 },
    { name: 'Seekh Kebab', quantity: 1, price: 380, notes: 'extra spicy' },
    { name: 'Mint Margarita', quantity: 3, price: 180 },
  ],
  subtotal: 1820,
  discount: { type: 'percentage', value: 10, amount: 182 },
  tax: { name: 'GST', rate: 5, amount: 81.9 },
  total: 1719.9,
  cash: 2000,
  online: 0,
  card: 0,
  credit: 0,
  change: 280.1,
  orderType: 'dine-in',
  paymentMethod: 'cash',
  status: 'PAID',
  timestamp: '2026-09-15T20:45:00',
  tableNumber: 'T-07',
  waiterName: 'Bilal',
  customerName: 'Ahmed Raza',
  businessName: 'The Copper Fork',
  businessTagline: 'Halal · Fresh · Fast',
  businessPhone: '+92 300 1234567',
  businessAddress: '12 Canal Road, Faisalabad',
  taxNumber: 'NTN: 1234567-8',
  receiptNumber: 1042,
};

/** Rectangular on/off switch (deliberately not a pill) — the receipt toggle look. */
function RectToggle({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`Show ${label} on receipt`}
      onClick={onChange}
      className={`relative h-5 w-10 shrink-0 rounded-md border transition-colors ${
        on ? 'border-gray-900 bg-gray-900' : 'border-gray-300 bg-gray-200'
      }`}
    >
      <span
        className={`absolute top-[3px] h-3 w-3 rounded-[3px] bg-white shadow transition-all ${
          on ? 'left-[23px]' : 'left-[3px]'
        }`}
      />
    </button>
  );
}

/** Left: rectangular toggle cards (two per row) for every receipt part.
 *  Right: the exact receipt the cashier screen prints, updating live. */
function ReceiptSection() {
  const [visible, setVisible] = useState<Record<ReceiptSectionId, boolean>>(ALL_RECEIPT_VISIBLE);

  // Restore the last saved toggles once on mount.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(RECEIPT_KEY);
      if (raw) setVisible({ ...ALL_RECEIPT_VISIBLE, ...JSON.parse(raw) });
    } catch {
      /* private mode / corrupt JSON — keep everything visible */
    }
  }, []);

  // Auto-save on every toggle (the sentinel reference skips the mount pass).
  useEffect(() => {
    if (visible === ALL_RECEIPT_VISIBLE) return;
    try {
      localStorage.setItem(RECEIPT_KEY, JSON.stringify(visible));
    } catch {
      // ponytail: tiny payload — only quota/private-mode fails; log and keep going
      console.warn('[settings] receipt toggles save failed');
    }
  }, [visible]);

  const toggle = (id: ReceiptSectionId) => setVisible((v) => ({ ...v, [id]: !v[id] }));
  const hiddenSections = RECEIPT_SECTIONS.filter((s) => !visible[s.id]).map((s) => s.id);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* Right column = exactly the 288px thermal receipt width + preview padding,
          mirroring the cashier receipt screen; left takes the remaining space. */}
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(320px,1fr)_288px]">
        {/* LEFT — receipt elements: heading line with a rectangular toggle below, two per row */}
        <div className="flex min-h-0 flex-col">
          <div className={`flex min-h-0 flex-1 flex-col ${panelCls}`}>
            <PanelHeader
              icon={Printer}
              title="Receipt elements"
              blurb="Toggle each part on or off — the preview updates instantly"
            />
            <div className="grid content-start gap-3 overflow-y-auto p-4 max-sm:grid-cols-1 sm:grid-cols-2">
              {RECEIPT_SECTIONS.map((s) => {
                const on = visible[s.id];
                return (
                  <div
                    key={s.id}
                    className={`rounded-xl border p-3 transition-colors ${
                      on ? 'border-gray-200 bg-white' : 'border-dashed border-gray-300 bg-gray-50'
                    }`}
                  >
                    <p className="text-sm font-semibold text-gray-900">{s.label}</p>
                    <div className="mt-2.5">
                      <RectToggle on={on} onChange={() => toggle(s.id)} label={s.label} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* RIGHT — live preview: the same receipt template the cashier screen prints */}
        <div className="flex min-h-0 flex-col">
          <div className={`flex min-h-0 flex-1 flex-col ${panelCls}`}>
            <PanelHeader
              icon={Eye}
              title="Live preview"
              blurb="The same receipt the cashier screen prints"
            />
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <ReceiptTemplate data={SAMPLE_RECEIPT} hiddenSections={hiddenSections} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SettingsScreen({ section }: { section: SettingsSectionId }) {
  if (section === 'general') return <GeneralSection />;
  if (section === 'receipt') return <ReceiptSection />;
  return (
    <SectionPlaceholder
      title="Recipe settings"
      blurb="Recipe costing and yield defaults will live here. Nothing to tune yet in this build."
    />
  );
}


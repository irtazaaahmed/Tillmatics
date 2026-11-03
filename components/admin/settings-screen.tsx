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
 * The black page header lives in `components/admin/admin-panel.tsx` and stays
 * untouched. Settings is one page now — brand + profile, the tax row and the
 * receipt builder stack below each other and the whole column scrolls.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Plug,
  UploadCloud,
  type LucideIcon,
} from 'lucide-react';
import {
  CURRENCIES,
  DEFAULT_ORDER_OVERTIME_MINUTES,
  getBusinessSettings,
  isLastVisibleOrderType,
  updateBusinessSettings,
  type BusinessSettings,
} from '@/lib/pos-store';
import { type ReceiptTemplateData } from '@/components/cashier/ReceiptTemplate';
import { ReceiptSlip, type ReceiptSlipModel } from '@/components/cashier/ReceiptSlip';
import type { CompletedOrder } from '@/types/cashier';
import { DEFAULT_BRAND, notifyBrandChange, withBrandDefaults } from '@/lib/brand-store';
import {
  RECEIPT_SECTIONS,
  useReceiptSections,
  writeReceiptSections,
  type ReceiptSectionId,
} from '@/lib/receipt-sections';
import { getPosProductCategories } from '@/lib/pos-products';
import { DEFAULT_PRINTERS, type PrinterStation } from '@/lib/print-routing';
import {
  escPosTestJob,
  listPairedDevices,
  pairDevice,
  writeToDevice,
  type SerialDeviceRef,
} from '@/lib/serial-printers';
import { printTestTicket } from '@/components/cashier/direct-printer';
import { hasImagePrint, hasRawPrint, listDesktopPrinters, printRawOnDesktop, type DesktopPrinter } from '@/lib/print-bridge';
import {
  KDS_SETTINGS_EVENT,
  getKdsSettings,
  updateKdsSettings,
  type KdsMenu,
} from '@/lib/kds-settings';
import {
  SETTINGS_SECTION_EVENT,
  settingsSectionId,
  takePendingSettingsSection,
  type SettingsSection,
} from '@/lib/admin-navigation';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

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
  id, label, value, active, onChange, title,
}: {
  id: SchemeId; label: string; value: string; active: boolean; onChange: (dataUrl: string) => void;
  /** Overrides the "Upload Dark/Light Logo" caption — the receipt tiles use it to
   *  name the image they stand for. */
  title?: string;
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
              className={`absolute inset-0 z-20 flex items-center justify-center gap-4 text-[11px] font-bold opacity-0 backdrop-blur-xs transition-opacity duration-200 group-hover:opacity-100 ${
                dark ? 'bg-black/70 text-white' : 'bg-white/85 text-gray-900'
              }`}
            >
              {/* The tile is a `<label>`, so clicking anywhere in it opens the
                  picker — "Change" is that click, and only "Remove" cancels it. */}
              <span className="flex items-center gap-1.5">
                <UploadCloud className="h-4 w-4" /> Change
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange('');
                }}
                className="cursor-pointer underline-offset-2 hover:underline"
              >
                Remove
              </button>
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
              {title ?? `Upload ${dark ? 'Dark' : 'Light'} Logo`}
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
  /** The slip's two footer images. Empty keeps the built-in mark. */
  paymentImage: string;
  qrImage: string;
};

/** The starting values double as the fallback for a blank saved field — see
 *  `lib/brand-store.ts`, which every branded surface reads. */
const EMPTY_PROFILE: Profile = {
  name: DEFAULT_BRAND.name,
  cuisine: DEFAULT_BRAND.tagline,
  phone: '',
  email: '',
  address: '',
  description: '',
  logoLight: '',
  logoDark: '',
  paymentImage: '',
  qrImage: '',
};

const inputCls =
  'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 shadow-2xs transition-all placeholder:text-gray-400 hover:border-gray-300 focus:border-gray-400 focus:shadow-xs focus:outline-none focus:ring-2 focus:ring-gray-900/5';
const labelCls =
  'mb-1 flex items-center gap-1.5 text-[12px] font-semibold tracking-tight text-gray-600';

/** Panel skin — crisp border, subtle gradient, elevated shadow */
const panelCls =
  'relative rounded-2xl border border-gray-200/90 bg-white/95 shadow-sm ring-1 ring-black/[0.03] transition-shadow duration-300 hover:shadow-md';

/** Shared panel header — title + one-line blurb; the icon chip is opt-in. */
function PanelHeader({
  icon: Icon,
  title,
  blurb,
}: {
  icon?: LucideIcon;
  title: string;
  blurb: string;
}) {
  return (
    <header className="flex items-center gap-2.5 border-b border-gray-100 px-4 py-3">
      {Icon && (
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-gray-900 to-black text-white shadow-sm ring-1 ring-black/5">
          <Icon className="h-4 w-4" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[13.5px] font-bold tracking-tight text-gray-900">{title}</h2>
        <p className="truncate text-[11px] text-gray-400">{blurb}</p>
      </div>
    </header>
  );
}

/** Band that heads a row of panels. Deliberately the admin page banner's own
 *  chrome — `rounded-xl`, solid black, `px-5 py-5`, `text-lg` title over a
 *  `text-xs` caption — so a row reads as a section, not as another card. */
/** The black band that opens a Settings group. `action` is opt-in and puts the whole
 *  row on one line — without it the band renders exactly as the other four do. */
/** The black band that opens a section. Exported so other admin pages open theirs the same way. */
export function GroupHeader({ title, blurb, action }: { title: string; blurb: string; action?: ReactNode }) {
  return (
    <div className={`flex rounded-xl border border-black bg-black px-5 py-5 shadow-sm ${
      action ? 'flex-wrap items-center justify-between gap-3' : 'flex-col'
    }`}>
      <div className="flex flex-col">
        <h2 className="text-lg font-bold leading-tight text-white text-balance">{title}</h2>
        <p className="text-xs text-white/60">{blurb}</p>
      </div>
      {action}
    </div>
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

/**
 * Scrolls to a band when a hardware card on another screen asks for it, and rings it
 * briefly so the eye lands on the right one. Renders nothing.
 *
 * The ring is applied straight to the node because React owns none of it — the band's
 * own className never changes, so a re-render will not wipe the highlight mid-flight.
 */
function SettingsSectionAnchor() {
  useEffect(() => {
    const reveal = (section: SettingsSection) => {
      const el = document.getElementById(settingsSectionId(section));
      if (!el) return false;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.classList.add('ring-2', 'ring-black/15');
      window.setTimeout(() => el.classList.remove('ring-2', 'ring-black/15'), 1600);
      return true;
    };

    const onSection = (e: Event) => {
      const section = (e as CustomEvent<{ section?: SettingsSection }>).detail?.section;
      if (section) reveal(section);
    };
    window.addEventListener(SETTINGS_SECTION_EVENT, onSection);

    // If the caller was on another tab, this page had to mount before it could scroll,
    // and the event fired into an empty room. Retry against the parked target.
    const pending = takePendingSettingsSection();
    let tries = 0;
    const retry = pending
      ? window.setInterval(() => {
          tries += 1;
          if (reveal(pending) || tries > 20) window.clearInterval(retry);
        }, 100)
      : undefined;

    return () => {
      window.removeEventListener(SETTINGS_SECTION_EVENT, onSection);
      if (retry) window.clearInterval(retry);
    };
  }, []);

  return null;
}

function GeneralSection() {
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE);
  const [theme] = useThemeChoice();

  // Restore the last saved profile once on mount. A blank name or tag line falls
  // back to the default, so the fields are never empty on a fresh install.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (raw) setProfile(withBrandDefaults({ ...EMPTY_PROFILE, ...JSON.parse(raw) }));
    } catch {
      /* private mode / corrupt JSON — start from the default profile */
    }
  }, []);

  // Auto-save on every change (no explicit save button). The EMPTY_PROFILE
  // reference check skips the mount pass so a failed restore can't wipe the
  // stored profile before it's read.
  useEffect(() => {
    if (profile === EMPTY_PROFILE) return;
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
      // The sidebar, the slips and the login screen all read the brand store, so
      // they repaint as soon as a name or tag line is typed.
      notifyBrandChange();
    } catch {
      // ponytail: logo data-URLs can exceed the 5MB localStorage quota on huge
      // images — the session keeps working, it just won't persist. Upgrade path:
      // move logos to IndexedDB or the products image store.
      console.warn('[settings] profile save failed (quota or private mode)');
    }
  }, [profile]);

  const set = (patch: Partial<Profile>) => setProfile((p) => ({ ...p, ...patch }));

  return (
    <>
    {/* Brand panel (logos) + profile form fill exactly one screen, so their bottom
        edge lands where the sidebar ends; the tax panels now sit below the fold and
        are reached by scrolling. `+2.75rem` is main's own py-6. */}
    <div className="flex min-h-[calc(100%+2.75rem-34px)] flex-col">
      <div className="grid flex-1 gap-4 lg:grid-cols-[calc((100%_-_3*1rem)/4)_minmax(0,1fr)]">
        {/* Brand identity panel */}
        <div className="flex min-h-0 flex-col">
          <div className={`flex min-h-0 flex-1 flex-col ${panelCls}`}>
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
              <Field label="Tag line">
                <input
                  className={inputCls}
                  value={profile.cuisine}
                  onChange={(e) => set({ cuisine: e.target.value })}
                  placeholder="Enter the tag line"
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

    <SettingsSectionAnchor />

    <div className="mt-4">
      <TaxesSection />
    </div>

    <div className="mt-4">
      <ReceiptSection profile={profile} onLogoChange={set} />
    </div>

    <div className="mt-4">
      <BuzzerSection />
    </div>

    <div className="mt-4">
      <OrderTypesSection />
    </div>

    <div id={settingsSectionId('printers')} className="mt-4">
      <PrintersSection />
    </div>

    <div id={settingsSectionId('kds-stations')} className="mt-4">
      <KdsStationsSection />
    </div>
    </>
  );
}

/* --------------------------- Receipt section ------------------------------ */

/** The switches live in `lib/receipt-sections.ts`, in slip order, because the
 *  cashier's own receipt reads the same record. */

/** Sample order so the preview shows a realistic receipt — one line, and every
 *  figure below is what that line actually produces: 10% off 900 leaves 810,
 *  GST is 5% of the discounted 810, and 1,000 tendered returns 149.50. */
const SAMPLE_RECEIPT: ReceiptTemplateData = {
  orderNumber: 42,
  tokenNumber: 17,
  items: [{ name: 'Chicken Biryani', quantity: 2, price: 450 }],
  subtotal: 900,
  discount: { type: 'percentage', value: 10, amount: 90 },
  tax: { name: 'GST', rate: 5, amount: 40.5 },
  total: 850.5,
  cash: 1000,
  online: 0,
  card: 0,
  credit: 0,
  change: 149.5,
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

/** The payment rows on the till's slip come from `ReceiptPaymentDisplay`, which
 *  reads a settled order — so the sample needs one. Same numbers as above. */
const SAMPLE_SLIP_ORDER: CompletedOrder = {
  id: 'sample-1042',
  orderNumber: '42',
  token: 17,
  items: SAMPLE_RECEIPT.items.map((i, idx) => ({
    id: `sample-item-${idx}`,
    name: i.name,
    price: i.price,
    quantity: i.quantity,
  })),
  orderType: 'dine-in',
  paymentMethod: 'cash',
  status: 'PAID',
  timestamp: new Date(SAMPLE_RECEIPT.timestamp),
  subtotal: SAMPLE_RECEIPT.subtotal,
  discount: SAMPLE_RECEIPT.discount?.amount ?? 0,
  discountPercentage: SAMPLE_RECEIPT.discount?.value ?? 0,
  total: SAMPLE_RECEIPT.total,
  amountReceived: SAMPLE_RECEIPT.cash,
  totalAmount: SAMPLE_RECEIPT.total,
  cash: SAMPLE_RECEIPT.cash,
  change: SAMPLE_RECEIPT.change,
  paymentStatus: 'OVERPAID',
};

/** What the preview shows: the till's own slip, so this is what Print Slip sends.
 *  Labels are literals rather than `toLocale*` calls — the till formats at render
 *  time, and a module constant would be computed once on the server and again on
 *  the client. Notes are dropped because a settled order never prints them. */
const SAMPLE_SLIP: ReceiptSlipModel = {
  mode: 'completed',
  invoiceNumber: SAMPLE_RECEIPT.orderNumber,
  dateLabel: '15 Sept 2026',
  timeLabel: '20:45',
  statusLabel: SAMPLE_RECEIPT.status,
  tokenNumber: SAMPLE_RECEIPT.tokenNumber,
  orderType: SAMPLE_RECEIPT.orderType,
  tableNumber: SAMPLE_RECEIPT.tableNumber,
  waiterName: SAMPLE_RECEIPT.waiterName,
  customerLabel: SAMPLE_RECEIPT.customerName,
  items: SAMPLE_RECEIPT.items.map((i, idx) => ({
    id: idx,
    name: i.name,
    quantity: i.quantity,
    price: i.price,
    total: i.price * i.quantity,
  })),
  subtotal: SAMPLE_RECEIPT.subtotal,
  tax: { rate: SAMPLE_RECEIPT.tax?.rate ?? 0, amount: SAMPLE_RECEIPT.tax?.amount ?? 0 },
  discount: SAMPLE_RECEIPT.discount,
  grandTotal: SAMPLE_RECEIPT.total,
  paymentOrder: SAMPLE_SLIP_ORDER,
};

/** Far left: the same logo upload tile the Brand identity panel shows, bound to the
 *  same profile field. Middle: rectangular toggle cards (two per row) for every
 *  receipt part. Right: the exact receipt the cashier screen prints, updating live. */
function ReceiptSection({ profile, onLogoChange }: {
  profile: Profile;
  onLogoChange: (patch: Partial<Profile>) => void;
}) {
  const visible = useReceiptSections();

  // One write per click: the store persists it and tells every open slip — this
  // preview and the cashier's own — to repaint.
  const toggle = (id: ReceiptSectionId) =>
    writeReceiptSections({ ...visible, [id]: !visible[id] });

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <GroupHeader
        title="Receipt template"
        blurb="What goes on the slip and how it looks"
      />
      {/* Right column = exactly one tax card's track, which makes the slip inside it
          the same width as a Brand identity upload tile: the card's 2rem of panel
          padding + 2px of border are the difference between the two. Replica-measured:
          tile 231.2px, slip 231.2px. */}
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[calc((100%_-_3*1rem)/4)_minmax(320px,1fr)_calc((100%_-_3*1rem)/4)]">
        {/* FAR LEFT — the two images the slip's footer prints: the payment-method
            mark first, the QR scanner image below it. Same tiles and chrome as the
            Brand identity uploads; only the field each one writes differs. */}
        <div className="flex min-h-0 flex-col">
          <div className={`flex min-h-0 flex-1 flex-col ${panelCls}`}>
            <div className="grid min-h-0 flex-1 grid-rows-2 gap-3 p-4">
              <LogoSlot
                id="dark"
                label="Payment method"
                title="Upload payment method image"
                value={profile.paymentImage}
                active={false}
                onChange={(dataUrl) => onLogoChange({ paymentImage: dataUrl })}
              />
              <LogoSlot
                id="light"
                label="QR scanner"
                title="Upload QR scanner image"
                value={profile.qrImage}
                active={false}
                onChange={(dataUrl) => onLogoChange({ qrImage: dataUrl })}
              />
            </div>
          </div>
        </div>

        {/* LEFT — receipt elements: two per row, each card a bold label with a
            small caption under it and the shift-style toggle at its right */}
        <div className="flex min-h-0 flex-col">
          <div className={`flex min-h-0 flex-1 flex-col ${panelCls}`}>
            <div className="grid content-start gap-3 overflow-y-auto p-4 max-sm:grid-cols-1 sm:grid-cols-2">
              {RECEIPT_SECTIONS.map((s) => {
                const on = visible[s.id];
                return (
                  <div
                    key={s.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-3 transition-colors ${
                      on ? 'border-gray-200 bg-white' : 'border-dashed border-gray-300 bg-gray-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-gray-900">{s.label}</p>
                      <p className="truncate text-[11px] font-normal text-gray-500">{s.hint}</p>
                    </div>
                    <Switch
                      checked={on}
                      onCheckedChange={() => toggle(s.id)}
                      aria-label={`Show ${s.label} on receipt`}
                      className="scale-[0.9] shrink-0 data-[state=checked]:bg-gray-900 data-[state=unchecked]:bg-gray-300"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* RIGHT — live preview: the same receipt template the cashier screen prints */}
        <div className="flex min-h-0 flex-col">
          <div className={`flex min-h-0 flex-1 flex-col ${panelCls}`}>
            {/* `pt-3` only — the slip itself keeps its own top margin, because the
                till prints this same element. */}
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-3">
              {/* The slip reads the switches from the store itself — the same read
                  the cashier's receipt does — so this demo cannot disagree with it. */}
              <ReceiptSlip {...SAMPLE_SLIP} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ Taxes section ------------------------------ */

/**
 * What the till needs before it can charge any tax: a GST percentage plus the
 * NTN and STRN to record. They live in `pos:business-settings`, which the checkout
 * path reads synchronously — so a rate typed here applies to the very next sale,
 * with no reload. 0 means the till adds nothing, exactly as it did before tax
 * existed at all.
 */
function TaxesSection() {
  const [settings, setSettings] = useState<BusinessSettings>(() => getBusinessSettings());
  const [currencyOpen, setCurrencyOpen] = useState(false);

  const set = (patch: Partial<BusinessSettings>) => setSettings(updateBusinessSettings(patch));
  const currencyLabel =
    CURRENCIES.find((c) => c.code === settings.currency)?.label ?? settings.currency;

  return (
    <div className="flex flex-col gap-4">
      <GroupHeader
        title="Tax & Currency"
        blurb="Rates, registrations and the symbol on every amount"
      />
      <div className="grid gap-4 lg:grid-cols-4">
      <div className={`flex min-h-0 flex-col ${panelCls}`}>
        <PanelHeader
          title="Sales tax"
          blurb="Charged on the discounted subtotal"
        />
        <div className="grid gap-3 px-4 pb-4 pt-3">
          <Field label="GST rate (%)">
            <input
              className={inputCls}
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={settings.taxRatePct}
              onChange={(e) => {
                const raw = Number(e.target.value);
                const rate = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
                set({ taxRatePct: rate });
              }}
              placeholder="0"
            />
          </Field>
        </div>
      </div>

      <div className={`flex min-h-0 flex-col ${panelCls}`}>
        <PanelHeader
          title="Tax number"
          blurb="On receipts and the Taxes report"
        />
        <div className="grid gap-3 px-4 pb-4 pt-3">
          <Field label="NTN">
            <input
              className={inputCls}
              value={settings.taxNumber}
              onChange={(e) => set({ taxNumber: e.target.value })}
              placeholder="1234567-8"
            />
          </Field>
        </div>
      </div>

      <div className={`flex min-h-0 flex-col ${panelCls}`}>
        <PanelHeader
          title="Sales tax registration"
          blurb="Provincial sales tax number"
        />
        <div className="grid gap-3 px-4 pb-4 pt-3">
          <Field label="STRN">
            <input
              className={inputCls}
              value={settings.strn}
              onChange={(e) => set({ strn: e.target.value })}
              placeholder="0000000-0000-000"
            />
          </Field>
        </div>
      </div>

      <div className={`flex min-h-0 flex-col ${panelCls}`}>
        <PanelHeader
          title="Currency"
          blurb="Symbol only, totals never converted"
        />
        <div className="grid gap-3 px-4 pb-4 pt-3">
          <Field label="Currency">
            {/* Detached listbox, copied from the cashier's Menu Type filter
                (`kitchen-screen.tsx:740`, which itself copies the Products toolbar) —
                a native `<select>` paints its menu with the OS highlight, which is
                the blue block this replaces. */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setCurrencyOpen((o) => !o)}
                aria-expanded={currencyOpen}
                className="relative w-full appearance-none rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-sm font-medium text-gray-700 outline-none focus:border-gray-400"
              >
                {currencyLabel}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              </button>
              {currencyOpen && (
                <>
                  <div className="fixed inset-0" onClick={() => setCurrencyOpen(false)} />
                  <div className="absolute left-0 right-0 top-full z-50 mt-1 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                    {CURRENCIES.map((c) => (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() => {
                          set({ currency: c.code });
                          setCurrencyOpen(false);
                        }}
                        className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                          settings.currency === c.code ? 'font-semibold text-gray-900' : 'text-gray-700'
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </Field>
        </div>
      </div>
      </div>
    </div>
  );
}

/* --------------------------- Order buzzer section --------------------------- */

/**
 * How long an open ticket runs before the Live Orders board flags it "Over
 * Time" and the buzzer sounds. One card per order type, because a dine-in table
 * and a delivery rider do not share a clock. Saving here is immediate: the
 * watcher re-reads the SLA on each poll, so the next tick already honours it.
 */
function BuzzerSection() {
  const [settings, setSettings] = useState<BusinessSettings>(() => getBusinessSettings());

  const set = (patch: Partial<BusinessSettings>) => setSettings(updateBusinessSettings(patch));

  const card = (
    title: string,
    blurb: string,
    field: 'overtimeDineInMin' | 'overtimeTakeawayMin' | 'overtimeDeliveryMin',
  ) => {
    const fallback = {
      overtimeDineInMin: DEFAULT_ORDER_OVERTIME_MINUTES['dine-in'],
      overtimeTakeawayMin: DEFAULT_ORDER_OVERTIME_MINUTES.takeaway,
      overtimeDeliveryMin: DEFAULT_ORDER_OVERTIME_MINUTES.delivery,
    }[field];
    return (
      <div className={`flex min-h-0 flex-col ${panelCls}`}>
        <PanelHeader title={title} blurb={blurb} />
        <div className="grid gap-3 px-4 pb-4 pt-3">
          <Field label="Minutes">
            <input
              className={inputCls}
              type="number"
              min={1}
              max={1440}
              step={1}
              value={settings[field]}
              onChange={(e) => {
                const raw = Number(e.target.value);
                const next = Number.isFinite(raw)
                  ? Math.min(1440, Math.max(1, Math.round(raw)))
                  : fallback;
                set({ [field]: next } as Partial<BusinessSettings>);
              }}
              placeholder={String(fallback)}
            />
          </Field>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <GroupHeader
        title="Order buzzer"
        blurb="How long a ticket may stay open before it is over time"
      />
      <div className="grid gap-4 lg:grid-cols-4">
        {card('Dine In', 'Buzzes until marked Served', 'overtimeDineInMin')}
        {card('Takeaway', 'Buzzes until Picked Up', 'overtimeTakeawayMin')}
        {card('Delivery', 'Buzzes until Delivered', 'overtimeDeliveryMin')}
        <div className={`flex min-h-0 flex-col ${panelCls}`}>
          <PanelHeader
            title="Buzzer"
            blurb="Tone and over-time alerts, all types"
          />
          <div className="grid gap-3 px-4 pb-4 pt-3">
            <Field label="Enabled">
              <Switch
                checked={settings.buzzerEnabled}
                onCheckedChange={(on) => set({ buzzerEnabled: on })}
                aria-label="Over-time buzzer"
                className="data-[state=checked]:bg-gray-900 data-[state=unchecked]:bg-gray-300"
              />
            </Field>
          </div>
        </div>
      </div>
    </div>
  );
}

/* --------------------------- Order types section ---------------------------- */

/**
 * Which of the four buttons the till's order-type row shows — a venue that does
 * no delivery has no reason to keep the tile. The cashier screen reads the same
 * four flags; with all four on it keeps its icons, and hiding any one switches
 * the survivors to their text labels.
 */
function OrderTypesSection() {
  const [settings, setSettings] = useState<BusinessSettings>(() => getBusinessSettings());

  const set = (patch: Partial<BusinessSettings>) => setSettings(updateBusinessSettings(patch));

  const toggleCard = (
    title: string,
    blurb: string,
    field:
      | 'tillDineInEnabled'
      | 'tillTakeawayEnabled'
      | 'tillDeliveryEnabled'
      | 'tillReservationEnabled',
    orderType?: 'dine-in' | 'takeaway' | 'delivery',
  ) => {
    // The last type that can start a ticket refuses to go off, and says so by
    // staying put rather than by adding a line of prose to explain it.
    const locked = orderType ? isLastVisibleOrderType(orderType) : false;
    return (
      <div className={`flex min-h-0 flex-col ${panelCls}`}>
        <PanelHeader title={title} blurb={blurb} />
        <div className="grid gap-3 px-4 pb-4 pt-3">
          <Field label="Enabled">
            <Switch
              checked={settings[field]}
              disabled={locked}
              onCheckedChange={(on) => {
                if (locked && !on) return;
                set({ [field]: on } as Partial<BusinessSettings>);
              }}
              aria-label={`${title} button on the till`}
              className="data-[state=checked]:bg-gray-900 data-[state=unchecked]:bg-gray-300"
            />
          </Field>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <GroupHeader
        title="Order types"
        blurb="Which buttons the till shows at the top of the order panel"
      />
      <div className="grid gap-4 lg:grid-cols-4">
        {toggleCard('Dine In', 'Served at a table', 'tillDineInEnabled', 'dine-in')}
        {toggleCard('Takeaway', 'Collected at the counter', 'tillTakeawayEnabled', 'takeaway')}
        {toggleCard('Delivery', 'Rider, phone and address', 'tillDeliveryEnabled', 'delivery')}
        {toggleCard('Reservation', 'Bookings view', 'tillReservationEnabled')}
      </div>
    </div>
  );
}

/* ------------------------------ Printers section ---------------------------- */

/** A new printer, named for its position. Unticked categories make it the catch-all. */
export const blankPrinter = (n: number): PrinterStation => ({
  id: `p${Date.now()}`,
  name: `Printer ${n}`,
  widthMm: 80,
  categories: [],
});

/**
 * The dialog's selectable tile — one skin shared by the device row and the category
 * row, so the two can never drift apart and a dial lands in a single place.
 */
const tileCls = (on: boolean) =>
  `shrink-0 whitespace-nowrap rounded-sm border px-4 py-1.5 text-center text-[12px] font-medium transition-all duration-150 ${
    on
      ? 'border-black bg-black text-white shadow-sm'
      : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
  }`;

/**
 * Fires the station's own path: ESC/POS bytes when a port is bound, the browser iframe
 * when it is not — the same fork the till takes at checkout, so paper here predicts
 * paper at checkout. Returns why nothing came out, or null.
 */
async function testStation(station: { name: string; widthMm: number; device?: SerialDeviceRef; printerName?: string }): Promise<string | null> {
  if (station.device) {
    const res = await writeToDevice(station.device, escPosTestJob(station.widthMm, station.name));
    return res.ok ? null : res.error;
  }
  // Pixels first, because that is what the till prints — a test that exercises a different
  // channel than production would prove nothing. Text ESC/POS stays behind it for a unit
  // that rejects the raster command.
  if (hasImagePrint()) {
    await printTestTicket(station.name, station.widthMm, station.printerName);
    return null;
  }
  if (hasRawPrint()) {
    const res = await printRawOnDesktop({
      bytes: escPosTestJob(station.widthMm, station.name),
      title: 'Test print',
      printerName: station.printerName,
    });
    if (res) return res.ok ? null : (res.error ?? 'The queue refused the job.');
  }
  await printTestTicket(station.name, station.widthMm, station.printerName);
  return null;
}

/**
 * The printer form, in the house pop-up width (880px, black header) shared by the
 * Add Item, Add Customer and payroll rules dialogs; its height follows its content.
 * Used for both adding a printer and re-assigning an existing one's categories, so
 * the card itself carries no form fields beyond the two quick-edit ones.
 */
export function PrinterDialog({
  printer,
  isNew,
  categories,
  onClose,
  onSave,
}: {
  printer: PrinterStation;
  isNew: boolean;
  categories: string[];
  onClose: () => void;
  onSave: (next: PrinterStation) => void;
}) {
  const [draft, setDraft] = useState<PrinterStation>(printer);
  const toggle = (cat: string) =>
    setDraft((d) => ({
      ...d,
      categories: d.categories.includes(cat)
        ? d.categories.filter((c) => c !== cat)
        : [...d.categories, cat],
    }));

  // Same rail as the till's category tabs (cashier-screen.tsx): fixed step, smooth,
  // native bar hidden so only the two chevrons move the line.
  const railRef = useRef<HTMLDivElement>(null);
  const scrollRail = (direction: 'left' | 'right') => {
    const rail = railRef.current;
    if (!rail) return;
    rail.scrollTo({
      left: rail.scrollLeft + (direction === 'left' ? -200 : 200),
      behavior: 'smooth',
    });
  };

  // Chrome keeps a serial grant per origin, so every printer already paired from this
  // browser is listed the moment the dialog opens — that is the auto-detect. Re-pairing
  // is only needed for the first connection of a new device.
  const [paired, setPaired] = useState<SerialDeviceRef[]>([]);
  const [deviceError, setDeviceError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void listPairedDevices().then((found) => {
      if (alive) setPaired(found);
    });
    return () => {
      alive = false;
    };
  }, []);

  const isThisDevice = (d: SerialDeviceRef) => draft.device?.id === d.id;

  const connectDevice = async () => {
    setDeviceError(null);
    const res = await pairDevice();
    if (!res.ok) {
      setDeviceError(res.error);
      return;
    }
    setDraft((d) => ({ ...d, device: res.device }));
    setPaired(await listPairedDevices());
  };

  const testDevice = async () => {
    setDeviceError(null);
    setDeviceError(await testStation(draft));
  };

  // Re-reads the grants without closing the dialog — a printer plugged in after the
  // dialog was opened otherwise stays invisible until you reopen it.
  const refreshPaired = async () => {
    setDeviceError(null);
    setPaired(await listPairedDevices());
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[calc(100vh-2rem)] w-[880px] max-w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden border-0 p-0 sm:max-w-[880px]">
        <DialogHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-none bg-black px-4 py-[15px] text-left shadow-none [&]:border-0">
          <div className="flex flex-col gap-0.5">
            <DialogTitle className="text-[14px] font-bold text-white">
              {isNew ? 'Add printer' : 'Edit printer'}
            </DialogTitle>
            <DialogDescription className="text-xs text-gray-300">
              Name it, set its paper width and pick the menu categories it prints
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name">
              <input
                className={inputCls}
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="Kitchen"
              />
            </Field>
            <Field label="Paper width (mm)">
              <input
                className={inputCls}
                type="number"
                min={40}
                max={210}
                step={10}
                value={draft.widthMm}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  setDraft((d) => ({
                    ...d,
                    widthMm: Number.isFinite(raw) ? Math.min(210, Math.max(40, raw)) : 80,
                  }));
                }}
              />
            </Field>
          </div>

          <Field label="Printer device">
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeviceError(null);
                  setDraft((d) => ({ ...d, device: undefined }));
                }}
                aria-pressed={!draft.device}
                className={tileCls(!draft.device)}
              >
                Print via browser dialog
              </button>

              {paired.map((d) => {
                const on = isThisDevice(d);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setDeviceError(null);
                      setDraft((cur) => ({ ...cur, device: on ? undefined : d }));
                    }}
                    aria-pressed={on}
                    className={tileCls(on)}
                  >
                    {d.label}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => void connectDevice()}
                className={`${tileCls(false)} border-dashed`}
              >
                Connect printer
              </button>

              <button
                type="button"
                onClick={() => void refreshPaired()}
                className={tileCls(false)}
              >
                Rescan
              </button>

              <button
                type="button"
                onClick={() => void testDevice()}
                className={tileCls(false)}
              >
                Test print
              </button>
            </div>
            {deviceError && <p className="mt-1.5 text-center text-[11px] text-red-600">{deviceError}</p>}
          </Field>

          <Field label="Menu categories on this printer">
            <div className="flex items-center gap-2 py-4">
              <button
                type="button"
                onClick={() => scrollRail('left')}
                className="flex-shrink-0 w-8 h-8 rounded-lg bg-black hover:bg-gray-900 border border-black shadow-sm flex items-center justify-center transition-all hover:shadow-md active:scale-95"
              >
                <ChevronLeft className="w-4 h-4 text-white" />
              </button>

              <div
                ref={railRef}
                className="scrollbar-hide flex min-w-0 flex-1 gap-2 overflow-x-auto py-1"
              >
                {categories.map((cat) => {
                  const on = draft.categories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggle(cat)}
                      aria-pressed={on}
                      className={`${tileCls(on)} capitalize`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => scrollRail('right')}
                className="flex-shrink-0 w-8 h-8 rounded-lg bg-black hover:bg-gray-900 border border-black shadow-sm flex items-center justify-center transition-all hover:shadow-md active:scale-95"
              >
                <ChevronRight className="w-4 h-4 text-white" />
              </button>
            </div>
          </Field>
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(draft)}
            className="rounded-md bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-black"
          >
            {isNew ? 'Add printer' : 'Save'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Attach more than one kitchen printer and split the menu categories between them.
 * The till then prints one job per printer holding only that printer's category
 * tokens — see `routeTokensToPrinters` in lib/print-routing.ts. A printer with nothing
 * ticked is the catch-all and prints whatever no other printer claimed, so the default
 * single printer still prints the whole order exactly as it did before this section.
 */
function PrintersSection() {
  const [settings, setSettings] = useState<BusinessSettings>(() => getBusinessSettings());
  const set = (patch: Partial<BusinessSettings>) => setSettings(updateBusinessSettings(patch));
  const categories = getPosProductCategories();
  const printers = settings.printers ?? DEFAULT_PRINTERS;

  const write = (next: PrinterStation[]) => set({ printers: next });
  const patchOne = (id: string, patch: Partial<PrinterStation>) =>
    write(printers.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  // Re-read on every dialog open and close, so a printer paired here, on the
  // Integrations screen, or in another tab lands in the Port picker without a reload.
  const [devices, setDevices] = useState<SerialDeviceRef[]>([]);

  // The machine's real Windows queues. A browser cannot see these — only the Electron
  // shell can — so this is empty there and the picker is exactly what it always was.
  const [queues, setQueues] = useState<DesktopPrinter[]>([]);

  const BROWSER_PORT = '__browser__';
  const PAIR_PORT = '__pair__';
  const QUEUE_PREFIX = 'queue:';

  const portOptions = [
    { value: BROWSER_PORT, label: 'Browser dialog', meta: 'Prints through the browser' },
    ...queues.map((q) => ({
      value: `${QUEUE_PREFIX}${q.name}`,
      label: q.displayName,
      meta: q.isDefault ? 'Windows queue · system default' : 'Windows queue',
    })),
    ...devices.map((d) => ({
      value: d.id,
      label: d.label,
      meta:
        d.transport === 'usb'
          ? 'USB serial'
          : d.transport === 'bluetooth'
            ? 'Bluetooth'
            : 'Serial / COM',
    })),
    { value: PAIR_PORT, label: 'Pair a new printer…', meta: 'Opens the browser chooser' },
  ];

  const choosePort = async (stationId: string, value: string) => {
    if (value === PAIR_PORT) {
      const res = await pairDevice();
      if (!res.ok) return;
      setDevices(await listPairedDevices());
      write(printers.map((p) => (p.id === stationId ? { ...p, device: res.device, printerName: undefined } : p)));
      return;
    }
    if (value.startsWith(QUEUE_PREFIX)) {
      patchOne(stationId, { printerName: value.slice(QUEUE_PREFIX.length), device: undefined });
      return;
    }
    const toBrowser = value === BROWSER_PORT;
    patchOne(stationId, {
      device: toBrowser ? undefined : devices.find((d) => d.id === value),
      printerName: undefined,
    });
  };

  // The form lives in a pop-up: Add opens it blank, and a card reopens it for that
  // printer so its categories stay changeable after it was created.
  const [dialog, setDialog] = useState<{ printer: PrinterStation; isNew: boolean } | null>(null);

  useEffect(() => {
    void listPairedDevices().then(setDevices);
    void listDesktopPrinters().then(setQueues);
  }, [dialog]);

  const savePrinter = (next: PrinterStation) => {
    if (dialog?.isNew) write([...printers, next]);
    else patchOne(next.id, next);
    setDialog(null);
  };

  // A test that produced nothing has to say why, or the owner assumes the printer is dead.
  const [testError, setTestError] = useState<{ id: string; message: string } | null>(null);
  const runTest = async (p: PrinterStation) => {
    setTestError(null);
    const message = await testStation(p);
    if (message) setTestError({ id: p.id, message });
  };

  return (
    <div className="flex flex-col gap-4">
      <GroupHeader
        title="Kitchen printers"
        blurb="Attach more than one and split the menu categories between them"
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab: 'integrations' } }))
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              <Plug className="h-4 w-4" />
              Hardware in Integrations
            </button>
            <button
              type="button"
              onClick={() => setDialog({ printer: blankPrinter(printers.length + 1), isNew: true })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
            >
              <Plus className="h-4 w-4" />
              Add printer
            </button>
          </div>
        }
      />

      <div className="grid gap-4">
        {printers.map((p) => (
          <div key={p.id} className={`flex min-h-0 flex-col ${panelCls}`}>
            <div className="grid gap-3 px-4 pb-4 pt-3">
              <div className="grid grid-cols-3 gap-3">
                <Field label="Name">
                  <input
                    className={inputCls}
                    value={p.name}
                    onChange={(e) => patchOne(p.id, { name: e.target.value })}
                    placeholder="Kitchen"
                  />
                </Field>
                <Field label="Paper width (mm)">
                  <input
                    className={inputCls}
                    type="number"
                    min={40}
                    max={210}
                    step={10}
                    value={p.widthMm}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      patchOne(p.id, {
                        widthMm: Number.isFinite(raw) ? Math.min(210, Math.max(40, raw)) : 80,
                      });
                    }}
                  />
                </Field>
                <Field label="Port">
                  <FloatingSelect
                    value={p.printerName ? `${QUEUE_PREFIX}${p.printerName}` : p.device?.id ?? BROWSER_PORT}
                    placeholder="Browser dialog"
                    ariaLabel={`Port for ${p.name}`}
                    autoPanelWidth
                    options={portOptions}
                    onChange={(v) => void choosePort(p.id, v)}
                  />
                </Field>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void runTest(p)}
                  className="rounded-md border border-gray-200 px-3 py-1.5 text-[12px] font-semibold text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                >
                  Test print
                </button>
                <button
                  type="button"
                  onClick={() => setDialog({ printer: p, isNew: false })}
                  className="rounded-md border border-gray-200 px-3 py-1.5 text-[12px] font-semibold text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                >
                  Menu categories
                </button>
                {printers.length > 1 && (
                  <button
                    type="button"
                    onClick={() => write(printers.filter((x) => x.id !== p.id))}
                    className="rounded-md border border-gray-200 px-3 py-1.5 text-[12px] font-semibold text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                  >
                    Remove printer
                  </button>
                )}
              </div>
              {testError?.id === p.id && (
                <p className="text-center text-[11px] text-red-600">{testError.message}</p>
              )}
            </div>
          </div>
        ))}
      </div>

      {dialog && (
        <PrinterDialog
          printer={dialog.printer}
          isNew={dialog.isNew}
          categories={categories}
          onClose={() => setDialog(null)}
          onSave={savePrinter}
        />
      )}
    </div>
  );
}

/**
 * Kitchen stations — the registry the Kitchen Display splits its board by. A station
 * owns product categories, and both the board's panes and the pin that says "this
 * screen is the grill" resolve against that list, so this is where a dish becomes
 * somebody's job.
 *
 * Same blob as the board's own drawer, written through `updateKdsSettings` so neither
 * end can clobber the other, and both re-read when it changes.
 */
function KdsStationsSection() {
  const [stations, setStations] = useState<KdsMenu[]>(() => getKdsSettings().menus);
  const [dialog, setDialog] = useState<{ station: KdsMenu; isNew: boolean } | null>(null);
  const categories = getPosProductCategories();

  useEffect(() => {
    const sync = () => setStations(getKdsSettings().menus);
    window.addEventListener('storage', sync);
    window.addEventListener(KDS_SETTINGS_EVENT, sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(KDS_SETTINGS_EVENT, sync);
    };
  }, []);

  const write = (next: KdsMenu[]) => setStations(updateKdsSettings({ menus: next }).menus);

  const saveStation = (menu: KdsMenu) => {
    const exists = stations.some((m) => m.id === menu.id);
    write(exists ? stations.map((m) => (m.id === menu.id ? menu : m)) : [...stations, menu]);
    setDialog(null);
  };

  return (
    <div className="flex flex-col gap-4">
      <GroupHeader
        title="Kitchen stations"
        blurb="Split the kitchen across several displays — each station cooks the categories you give it"
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab: 'integrations' } }))
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              <Plug className="h-4 w-4" />
              Hardware in Integrations
            </button>
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab: 'kds-settings' } }))
              }
              className="inline-flex items-center rounded-lg border border-white/30 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              Kitchen Display
            </button>
            <button
              type="button"
              onClick={() =>
                setDialog({
                  station: {
                    id: `m${Date.now().toString(36)}`,
                    name: `Station ${stations.length + 1}`,
                    categories: [],
                    tables: [],
                    areas: [],
                  },
                  isNew: true,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
            >
              <Plus className="h-4 w-4" />
              Add station
            </button>
          </div>
        }
      />

      {stations.length === 0 ? (
        <div className={`flex flex-col gap-1 px-4 py-5 ${panelCls}`}>
          <p className="text-[13px] font-semibold text-gray-900">One board cooks everything</p>
          <p className="text-[12px] text-gray-500">
            Add a station to split the kitchen, then set the Kitchen Display to Partial Menu and pin each
            screen to its station.
          </p>
        </div>
      ) : (
        <div className="grid gap-4">
          {stations.map((s) => (
            <div key={s.id} className={`flex min-h-0 flex-col ${panelCls}`}>
              <div className="grid gap-3 px-4 pb-4 pt-3">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Name">
                    <input
                      className={inputCls}
                      value={s.name}
                      onChange={(e) =>
                        write(stations.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x)))
                      }
                      placeholder="Grill"
                    />
                  </Field>
                  <Field label="Menu categories">
                    <input
                      className={`${inputCls} cursor-default`}
                      readOnly
                      tabIndex={-1}
                      value={
                        s.categories.length === 0
                          ? 'Everything no other station claims'
                          : s.categories.join(', ')
                      }
                    />
                  </Field>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDialog({ station: s, isNew: false })}
                    className="inline-flex flex-1 items-center justify-center rounded-md border border-gray-200 px-3 py-1.5 text-[12px] font-semibold text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                  >
                    Categories
                  </button>
                  <button
                    type="button"
                    onClick={() => write(stations.filter((x) => x.id !== s.id))}
                    className="inline-flex flex-1 items-center justify-center rounded-md border border-gray-200 px-3 py-1.5 text-[12px] font-semibold text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                  >
                    Remove station
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {dialog && (
        <StationDialog
          station={dialog.station}
          categories={categories}
          onClose={() => setDialog(null)}
          onSave={saveStation}
        />
      )}
    </div>
  );
}

/** The station form — a name and the categories it cooks, in the printer form's frame. */
function StationDialog({
  station,
  categories,
  onClose,
  onSave,
}: {
  station: KdsMenu;
  categories: string[];
  onClose: () => void;
  onSave: (next: KdsMenu) => void;
}) {
  const [draft, setDraft] = useState<KdsMenu>(station);
  const toggle = (cat: string) =>
    setDraft((d) => ({
      ...d,
      categories: d.categories.includes(cat)
        ? d.categories.filter((c) => c !== cat)
        : [...d.categories, cat],
    }));

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[calc(100vh-2rem)] w-[880px] max-w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden border-0 p-0 sm:max-w-[880px]">
        <DialogHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-none bg-black px-4 py-[15px] text-left shadow-none [&]:border-0">
          <div className="flex flex-col gap-0.5">
            <DialogTitle className="text-[14px] font-bold text-white">Kitchen station</DialogTitle>
            <DialogDescription className="text-xs text-gray-300">
              Name it and pick the categories this station cooks
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          <Field label="Name">
            <input
              className={inputCls}
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              placeholder="Grill"
            />
          </Field>

          <Field label="Menu categories on this station">
            <div className="flex flex-wrap gap-2 py-1">
              {categories.map((cat) => {
                const on = draft.categories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggle(cat)}
                    aria-pressed={on}
                    className={`${tileCls(on)} capitalize`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </Field>
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(draft)}
            className="rounded-md bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-black"
          >
            Save station
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function SettingsScreen() {
  return <GeneralSection />;
}

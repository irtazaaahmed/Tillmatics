'use client';

/**
 * Admin → Integrations
 *
 * Self-contained integrations screen:
 *   • a search box over the Hardware cards — Hardware is the only category shown,
 *     see the note on `visible` (the KPI strip above it was removed 2026-11-01)
 *   • Integration cards with Connect / Disconnect + a Configure dialog
 *   • Connection state + settings persisted to localStorage
 *
 * UI-level only: no store or backend wiring — a saved form files settings for an
 * integration that does not exist yet, and the cards say so instead of claiming a
 * connection. The two real hardware cards read the app's own stores.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bike, Calculator, CheckCircle2, CreditCard, FileSpreadsheet, Fingerprint, Globe, KeyRound,
  Landmark, Mail, MessageSquare, MonitorSmartphone, Plug, Printer, QrCode, ScanBarcode, Search,
  Store, Truck, Wallet, Webhook, X, XCircle,
} from 'lucide-react';
import { PrinterDialog, blankPrinter } from '@/components/admin/settings-screen';
import { DEFAULT_PRINTERS, type PrinterStation } from '@/lib/print-routing';
import { KDS_SETTINGS_KEY, parseKdsSettings, type KdsMenu } from '@/lib/kds-settings';
import { openSettingsSection, type SettingsSection } from '@/lib/admin-navigation';
import { getBusinessSettings, updateBusinessSettings } from '@/lib/pos-store';
import { getPosProductCategories } from '@/lib/pos-products';

type CategoryId = 'payments' | 'delivery' | 'messaging' | 'accounting' | 'hardware' | 'data';

interface FieldDef {
  key: string;
  label: string;
  type: 'text' | 'password' | 'toggle';
  placeholder?: string;
}

export interface IntegrationDef {
  id: string;
  name: string;
  category: CategoryId;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  fields: FieldDef[];
  /**
   * Where this hardware is actually configured, when that is somewhere other than
   * this card. Only real destinations — a card with no settings anywhere has no
   * link, rather than one that lands on a screen that cannot change it. `section`
   * scrolls the Settings page straight to the right band instead of its top.
   */
  linkTo?: { tab: string; label: string; section?: SettingsSection };
}

interface ConnState {
  connected: boolean;
  config: Record<string, string | boolean>;
}

const STORAGE_KEY = 'admin-integrations-v1';

/**
 * The cards that change how the app behaves. Everything else stores what you type and
 * waits for a real integration — the page says so out loud rather than letting six
 * identically-styled cards imply six working devices.
 *   escpos  → routes tokens per station and pays a bound serial device
 *   kds     → the station list the Kitchen Display splits its board by
 */
export const HARDWARE_LIVE = new Set(['escpos', 'kds']);

const CATEGORY_LABELS: Record<CategoryId, string> = {
  payments: 'Payments',
  delivery: 'Delivery',
  messaging: 'Messaging',
  accounting: 'Accounting',
  hardware: 'Hardware',
  data: 'Data & API',
};

export const INTEGRATIONS: IntegrationDef[] = [
  // ── Payments ──────────────────────────────────────────────────────────────
  { id: 'stripe', name: 'Stripe', category: 'payments', icon: CreditCard, description: 'Accept card payments and online orders through Stripe Checkout.', fields: [
    { key: 'publishableKey', label: 'Publishable key', type: 'text', placeholder: 'pk_live_…' },
    { key: 'secretKey', label: 'Secret key', type: 'password', placeholder: 'sk_live_…' },
    { key: 'sandbox', label: 'Sandbox mode', type: 'toggle' },
  ] },
  { id: 'razorpay', name: 'Razorpay', category: 'payments', icon: Wallet, description: 'UPI, cards and net-banking payments for online orders.', fields: [
    { key: 'keyId', label: 'Key ID', type: 'text', placeholder: 'rzp_live_…' },
    { key: 'keySecret', label: 'Key secret', type: 'password' },
    { key: 'sandbox', label: 'Test mode', type: 'toggle' },
  ] },
  { id: 'cashfree', name: 'Cashfree', category: 'payments', icon: Landmark, description: 'Payment gateway with instant settlements for delivery orders.', fields: [
    { key: 'appId', label: 'App ID', type: 'text' },
    { key: 'secretKey', label: 'Secret key', type: 'password' },
    { key: 'sandbox', label: 'Sandbox mode', type: 'toggle' },
  ] },
  { id: 'paypal', name: 'PayPal', category: 'payments', icon: Globe, description: 'Let international customers pay with PayPal.', fields: [
    { key: 'clientId', label: 'Client ID', type: 'text' },
    { key: 'clientSecret', label: 'Client secret', type: 'password' },
    { key: 'sandbox', label: 'Sandbox mode', type: 'toggle' },
  ] },
  // ── Delivery ──────────────────────────────────────────────────────────────
  { id: 'foodpanda', name: 'Foodpanda', category: 'delivery', icon: Bike, description: 'Pull Foodpanda orders straight into the Live Orders board.', fields: [
    { key: 'vendorId', label: 'Vendor ID', type: 'text' },
    { key: 'apiToken', label: 'API token', type: 'password' },
  ] },
  { id: 'careem', name: 'Careem', category: 'delivery', icon: Truck, description: 'Sync Careem Now orders and menu availability.', fields: [
    { key: 'storeId', label: 'Store ID', type: 'text' },
    { key: 'apiToken', label: 'API token', type: 'password' },
  ] },
  { id: 'riders-api', name: 'In-house Riders API', category: 'delivery', icon: Store, description: 'Connect your own rider fleet dispatch endpoint.', fields: [
    { key: 'endpoint', label: 'Endpoint URL', type: 'text', placeholder: 'https://…' },
    { key: 'apiToken', label: 'API token', type: 'password' },
  ] },
  // ── Messaging ─────────────────────────────────────────────────────────────
  { id: 'whatsapp', name: 'WhatsApp Business', category: 'messaging', icon: MessageSquare, description: 'Send order confirmations and delivery updates on WhatsApp.', fields: [
    { key: 'phoneId', label: 'Phone number ID', type: 'text' },
    { key: 'accessToken', label: 'Access token', type: 'password' },
  ] },
  { id: 'twilio', name: 'Twilio SMS', category: 'messaging', icon: MessageSquare, description: 'SMS order alerts and OTP verification.', fields: [
    { key: 'accountSid', label: 'Account SID', type: 'text' },
    { key: 'authToken', label: 'Auth token', type: 'password' },
    { key: 'fromNumber', label: 'From number', type: 'text', placeholder: '+92…' },
  ] },
  { id: 'smtp', name: 'SMTP Email', category: 'messaging', icon: Mail, description: 'Email receipts, reports and password resets.', fields: [
    { key: 'host', label: 'SMTP host', type: 'text', placeholder: 'smtp.example.com' },
    { key: 'port', label: 'Port', type: 'text', placeholder: '587' },
    { key: 'username', label: 'Username', type: 'text' },
    { key: 'password', label: 'Password', type: 'password' },
  ] },
  // ── Accounting ────────────────────────────────────────────────────────────
  { id: 'quickbooks', name: 'QuickBooks', category: 'accounting', icon: Calculator, description: 'Push daily sales and expenses into QuickBooks.', fields: [
    { key: 'companyId', label: 'Company ID', type: 'text' },
    { key: 'clientId', label: 'Client ID', type: 'text' },
    { key: 'clientSecret', label: 'Client secret', type: 'password' },
  ] },
  { id: 'xero', name: 'Xero', category: 'accounting', icon: Calculator, description: 'Sync invoices and payments with Xero.', fields: [
    { key: 'tenantId', label: 'Tenant ID', type: 'text' },
    { key: 'clientId', label: 'Client ID', type: 'text' },
    { key: 'clientSecret', label: 'Client secret', type: 'password' },
  ] },
  { id: 'sheets', name: 'Google Sheets', category: 'accounting', icon: FileSpreadsheet, description: 'Export sales and stock reports to a Google Sheet.', fields: [
    { key: 'spreadsheetId', label: 'Spreadsheet ID', type: 'text' },
    { key: 'serviceAccount', label: 'Service account JSON', type: 'password' },
  ] },
  // ── Hardware ──────────────────────────────────────────────────────────────
  // No longer a mock: the stations live in `BusinessSettings.printers` and this card
  // renders them, so it carries no fields of its own. Nothing here ever opened a TCP
  // socket to 192.168.x:9100 — an unbound station prints through the browser dialog
  // and a bound one is paid over its Web Serial port.
  { id: 'escpos', name: 'Receipt Printer (ESC/POS)', category: 'hardware', icon: Printer, description: 'Thermal receipt and kitchen token printers.', fields: [], linkTo: { tab: 'settings', label: 'Manage in Settings', section: 'printers' } },
  // The kitchen stations are real too — `KdsSettings.menus`, the same list the Kitchen
  // Display's own scoping rules read. No fields of its own for the same reason escpos
  // has none: a second copy of the list would be a second truth.
  { id: 'kds', name: 'Kitchen Display Station', category: 'hardware', icon: MonitorSmartphone, description: 'Each screen is one kitchen station; partial menus split the board.', fields: [], linkTo: { tab: 'settings', label: 'Kitchen stations', section: 'kds-stations' } },
  // A config record, not a live device: biometric terminals are reached through the
  // vendor's own SDK or middleware, which a browser cannot speak to. These fields are
  // what the owner typed, and the link goes to the tab the stamps would land in.
  { id: 'attendance', name: 'Attendance Machine', category: 'hardware', icon: Fingerprint, description: 'Biometric or card terminal. Recorded here until middleware delivers its stamps.', fields: [
    { key: 'device', label: 'Machine name', type: 'text', placeholder: 'Front entrance' },
    { key: 'model', label: 'Make and model', type: 'text', placeholder: 'e.g. ZKTeco X9' },
    { key: 'port', label: 'COM port / IP', type: 'text', placeholder: 'COM3 or 192.168.1.60' },
  ], linkTo: { tab: 'attendance', label: 'Manage in Attendance' } },
  { id: 'cashdrawer', name: 'Cash Drawer', category: 'hardware', icon: Wallet, description: 'Auto-open the drawer on cash payments.', fields: [
    { key: 'trigger', label: 'Open trigger', type: 'text', placeholder: 'On cash payment' },
  ] },
  { id: 'barcode', name: 'Barcode Scanner', category: 'hardware', icon: ScanBarcode, description: 'Scan item barcodes into stock counts and POS.', fields: [
    { key: 'device', label: 'Device name', type: 'text' },
  ], linkTo: { tab: 'stock-levels', label: 'Manage in Stock Levels' } },
  { id: 'qr', name: 'QR Table Menu', category: 'hardware', icon: QrCode, description: 'Generate QR table menus linked to the online catalog.', fields: [
    { key: 'baseUrl', label: 'Menu URL', type: 'text', placeholder: 'https://…' },
  ], linkTo: { tab: 'tables', label: 'Manage in Tables' } },
  // ── Data & API ────────────────────────────────────────────────────────────
  { id: 'webhooks', name: 'Webhooks', category: 'data', icon: Webhook, description: 'Fire order and stock events to your own endpoints.', fields: [
    { key: 'endpoint', label: 'Endpoint URL', type: 'text', placeholder: 'https://…' },
    { key: 'secret', label: 'Signing secret', type: 'password' },
    { key: 'events', label: 'Events', type: 'text', placeholder: 'order.paid, stock.low' },
  ] },
  { id: 'rest-api', name: 'REST API Keys', category: 'data', icon: KeyRound, description: 'Programmatic access to orders, menu and stock.', fields: [
    { key: 'apiKey', label: 'API key', type: 'password' },
    { key: 'origins', label: 'Allowed origins', type: 'text', placeholder: 'https://…' },
  ] },
];

export default function Integrations() {
  const [query, setQuery] = useState('');
  const [connections, setConnections] = useState<Record<string, ConnState>>({});
  const [loaded, setLoaded] = useState(false);
  const [configFor, setConfigFor] = useState<IntegrationDef | null>(null);
  const [draft, setDraft] = useState<Record<string, string | boolean>>({});
  const [toasts, setToasts] = useState<{ id: number; message: string; tone: 'success' | 'error' }[]>([]);

  // The printer master belongs to Settings — `BusinessSettings.printers`. This card
  // reads the same store and writes back through it, so the two screens can never
  // disagree about how many kitchens there are or which port each one owns.
  const [stations, setStations] = useState<PrinterStation[]>(DEFAULT_PRINTERS);
  const [printerDialog, setPrinterDialog] = useState<{ printer: PrinterStation; isNew: boolean } | null>(null);

  // The Kitchen Display's own blob. It is localStorage, so it is per browser: each KDS
  // machine configures itself, and this card reads whichever machine it is open on.
  const [kdsMenus, setKdsMenus] = useState<KdsMenu[]>([]);
  const [kdsMenuType, setKdsMenuType] = useState<'full' | 'partial'>('full');

  const savePrinter = (next: PrinterStation) => {
    const exists = stations.some((p) => p.id === next.id);
    const list = exists ? stations.map((p) => (p.id === next.id ? next : p)) : [...stations, next];
    updateBusinessSettings({ printers: list });
    setStations(list);
    setPrinterDialog(null);
  };

  // "Connected" means a device is actually bound. A printer station only counts while
  // it points at a serial device or a Windows queue; the KDS is a screen of this app,
  // not a link, and the rest of the hardware cards store text that nothing reads yet —
  // saving a form was never a connection.
  const boundPrinters = stations.filter((p) => p.device || p.printerName).length;
  const isCardConnected = (d: IntegrationDef) => d.id === 'escpos' && boundPrinters > 0;

  // A band target scrolls the Settings page straight to that band; anything else is a
  // plain tab switch through the shell's own event.
  const gotoLink = (l: NonNullable<IntegrationDef['linkTo']>) => {
    if (l.section) openSettingsSection(l.section);
    else window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab: l.tab } }));
  };

  const pushToast = useCallback((message: string, tone: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  // Load persisted connections once on the client (decrypting any Electron safeStorage fields).
  useEffect(() => {
    let active = true;
    const finish = async () => {
      try {
        const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, ConnState>;
          const decrypt = window.posDesktop?.vaultDecrypt;
          if (decrypt && parsed && typeof parsed === 'object') {
            const secretKeysByDef = new Map(
              INTEGRATIONS.map((d) => [d.id, new Set(d.fields.filter((f) => f.type === 'password').map((f) => f.key))]),
            );
            for (const [id, state] of Object.entries(parsed)) {
              const secretKeys = secretKeysByDef.get(id);
              if (!secretKeys || !state?.config) continue;
              for (const k of secretKeys) {
                const v = state.config[k];
                if (typeof v === 'string' && v.startsWith('enc:')) {
                  state.config[k] = await decrypt(v);
                }
              }
            }
          }
          if (active) setConnections(parsed);
        }
      } catch {
        /* corrupted storage — start fresh */
      }
      if (!active) return;
      setStations(getBusinessSettings().printers ?? DEFAULT_PRINTERS);
      const kds = parseKdsSettings(window.localStorage.getItem(KDS_SETTINGS_KEY));
      setKdsMenus(kds.menus);
      setKdsMenuType(kds.menuType);
      setLoaded(true);
    };
    void finish();
    return () => {
      active = false;
    };
  }, []);

  // Persist on change (after hydration), encrypting secret fields via Electron safeStorage when available.
  useEffect(() => {
    if (!loaded) return;
    let cancelled = false;
    const persistConnections = async () => {
      try {
        const encrypt = window.posDesktop?.vaultEncrypt;
        let payload = connections;
        if (encrypt) {
          const secretKeysByDef = new Map(
            INTEGRATIONS.map((d) => [d.id, new Set(d.fields.filter((f) => f.type === 'password').map((f) => f.key))]),
          );
          const cloned: Record<string, ConnState> = {};
          for (const [id, state] of Object.entries(connections)) {
            const secretKeys = secretKeysByDef.get(id);
            const nextConfig: Record<string, string | boolean> = { ...(state?.config ?? {}) };
            if (secretKeys) {
              for (const k of secretKeys) {
                const v = nextConfig[k];
                if (typeof v === 'string' && v.trim() !== '' && !v.startsWith('enc:')) {
                  nextConfig[k] = await encrypt(v);
                }
              }
            }
            cloned[id] = { connected: !!state?.connected, config: nextConfig };
          }
          payload = cloned;
        }
        if (!cancelled) {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        }
      } catch {
        /* storage full / unavailable */
      }
    };
    void persistConnections();
    return () => {
      cancelled = true;
    };
  }, [connections, loaded]);

  // One fixed category: the sub-tab strip was removed at the owner's request
  // (2026-10-31), so Hardware is the only section this page shows. INTEGRATIONS still
  // holds the other five categories — re-adding a tab strip is what re-exposes them.
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return INTEGRATIONS.filter(
      (d) => d.category === 'hardware' && (!q || `${d.name} ${d.description}`.toLowerCase().includes(q)),
    );
  }, [query]);

  const openConfig = (def: IntegrationDef) => {
    const existing = connections[def.id]?.config ?? {};
    const next: Record<string, string | boolean> = {};
    def.fields.forEach((f) => {
      next[f.key] = existing[f.key] ?? (f.type === 'toggle' ? false : '');
    });
    setDraft(next);
    setConfigFor(def);
  };

  const saveConfig = () => {
    if (!configFor) return;
    // Settings are stored; no device was opened. Marking the card `connected` here was
    // the fiction, so the flag stays false until real wiring reports it.
    setConnections((prev) => ({ ...prev, [configFor.id]: { connected: false, config: { ...draft } } }));
    pushToast(`${configFor.name} settings saved`);
    setConfigFor(null);
  };

  const activeDef = configFor ? INTEGRATIONS.find((d) => d.id === configFor.id) ?? null : null;
  const shown = visible.length;

  return (
    <div className="flex flex-col gap-5" style={{ fontFamily: 'Poppins, sans-serif' }}>
      {/* Filter bar — same container as the Credit Ledger's; it carries only the
          search, since the page shows one fixed category. */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search integrations by name or description..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
      </div>

      <p className="text-[12px] leading-relaxed text-gray-500">
        {HARDWARE_LIVE.size} of {INTEGRATIONS.filter((d) => d.category === 'hardware').length}{' '}
        hardware entries drive the app today — the printer routes and pays tickets, and kitchen
        stations split the display. The rest record what you configure here until a real
        integration is built.
      </p>

      {/* Cards */}
      {shown === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-gray-200 bg-white py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-gray-100">
            <Plug className="h-6 w-6 text-gray-500" />
          </div>
          <h3 className="mt-3 text-sm font-bold">No integrations match</h3>
          <p className="mt-1 text-[13px] text-gray-500">Try a different category or clear the search.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((d) => {
            const isConnected = isCardConnected(d);
            const isPrinterCard = d.id === 'escpos';
            const isKdsCard = d.id === 'kds';
            // Neither is a switch you connect — both are driven by stores this app
            // already writes, so they get their own panels instead of the settings form.
            const isRealHardware = isPrinterCard || isKdsCard;
            const linkTo = d.linkTo;
            const Icon = d.icon;
            return (
              <div
                key={d.id}
                className={`flex flex-col justify-between rounded-2xl border bg-white p-4 shadow-sm transition-all duration-150 hover:shadow-md ${
                  isConnected ? 'border-gray-900' : 'border-gray-200'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${isConnected ? 'bg-gray-900' : 'bg-gray-100'}`}>
                    <Icon className={`h-5 w-5 ${isConnected ? 'text-white' : 'text-gray-600'}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="truncate text-[14px] font-bold text-gray-900">{d.name}</h3>
                      {isKdsCard ? (
                        // The Kitchen Display ships with the app — calling it connected or
                        // not connected both imply a link that does not exist.
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-bold text-gray-600">
                          <MonitorSmartphone className="h-3 w-3" /> Built in
                        </span>
                      ) : isConnected ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gray-900 px-2 py-0.5 text-[10px] font-bold text-white">
                          <CheckCircle2 className="h-3 w-3" /> Connected
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-bold text-gray-500">
                          <XCircle className="h-3 w-3" /> Not connected
                        </span>
                      )}
                    </div>
                    {isPrinterCard ? (
                      <p className="mt-1 text-[12px] leading-relaxed text-gray-500">
                        {stations.length} printer station{stations.length === 1 ? '' : 's'} ·{' '}
                        {boundPrinters} bound to a device
                      </p>
                    ) : isKdsCard ? (
                      <p className="mt-1 text-[12px] leading-relaxed text-gray-500">
                        {kdsMenuType === 'partial'
                          ? kdsMenus.length === 0
                            ? 'No display screen yet — add a station in Settings'
                            : `${kdsMenus.length} display screen${
                                kdsMenus.length === 1 ? '' : 's'
                              }: ${kdsMenus.map((m) => m.name).join(', ')}`
                          : '1 display screen — one board, every station cooks everything'}
                      </p>
                    ) : (
                      <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-gray-500">{d.description}</p>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center gap-2">
                  {isRealHardware ? (
                    <>
                      {isPrinterCard && (
                        <button
                          type="button"
                          onClick={() => setPrinterDialog({ printer: blankPrinter(stations.length + 1), isNew: true })}
                          className="inline-flex flex-1 items-center justify-center rounded-lg bg-gray-900 px-3 py-2 text-[12px] font-semibold text-white transition-colors hover:bg-gray-800"
                        >
                          Add printer
                        </button>
                      )}
                      {linkTo && (
                        <button
                          type="button"
                          onClick={() =>
                            gotoLink(linkTo)
                          }
                          className="inline-flex flex-1 items-center justify-center rounded-lg border border-gray-200 px-3 py-2 text-[12px] font-semibold text-gray-700 transition-colors hover:bg-gray-50"
                        >
                          {linkTo.label}
                        </button>
                      )}
                    </>
                  ) : (
                    // Not "Connect": nothing in the app opens these links — the form only
                    // files the settings for the integration that will one day read them.
                    <button
                      type="button"
                      onClick={() => openConfig(d)}
                      className="inline-flex flex-1 items-center justify-center rounded-lg bg-gray-900 px-3 py-2 text-[12px] font-semibold text-white transition-colors hover:bg-gray-800"
                    >
                      Configure
                    </button>
                  )}
                  {!isRealHardware && linkTo && (
                    <button
                      type="button"
                      onClick={() =>
                        gotoLink(linkTo)
                      }
                      className="inline-flex flex-1 items-center justify-center rounded-lg border border-gray-200 px-3 py-2 text-[12px] font-semibold text-gray-700 transition-colors hover:bg-gray-50"
                    >
                      {linkTo.label}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Configure modal */}
      {activeDef && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setConfigFor(null)} />
          <div className="relative flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-gray-100 px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gray-900">
                  <activeDef.icon className="h-4 w-4 text-white" />
                </div>
                <div>
                  <h3 className="text-[14px] font-bold text-gray-900">{activeDef.name}</h3>
                  <p className="text-[11px] text-gray-500">{CATEGORY_LABELS[activeDef.category]}</p>
                </div>
              </div>
              <button
                onClick={() => setConfigFor(null)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <p className="mb-4 text-[12px] leading-relaxed text-gray-500">{activeDef.description}</p>
              <div className="flex flex-col gap-3">
                {activeDef.fields.map((f) => (
                  <div key={f.key}>
                    <span className="mb-1 block text-[11px] font-semibold uppercase tracking-widest text-gray-500">
                      {f.label}
                    </span>
                    {f.type === 'toggle' ? (
                      <button
                        type="button"
                        onClick={() => setDraft((p) => ({ ...p, [f.key]: !p[f.key] }))}
                        aria-pressed={!!draft[f.key]}
                        className={`flex h-7 w-12 items-center rounded-full p-1 transition-colors ${draft[f.key] ? 'bg-gray-900' : 'bg-gray-200'}`}
                      >
                        <span className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${draft[f.key] ? 'translate-x-5' : ''}`} />
                      </button>
                    ) : (
                      <input
                        type={f.type === 'password' ? 'password' : 'text'}
                        value={typeof draft[f.key] === 'string' ? (draft[f.key] as string) : ''}
                        onChange={(e) => setDraft((p) => ({ ...p, [f.key]: e.target.value }))}
                        placeholder={f.placeholder}
                        className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 outline-none transition-all placeholder:text-gray-400 focus:border-gray-900"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-4">
              <button
                type="button"
                onClick={() => setConfigFor(null)}
                className="rounded-lg border border-gray-200 px-4 py-2 text-[13px] font-semibold text-gray-700 transition-colors hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveConfig}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gray-900 px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-gray-800"
              >
                <CheckCircle2 className="h-4 w-4" />
                Save settings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* The station form is Settings' own dialog — one form, one store, two doors. */}
      {printerDialog && (
        <PrinterDialog
          printer={printerDialog.printer}
          isNew={printerDialog.isNew}
          categories={getPosProductCategories()}
          onClose={() => setPrinterDialog(null)}
          onSave={savePrinter}
        />
      )}

      {/* Toasts */}
      <div className="pointer-events-none fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold shadow-lg ${
              t.tone === 'error' ? 'bg-red-600 text-white' : 'bg-gray-900 text-white'
            }`}
          >
            {t.tone === 'error' ? <XCircle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
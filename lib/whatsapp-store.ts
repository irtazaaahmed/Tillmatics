/**
 * WhatsApp ordering — Level 1, click-to-chat handoff.
 *
 * No Meta business account, no bot, no webhook: the till composes the order as
 * a text message and opens a `wa.me` deep link so the cashier's own WhatsApp
 * (app or Web) sends it to the venue's order number. Nothing is transmitted by
 * this app, no replies are received, and no inbox is tracked here — the
 * conversation lives entirely in WhatsApp. The UI must keep saying exactly that.
 *
 * House store shape (see lib/tax-authority-store.ts): versioned envelope via
 * staff-storage, module-level state, cross-tab `storage` sync,
 * useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';

const KEY = 'rms:whatsapp-orders';

export type WhatsAppProvider = 'desktop-qr' | 'webhook' | 'cloud-api';

export interface PosDesktopWhatsAppBridge {
  waStatus?: () => Promise<{ ok: boolean; linked: boolean; active: boolean }>;
  waConnect?: () => Promise<{ ok: boolean; error?: string }>;
  waDisconnect?: () => Promise<{ ok: boolean; error?: string }>;
  waSendImage?: (req: {
    phone: string;
    imageBase64: string;
    caption?: string;
    filename?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function getDesktopWhatsAppBridge(): PosDesktopWhatsAppBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as unknown as { posDesktop?: PosDesktopWhatsAppBridge }).posDesktop;
  return b && typeof b.waSendImage === 'function' ? b : null;
}

export interface WhatsAppSettings {
  /** International-format digits only (wa.me refuses '+' and leading zeros). */
  phone: string;
  /** First line of the message / receipt header title. */
  greeting: string;
  /** Last line of the message / receipt footer note. */
  closing: string;
  /** When true, settling an order with a saved customer phone silently sends the receipt PNG in the background (never opens a new tab). */
  autoSendReceipt: boolean;
  /** Country calling code (digits only, e.g. "92") used to convert local 03xx customer numbers into E.164. */
  defaultCountryCode: string;
  /** Background delivery provider: Built-In Desktop QR (no Meta API), Custom Webhook, or Meta Cloud API. */
  provider: WhatsAppProvider;
  /** Meta WhatsApp Cloud API Phone Number ID. */
  phoneNumberId: string;
  /** Meta Access Token (or optional Bearer token for Custom Webhook). */
  accessToken: string;
  /** Custom Webhook / local WhatsApp bridge endpoint URL. */
  webhookUrl: string;
  /** Count of receipt images silently delivered in background. */
  sentCount: number;
  /** ISO timestamp of last successful delivery. */
  lastSentAt: string | null;
  /** Last delivery error, if any. */
  lastError: string | null;
}

const DEFAULTS: WhatsAppSettings = {
  phone: '',
  greeting: '',
  closing: '',
  autoSendReceipt: true,
  defaultCountryCode: '92',
  provider: 'desktop-qr',
  phoneNumberId: '',
  accessToken: '',
  webhookUrl: '',
  sentCount: 0,
  lastSentAt: null,
  lastError: null,
};

let state: WhatsAppSettings = DEFAULTS;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/**
 * wa.me wants bare international digits: strip spaces, dashes, parentheses and
 * a leading '+' or '00'. A local Pakistani form ("03xx…") is NOT silently
 * prefixed with 92 — the venue could be registered under another country, and
 * guessing would send the cashier's chat to a stranger's number.
 */
export function normalizePhone(raw: string): string {
  let d = raw.replace(/[^\d]/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  return d;
}

/** ITU-T E.164 digit rule: 8-15 digits, first one nonzero. */
export const PHONE_PATTERN = /^[1-9]\d{7,14}$/;

export function setWhatsAppSettings(next: Partial<WhatsAppSettings>): { ok: boolean; error?: string } {
  const phone = normalizePhone(next.phone ?? state.phone);
  if (phone && !PHONE_PATTERN.test(phone)) {
    return {
      ok: false,
      error: 'Use the international format without + or spaces, e.g. 92 300 1234567 becomes 923001234567. A local 03xx number must include the country code.',
    };
  }
  const greeting = (next.greeting ?? state.greeting).slice(0, 160);
  const closing = (next.closing ?? state.closing).slice(0, 160);
  const autoSendReceipt =
    typeof next.autoSendReceipt === 'boolean' ? next.autoSendReceipt : state.autoSendReceipt;
  const rawCc = (next.defaultCountryCode ?? state.defaultCountryCode).replace(/[^\d]/g, '').slice(0, 4);
  const defaultCountryCode = rawCc || '92';
  const provider: WhatsAppProvider =
    next.provider === 'desktop-qr' || next.provider === 'webhook' || next.provider === 'cloud-api'
      ? next.provider
      : state.provider;
  const phoneNumberId = (next.phoneNumberId ?? state.phoneNumberId).trim();
  const accessToken = (next.accessToken ?? state.accessToken).trim();
  const webhookUrl = (next.webhookUrl ?? state.webhookUrl).trim();
  commit({
    ...state,
    phone,
    greeting,
    closing,
    autoSendReceipt,
    defaultCountryCode,
    provider,
    phoneNumberId,
    accessToken,
    webhookUrl,
    lastError: null,
  });
  logActivity(
    'Saved WhatsApp ordering settings',
    `Provider ${provider} · Auto-send receipt ${autoSendReceipt ? 'ON' : 'OFF'} (+${defaultCountryCode})`,
    {
      module: 'administration',
      severity: 'info',
    },
  );
  return { ok: true };
}

function commit(next: WhatsAppSettings) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the settings still live in this tab's memory */
  }
  emit();
}

function read(): WhatsAppSettings {
  if (typeof window === 'undefined') return DEFAULTS;
  try {
    const stored = readStored<WhatsAppSettings>(window.localStorage.getItem(KEY), DEFAULTS);
    return {
      phone: typeof stored?.phone === 'string' ? stored.phone : '',
      greeting: typeof stored?.greeting === 'string' ? stored.greeting : '',
      closing: typeof stored?.closing === 'string' ? stored.closing : '',
      autoSendReceipt: typeof stored?.autoSendReceipt === 'boolean' ? stored.autoSendReceipt : true,
      defaultCountryCode:
        typeof stored?.defaultCountryCode === 'string' && stored.defaultCountryCode.trim()
          ? stored.defaultCountryCode.replace(/[^\d]/g, '') || '92'
          : '92',
      provider:
        stored?.provider === 'webhook' || stored?.provider === 'cloud-api'
          ? stored.provider
          : 'desktop-qr',
      phoneNumberId: typeof stored?.phoneNumberId === 'string' ? stored.phoneNumberId : '',
      accessToken: typeof stored?.accessToken === 'string' ? stored.accessToken : '',
      webhookUrl: typeof stored?.webhookUrl === 'string' ? stored.webhookUrl : '',
      sentCount: typeof stored?.sentCount === 'number' ? stored.sentCount : 0,
      lastSentAt: typeof stored?.lastSentAt === 'string' ? stored.lastSentAt : null,
      lastError: typeof stored?.lastError === 'string' ? stored.lastError : null,
    };
  } catch {
    return DEFAULTS;
  }
}

if (typeof window !== 'undefined') {
  state = read();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue) {
      state = read();
      emit();
    }
  });
}

export const getWhatsAppSettings = () => state;

export function useWhatsAppOrders(): WhatsAppSettings {
  return useSyncExternalStore(subscribe, getWhatsAppSettings, () => DEFAULTS);
}

// ---------------------------------------------------------------------------
// Message + deep-link builders (pure — safe to unit-check in plain node)
// ---------------------------------------------------------------------------

export interface WaOrderLine {
  name: string;
  quantity: number;
  amount: number;
}

export interface WaOrderSummary {
  /** Invoice reference shown when the cart already has a number (live draft). */
  reference?: string;
  lines: WaOrderLine[];
  /** Removed amount, rendered as a negative line only when > 0. */
  discount?: number;
  /** Tax amount, rendered only when > 0. */
  tax?: number;
  total: number;
  /** Currency symbol, e.g. the till's live currency symbol. */
  currency: string;
  /** Appended when the cart came from a table, so the reply is traceable. */
  table?: string;
  customerName?: string;
  customerPhone?: string;
  orderType?: string;
  paymentMethod?: string;
  dateLabel?: string;
}

function money(value: number, currency: string): string {
  // Word symbols ("Rs", "PKR") take a space like the receipts do; glyphs ($, ₨) attach.
  const sym = currency.trim();
  return `${/^[A-Za-z]+$/.test(sym) ? `${sym} ` : sym}${value.toFixed(2)}`;
}

/**
 * The pre-filled chat text. Plain-text WhatsApp markup only: *bold* for the
 * header and total, en-dash separators, "×" between qty and name.
 */
export function buildOrderMessage(s: WaOrderSummary, settings: WhatsAppSettings): string {
  const parts: string[] = [];
  if (settings.greeting.trim()) parts.push(settings.greeting.trim());
  parts.push(`*New order*${s.reference ? ` — ${s.reference}` : ''}${s.table ? ` (Table ${s.table})` : ''}`);
  for (const l of s.lines) {
    parts.push(`${l.quantity} × ${l.name} — ${money(l.amount, s.currency)}`);
  }
  if (s.discount && s.discount > 0) parts.push(`Discount — -${money(s.discount, s.currency)}`);
  if (s.tax && s.tax > 0) parts.push(`Tax — ${money(s.tax, s.currency)}`);
  parts.push(`*Total: ${money(s.total, s.currency)}*`);
  if (settings.closing.trim()) parts.push(settings.closing.trim());
  return parts.join('\n');
}

/** wa.me deep link, or null when no order number is configured. */
export function clickToChatLink(phone: string, text: string): string | null {
  if (!phone) return null;
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

/**
 * Convert a saved customer phone (e.g. "0300-1234567" or "+92 300 1234567")
 * into bare international digits suitable for wa.me.
 */
export function formatCustomerWhatsAppPhone(raw: string | undefined | null, countryCode?: string): string | null {
  if (!raw) return null;
  let d = normalizePhone(raw);
  if (!d) return null;
  const cc = (countryCode ?? state.defaultCountryCode ?? '92').replace(/[^\d]/g, '') || '92';
  if (d.startsWith('0')) d = `${cc}${d.slice(1)}`;
  return PHONE_PATTERN.test(d) ? d : null;
}

/**
 * Render a crisp 2× retina thermal-style POS receipt PNG image on an offscreen canvas.
 */
export async function renderReceiptImageBlob(
  s: WaOrderSummary,
  overrideSettings?: WhatsAppSettings,
): Promise<{ blob: Blob; dataUrl: string } | null> {
  if (typeof document === 'undefined') return null;
  const cfg = overrideSettings ?? state;

  const width = 420;
  const pad = 26;
  const lineH = 22;
  const subtotal = s.lines.reduce((acc, l) => acc + l.amount, 0);
  const greeting = cfg.greeting.trim() || 'ORDER RECEIPT';
  const closing = cfg.closing.trim() || 'Thank you for dining with us!';

  // Compute dynamic height
  let height = 135; // header
  if (s.customerName || s.customerPhone) height += 38;
  height += 26; // column header
  height += Math.max(1, s.lines.length) * lineH + 14;
  height += 26; // subtotal
  if (s.discount && s.discount > 0) height += 22;
  if (s.tax && s.tax > 0) height += 22;
  height += 54; // total box
  height += 64; // footer

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(dpr, dpr);

  // Paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Outer subtle border
  ctx.strokeStyle = '#e5e7eb';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(8, 8, width - 16, height - 16);

  const dash = (yPos: number) => {
    ctx.save();
    ctx.strokeStyle = '#d1d5db';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, yPos);
    ctx.lineTo(width - pad, yPos);
    ctx.stroke();
    ctx.restore();
  };

  let y = 38;

  // Title / Greeting
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 17px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(greeting.slice(0, 36), width / 2, y);
  y += 22;

  // Invoice ref & date
  ctx.fillStyle = '#4b5563';
  ctx.font = '12px "Segoe UI", Arial, sans-serif';
  const metaParts: string[] = [];
  if (s.reference) metaParts.push(s.reference);
  if (s.orderType) metaParts.push(s.orderType);
  if (s.table) metaParts.push(`Table ${s.table}`);
  ctx.fillText(metaParts.join(' · ') || 'POS Receipt', width / 2, y);
  y += 18;

  ctx.fillStyle = '#6b7280';
  ctx.font = '11px "Segoe UI", Arial, sans-serif';
  ctx.fillText(
    s.dateLabel || new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
    width / 2,
    y,
  );
  y += 18;

  dash(y);
  y += 20;

  // Customer info block
  if (s.customerName || s.customerPhone) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 12px "Segoe UI", Arial, sans-serif';
    ctx.fillText(s.customerName || 'Guest', pad, y);
    if (s.customerPhone) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#4b5563';
      ctx.font = '12px monospace';
      ctx.fillText(s.customerPhone, width - pad, y);
    }
    y += 16;
    dash(y);
    y += 20;
  }

  // Items header
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6b7280';
  ctx.font = 'bold 11px "Segoe UI", Arial, sans-serif';
  ctx.fillText('ITEM', pad, y);
  ctx.textAlign = 'right';
  ctx.fillText('AMOUNT', width - pad, y);
  y += 18;

  // Item rows
  ctx.fillStyle = '#111827';
  ctx.font = '12.5px "Segoe UI", Arial, sans-serif';
  for (const l of s.lines) {
    ctx.textAlign = 'left';
    const label = `${l.quantity} × ${l.name}`;
    ctx.fillText(label.length > 34 ? `${label.slice(0, 33)}…` : label, pad, y);
    ctx.textAlign = 'right';
    ctx.fillText(money(l.amount, s.currency), width - pad, y);
    y += lineH;
  }

  y += 4;
  dash(y);
  y += 20;

  // Totals
  ctx.font = '12px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = '#4b5563';
  ctx.textAlign = 'left';
  ctx.fillText('Subtotal', pad, y);
  ctx.textAlign = 'right';
  ctx.fillText(money(subtotal, s.currency), width - pad, y);
  y += 20;

  if (s.discount && s.discount > 0) {
    ctx.fillStyle = '#b91c1c';
    ctx.textAlign = 'left';
    ctx.fillText('Discount', pad, y);
    ctx.textAlign = 'right';
    ctx.fillText(`-${money(s.discount, s.currency)}`, width - pad, y);
    y += 20;
  }

  if (s.tax && s.tax > 0) {
    ctx.fillStyle = '#4b5563';
    ctx.textAlign = 'left';
    ctx.fillText('Tax / GST', pad, y);
    ctx.textAlign = 'right';
    ctx.fillText(money(s.tax, s.currency), width - pad, y);
    y += 20;
  }

  // Bold Total band
  ctx.fillStyle = '#111827';
  ctx.fillRect(pad, y - 4, width - pad * 2, 34);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(s.paymentMethod ? `TOTAL (${s.paymentMethod})` : 'TOTAL', pad + 12, y + 18);
  ctx.textAlign = 'right';
  ctx.fillText(money(s.total, s.currency), width - pad - 12, y + 18);
  y += 48;

  // Footer closing
  ctx.fillStyle = '#6b7280';
  ctx.font = '11.5px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(closing.slice(0, 48), width / 2, y);

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  return { blob, dataUrl };
}

/**
 * Silently generate the receipt PNG image and send it in the background to the
 * customer's WhatsApp number.
 * - `desktop-qr` (default): Uses the POS desktop app's built-in QR-linked WhatsApp session (no Meta API, no popup tabs).
 * - `webhook` / `cloud-api`: Uses `/api/whatsapp/send-receipt`.
 */
export async function sendReceiptImageToCustomerWhatsApp(
  rawPhone: string | undefined | null,
  summary: WaOrderSummary,
  overrideSettings?: WhatsAppSettings,
): Promise<{ ok: boolean; phone?: string; error?: string }> {
  const cfg = overrideSettings ?? state;
  const phone = formatCustomerWhatsAppPhone(rawPhone, cfg.defaultCountryCode);
  if (!phone) return { ok: false, error: 'Invalid or missing customer phone number.' };

  const rendered = await renderReceiptImageBlob(summary, cfg);
  if (!rendered) return { ok: false, phone, error: 'Failed to render receipt image.' };

  const filename = `receipt-${(summary.reference || 'order').replace(/[^a-zA-Z0-9-_]/g, '')}.png`;
  const caption = summary.reference
    ? `Receipt ${summary.reference} — Total ${money(summary.total, summary.currency)}`
    : `Order Receipt — Total ${money(summary.total, summary.currency)}`;

  // 1. Built-In Desktop QR Session (zero Meta Cloud API, zero popups)
  if (cfg.provider === 'desktop-qr') {
    const bridge = getDesktopWhatsAppBridge();
    if (!bridge?.waSendImage) {
      const error = 'Built-in QR WhatsApp requires the Desktop POS app (or switch provider to Custom Webhook).';
      commit({ ...state, lastError: error });
      return { ok: false, phone, error };
    }
    try {
      const out = await bridge.waSendImage({
        phone,
        imageBase64: rendered.dataUrl,
        caption,
        filename,
      });
      if (!out.ok) {
        const error = out.error || 'Could not send receipt via linked WhatsApp.';
        commit({ ...state, lastError: error });
        return { ok: false, phone, error };
      }
      commit({
        ...state,
        sentCount: state.sentCount + 1,
        lastSentAt: new Date().toISOString(),
        lastError: null,
      });
      logActivity('Auto-sent WhatsApp receipt image', `${summary.reference ?? 'Order'} → +${phone} (QR session)`, {
        module: 'crm',
        severity: 'success',
      });
      return { ok: true, phone };
    } catch (err) {
      const error = err instanceof Error ? err.message : 'Desktop WhatsApp bridge failed.';
      commit({ ...state, lastError: error });
      return { ok: false, phone, error };
    }
  }

  // 2. Webhook or Meta Cloud API via Next.js API route
  const hasCreds =
    cfg.provider === 'webhook'
      ? Boolean(cfg.webhookUrl.trim())
      : Boolean(cfg.phoneNumberId.trim() && cfg.accessToken.trim());

  if (!hasCreds) {
    return {
      ok: false,
      phone,
      error:
        cfg.provider === 'webhook'
          ? 'Set your Webhook URL in Marketing ▸ WhatsApp Orders to auto-send receipts.'
          : 'Set Phone Number ID and Access Token in Marketing ▸ WhatsApp Orders to auto-send receipts.',
    };
  }

  try {
    const res = await fetch('/api/whatsapp/send-receipt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tillmatics-client': '1' },
      body: JSON.stringify({
        provider: cfg.provider,
        phone,
        imageBase64: rendered.dataUrl,
        filename,
        caption,
        reference: summary.reference,
        phoneNumberId: cfg.phoneNumberId,
        accessToken: cfg.accessToken,
        webhookUrl: cfg.webhookUrl,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      const error = data.error || `Delivery failed (${res.status})`;
      commit({ ...state, lastError: error });
      return { ok: false, phone, error };
    }

    commit({
      ...state,
      sentCount: state.sentCount + 1,
      lastSentAt: new Date().toISOString(),
      lastError: null,
    });
    logActivity('Auto-sent WhatsApp receipt image', `${summary.reference ?? 'Order'} → +${phone}`, {
      module: 'crm',
      severity: 'success',
    });
    return { ok: true, phone };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Network error sending WhatsApp receipt.';
    commit({ ...state, lastError: error });
    return { ok: false, phone, error };
  }
}

/**
 * Automatically open WhatsApp click-to-chat with the receipt pre-filled
 * directly to the saved customer's phone number.
 */
export function sendReceiptToCustomerWhatsApp(
  rawPhone: string | undefined | null,
  summary: WaOrderSummary,
  overrideSettings?: WhatsAppSettings,
): { ok: boolean; link?: string; phone?: string } {
  const cfg = overrideSettings ?? state;
  const phone = formatCustomerWhatsAppPhone(rawPhone, cfg.defaultCountryCode);
  if (!phone) return { ok: false };
  const text = buildOrderMessage(summary, cfg);
  const link = clickToChatLink(phone, text);
  if (!link) return { ok: false };
  if (typeof window !== 'undefined') {
    window.open(link, '_blank', 'noopener,noreferrer');
  }
  logActivity(
    'Auto-opened WhatsApp receipt',
    `${summary.reference ?? 'Order'} → +${phone}`,
    { module: 'crm', severity: 'info' },
  );
  return { ok: true, link, phone };
}

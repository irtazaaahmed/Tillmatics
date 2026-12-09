'use client';

// Marketing ▸ WhatsApp Orders — Built-In QR-Linked Silent Receipt Image Auto-Sender (No Meta API).

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Image as ImageIcon,
  MessageCircle,
  QrCode,
  ReceiptText,
  RefreshCw,
  Send,
  Unplug,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Select,
  Textarea,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  formatCustomerWhatsAppPhone,
  getDesktopWhatsAppBridge,
  renderReceiptImageBlob,
  sendReceiptImageToCustomerWhatsApp,
  setWhatsAppSettings,
  useWhatsAppOrders,
  type WaOrderSummary,
  type WhatsAppProvider,
} from '@/lib/whatsapp-store';
import { getCurrency, usePosOrders, type PosOrder } from '@/lib/pos-store';
import { invoiceLabel } from '@/lib/einvoice-store';

/* -------------------------------- Helpers --------------------------------- */

const customerPhoneOf = (o: PosOrder | null): string | null => {
  if (!o) return null;
  const raw =
    (o as unknown as { customerPhone?: string }).customerPhone ||
    o.dineInPhone ||
    (o as unknown as { deliveryPhone?: string }).deliveryPhone ||
    (o as unknown as { takeawayPhone?: string }).takeawayPhone ||
    null;
  return raw;
};

function summaryFromOrder(o: PosOrder): WaOrderSummary {
  const typeLabel =
    o.orderType === 'dine-in'
      ? 'Dine-In'
      : o.orderType === 'takeaway'
      ? 'Takeaway'
      : 'Delivery';
  return {
    reference: typeof o.orderNumber === 'number' ? invoiceLabel(o.orderNumber) : undefined,
    lines: o.items.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      amount: i.total ?? i.price * i.quantity,
    })),
    discount: typeof o.discount === 'number' ? o.discount : o.discount?.amount,
    tax: o.tax?.amount,
    total: o.total,
    currency: getCurrency().symbol,
    table: o.tableNumber || undefined,
    customerName: o.customerName || undefined,
    customerPhone: customerPhoneOf(o) || undefined,
    orderType: typeLabel,
    dateLabel: new Date(o.createdAt).toLocaleString('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }),
  };
}

/* ---------------------------------- Root ---------------------------------- */

export default function WhatsAppOrdersScreen() {
  const settings = useWhatsAppOrders();
  const orders = usePosOrders();
  const { push } = useToast();

  const [provider, setProvider] = useState<WhatsAppProvider>(settings.provider);
  const [phoneNumberId, setPhoneNumberId] = useState(settings.phoneNumberId);
  const [accessToken, setAccessToken] = useState(settings.accessToken);
  const [webhookUrl, setWebhookUrl] = useState(settings.webhookUrl);
  const [phone, setPhone] = useState(settings.phone);
  const [defaultCountryCode, setDefaultCountryCode] = useState(settings.defaultCountryCode);
  const [autoSendReceipt, setAutoSendReceipt] = useState(settings.autoSendReceipt);
  const [greeting, setGreeting] = useState(settings.greeting);
  const [closing, setClosing] = useState(settings.closing);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);

  // Desktop QR connection state
  const [qrLinked, setQrLinked] = useState(false);
  const [hasDesktopBridge, setHasDesktopBridge] = useState(false);
  const [checkingQr, setCheckingQr] = useState(false);

  const [previewImg, setPreviewImg] = useState<{ dataUrl: string; blob: Blob } | null>(null);

  const refreshQrStatus = useCallback(async () => {
    const bridge = getDesktopWhatsAppBridge();
    setHasDesktopBridge(Boolean(bridge));
    if (!bridge?.waStatus) return;
    setCheckingQr(true);
    try {
      const res = await bridge.waStatus();
      setQrLinked(Boolean(res?.linked));
    } finally {
      setCheckingQr(false);
    }
  }, []);

  useEffect(() => {
    void refreshQrStatus();
  }, [refreshQrStatus]);

  const ready =
    settings.provider === 'desktop-qr'
      ? qrLinked
      : settings.provider === 'webhook'
      ? Boolean(settings.webhookUrl.trim())
      : Boolean(settings.phoneNumberId.trim() && settings.accessToken.trim());

  const newestPaid = useMemo(() => {
    const paid = orders.filter((o) => o.status === 'PAID');
    return paid.reduce<PosOrder | null>(
      (best, o) => (!best || o.createdAt > best.createdAt ? o : best),
      null,
    );
  }, [orders]);

  const paidCount = useMemo(() => orders.filter((o) => o.status === 'PAID').length, [orders]);
  const paidWithPhone = useMemo(
    () => orders.filter((o) => o.status === 'PAID' && !!customerPhoneOf(o)).length,
    [orders],
  );

  const previewSummary = useMemo(
    () => (newestPaid ? summaryFromOrder(newestPaid) : null),
    [newestPaid],
  );

  useEffect(() => {
    if (!previewSummary) {
      setPreviewImg(null);
      return;
    }
    let cancelled = false;
    void renderReceiptImageBlob(previewSummary, {
      ...settings,
      phone: phone || settings.phone,
      greeting,
      closing,
      autoSendReceipt,
      defaultCountryCode,
      provider,
      phoneNumberId,
      accessToken,
      webhookUrl,
    }).then((res) => {
      if (!cancelled) setPreviewImg(res);
    });
    return () => {
      cancelled = true;
    };
  }, [
    previewSummary,
    settings,
    phone,
    greeting,
    closing,
    autoSendReceipt,
    defaultCountryCode,
    provider,
    phoneNumberId,
    accessToken,
    webhookUrl,
  ]);

  const previewCustomerPhone = formatCustomerWhatsAppPhone(
    customerPhoneOf(newestPaid),
    defaultCountryCode,
  );
  const targetPhone = previewCustomerPhone || phone || settings.phone;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const out = setWhatsAppSettings({
      phone,
      greeting,
      closing,
      autoSendReceipt,
      defaultCountryCode,
      provider,
      phoneNumberId,
      accessToken,
      webhookUrl,
    });
    if (!out.ok) {
      setErr(out.error ?? 'Could not save WhatsApp settings.');
      return;
    }
    push('Saved WhatsApp receipt settings');
  };

  const handleConnectQr = async () => {
    const bridge = getDesktopWhatsAppBridge();
    if (!bridge?.waConnect) {
      push('Open the POS Desktop app to scan the WhatsApp QR code (or restart Electron after update).');
      return;
    }
    await bridge.waConnect();
    push('Scan the WhatsApp QR code once, then close that window — receipts will send silently in the background.');
    setTimeout(() => void refreshQrStatus(), 4000);
  };

  const handleDisconnectQr = async () => {
    const bridge = getDesktopWhatsAppBridge();
    if (!bridge?.waDisconnect) return;
    await bridge.waDisconnect();
    setQrLinked(false);
    push('Disconnected WhatsApp QR session');
  };

  const handleCopyImage = async () => {
    if (!previewImg) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': previewImg.blob })]);
      setCopied(true);
      push('Receipt image copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      push('Could not copy image to clipboard.');
    }
  };

  const handleDownloadImage = () => {
    if (!previewImg || !previewSummary) return;
    const a = document.createElement('a');
    a.href = previewImg.dataUrl;
    a.download = `receipt-${(previewSummary.reference || 'order').replace(/[^a-zA-Z0-9-_]/g, '')}.png`;
    a.click();
  };

  const handleSendTest = async () => {
    if (!previewSummary || !targetPhone) return;
    setSending(true);
    const out = await sendReceiptImageToCustomerWhatsApp(targetPhone, previewSummary, {
      ...settings,
      phone,
      greeting,
      closing,
      autoSendReceipt,
      defaultCountryCode,
      provider,
      phoneNumberId,
      accessToken,
      webhookUrl,
    });
    setSending(false);
    if (out.ok) {
      push(`Sent receipt PNG silently to +${out.phone}`);
      void refreshQrStatus();
    } else {
      push(out.error ?? 'Could not send receipt image.');
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Silent Auto-Send"
          value={settings.autoSendReceipt && ready ? 'Connected' : settings.autoSendReceipt ? 'Not Linked' : 'Off'}
          delta=""
          positive={settings.autoSendReceipt && ready}
          hint={
            settings.provider === 'desktop-qr'
              ? qrLinked
                ? 'Linked via built-in QR (no Meta API)'
                : 'Scan QR once below — zero popups'
              : settings.provider === 'webhook'
              ? 'Background via Custom Webhook'
              : 'Background via Meta Cloud API'
          }
          icon={QrCode}
        />
        <StatCard
          label="Receipts Sent"
          value={String(settings.sentCount)}
          delta=""
          positive={!settings.lastError}
          hint={
            settings.lastError
              ? `Last error: ${settings.lastError.slice(0, 42)}`
              : settings.lastSentAt
              ? `Last sent ${new Date(settings.lastSentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
              : 'Sent silently in background'
          }
          icon={ImageIcon}
        />
        <StatCard
          label="Orders With Phone"
          value={`${paidWithPhone}/${paidCount}`}
          delta=""
          positive
          hint="Paid orders with saved customer number"
          icon={ReceiptText}
        />
        <StatCard
          label="Preview Source"
          value={
            newestPaid && typeof newestPaid.orderNumber === 'number'
              ? invoiceLabel(newestPaid.orderNumber)
              : '—'
          }
          delta=""
          positive={!!newestPaid}
          hint={
            previewCustomerPhone
              ? `Recipient: +${previewCustomerPhone}`
              : newestPaid
              ? 'No phone saved on newest invoice'
              : 'No settled invoice yet'
          }
          icon={MessageCircle}
        />
      </div>

      {/* Row 2: 50/50 Settings & Live Receipt Image Preview */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: Configuration Card */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="flex shrink-0 flex-col border-b border-gray-200 px-4 pt-4 pb-3">
            <h3 className="text-sm font-semibold leading-5 text-gray-900">WhatsApp Receipt Auto-Send</h3>
            <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
              Link your WhatsApp once by QR code — every completed order silently sends the PNG receipt to the customer&apos;s number with no Meta API and no popups.
            </p>
          </div>
          <form onSubmit={handleSave} className="inv-no-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {err && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {err}
              </div>
            )}

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-gray-200 bg-gray-50/70 p-3">
              <input
                type="checkbox"
                checked={autoSendReceipt}
                onChange={(e) => setAutoSendReceipt(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-black"
              />
              <div>
                <p className="text-xs font-semibold text-gray-900">
                  Auto-send receipt image in background on checkout
                </p>
                <p className="text-[11px] text-gray-500">
                  Silently sends the PNG receipt to the customer&apos;s saved phone without opening a new tab.
                </p>
              </div>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Delivery Method</FieldLabel>
                <Select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as WhatsAppProvider)}
                >
                  <option value="desktop-qr">Built-In WhatsApp QR (No Meta API)</option>
                  <option value="webhook">Local Bridge / Custom Webhook</option>
                  <option value="cloud-api">Meta WhatsApp Cloud API</option>
                </Select>
              </div>
              <div>
                <FieldLabel>Default Country Code *</FieldLabel>
                <Input
                  value={defaultCountryCode}
                  onChange={(e) => setDefaultCountryCode(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="92"
                  inputMode="numeric"
                />
              </div>
            </div>

            {provider === 'desktop-qr' && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-gray-900">WhatsApp QR Session</span>
                    <span
                      className={`inline-flex items-center rounded-sm px-2 py-0.5 text-[11px] font-medium ${
                        qrLinked
                          ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15'
                          : 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20'
                      }`}
                    >
                      {qrLinked ? 'Linked' : 'Not Linked'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-gray-500">
                    {hasDesktopBridge
                      ? 'Scan QR once with your phone. Session stays saved in background.'
                      : 'Restart the Desktop POS app to activate the built-in QR bridge.'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleConnectQr}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-black px-3 text-xs font-medium text-white transition-colors hover:bg-neutral-800"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    {qrLinked ? 'Show QR Window' : 'Connect (Scan QR)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void refreshQrStatus()}
                    disabled={checkingQr}
                    title="Refresh connection status"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-100"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checkingQr ? 'animate-spin' : ''}`} />
                  </button>
                  {qrLinked && (
                    <button
                      type="button"
                      onClick={handleDisconnectQr}
                      title="Disconnect WhatsApp"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-red-600 transition-colors hover:bg-red-50"
                    >
                      <Unplug className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {provider === 'webhook' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Bridge / Webhook URL *</FieldLabel>
                  <Input
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="http://localhost:3001/send-image"
                  />
                </div>
                <div>
                  <FieldLabel>Bearer Token (Optional)</FieldLabel>
                  <Input
                    type="password"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder="Optional API key"
                  />
                </div>
              </div>
            )}

            {provider === 'cloud-api' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Phone Number ID *</FieldLabel>
                  <Input
                    value={phoneNumberId}
                    onChange={(e) => setPhoneNumberId(e.target.value)}
                    placeholder="e.g. 109283746501928"
                  />
                </div>
                <div>
                  <FieldLabel>Meta Access Token *</FieldLabel>
                  <Input
                    type="password"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder="EAAG..."
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Receipt Header Title</FieldLabel>
                <Input
                  value={greeting}
                  onChange={(e) => setGreeting(e.target.value)}
                  placeholder="ORDER RECEIPT"
                />
              </div>
              <div>
                <FieldLabel>Test / Fallback Number</FieldLabel>
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="923001234567"
                  inputMode="tel"
                />
              </div>
            </div>

            <div>
              <FieldLabel>Receipt Footer Note</FieldLabel>
              <Textarea
                rows={2}
                value={closing}
                onChange={(e) => setClosing(e.target.value)}
                placeholder="Thank you for dining with us!"
              />
            </div>

            <div className="mt-auto flex items-center justify-end gap-2 border-t border-gray-100 pt-3">
              <Button type="submit">Save Settings</Button>
            </div>
          </form>
        </div>

        {/* Right: Live Receipt PNG Preview Card */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 px-4 pt-4 pb-3">
            <div>
              <h3 className="text-sm font-semibold leading-5 text-gray-900">Live Receipt Image Preview</h3>
              <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
                {previewCustomerPhone
                  ? `Will send silently to customer +${previewCustomerPhone}`
                  : 'Generated PNG from your newest settled invoice'}
              </p>
            </div>
            {previewImg && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyImage}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
                >
                  {copied ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? 'Copied' : 'Copy PNG'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadImage}
                  title="Download receipt PNG"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 transition-colors hover:bg-gray-50"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
                {targetPhone && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={handleSendTest}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-black px-2.5 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {sending ? 'Sending…' : 'Send Test'}
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="inv-no-scrollbar flex min-h-0 flex-1 items-start justify-center overflow-y-auto bg-gray-50/70 p-4">
            {previewImg ? (
              <img
                src={previewImg.dataUrl}
                alt="Generated POS Receipt"
                className="w-full max-w-[340px] rounded-md border border-gray-200 bg-white shadow-sm"
              />
            ) : (
              <div className="flex h-full items-center justify-center">
                <EmptyPanel
                  icon={ImageIcon}
                  title="No settled invoice to preview yet"
                  hint="Complete an order with a saved customer phone at the till to generate and auto-send the receipt image."
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

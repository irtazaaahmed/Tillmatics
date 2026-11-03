/**
 * Web Serial pairing + ESC/POS ticket bytes.
 *
 * A web page cannot enumerate the printers installed in Windows — there is no API
 * that returns printer names, and `window.print()` never says which device it chose.
 * Web Serial is the one place a browser CAN see hardware: once the owner picks a
 * device from the chooser, that origin keeps the grant, and `getPorts()` hands it
 * back silently on every later load. A wired USB printer and a Bluetooth printer
 * exposed as a serial port both arrive through the same door.
 *
 * Kept React-free so the byte builder is testable by a Node check, the same rule
 * that put `routeTokensToPrinters` in lib/print-routing.ts.
 */

export type SerialTransport = 'usb' | 'bluetooth' | 'serial';

export interface SerialDeviceRef {
  /**
   * The key that matches a stored binding back to a granted port. `usb:VVVV:PPPP`
   * when the browser reports ids, `bt:<class>` for a Bluetooth device that does, and
   * otherwise the port's position in the grant list — which holds only while that
   * order does, so a Bluetooth adapter that re-enumerates needs re-pairing.
   */
  id: string;
  transport: SerialTransport;
  label: string;
}

/* ── Minimal Web Serial surface. TypeScript's DOM lib ships no Serial types, so
      only what this file calls is declared, and `navigator.serial` is reached
      through a cast rather than a global augmentation. ── */
interface PortInfoLike {
  usbVendorId?: number;
  usbProductId?: number;
  bluetoothClass?: number;
}
interface SerialPortLike {
  getInfo(): PortInfoLike;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable: WritableStream<Uint8Array> | null;
}
interface SerialLike {
  getPorts(): Promise<SerialPortLike[]>;
  requestPort(options?: { acceptAllDevices?: boolean }): Promise<SerialPortLike>;
}

function serialApi(): SerialLike | null {
  if (typeof navigator === 'undefined') return null;
  return (navigator as unknown as { serial?: SerialLike }).serial ?? null;
}

/** False in Firefox and Safari, which have no Web Serial at all. */
export function isSerialSupported(): boolean {
  return serialApi() !== null;
}

/**
 * ponytail: 9600 is the default for the 58/80mm thermal units this POS ships with.
 * A printer on an adapter set differently needs this as a per-station field — the
 * upgrade path is one more property on SerialDeviceRef.
 */
const BAUD_RATE = 9600;

const hex = (n: number) => n.toString(16).padStart(4, '0').toUpperCase();

/**
 * Identity for a granted port, split out from the port object so the Bluetooth case is
 * testable without a browser. A Bluetooth SPP adapter presented to Windows as a COM
 * port usually reports no USB ids at all, and the old code refused anything without
 * them — which is exactly what made a Bluetooth printer impossible to bind. Position
 * in the grant list is the last resort, and the label says so.
 */
export function refFromInfo(
  info: { usbVendorId?: number; usbProductId?: number; bluetoothClass?: number },
  index: number,
): SerialDeviceRef {
  if (info.usbVendorId !== undefined && info.usbProductId !== undefined) {
    const ids = `${hex(info.usbVendorId)}:${hex(info.usbProductId)}`;
    return { id: `usb:${ids}`, transport: 'usb', label: `USB ${ids}` };
  }
  if (info.bluetoothClass !== undefined) {
    return { id: `bt:${info.bluetoothClass}`, transport: 'bluetooth', label: `Bluetooth ${hex(info.bluetoothClass)}` };
  }
  return {
    id: `port:${index}`,
    transport: 'serial',
    label: `Serial port ${index + 1}`,
  };
}

const refOf = (port: SerialPortLike, index: number) => refFromInfo(port.getInfo(), index);

const idOf = (port: SerialPortLike, index: number) => refOf(port, index).id;

/** Every device this browser has already been granted — no prompt, no click. */
export async function listPairedDevices(): Promise<SerialDeviceRef[]> {
  const api = serialApi();
  if (!api) return [];
  try {
    const ports = await api.getPorts();
    const out: SerialDeviceRef[] = [];
    ports.forEach((port, index) => {
      const ref = refOf(port, index);
      // Two grants for the same chip are one printer — a re-pair must not double it.
      if (!out.some((d) => d.id === ref.id)) out.push(ref);
    });
    return out;
  } catch {
    return [];
  }
}

/**
 * Opens the OS chooser so a new printer can be granted to this site. Must run inside
 * a click handler. `acceptAllDevices` is the only way to offer wired AND Bluetooth
 * in one prompt — a `filters` list would have to name the vendor up front.
 */
export async function pairDevice(): Promise<
  { ok: true; device: SerialDeviceRef } | { ok: false; error: string }
> {
  const api = serialApi();
  if (!api) return { ok: false, error: 'This browser has no Web Serial. Use Chrome or Edge.' };
  try {
    const port = await api.requestPort({ acceptAllDevices: true });
    // indexOf on the live instances gives the same position getPorts() will report
    // next time, so a device with no USB identity still resolves to its own port.
    const ports = await api.getPorts();
    const index = Math.max(0, ports.indexOf(port));
    return { ok: true, device: refOf(port, index) };
  } catch (err) {
    if ((err as DOMException)?.name === 'NotFoundError') return { ok: false, error: 'No device selected.' };
    return { ok: false, error: 'The device could not be paired.' };
  }
}

/**
 * Sends bytes to a bound device, opening and closing the port around the job so a
 * second ticket to another printer is never blocked by a held handle.
 */
export async function writeToDevice(
  device: SerialDeviceRef,
  payload: Uint8Array,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const api = serialApi();
  if (!api) return { ok: false, error: 'This browser has no Web Serial.' };
  let port: SerialPortLike | undefined;
  try {
    const ports = await api.getPorts();
    port = ports.find((p, i) => idOf(p, i) === device.id);
    if (!port) return { ok: false, error: `${device.label} is not paired with this browser.` };
    await port.open({ baudRate: BAUD_RATE });
    const writer = port.writable?.getWriter();
    if (!writer) {
      await port.close();
      return { ok: false, error: `${device.label} refused to open.` };
    }
    try {
      await writer.write(payload);
    } finally {
      writer.releaseLock();
      await port.close();
    }
    return { ok: true };
  } catch {
    try {
      await port?.close();
    } catch {
      /* already closed */
    }
    return { ok: false, error: `${device.label} did not print — is it switched on?` };
  }
}

/* ───────────────────────────── ESC/POS ───────────────────────────── */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

/** Characters across the default font A: 32 at 58mm, 48 at 80mm. */
export function columnsForWidth(widthMm: number): number {
  return widthMm >= 72 ? 48 : 32;
}

/** One category token, as the till's own stack renders it. */
export interface EscPosToken {
  heading: string;
  kind: string;
  code: string;
  category: string;
  items: { name: string; quantity: number }[];
}

const CENTER = [ESC, 0x61, 0x01];
const LEFT = [ESC, 0x61, 0x00];
const BIG = [GS, 0x21, 0x11];
const NORMAL = [GS, 0x21, 0x00];
const BOLD_ON = [ESC, 0x45, 0x01];
const BOLD_OFF = [ESC, 0x45, 0x00];

const enc = new TextEncoder();

/** Grows one byte buffer from text and raw command bytes. */
class Job {
  private out: number[] = [];

  add(...chunks: (number | number[])[]): this {
    for (const c of chunks) {
      if (typeof c === 'number') this.out.push(c);
      else this.out.push(...c);
    }
    return this;
  }

  text(s: string): this {
    this.out.push(...enc.encode(s), LF);
    return this;
  }

  toBytes(): Uint8Array {
    return new Uint8Array(this.out);
  }
}

const rule = (width: number) => '='.repeat(width);

/** `name` left, `qty` right, padded to the paper width without wrapping. */
export function justify(name: string, qty: string, width: number): string {
  const room = width - qty.length - 1;
  const head = name.length > room ? name.slice(0, room) : name.padEnd(room);
  return `${head} ${qty}`;
}

/**
 * The whole job for one printer: every category token it claims, separated by a rule,
 * then a feed and a partial cut. Mirrors `renderTokenStack` in cashier-screen.tsx —
 * brand, PICKUP TOKEN, the BP code, the category, then ITEM/QTY.
 */
export function escPosTokenJob(widthMm: number, tokens: EscPosToken[]): Uint8Array {
  const w = columnsForWidth(widthMm);
  const job = new Job().add(ESC, 0x40);

  tokens.forEach((token, index) => {
    if (index > 0) job.add(ESC, 0x64, 0x01);
    job
      .add(CENTER, BIG, BOLD_ON)
      .text(token.heading.toUpperCase())
      .add(NORMAL, BOLD_OFF)
      .text(token.kind.toUpperCase())
      .add(BIG, BOLD_ON)
      .text(token.code.toUpperCase())
      .add(NORMAL, BOLD_OFF)
      .text(`[${token.category.toUpperCase()}]`)
      .text(rule(w))
      .add(LEFT, BOLD_ON)
      .text(justify('ITEM', 'QTY', w))
      .add(BOLD_OFF)
      .text('-'.repeat(w));
    for (const item of token.items) {
      job.text(justify(item.name, String(item.quantity), w));
    }
    job.text('-'.repeat(w));
  });

  // Feed clear of the tear bar, then a partial cut where the printer has one.
  return job.add(ESC, 0x64, 0x04).add(GS, 0x56, 0x42, 0x00).toBytes();
}

/** A sanity check the owner can fire straight from Settings. */
export function escPosTestJob(widthMm: number, name: string): Uint8Array {
  const w = columnsForWidth(widthMm);
  return new Job()
    .add(ESC, 0x40, CENTER, BIG, BOLD_ON)
    .text('TEST PRINT')
    .add(NORMAL, BOLD_OFF)
    .text(name)
    .text(`${widthMm}mm / ${w} columns`)
    .text(rule(w))
    .add(ESC, 0x64, 0x04, GS, 0x56, 0x42, 0x00)
    .toBytes();
}

/**
 * The browser-path twin of `escPosTestJob`: markup for a test ticket that goes through
 * the hidden iframe, so a station with no serial port bound can still be proved on paper.
 *
 * Pure and import-free so the headless check asserts it, and it escapes the station name
 * because the owner types that string and the result is handed to `innerHTML`.
 */
export function testTicketHtml(name: string, widthMm: number, at: Date = new Date()): string {
  const escape = (s: string) =>
    s.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
  const w = columnsForWidth(widthMm);
  const stamp = at.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return [
    '<div class="mx-2 mt-2 p-2 text-black">',
    `<p class="text-center text-[11px] font-bold">${escape(name.trim() || 'Printer')}</p>`,
    '<p class="text-center text-[11px] font-bold">TEST PRINT</p>',
    `<p class="text-center text-[11px]">${widthMm}mm / ${w} columns</p>`,
    `<p class="text-center text-[11px]">${'='.repeat(w)}</p>`,
    `<p class="text-center text-[11px]">${escape(stamp)}</p>`,
    '<p class="text-center text-[10px]">If this came out, the till prints with no dialog.</p>',
    '</div>',
  ].join('');
}

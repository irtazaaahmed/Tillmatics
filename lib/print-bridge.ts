/**
 * The one seam between the browser build and the Electron desktop shell.
 *
 * A web page cannot name a printer, cannot see the machine's queue list and cannot
 * cancel the print preview — that is why silence in the browser costs a
 * `--kiosk-printing` shortcut per till. Electron can do all three: the shell's main
 * process holds `webContents.print({ silent: true, deviceName })` and
 * `webContents.getPrintersAsync()`, and the preload hands them over as `window.posDesktop`.
 *
 * Every call here degrades to `null` / `[]` when the bridge is absent, so the same
 * bundle keeps working in Chrome with no behaviour change and no feature detection
 * scattered through the screens.
 *
 * Import-free on purpose: the byte builders in `serial-printers.ts` earn the same rule,
 * which is what lets `node --experimental-strip-types` assert against it headless.
 */

export interface DesktopPrinter {
  /** The spooler queue name — what `webContents.print({ deviceName })` matches on. */
  name: string;
  displayName: string;
  isDefault: boolean;
}

export interface DesktopPrintRequest {
  /** A complete document, exactly what the hidden-iframe path would have printed. */
  html: string;
  title: string;
  widthMm: number;
  /** Queue to fire at. Absent means the system default, which is today's browser behaviour. */
  printerName?: string;
}

export interface DesktopPrintResult {
  ok: boolean;
  error?: string;
}

/** What `electron/preload.cjs` publishes through `contextBridge`. */
export interface PosDesktopBridge {
  openDisplay?(kind: 'customer' | 'collection'): Promise<{ ok: boolean; error?: string }>;
  printers(): Promise<DesktopPrinter[]>;
  print(request: DesktopPrintRequest): Promise<DesktopPrintResult>;
  /**
   * Optional: raw ESC/POS exists because this printer's Windows driver was measured
   * dropping Chromium's raster — a page with 3,459 ink pixels came out blank. An older
   * shell without it simply keeps using `print`.
   */
  printRaw?(request: DesktopRawRequest): Promise<DesktopPrintResult>;
  /**
   * The ticket's own pixels, converted to an ESC/POS raster in the shell. Optional for the
   * same reason as `printRaw`: this printer's driver was measured dropping the page image
   * Chromium sends, so the only output that matches the third screen is one the printer
   * renders itself.
   */
  printImage?(request: DesktopPrintRequest): Promise<DesktopPrintResult>;
  vaultEncrypt?(plainText: string): Promise<string>;
  vaultDecrypt?(cipherText: string): Promise<string>;
  storageLoad?(): Promise<Record<string, string>>;
  storageSave?(payload: { set?: Record<string, string>; remove?: string[] }): Promise<{ ok: boolean }>;
}

export interface DesktopRawRequest {
  /** ESC/POS bytes, straight to the spooler with `DataType "RAW"`. */
  bytes: Uint8Array;
  title: string;
  printerName?: string;
}

declare global {
  interface Window {
    posDesktop?: PosDesktopBridge;
  }
}

/** True only inside the desktop shell — the browser never defines the bridge. */
export function isDesktopShell(): boolean {
  return typeof window !== 'undefined' && typeof window.posDesktop?.print === 'function';
}

/** The machine's installed queues, or an empty list in a browser. */
export function listDesktopPrinters(): Promise<DesktopPrinter[]> {
  if (typeof window === 'undefined' || typeof window.posDesktop?.printers !== 'function') {
    return Promise.resolve([]);
  }
  return window.posDesktop.printers().catch(() => []);
}

/**
 * Prints silently and returns the shell's verdict, or `null` when there is no shell —
 * `null` is the caller's signal to fall back to the iframe, never a reason to drop a ticket.
 */
export function printOnDesktop(
  request: DesktopPrintRequest,
): Promise<DesktopPrintResult | null> {
  if (!isDesktopShell() || !window.posDesktop) return Promise.resolve(null);
  return window.posDesktop.print(request).catch(
    (err: unknown): DesktopPrintResult => ({ ok: false, error: err instanceof Error ? err.message : String(err) }),
  );
}

/** True only when the shell can take raw ESC/POS bytes — the path this printer answers. */
export function hasRawPrint(): boolean {
  return isDesktopShell() && typeof window.posDesktop?.printRaw === 'function';
}

/** ESC/POS bytes to the queue, or `null` when there is no shell to ask. */
export function printRawOnDesktop(
  request: DesktopRawRequest,
): Promise<DesktopPrintResult | null> {
  const bridge = typeof window === 'undefined' ? undefined : window.posDesktop;
  if (!bridge?.printRaw) return Promise.resolve(null);
  return bridge.printRaw(request).catch(
    (err: unknown): DesktopPrintResult => ({ ok: false, error: err instanceof Error ? err.message : String(err) }),
  );
}

/** True when the shell can take the ticket as a printer-rendered raster. */
export function hasImagePrint(): boolean {
  return isDesktopShell() && typeof window.posDesktop?.printImage === 'function';
}

/**
 * The document as the printer should draw it, or `null` when there is no shell. `html` is
 * the same markup the browser iframe would have printed, so both shells render one source.
 */
export function printImageOnDesktop(
  request: DesktopPrintRequest,
): Promise<DesktopPrintResult | null> {
  const bridge = typeof window === 'undefined' ? undefined : window.posDesktop;
  if (!bridge?.printImage) return Promise.resolve(null);
  return bridge.printImage(request).catch(
    (err: unknown): DesktopPrintResult => ({ ok: false, error: err instanceof Error ? err.message : String(err) }),
  );
}

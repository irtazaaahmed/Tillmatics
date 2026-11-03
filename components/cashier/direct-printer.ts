'use client';

import { catalogProductsSnapshot } from '@/lib/pos-products';
import { printImageOnDesktop, printOnDesktop } from '@/lib/print-bridge';
import { testTicketHtml } from '@/lib/serial-printers';

/**
 * Thermal printing for the till (SPEEDX-200 / 80mm default).
 *
 * There is deliberately NO second copy of the receipt here. The slip and the
 * category tokens used to be rebuilt as hand-written HTML, and that copy drifted
 * away from the third cashier screen — wrong business name, prices with decimals,
 * a token panel the screen never shows, no FBR or QR images. So the print job now
 * clones the DOM the cashier is looking at and pays it through a hidden iframe:
 * what is on the screen is what comes out, and the two cannot disagree.
 *
 * No popup window is ever opened by this file. In the Electron shell the job goes to
 * `webContents.print({ silent: true })` and cannot produce one at all; in a browser the
 * hand-off is to Chrome, so silence there needs `--kiosk-printing` on the till's
 * shortcut — a web page cannot dismiss that dialog by itself.
 */

/**
 * The till item shape widened with the optional deal metadata the category-token
 * expansion reads. Real runtime order items carry these fields — the punch
 * snapshot preserves them — same access the live recipe/stock guard uses.
 */
type TokenSourceItem = {
  name: string;
  quantity: number;
  price: number;
  total?: number;
  notes?: string;
  category?: string;
  dealItems?: string[];
  dealComponents?: { productName?: string; name: string; variant?: string; quantity: number }[];
};

/**
 * Resolve a deal component's catalog category from the LIVE editable catalog
 * (Active products only — the same set that can be sold at the till, so the
 * category always matches what the cashier grid shows). Exact name first,
 * then a fallback that strips a trailing "(Variant)" suffix, else 'General'.
 */
function categoryForComponent(productName: string): string {
  const catalog = catalogProductsSnapshot();
  const norm = (s: string) => s.trim().toLowerCase();
  const find = (n: string) => catalog.find((p) => norm(p.name) === norm(n));
  const exact = find(productName);
  if (exact) return exact.category || 'General';
  const base = productName.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (base && base !== productName) {
    const viaBase = find(base);
    if (viaBase) return viaBase.category || 'General';
  }
  return 'General';
}

/**
 * Expand an order's lines into category-token lines: EVERY regular product is
 * kept verbatim, while each DEAL line is itemized into its components and each
 * component lands under its OWN catalog category — the SAME category-wise
 * token the bill already prints for ordinary items. Deals with no itemized
 * components stay a single line in their own category (unchanged behaviour).
 */
export function expandCategoryTokenItems(items: TokenSourceItem[]): TokenSourceItem[] {
  const out: TokenSourceItem[] = [];
  for (const it of items) {
    const comps = it.dealComponents;
    if (comps && comps.length > 0) {
      for (const comp of comps) {
        const key = (comp.productName ?? comp.name ?? '').trim();
        if (!key) continue;
        out.push({
          name: comp.name || key,
          // Component qty × how many times the deal itself was added to the order.
          quantity: (Number(comp.quantity) || 1) * it.quantity,
          // Components carry no standalone price on the token — the deal is
          // billed as one line; the token only tells the kitchen what to make.
          price: 0,
          total: 0,
          category: categoryForComponent(key),
        });
      }
    } else {
      out.push({
        name: it.name,
        quantity: it.quantity,
        price: it.price,
        total: it.total,
        notes: it.notes,
        category: it.category,
      });
    }
  }
  return out;
}

function detectPrinterWidth(): number {
  if (typeof window === 'undefined') return 80;
  try {
    const stored = localStorage.getItem('printer-width-mm');
    if (stored === '80' || stored === '58') return Number(stored);
  } catch {}
  const ua = navigator.userAgent || '';
  if (/SPEEDX-?200/i.test(ua)) return 80;
  return 80;
}

/**
 * Detects the SPEEDX-200 printer type. Returns the width in mm.
 * Stores the detected width in localStorage for future use.
 */
export function detectAndStorePrinter(): number {
  const width = detectPrinterWidth();
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem('printer-width-mm', String(width)); } catch {}
  }
  return width;
}

/**
 * Print a node of the till's own UI — the receipt, or the stack of category tokens —
 * exactly as the third screen renders it. The page's stylesheets are copied into the
 * frame so the Tailwind classes resolve there (including the 90% root font), and a
 * `<base>` lets the hosted logo and QR images load from a blank document.
 *
 * Two shells, one document. Inside the Electron build the same markup is handed to
 * `webContents.print({ silent: true, deviceName })`, which is the only way a click can
 * reach paper with no dialog and no per-machine Chrome flag; a refused queue retries the
 * system default before giving up, because a popup on a till is worse than a slow ticket.
 * In a browser the document goes through the hidden iframe, as it always did.
 */
export async function printScreenNode(
  node: HTMLElement,
  title: string,
  paperWidthMm?: number,
  printerName?: string,
  /** Applied to this print document only, so the till's screen keeps its own font. */
  fontFamily?: string,
): Promise<void> {
  const widthMm = paperWidthMm ?? detectPrinterWidth();
  const styles = Array.from(document.styleSheets)
    .map((sheet) => {
      try {
        // Every `@media print` block is dropped on purpose. `app/globals.css` carries a
        // legacy receipt-isolation rule — `body > *:not(.receipt-template) { display: none
        // !important }`, plus blanket hides on any class containing "header"/"nav"/"button"
        // and `html, body { width: 80mm !important }`. Those exist to carve the receipt out
        // of the WHOLE page when the page itself is printed. Inside this document, which
        // already holds nothing but the ticket, the same rule hides the ticket: Windows got
        // a job, the printer fed paper, and nothing was drawn. The screen styles are what
        // the cashier is looking at, and this file's whole contract is that the two agree.
        const rules = Array.from(sheet.cssRules ?? []).filter((r) => !/^@media\s+print/i.test(r.cssText));
        return `<style>${rules.map((r) => r.cssText).join('\n')}</style>`;
      } catch {
        // A cross-origin sheet refuses `cssRules` — link it and let the frame fetch it.
        return sheet.href ? `<link rel="stylesheet" href="${sheet.href}">` : '';
      }
    })
    .join('\n');

  const html = [
    '<!DOCTYPE html><html><head><meta charset="utf-8">',
    `<base href="${window.location.origin}/">`,
    `<title>${title}</title>`,
    styles,
    '<style>',
    `@page { size: ${widthMm}mm auto; margin: 0; }`,
    'html, body { margin: 0; padding: 0; background: #fff; color: #000; }',
    `body { width: ${widthMm - 6}mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }`,
    fontFamily ? `body, body * { font-family: ${fontFamily} !important; }` : '',
    '</style></head><body>',
    node.outerHTML,
    '</body></html>',
  ].join('\n');

  // Pixels first inside the shell. The driver on this machine was measured throwing away
  // the page image Chromium hands it, so the only job that arrives looking like the third
  // screen — bold, rules, boxed category, logo, QR, and nothing extra — is one the printer
  // renders itself from ESC/POS raster.
  const image = await printImageOnDesktop({ html, title, widthMm, printerName });
  if (image) {
    if (image.ok) return;
    console.warn('[print] the printer refused the raster ticket:', image.error);
    return;
  }

  const desktop = await printOnDesktop({ html, title, widthMm, printerName });
  if (desktop) {
    if (desktop.ok) return;
    if (printerName) {
      const retry = await printOnDesktop({ html, title, widthMm });
      if (retry?.ok) return;
      console.warn('[print] desktop job refused by every queue:', desktop.error, retry?.error);
      return;
    }
    console.warn('[print] desktop job refused:', desktop.error);
    return;
  }

  await printViaHiddenIframeHTML(html);
}

/**
 * Fires the browser path on purpose: the same iframe + `print()` a real slip uses, so a
 * page that comes out of this proves the Windows queue and `--kiosk-printing` are both
 * working before an order is at stake. The markup comes from `testTicketHtml`, which is
 * the same builder the headless check asserts on.
 */
export function printTestTicket(name: string, widthMm: number, printerName?: string): Promise<void> {
  const host = document.createElement('div');
  host.innerHTML = testTicketHtml(name, widthMm);
  const node = host.firstElementChild;
  if (!(node instanceof HTMLElement)) return Promise.resolve();
  return printScreenNode(node, 'Test print', widthMm, printerName);
}

/**
 * Print via hidden iframe with custom HTML
 */
function printViaHiddenIframeHTML(html: string): Promise<void> {
  return new Promise((resolve) => {
    document.querySelectorAll('iframe[data-pos-print]').forEach((n) => n.remove());

    const iframe = document.createElement('iframe');
    iframe.setAttribute('data-pos-print', '1');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const cleanup = () => { try { iframe.remove(); } catch {} };

    iframe.onload = () => {
      const win = iframe.contentWindow;
      if (!win) { cleanup(); resolve(); return; }
      let printed = false;
      const doPrint = () => {
        if (printed) return;
        printed = true;
        try { win.focus(); win.print(); } catch {}
        setTimeout(cleanup, 2000);
        setTimeout(resolve, 2000);
      };
      win.addEventListener('afterprint', () => setTimeout(cleanup, 200));
      setTimeout(doPrint, 200);
    };

    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
    }
  });
}

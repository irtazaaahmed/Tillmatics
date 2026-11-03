/**
 * Kitchen printer routing.
 *
 * The till already expands an order into category-wise token lines
 * (`expandCategoryTokenItems` in components/cashier/direct-printer.ts) and printed
 * them as ONE job. This module decides which printer gets which of those categories,
 * so the owner can hang several printers off one till and split the menu between
 * them — kitchen, bar, grill.
 *
 * Kept free of React and of the DOM so the split is provable by a Node check, the
 * same rule that put `formatMoney` in pos-store and `toCsv` in csv-export.
 *
 * A web page cannot name a physical printer: `window.print()` always hands off to the
 * browser's current default. An UNBOUND station therefore still relies on the
 * operator's setup — one browser profile / kiosk shortcut per printer. A station with
 * a `device` skips that entirely and pays its own bytes straight to its own port.
 */

import type { SerialDeviceRef } from './serial-printers';

export interface PrinterStation {
  id: string;
  /** Shown on the till's print button and in Settings. */
  name: string;
  /** Thermal paper width in mm — what the single `printer-width-mm` key stored before. */
  widthMm: number;
  /**
   * Catalog category names this printer owns. EMPTY means "everything no other printer
   * claimed", which keeps the built-in single printer printing the whole order and
   * stops a second printer from silently orphaning a category nobody ticked.
   */
  categories: string[];
  /**
   * The Web Serial device this station prints to. Absent means the station still
   * prints through the browser's print dialog, exactly as before serial existed
   * here — so binding one printer never silently changes how another fires.
   */
  device?: SerialDeviceRef;
  /**
   * The Windows queue this station fires at inside the desktop shell
   * (`webContents.print({ deviceName })`). A browser cannot honour it — it has no way to
   * name a printer — so an unbound `device` and a set `printerName` simply means the
   * station follows the system default until it runs as the desktop app.
   */
  printerName?: string;
}

/** One printer, claiming nothing — today's behaviour, unchanged. */
export const DEFAULT_PRINTERS: PrinterStation[] = [
  { id: 'default', name: 'Kitchen printer', widthMm: 80, categories: [] },
];

/** A printer and the categories of the current order it should print. */
export interface PrinterBatch {
  printer: PrinterStation;
  categories: string[];
}

/**
 * Split `categories` (the order's token categories, in the order the till built them)
 * across the attached printers.
 *
 * Rules, in one place so the till and the check agree:
 *  • a printer claims a category by listing it; a category listed by two printers is
 *    printed by both, which is how a bar and a pass both get a drink line;
 *  • printers listing no categories take everything nobody claimed — so the default
 *    single printer still receives the whole order;
 *  • a printer with nothing to print is left out, so no empty job is fired;
 *  • an empty printer list falls back to `DEFAULT_PRINTERS`, because a till with no
 *    configured printer must keep printing exactly as it did before this existed.
 */
export function routeTokensToPrinters(
  categories: string[],
  printers: PrinterStation[] | undefined,
): PrinterBatch[] {
  const stations = printers && printers.length > 0 ? printers : DEFAULT_PRINTERS;
  const claimed = new Set(stations.flatMap((p) => p.categories));

  return stations
    .map((printer) => ({
      printer,
      categories:
        printer.categories.length > 0
          ? categories.filter((c) => printer.categories.includes(c))
          : categories.filter((c) => !claimed.has(c)),
    }))
    .filter((batch) => batch.categories.length > 0);
}

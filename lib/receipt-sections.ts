import { useEffect, useState } from 'react';

/**
 * Which parts a receipt shows — one switch per element, shared by the Settings
 * preview and the cashier's own slip so a switch flipped once changes both.
 *
 * The ids are the persisted shape of `pos:settings:receipt`, so they are kept
 * stable: `items`, `subtotal`, `tax`, `discount`, `total` and `payments` mean
 * exactly what they meant when there were nine switches. The three that used to
 * cover a whole region (`header`, `orderInfo`, `footer`) are gone from the list,
 * and a stored `false` for one of them is folded onto its children at read time.
 */

export type ReceiptSectionId =
  | 'logo'
  | 'businessName'
  | 'tagline'
  | 'invoice'
  | 'token'
  | 'customerInfo'
  | 'productHeader'
  | 'items'
  | 'subtotal'
  | 'tax'
  | 'deliveryFee'
  | 'discount'
  | 'total'
  | 'payments'
  | 'thankYou'
  | 'poweredBy'
  | 'fbrLogo'
  | 'qrCode';

/** Slip order — the Settings grid lists them in this order. `hint` is the small
 *  second line on each switch card: what actually disappears when it is off. */
export const RECEIPT_SECTIONS: { id: ReceiptSectionId; label: string; hint: string }[] = [
  { id: 'logo', label: 'Logo', hint: 'The image at the top of the slip' },
  { id: 'businessName', label: 'Business name', hint: 'Restaurant name under the logo' },
  { id: 'tagline', label: 'Tag line', hint: 'The line under the name' },
  { id: 'invoice', label: 'Invoice rows', hint: 'Invoice number, date, time, status' },
  { id: 'token', label: 'Token number', hint: 'The pickup number for the kitchen' },
  { id: 'customerInfo', label: 'Customer / table / rider', hint: 'Type, table, waiter, rider and address' },
  { id: 'productHeader', label: 'PRODUCT header row', hint: 'The column titles above the items' },
  { id: 'items', label: 'Items list', hint: 'Every ordered line with its notes' },
  { id: 'subtotal', label: 'Subtotal', hint: 'Sum before discount and tax' },
  { id: 'tax', label: 'Tax', hint: 'The GST rate and amount' },
  { id: 'deliveryFee', label: 'Delivery fee', hint: 'Only appears on delivery orders' },
  { id: 'discount', label: 'Discount', hint: 'Amount taken off, with its percentage' },
  { id: 'total', label: 'Total', hint: 'The grand total line' },
  { id: 'payments', label: 'Payment details', hint: 'Tender, received, change and credit' },
  { id: 'thankYou', label: 'Thank-you line', hint: 'The closing sentence to the guest' },
  { id: 'poweredBy', label: 'Powered-by line', hint: 'The software credit under it' },
  { id: 'fbrLogo', label: 'Payment mark', hint: 'Only prints the mark you upload in Brand identity' },
  { id: 'qrCode', label: 'QR scanner image', hint: 'Only prints the code you upload in Brand identity' },
];

export type ReceiptVisibility = Record<ReceiptSectionId, boolean>;

/** Off until the owner turns them on: the software credit, and the two footer
 *  images, which only have something to print once an image is uploaded. */
const OFF_BY_DEFAULT: ReceiptSectionId[] = ['poweredBy', 'fbrLogo', 'qrCode'];

const DEFAULT_RECEIPT_VISIBLE: ReceiptVisibility = RECEIPT_SECTIONS.reduce(
  (acc, { id }) => ({ ...acc, [id]: !OFF_BY_DEFAULT.includes(id) }),
  {} as ReceiptVisibility,
);

/** The retired region switches → the elements they used to cover. */
const LEGACY_CHILDREN: Record<string, ReceiptSectionId[]> = {
  header: ['logo', 'businessName', 'tagline'],
  orderInfo: ['invoice', 'token', 'customerInfo'],
  items: ['productHeader', 'items'],
  footer: ['thankYou', 'poweredBy', 'fbrLogo', 'qrCode'],
};

const RECEIPT_KEY = 'pos:settings:receipt';

/** Merge a stored blob over the defaults and fold any retired switch onto its
 *  children, so an owner who hid the old "Business header" still sees it hidden. */
export function resolveReceiptSections(
  stored: Record<string, unknown> | null,
): ReceiptVisibility {
  const next: ReceiptVisibility = { ...DEFAULT_RECEIPT_VISIBLE };
  if (!stored) return next;

  for (const { id } of RECEIPT_SECTIONS) {
    if (typeof stored[id] === 'boolean') next[id] = stored[id] as boolean;
  }
  for (const [legacy, children] of Object.entries(LEGACY_CHILDREN)) {
    if (stored[legacy] === false) children.forEach((id) => { next[id] = false; });
  }
  return next;
}

export function readReceiptSections(): ReceiptVisibility {
  if (typeof window === 'undefined') return DEFAULT_RECEIPT_VISIBLE;
  try {
    const raw = localStorage.getItem(RECEIPT_KEY);
    return resolveReceiptSections(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_RECEIPT_VISIBLE;
  }
}

const listeners = new Set<() => void>();

/** Persist + tell every open slip to repaint. Written wholesale, like the blob
 *  has always been. */
export function writeReceiptSections(next: ReceiptVisibility): void {
  try {
    localStorage.setItem(RECEIPT_KEY, JSON.stringify(next));
  } catch {
    /* private mode / quota — the toggle still works for this session */
  }
  listeners.forEach((notify) => notify());
}

/** Defaults on the first paint, the saved switches after mount — the same shape
 *  as `useBrand()`, for the same hydration reason. */
export function useReceiptSections(): ReceiptVisibility {
  const [visible, setVisible] = useState<ReceiptVisibility>(DEFAULT_RECEIPT_VISIBLE);

  useEffect(() => {
    const sync = () => setVisible(readReceiptSections());
    sync();
    listeners.add(sync);
    window.addEventListener('storage', sync);
    return () => {
      listeners.delete(sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return visible;
}

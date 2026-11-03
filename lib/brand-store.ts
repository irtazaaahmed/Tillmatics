import { useEffect, useState } from 'react';

/**
 * The restaurant's identity — the two strings that used to be typed into nine
 * different JSX files (`BROTHERS FOOD`, `"Halal Affordable Quality"`). They live
 * in the profile Settings ▸ General already writes; this is the read side.
 *
 * The key is unchanged (`pos:settings:profile`) so an owner's saved phone,
 * address and logos keep working. `cuisine` is the stored name for the tag line —
 * the field was relabelled, not migrated.
 */

const PROFILE_KEY = 'pos:settings:profile';

export interface Brand {
  name: string;
  tagline: string;
  logoLight: string;
  logoDark: string;
  /** The two footer images on the slip. Empty means "use the built-in mark". */
  paymentImage: string;
  qrImage: string;
}

/** What a fresh install shows — and what a blank/whitespace field falls back to. */
export const DEFAULT_BRAND: Brand = {
  name: 'Brothers Food',
  tagline: 'Halal Affordable Quality',
  logoLight: '',
  logoDark: '',
  paymentImage: '',
  qrImage: '',
};

type StoredProfile = {
  name?: string;
  cuisine?: string;
  logoLight?: string;
  logoDark?: string;
  paymentImage?: string;
  qrImage?: string;
};

const filled = (value: string | undefined, fallback: string) =>
  value && value.trim() ? value : fallback;

/** Read the saved profile, filling blanks with the defaults so a profile stored
 *  before the fields carried values still shows them. */
export function readBrand(): Brand {
  if (typeof window === 'undefined') return DEFAULT_BRAND;
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return DEFAULT_BRAND;
    const p = JSON.parse(raw) as StoredProfile;
    return {
      name: filled(p.name, DEFAULT_BRAND.name),
      tagline: filled(p.cuisine, DEFAULT_BRAND.tagline),
      logoLight: p.logoLight ?? '',
      logoDark: p.logoDark ?? '',
      paymentImage: p.paymentImage ?? '',
      qrImage: p.qrImage ?? '',
    };
  } catch {
    return DEFAULT_BRAND;
  }
}

/** Same fill-on-blank rule for the Settings form's own restore, which keeps the
 *  other profile fields (phone, address…) exactly as stored. */
export function withBrandDefaults<T extends { name?: string; cuisine?: string }>(p: T): T {
  return {
    ...p,
    name: filled(p.name, DEFAULT_BRAND.name),
    cuisine: filled(p.cuisine, DEFAULT_BRAND.tagline),
  };
}

const listeners = new Set<() => void>();

/** Called by Settings ▸ General after it saves, so open surfaces update without
 *  a reload. Cross-tab edits arrive through the `storage` event instead. */
export function notifyBrandChange(): void {
  listeners.forEach((notify) => notify());
}

/**
 * Defaults on the first paint, the stored profile after mount — deliberately not
 * a synchronous read, or server HTML and the client's localStorage would disagree
 * and React would flag a hydration mismatch on every branded surface.
 */
export function useBrand(): Brand {
  const [brand, setBrand] = useState<Brand>(DEFAULT_BRAND);

  useEffect(() => {
    const sync = () => setBrand(readBrand());
    sync();
    listeners.add(sync);
    window.addEventListener('storage', sync);
    return () => {
      listeners.delete(sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return brand;
}

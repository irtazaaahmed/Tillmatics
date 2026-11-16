'use client';

import { useState } from 'react';

type OrderType = 'dine-in' | 'takeaway' | 'delivery';

const DINE_MODE_STORAGE_KEY = 'dine-mode-preference';

/**
 * Hook to manage persistent dine mode preference
 * - Defaults to 'dine-in' on first load
 * - Remembers user's selection across sessions
 * - Can be reset to default
 */
export const useDineModePreference = () => {
  const [orderType, setOrderType] = useState<OrderType | null>(() => {
    if (typeof window === 'undefined') return null;
    const savedPreference = localStorage.getItem(DINE_MODE_STORAGE_KEY) as OrderType | null;
    // Default to 'dine-in' if nothing saved or invalid value
    return savedPreference && ['dine-in', 'takeaway', 'delivery'].includes(savedPreference)
      ? savedPreference
      : 'dine-in';
  });
  const [isLoaded] = useState(() => typeof window !== 'undefined');

  // Save to localStorage whenever preference changes
  const updatePreference = (newType: OrderType) => {
    setOrderType(newType);
    localStorage.setItem(DINE_MODE_STORAGE_KEY, newType);
  };

  // Reset to dine-in (for logout)
  const resetToDefault = () => {
    setOrderType('dine-in');
    localStorage.setItem(DINE_MODE_STORAGE_KEY, 'dine-in');
  };

  return {
    orderType,
    updatePreference,
    resetToDefault,
    isLoaded,
  };
};

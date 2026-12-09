'use client';

import { useEffect } from 'react';

export type ThemeChoice = 'light' | 'dark';
export const THEME_KEY = 'theme';

function applyLightTheme() {
  document.documentElement.classList.remove('dark');
  document.documentElement.classList.add('light');
  try {
    localStorage.setItem(THEME_KEY, 'light');
  } catch {
    // Light mode also works when browser storage is unavailable.
  }
}

export function ThemeSync() {
  useEffect(() => {
    applyLightTheme();
    window.addEventListener('storage', applyLightTheme);
    return () => window.removeEventListener('storage', applyLightTheme);
  }, []);
  return null;
}

export function useThemeChoice(): [
  ThemeChoice,
  (choice: ThemeChoice, origin?: { x: number; y: number }) => void,
] {
  return ['light', applyLightTheme];
}

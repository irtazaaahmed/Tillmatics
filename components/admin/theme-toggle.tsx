'use client';

import { Moon, Sun } from 'lucide-react';
import { useThemeChoice } from '@/hooks/useThemeChoice';

/**
 * The colour-scheme switch.
 *
 * It lives in the page header rather than inside one screen because the choice is
 * not a setting of that screen — it changes what every screen looks like, and the
 * header is the one surface that is on every screen.
 */
export default function ThemeToggle() {
  const [theme, apply] = useThemeChoice();
  const dark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        apply(dark ? 'light' : 'dark', {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
      }}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-pressed={dark}
      title={dark ? 'Dark mode — click for light' : 'Light mode — click for dark'}
      className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      {dark ? 'Light' : 'Dark'}
    </button>
  );
}

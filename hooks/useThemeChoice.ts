'use client';

import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

export type ThemeChoice = 'light' | 'dark';

export const THEME_KEY = 'theme';

/** How long the new scheme takes to spread across the page, in ms. */
const REVEAL_MS = 1200;

/**
 * The colour scheme, in the one place the app reads and writes it.
 *
 * Effective scheme = the saved override when there is one, otherwise the OS
 * preference. `apply` persists the choice and sets exactly the classes
 * `app/globals.css` responds to: `.dark` forces dark, `.light` pins light even on
 * a dark-scheme system (the media fallback is `:root:not(.light)`), so the scheme
 * is decided by the document element alone and a pre-paint script can do the same
 * thing before React loads.
 */
export function useThemeChoice(): [
  ThemeChoice,
  (choice: ThemeChoice, origin?: { x: number; y: number }) => void,
] {
  const [theme, setTheme] = useState<ThemeChoice>('light');

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      try {
        const saved = localStorage.getItem(THEME_KEY);
        if (saved === 'light' || saved === 'dark') {
          setTheme(saved);
          return;
        }
      } catch {
        /* private mode — fall through to the OS preference */
      }
      setTheme(mq.matches ? 'dark' : 'light');
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const apply = (choice: ThemeChoice, origin?: { x: number; y: number }) => {
    try {
      localStorage.setItem(THEME_KEY, choice);
    } catch {
      /* private mode — the session keeps working, it just won't persist */
    }
    const root = document.documentElement;
    const flip = () => {
      root.classList.toggle('dark', choice === 'dark');
      root.classList.toggle('light', choice === 'light');
      setTheme(choice);
    };

    /* Sunrise reveal: the old page stays as a snapshot while the new scheme
       is uncovered through a circle growing from the clicked point to the
       farthest corner. Without an origin (OS preference change), without the
       View Transitions API, or under reduced motion, the flip is instant. */
    if (
      !origin ||
      typeof document.startViewTransition !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      flip();
      return;
    }
    const transition = document.startViewTransition(() => {
      flushSync(flip);
    });
    transition.ready
      .then(() => {
        const radius = Math.hypot(
          Math.max(origin.x, window.innerWidth - origin.x),
          Math.max(origin.y, window.innerHeight - origin.y),
        );
        root.animate(
          {
            clipPath: [
              `circle(0px at ${origin.x}px ${origin.y}px)`,
              `circle(${radius}px at ${origin.x}px ${origin.y}px)`,
            ],
          },
          {
            duration: REVEAL_MS,
            easing: 'ease-in-out',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {
        /* transition was skipped — the flip itself already applied */
      });
  };

  return [theme, apply];
}

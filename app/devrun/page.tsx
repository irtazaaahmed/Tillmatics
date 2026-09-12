'use client';

import React, { useEffect } from 'react';

const APP_TAB_NAME = 'POS-ERP-APP';
const LAUNCHER_TAB_NAME = 'POS-ERP-LAUNCHER';

export default function DevRunPage() {
  useEffect(() => {
    const timer = setTimeout(() => {
      const appUrl = window.location.origin + '/';
      try {
        let oldLauncher: Window | null = null;
        try {
          oldLauncher = window.open('', LAUNCHER_TAB_NAME);
        } catch {
          oldLauncher = null;
        }

        try {
          window.name = LAUNCHER_TAB_NAME;
        } catch {
          /* ignore */
        }

        const appWin = window.open('', APP_TAB_NAME);
        if (appWin && !appWin.closed) {
          appWin.location.href = appUrl;
          try {
            appWin.focus();
          } catch {
            /* ignore */
          }
        } else {
          window.location.replace(appUrl);
          return;
        }

        if (oldLauncher && oldLauncher !== window && !oldLauncher.closed) {
          try {
            oldLauncher.location.replace('about:blank');
          } catch {
            /* ignore */
          }
          try {
            oldLauncher.close();
          } catch {
            /* ignore */
          }
        }

        try {
          window.close();
        } catch {
          /* ignore */
        }
      } catch {
        window.location.replace(appUrl);
      }
    }, 60);

    return () => clearTimeout(timer);
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-white">
      <p className="text-sm font-medium text-gray-500">
        Opening POS ERP…
        <span className="ml-1 text-gray-300">(close this tab if it stays open)</span>
      </p>
    </main>
  );
}

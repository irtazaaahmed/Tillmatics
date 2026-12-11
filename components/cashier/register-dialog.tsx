'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './register-dialog.module.css';

const subscribeMounted = () => () => {};
const clientMounted = () => true;
const serverMounted = () => false;

/** One canvas for opening, managing and closing a register; scales to small terminals. */
export function RegisterDialog({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  const [frame, setFrame] = useState({ width: 680, height: 720, scale: 1 });
  const panel = useRef<HTMLDivElement>(null);
  const mounted = useSyncExternalStore(subscribeMounted, clientMounted, serverMounted);
  useEffect(() => {
    if (!mounted) return;
    const resize = () => {
      const width = Math.max(640, Math.min(800, window.innerWidth / 2));
      const height = Math.max(640, window.innerHeight - 24);
      setFrame({ width, height, scale: Math.min(1, (window.innerWidth - 24) / width, (window.innerHeight - 24) / height) });
    };
    resize();
    window.addEventListener('resize', resize);
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => { window.removeEventListener('resize', resize); previous?.focus(); };
  }, [mounted]);
  if (!mounted) return null;
  return createPortal(
    <div className={styles.overlay} onClick={onClose} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
      if (event.key !== 'Tab') return;
      const items = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]');
      if (!items?.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) { event.preventDefault(); first.focus(); }
    }}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} className={styles.panel} style={{ width: frame.width, height: frame.height, transform: `scale(${frame.scale})` }} onClick={(event) => event.stopPropagation()}>
        {children}
      </div>
    </div>, document.body,
  );
}

'use client';

import React from 'react';
import { getCurrency } from '@/lib/pos-store';
import type { Product, Variant } from '@/components/cashier/cashier-types';

export const AccessibilitySettingsModal = React.memo(function AccessibilitySettingsModal({
  open,
  onClose,
  textScale,
  setTextScale,
  highContrast,
  setHighContrast,
  dyslexiaFont,
  setDyslexiaFont,
  reduceMotion,
  setReduceMotion,
  tabletMode,
  setTabletMode,
}: {
  open: boolean;
  onClose: () => void;
  textScale: 'small' | 'medium' | 'large';
  setTextScale: (s: 'small' | 'medium' | 'large') => void;
  highContrast: boolean;
  setHighContrast: (v: boolean) => void;
  dyslexiaFont: boolean;
  setDyslexiaFont: (v: boolean) => void;
  reduceMotion: boolean;
  setReduceMotion: (v: boolean) => void;
  tabletMode: boolean;
  setTabletMode: (v: boolean) => void;
}) {
  if (!open) return null;
  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-40" onClick={onClose} />
      <div
        className="fixed right-4 top-16 z-50 w-80 max-w-[calc(100vw-2rem)] bg-white rounded-lg shadow-2xl overflow-hidden"
        style={{ zoom: 0.93 }}
      >
        <div className="flex items-center justify-between px-4 py-[15px] bg-black text-white">
          <h2 className="font-bold text-[14px] ml-[4px]">Accessibility Settings</h2>
        </div>

        <div className="p-4">
          <div>
            <p className="text-[10px] font-bold tracking-wide text-gray-400 uppercase mb-2">Text Scale</p>
            <div className="flex bg-gray-100 rounded-lg p-1">
              {(['small', 'medium', 'large'] as const).map((scale) => (
                <button
                  key={scale}
                  onClick={() => setTextScale(scale)}
                  className={`flex-1 py-1.5 rounded-lg text-[12px] font-semibold capitalize transition-colors ${
                    textScale === scale ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  {scale}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 border-t border-gray-200 pt-2 space-y-1">
            {(
              [
                { label: 'High Contrast Mode', value: highContrast, set: setHighContrast },
                { label: 'Dyslexia-Friendly Font', value: dyslexiaFont, set: setDyslexiaFont },
                { label: 'Reduce Interface Motion', value: reduceMotion, set: setReduceMotion },
                { label: 'Turn On Tablet Mode', value: tabletMode, set: setTabletMode },
              ] as const
            ).map(({ label, value, set }) => (
              <div key={label} className="flex items-center justify-between py-2">
                <span className="text-[12px] font-semibold text-gray-900">{label}</span>
                <button
                  role="switch"
                  aria-checked={value}
                  aria-label={label}
                  onClick={() => set(!value)}
                  className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none ${
                    value ? 'bg-black' : 'bg-gray-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-sm transition duration-200 ease-in-out ${
                      value ? 'translate-x-3.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
});

const SHORTCUTS = [
  { key: '/', label: 'Focus product search' },
  { key: 'F2', label: 'Proceed to payment' },
  { key: 'F3', label: 'Hold current order' },
  { key: 'F4', label: 'Apply discount' },
  { key: 'F6', label: 'Open held orders' },
  { key: 'F7', label: 'Open order history' },
  { key: 'F8', label: 'Print receipt slip' },
  { key: 'F9', label: 'Print kitchen token' },
  { key: 'Alt + 1 / 2 / 3', label: 'Switch Dine-in / Takeaway / Delivery' },
  { key: 'Alt + A / B', label: 'Toggle Alerts / Live Order Buzzer' },
  { key: 'Alt + S', label: 'Open Shift & Cash Drawer' },
  { key: 'Alt + C', label: 'Clear current cart' },
  { key: '?', label: 'Open / close shortcuts guide' },
  { key: 'Esc', label: 'Close any open popup or drawer' },
];

export const CashierShortcutsModal = React.memo(function CashierShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="flex h-[min(770px,88vh)] w-full max-w-md flex-col overflow-hidden rounded-lg bg-white shadow-2xl"
        style={{ zoom: 0.93 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between bg-black px-4 py-3.5 text-white">
          <div>
            <h3 className="text-sm font-bold text-white">Keyboard Shortcuts</h3>
            <p className="text-[11px] text-white/60">Quick keys for fast till operations</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white transition-colors"
            aria-label="Close shortcuts"
          >
            &times;
          </button>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-gray-100 px-4 py-2 text-xs">
          {SHORTCUTS.map((item) => (
            <div key={item.key} className="flex items-center justify-between py-2">
              <span className="text-gray-700">{item.label}</span>
              <kbd className="rounded border border-gray-300 bg-gray-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-gray-900">
                {item.key}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});

export const VariantSelectionModal = React.memo(function VariantSelectionModal({
  product,
  onClose,
  onSelectVariant,
}: {
  product: Product | null;
  onClose: () => void;
  onSelectVariant: (product: Product, variant: Variant) => void;
}) {
  if (!product) return null;
  const currencySymbol = getCurrency().symbol;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-sm rounded-lg bg-white shadow-2xl overflow-hidden"
        style={{ zoom: 0.93 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between bg-black px-4 py-3">
          <div>
            <h3 className="text-sm font-bold text-white">{product.name}</h3>
            <p className="text-[11px] text-white/60">Select a size to add</p>
          </div>
          <button
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white transition-colors"
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        <div className="p-4 space-y-2">
          {product.variants?.map((variant) => (
            <button
              key={variant.label}
              onClick={() => onSelectVariant(product, variant)}
              className="flex w-full items-center justify-between rounded-lg border border-gray-200 px-4 py-3 text-left transition-colors hover:border-black hover:bg-gray-50"
            >
              <span className="text-sm font-semibold text-gray-900">{variant.label}</span>
              <span className="rounded-full bg-black px-3 py-1 text-xs font-bold text-white">
                {currencySymbol} {variant.price}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
});

'use client';

import React, { useEffect, useState } from 'react';
import { Delete, X } from 'lucide-react';

export interface NumpadModalProps {
  open: boolean;
  title: string;
  initial?: string;
  decimal?: boolean;
  onConfirm: (value: string) => void;
  onClose: () => void;
}

/** Touch keypad for till numeric entry (quantity, tendered cash). */
export default function NumpadModal({ open, title, initial = '', decimal = false, onConfirm, onClose }: NumpadModalProps) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    if (open) setValue(initial);
  }, [open, initial]);
  if (!open) return null;

  const press = (k: string) => {
    if (k === 'del') setValue((v) => v.slice(0, -1));
    else if (k === '.') {
      if (decimal) setValue((v) => (v.includes('.') ? v : `${v || '0'}.`));
    } else setValue((v) => (v === '0' ? k : v + k).slice(0, 12));
  };

  const keyCls =
    'h-14 rounded-xl border border-gray-200 bg-white text-lg font-bold text-gray-900 shadow-sm transition-all hover:bg-gray-50 active:scale-95 flex items-center justify-center';

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="w-full max-w-xs rounded-2xl bg-white p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-gray-900">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close keypad" className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mb-3 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-right text-xl font-bold tabular-nums text-gray-900">
          {value || '0'}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
            <button key={k} type="button" className={keyCls} onClick={() => press(k)}>{k}</button>
          ))}
          <button type="button" className={keyCls} onClick={() => press('.')}>{decimal ? '.' : '·'}</button>
          <button type="button" className={keyCls} onClick={() => press('0')}>0</button>
          <button type="button" className={keyCls} onClick={() => press('del')} aria-label="Backspace">
            <Delete className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-gray-300 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50">Cancel</button>
          <button type="button" onClick={() => onConfirm(value)} className="rounded-xl bg-black py-2.5 text-sm font-bold text-white hover:bg-gray-800">OK</button>
        </div>
      </div>
    </div>
  );
}

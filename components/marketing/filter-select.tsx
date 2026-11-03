// Shared detached dropdown for the Marketing screens.
//
// Copied from the Stock Levels / Suppliers toolbar filter rather than using a
// native <select>, which the OS paints as a solid blue block on this app's
// platform. Small on purpose: label + list, nothing else.
'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export function FilterSelect({
  value,
  options,
  onChange,
  width = 'min-w-[9rem]',
}: {
  value: string;
  options: { key: string; label: string }[];
  onChange: (key: string) => void;
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const current = options.find((o) => o.key === value);
  return (
    <div className={`relative ${width}`} ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative w-full min-w-0 appearance-none rounded-lg border border-gray-200 bg-white py-[8px] pl-3 pr-9 text-left text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
      >
        {current?.label ?? value}
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg [&::-webkit-scrollbar]:hidden">
          {options.map((o) => (
            <button
              key={o.key}
              type="button"
              onClick={() => {
                onChange(o.key);
                setOpen(false);
              }}
              className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                value === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

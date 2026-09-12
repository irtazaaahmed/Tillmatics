import type { SVGProps } from 'react';

/**
 * "Goods received" glyph — an item dropping into an open inbox/carton.
 * Rendered as an inline SVG (not a network-fetched PNG) so it paints
 * instantly with zero request latency, exactly like the sibling Wallet
 * and Receipt icons. Uses `currentColor` so it inherits the button's
 * `text-black`, and accepts the same className/props for sizing.
 */
export function ReceiveInboxIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      {/* Downward arrow — the goods being received into the box */}
      <path d="M232 56a24 24 0 0 1 48 0v140h56a12 12 0 0 1 9 20l-80 92a12 12 0 0 1-18 0l-80-92a12 12 0 0 1 9-20h56z" />
      {/* Open inbox / carton */}
      <path d="M56 300h112l32 72h112l32-72h112v120a28 28 0 0 1-28 28H84a28 28 0 0 1-28-28z" />
    </svg>
  );
}

import type { SVGProps } from 'react';

/**
 * Filled receipt / bill glyph matching the user-supplied icon exactly:
 * a paper slip with torn zigzag top and bottom edges and three rounded
 * text lines (a short one on top, two longer ones below).
 * Uses `currentColor` + `evenodd` so the line cut-outs stay transparent
 * and the icon inherits whatever text color the button sets.
 */
export function ReceiptIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M64 24 L112 52 L160 24 L208 52 L256 24 L304 52 L352 24 L400 52 L448 24
           L448 488 L400 460 L352 488 L304 460 L256 488 L208 460 L160 488 L112 460 L64 488 Z
           M138 168 h132 a13 13 0 0 1 0 26 h-132 a13 13 0 0 1 0 -26 z
           M138 240 h236 a13 13 0 0 1 0 26 h-236 a13 13 0 0 1 0 -26 z
           M138 312 h236 a13 13 0 0 1 0 26 h-236 a13 13 0 0 1 0 -26 z"
      />
    </svg>
  );
}

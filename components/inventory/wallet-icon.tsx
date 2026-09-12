import type { SVGProps } from 'react';

export function WalletIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      {/* Folded flap over the top-left of the wallet */}
      <path d="M82 112h296a8 8 0 0 0 3-15L263 6a40 40 0 0 0-33-1L79 97a8 8 0 0 0 3 15z" />
      {/* Wallet body with a notch on the right for the card slot */}
      <path d="M440 128H24a8 8 0 0 0-8 8v304a48 48 0 0 0 48 48h376a48 48 0 0 0 48-48v-52a8 8 0 0 0-8-8H376a72 72 0 0 1 0-144h104a8 8 0 0 0 8-8v-52a48 48 0 0 0-48-48z" />
      {/* Card / coin slot on the right edge */}
      <path d="M496 288H376a40 40 0 0 0 0 80h120a16 16 0 0 0 16-16v-48a16 16 0 0 0-16-16z" />
    </svg>
  );
}

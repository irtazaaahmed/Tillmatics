import type { SVGProps } from 'react';

export function PreviewEyeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      {/* Corner brackets */}
      <path d="M20 156a20 20 0 0 1-20-20V96a56 56 0 0 1 56-56h40a20 20 0 0 1 0 40H56a16 16 0 0 0-16 16v40a20 20 0 0 1-20 20z" />
      <path d="M492 156a20 20 0 0 1-20-20V96a16 16 0 0 0-16-16h-40a20 20 0 0 1 0-40h40a56 56 0 0 1 56 56v40a20 20 0 0 1-20 20z" />
      <path d="M96 472H56a56 56 0 0 1-56-56v-40a20 20 0 0 1 40 0v40a16 16 0 0 0 16 16h40a20 20 0 0 1 0 40z" />
      <path d="M456 472h-40a20 20 0 0 1 0-40h40a16 16 0 0 0 16-16v-40a20 20 0 0 1 40 0v40a56 56 0 0 1-56 56z" />
      {/* Eye with hollow pupil */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M256 128c-84 0-152 58-168 128 16 70 84 128 168 128s152-58 168-128c-16-70-84-128-168-128zm0 192a64 64 0 1 1 0-128 64 64 0 0 1 0 128z"
      />
    </svg>
  );
}

import type { SVGProps } from 'react';

/**
 * Filled gear traced out of the supplied settings PNG: the silhouette was
 * ray-cast from the source pixels and simplified to 89 points, which still
 * reproduces 99.65% of them (guarded by __tests__/settings-gear-icon.check.mjs).
 * `currentColor` + `evenodd` keep the hub transparent so the glyph inherits
 * whatever text colour the button sets.
 */
const GEAR_D =
  'M256 33.3L280.4 33.3L289 35.1L295 42.9L307.4 94.3L322 99.5L333.5 105.6L336.4 105.6L376.1 81.3L383.1 80.3L389.9 83L430.8 124.8L431.7 130.1L430.8 134.8L406.4 175.6L406.4 178.5L412.5 190L416.9 203.7L419.6 205.6L469.1 217L476.9 223L478.7 231.6L478.7 280.4L476.9 289L469.1 295L417.7 307.4L412.5 322L406.4 333.5L406.3 335.5L430.8 375.6L431.7 381.9L428.2 389.9L396 422.1L386.4 429.8L377.2 430L336.4 405.6L329.8 409L327.3 408.9L320 413.3L308.3 416.9L306.4 419.6L297.8 454.6L297.7 458.6L293.2 472.5L287.2 477.8L270.1 478.7L231.6 478.7L223 476.9L217 469.1L204.6 417.7L190 412.5L176.9 405.6L135.9 429.9L127.3 429.9L123.9 428.2L83.8 388.1L82.1 384.7L83 374.4L106.4 335.5L99.5 322L95.1 308.3L92.4 306.4L42.9 295L35.1 289L33.3 280.4L33.3 231.6L35.1 223L42.9 217L94.3 204.6L99.5 190L104.7 180.2L78.6 136.3L77.8 126.5L80.3 123L80.4 121.2L117.8 83.8L124.8 80.4L129.6 80.4L137.6 83.8L174 106.5L176.9 106.4L190 99.5L203.7 95.1L205.6 92.4L214.2 57.4L214.3 53.4L218.8 39.5L224.8 34.2L255.5 33.3ZM347.4 256A91.4 91.4 0 1 0 164.6 256A91.4 91.4 0 1 0 347.4 256Z';

export function SettingsGearIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <path fillRule="evenodd" clipRule="evenodd" d={GEAR_D} />
    </svg>
  );
}

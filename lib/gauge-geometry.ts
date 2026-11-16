/**
 * Geometry for the Overview margin gauge, kept out of the `.tsx` so a check can run the
 * trig and the fill thresholds directly — the component should only map these to SVG.
 *
 * The sweep is the upper half of a circle: value 0 sits at the left end (180°) and 100 at
 * the right (0°), so the angle falls as the value rises.
 */

export const GAUGE = {
  cx: 100,
  cy: 104,
  segments: 20,
  pillInner: 66,
  pillOuter: 92,
  needleLength: 62,
  needleHalfWidth: 4.5,
  tickRadius: 52,
  ticks: [0, 25, 50, 75, 100],
} as const;

/** Half-widths of one capsule: slim where it meets the pivot, fuller at the rim. */
export const CAPSULE = {
  innerHalf: 3.5,
  outerHalf: 5.5,
} as const;

export type Point = { x: number; y: number };

/** A percentage is only meaningful inside 0-100; a loss or a missing window pins the needle at 0. */
export function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

/** Degrees for a value on the sweep — 0 → 180° (left), 50 → 90° (up), 100 → 0° (right). */
export function angleFor(value: number): number {
  return 180 - clampPercent(value) * 1.8;
}

/** A point at `deg` on a circle of radius `r` about the pivot. SVG's y axis runs down, hence the minus. */
export function pointAt(deg: number, r: number): Point {
  const rad = (deg * Math.PI) / 180;
  return { x: GAUGE.cx + r * Math.cos(rad), y: GAUGE.cy - r * Math.sin(rad) };
}

/**
 * One radial capsule: its centre angle, its two ends, the value band it stands for, and
 * the path that draws it. The path is written in the pivot's own frame pointing straight
 * up — a stroked line cannot taper, so it is a filled shape: two straight sides, a wide
 * rounded cap at the rim and a slim one at the pivot — then spun into place by `rotate`.
 */
export function pillAt(index: number) {
  const step = 100 / GAUGE.segments;
  const deg = 180 - (index + 0.5) * (180 / GAUGE.segments);
  const ri = CAPSULE.innerHalf;
  const ro = CAPSULE.outerHalf;
  return {
    deg,
    from: index * step,
    to: (index + 1) * step,
    inner: pointAt(deg, GAUGE.pillInner),
    outer: pointAt(deg, GAUGE.pillOuter),
    d: [
      `M ${-ri} ${-GAUGE.pillInner}`,
      `L ${-ro} ${-GAUGE.pillOuter}`,
      `A ${ro} ${ro} 0 0 1 ${ro} ${-GAUGE.pillOuter}`,
      `L ${ri} ${-GAUGE.pillInner}`,
      `A ${ri} ${ri} 0 0 1 ${-ri} ${-GAUGE.pillInner}`,
      'Z',
    ].join(' '),
    /** Canonical pill points up (90°), so the turn to its slot is the difference. */
    rotate: 90 - deg,
  };
}

/** A pill paints once the value passes its midpoint, so 50 lights exactly half of them. */
export function isPillFilled(index: number, value: number): boolean {
  const step = 100 / GAUGE.segments;
  return clampPercent(value) >= (index + 0.5) * step;
}

/** The needle as three points: tip first, then the two shoulders straddling the pivot. */
export function needlePoints(value: number): Point[] {
  const deg = angleFor(value);
  return [
    pointAt(deg, GAUGE.needleLength),
    pointAt(deg + 90, GAUGE.needleHalfWidth),
    pointAt(deg - 90, GAUGE.needleHalfWidth),
  ];
}

/**
 * The 270° dial: 30 capsules on a 9° pitch, the gap centred straight down, the value printed
 * inside the ring. No needle and no numbered ticks — the readout is the centre text. Proportions
 * are measured off the high-resolution reference picture (1024x794): 30 pills on a 9.05° pitch,
 * a 269° sweep with the gap centred at exactly 270° (straight down), painted annulus 324→411 —
 * ratio 0.789, length 0.211 and width 0.101 of the outer radius, L/W 2.03, area/bbox 0.896 and
 * 2.51° of daylight between pills.
 *
 * `rInner`/`rOuter` ARE the painted edges: the shape is a filled path, not a stroked line,
 * because a line cannot round one end and square the other. The capsule tapers — `hubHalf` at the
 * lower (pivot) side, `rimHalf` at the upper — and the rim face takes `rimRadius` corners, the
 * value that rendered this app's `rounded-md` (3.2256px through `--radius: 0.28rem × 0.8` at
 * `html{font-size:90%}`) when the box was 260px. Since then the capsules have been held in PIXELS
 * while the ring grew, so each constant is the old units times 280/300 and the corners now render
 * 3.47px — 0.24px rounder than the token.
 *
 * `cx`/`cy` is the pivot the component translates by, and `cy` is not the half-circle gauge's 104:
 * a 270° ring leaves its 90° opening at the bottom, so its painted bounding box sits above the
 * `cx`/`cy` is the pivot — the circle's centre — that the component translates by. The component's
 * viewBox is sized to a FIXED 283.3 x 238.3px box (`-8.8651 21.649 217.7302 183.1454`), anchored so
 * the ring's apex is flush with the top edge and 24px of air sits under it — that is what lifts the
 * circle inside a square that may not grow, and it has cost 9.8% of the ring (255.7px across, from
 * 283.45px; each 12px of lift is 4.75%). The pivot therefore sits 6.625 viewBox units BELOW the
 * box's centre, which the readout's `translate-y` (8.6px) must mirror. Centring the circle and
 * centring its bounding box are mutually exclusive on a 270° arc. The dial is self-contained: it
 * uses neither the half-circle gauge's pivot nor its `pointAt`.
 */
export const DIAL = {
  segments: 30,
  cx: 100,
  cy: 119.847,
  rInner: 77.4,
  rOuter: 98.25,
  /** Half-widths at each end. The hub's is also its cap's radius. Held in px, not units, since
   *  the 300px box: 5 and 6 at the old 280px box, scaled by 280/300 so the capsules did not grow
   *  when the ring did. */
  hubHalf: 4.6667,
  rimHalf: 5.6,
  /** Corner radius at the rim end — `rounded-md` in SVG units, likewise px-held. */
  rimRadius: 2.408,
  /** Value 0 sits at 225° (lower-left), 100 at -45° (lower-right): a 270° sweep. */
  startDeg: 225,
  sweepDeg: 270,
} as const;

/** Degrees for a value on the dial's sweep — 0 → 225°, 50 → 90° (up), 100 → -45°. */
export function dialAngleFor(value: number): number {
  return DIAL.startDeg - clampPercent(value) * (DIAL.sweepDeg / 100);
}

/**
 * One capsule as its centre angle, the value band it stands for, the turn that puts it in its
 * slot, and the path that draws it — written in the pivot's frame pointing straight up, like the
 * half-circle gauge's tapered capsule, then spun into place by `rotate`.
 */
export function dialPillAt(index: number) {
  const step = 100 / DIAL.segments;
  const deg = dialAngleFor((index + 0.5) * step);
  const hw = DIAL.hubHalf;
  const rw = DIAL.rimHalf;
  const rr = DIAL.rimRadius;
  const hub = DIAL.rInner + hw; // where the slanting sides begin, above the hub cap's apex
  const rim = DIAL.rOuter - rr; // where they end, before the rim corners
  return {
    deg,
    from: index * step,
    to: (index + 1) * step,
    /** Canonical pill points up (90°), so the turn to its slot is the difference. */
    rotate: 90 - deg,
    d: [
      `M ${-hw} ${-hub}`,
      `L ${-rw} ${-rim}`,
      `Q ${-rw} ${-DIAL.rOuter} ${-(rw - rr)} ${-DIAL.rOuter}`,
      `L ${rw - rr} ${-DIAL.rOuter}`,
      `Q ${rw} ${-DIAL.rOuter} ${rw} ${-rim}`,
      `L ${hw} ${-hub}`,
      `A ${hw} ${hw} 0 0 1 ${-hw} ${-hub}`,
      'Z',
    ].join(' '),
  };
}

/** A capsule lights once the value passes its midpoint, so 50 lights exactly half of them. */
export function isDialFilled(index: number, value: number): boolean {
  return clampPercent(value) >= (index + 0.5) * (100 / DIAL.segments);
}

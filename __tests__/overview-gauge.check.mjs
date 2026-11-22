// Runnable check for the Overview margin gauge's geometry.
//   node --experimental-strip-types __tests__/overview-gauge.check.mjs
// The gauge is hand-plotted SVG, so nothing in the app proves the sweep runs the right
// way, that half the pills light at 50, or that the pills stay inside the viewBox. These
// expectations are written as data and drive the real module, not a re-derivation of it.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  ARC,
  CAPSULE,
  DIAL,
  GAUGE,
  PAY,
  angleFor,
  arcSectorPath,
  clampPercent,
  dialAngleFor,
  dialPillAt,
  isDialFilled,
  isPillFilled,
  needlePoints,
  paySegmentPath,
  pillAt,
  pointAt,
} = await import('../lib/gauge-geometry.ts');

const near = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: got ${actual}, want ${expected}`);

// 1. A percentage only means something inside 0-100, and a missing window is not a number.
assert.deepEqual(
  [-20, 0, 50, 100, 120, Number.NaN].map(clampPercent),
  [0, 0, 50, 100, 100, 0],
  'clampPercent ladder',
);

// 2. The sweep: 0 at the left end, 50 at the top, 100 at the right.
assert.deepEqual(
  [0, 25, 50, 75, 100].map(angleFor),
  [180, 135, 90, 45, 0],
  'angleFor ticks',
);

// 3. The pivot-relative points, on the three landmark angles.
const left = pointAt(180, 62);
const up = pointAt(90, 62);
const right = pointAt(0, 62);
near(left.x, GAUGE.cx - 62, '180° lands left of the pivot');
near(left.y, GAUGE.cy, '180° sits on the pivot line');
near(up.x, GAUGE.cx, '90° is dead centre');
near(up.y, GAUGE.cy - 62, '90° is above the pivot, not below');
near(right.x, GAUGE.cx + 62, '0° lands right of the pivot');

// 4. The pills tile the whole sweep in 5-point bands, first at the left.
const pills = Array.from({ length: GAUGE.segments }, (_, i) => pillAt(i));
near(pills[0].deg, 175.5, 'first pill centre');
near(pills.at(-1).deg, 4.5, 'last pill centre');
assert.deepEqual([pills[0].from, pills[0].to, pills.at(-1).from, pills.at(-1).to], [0, 5, 95, 100], 'pill bands');
// The canonical capsule points up, so the turn to its slot is 90° minus the slot angle.
near(pills[0].rotate, -85.5, 'first pill turn');
near(pills.at(-1).rotate, 85.5, 'last pill turn');

// 4b. Each capsule is slimmer at the pivot end than at the rim. Read the cap radii back out
// of the path the module actually produces — rim cap first, pivot cap last — rather than
// rebuilding the string here, which would pass even if the two were swapped.
assert.ok(CAPSULE.innerHalf < CAPSULE.outerHalf, 'taper direction');
assert.ok(pills[0].d.endsWith('Z'), 'capsule path is closed');
const capRadii = pills[0].d
  .split(' A ')
  .slice(1)
  .map((seg) => Number(seg.split(' ')[0]));
assert.deepEqual(capRadii, [CAPSULE.outerHalf, CAPSULE.innerHalf], 'the rim cap is the wider one');

// 5. Half the pills light at 50 — the fill rule is the pill's midpoint, not its far edge.
const lit = (v) => pills.filter((_, i) => isPillFilled(i, v)).length;
assert.deepEqual(
  [-10, 0, 2.5, 50, 100, 1000].map(lit),
  [0, 0, 1, 10, 20, 20],
  'filled pill count',
);

// 6. The needle points where the value says, tip first.
for (const [value, [x, y]] of [[0, [GAUGE.cx - 62, GAUGE.cy]], [50, [GAUGE.cx, GAUGE.cy - 62]], [100, [GAUGE.cx + 62, GAUGE.cy]]]) {
  const [tip] = needlePoints(value);
  near(tip.x, x, `needle ${value} tip x`);
  near(tip.y, y, `needle ${value} tip y`);
}

// 7. Nothing may be clipped: every capsule endpoint, grown by the wider of the two caps,
//    and the needle tip must stay inside the 200x118 box.
const xs = pills.flatMap((p) => [p.inner.x, p.outer.x]);
const ys = pills.flatMap((p) => [p.inner.y, p.outer.y]);
const reach = CAPSULE.outerHalf;
assert.ok(Math.min(...xs) - reach >= 0, `left edge clear (${Math.min(...xs).toFixed(2)})`);
assert.ok(Math.max(...xs) + reach <= 200, `right edge clear (${Math.max(...xs).toFixed(2)})`);
assert.ok(Math.min(...ys) - reach >= 0, `top edge clear (${Math.min(...ys).toFixed(2)})`);
assert.ok(Math.max(...ys) + reach <= 118, `bottom edge clear (${Math.max(...ys).toFixed(2)})`);
for (const v of [0, 50, 100]) {
  const [tip] = needlePoints(v);
  assert.ok(tip.x >= 0 && tip.x <= 200 && tip.y >= 0 && tip.y <= 118, `needle ${v} inside the box`);
}

console.log('overview-gauge: 20 tapered capsules, sweep 180°→0°, all assertions passed');

/* ─────────────────────────── the 270° dial ─────────────────────────── */

// 8. The dial's sweep, as data: 0 at lower-left, 50 straight up, 100 at lower-right, and a
//    loss or a missing window pins it at 0 rather than running backwards.
assert.deepEqual(
  [-30, 0, 25, 50, 75, 100, 140].map(dialAngleFor),
  [225, 225, 157.5, 90, 22.5, -45, -45],
  'dial angles',
);

// 9. 30 capsules at the measured 9° pitch tile the sweep in 100/30 bands, first at lower-left.
const dialPills = Array.from({ length: DIAL.segments }, (_, i) => dialPillAt(i));
assert.equal(dialPills.length, 30, 'segment count');
near(dialPills[0].deg, 220.5, 'first capsule centre');
near(dialPills.at(-1).deg, -40.5, 'last capsule centre');
near(dialPills[1].deg - dialPills[0].deg, -9, 'pitch between capsules');
assert.deepEqual(
  [dialPills[0].from, dialPills[0].to, dialPills.at(-1).from, dialPills.at(-1).to].map((n) => +n.toFixed(4)),
  [0, +(100 / 30).toFixed(4), +((29 * 100) / 30).toFixed(4), 100],
  'capsules cover 0-100 with no overlap or gap',
);

// 10. The 90° gap is at the BOTTOM, not wherever the maths leaves it: the capsule nearest
//     straight down sits 49.5° away, so nothing paints inside the gap.
const angDist = (a, b) => Math.abs((((a - b + 540) % 360) - 180));
const nearestToDown = Math.min(...dialPills.map((p) => angDist(p.deg, -90)));
near(nearestToDown, 49.5, 'closest capsule to straight down');
assert.equal(DIAL.sweepDeg + 90, 360, 'sweep plus the bottom gap is a full turn');

// 11. Half the capsules light at 50, none at 0 or below, all at 100 and above.
const dialLit = (v) => dialPills.filter((_, i) => isDialFilled(i, v)).length;
assert.deepEqual([-10, 0, 2, 50, 100, 1000].map(dialLit), [0, 0, 1, 15, 30, 30], 'lit capsule count');

// 12. The box is FIXED at 283.3 x 238.3px, so lifting the circle inside it means scaling the
//     circle down: the apex stays anchored to the top edge and 24px of air opens under it (12px
//     on the first lift, doubled on the repeat). VB/BOX must match the viewBox string and the box
//     class in DialArc.
const VB = { x: -8.8651, y: 21.649, w: 217.7302, h: 183.1454 };
const BOX = { w: 283.3, h: 238.3 };
const SCALE = Math.min(BOX.w / VB.w, BOX.h / VB.h);
//     Read the painted vertices back out of the paths the module produces (Q control points
//     skipped, since the curve stays inside them), spun by each pill's own rotate about the pivot.
const vertices = (p) =>
  p.d
    .split(/(?=[MLQAZ])/)
    .map((s) => s.trim())
    .filter(Boolean)
    .flatMap((s) => {
      const n = s.slice(1).trim().split(/[\s,]+/).map(Number);
      if (s[0] === 'Q' || s[0] === 'A') return [[n[n.length - 2], n[n.length - 1]]]; // endpoint only
      if (s[0] === 'Z') return [];
      return [[n[0], n[1]]];
    });
const placed = dialPills.flatMap((p) => {
  const rad = (p.rotate * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return vertices(p).map(([x, y]) => [DIAL.cx + (x * cos - y * sin), DIAL.cy + (x * sin + y * cos)]);
});
const vxs = placed.map(([x]) => x);
const vys = placed.map(([, y]) => y);
assert.ok(Math.min(...vxs) >= VB.x - 0.001 && Math.max(...vxs) <= VB.x + VB.w + 0.001, `x extent ${Math.min(...vxs).toFixed(3)}..${Math.max(...vxs).toFixed(3)} inside ${VB.x}..${(VB.x + VB.w).toFixed(3)}`);
assert.ok(Math.min(...vys) >= VB.y - 0.001 && Math.max(...vys) <= VB.y + VB.h + 0.001, `y extent ${Math.min(...vys).toFixed(3)}..${Math.max(...vys).toFixed(3)} inside ${VB.y}..${(VB.y + VB.h).toFixed(3)}`);
// Centred horizontally on the ring's axis, and anchored by its apex to the top of the box — that
// anchor is the whole of "move it up" when the square itself may not grow.
assert.ok(Math.abs(VB.x + VB.w / 2 - DIAL.cx) < 0.001, 'pivot x at the box centre');
assert.ok(Math.abs(Math.min(...vys) - VB.y) < 0.001, 'apex flush with the top of the box');
// The ring no longer fills the box width: 13.88px of air each side, 24px under it.
const sideAir = (VB.w - (Math.max(...vxs) - Math.min(...vxs))) / 2;
assert.ok(Math.abs(sideAir * SCALE - 13.88) < 0.05, `side air ${(sideAir * SCALE).toFixed(2)}px`);
// The pivot is 6.625 units below the box's centre, so the readout must carry that offset.
const pivotBelowCentre = DIAL.cy - (VB.y + VB.h / 2);
assert.ok(Math.abs(pivotBelowCentre - 6.625) < 0.01, `pivot ${pivotBelowCentre.toFixed(3)} units below the box centre`);
assert.ok(Math.abs(pivotBelowCentre * SCALE - 8.6) < 0.05, `readout must render translate-y ${(pivotBelowCentre * SCALE).toFixed(2)}px`);
// Air under the ring: 0.72px before the lifts, 12px after the first, 24px now.
const band = VB.y + VB.h - Math.max(...vys);
assert.ok(Math.abs(band - 18.444) < 0.01, `bottom air ${band.toFixed(3)} units = ${(band * SCALE).toFixed(2)}px`);
// Each 12px of lift costs 4.75% of the circle; this one took it to 255.7px from 283.45px.
assert.ok(VB.h >= 164.7, `the box must still contain the ring: ${VB.h} vs its 164.700 units`);
assert.ok(Math.abs(2 * DIAL.rOuter * SCALE - 255.7) < 0.1, `ring ${(2 * DIAL.rOuter * SCALE).toFixed(2)}px across (was 283.45)`);

// 13. Proportions against the pixels in the high-resolution reference: painted annulus
//     324.1→410.6 — ratio 0.789, length 0.211 of R_out. Compared as data.
assert.deepEqual([DIAL.rInner, DIAL.rOuter], [77.4, 98.25], 'painted annulus');
assert.ok(Math.abs(DIAL.rInner / DIAL.rOuter - 0.789) < 0.01, `annulus ratio ${(DIAL.rInner / DIAL.rOuter).toFixed(3)} vs 0.789`);
assert.ok(Math.abs((DIAL.rOuter - DIAL.rInner) / DIAL.rOuter - 0.211) < 0.01, `length ${((DIAL.rOuter - DIAL.rInner) / DIAL.rOuter).toFixed(3)} vs 0.211`);
assert.ok(DIAL.rOuter - DIAL.rInner > 2 * DIAL.rimHalf, 'capsule is longer than its widest end');

// 14. Width and daylight, read back out of the path the module produces rather than rebuilt here:
//     the left side runs M(-hubHalf, -(rInner+hubHalf)) to L(-rimHalf, -(rOuter-rimRadius)), so
//     the width at the painted mid radius comes from those two vertices. The reference measured
//     0.101 of R_out there and 2.51° of daylight; the capsules have since been dialled one notch
//     bigger on his word, so these expectations are the DIALLED figures and the picture's are
//     named only to show the size of the deviation.
const segsArr = dialPills[0].d.split(/(?=[MLQAZ])/).map((s) => s.trim()).filter(Boolean);
const num = (s) => s.slice(1).trim().split(/\s+/).map(Number);
const [mSeg, lSeg] = [num(segsArr[0]), num(segsArr[1])];
const r0 = -mSeg[1], r1 = -lSeg[1], h0 = -mSeg[0], h1 = -lSeg[0];
const midR = (DIAL.rInner + DIAL.rOuter) / 2;
const halfAt = h0 + ((midR - r0) / (r1 - r0)) * (h1 - h0);
const widthFrac = (2 * halfAt) / DIAL.rOuter;
const barDeg = (2 * Math.atan(halfAt / midR) * 180) / Math.PI;
const gapDeg = 9 - barDeg;
assert.deepEqual([2 * h0, 2 * h1], [9.3334, 11.2], 'capsule widths at the hub and rim ends');
assert.ok(Math.abs(widthFrac - 0.1029) < 0.001, `mid width ${widthFrac.toFixed(4)} dialled (picture 0.101)`);
assert.ok(Math.abs(gapDeg - 2.41) < 0.02, `daylight ${gapDeg.toFixed(2)}° dialled (picture 2.51°)`);

// 15. Taper direction, the corner constant, and the path's grammar: upper side wider than lower,
//     a flat rim face between the corners, and the hub still a full semicircle of its own
//     half-width. What the corners render in px is group 16's business.
assert.ok(h1 > h0, `upper side ${h1} wider than lower ${h0}`);
assert.equal(DIAL.rimRadius, 2.408, 'rim corner radius');
assert.ok(DIAL.rimHalf - DIAL.rimRadius > 0, 'a flat rim face survives between the corners');
assert.equal(num(segsArr[6])[0], h0, 'hub cap radius equals the hub half-width');
assert.equal(segsArr.map((s) => s[0]).join(''), 'MLQLQLAZ', 'path grammar: side, rim corner, rim face, rim corner, side, hub cap');

// 16. The corner radius in px. The corners were dialled to this app's `rounded-md` (3.2256px =
//     --radius 0.28rem × 0.8 at html 90%) at a 260px box; the box grew and the capsules were held
//     in pixels instead of units, so they now render 3.47px — 0.24px rounder than the token.
//     The `cy` <-> `translate-y` coupling that a square viewBox briefly dissolved is back with
//     the bottom trim, and group 12 asserts it again.
assert.ok(Math.abs(DIAL.rimRadius * SCALE - 3.2256) < 0.3, `corner ${(DIAL.rimRadius * SCALE).toFixed(2)}px vs rounded-md 3.2256px`);

// 17. The Order Status half-donut, now a filled sector instead of a 24-unit stroke, because
//     `stroke-linecap="round"` rounds an end to half the band — 12 units, six times `rounded-md`.
//     The fill has to cover exactly the band the stroke covered, the corners have to land on the
//     token at the 260px box this svg renders at, and a segment too short for two corners has to
//     shed radius instead of folding over itself.
{
  const ARC_SCALE = 260 / 200; // max-w-[260px] over a 200-unit viewBox
  assert.ok(Math.abs(ARC.corner * ARC_SCALE - 3.2256) < 0.01, `corner ${(ARC.corner * ARC_SCALE).toFixed(4)}px vs rounded-md 3.2256px`);
  assert.equal(ARC.rOuter - ARC.rInner, 24, 'the fill spans the 24-unit band the stroke painted');
  assert.equal(ARC.rMid, (ARC.rInner + ARC.rOuter) / 2, 'the gap is measured on the radius the stroke ran along');

  const track = arcSectorPath(Math.PI, 2 * Math.PI);
  assert.equal(track.match(/[MLQAZ]/g).join(''), 'MAQLQAQLQZ', 'path grammar: edge, corner, side, corner, edge, corner, side, corner');
  assert.ok(track.includes('A 90 90 0 0 1') && track.includes('A 66 66 0 0 0'), 'outer edge clockwise, inner edge back, on the two painted radii');
  const radii = vertices({ d: track }).map(([x, y]) => Math.hypot(x - ARC.cx, y - ARC.cy));
  assert.ok(
    radii.every((r) => r >= ARC.rInner - 1e-9 && r <= ARC.rOuter + 1e-9),
    `every vertex stays inside the band (${Math.min(...radii).toFixed(2)}..${Math.max(...radii).toFixed(2)} vs ${ARC.rInner}..${ARC.rOuter})`,
  );

  // The radial side is the band minus one corner at each end; read it back off the path.
  const side = (d) => {
    const v = vertices({ d });
    return Math.hypot(v[3][0] - v[2][0], v[3][1] - v[2][1]);
  };
  assert.ok(Math.abs(side(track) - (24 - 2 * ARC.corner)) < 1e-6, `side ${side(track).toFixed(4)} units = band less two corners`);
  const sliver = arcSectorPath(Math.PI, Math.PI + 0.01); // 0.66 units of arc at rInner, under two corners
  const shedCorner = (0.01 * ARC.rInner) / 2;
  assert.ok(shedCorner < ARC.corner, `a sliver can only afford a ${shedCorner.toFixed(3)}-unit corner`);
  assert.ok(Math.abs(side(sliver) - (24 - 2 * shedCorner)) < 1e-6, 'the sliver sheds radius rather than crossing itself');
}

// 18. The Payment Distribution ring, painted from a 28-unit dasharray stroke to filled segments that
//     carry the same rounded-md corners as the Order Status band above it. Two properties must hold:
//     the daylight between neighbours keeps ONE width from hub to rim (a dasharray gap is a wedge —
//     4.78 units at the outer edge against 3.22 at the inner), and the corners render the token. The
//     mid-ring position must not move either, or the labels that hang off the boundaries would be
//     describing a ring that shifted.
{
  const a0 = -Math.PI / 2 + 2 * Math.PI * 0.1;
  const a1 = a0 + 2 * Math.PI * 0.6;
  const d = paySegmentPath(a0, a1);
  const v = vertices({ d });
  const half = PAY.slot / 2;
  assert.equal(d.match(/[MLQAZ]/g).join(''), 'MAQLQAQLQZ', 'same grammar as the Order Status band');
  assert.ok(d.includes('A 84 84 0 1 1') && d.includes('A 60 60 0 1 0'), 'outer edge clockwise, inner edge back, on the painted 60..84 band');
  assert.ok(Math.abs(PAY.corner * (277.9 / 200) - 3.2256) < 0.01, `corner ${(PAY.corner * (277.9 / 200)).toFixed(4)}px vs rounded-md 3.2256px`);

  // Signed distance of a point from the radius line at theta. Both endpoints of a face must share
  // one value, which is what makes the two faces of a gap parallel and the slot untapered.
  const off = (theta, [x, y]) => (x - PAY.cx) * -Math.sin(theta) + (y - PAY.cy) * Math.cos(theta);
  near(off(a1, v[2]) + half, 0, 'end face, outer end on its chord');
  near(off(a1, v[3]) + half, 0, 'end face, inner end on the SAME chord');
  near(off(a0, v[6]) - half, 0, 'start face, inner end on its chord');
  near(off(a0, v[7]) - half, 0, 'start face, outer end on the SAME chord');

  // The old dash started 2 units of arc after the boundary at r=72; the chord starts asin(2/72)
  // after it — the same place to within a thousandth of a unit.
  const drift = PAY.rMid * (Math.asin(half / PAY.rMid) - half / PAY.rMid);
  assert.ok(drift < 0.01, `the segment start moves ${drift.toFixed(5)} units at the mid radius`);

  // Daylight across one boundary, between the two neighbours' faces: exactly slot at both edges.
  const next = vertices({ d: paySegmentPath(a1, a1 + 2 * Math.PI * 0.25) });
  near(off(a1, next[6]) - off(a1, v[2]), PAY.slot, 'daylight between neighbours at the inner edge');
  near(off(a1, next[7]) - off(a1, v[3]), PAY.slot, 'and the same at the outer edge');

  // What the corners cost, on the record: the white gap measured point-to-point is the slot plus one
  // corner trimmed off each neighbour, and it costs the same at both edges because the faces are
  // parallel. The Order Status band above reads 8.70px the same way.
  const rim = Math.hypot(next[0][0] - v[1][0], next[0][1] - v[1][1]);
  const hub = Math.hypot(next[5][0] - v[4][0], next[5][1] - v[4][1]);
  assert.ok(Math.abs(rim - hub) < 0.02, `corners cost the same at both edges: rim ${rim.toFixed(2)} vs hub ${hub.toFixed(2)} units`);
  assert.ok(rim > PAY.slot && rim < PAY.slot + 2 * PAY.corner + 0.05, `rim daylight ${rim.toFixed(2)} units = slot plus one corner each side`);
}

console.log('overview-dial: 30 tapered capsules, 270° sweep, 9° pitch, 2.41° of daylight, ring lifted to 255.7px with 24px of air below it, Order Status corners at rounded-md, all assertions passed');

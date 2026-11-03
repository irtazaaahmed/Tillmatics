// Run: node __tests__/settings-gear-icon.check.mjs
// Guards the traced gear silhouette in components/admin/settings-gear-icon.tsx.
// The `d` is generated from a raster, so a hand-edit or a bad regenerate can
// silently turn it into a blob; this re-derives the shape and asserts the
// properties that make it the supplied icon.
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../components/admin/settings-gear-icon.tsx', import.meta.url), 'utf8');
const d = src.match(/const GEAR_D =\s*\n?\s*'([^']+)'/)?.[1];
if (!d) throw new Error('GEAR_D not found in settings-gear-icon.tsx');

// outer polygon = up to the first Z; hub = the arc pair after it
const [outerD, hubD] = d.split('Z');
if (!hubD?.trim()) throw new Error('hub subpath missing — the centre would be filled solid');
const pts = [...outerD.matchAll(/(-?[\d.]+)[ ,]+(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
const hub = Number(hubD.match(/A([\d.]+)[ ,][\d.]+/)?.[1]);

const C = 256;
const rOf = ([x, y]) => Math.hypot(x - C, y - C);
const tip = Math.max(...pts.map(rOf));
const root = Math.min(...pts.map(rOf));

const near = (label, got, want, tol) => {
  if (!Number.isFinite(got) || Math.abs(got - want) > tol) {
    throw new Error(`${label}: got ${got}, want ${want} ±${tol}`);
  }
  console.log(`ok  ${label} = ${got.toFixed(2)}`);
};

near('tip radius', tip, 224, 2);
near('root radius', root, 168.7, 3);
near('hub radius', hub, 91.4, 2);
if (!(hub < root && root < tip)) throw new Error(`radii out of order: hub ${hub} root ${root} tip ${tip}`);

// teeth = contiguous runs of vertices outside the mid radius, walking the ring
const mid = (tip + root) / 2;
const ring = pts
  .map((p) => { const r = rOf(p); return { r, a: (Math.atan2(p[1] - C, p[0] - C) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI), on: r > mid }; })
  .sort((x, y) => x.a - y.a);
let teeth = 0;
for (let i = 0; i < ring.length; i++) if (ring[i].on && !ring[(i - 1 + ring.length) % ring.length].on) teeth++;
if (teeth !== 8) throw new Error(`expected 8 teeth, counted ${teeth}`);
console.log(`ok  teeth = ${teeth}`);

// star-shaped: the ray-cast that produced this path assumes one crossing per
// ray, so two vertices at the same angle must not sit at different radii.
for (let i = 1; i < ring.length; i++) {
  if (Math.abs(ring[i].a - ring[i - 1].a) < 1e-4 && Math.abs(ring[i].r - ring[i - 1].r) > 1) {
    throw new Error(`ray at ${ring[i].a.toFixed(3)} rad crosses the outline twice — path is no longer star-shaped`);
  }
}
console.log(`ok  star-shaped, ${pts.length} outline points`);

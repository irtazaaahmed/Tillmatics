/**
 * Pure geometry for the sidebar "brain map" view (components/admin/sidebar-brain-map.tsx).
 *
 * Shape: one root (the brain) → one node per sidebar tab → one node per subtab.
 *
 * ponytail: the original file was deleted in the 9/15 revert and was never
 * git-tracked (Remove-Item bypasses the Recycle Bin), so exact contents were
 * unrecoverable. This is an API-faithful reconstruction — same exports and
 * call shape (`layoutBrainMap(items)` → edges with `d`/`hue`), re-approximated
 * geometry. Upgrade path: diff against a backup if one surfaces.
 */

/** A nav item shaped like `AdminNavItem` (icon-free so this file stays pure). */
export interface BrainMapItem {
  id: string;
  label: string;
  badge?: number;
  dot?: boolean;
  children?: BrainMapItem[];
}

/** One sidebar tab on the ring around the brain. */
export interface BrainNode {
  id: string;
  label: string;
  x: number;
  y: number;
  hue: number;
  badge?: number;
  dot?: boolean;
}

/** One subtab fanned out beyond its parent tab. */
export interface BrainSubNode {
  id: string;
  label: string;
  parentId: string;
  x: number;
  y: number;
  hue: number;
}

/** A pathway: root→tab (no `childId`) or tab→subtab. */
export interface BrainEdge {
  id: string;
  parentId: string;
  childId?: string;
  d: string;
  hue: number;
}

export interface BrainLayout {
  root: { x: number; y: number };
  nodes: BrainNode[];
  subNodes: BrainSubNode[];
  edges: BrainEdge[];
}

export const BRAIN_METRICS = {
  width: 1240,
  height: 820,
  rootRadius: 78,
  tabRx: 470,
  tabRy: 320,
  tabWidth: 132,
  tabHeight: 44,
  subOffset: 88,
  rowHeight: 30,
  startAngle: -90,
  curveBend: 26,
} as const;

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Distinct hue per tab family (golden-angle step). */
const hueFor = (index: number) => Math.round((index * 137.5) % 360);

/** Quadratic curve with a gentle perpendicular bend between two points. */
function curve(from: { x: number; y: number }, to: { x: number; y: number }, bend: number): string {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const cx = mx + (-dy / len) * bend;
  const cy = my + (dx / len) * bend;
  return `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}

/**
 * Lay out the brain map: tabs share the ring proportionally to their band
 * (child count × rowHeight) so a tab's subtabs fan out without overlap.
 */
export function layoutBrainMap(items: BrainMapItem[]): BrainLayout {
  const m = BRAIN_METRICS;
  const bands = items.map((t) => Math.max(t.children?.length ?? 0, 1) * m.rowHeight);
  const totalBand = bands.reduce((sum, band) => sum + band, 0) || 1;
  const root = { x: m.width / 2, y: m.height / 2 };

  const nodes: BrainNode[] = [];
  const subNodes: BrainSubNode[] = [];
  const edges: BrainEdge[] = [];

  let cursor = 0;
  items.forEach((item, i) => {
    const hue = hueFor(i);
    const band = bands[i];
    const midFrac = (cursor + band / 2) / totalBand;
    cursor += band;

    const angle = m.startAngle + midFrac * 360;
    const nx = root.x + Math.cos(rad(angle)) * m.tabRx;
    const ny = root.y + Math.sin(rad(angle)) * m.tabRy;
    nodes.push({
      id: item.id,
      label: item.label,
      x: nx,
      y: ny,
      hue,
      badge: item.badge,
      dot: item.dot,
    });
    edges.push({ id: `root→${item.id}`, parentId: item.id, d: curve(root, { x: nx, y: ny }, m.curveBend), hue });

    const children = item.children ?? [];
    children.forEach((child, k) => {
      const childFrac = (cursor - band + ((k + 0.5) * band) / children.length) / totalBand;
      const childAngle = m.startAngle + childFrac * 360;
      const sx = root.x + Math.cos(rad(childAngle)) * (m.tabRx + m.subOffset);
      const sy = root.y + Math.sin(rad(childAngle)) * (m.tabRy + m.subOffset);
      subNodes.push({ id: child.id, label: child.label, parentId: item.id, x: sx, y: sy, hue });
      edges.push({
        id: `${item.id}→${child.id}`,
        parentId: item.id,
        childId: child.id,
        d: curve({ x: nx, y: ny }, { x: sx, y: sy }, m.curveBend * 0.6),
        hue,
      });
    });
  });

  return { root, nodes, subNodes, edges };
}

/** Smallest check that fails if the layout logic breaks. Returns problems (empty = OK). */
export function selfCheckBrainMapLayout(sample: BrainMapItem[]): string[] {
  const problems: string[] = [];
  const layout = layoutBrainMap(sample);
  const finite = (n: number) => Number.isFinite(n);
  const inBox = (n: number, max: number) => n >= 0 && n <= max;
  for (const node of [...layout.nodes, ...layout.subNodes]) {
    if (!finite(node.x) || !finite(node.y)) problems.push(`non-finite position: ${node.id}`);
    if (!inBox(node.x, BRAIN_METRICS.width) || !inBox(node.y, BRAIN_METRICS.height))
      problems.push(`out of canvas: ${node.id}`);
  }
  for (const edge of layout.edges) {
    if (!edge.d.startsWith('M ') || !edge.d.includes(' Q ')) problems.push(`bad path: ${edge.id}`);
  }
  const expectedSubs = sample.reduce((sum, t) => sum + (t.children?.length ?? 0), 0);
  if (layout.subNodes.length !== expectedSubs)
    problems.push(`subtab count ${layout.subNodes.length} ≠ ${expectedSubs}`);
  if (layout.edges.length !== sample.length + expectedSubs)
    problems.push(`edge count ${layout.edges.length} ≠ ${sample.length + expectedSubs}`);
  return problems;
}
/**
 * Which column a ticket sits in, and where "bump" sends it.
 *
 * Pure and import-free on purpose: columns are owner-configured, so this is the
 * one place a mis-labelled or re-ordered layout can silently mis-route a ticket,
 * and `__tests__/kds-routing.check.mjs` has to be able to run it without a
 * browser. Everything here works on plain structural types, never on the stores.
 */

export type KitchenStage = 'new' | 'kitchen' | 'preparing' | 'ready' | 'served' | 'closed';

export interface KdsColumn {
  id: string;
  label: string;
  /** More than one stage per column lets a station collapse "in kitchen" and
   *  "cooking" into a single working column. */
  statuses: KitchenStage[];
}

export const DEFAULT_COLUMNS: KdsColumn[] = [
  { id: 'new', label: 'New Order', statuses: ['new'] },
  { id: 'cooking', label: 'Cooking', statuses: ['kitchen', 'preparing'] },
  { id: 'ready', label: 'Ready for Pickup', statuses: ['ready'] },
  { id: 'done', label: 'Completed', statuses: ['served', 'closed'] },
];

/** The column a stage belongs to in this screen's own layout. */
export function columnOf(columns: KdsColumn[], stage: KitchenStage): KdsColumn | undefined {
  return columns.find((c) => c.statuses.includes(stage));
}

/**
 * The column a bump moves to. A stage the layout never mentions (a ticket written
 * before a column was deleted, say) restarts at the first column rather than
 * vanishing off the board.
 */
export function nextColumn(columns: KdsColumn[], stage: KitchenStage): KdsColumn | undefined {
  if (!columns.length) return undefined;
  const here = columns.findIndex((c) => c.statuses.includes(stage));
  if (here < 0) return columns[0];
  return columns[here + 1];
}

/** The stage a bumped ticket lands on: the first one the target column owns. */
export function bumpTarget(columns: KdsColumn[], stage: KitchenStage): KitchenStage | undefined {
  return nextColumn(columns, stage)?.statuses[0];
}

/** The structural shape routing needs, so this module keeps zero imports. */
export interface CategoryOwner {
  id: string;
  categories: string[];
  expo?: boolean;
  menus?: { categories: string[] }[];
}

/**
 * Which categories every OTHER board already owns. A category is cooked in one
 * place only, so this is what a full-menu board must not draw.
 */
export function claimedElsewhere(screenId: string, all: CategoryOwner[]): Set<string> {
  const out = new Set<string>();
  for (const s of all) {
    if (s.id === screenId || s.expo) continue;
    for (const c of s.categories) out.add(c);
    for (const m of s.menus ?? []) for (const c of m.categories) out.add(c);
  }
  return out;
}

/**
 * What a board may actually draw: the joint view sees everything, a station sees
 * what it claimed, and a station that claimed nothing sees only the leftovers —
 * which is what keeps a line off Menu 00 once Menu 02 has taken it.
 */
export function visibleCategories(
  screen: CategoryOwner,
  all: CategoryOwner[],
  universe: string[],
): string[] {
  if (screen.expo) return universe;
  if (screen.categories.length) return screen.categories;
  const claimed = claimedElsewhere(screen.id, all);
  return universe.filter((c) => !claimed.has(c));
}

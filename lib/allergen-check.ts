export type AllergenOrderItem = { name: string; productName?: string; dealItems?: string[]; dealComponents?: { name: string; productName?: string }[] };
type TaggedProduct = { name: string; variants?: { label: string }[]; allergenNames?: string[] };
export const allergenKey = (name: string) => name.trim().toLowerCase();

/** Matches explicit product tags only; an untagged product is unreviewed, never allergy-free. */
export function checkOrderAllergens(items: AllergenOrderItem[], products: TaggedProduct[], allergies: string[]) {
  const customerKeys = new Set(allergies.map(allergenKey));
  const conflicts: { product: string; allergens: string[] }[] = [];
  const unreviewed = new Set<string>();
  const seen = new Set<string>();
  for (const item of items) {
    const components: { name: string; productName?: string }[] = item.dealComponents?.length ? item.dealComponents : item.dealItems?.length ? item.dealItems.map(name => ({ name })) : [item];
    for (const component of components) {
      const name = component.productName || component.name;
      const key = allergenKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      const product = products.find(p => allergenKey(p.name) === key) ?? products.find(p => p.variants?.some(v => allergenKey(`${p.name} (${v.label})`) === key));
      if (!product || !Array.isArray(product.allergenNames)) { unreviewed.add(name); continue; }
      const matches = [...new Set(product.allergenNames.filter(tag => customerKeys.has(allergenKey(tag))))];
      if (matches.length) conflicts.push({ product: product.name, allergens: matches });
    }
  }
  return { conflicts, unreviewed: [...unreviewed] };
}

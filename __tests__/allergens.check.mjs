import assert from 'node:assert/strict';
import { checkOrderAllergens } from '../lib/allergen-check.ts';
const products = [
  { name: 'Cheese Pizza', variants: [{ label: 'Large' }], allergenNames: ['Dairy', 'Gluten'] },
  { name: 'Fries', allergenNames: [] },
  { name: 'Sauce' },
];
assert.deepEqual(checkOrderAllergens([{ name: 'Cheese Pizza (Large)' }], products, [' dairy ']).conflicts, [{ product: 'Cheese Pizza', allergens: ['Dairy'] }]);
assert.equal(checkOrderAllergens([{ name: 'Cheese Pizza', productName: 'Cheese Pizza' }], products, ['Peanuts']).conflicts.length, 0);
assert.deepEqual(checkOrderAllergens([{ name: 'Fries' }, { name: 'Sauce' }, { name: 'Unknown' }], products, ['Dairy']).unreviewed, ['Sauce', 'Unknown']);
const combo = [{ name: 'Meal', dealComponents: [{ name: 'Pizza Large', productName: 'Cheese Pizza' }, { name: 'Fries' }] }];
assert.equal(checkOrderAllergens(combo, products, ['Dairy']).conflicts.length, 1);
assert.equal(checkOrderAllergens([{ name: 'Meal', dealItems: ['Cheese Pizza (Large)'] }], products, ['Gluten']).conflicts.length, 1);
assert.equal(checkOrderAllergens([{ name: 'Cheese Pizza' }, { name: 'Cheese Pizza' }], products, ['Dairy']).conflicts.length, 1);
assert.equal(checkOrderAllergens([{ name: 'Cheese Pizza' }], products, []).conflicts.length, 0);
console.log('Allergen checks passed: tags, variants, combo components, legacy combos, unreviewed products, duplicates, and unmatched allergies.');

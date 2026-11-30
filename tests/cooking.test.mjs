import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {countIngredients, createIndex, estimateDynamic, filterCatalog, groupCatalog, lifespan, members} from '../assets/cooking/model.mjs';

const load = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const data = load('../assets/cooking/data.json');
const report = load('../docs/cooking-audit.json');
const getRecipe = id => Object.values(data.recipes).find(recipe => recipe.id === id);
const name = id => data.names[id]?.[0] || id;
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, String(actual));

test('uses versioned original item and recipe IDs and never treats tag/registry views as recipes', () => {
  assert.equal(data.version, '0.13.18');
  assert.equal(report.products, Object.keys(data.products).length);
  assert.equal(report.recipes, Object.keys(data.recipes).length);
  assert.ok(existsSync(new URL('../assets/cooking/icons.webp', import.meta.url)));
  assert.ok(Object.keys(data.products).every(id => Object.hasOwn(data.names, id) && Object.hasOwn(data.icons, id)));
  const records = Object.values(data.recipes);
  assert.equal(new Set(records.map(recipe => recipe.id)).size, records.length);
  assert.ok(records.every(recipe => !recipe.emi?.startsWith('emi:/') && recipe.inputs.length && recipe.outputs.length));
  for (const product of Object.values(data.products)) {
    assert.ok(product.recipes.every(id => data.recipes[id].outputs.some(part => members(part, data.tags).includes(product.id))));
  }
  assert.equal(data.products['jellies:jellie/food/nutritional_mash'], undefined);
  assert.ok(data.products['firmalife:food/maki_roll'].recipes.length);
  assert.ok(data.products['firmalife:food/cooked_lasagna'].recipes.length);
});

test('preserves amount, alternatives, yield, and base energy for the exact Poutine recipe', () => {
  const recipe = getRecipe('gtceu:food_processor/poutine');
  assert.deepEqual(recipe.inputs.map(({amount}) => amount), [4, 1, 2, 50]);
  assert.deepEqual(countIngredients(recipe.inputs), {min: 7, max: 7});
  assert.equal(recipe.inputs[3].kind, 'fluid');
  assert.deepEqual(recipe.outputs, [{kind: 'item', id: 'tfg:food/poutine', amount: 2}]);
  assert.ok(members(recipe.inputs[1], data.tags).includes('firmalife:food/yak_curd'));
  assert.equal(recipe.ticks * recipe.euPerTick, 6000);
  assert.equal(recipe.meal.hunger, 4);
  assert.equal(recipe.meal.dairy, 1.5);
  assert.equal(data.products['tfg:food/poutine'].nutrition.dynamic, true);
});

test('keeps alternative preparation in one product and does not add removed recipes', () => {
  const recipes = data.products['tfg:food/hamburger'].recipes.map(id => data.recipes[id]);
  assert.deepEqual(recipes.map(recipe => recipe.equipment), [['foodProcessor'], ['crafting']]);
  assert.ok(recipes[1].catalysts.some(part => part.tag === 'forge:tools/knives'));
  assert.equal(getRecipe('firmalife:mixing_bowl/chocolate_ice_cream'), undefined);
  const oven = getRecipe('gtceu:food_oven/tfc_food_beef_to_tfc_food_cooked_beef');
  assert.equal(oven.outputs[0].id, 'tfc:food/cooked_beef');
  assert.ok(oven.ticks * oven.euPerTick > 0);
});

test('uses the pinned food definition and reciprocal decay multipliers', () => {
  const food = data.products['tfc:food/cooked_beef'].nutrition;
  assert.equal(food.hunger, 4);
  assert.equal(food.saturation, 2);
  assert.equal(food.protein, 2.5);
  assert.equal(food.source.includes('0.9.34.jar'), true);
  assert.equal(data.storage.traits['tfg:freeze_dried'], 0.02);
  closeTo(lifespan(food.decay, data.storage), 22 / .75);
  closeTo(lifespan(food.decay, data.storage, ['tfc:preserved']), 22 / .375);
  assert.equal(lifespan(0, data.storage), Infinity);
  assert.equal(lifespan(1, data.storage, ['unproven']), null);
  assert.equal(lifespan(undefined, data.storage), null);
});

test('salad and soup follow the exact source recipes, slot count and dominant nutrients', () => {
  const fruit = 'tfc:food/blueberry';
  const salad = estimateDynamic('salad', data.dynamic.salad, [fruit], data);
  assert.equal(salad.status, 'ok');
  assert.equal(salad.id, 'tfc:food/fruit_salad');
  assert.equal(salad.servings, 1);
  closeTo(salad.nutrition.fruit, 0.5625);
  closeTo(salad.nutrition.water, 3.75);
  assert.equal(salad.nutrition.decay, 4);
  const soup = estimateDynamic('soup', data.dynamic.soup, [fruit, fruit, fruit], data);
  assert.equal(soup.status, 'ok');
  assert.equal(soup.id, 'tfc:food/fruit_soup');
  assert.equal(soup.servings, 2);
  closeTo(soup.nutrition.water, 35 * .85);
  assert.equal(soup.nutrition.decay, 3.5);
  assert.equal(estimateDynamic('soup', data.dynamic.soup, [fruit], data).status, 'count');
  assert.equal(estimateDynamic('salad', data.dynamic.salad, ['minecraft:stone'], data).status, 'ineligible');
  const record = getRecipe('tfc:pot/soup_4');
  assert.equal(record.inputs[0].amount, 4);
  assert.equal(record.inputs[1].amount, 100);
  assert.equal(record.outputs[0].amount, 3);
});

test('finds names, IDs, and actual matching ingredients and applies filters', () => {
  const index = createIndex(data, name, id => data.names[id] || []);
  const filter = fields => filterCatalog(index, fields, data.storage);
  assert.equal(filter({query: 'poutine'})[0].product.id, 'tfg:food/poutine');
  assert.equal(filter({query: name('tfg:food/poutine')})[0].product.id, 'tfg:food/poutine');
  assert.equal(filter({query: 'tfg:food/poutine'})[0].product.id, 'tfg:food/poutine');
  assert.ok(filter({query: 'brown gravy', equipment: 'foodProcessor'}).some(item => item.product.id === 'tfg:food/poutine'));
  assert.ok(!filter({query: 'brown gravy', equipment: 'grill'}).some(item => item.product.id === 'tfg:food/poutine'));
  const salads = groupCatalog(filter({family: 'salad', mod: 'tfc'}));
  assert.equal(salads.get('tfc:salad').length, 5);
  assert.ok(filter({kind: 'prepared', nutrient: 'protein', sort: 'saturation'}).every(item =>
    item.product.kind === 'prepared' && item.product.nutrition.protein > 0));
});

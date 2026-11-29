export const nutrientKeys = ['grain', 'fruit', 'vegetables', 'protein', 'dairy'];

export const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
  .replaceAll('ё', 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function lifespan(decay, storage, traits = []) {
  if (!Number.isFinite(decay) || decay < 0) return null;
  const rates = traits.map(trait => storage.traits[trait]);
  if (rates.some(rate => !Number.isFinite(rate))) return null;
  const modifier = rates.reduce((value, rate) => value * rate, storage.globalModifier * decay);
  return modifier === 0 ? Infinity : storage.baseDays / modifier;
}

export function members(part, tags) {
  if (part.kind === 'tag') return tags['#' + part.type + ':' + part.tag] || [];
  if (part.kind === 'list') return [...new Set(part.entries.flatMap(entry => members(entry, tags)))];
  return [part.id];
}

export function countIngredients(parts) {
  let min = 0, max = 0;
  for (const part of parts) {
    if (part.kind === 'fluid' || part.type === 'fluid') continue;
    if (part.kind === 'list' && part.amount == null) {
      const alternatives = part.entries.map(entry => countIngredients([entry]));
      min += Math.min(...alternatives.map(choice => choice.min));
      max += Math.max(...alternatives.map(choice => choice.max));
    } else {
      min += part.min ?? part.amount ?? 1;
      max += part.amount ?? 1;
    }
  }
  return {min, max};
}

export function estimateDynamic(method, rule, ids, data) {
  if (!rule || ids.length < rule.min || ids.length > rule.max) return {status: 'count'};
  if (!ids.every(id => data.tags[rule.tag]?.includes(id))) return {status: 'ineligible'};
  const foods = ids.map(id => data.products[id]?.nutrition);
  const metrics = ['saturation', 'water', ...nutrientKeys];
  if (foods.some(food => !food || food.dynamic || metrics.some(key => !Number.isFinite(food[key])))) {
    return {status: 'unknown'};
  }
  const multiplier = method === 'salad' ? rule.scale : 1 - rule.penaltyPerIngredient * ids.length;
  const nutrition = {hunger: rule.hunger, decay: rule.decay};
  for (const key of metrics) {
    nutrition[key] = ((rule[key] ?? 0) + foods.reduce((sum, food) => sum + food[key], 0)) * multiplier;
  }
  const main = nutrientKeys.reduce((best, key) => nutrition[key] > (nutrition[best] ?? 0) ? key : best,
    method === 'soup' ? 'grain' : null);
  if (!main) return {status: 'no-result'};
  if (method === 'salad' && foods.some(food => Object.entries(food).some(([key, value]) =>
    !['source', 'effects', 'hunger', 'decay', ...metrics].includes(key) && Number.isFinite(value) && value > 0))) {
    // This TFC fork may take the dominant nutrient from its extended enum.
    // A possible result outside the five base salad types is not modelled.
    return {status: 'extended'};
  }
  return {status: 'ok', id: 'tfc:food/' + main + '_' + method,
    servings: method === 'salad' ? 1 : Math.floor(ids.length / 2) + 1, nutrition};
}

export function createIndex(data, name, aliases) {
  const nameTerms = new Map(Object.keys(data.names).map(id => [id, normalize([id, name(id), ...aliases(id)].join(' '))]));
  const recipeTerms = new Map();
  for (const [key, recipe] of Object.entries(data.recipes)) {
    const terms = new Set();
    for (const part of recipe.inputs) {
      if (part.tag) terms.add(normalize(part.tag));
      for (const id of members(part, data.tags)) terms.add(nameTerms.get(id) || normalize(id));
    }
    recipeTerms.set(key, [...terms].join(' '));
  }
  return Object.values(data.products).map(product => ({
    product, name: name(product.id), own: nameTerms.get(product.id) || normalize(product.id),
    recipes: product.recipes.map(id => data.recipes[id]).filter(Boolean), recipeTerms,
  }));
}

const collator = new Intl.Collator('ru', {numeric: true});
const valueOrLast = value => typeof value === 'number' ? value : -Infinity;

export function filterCatalog(index, filters, storage) {
  const words = normalize(filters.query).split(' ').filter(Boolean);
  const recent = new Map((filters.recent || []).map((id, index) => [id, index]));
  const matches = [];
  for (const item of index) {
    const product = item.product;
    const food = product.nutrition;
    if (filters.kind && product.kind !== filters.kind || filters.family && product.family !== filters.family ||
        filters.mod && product.mod !== filters.mod || filters.nutrient && !(food?.[filters.nutrient] > 0) ||
        filters.collection === 'favorites' && !filters.favorites.has(product.id) ||
        filters.collection === 'recent' && !recent.has(product.id)) continue;
    const recipes = filters.equipment ? item.recipes.filter(recipe => recipe.equipment.includes(filters.equipment)) : item.recipes;
    if (filters.equipment && recipes.length === 0) continue;
    const ownMatch = words.every(word => item.own.includes(word));
    if (!ownMatch && !recipes.some(recipe => words.every(word => item.own.includes(word) ||
          item.recipeTerms.get(recipe.emi || recipe.id)?.includes(word)))) continue;
    matches.push({...item, score: ownMatch ? 1 : 0});
  }
  return matches.sort((a, b) => {
    if (filters.collection === 'recent' && !filters.sort) return recent.get(a.product.id) - recent.get(b.product.id);
    const foodA = a.product.nutrition, foodB = b.product.nutrition;
    let order = 0;
    if (filters.sort === 'shelf') order = valueOrLast(lifespan(foodB?.decay, storage)) - valueOrLast(lifespan(foodA?.decay, storage));
    else if (filters.sort) order = valueOrLast(foodB?.[filters.sort]) - valueOrLast(foodA?.[filters.sort]);
    return order || b.score - a.score || collator.compare(a.name, b.name) || a.product.id.localeCompare(b.product.id);
  });
}

export function groupCatalog(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.product.group;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

// Instrument the pinned release's declarative KubeJS data and recipe builders.
// The actual recipe/registry allowlist and all quantities come from EMI.
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const {files, tags, items} = JSON.parse(readFileSync(0, 'utf8'));
const itemIds = new Set(items);
const nutrients = ['grain', 'fruit', 'vegetables', 'protein', 'dairy', 'parasites', 'toxins',
  'microplastics', 'warming', 'cooling', 'nauseating', 'sugary', 'electrolytes'];
const foods = {}, drinks = {}, metadata = {}, issues = [];
let source;

function builder(result, handlers = {}) {
  let proxy;
  proxy = new Proxy(result, {
    get(target, key) {
      if (key === 'then' || key === 'toJSON') return;
      if (Object.hasOwn(target, key)) return target[key];
      if (typeof key !== 'string') return;
      return (...args) => {
        if (handlers[key]) handlers[key](...args);
        else target[key] = args.length === 1 ? args[0] : args;
        return proxy;
      };
    },
  });
  return proxy;
}
function foodValues(callback) {
  const data = {};
  callback(builder(data));
  return data;
}
function recipeProvider(stack) {
  const data = {stack, traits: []};
  const proxy = builder(data, {
    addTrait: trait => data.traits.push(trait),
    meal: (callback, portions) => {
      data.base = foodValues(callback);
      data.portions = (portions || []).map(portion => foodValues(portion));
    },
  });
  return proxy;
}
const isp = {of: recipeProvider, copyInput: () => recipeProvider(null)};
const ingredient = value => {
  const ids = typeof value === 'string' && value.startsWith('#') ? tags[value.slice(1)] || [] :
    [value].flat().filter(id => typeof id === 'string');
  return {id: value, itemIds: ids, toString: () => String(value)};
};

function recordRecipe(category, args) {
  const entry = {source};
  let key;
  if (category.startsWith('gtceu:') && typeof args[0] === 'string') {
    const prefix = category.split(':')[1];
    key = args[0].includes(':') ? args[0] : 'gtceu:' + prefix + '/' + args[0];
    metadata[key] = entry;
  }
  if (category.includes('crafting') && args[0]?.stack) entry.provider = args[0];
  if (category === 'tfc:pot' || category === 'tfc:heating') {
    const numbers = args.filter(value => typeof value === 'number');
    if (numbers.length) {
      if (category === 'tfc:pot') entry.duration = numbers[0];
      entry.temperature = numbers.at(-1);
    }
  }
  if (category === 'tfc:barrel_sealed' && Number.isFinite(args[0])) entry.duration = args[0];
  const observeProvider = (...params) => {
    const provider = params.find(value => value?.traits);
    if (provider) entry.provider = provider;
  };
  return builder(entry, {
    id: id => { delete metadata[key]; metadata[id] = entry; key = id; },
    itemOutput: observeProvider, outputItem: observeProvider,
    itemOutputs: observeProvider, result: observeProvider,
  });
}

const evt = {
  foodItem(id, callback) {
    const data = foodValues(callback);
    for (const item of ingredient(id).itemIds) foods[item] = {...data, source};
  },
  drinkable(id, callback) {
    const data = {effects: []};
    callback(builder(data, {
      food: fn => { data.food = foodValues(fn); },
      effect: (id, fn) => { data.effects.push({id, ...foodValues(fn)}); },
    }));
    for (const fluid of [id].flat()) drinks[fluid] = {...data, source};
  },
  recipes: new Proxy({}, {get: (_, mod) => new Proxy({}, {
    get: (_, category) => (...args) => recordRecipe(mod + ':' + category, args),
  })}),
  custom: definition => recordRecipe(definition.type, []),
  remove: () => {},
  replaceInput: () => {},
  shapeless: (...args) => recordRecipe('minecraft:crafting', args),
  itemHeat: () => {},
  itemSize: () => {},
  fuel: () => {},
  entityDamageResistance: () => {},
};

const voltage = {VA: [7, 30, 120, 480, 1920, 7680, 30720, 122880, 491520]};
['ULV', 'LV', 'MV', 'HV', 'EV', 'IV', 'LuV', 'ZPM', 'UV'].forEach((tier, index) => { voltage[tier] = index; });
const context = vm.createContext({
  global: {linuxUnfucker: value => String(value ?? '').toLocaleLowerCase('en-US').replace(/[^0-9_a-z]+/g, '_').replace(/^_+|_+$/g, ''), AD_ASTRA_WOOD: []}, evt, GTValues: voltage, console: {log() {}, warn() {}, error() {}},
  Java: {loadClass: name => name.endsWith('.Nutrient') ?
    {VALUES: nutrients.map(id => ({getSerializedName: () => id}))} :
    {create: (id, amount) => ({id, amount}), RegisterRecipeData() {}}},
  Ingredient: {of: ingredient},
  TagPrefix: {dust: 'dust', foil: 'foil'},
  GTMaterials: {Polyethylene: 'gtceu:polyethylene', Aluminium: 'gtceu:aluminium'},
  TFGHelpers: {registerMaterialInfo() {}},
  ChemicalHelper: {get: (type, material, count) => count + 'x ' + material + '_' + type},
  Item: {of: id => ({id, getId: () => id, isEmpty: () => !itemIds.has(id), toString: () => String(id)})},
  Fluid: {of: (id, amount) => ({id: id.includes(':') ? id : 'minecraft:' + id, amount})},
  TFC: {isp, itemStackProvider: isp, ingredient: {notRotten: ingredient, fluid: value => value},
    fluidStackIngredient: (id, amount) => ({id, amount})},
  Platform: {isLoaded: id => items.some(item => item.startsWith(id + ':'))},
});

function run(code, file) {
  try {
    vm.runInContext(code, context, {filename: file, timeout: 4000});
  } catch (error) {
    issues.push({source: file, error: error.message});
  }
}

for (const [path, code] of Object.entries(files)) run(code, path);
const originalRegister = context.global.registerFoodRecipe;
if (originalRegister) context.global.registerFoodRecipe = (event, type, id, duration, eu, text, data) => {
  const result = originalRegister(event, type, id, duration, eu, text, data);
  const key = id.includes(':') ? id : 'gtceu:' + type + '/' + id;
  if (metadata[key] && data.itemOutputProvider) metadata[key].provider = data.itemOutputProvider;
  return result;
};
for (const [path, code] of Object.entries(files)) {
  const functions = /^function (register\w+FoodRecipes|registerTFGMealBagRecipes|registerTFGFoodData|registerTFGAquaponicsData|registerTFCDataFor(?:Minecraft|AdAstra|CreateAddition))\(event\)|^const (registerJelliesData|registerWABData) = \(event\)/gm;
  for (const match of code.matchAll(functions)) {
    const handler = match[1] || match[2];
    if (handler === 'registerTFGFoodRecipes' || handler === 'registerTFGRefrigeratorRecipes') continue;
    source = path;
    run(handler + '(evt)', path);
  }
}
// The dispatcher also generates the regular oven variants from these tables.
source = 'server_scripts/tfg/food/recipes.food.js';
run(`
for (const item of global.TFC_FOOD_COOKING) global.generateFoodCookingRecipes(evt, item.input, item.output, true, false);
for (const item of global.TFG_FOOD_COOKING) global.generateFoodCookingRecipes(evt, item.input, item.output);
for (const item of global.FIRMALIFE_FOOD_COOKING) global.generateFoodCookingRecipes(evt, item.input, item.output, true, false);
global.generateWaterBoilingFoodRecipes(evt, 'tfc:food/rice_grain', 'tfc:food/cooked_rice', false, true, true);
`, source);

source = 'startup_scripts/tfg/food/constants.food.js';
const registry = Object.fromEntries((context.global.TFG_CREATE_GENERIC_FOOD_ITEM || []).map(food => [
  food.id, {inedible: Boolean(food.inedible), drinkable: Boolean(food.drinkable), effect: food.effect, source},
]));
// A provider holds a synthetic data object. Only retain verified numeric or
// boolean fields and do not serialize builder functions.
const output = JSON.stringify({foods, drinks, registry, metadata, issues, alcohols: context.global.ALCOHOLS || []});
process.stdout.write(output);

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {identifyMixture, matchesAlloy, optimizeAlloy} from '../assets/alloys/optimizer.mjs';

const data = JSON.parse(readFileSync(new URL('../assets/alloys/data.json', import.meta.url), 'utf8'));
const bronze = data.alloys.find(recipe => recipe.id === 'tfc:alloy/bronze');
const copper = 'gtceu:copper', tin = 'gtceu:tin', finished = bronze.result;
const {crucible, vessel} = data.equipment;
const stock = (id, count) => {
  const item = data.items.find(row => row.id === id);
  assert.ok(item, id);
  return {...item, count};
};
const copperIngot = stock('minecraft:copper_ingot', 1);
const tinDust = stock('gtceu:small_tin_dust', 1);
const ore = (variant, count) => stock('tfc:ore/' + variant + '_cassiterite', count);
const solve = (request, equipment = crucible, recipe = bronze) =>
  optimizeAlloy(recipe, equipment, {resultTemperature: data.metals[recipe.result].temperature, ...request});

test('pins the 17 verified recipes, config capacities, and actual mB returns', () => {
  assert.equal(data.version, '0.13.18');
  assert.equal(data.core, '0.9.34');
  assert.equal(data.alloys.length, 17);
  assert.equal(crucible.capacity, 4608);
  assert.equal(vessel.capacity, 3024);
  assert.equal(data.ingotVolume, 144);
  assert.equal(copperIngot.volume, 144);
  assert.equal(tinDust.volume, 36);
  assert.equal(ore('poor', 1).volume, 24);
  assert.equal(ore('rich', 1).volume, 48);
  assert.equal(stock('tfc:ore/normal_cassiterite', 1).volume, 36);
  assert.ok(data.items.some(item => item.en.includes('Nugget')));
  assert.equal(data.alloys.every(recipe => [...new Set(recipe.components.map(part => part.metal))].length === recipe.components.length), true);
});

test('uses inclusive bounds, including both bronze edges, and excludes foreign metals', () => {
  assert.ok(matchesAlloy(bronze, {[copper]: 70, [tin]: 30}));
  assert.ok(matchesAlloy(bronze, {[copper]: 80, [tin]: 20}));
  assert.ok(!matchesAlloy(bronze, {[copper]: 69, [tin]: 31}));
  assert.ok(!matchesAlloy(bronze, {[copper]: 81, [tin]: 19}));
  assert.ok(!matchesAlloy(bronze, {[copper]: 75, [tin]: 25, 'gtceu:gold': 1}));
  assert.equal(identifyMixture(data.alloys, {[copper]: 75, [tin]: 25}).matches[0].id, bronze.id);
  assert.deepEqual(identifyMixture(data.alloys, {[copper]: 144}), {kind: 'pure', result: copper});
  assert.equal(identifyMixture(data.alloys, {[copper]: 144, [tin]: 1}).kind, 'unknown');
});

test('picks integer inputs for an exact batch and reconstructs the leftover inventory', () => {
  const result = solve({target: 180, stock: [copperIngot, {...tinDust, count: 8}, ore('poor', 2)]});
  const plan = result.solutions[0];
  assert.equal(plan.total, 180);
  assert.equal(plan.items, 2);
  assert.deepEqual(plan.additions.map(row => row.count), [1, 1]);
  assert.equal(plan.parts[tin], 36);
  assert.equal(plan.leftover.find(row => row.id === tinDust.id).count, 7);
});

test('returns nearest alternatives and explains insufficient components or invalid ratios', () => {
  const choices = solve({target: 183, stock: [copperIngot, tinDust, ore('rich', 1)]}).solutions;
  assert.deepEqual(choices.slice(0, 2).map(plan => plan.total), [180, 192]);
  assert.equal(solve({target: 180, stock: [copperIngot]}).reason, 'missing');
  assert.equal(solve({target: 180, stock: [copperIngot, ore('poor', 1)]}).reason, 'constraints');
  assert.equal(solve({target: 180, stock: [copperIngot, tinDust], existing: {'gtceu:zinc': 1}}).reason, 'foreign');
});

test('protects against tank overflow and counts finished alloy toward capacity only', () => {
  assert.equal(solve({target: 180, existing: {[finished]: 4609}}).reason, 'overflow');
  const result = solve({target: 180, existing: {[finished]: 4500}, stock: [copperIngot, tinDust]});
  assert.equal(result.solutions[0].total, 4500);
  const full = solve({target: 4608, existing: {[finished]: 4428}, stock: [copperIngot, tinDust]});
  assert.deepEqual(full.solutions[0].parts, {[finished]: 4428, [copper]: 144, [tin]: 36});
  assert.ok(matchesAlloy(bronze, full.solutions[0].parts));
  assert.equal(solve({target: 5000, existing: {[finished]: 4608}}).notes[0], 'target-over-capacity');
});

test('enforces pit-kiln temperature, item sizes, slots, and the existing vessel state', () => {
  const smallCopper = stock('gtceu:copper_dust', 1);
  assert.equal(solve({target: 180, stock: [copperIngot, tinDust]}, vessel).reason, 'missing');
  assert.equal(solve({target: 180, stock: [smallCopper, tinDust]}, vessel).solutions[0].slots, 2);
  const full = solve({target: 3024, stock: [{...smallCopper, count: 64}, {...stock('gtceu:tin_dust', 64)}]}, vessel).solutions[0];
  assert.equal(full.total, 3024);
  assert.ok(full.slots <= 4);
  assert.equal(solve({target: 180, existing: {[copper]: 144}, stock: [tinDust]}, vessel).reason, 'missing');
  assert.equal(solve({target: 3024, existing: {[finished]: 3025}}, vessel).reason, 'overflow');
  const invar = data.alloys.find(recipe => recipe.id === 'tfg:alloy/invar');
  assert.equal(solve({target: 144, stock: []}, vessel, invar).reason, 'temperature');
});

test('all ranking modes agree with exhaustive search on real multi-form stocks', () => {
  const modes = ['exact', 'waste', 'items', 'economy', 'max'];
  function rank(mode, target, total, items, expensive) {
    const gap = total - target, below = Number(gap < 0);
    if (mode === 'max') return [-total, items, expensive];
    if (mode === 'exact') return [Math.abs(gap), below, items, expensive];
    if (mode === 'waste') return [below, Math.abs(gap), items, expensive];
    if (mode === 'economy') return [below, below ? -total : 0, expensive, Math.abs(gap), items];
    return [below, below ? -total : 0, items, Math.abs(gap), expensive];
  }
  const compare = (a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  };
  const materials = [copperIngot, stock('tfc:ore/rich_native_copper', 3), tinDust, ore('poor', 2), ore('rich', 1)];
  for (const target of [168, 199, 216, 280, 4608]) {
    for (const mode of modes) {
      const plans = solve({target, mode, expensive: tin, stock: materials, count: 3}).solutions;
      const brute = new Map();
      function visit(i, volumes, used) {
        if (i === materials.length) {
          if (!matchesAlloy(bronze, volumes)) return;
          const score = rank(mode, target, volumes[copper] + volumes[tin], used, volumes[tin]);
          const key = [volumes[copper], volumes[tin]].join(',');
          if (!brute.has(key) || compare(score, brute.get(key)) < 0) brute.set(key, score);
          return;
        }
        const item = materials[i];
        for (let n = 0; n <= item.count; n++) {
          visit(i + 1, {...volumes, [item.metal]: (volumes[item.metal] || 0) + n * item.volume}, used + n);
        }
      }
      visit(0, {}, 0);
      assert.deepEqual(plans.map(plan => rank(mode, target, plan.total, plan.items, plan.parts[tin])),
        [...brute.values()].sort(compare).slice(0, 3), mode + ' at ' + target);
    }
  }
});

test('enumerates a four-component alloy and respects all ranges in returned plans', () => {
  const blue = data.alloys.find(recipe => recipe.id === 'tfc:alloy/weak_blue_steel');
  const materials = blue.components.flatMap(part => data.items.filter(item => item.metal === part.metal).slice(0, 12)
    .map(item => ({...item, count: 32})));
  const {solutions} = solve({target: 2200, mode: 'items', stock: materials}, crucible, blue);
  assert.equal(solutions.length, 3);
  assert.ok(solutions.every(plan => plan.total <= crucible.capacity && matchesAlloy(blue, plan.parts)));
});

test('calculates additions to known melt with exact integer mB and zero item slots', () => {
  const fluids = [copper, tin].map(metal => ({id: metal, metal, count: 4608, volume: 1, liquid: true}));
  const plan = solve({target: 180, existing: {[copper]: 144}, stock: fluids}, vessel).solutions[0];
  assert.equal(plan.total, 180);
  assert.equal(plan.items, 0);
  assert.equal(plan.slots, 0);
  assert.deepEqual(plan.additions, [{id: tin, count: 36, volume: 36, liquid: true}]);
  assert.deepEqual(plan.leftover, []);
});

test('limits total vessel slots even when both metals fit individually', () => {
  const copperPiece = stock('tfc:ore/small_native_copper', 128);
  const tinPiece = stock('tfc:ore/small_cassiterite', 128);
  const result = solve({target: 1800, mode: 'max', stock: [copperPiece, tinPiece]}, vessel);
  assert.equal(result.solutions[0].total, 1024);
  assert.equal(result.solutions[0].slots, 4);
  assert.equal(result.solutions[0].items, 64);
});

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {formatIngots, metalComponent, sumMetals} from '../assets/craft-plan/metals.mjs';

const load = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const data = load('../assets/craft-plan/metals.json');
const audit = load('../docs/craft-support-audit.json');

test('identifies real 0.13.18 metal equivalents for commonly crafted forms', () => {
  assert.equal(data.version, '0.13.18');
  assert.deepEqual(metalComponent('item|gtceu:small_bronze_gear', data), ['gtceu:bronze', 144]);
  assert.deepEqual(metalComponent('item|gtceu:small_black_bronze_gear', data), ['gtceu:black_bronze', 144]);
  assert.deepEqual(metalComponent('item|gtceu:small_bismuth_bronze_gear', data), ['gtceu:bismuth_bronze', 144]);
  assert.deepEqual(metalComponent('item|minecraft:copper_ingot', data), ['gtceu:copper', 144]);
  assert.deepEqual(metalComponent('item|gtceu:wrought_iron_ingot', data), ['gtceu:wrought_iron', 144]);
  assert.deepEqual(metalComponent('item|gtceu:copper_single_wire', data), ['gtceu:copper', 72]);
  assert.deepEqual(metalComponent('fluid|gtceu:bronze', data), ['gtceu:bronze', 1]);
  assert.equal(metalComponent('fluid|minecraft:water', data), null);
});

test('adds equivalent item and fluid inputs without combining different alloys', async () => {
  const result = await sumMetals(new Map([
    ['item|gtceu:small_bronze_gear', 2],
    ['item|gtceu:small_black_bronze_gear', 1],
    ['fluid|gtceu:bronze', 36],
    ['item|minecraft:oak_fence', 2],
  ]), data, async () => []);
  assert.deepEqual([...result.totals], [['gtceu:bronze', 324], ['gtceu:black_bronze', 144]]);
  assert.deepEqual([...result.uncertain], []);
  assert.equal(formatIngots(324), '2 слитка + 36 мБ');
});

test('resolves equivalent groups and leaves mixed choices for the player', async () => {
  const tags = {
    '#forge:small_gears/bronze': ['gtceu:small_bronze_gear', 'gtceu:small_bronze_gear@variant'],
    '#forge:small_gears': ['gtceu:small_bronze_gear', 'gtceu:small_black_bronze_gear'],
    '#minecraft:wooden_fences': ['minecraft:oak_fence'],
  };
  const result = await sumMetals(new Map([
    ['#forge:small_gears/bronze', 2],
    ['#forge:small_gears', 1],
    ['#minecraft:wooden_fences', 1],
    ['#forge:missing', 1],
  ]), data, async key => tags[key] || []);
  assert.deepEqual([...result.totals], [['gtceu:bronze', 288]]);
  assert.deepEqual([...result.uncertain], ['#forge:small_gears', '#forge:missing']);
});

test('audit records restored textures and the technical blank models', () => {
  assert.ok(audit.recovered['ags_modernmarkings:floor_marking_blue_corner'].endsWith('marking_blue_corner.png'));
  assert.equal(audit.metalForms, Object.keys(data.items).length);
  assert.deepEqual(audit.catalogWithoutExactArt, ['ae2:cable_bus', 'ae2:matrix_frame']);
});

test('alternative slots keep quantities and resolve only if they imply the same total', async () => {
  const equivalent = 'choice|' + JSON.stringify([
    ['item|minecraft:copper_ingot', 1], ['item|gtceu:copper_single_wire', 2],
  ]);
  const uneven = 'choice|' + JSON.stringify([
    ['item|minecraft:copper_ingot', 1], ['item|gtceu:copper_single_wire', 1],
  ]);
  const result = await sumMetals(new Map([[equivalent, 3], [uneven, 1]]), data, async () => []);
  assert.deepEqual([...result.totals], [['gtceu:copper', 432]]);
  assert.deepEqual([...result.uncertain], [uneven]);
});

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const {locale, data} = runInNewContext(read('assets/localization/data.js') + read('assets/localization/ru.js') +
  '\n({locale: gameLocalization, data: gameLocalizationData});');
const audit = JSON.parse(read('docs/localization-audit.json'));

test('uses the eight exact action names in the original order', () => {
  assert.deepEqual(Object.values(locale.actions), [
    'Слабо ударить', 'Ударить', 'Сильно ударить', 'Протянуть',
    'Штамповать', 'Изогнуть', 'Обжать', 'Усадить',
  ]);
  const forge = read('index.html');
  const actionLine = forge.match(/const A=([^\n]+);/)[1];
  assert.deepEqual([...actionLine.matchAll(/,(-?\d+),'/g)].map(match => Number(match[1])), [-3, -6, -9, -15, 2, 7, 13, 16]);
});

test('resolves material, polymer, nested fluid bucket and geometry names from verified IDs', () => {
  assert.equal(locale.lookup('material.gtceu.aluminium_silicate'), 'Алюмосиликат');
  assert.equal(locale.resource('gtceu:aluminium_silicate_dust', {labels: ['Силикат алюминия (Пыль)']}), 'Алюмосиликат (Пыль)');
  assert.equal(locale.resource('gtceu:aluminium_silicate_bucket'), 'Ведро (Алюмосиликат (Жидкость))');
  assert.equal(locale.resource('gtceu:polyethylene_plate', {labels: ['Полиэтилен (Лист)']}), 'Полиэтилен (Лист)');
  assert.equal(locale.english('gtceu:steel_double_ingot'), 'Steel Double Ingot');
  assert.equal(locale.resource('gtceu:cassiterite_indicator'), 'Касситерит (Поверхностная порода)');
});

test('keeps registered variant labels and uses known fallback values without leaking translation parameters', () => {
  assert.equal(locale.resource('gtceu:bronze@custom', {labels: ['Образец бронзы']}), 'Образец бронзы');
  assert.equal(locale.resource('example:missing', {labels: ['Старое название', 'English name']}), 'Старое название');
  assert.equal(locale.resource('example:missing', {labels: ['%1$s %s', 'English name']}), 'English name');
  assert.equal(locale.resource('example:missing', {ru: {'item.example.missing': '§6Имя'}}), 'Имя');
  assert.equal(locale.resource('example:missing'), '');
  for (const localeRecords of [data.ids, data.enIds]) {
    assert.ok(Object.values(localeRecords).every(value => !/%(?:\d+\$)?[A-Za-z]|\{\d+\}/.test(value)));
  }
});

test('audit records blocked conflicts and missing keys against 0.13.18', () => {
  assert.equal(data.version, audit.site_version);
  assert.equal(audit.conflicts.ru_ru.kubejs_conflicts.length, 12);
  assert.equal(audit.conflicts.ru_ru.resourcepack_conflicts.length, 415);
  assert.equal(audit.conflicts.en_us.kubejs_conflicts.length, 19);
  assert.equal(audit.conflicts.en_us.resourcepack_conflicts.length, 100);
  assert.ok(audit.changed_registry_labels.ru_ru['gtceu:dense_steam']);
  assert.ok(audit.fallback_registry_ids.missing.length);
  assert.ok(audit.categories_without_archive_key.ru_ru['tfg:ore_vein_info']);
});

"""Build the browser overlay and localization audit from the user's localization ZIP."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = '0.13.18'
EMI = ROOT / 'emi-data' / VERSION
LOCALES = ('ru_ru', 'en_us')
ACTIONS = ('hit_light', 'hit_medium', 'hit_hard', 'draw', 'punch', 'bend', 'upset', 'shrink')
PLACEHOLDER = re.compile(r'%%|%(?:(\d+)\$)?([A-Za-z])')
FORMATTING = re.compile(r'§[0-9a-fk-orx]', re.I)

# GTCEu v7.5.3 TagPrefix.idPattern, GTMaterialBlocks and the pack's KubeJS
# prefixes. Default material items are <material>_<prefix>. Every generated
# candidate is checked against the actual full EMI display label for this ID.
FORMATS = {
    'raw': 'raw_%s', 'raw_ore_block': 'raw_%s_block', 'poor_raw': 'poor_raw_%s', 'rich_raw': 'rich_raw_%s',
    'refined_ore': 'refined_%s_ore', 'purified_ore': 'purified_%s_ore', 'crushed_ore': 'crushed_%s_ore',
    'hot_ingot': 'hot_%s_ingot', 'surface_rock': '%s_indicator', 'stone': '%s_ore',
    'fine_wire': 'fine_%s_wire', 'long_rod': 'long_%s_rod',
}
for word, forms in {
    'gem': ('chipped', 'flawed', 'flawless', 'exquisite'), 'dust': ('small', 'tiny', 'impure', 'pure'),
    'plate': ('dense', 'double'), 'spring': ('small',), 'gear': ('small',),
}.items():
    FORMATS.update((f'{form}_{word}', f'{form}_%s_{word}') for form in forms)
for kind in ('cable', 'wire'):
    for size in ('single', 'double', 'quadruple', 'octal', 'hex'):
        FORMATS[f'{kind}_gt_{size}'] = f'%s_{size}_{kind}'
for kind in ('fluid', 'item', 'restrictive'):
    for size in ('tiny', 'small', 'normal', 'large', 'huge', 'quadruple', 'nonuple'):
        FORMATS[f'pipe_{size}_{kind}'] = f'%s_{size}_{kind}_pipe'


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def plain(value):
    return FORMATTING.sub('', value or '').strip()


def resolve(expr, languages, blocked=frozenset()):
    key, args = expr
    if key in blocked:
        return None
    value = next((dictionary[key] for dictionary in languages if key in dictionary), None)
    if value is None:
        return None
    resolved = [resolve(arg, languages, blocked) for arg in args]
    index = 0
    valid = True

    def substitute(match):
        nonlocal index, valid
        if match[0] == '%%':
            return '%'
        position = int(match[1]) - 1 if match[1] else index
        index += match[1] is None
        if match[2] != 's' or not 0 <= position < len(resolved) or resolved[position] is None:
            valid = False
            return ''
        return resolved[position]

    result = PLACEHOLDER.sub(substitute, value)
    return result if valid and plain(result) and not re.search(r'\{\d+\}|%\d+\$', result) else None


def keys_for(id, fluid):
    ns, path = id.split(':', 1)
    types = ('fluid', 'fluid_type', 'block') if fluid else ('item', 'block', 'entity')
    return [f'{kind}.{ns}.{path.replace("/", ".")}' for kind in types]


def generated_candidates(all_keys, ids, fluids):
    candidates = defaultdict(set)
    templates = [key for key in all_keys if key.startswith(('tagprefix.', 'item.gtceu.tool.', 'gtceu.fluid.'))]
    for material in sorted(key for key in all_keys if key.startswith('material.')):
        _, ns, name = material.split('.', 2)
        argument = ((material, ()),)
        for template in templates:
            if template.startswith('gtceu.fluid.'):
                for path in (name, 'molten_' + name, 'plasma_' + name, name + '_plasma', name + '_gas', 'gas_' + name):
                    fluid = f'{ns}:{path}'
                    if fluid in fluids:
                        expr = (template, argument)
                        candidates[fluid].add(expr)
                        if fluid + '_bucket' in ids:
                            candidates[fluid + '_bucket'].add(('item.gtceu.bucket', (expr,)))
                continue
            if template.startswith('item.gtceu.tool.'):
                tool = template.removeprefix('item.gtceu.tool.')
                paths = (f'{name}_{tool}', f'{name}_{tool.removesuffix("_lv")}', f'{tool}_{name}')
            else:
                prefix = template.removeprefix('tagprefix.').removeprefix('polymer.')
                paths = (FORMATS.get(prefix, '%s_' + prefix) % name, f'{prefix}_{name}_ore')
            for path in paths:
                id = f'{ns}:{path}'
                if id in ids and id not in fluids:
                    candidates[id].add((template, argument))
    return candidates


def choose(id, fluid, old_items, originals, all_keys, harvested):
    direct = [(key, ()) for key in keys_for(id, fluid) if key in all_keys]
    candidates = direct + sorted(harvested.get(id, ()))
    for locale in ('en_us', 'ru_ru'):
        observed = plain(old_items[locale].get(id))
        if not observed:
            continue
        matches = [expr for expr in candidates if plain(resolve(expr, [originals[locale]])) == observed]
        if matches:
            # The sole-argument polymer form is semantically distinct only
            # when the exported name distinguishes it. Otherwise keep the
            # choice unresolved until there is enough data to pick a form.
            if len(matches) == 1:
                return matches[0], 'verified'
            if len([expr for expr in matches if not expr[1]]) == 1:
                return next(expr for expr in matches if not expr[1]), 'direct'
            candidates = matches
    if len(candidates) == 1 and not candidates[0][1]:
        return candidates[0], 'direct'
    return None, 'ambiguous' if candidates else 'missing'


def references(expr):
    key, args = expr
    return {key}.union(*(references(arg) for arg in args))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    args = parser.parse_args()
    with zipfile.ZipFile(args.archive) as archive:
        def read(name):
            return json.loads(archive.read('localization/' + name + '.json'))
        manifest, actions, conflicts = (read(name) for name in ('manifest', 'forge-actions', 'conflicts'))
        overlay = {locale: read(locale) for locale in LOCALES}
    if not manifest['version_target'].startswith(VERSION + ' ') or set(actions) != set(ACTIONS):
        parser.error('unsupported localization archive')
    for locale, table in overlay.items():
        if not all(isinstance(value, str) for value in table.values()) or len(table) != manifest['locales'][locale]['overlay_keys']:
            parser.error('localization entries do not match the manifest')
        if table.keys() & (conflicts[locale]['kubejs_conflicts'].keys() | conflicts[locale]['resourcepack_only'].keys()):
            parser.error('unresolved conflicts or resource-pack-only keys in the baseline')

    originals = {locale: read_json(EMI / 'lang' / (locale + '.json')) for locale in LOCALES}
    old_items = {locale: {row['id']: row['label'] for row in read_json(EMI / 'items-lang' / (locale + '.json'))['items']}
                 for locale in LOCALES}
    category_keys = {row['id']: row.get('nameKey', row['id']) for row in read_json(EMI / 'categories/index.json')['categories']}
    fluids = set(read_json(EMI / 'items/index.json')['fluidRegistryIds'])
    alloy_data = read_json(ROOT / 'assets/alloys/data.json')
    fluids.update(alloy_data['metals'])
    ids = set(old_items['ru_ru']) | set(old_items['en_us']) | fluids
    ids.update(item['id'] for item in alloy_data['items'])
    tool_ids = set(alloy_data['metals']) | {item['id'] for item in alloy_data['items']}
    for recipe in read_json(EMI / 'forge-icons.json')['recipes'].values():
        tool_ids.update(recipe.get(field) for field in ('output', 'input', 'anvil') if recipe.get(field))
    all_keys = set().union(*(dictionary.keys() for dictionary in (*originals.values(), *overlay.values())))
    harvested = generated_candidates(all_keys, ids, fluids)
    names = {locale: {} for locale in LOCALES}
    standalone = {locale: {} for locale in LOCALES}
    outcomes = Counter()
    fallback = defaultdict(list)
    changed = {locale: {} for locale in LOCALES}
    covered_keys = {locale: set() for locale in LOCALES}
    site_keys = set(category_keys.values()) | {key for key in all_keys if key.startswith(('material.', 'metal.'))}
    for id in sorted(ids):
        expr, method = choose(id, id in fluids, old_items, originals, all_keys, harvested)
        outcomes[method] += 1
        if expr is None:
            fallback[method].append(id)
            continue
        used = references(expr)
        site_keys.update(used)
        for locale in LOCALES:
            dictionary = overlay[locale]
            provided = {key for key in used if key in dictionary}
            if not provided:
                fallback[locale].append(id)
                continue
            name = resolve(expr, [dictionary, originals[locale]], conflicts[locale]['kubejs_conflicts'])
            if name is None:
                fallback[locale + '_unresolved'].append(id)
                continue
            covered_keys[locale].update(provided)
            old = old_items[locale].get(id)
            # Keep the exact archive string on direct hits and the exact
            # formatted string for compound names, even if that section used
            # a separate previous name rather than the rendered EMI label.
            names[locale][id] = name
            if plain(old) != plain(name):
                changed[locale][id] = {'emi': old, 'overlay': name, 'key': expr[0]}

    for locale in LOCALES:
        for key, value in overlay[locale].items():
            if key.startswith(('material.', 'metal.')) or key in category_keys.values():
                standalone[locale][key] = value
                covered_keys[locale].add(key)
    audit = {
        'site_version': VERSION,
        'archive_sha256': hashlib.sha256(args.archive.read_bytes()).hexdigest(),
        'archive_version_note': manifest['version_target'],
        'conflict_policy': manifest['policy'],
        'archive_key_counts': manifest['locales'],
        'registry_ids': len(ids), 'matching': dict(outcomes),
        'applied_ids': {locale: len(table) for locale, table in names.items()},
        'changed_registry_labels': changed,
        'fallback_registry_ids': dict(fallback),
        'categories_without_archive_key': {
            locale: {id: key for id, key in category_keys.items() if key not in overlay[locale]} for locale in LOCALES
        },
        'emi_translation_keys_missing_in_archive': {
            locale: sorted((site_keys & originals[locale].keys()) - overlay[locale].keys()) for locale in LOCALES
        },
        'archive_keys_unreferenced_by_site': {locale: len(set(overlay[locale]) - covered_keys[locale]) for locale in LOCALES},
        'conflicts': {locale: {group: sorted(entries) for group, entries in groups.items()} for locale, groups in conflicts.items()},
    }
    # The catalog already ships identical labels through EMI. Inline only the
    # changed names and the game IDs used before EMI opens in the forge/tools.
    compact = {locale: {id: name for id, name in table.items() if id in tool_ids or id in changed[locale]}
               for locale, table in names.items()}
    data = {'version': VERSION, 'actions': actions, 'ids': compact['ru_ru'], 'enIds': compact['en_us'],
            'keys': standalone['ru_ru'], 'enKeys': standalone['en_us']}
    (ROOT / 'assets/localization/data.js').write_text('// Generated by scripts/build-localization.py.\nconst gameLocalizationData = ' +
        json.dumps(data, ensure_ascii=False, indent=2) + ';\n', encoding='utf-8')
    (ROOT / 'docs/localization-audit.json').write_text(json.dumps(audit, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'{len(ids)} registry IDs: {dict(outcomes)}')
    print('Overlay IDs:', audit['applied_ids'], 'Changes:', {locale: len(value) for locale, value in changed.items()})


if __name__ == '__main__':
    main()

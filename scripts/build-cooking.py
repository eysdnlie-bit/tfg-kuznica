"""Build the cooking site dataset from an official TFG release and its EMI snapshot."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tomllib
import zipfile

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
VERSION = '0.13.18'
EMI = ROOT / 'emi-data' / VERSION
DEST = ROOT / 'assets/cooking'
NS = ('tfc:', 'tfg:', 'firmalife:', 'beneath:', 'betterend:', 'tfcchannelcasting:')
NUTRIENTS = ('grain', 'fruit', 'vegetables', 'protein', 'dairy')
EXTENDED = ('parasites', 'toxins', 'microplastics', 'warming', 'cooling', 'nauseating', 'sugary', 'electrolytes')
POT_TYPES = {'tfc:simple_pot', 'tfc:soup_pot', 'tfc:jam_pot', 'firmalife:bowl_pot'}
MACHINES = {
    'minecraft:crafting': ['crafting'], 'minecraft:smelting': ['furnace'], 'minecraft:smoking': ['smoker'],
    'minecraft:campfire_cooking': ['campfire'], 'tfc:heating': ['firepit', 'grill'],
    'firmalife:oven': ['oven'], 'firmalife:mixing_bowl': ['mixingBowl'], 'firmalife:vat': ['vat'],
    'firmalife:drying': ['dryingMat'], 'firmalife:smoking': ['smokingRack'],
    'tfc:sealed_barrel': ['barrel'], 'tfc:instant_barrel': ['barrel'], 'tfc:instant_fluid_barrel': ['barrel'],
    'gtceu:food_processor': ['foodProcessor'], 'gtceu:food_oven': ['foodOven'],
    'tfc:quern': ['quern'], 'tfc:stomping': ['stomping'], 'tfcchannelcasting:casting': ['casting'],
    'tfc:salad': ['saladBowl'], 'tfc:sandwich': ['sandwich'],
    **{category: ['pot'] for category in POT_TYPES},
}
# These are food-bearing paths outside the usual food registry/tag. Evidence is
# still required: a live food-related recipe, or a food/drink definition.
FOOD_PATH = re.compile(r'^([^:]+):(?:food/|jar/|spice/)')
GROUPS = [
    ('sandwich', r'sandwich|(?:cheese|ham)burger|hot_dog'),
    ('salad', r'salad'),
    ('soup', r'soup|stew'),
    ('pizza', r'pizza'), ('pasta', r'lasagna|noodles|pasta|macaroni|spaghetti'),
    ('latin', r'burrito|taco|nachos|quesadilla'),
    ('sushi', r'sushi|onigiri|maki'),
    ('pastry', r'cookie|pie|cake|muffin|pastry|sweet_roll|doughnut'),
    ('bread', r'bread|toast|(?:brioche|burger)_bun'),
    ('dairy', r'cheese|yogurt|ice_cream|banana_split|gouda|chevre|feta|camembert|shosha|paneer|mozzarella'),
    ('chocolate', r'chocolate|fudge'),
    ('porridge', r'oatmeal|porridge'),
    ('potato', r'fries|poutine'),
    ('snack', r'popcorn|nut_brittle|granola'),
    ('rations', r'meal_bag|ration|calorie_paste|food_pack'),
    ('preserves', r'jam|jelly|_unsealed|freeze_dried|pickled'),
    ('protein', r'cooked_|_meat|bacon|jerky|omelet|fried_egg|scrambled_egg'),
]
FAMILY_VARIANTS = ('_bread_sandwich', '_bread_jam_sandwich', '_soup', '_salad',
                   '_bread', '_flatbread', '_flour', '_dough', '_slice')
NON_COOKING = {'tfg:greenhouse_plantable', 'gtceu:greenhouse', 'gtceu:hydroponics_facility',
               'gtceu:pisciculture_fishery', 'create:draining', 'deafission:hb_import'}
NONPLAYER = {'jellies:jellie/food/nutritional_mash': 'Корм для кормушки по KubeJS.',
             'tfg:used_foil_pack': 'Использованная упаковка с тошнотой и нулевым питанием.'}
REGISTRY = re.compile(r'^[a-z0-9_.-]+:[a-z0-9_./-]+$')


def path_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def stable_write(path, value, pretty=False):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2 if pretty else None,
                               separators=None if pretty else (',', ':')) + '\n', encoding='utf-8')


def read_emi():
    labels = {locale: {row['id']: row['label'] for row in path_json(EMI / f'items-lang/{locale}.json')['items']}
              for locale in ('ru_ru', 'en_us')}
    registry = path_json(EMI / 'items/index.json')
    fluids = set(registry['fluidRegistryIds'])
    ids = {id for table in labels.values() for id in table if REGISTRY.fullmatch(id)} | fluids
    tags, recipes = {}, []
    for file in sorted((EMI / 'shards').glob('*.json')):
        for key, data in path_json(file).items():
            if key.startswith('recipes/'):
                recipes.append(data)
            elif key.startswith('tags/') and '/items/' in key:
                ns, path = key.removeprefix('tags/').split('/items/', 1)
                tags['item', ns + ':' + path.removesuffix('.json')] = data['values']
            elif key.startswith('tags/') and '/fluids/' in key:
                ns, path = key.removeprefix('tags/').split('/fluids/', 1)
                tags['fluid', ns + ':' + path.removesuffix('.json')] = data['values']
    return ids, fluids, labels, tags, recipes


def registry_id(id):
    return re.split(r'[@{\[]', id, maxsplit=1)[0] if isinstance(id, str) else ''


def choices(value, tags, kind='item'):
    if isinstance(value, str):
        return (tags.get((kind, value[1:]), []) if value.startswith('#') else [value])
    if isinstance(value, list):
        return [id for x in value for id in choices(x, tags, kind)]
    if isinstance(value, dict):
        if 'tag' in value:
            return tags.get((kind, value['tag']), [])
        if 'item' in value:
            return [value['item']]
        return choices(value.get('ingredient'), tags, kind)
    return []


def food_stats(data, source, drink=False, kube=False):
    stats = {'source': source}
    if drink:
        base = data.get('food', {})
        stats.update({key: base[key] for key in ('hunger', 'saturation', *NUTRIENTS, *EXTENDED) if key in base})
        if 'thirst' in data:
            stats['water'] = data['thirst']
        for key in ('effects', 'consume_chance', 'consumeChance', 'may_drink_when_full'):
            if data.get(key):
                stats[key] = data[key]
        return stats
    if data.get('type') in {'dynamic', 'dynamic_bowl'}:
        return {**stats, 'dynamic': True}
    key = 'decayModifier' if kube else 'decay_modifier'
    # TFC FoodData.read defaults differ from the KubeJS builder defaults.
    if not kube:
        stats.update(hunger=4, saturation=0, water=0, decay=1)
    elif key in data:
        stats['decay'] = data[key]
    for name in ('hunger', 'saturation', 'water', *NUTRIENTS, *EXTENDED):
        if name in data and isinstance(data[name], (int, float)):
            stats[name] = data[name]
        elif not kube and name in NUTRIENTS:
            stats[name] = 0
    if key in data:
        stats['decay'] = data[key]
    return stats


def flags(node):
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from flags(value)
    elif isinstance(node, list):
        for item in node:
            yield from flags(item)


def read_sources(pack, jars, ids, tags):
    records, drinks, recipe_meta, sources = {}, {}, {}, {}
    with zipfile.ZipFile(pack) as archive:
        manifest = json.loads(archive.read('modrinth.index.json'))
        if manifest['versionId'] != VERSION:
            raise ValueError('Unexpected pack version')
        files = {Path(entry['path']).name: entry for entry in manifest['files'] if entry['path'].startswith('mods/')}
        package_prefix = 'overrides/kubejs/'
        selected_scripts = []
        for name in archive.namelist():
            path = name.removeprefix(package_prefix)
            if not name.startswith(package_prefix) or not path.endswith('.js'):
                continue
            if (path in ('startup_scripts/tfc/constants.js', 'startup_scripts/firmalife/constants.js',
                         'startup_scripts/tfg/food/constants.food.js', 'server_scripts/tfg/food/utility.food.js',
                         'server_scripts/tfg/aquaponics/data.aquaponics.js') or
                re.match(r'server_scripts/(?:minecraft|ad_astra|create_additions|jellies|wan_ancient_beasts)/data\.js$', path) or
                re.match(r'server_scripts/tfg/food/(?:data\.food|recipes\.food(?:\.[a-z_]+)?)\.js$', path)):
                selected_scripts.append(path)
        def order(path):
            return (0 if path.startswith('startup_scripts') else 1 if 'utility.' in path else 2, path)
        script_data = {path: archive.read(package_prefix + path).decode('utf-8-sig') for path in sorted(selected_scripts, key=order)}
        configurations = tomllib.loads(archive.read('server-overrides/defaultconfigs/tfc-server.toml').decode())
        fl_config = tomllib.loads(archive.read('overrides/defaultconfigs/firmalife-server.toml').decode())
        def scan(bundle, label, prefix=''):
            for name in sorted(bundle.namelist()):
                if not name.startswith(prefix) or not name.endswith('.json'):
                    continue
                path = name.removeprefix(prefix)
                if not path.startswith('data/'):
                    continue
                if '/tfc/food_items/' in path or '/tfc/drinkables/' in path:
                    data = json.loads(bundle.read(name))
                    drink = '/tfc/drinkables/' in path
                    target = drinks if drink else records
                    for id in choices(data.get('ingredient'), tags, 'fluid' if drink else 'item'):
                        id = registry_id(id)
                        if id in ids:
                            target[id] = food_stats(data, label + ':' + path, drink)
                elif '/recipes/' in path:
                    id = path.removeprefix('data/').replace('/recipes/', ':', 1).removesuffix('.json')
                    data = json.loads(bundle.read(name))
                    detail = {key: data[key] for key in ('duration', 'temperature') if isinstance(data.get(key), (int, float))}
                    if '/barrel/' in path or '/drying/' in path or '/smoking/' in path or '/oven/' in path:
                        for flag, key in (('tfc:add_trait', 'traits'), ('tfc:has_trait', 'requires'),
                                          ('tfc:lacks_trait', 'excludes')):
                            found = sorted({node['trait'] for node in flags(data) if node.get('type') == flag and 'trait' in node})
                            if found:
                                detail[key] = found
                    if detail:
                        recipe_meta[id] = {**detail, 'source': label + ':' + path}

        for jar in jars:
            if jar.name not in files or hashlib.sha512(jar.read_bytes()).hexdigest() != files[jar.name]['hashes']['sha512']:
                raise ValueError('Jar not verified by pack manifest: ' + jar.name)
            with zipfile.ZipFile(jar) as file:
                scan(file, jar.name)
            sources[jar.name] = files[jar.name]['hashes']['sha512']
        scan(archive, 'KubeJS', package_prefix)
    result = subprocess.run(['node', ROOT / 'scripts/read-cooking-kubejs.mjs'], check=True, capture_output=True,
                            input=json.dumps({'files': script_data, 'items': sorted(ids),
                                              'tags': {id: value for (kind, id), value in tags.items() if kind == 'item'}}),
                            text=True, encoding='utf-8')
    kube = json.loads(result.stdout)
    for id, data in kube['foods'].items():
        if id in ids:
            records[id] = food_stats(data, 'KubeJS:' + data['source'], kube=True)
    for id, data in kube['drinks'].items():
        if id in ids:
            drinks[id] = food_stats(data, 'KubeJS:' + data['source'], drink=True)
    for alcohol in kube['alcohols']:
        for id in (alcohol.get('id'), alcohol.get('agedId'), alcohol.get('vintageId')):
            if id in ids and id not in drinks:
                drinks[id] = {'source': 'KubeJS:startup_scripts/tfg/food/constants.food.js'}
    food = configurations['mechanics']['player']
    traits = {id: configurations['mechanics']['foodTraits'][key] for id, key in (
        ('tfc:salted', 'traitSaltedModifier'), ('tfc:brined', 'traitBrinedModifier'),
        ('tfc:pickled', 'traitPickledModifier'), ('tfc:preserved', 'traitPreservedModifier'),
        ('tfc:vinegar', 'traitVinegarModifier'), ('tfc:wood_grilled', 'traitWoodGrilledModifier'),
        ('tfc:charcoal_grilled', 'traitCharcoalGrilledModifier'))}
    for id in ('dried', 'smoked', 'oven_baked', 'shelved', 'shelved_2', 'shelved_3', 'hung', 'hung_2', 'hung_3', 'fermented'):
        traits['firmalife:' + id] = fl_config['foodTraits']['trait' + id.capitalize() + 'Modifier']
    traits['tfg:refrigerating'] = 0.125
    traits['tfg:freeze_dried'] = 0.02
    return records, drinks, {**recipe_meta, **kube['metadata']}, kube, sources, {
        'baseDays': 22, 'globalModifier': food['foodDecayModifier'], 'traits': traits,
    }


def component(raw):
    kind = raw.get('kind')
    if kind == 'list':
        entries = [part for entry in raw.get('entries', []) if (part := component(entry))]
        return {'kind': 'list', 'entries': entries, **({'amount': raw['amount']} if 'amount' in raw else {})} if entries else None
    if kind == 'tag':
        type = raw.get('tagKind') or 'item'
        return {'kind': 'tag', 'type': type, 'tag': raw['tag'], 'display': registry_id(raw.get('displayId')),
                'amount': raw.get('amountMb', raw.get('amount')) if type == 'fluid' else raw.get('amount', 1)}
    if kind in {'item', 'fluid'} and raw.get('id'):
        part = {'kind': kind, 'id': registry_id(raw['id']),
                'amount': raw.get('amountMb') if kind == 'fluid' else raw.get('amount', 1)}
        if part['id'] != raw['id']:
            part['variant'] = raw['id']
        for extra in ('chance', 'probability'):
            if extra in raw:
                part[extra] = raw[extra]
        return part


def collect(record, role):
    components = []
    aggregated = {}
    for widget in record['widgets']:
        if widget.get('role') != role or not widget.get('interaction'):
            continue
        part = component(widget['interaction'])
        if not part:
            continue
        # Keep alternative list slots independent. Aggregate identical simple
        # item slots only; the sum is the amount the game consumes or returns.
        if part['kind'] != 'list' and part.get('amount') is not None and 'chance' not in part and 'probability' not in part:
            key = tuple((k, v) for k, v in part.items() if k != 'amount')
            if key in aggregated:
                components[aggregated[key]]['amount'] += part['amount']
                continue
            aggregated[key] = len(components)
        components.append(part)
    return components


def members(part, tags):
    match part['kind']:
        case 'tag':
            return [id for value in tags.get((part['type'], part['tag']), []) if (id := registry_id(value))]
        case 'list':
            return [id for entry in part['entries'] for id in members(entry, tags)]
        case _:
            return [part['id']]


def game_recipe_id(id):
    return id.removeprefix('toomanyrecipeviewers:/').replace('/', ':', 1) if id.startswith('toomanyrecipeviewers:/') else id


def category(id, drink, stats, paths, inedible, tags):
    path = id.split(':', 1)[1]
    if drink:
        return 'drink', 'drink'
    family = next((key for key, pattern in GROUPS if re.search(pattern, path)), 'other')
    raw_batch = re.search(r'/raw_(?:pizza|lasagna|fries|burger_patty|batter|dino_nugget)', path)
    if inedible or raw_batch or re.search(r'_uncooked|_unbaked|_blend|_dough$|_curdles|_mix(?:_|$)|cake_base', path):
        return 'intermediate', family
    if family == 'other' and re.search(r'honeyed_apple|popped_chorus_fruit|_curd$', path):
        return 'prepared', family
    if (id in tags['raw'] or re.search(r'/raw_|/rotten_|_root_product|_berry_product', path)) and not re.search(r'cooked|smoked|baked', path):
        return 'raw', family
    if id in tags['ingredients'] or '/spice/' in '/' + path or path.startswith(('spice/', 'powder/')):
        return 'ingredient', family
    if paths or stats.get('dynamic') or family != 'other':
        return 'prepared', family
    return 'raw', family


def group_id(id, family):
    ns, path = id.split(':', 1)
    leaf = path.rsplit('/', 1)[-1]
    if path.startswith('jar/'):
        return ns + ':preserves'
    if leaf.endswith('_unsealed'):
        return id.removesuffix('_unsealed')
    if family in {'salad', 'soup', 'sandwich', 'bread', 'other'}:
        for suffix in FAMILY_VARIANTS:
            if leaf.endswith(suffix) and leaf.removesuffix(suffix) in {*NUTRIENTS, 'barley', 'maize', 'oat', 'rice', 'rye', 'wheat'}:
                return ns + ':' + suffix.strip('_')
    return id


def details_for_food(details, id):
    return (details and '/food/' in details.get('source', '')) or id.startswith(('firmalife:', 'tfc:'))


def build_catalog(ids, fluids, labels, tags, export, records, drinks, meta, kube):
    registry = kube['registry']
    known = set(records) | set(drinks) | set(registry) | set(tags.get(('item', 'tfc:foods'), []))
    tags_used = {}
    used_ids = set()
    cooked = defaultdict(list)
    candidates = {}
    reasons = {}
    for id, reason in NONPLAYER.items():
        if id in ids:
            reasons[id] = reason
    for id in known:
        if id not in ids:
            reasons[id] = 'Отсутствует в реестре EMI 0.13.18.'
    known &= ids
    known.difference_update(NONPLAYER)
    # Expand to registered cooking intermediates and food-path outputs of the
    # live export. Tags are resolved by registry, never from the example icon.
    for row in export:
        id = game_recipe_id(row['id'])
        category_key = row['category']
        if (category_key.startswith(('remi:', 'emi:')) or category_key in NON_COOKING or
                'recycling' in category_key or '/recycling/' in id):
            continue
        outputs = collect(row, 'output')
        if not outputs:
            continue
        output_ids = {id for part in outputs for id in members(part, tags)}
        culinary_paths = {id for id in output_ids if id.startswith(NS) and FOOD_PATH.match(id)}
        if category_key in MACHINES or id.startswith(('tfg:food_', 'firmalife:')):
            known.update(culinary_paths & ids - NONPLAYER.keys())
        previous = candidates.get(id)
        # Some native EMI recipes are also exported by TooManyRecipeViewers.
        # Keep one link and prefer the record with more actual interactions.
        score = lambda record: sum(widget.get('interaction') is not None for widget in record['widgets'])
        if not previous or score(row) > score(previous[0]) or score(row) == score(previous[0]) and row['id'] == id:
            candidates[id] = (row, outputs, output_ids)

    # Include food fluids not necessarily drunk from the world. A recipe
    # output tagged as a kitchen oil or milk is a culinary ingredient.
    food_fluids = set()
    for (kind, tag), values in tags.items():
        if kind == 'fluid' and (tag in {'firmalife:oils', 'tfc:milks'} or tag.startswith('tfg:alcohols')):
            food_fluids.update(registry_id(id) for id in values)
    # Culinary liquids linked by ID from the verified cookery scripts.
    for id, detail in meta.items():
        if id.startswith('gtceu:food_processor/') and id.rsplit('/', 1)[-1] in {
            'cultured_milk_from_fruit_leaf', 'cultured_milk_from_yogurt', 'brown_gravy',
        }:
            source = candidates.get(id)
            if source:
                food_fluids.update(target for target in source[2] if target in fluids)
    known.update(food_fluids & fluids)
    if 'tfg:cultured_milk' in fluids and any('tfg:cultured_milk' in output_ids for _, _, output_ids in candidates.values()):
        known.add('tfg:cultured_milk')
    recipes = {}
    for id, (row, outputs, all_outputs) in sorted(candidates.items()):
        key = row['id']
        targets = sorted((all_outputs & known) - {'minecraft:water', 'tfc:river_water', 'tfc:salt_water'})
        inputs = collect(row, 'input')
        if not targets or not inputs:
            continue
        category_key = row['category']
        if category_key == 'minecraft:crafting' and not any(
            widget.get('role') == 'input' for widget in row['widgets']):
            continue
        # Suppress broad multi-material recycling recipes which are not food
        # preparation; return-bearing outputs remain visible on real recipes.
        if re.search(r'emptying|unpacking|decomp|recycling', category_key + ' ' + id) and len(targets) != len(all_outputs):
            continue
        catalysts = collect(row, 'catalyst')
        # KubeJS shaped cooks use tools without consuming them. Classify
        # only the generic tool tags in the workbench export.
        if category_key == 'minecraft:crafting':
            tools = [part for part in inputs if part['kind'] == 'tag' and part['tag'].startswith('forge:tools/')]
            inputs = [part for part in inputs if part not in tools]
            catalysts.extend(tools)
        if not inputs:
            continue
        # Ingredient-agnostic process outputs may include a food liquid as
        # a chemical by-product. Include culinary fluids only when the role
        # of the fluid is corroborated by a food input or a cooking source.
        if all(target in fluids for target in targets) and category_key not in MACHINES and not any(
            recipe_part in known for part in inputs for recipe_part in members(part, tags)
        ) and not details_for_food(meta.get(id), id):
            continue
        details = meta.get(id, {})
        method = MACHINES.get(category_key, [category_key])
        value = {'id': id, 'emi': key, 'category': category_key, 'equipment': method,
                 'inputs': inputs, 'outputs': outputs, 'catalysts': catalysts}
        if isinstance(details.get('duration'), (int, float)) and details['duration'] > 0:
            value['ticks'] = details['duration']
        if isinstance(details.get('temperature'), (int, float)):
            value['temperature'] = details['temperature']
        if value.get('ticks') and type(details.get('EUt')) in (int, float) and details['EUt'] > 0:
            value['euPerTick'] = details['EUt']
        if type(details.get('circuit')) is int:
            value['circuit'] = details['circuit']
        provider = details.get('provider')
        if isinstance(provider, dict):
            stack = provider.get('stack')
            stack_id = re.sub(r'^\d+x\s+', '', stack) if isinstance(stack, str) else None
            if stack_id in targets or stack_id is None:
                traits = [key for key in provider.get('traits', []) if isinstance(key, str)]
                if traits:
                    value['traits'] = traits
                if provider.get('base') and stack_id in targets:
                    value['meal'] = food_stats(provider['base'], 'KubeJS:' + details['source'], kube=True)
                    value['meal']['dynamic'] = True
                    value['mealTarget'] = stack_id
        for field in ('traits', 'requires', 'excludes'):
            if details.get(field):
                value[field] = sorted(set(value.get(field, ())) | set(details[field]))
        if category_key in ('tfc:jam_pot', 'tfc:soup_pot') and len(outputs) == 1 and outputs[0].get('amount'):
            tag = 'tfc:empty_jar_with_lid' if category_key == 'tfc:jam_pot' else 'tfc:soup_bowls'
            if tags.get(('item', tag)):
                value['serving'] = [{'kind': 'tag', 'type': 'item', 'tag': tag, 'amount': outputs[0]['amount']}]
        if details.get('source'):
            value['source'] = details['source']
        if category_key == 'tfc:soup_pot':
            value['dynamic'] = 'soup'
        # Same-ID curing/brining recipes change the food trait only.
        if any(id in members(part, tags) for id in targets for part in inputs) and (
            category_key in {'firmalife:smoking', 'firmalife:drying', 'tfc:sealed_barrel', 'tfc:instant_barrel'} or value.get('traits')
        ):
            if category_key == 'firmalife:smoking' and not value.get('traits'):
                value['traits'] = ['firmalife:smoked']
            value['preservation'] = True
        recipes[key] = value
        for id in targets:
            cooked[id].append(row['id'])

    salad_ids = sorted(set(tags.get(('item', 'tfc:salads'), [])) & known)
    if salad_ids and tags.get(('item', 'tfc:foods/usable_in_salad')):
        key = 'tfc:salad'
        recipes[key] = {
            'id': key, 'category': key, 'equipment': MACHINES[key], 'dynamic': 'salad',
            'source': 'Core-Modern/0.9.34:SaladContainer.java',
            'inputs': [
                {'kind': 'tag', 'type': 'item', 'tag': 'tfc:foods/usable_in_salad', 'min': 1, 'amount': 5},
                {'kind': 'tag', 'type': 'item', 'tag': 'tfc:salad_bowls', 'amount': 1},
            ],
            'outputs': [{'kind': 'tag', 'type': 'item', 'tag': 'tfc:salads', 'amount': 1}],
            'catalysts': [],
        }
        for id in salad_ids:
            cooked[id].append(key)

    classification = {
        'raw': {id for tag in ('tfc:foods/fruits', 'tfc:foods/vegetables', 'tfc:foods/raw_meats')
                for id in tags.get(('item', tag), [])},
        'ingredients': {id for tag in ('tfc:foods/flour', 'tfc:sweetener', 'tfg:seasonings')
                        for id in tags.get(('item', tag), [])},
    }
    products = {}
    for id in sorted(known):
        item = registry.get(id, {})
        is_drink = id in drinks or item.get('drinkable') or id in food_fluids and any(
            word in id for word in ('beer', 'whiskey', 'wine', 'mead', 'rum', 'vodka', 'cider', 'sake'))
        stats = dict(drinks.get(id, records.get(id, {})))
        if item.get('effect'):
            stats['effects'] = item['effect'] if isinstance(item['effect'], list) else [item['effect']]
        if item.get('inedible') and not cooked[id] and id not in classification['ingredients']:
            reasons[id] = 'Промежуточный предмет. Активный способ приготовления или применение в кулинарии не подтверждены.'
            continue
        if id in fluids and not is_drink:
            kind, family = 'ingredient', 'other'
        else:
            paths = [ref for ref in cooked[id] if not recipes[ref].get('preservation')]
            kind, family = category(id, is_drink, stats, paths, item.get('inedible'), classification)
        product = {'id': id, 'kind': kind, 'family': family, 'group': group_id(id, family),
                   'mod': id.split(':', 1)[0], 'fluid': id in fluids, 'recipes': cooked[id]}
        if stats:
            product['nutrition'] = stats
        source = stats.get('source') or item.get('source')
        product['source'] = source or ('EMI tag tfc:foods' if id in tags.get(('item', 'tfc:foods'), []) else 'EMI recipe output')
        products[id] = product

    for key in tuple(recipes):
        if not any(key in product['recipes'] for product in products.values()):
            del recipes[key]
    for recipe in recipes.values():
        for part in recipe['inputs'] + recipe['catalysts'] + recipe['outputs'] + recipe.get('serving', []):
            queue = [part]
            while queue:
                p = queue.pop()
                if p['kind'] == 'list':
                    queue.extend(p['entries'])
                elif p['kind'] == 'tag':
                    key = (p['type'], p['tag'])
                    values = sorted({registry_id(value) for value in tags.get(key, []) if registry_id(value) in ids})
                    tags_used['#' + key[0] + ':' + key[1]] = values
                    used_ids.update(values)
                    if p.get('display'):
                        used_ids.add(p['display'])
                else:
                    used_ids.add(p['id'])
    labels_used = {}
    for id in sorted(used_ids | set(products)):
        labels_used[id] = [labels[lang].get(id, id) for lang in ('ru_ru', 'en_us')]
    for id in sorted(ids - set(products) - reasons.keys()):
        if id.startswith(NS) and FOOD_PATH.match(id):
            reasons[id] = 'Есть игровой ID, но выгрузка не подтвердила активный пищевой рецепт, регистрацию питания или тег еды.'
    return products, recipes, tags_used, labels_used, reasons


def make_icons(used):
    source = path_json(EMI / 'icons/index.json')
    cell = source['cellSize']
    columns = 32
    keys = [id for id in sorted(used) if id in source['items']]
    grid = Image.new('RGBA', (columns * cell, ((len(keys) + columns - 1) // columns) * cell))
    pages = {}
    for index, id in enumerate(keys):
        entry = source['items'][id]
        page = entry['page']
        if page not in pages:
            pages[page] = Image.open(EMI / 'icons' / source['pages'][page]['file']).convert('RGBA')
        x, y = entry['x'], entry['y']
        icon = pages[page].crop((x, y, x + cell, y + cell))
        grid.paste(icon, ((index % columns) * cell, (index // columns) * cell))
    grid.save(DEST / 'icons.webp', lossless=True, method=6)
    return {id: index for index, id in enumerate(keys)}, columns


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pack', type=Path)
    parser.add_argument('jars', type=Path, nargs='+')
    args = parser.parse_args()
    required = {'TerraFirmaGreg-Core-Modern-0.9.34.jar', 'Firmalife-1.20.1-2.1.28.jar', 'afc-1.0.23-1.20.1.jar',
                'beneath-1.20.1-1.0.6.jar'}
    if not required <= {path.name for path in args.jars}:
        parser.error('the pinned Core, Firmalife, AFC and Beneath jars are required')
    ids, fluids, labels, tags, export = read_emi()
    food, drinks, meta, kube, sources, storage = read_sources(args.pack, args.jars, ids, tags)
    products, recipes, tag_map, label_map, excluded = build_catalog(ids, fluids, labels, tags, export, food, drinks, meta, kube)
    icons, columns = make_icons(label_map)
    dynamic = {
        'salad': {'min': 1, 'max': 5, 'hunger': 4, 'decay': 4, 'scale': 0.75,
                  'tag': '#item:tfc:foods/usable_in_salad'},
        'soup': {'min': 3, 'max': 5, 'hunger': 4, 'decay': 3.5, 'water': 20, 'saturation': 2, 'penaltyPerIngredient': .05,
                 'tag': '#item:tfc:foods/usable_in_soup'},
    }
    dataset = {'version': VERSION, 'products': products, 'recipes': recipes, 'tags': tag_map, 'names': label_map,
               'icons': icons, 'columns': columns, 'storage': storage, 'dynamic': dynamic}
    stable_write(DEST / 'data.json', dataset)
    missing = sorted(id for id, product in products.items() if not product.get('nutrition') or
                     not any(metric in product['nutrition'] for metric in ('hunger', 'water', 'saturation', *NUTRIENTS)))
    methods = Counter(method for recipe in recipes.values() for method in recipe['equipment'])
    report = {
        'version': VERSION, 'verified_jars': sources, 'emi_recipes_scanned': len(export),
        'registry_ids_scanned': len(ids), 'products': len(products),
        'products_by_type': dict(Counter(product['kind'] for product in products.values())),
        'products_by_mod': dict(Counter(product['mod'] for product in products.values())),
        'recipes': len(recipes), 'recipes_by_category': dict(Counter(recipe['category'] for recipe in recipes.values())),
        'recipes_by_equipment': dict(methods),
        'families': {family: sorted(product['id'] for product in products.values() if product['family'] == family)
                     for family in sorted({product['family'] for product in products.values()})},
        'recipes_with_base_energy': sum('euPerTick' in recipe for recipe in recipes.values()),
        'without_verified_nutrition': missing,
        'without_cookery_recipe': sorted(id for id, product in products.items() if not product['recipes']),
        'without_exported_icon': sorted(set(products) - set(icons)),
        'excluded_candidates': excluded, 'kubejs_extraction_notes': kube['issues'],
        'excluded_recipe_views': sorted(NON_COOKING | {'remi:*', 'emi:*', '*_recycling', '/recycling/'}),
        'scope_for_water': 'Water is shown as a drink; incidental industrial outputs are omitted.',
        'coverage': 'EMI 0.13.18 + declared TFC food/drink data and selected KubeJS food scripts. Custom interactions that neither export nor expose food definitions are not exhaustively detected.',
    }
    stable_write(ROOT / 'docs/cooking-audit.json', report, pretty=True)
    print(len(products), 'products', len(recipes), 'recipes', len(icons), 'original icons', len(missing), 'without nutrition')
    print('KubeJS:', len(meta), 'recipe metadata records,', kube['issues'])


if __name__ == '__main__':
    main()

"""Build the 0.13.18 metal equivalents and supplemental recipe atlas from game data."""
import argparse
from collections import defaultdict
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
EMI = ROOT / 'emi-data/0.13.18'
OUT = ROOT / 'assets/craft-plan'
# Real metal/alloy fluids. TFC ceramic forms, ores and nonmetal GT
# materials such as redstone, glass and polymers are distinct.
METALS = set('''aluminium annealed_copper antimony arsenic_bronze battery_alloy beryllium bismuth bismuth_bronze black_bronze
black_steel blue_steel brass bronze cadmium chromium cobalt cobalt_brass copper cupronickel darmstadtium
duranium electrum europium gallium gold hastelloy_c_276 hsse hssg hsss indium invar iron iridium kanthal
lead lithium magnalium manganese mercury molybdenum naquadah naquadah_alloy naquadria neodymium
neutronium nichrome nickel niobium niobium_nitride niobium_titanium osmium osmium_iridium palladium
pig_iron platinum plutonium plutonium_241 potin red_alloy red_steel rhodium rhodium_plated_palladium
rose_gold ruthenium ruthenium_trinium_americium_neutronate samarium silver soldering_alloy
stainless_steel steel sterling_silver tantalum tellurium thorium tin tin_alloy titanium tritanium
trinium tungsten tungsten_carbide tungsten_steel ultimet uranium uranium_235 vanadium vanadium_gallium
vanadium_steel wrought_iron zinc zirconium weak_inconel_718 inconel_718 homogenized_inconel_718'''.split())
GT_FORMS = re.compile(r'forge:(?:ingots|double_ingots|nuggets|dusts|small_dusts|tiny_dusts|plates|double_plates|dense_plates|sheets|double_sheets|bolts|screws|rings|rods|gears|small_gears|springs|small_springs|rotors|storage_blocks|foils|fine_wires|(?:single|double|quadruple|octal|hex)_(?:wires|cables))(?:/long)?/')


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def base(id):
    return re.split(r'[@{\[]', id or '', maxsplit=1)[0]


def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def material(id):
    if id.startswith('tfc:metal/') and id.split('/')[-1].startswith(('high_carbon_', 'weak_', 'pig_iron')):
        return id
    ns, _, name = id.partition(':')
    name = name.removeprefix('molten_')
    return f'{ns}:{name}' if ns in ('gtceu', 'tfg') and name in METALS else None


def widgets(row, role):
    return [w['interaction'] for w in row['widgets'] if w['role'] == role and w.get('interaction')]


def sample_ids(item, tags):
    if item.get('kind') == 'tag' and item.get('tagKind') == 'item':
        return tags.get(item['tag'], ())
    if item.get('kind') == 'item':
        return [item.get('id')]
    return ()


def metal_data(rows, tags, fluid_ids, item_ids):
    liquids = {id: metal for id in sorted(fluid_ids) if (metal := material(id))}
    heating, casting, extraction = (defaultdict(set) for _ in range(3))
    forms = defaultdict(set)
    for tag, items in tags.items():
        match = GT_FORMS.match(tag)
        if match and tag[match.end():] in METALS:
            for id in items:
                forms[base(id)].add(tag[match.end():])
    for row in rows:
        ins, outs = widgets(row, 'input'), widgets(row, 'output')
        category = row['category']
        if category in ('gtceu:extractor', 'gtceu:extractor_recycling'):
            # An insulated wire can return polymer as a by-product. Only a
            # unique known metal fluid is relevant, and the form tag below
            # must still identify that same material.
            outs = [output for output in outs if output.get('kind') == 'fluid' and output.get('id') in liquids]
        if len(ins) != 1 or len(outs) != 1:
            continue
        i, o = ins[0], outs[0]
        if category in ('tfc:heating', 'gtceu:extractor', 'gtceu:extractor_recycling'):
            fluid, part = o, i
            volume = fluid.get('amountMb')
            target = heating if category == 'tfc:heating' else extraction
        elif category in ('tfc:casting', 'gtceu:fluid_solidifier'):
            fluid, part = i, o
            count = part.get('amount', 1)
            volume = fluid.get('amountMb')
            if not isinstance(volume, int) or not isinstance(count, int) or count < 1 or volume % count:
                continue
            volume //= count
            target = casting
        else:
            continue
        metal = liquids.get(fluid.get('id'))
        if not metal or not isinstance(volume, int) or volume <= 0 or fluid['kind'] != 'fluid':
            continue
        if target is not casting and part.get('amount', 1) != 1:
            continue
        for id in sample_ids(part, tags):
            item = base(id)
            if item not in item_ids:
                continue
            if target is extraction and metal.split(':')[-1] not in forms[item]:
                continue
            target[item].add((metal, volume))
    data = {}
    for id in sorted(heating.keys() | casting.keys() | extraction.keys()):
        groups = [heating.get(id, set()), casting.get(id, set()), extraction.get(id, set())]
        # TFC may change the metal's identity when heating (e.g. wrought iron
        # becomes cast iron). Use the matching production/material form if
        # the active pack also defines one. Only fall back to heating yield
        # if no matching form data exists.
        matching = [{entry for entry in group if entry[0].split(':')[-1] in forms[id]} for group in groups]
        candidates = next((group for group in [*matching, *groups] if group), set())
        if len(candidates) == 1:
            data[id] = next(iter(candidates))
    return {'version': '0.13.18', 'items': data, 'fluids': liquids}


def references(interaction):
    if interaction and interaction.get('kind') == 'list':
        for entry in interaction.get('entries', []):
            yield from references(entry)
    elif interaction:
        yield base(interaction.get('id') or interaction.get('displayId'))


def add_assets(root, zip, prefix=''):
    for name in zip.namelist():
        if name.startswith(prefix + 'assets/') and ('/models/' in name or '/textures/' in name) and name.endswith(('.png', '.json')):
            root[name.removeprefix(prefix)] = zip


def texture_provider(id, assets):
    ns, _, name = id.partition(':')
    special = {'ae2:paint': 'assets/ae2/textures/block/paint1.png'}
    if id in special and special[id] in assets:
        return special[id], None

    def model_data(resource, default):
        namespace, sep, path = resource.partition(':')
        if not sep:
            namespace, path = default, namespace
        return namespace, f'assets/{namespace}/models/{path}.json'

    models = [ns + ':item/' + name, ns + ':block/' + name]
    for resource in models:
        textures, visited, faces = {}, set(), []
        while resource:
            namespace, model = model_data(resource, ns)
            if model not in assets or model in visited:
                break
            visited.add(model)
            try:
                data = json.loads(assets[model].read(next(n for n in ('client-overrides/kubejs/'+model, model) if n in assets[model].NameToInfo)))
            except (ValueError, StopIteration):
                break
            textures = {**data.get('textures', {}), **textures}
            if not faces:
                for element in data.get('elements', []):
                    for side in ('south', 'north', 'up'):
                        face = element.get('faces', {}).get(side)
                        if face and 'uv' in face:
                            x, y, right, bottom = face['uv']
                            if abs(x-right)*abs(y-bottom) > 0:
                                faces.append((face['texture'].lstrip('#'), (min(x,right),min(y,bottom),max(x,right),max(y,bottom))))
            resource = data.get('parent')
        for key, uv in [('layer0', None), *faces, *((key, None) for key in ('front', 'side', 'all', 'top', 'particle', '0', '1'))]:
            texture = textures.get(key)
            visited = set()
            while texture and texture.startswith('#') and texture not in visited:
                visited.add(texture)
                texture = textures.get(texture[1:])
            if not texture or texture.startswith('#'):
                continue
            namespace, sep, path = texture.partition(':')
            if not sep:
                namespace, path = ns, namespace
            path = f'assets/{namespace}/textures/{path}.png'
            if path in assets:
                return path, uv
    for folder in ('item', 'block'):
        path = f'assets/{ns}/textures/{folder}/{name}.png'
        if path in assets:
            return path, None
    return None


def icon_data(ids, catalog, assets):
    atlas = read(EMI / 'icons/index.json')
    cell = atlas['cellSize']
    pages = [Image.open(EMI / 'icons' / p['file']).convert('RGBA') for p in atlas['pages']]
    blank = []
    for id, entry in atlas['items'].items():
        x, y = entry['x'], entry['y']
        if not pages[entry['page']].crop((x, y, x + cell, y + cell)).getbbox():
            blank.append(id)
    missing = (ids - atlas['items'].keys()) | {base(id) for id in blank if base(id) == id}
    pictures, sources = {}, {}
    for id in sorted(missing):
        if ':' not in id or id.startswith('#'):
            continue
        location = texture_provider(id, assets)
        if not location:
            continue
        path, uv = location
        file = assets[path]
        source = 'client-overrides/kubejs/' + path if 'client-overrides/kubejs/' + path in file.NameToInfo else path
        with Image.open(BytesIO(file.read(source))) as texture:
            texture = texture.convert('RGBA')
            if Path(path).name.startswith('marking_'):
                # The original texture includes transparent margins.
                image = texture
            elif uv:
                x, y, r, b = uv
                image = texture.crop(tuple(round(v * size / 16) for v, size in zip((x,y,r,b), (*texture.size, *texture.size))))
            else:
                height = min(texture.height, texture.width)
                image = texture.crop((0, 0, texture.width, height))
            bounds = image.getbbox()
            if not bounds:
                continue
            image = image.crop(bounds)
            image.thumbnail((28, 28), Image.Resampling.NEAREST)
            pictures[id] = image
            sources[id] = source
    columns = 16
    output = Image.new('RGBA', (columns*32, max(1, (len(pictures)+columns-1)//columns)*32))
    index = {}
    for n, (id, image) in enumerate(pictures.items()):
        x, y = n % columns * 32, n // columns * 32
        output.paste(image, (x + (32-image.width)//2, y + (32-image.height)//2))
        index[id] = [x, y]
    output.save(OUT / 'icons.webp', lossless=True)
    (OUT / 'icons.js').write_text('const craftExtraIcons = ' + json.dumps({
        'width': output.width, 'height': output.height, 'items': index, 'blank': sorted(blank),
    }, separators=(',', ':')) + ';\n', encoding='utf-8')
    no_art = sorted(id for id in catalog if (id not in atlas['items'] or id in blank) and id not in index
                    and (base(id) not in atlas['items'] or base(id) in blank) and base(id) not in index)
    return {'catalogItems': len(catalog), 'recovered': sources, 'catalogWithoutExactArt': no_art}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pack', type=Path)
    parser.add_argument('jars', type=Path, nargs='*')
    args = parser.parse_args()
    pack = ZipFile(args.pack)
    manifest = json.loads(pack.read('modrinth.index.json'))
    if manifest['versionId'] != '0.13.18':
        raise ValueError('expected 0.13.18')
    checksums = {Path(entry['path']).name: entry['hashes']['sha1'] for entry in manifest['files']}
    checksums['minecraft-client-1.20.1.jar'] = '0c3ec587af28e5a785c0b4a7b8a30f9a8f78f838'
    checksums['appliedenergistics2-forge-15.5.8-uelm.jar'] = '652256c4a2bdb384def46b2344c18a502c23eab4'
    assets = {}
    for path in args.jars:
        if hashlib.sha1(path.read_bytes()).hexdigest() != checksums.get(path.name):
            raise ValueError('unverified jar ' + path.name)
        add_assets(assets, ZipFile(path))
    add_assets(assets, pack, 'client-overrides/kubejs/')
    catalog = {row['id'] for row in read(EMI / 'items-lang/ru_ru.json')['items']}
    item_ids = {base(id) for id in catalog}
    fluid_ids = set(read(EMI / 'items/index.json')['fluidRegistryIds'])
    rows, tags, ids = [], {}, set(item_ids)
    for path in sorted((EMI / 'shards').glob('*.json')):
        for key, row in read(path).items():
            if key.startswith('recipes/'):
                if row['category'] in {'tfc:heating','gtceu:extractor','gtceu:extractor_recycling',
                                       'tfc:casting','gtceu:fluid_solidifier'}:
                    rows.append(row)
                for widget in row.get('widgets', []):
                    ids.update(references(widget.get('interaction')))
            elif key.startswith('tags/') and '/items/' in key:
                namespace, name = key.removeprefix('tags/').split('/items/', 1)
                tags[namespace + ':' + name.removesuffix('.json')] = row['values']
    data = metal_data(rows, tags, fluid_ids, item_ids)
    write('metals.json', data)
    audit = icon_data(ids, catalog, assets)
    audit.update(metalForms=len(data['items']), metalFluids=len(data['fluids']),
                 sources={path.name: checksums[path.name] for path in args.jars})
    (ROOT / 'docs/craft-support-audit.json').write_text(json.dumps(audit, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(len(audit['recovered']), 'extra game textures;', audit['catalogWithoutExactArt'])
    print(len(data['items']), 'metal forms;', len(data['fluids']), 'metal fluids')


if __name__ == '__main__':
    main()

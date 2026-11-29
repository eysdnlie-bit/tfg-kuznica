"""Build the TFC alloy optimizer dataset from the pinned pack, Core jar and EMI mirror."""
import argparse
from collections import defaultdict
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import tomllib
import zipfile

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
EMI = ROOT / "emi-data" / "0.13.18"
DEST = ROOT / "assets" / "alloys"
CORE = "TerraFirmaGreg-Core-Modern-0.9.34.jar"
BASE = "overrides/kubejs/"
FLUID_METADATA = "data/tfc/tfc/metals/"
ALLOY_METADATA = "data/tfc/recipes/alloy/"
SOURCE_PREFIX = "toomanyrecipeviewers:/"
METAL_NAME = {"gtceu:iron": "Чугун"}
# These ingredients have a verified size <= SMALL and a stack >= 16.
# See Core item_sizes and TFG kubejs/server_scripts/tfg/data.js.
VESSEL_TAGS = {
    "tfc:ore_pieces", "tfc:small_ore_pieces", "forge:dusts", "forge:pure_dusts",
    "forge:impure_dusts", "forge:tiny_dusts", "forge:small_dusts", "forge:nuggets",
}
LARGE_TAGS = {
    "forge:ingots", "forge:double_ingots", "forge:plates", "forge:double_plates",
    "forge:dense_plates", "forge:rods/long", "forge:gears", "forge:small_gears",
    "forge:springs", "forge:rotors", "forge:hot_ingots",
}


def recipe_id(record):
    rid = record["id"]
    return rid[len(SOURCE_PREFIX):].replace("/", ":", 1) if rid.startswith(SOURCE_PREFIX) else rid


def percent(value):
    fraction = Decimal(str(value)) * 10000
    assert fraction == fraction.to_integral_value()
    return int(fraction)


def liquid_name(fluid, labels):
    return METAL_NAME.get(fluid, labels.get(fluid, fluid)).removesuffix(" (Жидкость)")


def clean(value):
    return re.sub(r"§[0-9a-fk-orx]", "", value, flags=re.I).strip()


def read_pack(pack_path, core_path):
    with zipfile.ZipFile(pack_path) as pack, zipfile.ZipFile(core_path) as core:
        manifest = json.loads(pack.read("modrinth.index.json"))
        artifact = next(file for file in manifest["files"] if file["path"] == "mods/" + CORE)
        assert manifest["versionId"] == "0.13.18"
        assert hashlib.file_digest(core_path.open("rb"), "sha512").hexdigest() == artifact["hashes"]["sha512"]
        config = tomllib.loads(pack.read("server-overrides/defaultconfigs/tfc-server.toml").decode())
        client = tomllib.loads(pack.read("client-overrides/defaultconfigs/tfc-server.toml").decode())
        for section, group, key in [
            ("blocks", "crucible", "crucibleCapacity"),
            ("items", "smallVessel", "smallVesselCapacity"),
            ("items", "smallVessel", "smallVesselMaximumItemSize"),
            ("blocks", "pitKiln", "pitKilnTemperature1"),
        ]:
            assert config[section][group][key] == client[section][group][key]
        assert config["items"]["smallVessel"]["smallVesselMaximumItemSize"] == "SMALL"
        assert re.search(r'(?s)modId = "tfc"\s+version = "3\.2\.28"', core.read("META-INF/mods.toml").decode())
        core_labels = json.loads(core.read("assets/tfc/lang/ru_ru.json"))
        fluid_labels = {
            "tfc:" + key.removeprefix("fluid.tfc.").replace(".", "/"): value
            for key, value in core_labels.items() if key.startswith("fluid.tfc.")
        }
        metals = {}
        for path in core.namelist():
            if path.startswith(FLUID_METADATA) and path.endswith(".json"):
                obj = json.loads(core.read(path))
                metals["tfc:" + Path(path).stem] = (obj["fluid"], obj["melt_temperature"])
        script = pack.read(BASE + "server_scripts/gregtech/data.js").decode("utf-8-sig")
        for fluid, temp, metal in re.findall(r"event\.metal\('([^']+)',\s*(-?\d+),[^\r\n]*,\s*'([^']+)'\)", script):
            metals[metal] = (fluid, int(temp))

        recipes = {}
        for path in core.namelist():
            if path.startswith(ALLOY_METADATA) and path.endswith(".json"):
                obj = json.loads(core.read(path), parse_float=Decimal)
                recipes["tfc:alloy/" + Path(path).stem] = (
                    obj["result"], [(p["metal"], percent(p["min"]), percent(p["max"])) for p in obj["contents"]]
                )
        script = pack.read(BASE + "server_scripts/tfc/recipes.metals.js").decode("utf-8-sig")
        for result, components, rid in re.findall(
            r"event\.recipes\.tfc\.alloy\('([^']+)',\s*\[([^\]]+)\]\)\.id\('([^']+)'\)", script
        ):
            recipes[rid] = (result, [
                (part, percent(lo), percent(hi))
                for part, lo, hi in re.findall(r"TFC\.alloyPart\('([^']+)',\s*([\d.]+),\s*([\d.]+)\)", components)
            ])
        temperatures = {}
        modification = pack.read(BASE + "startup_scripts/tfg/materials/material_modification.tfc.js").decode("utf-8-sig")
        for line in modification.splitlines():
            if not (match := re.search(r"^(?:\s*GTMaterials\.(\w+)|\s*GTMaterials\.get\('(?:tfg:)?([^']+)'\)|\s*(AlSi))\.setProperty\(.*new \$TFC_PROPERTY\(([^)]+)", line)):
                continue
            form = match[2] or ("aluminium_silicate" if match[3] else re.sub(r"(?<!^)(?=[A-Z])", "_", match[1]).lower())
            args = match[4].split(",")
            temperatures[form] = int(args[2])
        equipment = {
            "crucible": {"capacity": config["blocks"]["crucible"]["crucibleCapacity"], "slots": 9},
            "vessel": {"capacity": config["items"]["smallVessel"]["smallVesselCapacity"], "slots": 4,
                       "stack": 16, "temperature": config["blocks"]["pitKiln"]["pitKilnTemperature1"]},
        }
        return metals, recipes, temperatures, equipment, fluid_labels


def read_emi():
    labels = {}
    for lang in ("ru_ru", "en_us"):
        labels[lang] = {x["id"]: clean(x["label"]) for x in json.loads((EMI / f"items-lang/{lang}.json").read_text())["items"]}
    recipes, tags = [], {}
    for path in sorted((EMI / "shards").glob("*.json")):
        for key, row in json.loads(path.read_text()).items():
            if key.startswith("recipes/") and row.get("category") in {"tfc:alloying", "tfc:heating", "tfc:casting"}:
                recipes.append(row)
            elif key.startswith("tags/") and "/items/" in key:
                namespace, rest = key.removeprefix("tags/").split("/items/", 1)
                tags[f"{namespace}:{rest[:-5]}"] = row["values"]
    return labels, recipes, tags


def interactions(widgets, role):
    return [w["interaction"] for w in widgets if w["role"] == role]


def item_choices(ingredient, tags):
    match ingredient.get("kind"):
        case "tag" if ingredient.get("tagKind") == "item":
            return tags.get(ingredient["tag"], [])
        case "item" if ingredient.get("id"):
            return [ingredient["id"]]
        case "list":
            return [item for entry in ingredient["entries"] for item in item_choices(entry, tags)]
        case _:
            return []


def get_inputs(rows, tags, labels, relevant, temperatures):
    small = {item for tag in VESSEL_TAGS for item in tags.get(tag, [])}
    large = {item for tag in LARGE_TAGS for item in tags.get(tag, [])}
    variants = defaultdict(dict)
    for recipe in sorted(rows, key=recipe_id):
        if recipe["category"] != "tfc:heating":
            continue
        rid = recipe_id(recipe)
        incoming = interactions(recipe["widgets"], "input")
        outgoing = [p for p in interactions(recipe["widgets"], "output") if p.get("kind") == "fluid"]
        if len(incoming) != 1 or len(outgoing) != 1 or incoming[0].get("amount", 1) != 1:
            continue
        fluid, volume = outgoing[0]["id"], outgoing[0].get("amountMb")
        if fluid not in relevant or not isinstance(volume, int) or volume <= 0:
            continue
        form = rid.removeprefix("tfg:heating/metal/") if rid.startswith("tfg:heating/metal/") else ""
        material = max((name for name in temperatures if form.startswith(name + "_")), key=len, default=None)
        temperature = temperatures.get(material)
        for raw in item_choices(incoming[0], tags):
            if not isinstance(raw, str):
                continue
            item, _, variant = raw.partition("{")
            # The catalog uses pristine tools. Skip other item states whose heating may differ.
            if variant and not (variant.startswith("Damage:0") or variant == "}"):
                continue
            if item not in labels["ru_ru"]:
                continue
            # Only proven small stackable forms with a verified heating threshold
            # are offered for the pit kiln. Other forms remain available for the crucible.
            valid_vessel = item in small and item not in large and temperature is not None
            candidate = {
                "id": item, "name": labels["ru_ru"][item], "en": labels["en_us"].get(item, item),
                "metal": fluid, "volume": volume, "source": rid,
            }
            if temperature is not None:
                candidate["temperature"] = temperature
            if valid_vessel:
                candidate["vessel"] = True
            variants[item][fluid, volume] = candidate
    # Ambiguous exported outputs cannot safely be used as a single deterministic input.
    return [next(iter(values.values())) for _, values in sorted(variants.items()) if len(values) == 1]


def render_atlas(alloys, icons):
    atlas = json.loads((EMI / "icons/index.json").read_text())
    cell = atlas["cellSize"]
    pages = {}
    strip = Image.new("RGBA", (cell * len(alloys), cell))
    for i, recipe in enumerate(alloys):
        item = icons.get(recipe["result"], recipe["result"])
        entry = atlas["items"][item]
        page = entry["page"]
        if page not in pages:
            pages[page] = Image.open(EMI / "icons" / atlas["pages"][page]["file"]).convert("RGBA")
        x, y = entry["x"], entry["y"]
        strip.paste(pages[page].crop((x, y, x + cell, y + cell)), (cell * i, 0))
        recipe["icon"] = i
        recipe["iconId"] = item
    strip.save(DEST / "icons.png", optimize=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack", type=Path)
    parser.add_argument("core", type=Path)
    args = parser.parse_args()
    metals, definitions, temperatures, equipment, fluid_labels = read_pack(args.pack, args.core)
    labels, rows, tags = read_emi()
    russian_liquids = fluid_labels | labels["ru_ru"]
    exported = {recipe_id(row): row for row in rows if row["category"] == "tfc:alloying"}
    assert len(exported) == 17 and exported.keys() == definitions.keys()
    ingots = {}
    for row in sorted(rows, key=recipe_id):
        if row["category"] != "tfc:casting" or not recipe_id(row).endswith("_ingot_ceramic"):
            continue
        fluid = next((x for x in interactions(row["widgets"], "input") if x["kind"] == "fluid"), None)
        result = interactions(row["widgets"], "output")
        if fluid and fluid.get("amountMb") == 144 and len(result) == 1 and result[0].get("id") in labels["ru_ru"]:
            ingots[fluid["id"]] = result[0]["id"]
    alloys = []
    for rid, (result, parts) in sorted(definitions.items()):
        fluid = metals[result][0]
        components = [{"metal": metals[part][0], "min": lo, "max": hi} for part, lo, hi in parts]
        assert {w["id"] for w in interactions(exported[rid]["widgets"], "output")} == {fluid}
        assert {w["id"] for w in interactions(exported[rid]["widgets"], "input")} == {part["metal"] for part in components}
        name = liquid_name(fluid, russian_liquids)
        alloys.append({"id": rid, "name": name, "result": fluid, "components": components, "ingot": fluid in ingots})
    alloys.sort(key=lambda row: (row["result"] != "gtceu:bronze", row["name"]))
    known_fluids = {fluid: temp for fluid, temp in metals.values() if fluid != "tfc:metal/unknown"}
    liquid_data = {fluid: {"name": liquid_name(fluid, russian_liquids), "temperature": temp}
                   for fluid, temp in sorted(known_fluids.items())}
    relevant = {part["metal"] for recipe in alloys for part in recipe["components"]}
    inputs = get_inputs(rows, tags, labels, relevant, temperatures)
    assert relevant <= {item["metal"] for item in inputs}
    render_atlas(alloys, ingots)
    (DEST / "data.json").write_text(json.dumps({
        "version": "0.13.18", "core": "0.9.34", "tfc": "3.2.28", "ingotVolume": 144,
        "equipment": equipment, "alloys": alloys, "metals": liquid_data, "items": inputs,
    }, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(alloys)} alloys, {len(inputs)} verified items, {sum(i.get('vessel', False) for i in inputs)} verified small-vessel forms")


if __name__ == "__main__":
    main()

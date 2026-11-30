"""Verify the forge catalog against the TFG 0.13.18 recipe export and pinned game sources."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
from runpy import run_path
import zipfile

icons = run_path(str(Path(__file__).with_name("build-forge-icons.py")))
anvil_record, recipe_ids = icons["anvil_record"], icons["recipe_ids"]

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "emi-data/0.13.18"
DEST = ROOT / "assets/forge"
PREFIX = "toomanyrecipeviewers:/"
KINDS = ("hit", "draw", "punch", "bend", "upset", "shrink")
ORDERS = {"last": "last", "second_last": "second", "third_last": "third", "not_last": "not", "any": "any"}
RULE = re.compile(r"^(" + "|".join(KINDS) + r")_(" + "|".join(ORDERS) + r")$")
QUOTED = r"""(?P<quote>['"`])(?P<template>[^'"`]+)(?P=quote)"""
DIRECT = re.compile(
    r"event\.recipes\.tfc\.anvil\(\s*(?P<items>[^\[]*?)\[(?P<rules>[^\]]+)\]\s*,?\s*\)"
    r"(?P<settings>\s*(?:\.(?:tier|bonus)\([^)]*\)\s*)*)\.id\(\s*" + QUOTED + r"\s*\)",
    re.S,
)
ANVIL_TIERS = {
    "copper": 1, "bronze": 2, "bismuth_bronze": 2, "black_bronze": 2, "wrought_iron": 3,
    "steel": 4, "black_steel": 5, "red_steel": 6, "blue_steel": 6, "vanadium_steel": 7,
    "stainless_steel": 8, "tungsten": 9,
}
REQUIRED = {
    "TerraFirmaGreg-Core-Modern-0.9.34.jar", "afc-1.0.23-1.20.1.jar", "FirmaCivilization-1.20.1-1.0.9.jar",
    "Firmalife-1.20.1-2.1.28.jar", "rnr-0.2.6-1.20.1.jar", "Sacks 'N Such-1.20.1-1.2.8.jar",
    "TFCHotOrNot-1.20.1-1.0.13.jar", "waterflasks-3.0.10.jar",
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def unexport(id):
    return id.removeprefix(PREFIX).replace("/", ":", 1) if id.startswith(PREFIX) else id


def split_rules(text):
    return re.findall(r"""['"]([a-z_]+)['"]""", text)


def rules_data(rules):
    if not 1 <= len(rules) <= 3 or any(not RULE.fullmatch(rule) for rule in rules):
        raise ValueError(f"Invalid forge rules: {rules!r}")
    return [[action, ORDERS[order]] for rule in rules for action, order in [RULE.fullmatch(rule).groups()]]


def find_anvil(row):
    id = row.get("anvil") or ""
    if id.startswith("tfc:rock/anvil/"):
        return 0
    if id.startswith("tfc:metal/anvil/"):
        return ANVIL_TIERS[id.rsplit("/", 1)[-1]]
    if id.startswith("tfg:") and id.endswith("_anvil"):
        return ANVIL_TIERS[id.removeprefix("tfg:").removesuffix("_anvil")]
    return None


def recipe_metadata():
    atlas = read(DATA / "icons/index.json")["items"]
    records = {}
    for shard in sorted((DATA / "shards").glob("*.json")):
        for path, row in read(shard).items():
            if path.startswith("recipes/") and row.get("category") == "tfc:anvil":
                id = unexport(row["id"])
                # Keep the exact item IDs, including ones without an atlas cell.
                for widget in row["widgets"]:
                    item = widget.get("interaction", {})
                    for value in item.get("entries", [item]):
                        key = value.get("id") or value.get("displayId")
                        if key:
                            atlas.setdefault(key, None)
                record = anvil_record(row, atlas)
                if not record:
                    raise ValueError("Anvil export has no output: " + id)
                output = next(widget["interaction"] for widget in row["widgets"] if widget["role"] == "output")
                record["amount"] = output.get("amount", 1)
                record["tier"] = find_anvil(record)
                records[id] = record
    return records


def read_definitions(pack, paths, exported):
    defs = {}
    with zipfile.ZipFile(pack) as release:
        manifest = json.loads(release.read("modrinth.index.json"))
        hashes = {Path(e["path"]).name: e["hashes"]["sha512"] for e in manifest["files"]}
        if manifest["versionId"] != "0.13.18" or not REQUIRED <= {path.name for path in paths}:
            raise ValueError("The 0.13.18 pack and all pinned anvil mods are required")

        def scan(zip, source, prefix=""):
            for path in zip.namelist():
                if not path.startswith(prefix):
                    continue
                match = re.fullmatch(r"data/([^/]+)/recipes/(.+)\.json", path.removeprefix(prefix))
                if not match:
                    continue
                id = f"{match[1]}:{match[2]}"
                if id not in exported:
                    continue
                obj = json.loads(zip.read(path))
                if obj.get("type") == "tfc:anvil":
                    defs[id] = (obj["rules"], obj["tier"], source + "/" + path.removeprefix(prefix))

        for path in paths:
            if hashlib.sha512(path.read_bytes()).hexdigest() != hashes.get(path.name):
                raise ValueError("JAR does not match the release manifest: " + path.name)
            with zipfile.ZipFile(path) as jar:
                scan(jar, path.name)
        scan(release, "KubeJS", "overrides/kubejs/")

        scripts = {path.removeprefix("overrides/kubejs/"): release.read(path).decode("utf-8-sig")
                   for path in release.namelist()
                   if path.startswith("overrides/kubejs/") and path.endswith(".js")}
    gear_sources = ("server_scripts/tfg/ores_and_materials/recipes.material_tfc.js",
                    "server_scripts/tfg/ores_and_materials/recipes.material_tag_prefixes.js")
    material_path = "startup_scripts/tfg/materials/material_modification.tfc.js"
    material_tiers = {}
    for match in re.finditer(
        r"(?:GTMaterials\.(\w+)|GTMaterials\.get\(['\"](?:\w+:)?([a-z_0-9]+)['\"]\))"
        r"\.setProperty\(TFGPropertyKey\.TFC_PROPERTY,\s*new \$TFC_PROPERTY\(([^)]+)\)", scripts[material_path],
    ):
        name = match[2] or re.sub(r"(?<!^)(?=[A-Z])", "_", match[1]).lower()
        params = [v.strip() for v in match[3].split(",")]
        tier = params[3] if re.fullmatch(r"-?\d+", params[3]) else params[4]
        material_tiers[name] = int(tier)
    suffixes = {}
    for source in gear_sources:
        for match in re.finditer(r"addAnvilRecipe\(event,\s*[^\[]+?\[([^\]]+)\],\s*(?:true|false),\s*material,\s*'([^']+)'\)", scripts[source]):
            suffixes[match[2]] = (split_rules(match[1]), source)
    if not re.search(r"AlSi\.setProperty\(TFGPropertyKey\.TFC_PROPERTY, new \$TFC_PROPERTY\(1540, 1540, 1540, 1\)\)", scripts[material_path]):
        raise ValueError("Missing aluminium silicate forging property")
    material_tiers["aluminium_silicate"] = 1
    for id, record in exported.items():
        if not id.startswith("tfc:anvil/"):
            continue
        path = id.removeprefix("tfc:anvil/")
        for suffix in sorted(suffixes, key=len, reverse=True):
            if not path.endswith("_" + suffix):
                continue
            metal = path.removesuffix("_" + suffix)
            if metal not in material_tiers:
                continue
            tier = material_tiers[metal]
            # Generated recipes use this material's TFC property. The EMI
            # category shows a representative of the exact minimum tier.
            if record["tier"] == tier:
                rules, source = suffixes[suffix]
                defs[id] = (rules, tier, "KubeJS/" + source)
            break

    equipment = re.search(r"global\.TFC_EQUIPMENT_METALS\s*=[^\[]*\[([^\]]+)\]", scripts["startup_scripts/tfc/constants.js"])
    metals = split_rules(equipment[1])
    for source, text in scripts.items():
        if "event.recipes.tfc.anvil(" not in text:
            continue
        entries = re.findall(r"\{\s*metal:\s*'([^']+)'(?:,\s*material:\s*'[^']+')?,\s*tier:\s*(\d+)\s*\}", text)
        entry_tiers = {name: int(tier) for name, tier in entries}
        for match in DIRECT.finditer(text):
            template, settings = match["template"], match["settings"]
            rules = split_rules(match["rules"])
            if "${bar.metal}" in template or "${spindle.metal}" in template:
                candidates = [(re.sub(r"\$\{(?:bar|spindle)\.metal\}", metal, template), tier)
                              for metal, tier in entry_tiers.items()]
            elif "${metal}" in template:
                candidates = [(template.replace("${metal}", metal),
                               1 + sum(index > threshold for threshold in (0, 3, 4, 5, 6)))
                              for index, metal in enumerate(metals)]
            elif "${" in template:
                raise ValueError(f"Unhandled recipe ID template in {source}: {template}")
            else:
                tier = re.search(r"\.tier\((\d+)\)", settings)
                candidates = [(template, int(tier[1]) if tier else 0)]
            for id, tier in candidates:
                if id in exported:
                    defs[id] = (rules, tier, "KubeJS/" + source)
    return defs, material_tiers


def label_index():
    return {row["id"]: row["label"] for row in read(DATA / "items-lang/ru_ru.json")["items"]}


def write_json(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack", type=Path)
    parser.add_argument("jars", type=Path, nargs="+")
    parser.add_argument("--legacy", type=Path)
    args = parser.parse_args()
    exported = recipe_metadata()
    defs, materials = read_definitions(args.pack, args.jars, exported)
    missing = sorted(exported.keys() - defs.keys())
    mismatches = [(id, recipe["tier"], defs[id][1]) for id, recipe in sorted(exported.items())
                  if id in defs and recipe["tier"] is not None and recipe["tier"] != defs[id][1]]
    if missing or mismatches:
        raise ValueError(f"Unverified recipes: {missing}; tier mismatches: {mismatches}")
    print(len(defs), "verified recipes")

    if args.legacy:
        source_text = args.legacy.read_text(encoding="utf-8")
        legacy = json.loads(re.search(r"const DB=(.*?);\n", source_text, re.S)[1])
        aliases = {}
    else:
        code = (DEST / "recipes.js").read_text(encoding="utf-8")
        old = json.loads(code.removeprefix("const forgeCatalogData = ").strip().removesuffix(";"))
        legacy, aliases = old["rows"], old["aliases"]
    presentation = {}
    for old in legacy:
        id, title, metal, tier, category, blank, _ = old
        match = next((candidate for candidate in recipe_ids(id, blank) if candidate in exported), None)
        if match:
            presentation.setdefault(match, (title, metal, category, blank))
            if match != id:
                aliases[id] = match

    labels = label_index()
    lang = read(DATA / "lang/ru_ru.json")
    metal_names = {name: lang.get("material.gtceu." + name, name) for name in materials}
    def family(id):
        tail = id.split("/")[-1]
        for name in sorted(materials, key=len, reverse=True):
            if tail.startswith(name + "_"):
                return tail[len(name)+1:].removesuffix("_from_rod").removesuffix("_from_ingot"), name
        return tail, None

    by_family = defaultdict(list)
    for id, row in presentation.items():
        suffix, _ = family(id)
        by_family[suffix].append(row)
    rows, sources = [], {}
    for id, entry in sorted(exported.items()):
        rules, tier, source = defs[id]
        title, metal, category, blank = presentation.get(id, ("", "", "", ""))
        suffix, material = family(id)
        if not title and suffix in by_family:
            title, _, category, _ = Counter(by_family[suffix]).most_common(1)[0][0]
        if id.endswith("_wire_cutter_head"):
            title = "Насадка для кусачек"
        if not title:
            title = labels.get(entry["output"], entry["output"])
        elif "×" in title:
            # Counts live in the EMI record and may differ between variants.
            title = re.sub(r"\s*×\s*\d+", "", title)
        metal = metal or metal_names.get(material) or "Прочее"
        category = category or {"rnr":"Инструменты", "tfchotornot":"Инструменты", "createdeco":"Create Deco",
                                "firmaciv":"Бытовое", "sns":"Детали", "afc":"Бытовое"}.get(id.split(":")[0], "Детали")
        blank = labels.get(entry["input"], entry["input"] or blank)
        if metal == material and (match := re.fullmatch(r"(.+) \([^)]+\)", blank)):
            metal = match[1]
        rows.append([id, title, metal, tier, category, blank, rules_data(rules)])
        sources[id] = source
    DEST.mkdir(exist_ok=True)
    def encode(obj):
        return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    entries = ",\n".join("    " + encode(row) for row in rows)
    alias_entries = ",\n".join(f"    {encode(key)}: {encode(value)}" for key, value in sorted(aliases.items()))
    code = ('const forgeCatalogData = {\n  "version": "0.13.18",\n  "rows": [\n'
            + entries + '\n  ],\n  "aliases": {\n' + alias_entries + "\n  }\n};\n")
    (DEST / "recipes.js").write_text(code, encoding="utf-8")
    write_json(ROOT / "docs/forge-recipe-audit.json", {"version":"0.13.18", "count":len(rows), "sources":sources})


if __name__ == "__main__":
    main()
